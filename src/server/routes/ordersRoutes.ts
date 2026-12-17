import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { orderEvents, orders, stores, users } from '../../db/schema.ts';
import { BASE_SPEED_KMH, simRuntimeState } from '../config/runtimeConfig.ts';
import { AppError } from '../errors.ts';
import { type AuthRequest, requireRole, validate } from '../middleware/auth.ts';
import { emitOrderUpdated, recordActivity } from '../realtime/socketHub.ts';
import { assignOrder } from '../services/assignmentService.ts';
import { computeOrderEtaSeconds, computeSlaStatus } from '../services/geo.ts';
import { formatActivityMessage, transitionOrder } from '../services/orderStateMachine.ts';

export const ordersRouter = Router();

const createOrderSchema = z.object({
  storeId: z.coerce.number().int().positive('Store is required'),
  customerName: z.string().trim().min(1).max(80).optional(),
  customerLat: z.coerce.number().min(-90, 'Latitude must be between -90 and 90').max(90, 'Latitude must be between -90 and 90'),
  customerLng: z.coerce.number().min(-180, 'Longitude must be between -180 and 180').max(180, 'Longitude must be between -180 and 180'),
  amount: z.coerce.number().positive('Order amount must be greater than 0').max(100000),
});

const receiveOtpSchema = z.object({
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
  note: z.string().trim().max(240).optional(),
});

function getOtpStatus(deliveryOtp: unknown, otpVerifiedAt: unknown): 'verified' | 'pending' | 'none' {
  if (otpVerifiedAt) return 'verified';
  if (deliveryOtp) return 'pending';
  return 'none';
}

function parseIdParam(raw: string | string[] | undefined): number {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(val);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, 'INVALID_ID', 'Invalid order ID.');
  }
  return id;
}

