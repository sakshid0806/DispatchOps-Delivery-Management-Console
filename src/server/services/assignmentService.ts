import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { orders, stores } from '../../db/schema.ts';
import { FAIRNESS_WEIGHTS } from '../config/runtimeConfig.ts';
import { emitOrderUpdated, recordActivity } from '../realtime/socketHub.ts';
import { haversineKm } from './geo.ts';
import { formatActivityMessage, transitionOrder } from './orderStateMachine.ts';

interface CandidateRiderRow {
  id: number;
  name: string;
  lat: number;
  lng: number;
  total_delivered: number;
  active_orders: number;
}

export interface ScoredCandidate {
  id: number;
  name: string;
  distanceKm: number;
  activeOrders: number;
  totalDelivered: number;
  score: number;
}

export function scoreAndRankRiders(
  candidates: CandidateRiderRow[],
  store: { lat: number; lng: number },
): ScoredCandidate[] {
  return candidates
    .filter((r) => Number(r.active_orders) < 2)
    .map((r) => {
      const distanceKm = haversineKm({ lat: r.lat, lng: r.lng }, store);
      const activeOrders = Number(r.active_orders);
      const totalDelivered = Number(r.total_delivered);
      const score =
        FAIRNESS_WEIGHTS.distanceKm * distanceKm +
        FAIRNESS_WEIGHTS.activeOrders * activeOrders +
        FAIRNESS_WEIGHTS.totalDelivered * totalDelivered;

      return {
        id: r.id,
        name: r.name,
        distanceKm,
        activeOrders,
        totalDelivered,
        score,
      };
    })
    .sort((a, b) => {
      if (Math.abs(a.score - b.score) > 1e-6) return a.score - b.score;
      if (a.activeOrders !== b.activeOrders) return a.activeOrders - b.activeOrders;
      if (a.totalDelivered !== b.totalDelivered) return a.totalDelivered - b.totalDelivered;
      return a.id - b.id;
    });
}

/**
 * Transactionally assigns an accepted order to the best eligible online rider (< 2 active orders).
 * Uses SELECT ... FOR UPDATE on the order and candidate rider rows ordered by id to avoid deadlocks
 * and enforce the 2-order cap under parallel accepts.
 */
