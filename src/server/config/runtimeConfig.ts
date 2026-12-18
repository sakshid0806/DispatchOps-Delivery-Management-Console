import crypto from 'node:crypto';

const ephemeralJwtSecret = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): string {
  return process.env['JWT_SECRET'] || ephemeralJwtSecret;
}

export const SLA_TARGETS = {
  acceptedWaitSeconds: 60,
  assignedWaitSeconds: 240,
  totalDeliverySeconds: 900,
} as const;

export const FAIRNESS_WEIGHTS = {
  distanceKm: 1.0,
  activeOrders: 0.5,
  totalDelivered: 0.02,
} as const;

export const ARRIVE_THRESHOLD_KM = 0.03; // 30 meters
export const BASE_SPEED_KMH = 30;

export interface SimRuntimeState {
  speedMultiplier: 1 | 5 | 10 | 20;
  paused: boolean;
  autoCancelSeconds: number;
  simTickMs: number;
}

const initialSpeed = Number(process.env['SIM_SPEED_MULTIPLIER'] || 1);
const validSpeed =
  initialSpeed === 5 || initialSpeed === 10 || initialSpeed === 20 ? initialSpeed : 1;

const initialAutoCancel = Number(process.env['AUTO_CANCEL_SECONDS'] || 120);

export const simRuntimeState: SimRuntimeState = {
  speedMultiplier: validSpeed,
  paused: false,
  autoCancelSeconds:
    Number.isFinite(initialAutoCancel) && initialAutoCancel >= 20 && initialAutoCancel <= 120
      ? initialAutoCancel
      : 120,
  simTickMs: Number(process.env['SIM_TICK_MS'] || 1000),
};
