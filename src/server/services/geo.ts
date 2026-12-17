import { SLA_TARGETS } from '../config/runtimeConfig.ts';

export interface Coordinates {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function moveTowards(
  from: Coordinates,
  to: Coordinates,
  stepKm: number,
): Coordinates & { arrived: boolean } {
  const distKm = haversineKm(from, to);
  if (distKm <= stepKm || distKm === 0) {
    return { lat: to.lat, lng: to.lng, arrived: true };
  }

  const ratio = stepKm / distKm;
  return {
    lat: from.lat + (to.lat - from.lat) * ratio,
    lng: from.lng + (to.lng - from.lng) * ratio,
    arrived: false,
  };
}

export function computeOrderEtaSeconds(params: {
  status: string;
  riderPos: Coordinates | null;
  storePos: Coordinates;
  customerPos: Coordinates;
  speedKmh: number;
  speedMultiplier: number;
}): number | null {
  const { status, riderPos, storePos, customerPos, speedKmh, speedMultiplier } = params;
  if (!riderPos) return null;

  let remainingKm = 0;
  if (status === 'rider_assigned') {
    remainingKm = haversineKm(riderPos, storePos) + haversineKm(storePos, customerPos);
  } else if (status === 'picked_up') {
    remainingKm = haversineKm(riderPos, customerPos);
  } else {
    return null;
  }

  const effectiveSpeedKmh = Math.max(1, speedKmh * speedMultiplier);
  return Math.max(1, Math.round((remainingKm / effectiveSpeedKmh) * 3600));
}

export type SlaStatus = 'ok' | 'warning' | 'breached';

export function computeSlaStatus(params: {
  status: string;
  createdAt: Date | string;
  acceptedAt: Date | string | null;
  assignedAt: Date | string | null;
  deliveredAt: Date | string | null;
  nowMs?: number;
}): SlaStatus {
  const nowMs = params.nowMs ?? Date.now();
  const createdMs = new Date(params.createdAt).getTime();

  if (params.status === 'cancelled') {
    return 'ok';
  }

  if (params.status === 'delivered') {
    const deliveredMs = params.deliveredAt ? new Date(params.deliveredAt).getTime() : nowMs;
    const totalSec = (deliveredMs - createdMs) / 1000;
    if (totalSec > SLA_TARGETS.totalDeliverySeconds) return 'breached';
    if (totalSec > SLA_TARGETS.totalDeliverySeconds * 0.8) return 'warning';
    return 'ok';
  }

  const totalAgeSec = (nowMs - createdMs) / 1000;
  if (totalAgeSec > SLA_TARGETS.totalDeliverySeconds) {
    return 'breached';
  }

  if (params.status === 'accepted' && params.acceptedAt) {
    const waitSec = (nowMs - new Date(params.acceptedAt).getTime()) / 1000;
    if (waitSec > SLA_TARGETS.acceptedWaitSeconds) return 'breached';
    if (waitSec > SLA_TARGETS.acceptedWaitSeconds * 0.7) return 'warning';
  }

  if (params.status === 'rider_assigned' && params.assignedAt) {
    const pickupWaitSec = (nowMs - new Date(params.assignedAt).getTime()) / 1000;
    if (pickupWaitSec > SLA_TARGETS.assignedWaitSeconds) return 'breached';
    if (pickupWaitSec > SLA_TARGETS.assignedWaitSeconds * 0.75) return 'warning';
  }

  if (totalAgeSec > SLA_TARGETS.totalDeliverySeconds * 0.8) {
    return 'warning';
  }

  return 'ok';
}
