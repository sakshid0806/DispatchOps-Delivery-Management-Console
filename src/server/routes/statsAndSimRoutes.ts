import { asc, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { orderEvents, orders, stores } from '../../db/schema.ts';
import { simRuntimeState } from '../config/runtimeConfig.ts';
import { AppError } from '../errors.ts';
import { type AuthRequest, requireRole, validate } from '../middleware/auth.ts';
import {
  emitOrderUpdated,
  emitSimState,
  getRecentActivity,
  recordActivity,
  seedActivityIfEmpty,
} from '../realtime/socketHub.ts';
import { formatActivityMessage } from '../services/orderStateMachine.ts';

export const storesRouter = Router();
export const statsRouter = Router();
export const reportsRouter = Router();
export const simRouter = Router();

storesRouter.get('/', async (_req, res, next) => {
  try {
    const list = await db.select().from(stores).orderBy(asc(stores.id));
    res.json({ stores: list });
  } catch (err) {
    next(err);
  }
});

statsRouter.get('/summary', requireRole('admin'), async (_req, res, next) => {
  try {
    const countsResult = await db.execute(sql`
      SELECT status, COUNT(*)::int AS cnt
      FROM orders
      GROUP BY status
    `);

    const counts: Record<string, number> = {
      placed: 0,
      accepted: 0,
      rider_assigned: 0,
      picked_up: 0,
      delivered: 0,
      cancelled: 0,
    };

    for (const row of countsResult.rows as Array<{ status: string; cnt: number }>) {
      counts[row.status] = Number(row.cnt);
    }

    // Seed activity feed buffer from latest DB events if server restarted
    if (getRecentActivity().length === 0) {
      const latestEvents = await db.execute(sql`
        SELECT oe.id, oe.order_id, oe.from_status, oe.to_status, oe.actor, oe.created_at, r.name AS rider_name
        FROM order_events oe
        INNER JOIN orders o ON o.id = oe.order_id
        LEFT JOIN riders r ON r.id = o.rider_id
        ORDER BY oe.created_at DESC, oe.id DESC
        LIMIT 30
      `);

      seedActivityIfEmpty(
        (latestEvents.rows as Array<Record<string, any>>).map((e) => ({
          id: `${e['order_id']}-${e['to_status']}-${e['id']}`,
          orderId: Number(e['order_id']),
          fromStatus: e['from_status'] ? String(e['from_status']) : null,
          toStatus: String(e['to_status']),
          actor: String(e['actor']),
          message: formatActivityMessage(
            Number(e['order_id']),
            e['to_status'],
            String(e['actor']),
            e['rider_name'] ? String(e['rider_name']) : undefined,
          ),
          createdAt: new Date(e['created_at']).toISOString(),
        })),
      );
    }

    res.json({
      counts,
      simState: simRuntimeState,
      activity: getRecentActivity(),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

statsRouter.get('/heatmap', requireRole('admin'), async (_req, res, next) => {
  try {
    const result = await db.execute(sql`
      SELECT customer_lat AS lat, customer_lng AS lng, amount::float8 AS amount
      FROM orders
      WHERE created_at >= now() - interval '30 minutes'
      ORDER BY created_at DESC
      LIMIT 500
    `);

    const points = (result.rows as Array<{ lat: number; lng: number; amount: number }>).map(
      (r) => ({
        lat: Number(r.lat),
        lng: Number(r.lng),
        amount: Number(r.amount),
      }),
    );

    res.json({ points });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/overview', requireRole('admin'), async (_req, res, next) => {
  try {
    const summaryResult = await db.execute(sql`
      SELECT
        COUNT(*)::int AS total_orders,
        COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered_orders,
        COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_orders,
        COUNT(*) FILTER (WHERE status = 'cancelled' AND cancel_reason = 'admin')::int AS admin_cancelled,
        COUNT(*) FILTER (WHERE status = 'cancelled' AND cancel_reason = 'auto_timeout')::int AS auto_timeout_cancelled,
        COUNT(*) FILTER (WHERE status IN ('placed', 'accepted', 'rider_assigned', 'picked_up'))::int AS active_orders,
        ROUND(AVG(EXTRACT(EPOCH FROM (delivered_at - created_at)) / 60.0) FILTER (WHERE status = 'delivered' AND delivered_at IS NOT NULL)::numeric, 1)::float8 AS avg_delivery_minutes
      FROM orders
    `);

    const riderBreakdownResult = await db.execute(sql`
      SELECT
        r.id AS rider_id,
        r.name,
        r.is_online,
        r.total_delivered,
        COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered_orders,
        COUNT(o.id) FILTER (WHERE o.status IN ('rider_assigned', 'picked_up'))::int AS active_orders
      FROM riders r
      LEFT JOIN orders o ON o.rider_id = r.id
      GROUP BY r.id
      ORDER BY r.id ASC
    `);

    const hourlyResult = await db.execute(sql`
      WITH hours AS (
        SELECT generate_series(
          date_trunc('hour', now() - interval '23 hours'),
          date_trunc('hour', now()),
          interval '1 hour'
        ) AS hour_bucket
      )
      SELECT
        h.hour_bucket,
        COUNT(o.id)::int AS total,
        COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered,
        COUNT(o.id) FILTER (WHERE o.status = 'cancelled')::int AS cancelled
      FROM hours h
      LEFT JOIN orders o ON date_trunc('hour', o.created_at) = h.hour_bucket
      GROUP BY h.hour_bucket
      ORDER BY h.hour_bucket ASC
    `);

    const summary = summaryResult.rows[0] as Record<string, any>;
    const totalOrders = Number(summary['total_orders'] ?? 0);
    const cancelledOrders = Number(summary['cancelled_orders'] ?? 0);

    res.json({
      avgDeliveryMinutes:
        summary['avg_delivery_minutes'] != null ? Number(summary['avg_delivery_minutes']) : 0,
      totalOrders,
      deliveredOrders: Number(summary['delivered_orders'] ?? 0),
      cancelledOrders,
      activeOrders: Number(summary['active_orders'] ?? 0),
      cancelRatePercent:
        totalOrders > 0 ? Number(((cancelledOrders / totalOrders) * 100).toFixed(1)) : 0,
      cancelSplit: {
        admin: Number(summary['admin_cancelled'] ?? 0),
        autoTimeout: Number(summary['auto_timeout_cancelled'] ?? 0),
      },
      ordersPerRider: (riderBreakdownResult.rows as Array<Record<string, any>>).map((r) => ({
        riderId: Number(r['rider_id']),
        name: String(r['name']),
        isOnline: Boolean(r['is_online']),
        delivered: Math.max(Number(r['delivered_orders']), Number(r['total_delivered'])),
        active: Number(r['active_orders']),
      })),
      ordersPerHour: (hourlyResult.rows as Array<Record<string, any>>).map((h) => {
        const dt = new Date(h['hour_bucket']);
        return {
          hour: dt.toISOString(),
          label: dt.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }),
          total: Number(h['total']),
          delivered: Number(h['delivered']),
          cancelled: Number(h['cancelled']),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// Simulation controls (admin only)
simRouter.get('/state', requireRole('admin'), (_req, res) => {
  res.json(simRuntimeState);
});

const speedSchema = z.object({
  multiplier: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(20)]),
});

simRouter.post('/speed', requireRole('admin'), validate(speedSchema), (req, res) => {
  const { multiplier } = req.body as z.infer<typeof speedSchema>;
  simRuntimeState.speedMultiplier = multiplier;
  emitSimState(simRuntimeState);
  res.json(simRuntimeState);
});

simRouter.post('/pause', requireRole('admin'), (_req, res) => {
  simRuntimeState.paused = true;
  emitSimState(simRuntimeState);
  res.json(simRuntimeState);
});

simRouter.post('/resume', requireRole('admin'), (_req, res) => {
  simRuntimeState.paused = false;
  emitSimState(simRuntimeState);
  res.json(simRuntimeState);
});

const autoCancelSchema = z.object({
  seconds: z.coerce.number().int().min(20).max(300),
});

simRouter.post('/autocancel', requireRole('admin'), validate(autoCancelSchema), (req, res) => {
  const { seconds } = req.body as z.infer<typeof autoCancelSchema>;
  simRuntimeState.autoCancelSeconds = seconds;
  emitSimState(simRuntimeState);
  res.json(simRuntimeState);
});

const spawnSchema = z.object({
  count: z.coerce.number().int().min(1).max(25).default(1),
  storeId: z.coerce.number().int().positive().optional(),
});

const SAMPLE_CUSTOMER_NAMES = [
  'Aarav Kulkarni',
  'Priya Deshmukh',
  'Rohan Joshi',
  'SnehaPatil',
  'Vikram Shinde',
  'Neha Verma',
  'Kabir Sharma',
  'Ananya Iyer',
  'Siddharth Nair',
  'Meera Deshpande',
];

simRouter.post('/spawn', requireRole('admin'), validate(spawnSchema), async (req: AuthRequest, res, next) => {
  try {
    const { count, storeId } = req.body as z.infer<typeof spawnSchema>;
    const allStores = await db.select().from(stores).orderBy(asc(stores.id));
    if (allStores.length === 0) {
      throw new AppError(400, 'NO_STORES', 'No stores available in database.');
    }

    const fixedStore = storeId ? allStores.find((s) => s.id === storeId) : undefined;
    if (storeId && !fixedStore) {
      throw new AppError(400, 'STORE_NOT_FOUND', `Store #${storeId} not found.`);
    }

    const actor = `admin:${req.user!.userId}`;
    const createdOrders: Array<{ id: number; storeName: string; createdAt: Date }> = [];

    await db.transaction(async (tx) => {
      for (let i = 0; i < count; i++) {
        const chosenStore =
          fixedStore ?? allStores[Math.floor(Math.random() * allStores.length)]!;
        // Random coordinate offset within ~1.2 - 3.5 km of the store
        const latOffset = (Math.random() - 0.5) * 0.045;
        const lngOffset = (Math.random() - 0.5) * 0.045;
        const amount = Math.floor(150 + Math.random() * 1450);
        const customerName =
          SAMPLE_CUSTOMER_NAMES[Math.floor(Math.random() * SAMPLE_CUSTOMER_NAMES.length)]!;

        const [order] = await tx
          .insert(orders)
          .values({
            storeId: chosenStore.id,
            customerName,
            customerLat: Number((chosenStore.lat + latOffset).toFixed(6)),
            customerLng: Number((chosenStore.lng + lngOffset).toFixed(6)),
            amount: amount.toFixed(2),
            status: 'placed',
          })
          .returning();

        const [event] = await tx
          .insert(orderEvents)
          .values({
            orderId: order.id,
            fromStatus: null,
            toStatus: 'placed',
            actor,
            note: `Spawned near ${chosenStore.name}`,
          })
          .returning();

        createdOrders.push({
          id: order.id,
          storeName: chosenStore.name,
          createdAt: event.createdAt,
        });
      }
    });

    for (const item of createdOrders) {
      emitOrderUpdated({ orderId: item.id, status: 'placed', riderId: null });
      recordActivity({
        id: `${item.id}-placed-spawn-${item.createdAt.getTime()}`,
        orderId: item.id,
        fromStatus: null,
        toStatus: 'placed',
        actor,
        message: formatActivityMessage(item.id, 'placed', actor),
        createdAt: item.createdAt.toISOString(),
      });
    }

    res.status(201).json({
      spawned: createdOrders.length,
      orderIds: createdOrders.map((o) => o.id),
    });
  } catch (err) {
    next(err);
  }
});
