import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { orderEvents, orders, type OrderStatus } from '../../db/schema.ts';
import { AppError } from '../errors.ts';

export function generateDeliveryOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ['accepted', 'cancelled'],
  accepted: ['rider_assigned', 'cancelled'],
  rider_assigned: ['picked_up'],
  picked_up: ['delivered'],
  delivered: [],
  cancelled: [],
};

export interface TransitionExtraFields {
  riderId?: number | null;
  assignmentReason?: string | null;
  cancelReason?: string | null;
}

/**
 * Single state-machine gate for all order status changes.
 * Runs inside an active DB transaction and locks the target order row FOR UPDATE.
 */
export async function transitionOrder(
  tx: any,
  orderId: number,
  toStatus: OrderStatus,
  actor: string,
  note?: string,
  extraFields: TransitionExtraFields = {},
) {
  // Lock the order row exclusively inside the caller's transaction
  const lockedResult = await tx.execute(
    sql`SELECT id, status, rider_id FROM orders WHERE id = ${orderId} FOR UPDATE`,
  );
  const currentRow = lockedResult.rows[0] as
    | { id: number; status: OrderStatus; rider_id: number | null }
    | undefined;

  if (!currentRow) {
    throw new AppError(404, 'ORDER_NOT_FOUND', `Order #${orderId} not found.`);
  }

  const fromStatus = currentRow.status;

  // Explicit documented exception: when a rider toggles Offline before pickup,
  // un-picked orders ('rider_assigned') return to 'accepted' for immediate re-assignment.
  const isOfflineReturnException =
    actor === 'system:rider_offline' &&
    fromStatus === 'rider_assigned' &&
    toStatus === 'accepted';

  const allowedTargets = TRANSITIONS[fromStatus] ?? [];
  if (!isOfflineReturnException && !allowedTargets.includes(toStatus)) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `Invalid status transition: ${fromStatus} -> ${toStatus}`,
    );
  }

  const now = new Date();
  const updatePayload: Record<string, unknown> = {
    status: toStatus,
  };

  if (toStatus === 'accepted') {
    if (isOfflineReturnException) {
      updatePayload['riderId'] = null;
      updatePayload['assignedAt'] = null;
      updatePayload['assignmentReason'] = null;
      updatePayload['deliveryOtp'] = null;
      updatePayload['otpGeneratedAt'] = null;
      updatePayload['otpVerifiedAt'] = null;
      updatePayload['otpVerifiedBy'] = null;
      updatePayload['otpRecordNote'] = null;
    } else {
      updatePayload['acceptedAt'] = now;
    }
  } else if (toStatus === 'rider_assigned') {
    updatePayload['assignedAt'] = now;
    updatePayload['deliveryOtp'] = generateDeliveryOtp();
    updatePayload['otpGeneratedAt'] = now;
    updatePayload['otpVerifiedAt'] = null;
    updatePayload['otpVerifiedBy'] = null;
    updatePayload['otpRecordNote'] = null;
  } else if (toStatus === 'picked_up') {
    updatePayload['pickedUpAt'] = now;
  } else if (toStatus === 'delivered') {
    updatePayload['deliveredAt'] = now;
  } else if (toStatus === 'cancelled') {
    updatePayload['cancelledAt'] = now;
  }

  if (extraFields.riderId !== undefined) {
    updatePayload['riderId'] = extraFields.riderId;
  }
  if (extraFields.assignmentReason !== undefined) {
    updatePayload['assignmentReason'] = extraFields.assignmentReason;
  }
  if (extraFields.cancelReason !== undefined) {
    updatePayload['cancelReason'] = extraFields.cancelReason;
  }

  const [updatedOrder] = await tx
    .update(orders)
    .set(updatePayload)
    .where(eq(orders.id, orderId))
    .returning();

  const [createdEvent] = await tx
    .insert(orderEvents)
    .values({
      orderId,
      fromStatus,
      toStatus,
      actor,
      note: note ?? null,
    })
    .returning();

  return {
    order: updatedOrder,
    event: createdEvent,
    previousRiderId: currentRow.rider_id,
  };
}

export function formatActivityMessage(
  orderId: number,
  toStatus: OrderStatus,
  actor: string,
  riderName?: string,
): string {
  switch (toStatus) {
    case 'placed':
      return `Order #${orderId} placed`;
    case 'accepted':
      return actor === 'system:rider_offline'
        ? `Order #${orderId} returned to queue (rider went offline)`
        : `Order #${orderId} accepted`;
    case 'rider_assigned':
      return riderName
        ? `Order #${orderId} assigned to ${riderName}`
        : `Order #${orderId} assigned to rider`;
    case 'picked_up':
      return riderName
        ? `${riderName} picked up Order #${orderId}`
        : `Order #${orderId} picked up`;
    case 'delivered':
      return riderName
        ? `${riderName} delivered Order #${orderId}`
        : `Order #${orderId} delivered`;
    case 'cancelled':
      return actor === 'system:autocancel'
        ? `Order #${orderId} auto-cancelled (timeout)`
        : `Order #${orderId} cancelled`;
    default:
      return `Order #${orderId} -> ${toStatus}`;
  }
}
