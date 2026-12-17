import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { riders } from '../../db/schema.ts';
import {
  ARRIVE_THRESHOLD_KM,
  BASE_SPEED_KMH,
  simRuntimeState,
} from '../config/runtimeConfig.ts';
import { emitOrderUpdated, emitRidersMoved, recordActivity } from '../realtime/socketHub.ts';
import { assignPendingOrders } from './assignmentService.ts';
import { haversineKm, moveTowards } from './geo.ts';
import { formatActivityMessage, transitionOrder } from './orderStateMachine.ts';

let isTickRunning = false;

interface ActiveJobRow {
  rider_id: number;
  rider_name: string;
  rider_lat: number;
  rider_lng: number;
  is_online: boolean;
  total_delivered: number;
  order_id: number;
  order_status: 'rider_assigned' | 'picked_up';
  customer_lat: number;
  customer_lng: number;
  store_lat: number;
  store_lng: number;
  assigned_at: Date;
}

/**
 * Server-side 1-second simulation tick.
 * Advances active riders toward their store or customer, triggers automatic pickup/delivery
 * transitions through transitionOrder(), and persists all position updates in ONE batched SQL UPDATE.
 */
export async function runSimulationTick(): Promise<void> {
  if (isTickRunning || simRuntimeState.paused) return;
  isTickRunning = true;

  try {
    const stepKm =
      ((BASE_SPEED_KMH * simRuntimeState.speedMultiplier) / 3600) *
      (simRuntimeState.simTickMs / 1000);

    // Load active jobs ordered by rider_id and assigned_at so each rider executes earliest job first
    const activeResult = await db.execute(sql`
      SELECT
        r.id AS rider_id,
        r.name AS rider_name,
        r.lat AS rider_lat,
        r.lng AS rider_lng,
        r.is_online,
        r.total_delivered,
        o.id AS order_id,
        o.status AS order_status,
        o.customer_lat,
        o.customer_lng,
        s.lat AS store_lat,
        s.lng AS store_lng,
        o.assigned_at
      FROM orders o
      INNER JOIN riders r ON r.id = o.rider_id
      INNER JOIN stores s ON s.id = o.store_id
      WHERE o.status IN ('rider_assigned', 'picked_up')
      ORDER BY r.id ASC, o.assigned_at ASC NULLS LAST, o.id ASC
    `);

    const rows = activeResult.rows as unknown as ActiveJobRow[];
    if (rows.length === 0) return;

    // Pick earliest assigned active order per rider
    const currentJobByRider = new Map<number, ActiveJobRow>();
    for (const row of rows) {
      const rId = Number(row.rider_id);
      if (!currentJobByRider.has(rId)) {
        currentJobByRider.set(rId, row);
      }
    }

    const riderUpdates: Array<{
      id: number;
      lat: number;
      lng: number;
      isOnline: boolean;
      totalDelivered: number;
    }> = [];

    const completedTransitions: Array<{
      orderId: number;
      fromStatus: 'rider_assigned' | 'picked_up';
      toStatus: 'picked_up' | 'delivered';
      riderId: number;
      riderName: string;
      createdAt: Date;
    }> = [];

    let anyDelivered = false;

    for (const job of currentJobByRider.values()) {
      const riderId = Number(job.rider_id);
      const orderId = Number(job.order_id);
      const currentPos = { lat: Number(job.rider_lat), lng: Number(job.rider_lng) };
      const targetPos =
        job.order_status === 'rider_assigned'
          ? { lat: Number(job.store_lat), lng: Number(job.store_lng) }
          : { lat: Number(job.customer_lat), lng: Number(job.customer_lng) };

      const distBefore = haversineKm(currentPos, targetPos);
      let nextPos = currentPos;
      let reachedTarget = distBefore <= ARRIVE_THRESHOLD_KM;

      if (!reachedTarget) {
        const moved = moveTowards(currentPos, targetPos, stepKm);
        nextPos = { lat: moved.lat, lng: moved.lng };
        const distAfter = haversineKm(nextPos, targetPos);
        if (moved.arrived || distAfter <= ARRIVE_THRESHOLD_KM) {
          nextPos = targetPos;
          reachedTarget = true;
        }
      } else {
        nextPos = targetPos;
      }

      let totalDelivered = Number(job.total_delivered);

      if (reachedTarget) {
        const nextStatus = job.order_status === 'rider_assigned' ? 'picked_up' : 'delivered';
        const note =
          nextStatus === 'picked_up'
            ? `${job.rider_name} arrived at store`
            : `${job.rider_name} arrived at customer location`;

        const transitionResult = await db.transaction(async (tx) => {
          const res = await transitionOrder(tx, orderId, nextStatus, 'system:sim', note);

          if (nextStatus === 'delivered') {
            const [updatedRider] = await tx
              .update(riders)
              .set({
                totalDelivered: sql`${riders.totalDelivered} + 1`,
              })
              .where(eq(riders.id, riderId))
              .returning({ totalDelivered: riders.totalDelivered });

            if (updatedRider) {
              totalDelivered = updatedRider.totalDelivered;
            }
          }

          return res;
        });

        completedTransitions.push({
          orderId,
          fromStatus: job.order_status,
          toStatus: nextStatus,
          riderId,
          riderName: job.rider_name,
          createdAt: transitionResult.event.createdAt,
        });

        if (nextStatus === 'delivered') {
          anyDelivered = true;
        }
      }

      riderUpdates.push({
        id: riderId,
        lat: nextPos.lat,
        lng: nextPos.lng,
        isOnline: Boolean(job.is_online),
        totalDelivered,
      });
    }

    // Persist all moved rider coordinates in ONE batched UPDATE statement
    if (riderUpdates.length > 0) {
      const valueTuples = riderUpdates.map(
        (u) => sql`(${u.id}::int, ${u.lat}::double precision, ${u.lng}::double precision)`,
      );
      await db.execute(sql`
        UPDATE riders AS r
        SET lat = v.lat,
            lng = v.lng,
            updated_at = now()
        FROM (VALUES ${sql.join(valueTuples, sql`, `)}) AS v(id, lat, lng)
        WHERE r.id = v.id
      `);

      emitRidersMoved(riderUpdates);
    }

    for (const tr of completedTransitions) {
      emitOrderUpdated({
        orderId: tr.orderId,
        status: tr.toStatus,
        riderId: tr.riderId,
      });
      recordActivity({
        id: `${tr.orderId}-${tr.toStatus}-${tr.createdAt.getTime()}`,
        orderId: tr.orderId,
        fromStatus: tr.fromStatus,
        toStatus: tr.toStatus,
        actor: 'system:sim',
        message: formatActivityMessage(tr.orderId, tr.toStatus, 'system:sim', tr.riderName),
        createdAt: tr.createdAt.toISOString(),
      });
    }

    if (anyDelivered) {
      await assignPendingOrders();
    }
  } catch (err) {
    console.error('Error in runSimulationTick:', err);
  } finally {
    isTickRunning = false;
  }
}