ordersRouter.get('/', requireRole('admin'), async (req, res, next) => {
  try {
    const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
    const lateOnly = req.query['lateOnly'] === 'true';
    const deliveredLimit = Math.min(200, Math.max(1, Number(req.query['deliveredLimit'] || 20)));
    const cancelledLimit = Math.min(200, Math.max(1, Number(req.query['cancelledLimit'] || 20)));
    const nowMs = Date.now();

    const rowsResult = await db.execute(sql`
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
        o.rider_id,
        r.name AS rider_name,
        r.lat AS rider_lat,
        r.lng AS rider_lng,
        o.assignment_reason,
        o.delivery_otp,
        o.otp_generated_at,
        o.otp_verified_at,
        o.otp_verified_by,
        o.otp_record_note,
        o.created_at,
        o.accepted_at,
        o.assigned_at,
        o.picked_up_at,
        o.delivered_at,
        o.cancelled_at,
        o.cancel_reason
      FROM orders o
      INNER JOIN stores s ON s.id = o.store_id
      LEFT JOIN riders r ON r.id = o.rider_id
      ORDER BY o.created_at DESC, o.id DESC
    `);

    const allEnriched = (rowsResult.rows as Array<Record<string, any>>).map((row) => {
      const etaSeconds = computeOrderEtaSeconds({
        status: row['status'],
        riderPos:
          row['rider_lat'] != null && row['rider_lng'] != null
            ? { lat: Number(row['rider_lat']), lng: Number(row['rider_lng']) }
            : null,
        storePos: { lat: Number(row['store_lat']), lng: Number(row['store_lng']) },
        customerPos: { lat: Number(row['customer_lat']), lng: Number(row['customer_lng']) },
        speedKmh: BASE_SPEED_KMH,
        speedMultiplier: simRuntimeState.speedMultiplier,
      });

      const slaStatus = computeSlaStatus({
        status: row['status'],
        createdAt: row['created_at'],
        acceptedAt: row['accepted_at'],
        assignedAt: row['assigned_at'],
        deliveredAt: row['delivered_at'],
        nowMs,
      });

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
        riderId: row['rider_id'] != null ? Number(row['rider_id']) : null,
        riderName: row['rider_name'] ? String(row['rider_name']) : null,
        assignmentReason: row['assignment_reason'] ? String(row['assignment_reason']) : null,
        otpStatus,
        deliveryOtp: otpStatus === 'verified' && row['delivery_otp'] ? String(row['delivery_otp']) : null,
        otpGeneratedAt: row['otp_generated_at'] ? new Date(row['otp_generated_at']).toISOString() : null,
        otpVerifiedAt: row['otp_verified_at'] ? new Date(row['otp_verified_at']).toISOString() : null,
        otpVerifiedBy: row['otp_verified_by'] ? String(row['otp_verified_by']) : null,
        otpRecordNote: row['otp_record_note'] ? String(row['otp_record_note']) : null,
        createdAt: new Date(row['created_at']).toISOString(),
        acceptedAt: row['accepted_at'] ? new Date(row['accepted_at']).toISOString() : null,
        assignedAt: row['assigned_at'] ? new Date(row['assigned_at']).toISOString() : null,
        pickedUpAt: row['picked_up_at'] ? new Date(row['picked_up_at']).toISOString() : null,
        deliveredAt: row['delivered_at'] ? new Date(row['delivered_at']).toISOString() : null,
        cancelledAt: row['cancelled_at'] ? new Date(row['cancelled_at']).toISOString() : null,
        cancelReason: row['cancel_reason'] ? String(row['cancel_reason']) : null,
        etaSeconds,
        slaStatus,
      };
    });

    const counts: Record<string, number> = {
      placed: 0,
      accepted: 0,
      rider_assigned: 0,
      picked_up: 0,
      delivered: 0,
      cancelled: 0,
    };

    let lateCount = 0;
    let etaSum = 0;
    let etaCount = 0;

    for (const o of allEnriched) {
      counts[o.status] = (counts[o.status] ?? 0) + 1;
      if (o.slaStatus === 'breached' && o.status !== 'delivered' && o.status !== 'cancelled') {
        lateCount += 1;
      }
      if (o.etaSeconds !== null) {
        etaSum += o.etaSeconds;
        etaCount += 1;
      }
    }

    let filtered = allEnriched;
    if (statusFilter) {
      filtered = filtered.filter((o) => o.status === statusFilter);
    }
    if (lateOnly) {
      filtered = filtered.filter(
        (o) => o.slaStatus === 'breached' && o.status !== 'delivered' && o.status !== 'cancelled',
      );
    }

    // Apply pagination limits for Delivered & Cancelled columns unless filtering explicitly
    let deliveredSeen = 0;
    let cancelledSeen = 0;
    const paginated = statusFilter
      ? filtered.slice(0, Number(req.query['limit'] || 50))
      : filtered.filter((o) => {
          if (o.status === 'delivered') {
            deliveredSeen += 1;
            return deliveredSeen <= deliveredLimit;
          }
          if (o.status === 'cancelled') {
            cancelledSeen += 1;
            return cancelledSeen <= cancelledLimit;
          }
          return true;
        });

    res.json({
      orders: paginated,
      counts,
      lateCount,
      avgEtaSeconds: etaCount > 0 ? Math.round(etaSum / etaCount) : null,
      autoCancelSeconds: simRuntimeState.autoCancelSeconds,
      serverTime: new Date(nowMs).toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post('/', requireRole('admin'), validate(createOrderSchema), async (req: AuthRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof createOrderSchema>;
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId));
    if (!store) {
      throw new AppError(400, 'STORE_NOT_FOUND', `Store #${body.storeId} does not exist.`);
    }

    const actor = `admin:${req.user!.userId}`;
    const result = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(orders)
        .values({
          storeId: body.storeId,
          customerName: body.customerName || 'Walk-in Customer',
          customerLat: body.customerLat,
          customerLng: body.customerLng,
          amount: body.amount.toFixed(2),
          status: 'placed',
        })
        .returning();

      const [event] = await tx
        .insert(orderEvents)
        .values({
          orderId: created.id,
          fromStatus: null,
          toStatus: 'placed',
          actor,
          note: `Order created for ${store.name}`,
        })
        .returning();

      return { created, event };
    });

    emitOrderUpdated({
      orderId: result.created.id,
      status: 'placed',
      riderId: null,
    });
    recordActivity({
      id: `${result.created.id}-placed-${result.event.createdAt.getTime()}`,
      orderId: result.created.id,
      fromStatus: null,
      toStatus: 'placed',
      actor,
      message: formatActivityMessage(result.created.id, 'placed', actor),
      createdAt: result.event.createdAt.toISOString(),
    });

    res.status(201).json({ order: result.created });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get('/otp-records', requireRole('admin'), async (_req, res, next) => {
  try {
    const result = await db.execute(sql`
      SELECT
        o.id,
        o.store_id,
        s.name AS store_name,
        o.customer_name,
        o.amount::float8 AS amount,
        o.status,
        o.rider_id,
        r.name AS rider_name,
        o.delivery_otp,
        o.otp_generated_at,
        o.otp_verified_at,
        o.otp_verified_by,
        o.otp_record_note
      FROM orders o
      INNER JOIN stores s ON s.id = o.store_id
      LEFT JOIN riders r ON r.id = o.rider_id
      WHERE o.delivery_otp IS NOT NULL
      ORDER BY
        CASE WHEN o.otp_verified_at IS NULL THEN 0 ELSE 1 END,
        COALESCE(o.otp_verified_at, o.otp_generated_at, o.created_at) DESC,
        o.id DESC
      LIMIT 150
    `);

    const records = (result.rows as Array<Record<string, any>>).map((row) => {
      const verified = Boolean(row['otp_verified_at']);
      return {
        orderId: Number(row['id']),
        storeName: String(row['store_name']),
        customerName: row['customer_name'] ? String(row['customer_name']) : 'Customer',
        amount: Number(row['amount']),
        status: String(row['status']),
        riderId: row['rider_id'] != null ? Number(row['rider_id']) : null,
        riderName: row['rider_name'] ? String(row['rider_name']) : null,
        otpStatus: verified ? 'verified' : 'pending',
        verifiedOtp: verified && row['delivery_otp'] ? String(row['delivery_otp']) : null,
        otpGeneratedAt: row['otp_generated_at']
          ? new Date(row['otp_generated_at']).toISOString()
          : null,
        otpVerifiedAt: row['otp_verified_at']
          ? new Date(row['otp_verified_at']).toISOString()
          : null,
        otpVerifiedBy: row['otp_verified_by'] ? String(row['otp_verified_by']) : null,
        otpRecordNote: row['otp_record_note'] ? String(row['otp_record_note']) : null,
      };
    });

    res.json({ records, serverTime: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get('/:id', requireRole('admin', 'rider'), async (req: AuthRequest, res, next) => {
  try {
    const orderId = parseIdParam(req.params['id']);
    const nowMs = Date.now();

    const rowResult = await db.execute(sql`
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
        o.rider_id,
        r.name AS rider_name,
        r.lat AS rider_lat,
        r.lng AS rider_lng,
        o.assignment_reason,
        o.delivery_otp,
        o.otp_generated_at,
        o.otp_verified_at,
        o.otp_verified_by,
        o.otp_record_note,
        o.created_at,
        o.accepted_at,
        o.assigned_at,
        o.picked_up_at,
        o.delivered_at,
        o.cancelled_at,
        o.cancel_reason
      FROM orders o
      INNER JOIN stores s ON s.id = o.store_id
      LEFT JOIN riders r ON r.id = o.rider_id
      WHERE o.id = ${orderId}
    `);

    const row = rowResult.rows[0] as Record<string, any> | undefined;
    if (!row) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order #${orderId} not found.`);
    }

    if (req.user!.role === 'rider' && Number(row['rider_id']) !== req.user!.riderId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only view your own assigned orders.');
    }

    const eventsResult = await db.execute(sql`
      SELECT id, order_id, from_status, to_status, actor, note, created_at
      FROM order_events
      WHERE order_id = ${orderId}
      ORDER BY created_at ASC, id ASC
    `);

    const etaSeconds = computeOrderEtaSeconds({
      status: row['status'],
      riderPos:
        row['rider_lat'] != null && row['rider_lng'] != null
          ? { lat: Number(row['rider_lat']), lng: Number(row['rider_lng']) }
          : null,
      storePos: { lat: Number(row['store_lat']), lng: Number(row['store_lng']) },
      customerPos: { lat: Number(row['customer_lat']), lng: Number(row['customer_lng']) },
      speedKmh: BASE_SPEED_KMH,
      speedMultiplier: simRuntimeState.speedMultiplier,
    });

    const slaStatus = computeSlaStatus({
      status: row['status'],
      createdAt: row['created_at'],
      acceptedAt: row['accepted_at'],
      assignedAt: row['assigned_at'],
      deliveredAt: row['delivered_at'],
      nowMs,
    });

    const otpStatus = getOtpStatus(row['delivery_otp'], row['otp_verified_at']);
    const canRevealOtp = req.user!.role === 'rider' || otpStatus === 'verified';

    res.json({
      order: {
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
        riderId: row['rider_id'] != null ? Number(row['rider_id']) : null,
        riderName: row['rider_name'] ? String(row['rider_name']) : null,
        assignmentReason: row['assignment_reason'] ? String(row['assignment_reason']) : null,
        otpStatus,
        deliveryOtp: canRevealOtp && row['delivery_otp'] ? String(row['delivery_otp']) : null,
        otpGeneratedAt: row['otp_generated_at'] ? new Date(row['otp_generated_at']).toISOString() : null,
        otpVerifiedAt: row['otp_verified_at'] ? new Date(row['otp_verified_at']).toISOString() : null,
        otpVerifiedBy: row['otp_verified_by'] ? String(row['otp_verified_by']) : null,
        otpRecordNote: row['otp_record_note'] ? String(row['otp_record_note']) : null,
        createdAt: new Date(row['created_at']).toISOString(),
        acceptedAt: row['accepted_at'] ? new Date(row['accepted_at']).toISOString() : null,
        assignedAt: row['assigned_at'] ? new Date(row['assigned_at']).toISOString() : null,
        pickedUpAt: row['picked_up_at'] ? new Date(row['picked_up_at']).toISOString() : null,
        deliveredAt: row['delivered_at'] ? new Date(row['delivered_at']).toISOString() : null,
        cancelledAt: row['cancelled_at'] ? new Date(row['cancelled_at']).toISOString() : null,
        cancelReason: row['cancel_reason'] ? String(row['cancel_reason']) : null,
        etaSeconds,
        slaStatus,
      },
      events: (eventsResult.rows as Array<Record<string, any>>).map((e) => ({
        id: Number(e['id']),
        orderId: Number(e['order_id']),
        fromStatus: e['from_status'] ? String(e['from_status']) : null,
        toStatus: String(e['to_status']),
        actor: String(e['actor']),
        note: e['note'] ? String(e['note']) : null,
        createdAt: new Date(e['created_at']).toISOString(),
      })),
      serverTime: new Date(nowMs).toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post('/:id/accept', requireRole('admin'), async (req: AuthRequest, res, next) => {
  try {
    const orderId = parseIdParam(req.params['id']);
    const actor = `admin:${req.user!.userId}`;

    const acceptedResult = await db.transaction(async (tx) => {
      return transitionOrder(tx, orderId, 'accepted', actor, 'Accepted by admin');
    });

    emitOrderUpdated({
      orderId,
      status: 'accepted',
      riderId: null,
    });
    recordActivity({
      id: `${orderId}-accepted-${acceptedResult.event.createdAt.getTime()}`,
      orderId,
      fromStatus: 'placed',
      toStatus: 'accepted',
      actor,
      message: formatActivityMessage(orderId, 'accepted', actor),
      createdAt: acceptedResult.event.createdAt.toISOString(),
    });

    // Immediately trigger transactional nearest-free-rider auto-assignment
    const assignment = await assignOrder(orderId);

    const [freshOrder] = await db.select().from(orders).where(eq(orders.id, orderId));
    const safeOrder = freshOrder
      ? {
          ...freshOrder,
          otpStatus: getOtpStatus(freshOrder.deliveryOtp, freshOrder.otpVerifiedAt),
          deliveryOtp: freshOrder.otpVerifiedAt ? freshOrder.deliveryOtp : null,
        }
      : freshOrder;

    res.json({
      order: safeOrder,
      assignment,
    });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post(
  '/:id/receive-otp',
  requireRole('admin'),
  validate(receiveOtpSchema),
  async (req: AuthRequest, res, next) => {
    try {
      const orderId = parseIdParam(req.params['id']);
      const { otp, note } = req.body as z.infer<typeof receiveOtpSchema>;
      const actor = `admin:${req.user!.userId}`;

      const [adminUser] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, req.user!.userId));
      const verifierLabel = adminUser ? `${adminUser.name} (${actor})` : actor;

      const verifiedResult = await db.transaction(async (tx) => {
        const locked = await tx.execute(sql`
          SELECT id, status, rider_id, delivery_otp, otp_verified_at
          FROM orders
          WHERE id = ${orderId}
          FOR UPDATE
        `);
        const row = locked.rows[0] as
          | {
              id: number;
              status: 'placed' | 'accepted' | 'rider_assigned' | 'picked_up' | 'delivered' | 'cancelled';
              rider_id: number | null;
              delivery_otp: string | null;
              otp_verified_at: Date | null;
            }
          | undefined;

        if (!row) {
          throw new AppError(404, 'ORDER_NOT_FOUND', `Order #${orderId} not found.`);
        }
        if (!row.delivery_otp) {
          throw new AppError(
            409,
            'OTP_NOT_READY',
            'No rider handover OTP has been generated for this order yet.',
          );
        }
        if (row.otp_verified_at) {
          throw new AppError(
            409,
            'OTP_ALREADY_RECORDED',
            'Rider handover OTP has already been received and recorded for this order.',
          );
        }

        const expectedBuf = Buffer.from(row.delivery_otp, 'utf8');
        const providedBuf = Buffer.from(otp, 'utf8');
        const matches =
          expectedBuf.length === providedBuf.length &&
          crypto.timingSafeEqual(expectedBuf, providedBuf);

        if (!matches) {
          throw new AppError(400, 'INVALID_OTP', 'OTP does not match the rider handover OTP.');
        }

        const verifiedAt = new Date();
        const recordNote = note?.trim() || 'Rider handover OTP verified and recorded by admin';

        const [updated] = await tx
          .update(orders)
          .set({
            otpVerifiedAt: verifiedAt,
            otpVerifiedBy: verifierLabel,
            otpRecordNote: recordNote,
          })
          .where(eq(orders.id, orderId))
          .returning();

        const [event] = await tx
          .insert(orderEvents)
          .values({
            orderId,
            fromStatus: row.status,
            toStatus: row.status,
            actor,
            note: `Received & verified Rider OTP (${otp}) — ${recordNote}`,
          })
          .returning();

        return { updated, event, row };
      });

      emitOrderUpdated({
        orderId,
        status: verifiedResult.row.status,
        riderId: verifiedResult.row.rider_id,
      });

      recordActivity({
        id: `${orderId}-otp-${verifiedResult.event.createdAt.getTime()}`,
        orderId,
        fromStatus: verifiedResult.row.status,
        toStatus: verifiedResult.row.status,
        actor,
        message: `Admin received & recorded Rider OTP for Order #${orderId}`,
        createdAt: verifiedResult.event.createdAt.toISOString(),
      });

      res.json({
        order: verifiedResult.updated,
        otpStatus: 'verified',
        deliveryOtp: verifiedResult.updated.deliveryOtp,
        otpVerifiedAt: verifiedResult.updated.otpVerifiedAt?.toISOString() ?? null,
        otpVerifiedBy: verifiedResult.updated.otpVerifiedBy,
        otpRecordNote: verifiedResult.updated.otpRecordNote,
      });
    } catch (err) {
      next(err);
    }
  },
);

ordersRouter.post('/:id/cancel', requireRole('admin'), async (req: AuthRequest, res, next) => {
  try {
    const orderId = parseIdParam(req.params['id']);
    const actor = `admin:${req.user!.userId}`;

    const cancelResult = await db.transaction(async (tx) => {
      return transitionOrder(tx, orderId, 'cancelled', actor, 'Cancelled by admin', {
        cancelReason: 'admin',
      });
    });

    emitOrderUpdated({
      orderId,
      status: 'cancelled',
      riderId: cancelResult.order.riderId ?? null,
    });
    recordActivity({
      id: `${orderId}-cancelled-${cancelResult.event.createdAt.getTime()}`,
      orderId,
      fromStatus: cancelResult.event.fromStatus,
      toStatus: 'cancelled',
      actor,
      message: formatActivityMessage(orderId, 'cancelled', actor),
      createdAt: cancelResult.event.createdAt.toISOString(),
    });

    res.json({ order: cancelResult.order });
  } catch (err) {
    next(err);
  }
});
