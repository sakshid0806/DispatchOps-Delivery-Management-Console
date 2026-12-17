import { sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { simRuntimeState } from '../config/runtimeConfig.ts';
import { emitOrderUpdated, recordActivity } from '../realtime/socketHub.ts';
import { formatActivityMessage, transitionOrder } from './orderStateMachine.ts';

let isAutoCancelRunning = false;

export async function runAutoCancelPass(): Promise<number> {
  if (isAutoCancelRunning || simRuntimeState.paused) return 0;
  isAutoCancelRunning = true;

  const cancelledItems: Array<{
    orderId: number;
    createdAt: Date;
  }> = [];

  try {
    const thresholdSeconds = simRuntimeState.autoCancelSeconds;

    await db.transaction(async (tx) => {
      // Use database now() clock + SKIP LOCKED so it survives restarts and is multi-instance safe
      const expired = await tx.execute(sql`
        SELECT id
        FROM orders
        WHERE status = 'placed'
          AND created_at < now() - make_interval(secs => ${thresholdSeconds})
        FOR UPDATE SKIP LOCKED
      `);

      for (const row of expired.rows as Array<{ id: number }>) {
        const orderId = Number(row.id);
        const { event } = await transitionOrder(
          tx,
          orderId,
          'cancelled',
          'system:autocancel',
          `Not accepted within ${thresholdSeconds} seconds`,
          { cancelReason: 'auto_timeout' },
        );
        cancelledItems.push({
          orderId,
          createdAt: event.createdAt,
        });
      }
    });

    for (const item of cancelledItems) {
      emitOrderUpdated({
        orderId: item.orderId,
        status: 'cancelled',
        riderId: null,
      });
      recordActivity({
        id: `${item.orderId}-cancelled-${item.createdAt.getTime()}`,
        orderId: item.orderId,
        fromStatus: 'placed',
        toStatus: 'cancelled',
        actor: 'system:autocancel',
        message: formatActivityMessage(item.orderId, 'cancelled', 'system:autocancel'),
        createdAt: item.createdAt.toISOString(),
      });
    }
  } catch (err) {
    console.error('Error in runAutoCancelPass:', err);
  } finally {
    isAutoCancelRunning = false;
  }

  return cancelledItems.length;
}
