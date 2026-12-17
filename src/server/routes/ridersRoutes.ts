import { eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { orderEvents, orders, riders } from '../../db/schema.ts';
import { BASE_SPEED_KMH, simRuntimeState } from '../config/runtimeConfig.ts';
import { AppError } from '../errors.ts';
import { type AuthRequest, requireRole, validate } from '../middleware/auth.ts';
import { emitOrderUpdated, emitRidersMoved, recordActivity } from '../realtime/socketHub.ts';
import { assignPendingOrders } from '../services/assignmentService.ts';
import { computeOrderEtaSeconds, haversineKm } from '../services/geo.ts';
import {
  formatActivityMessage,
  generateDeliveryOtp,
  transitionOrder,
} from '../services/orderStateMachine.ts';

function getOtpStatus(deliveryOtp: unknown, otpVerifiedAt: unknown): 'verified' | 'pending' | 'none' {
  if (otpVerifiedAt) return 'verified';
  if (deliveryOtp) return 'pending';
  return 'none';
}

export const ridersRouter = Router();

const riderStatusSchema = z.object({
  online: z.boolean(),
});

// Rider's own dashboard endpoint: strictly uses req.user.riderId from token
ridersRouter.get('/me/orders', requireRole('rider'), async (req: AuthRequest, res, next) => {
  try {
    const riderId = req.user!.riderId;
    if (!riderId) {
      throw new AppError(404, 'RIDER_PROFILE_NOT_FOUND', 'Rider profile not linked to account.');
    }

    const [rider] = await db.select().from(riders).where(eq(riders.id, riderId));
    if (!rider) {
      throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found.');
    }

    const ordersResult = await db.execute(sql`
      SELECT
        o.id,
        o.store_id,
        s.name AS store_name,
        s.lat AS store_lat,
        s.lng AS store_lng,
        o.customer_name,
        o.customer_lat,
        o.customer_lng,
        o.amount::float8 AS amount,
        o.status,
        o.assignment_reason,
        o.delivery_otp,
        o.otp_generated_at,
        o.otp_verified_at,
        o.otp_verified_by,
        o.otp_record_note,
        o.created_at,
        o.assigned_at,
        o.picked_up_at,
        o.delivered_at
      FROM orders o
      INNER JOIN stores s ON s.id = o.store_id
      WHERE o.rider_id = ${riderId}
      ORDER BY
        CASE WHEN o.status IN ('rider_assigned', 'picked_up') THEN 0 ELSE 1 END,
        o.assigned_at ASC NULLS LAST,
        o.delivered_at DESC NULLS LAST,
        o.id DESC
    `);

    const riderPos = { lat: rider.lat, lng: rider.lng };
    const activeOrders: any[] = [];
    const recentDeliveries: any[] = [];

    for (const row of ordersResult.rows as Array<Record<string, any>>) {
      const storePos = { lat: Number(row['store_lat']), lng: Number(row['store_lng']) };
      const customerPos = { lat: Number(row['customer_lat']), lng: Number(row['customer_lng']) };
      const status = String(row['status']);

      let remainingKm: number | null = null;
      if (status === 'rider_assigned') {
        remainingKm = Number(
          (haversineKm(riderPos, storePos) + haversineKm(storePos, customerPos)).toFixed(2),
        );
      } else if (status === 'picked_up') {
        remainingKm = Number(haversineKm(riderPos, customerPos).toFixed(2));
      }

      const etaSeconds = computeOrderEtaSeconds({
        status,
        riderPos,
        storePos,
        customerPos,
        speedKmh: BASE_SPEED_KMH,
        speedMultiplier: simRuntimeState.speedMultiplier,
      });

      const otpStatus = getOtpStatus(row['delivery_otp'], row['otp_verified_at']);

      const formatted = {
        id: Number(row['id']),
        storeId: Number(row['store_id']),
        storeName: String(row['store_name']),
        storeLat: Number(row['store_lat']),
        storeLng: Number(row['store_lng']),
        customerName: row['customer_name'] ? String(row['customer_name']) : 'Customer',
        customerLat: Number(row['customer_lat']),
        customerLng: Number(row['customer_lng']),
        amount: Number(row['amount']),
        status,
        assignmentReason: row['assignment_reason'] ? String(row['assignment_reason']) : null,
        otpStatus,
        deliveryOtp: row['delivery_otp'] ? String(row['delivery_otp']) : null,
        otpGeneratedAt: row['otp_generated_at'] ? new Date(row['otp_generated_at']).toISOString() : null,
        otpVerifiedAt: row['otp_verified_at'] ? new Date(row['otp_verified_at']).toISOString() : null,
        otpVerifiedBy: row['otp_verified_by'] ? String(row['otp_verified_by']) : null,
        otpRecordNote: row['otp_record_note'] ? String(row['otp_record_note']) : null,
        createdAt: new Date(row['created_at']).toISOString(),
        assignedAt: row['assigned_at'] ? new Date(row['assigned_at']).toISOString() : null,
        pickedUpAt: row['picked_up_at'] ? new Date(row['picked_up_at']).toISOString() : null,
        deliveredAt: row['delivered_at'] ? new Date(row['delivered_at']).toISOString() : null,
        remainingKm,
        etaSeconds,
      };

      if (status === 'rider_assigned' || status === 'picked_up') {
        activeOrders.push(formatted);
      } else if (status === 'delivered' && recentDeliveries.length < 20) {
        recentDeliveries.push(formatted);
      }
    }

    res.json({
      rider: {
        id: rider.id,
        name: rider.name,
        lat: rider.lat,
        lng: rider.lng,
        isOnline: rider.isOnline,
        totalDelivered: rider.totalDelivered,
      },
      currentJob: activeOrders[0] ?? null,
      activeOrders,
      recentDeliveries,
      speedMultiplier: simRuntimeState.speedMultiplier,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Rider generates or refreshes a 6-digit handover OTP for their own active order to share with admin
ridersRouter.post('/me/orders/:id/otp', requireRole('rider'), async (req: AuthRequest, res, next) => {
  try {
    const riderId = req.user!.riderId;
    if (!riderId) {
      throw new AppError(404, 'RIDER_PROFILE_NOT_FOUND', 'Rider profile not linked.');
    }

    const orderId = Number(req.params['id']);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      throw new AppError(400, 'INVALID_ID', 'Invalid order ID.');
    }

    const result = await db.transaction(async (tx) => {
      const locked = await tx.execute(sql`
        SELECT id, rider_id, status, otp_verified_at
        FROM orders
        WHERE id = ${orderId}
        FOR UPDATE
      `);

      const row = locked.rows[0] as
        | {
            id: number;
            rider_id: number | null;
            status: 'placed' | 'accepted' | 'rider_assigned' | 'picked_up' | 'delivered' | 'cancelled';
            otp_verified_at: Date | null;
          }
        | undefined;

      if (!row) {
        throw new AppError(404, 'ORDER_NOT_FOUND', `Order #${orderId} not found.`);
      }
      if (Number(row.rider_id) !== riderId) {
        throw new AppError(403, 'FORBIDDEN', 'You can only manage OTPs for your own assigned orders.');
      }
      if (row.status !== 'rider_assigned' && row.status !== 'picked_up') {
        throw new AppError(409, 'ORDER_NOT_ACTIVE', 'Handover OTP can only be refreshed for active orders.');
      }
      if (row.otp_verified_at) {
        throw new AppError(409, 'OTP_ALREADY_RECORDED', 'This order OTP has already been verified and recorded by admin.');
      }

      const newOtp = generateDeliveryOtp();
      const generatedAt = new Date();

      await tx
        .update(orders)
        .set({
          deliveryOtp: newOtp,
          otpGeneratedAt: generatedAt,
        })
        .where(eq(orders.id, orderId));

      const [event] = await tx
        .insert(orderEvents)
        .values({
          orderId,
          fromStatus: row.status,
          toStatus: row.status,
          actor: `rider:${riderId}`,
          note: 'Rider issued fresh 6-digit handover OTP for admin acceptance verification',
        })
        .returning();

      return { newOtp, generatedAt, status: row.status, event };
    });

    emitOrderUpdated({
      orderId,
      status: result.status,
      riderId,
    });

    recordActivity({
      id: `${orderId}-rider-otp-${result.event.createdAt.getTime()}`,
      orderId,
      fromStatus: result.status,
      toStatus: result.status,
      actor: `rider:${riderId}`,
      message: `Rider generated handover OTP for Order #${orderId}`,
      createdAt: result.event.createdAt.toISOString(),
    });

    res.json({
      orderId,
      deliveryOtp: result.newOtp,
      otpStatus: 'pending',
      otpGeneratedAt: result.generatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Rider toggles online/offline: un-picked orders ('rider_assigned') return to 'accepted' for auto-reassign
ridersRouter.post(
  '/me/status',
  requireRole('rider'),
  validate(riderStatusSchema),
  async (req: AuthRequest, res, next) => {
    try {
      const riderId = req.user!.riderId;
      if (!riderId) {
        throw new AppError(404, 'RIDER_PROFILE_NOT_FOUND', 'Rider profile not linked.');
      }

      const { online } = req.body as z.infer<typeof riderStatusSchema>;
      const returnedOrders: Array<{ orderId: number; createdAt: Date }> = [];

      const updatedRider = await db.transaction(async (tx) => {
        const [r] = await tx
          .update(riders)
          .set({ isOnline: online, updatedAt: new Date() })
          .where(eq(riders.id, riderId))
          .returning();

        if (!online) {
          const unpicked = await tx.execute(sql`
            SELECT id
            FROM orders
            WHERE rider_id = ${riderId} AND status = 'rider_assigned'
            FOR UPDATE
          `);

          for (const row of unpicked.rows as Array<{ id: number }>) {
            const oid = Number(row.id);
            const { event } = await transitionOrder(
              tx,
              oid,
              'accepted',
              'system:rider_offline',
              `Rider ${r.name} went offline before pickup; order returned to queue`,
            );
            returnedOrders.push({ orderId: oid, createdAt: event.createdAt });
          }
        }

        return r;
      });

      emitRidersMoved([
        {
          id: updatedRider.id,
          lat: updatedRider.lat,
          lng: updatedRider.lng,
          isOnline: updatedRider.isOnline,
          totalDelivered: updatedRider.totalDelivered,
        },
      ]);

      for (const ret of returnedOrders) {
        emitOrderUpdated({
          orderId: ret.orderId,
          status: 'accepted',
          riderId: null,
          previousRiderId: riderId,
        });
        recordActivity({
          id: `${ret.orderId}-accepted-offline-${ret.createdAt.getTime()}`,
          orderId: ret.orderId,
          fromStatus: 'rider_assigned',
          toStatus: 'accepted',
          actor: 'system:rider_offline',
          message: formatActivityMessage(ret.orderId, 'accepted', 'system:rider_offline'),
          createdAt: ret.createdAt.toISOString(),
        });
      }

      // Immediately reassign returned orders (if went offline) or waiting accepted orders (if went online)
      await assignPendingOrders();

      res.json({
        rider: updatedRider,
        requeuedOrderIds: returnedOrders.map((r) => r.orderId),
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: list all riders with live positions and active order count
ridersRouter.get('/', requireRole('admin'), async (_req, res, next) => {
  try {
    const result = await db.execute(sql`
      SELECT
        r.id,
        r.name,
        r.lat,
        r.lng,
        r.is_online,
        r.total_delivered,
        r.updated_at,
        COUNT(o.id) FILTER (WHERE o.status IN ('rider_assigned', 'picked_up'))::int AS active_orders
      FROM riders r
      LEFT JOIN orders o ON o.rider_id = r.id
      GROUP BY r.id
      ORDER BY r.id ASC
    `);

    const list = (result.rows as Array<Record<string, any>>).map((row) => ({
      id: Number(row['id']),
      name: String(row['name']),
      lat: Number(row['lat']),
      lng: Number(row['lng']),
      isOnline: Boolean(row['is_online']),
      totalDelivered: Number(row['total_delivered']),
      activeOrders: Number(row['active_orders']),
      updatedAt: new Date(row['updated_at']).toISOString(),
    }));

    res.json({
      riders: list,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Admin: click a rider on map to view their active & recent orders + route geometry
ridersRouter.get('/:id/orders', requireRole('admin'), async (req, res, next) => {
  try {
    const riderId = Number(req.params['id']);
    if (!Number.isInteger(riderId) || riderId <= 0) {
      throw new AppError(400, 'INVALID_ID', 'Invalid rider ID.');
    }

    const [rider] = await db.select().from(riders).where(eq(riders.id, riderId));
    if (!rider) {
      throw new AppError(404, 'RIDER_NOT_FOUND', `Rider #${riderId} not found.`);
    }

    const result = await db.execute(sql`
      SELECT
        o.id,
        o.store_id,
        s.name AS store_name,
        s.lat AS store_lat,
        s.lng AS store_lng,
        o.customer_name,
        o.customer_lat,
        o.customer_lng,
        o.amount::float8 AS amount,
        o.status,
        o.assignment_reason,
        o.delivery_otp,
        o.otp_generated_at,
        o.otp_verified_at,
        o.otp_verified_by,
        o.otp_record_note,
        o.created_at,
        o.assigned_at,
        o.picked_up_at,
        o.delivered_at
      FROM orders o
      INNER JOIN stores s ON s.id = o.store_id
      WHERE o.rider_id = ${riderId}
      ORDER BY
        CASE WHEN o.status IN ('rider_assigned', 'picked_up') THEN 0 ELSE 1 END,
        o.assigned_at ASC NULLS LAST,
        o.id DESC
      LIMIT 25
    `);

    const riderPos = { lat: rider.lat, lng: rider.lng };
    const riderOrders = (result.rows as Array<Record<string, any>>).map((row) => {
      const otpStatus = getOtpStatus(row['delivery_otp'], row['otp_verified_at']);
      return {
        id: Number(row['id']),
        storeId: Number(row['store_id']),
        storeName: String(row['store_name']),
        storeLat: Number(row['store_lat']),
        storeLng: Number(row['store_lng']),
        customerName: row['customer_name'] ? String(row['customer_name']) : 'Customer',
        customerLat: Number(row['customer_lat']),
        customerLng: Number(row['customer_lng']),
        amount: Number(row['amount']),
        status: String(row['status']),
        assignmentReason: row['assignment_reason'] ? String(row['assignment_reason']) : null,
        otpStatus,
        deliveryOtp: otpStatus === 'verified' && row['delivery_otp'] ? String(row['delivery_otp']) : null,
        otpGeneratedAt: row['otp_generated_at'] ? new Date(row['otp_generated_at']).toISOString() : null,
        otpVerifiedAt: row['otp_verified_at'] ? new Date(row['otp_verified_at']).toISOString() : null,
        otpVerifiedBy: row['otp_verified_by'] ? String(row['otp_verified_by']) : null,
        otpRecordNote: row['otp_record_note'] ? String(row['otp_record_note']) : null,
        createdAt: new Date(row['created_at']).toISOString(),
        assignedAt: row['assigned_at'] ? new Date(row['assigned_at']).toISOString() : null,
        pickedUpAt: row['picked_up_at'] ? new Date(row['picked_up_at']).toISOString() : null,
        deliveredAt: row['delivered_at'] ? new Date(row['delivered_at']).toISOString() : null,
        etaSeconds: computeOrderEtaSeconds({
          status: String(row['status']),
          riderPos,
          storePos: { lat: Number(row['store_lat']), lng: Number(row['store_lng']) },
          customerPos: { lat: Number(row['customer_lat']), lng: Number(row['customer_lng']) },
          speedKmh: BASE_SPEED_KMH,
          speedMultiplier: simRuntimeState.speedMultiplier,
        }),
      };
    });

    res.json({
      rider,
      orders: riderOrders,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});