export async function assignOrder(orderId: number): Promise<{
  assigned: boolean;
  riderId?: number;
  riderName?: string;
  assignmentReason?: string;
}> {
  let postCommitPayload: {
    orderId: number;
    riderId: number;
    riderName: string;
    assignmentReason: string;
    note: string;
    createdAt: Date;
  } | null = null;

  await db.transaction(async (tx) => {
    // 1. Lock the order row and verify it is still 'accepted' with no rider assigned
    const orderLock = await tx.execute(
      sql`SELECT id, store_id, status, rider_id FROM orders WHERE id = ${orderId} FOR UPDATE`,
    );
    const orderRow = orderLock.rows[0] as
      | { id: number; store_id: number; status: string; rider_id: number | null }
      | undefined;

    if (!orderRow || orderRow.status !== 'accepted' || orderRow.rider_id !== null) {
      return;
    }

    const [store] = await tx
      .select()
      .from(stores)
      .where(eq(stores.id, orderRow.store_id));

    if (!store) return;

    // 2. Lock online rider rows in consistent id order to prevent deadlocks and serialize capacity checks
    const lockedRidersResult = await tx.execute(sql`
      SELECT id, name, lat, lng, total_delivered
      FROM riders
      WHERE is_online = true
      ORDER BY id ASC
      FOR UPDATE
    `);

    const lockedRiders = lockedRidersResult.rows as Array<{
      id: number;
      name: string;
      lat: number;
      lng: number;
      total_delivered: number;
    }>;

    if (lockedRiders.length === 0) {
      return;
    }

    // 3. Compute active order counts inside the same transaction after acquiring rider row locks
    const activeCountsResult = await tx.execute(sql`
      SELECT rider_id, COUNT(*)::int AS active_orders
      FROM orders
      WHERE rider_id IS NOT NULL
        AND status IN ('rider_assigned', 'picked_up')
      GROUP BY rider_id
    `);

    const activeMap = new Map<number, number>();
    for (const row of activeCountsResult.rows as Array<{
      rider_id: number;
      active_orders: number;
    }>) {
      activeMap.set(Number(row.rider_id), Number(row.active_orders));
    }

    const candidates: CandidateRiderRow[] = lockedRiders.map((r) => ({
      ...r,
      active_orders: activeMap.get(r.id) ?? 0,
    }));

    const ranked = scoreAndRankRiders(candidates, { lat: store.lat, lng: store.lng });
    if (ranked.length === 0) {
      // All online riders currently hold 2 active orders; keep status 'accepted' for retry loop
      return;
    }

    const best = ranked[0]!;
    const runnerUp = ranked[1];

    const distPart = best.distanceKm.toFixed(2);
    const loadPart = (FAIRNESS_WEIGHTS.activeOrders * best.activeOrders).toFixed(2);
    const fairPart = (FAIRNESS_WEIGHTS.totalDelivered * best.totalDelivered).toFixed(2);

    const assignmentReason = runnerUp
      ? `Picked ${best.name}: ${distPart} km away, ${best.activeOrders} active (Score ${best.score.toFixed(2)} = dist ${distPart} + load ${loadPart} + fairness ${fairPart}). Next best: ${runnerUp.name} at ${runnerUp.distanceKm.toFixed(2)} km.`
      : `Picked ${best.name}: ${distPart} km away, ${best.activeOrders} active (Score ${best.score.toFixed(2)} = dist ${distPart} + load ${loadPart} + fairness ${fairPart}).`;

    const top3Note = ranked
      .slice(0, 3)
      .map(
        (c, i) =>
          `#${i + 1} ${c.name} (${c.distanceKm.toFixed(2)}km, ${c.activeOrders} active, score ${c.score.toFixed(2)})`,
      )
      .join(' | ');

    const { event } = await transitionOrder(
      tx,
      orderId,
      'rider_assigned',
      'system:assign',
      `Top candidates: ${top3Note}`,
      {
        riderId: best.id,
        assignmentReason,
      },
    );

    postCommitPayload = {
      orderId,
      riderId: best.id,
      riderName: best.name,
      assignmentReason,
      note: top3Note,
      createdAt: event.createdAt,
    };
  });

  if (!postCommitPayload) {
    return { assigned: false };
  }

  const committed = postCommitPayload as {
    orderId: number;
    riderId: number;
    riderName: string;
    assignmentReason: string;
    note: string;
    createdAt: Date;
  };

  emitOrderUpdated({
    orderId: committed.orderId,
    status: 'rider_assigned',
    riderId: committed.riderId,
  });

  recordActivity({
    id: `${committed.orderId}-rider_assigned-${committed.createdAt.getTime()}`,
    orderId: committed.orderId,
    fromStatus: 'accepted',
    toStatus: 'rider_assigned',
    actor: 'system:assign',
    message: formatActivityMessage(
      committed.orderId,
      'rider_assigned',
      'system:assign',
      committed.riderName,
    ),
    createdAt: committed.createdAt.toISOString(),
  });

  return {
    assigned: true,
    riderId: committed.riderId,
    riderName: committed.riderName,
    assignmentReason: committed.assignmentReason,
  };
}

let isAssignLoopRunning = false;

export async function assignPendingOrders(): Promise<number> {
  if (isAssignLoopRunning) return 0;
  isAssignLoopRunning = true;
  let assignedCount = 0;

  try {
    const pending = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.status, 'accepted'), isNull(orders.riderId)))
      .orderBy(asc(orders.createdAt), asc(orders.id));

    for (const row of pending) {
      const res = await assignOrder(row.id);
      if (res.assigned) {
        assignedCount += 1;
      }
    }
  } catch (err) {
    console.error('Error in assignPendingOrders:', err);
  } finally {
    isAssignLoopRunning = false;
  }

  return assignedCount;
}
