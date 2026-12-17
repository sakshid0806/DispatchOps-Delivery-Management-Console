import type { Server as SocketIOServer } from 'socket.io';
import type { SimRuntimeState } from '../config/runtimeConfig.ts';

export interface ActivityFeedItem {
  id: string;
  orderId: number;
  fromStatus: string | null;
  toStatus: string;
  actor: string;
  message: string;
  createdAt: string;
}

let ioInstance: SocketIOServer | null = null;
const recentActivity: ActivityFeedItem[] = [];
const MAX_ACTIVITY_ITEMS = 30;

export function setSocketServer(io: SocketIOServer): void {
  ioInstance = io;
}

export function getSocketServer(): SocketIOServer | null {
  return ioInstance;
}

export function recordActivity(item: ActivityFeedItem): void {
  recentActivity.unshift(item);
  if (recentActivity.length > MAX_ACTIVITY_ITEMS) {
    recentActivity.length = MAX_ACTIVITY_ITEMS;
  }
  ioInstance?.to('admins').emit('activity:new', item);
}

export function getRecentActivity(): ActivityFeedItem[] {
  return [...recentActivity];
}

export function seedActivityIfEmpty(items: ActivityFeedItem[]): void {
  if (recentActivity.length === 0 && items.length > 0) {
    for (const item of items.slice(0, MAX_ACTIVITY_ITEMS)) {
      recentActivity.push(item);
    }
  }
}

export function emitOrderUpdated(payload: {
  orderId: number;
  status: string;
  riderId: number | null;
  previousRiderId?: number | null;
}): void {
  if (!ioInstance) return;
  ioInstance.to('admins').emit('order:updated', payload);
  if (payload.riderId) {
    ioInstance.to(`rider:${payload.riderId}`).emit('order:updated', payload);
  }
  if (payload.previousRiderId && payload.previousRiderId !== payload.riderId) {
    ioInstance.to(`rider:${payload.previousRiderId}`).emit('order:updated', payload);
  }
}

export function emitRidersMoved(
  ridersSnapshot: Array<{
    id: number;
    lat: number;
    lng: number;
    isOnline: boolean;
    totalDelivered: number;
  }>,
): void {
  if (!ioInstance) return;
  ioInstance.to('admins').emit('riders:moved', {
    riders: ridersSnapshot,
    serverTime: new Date().toISOString(),
  });
  for (const rider of ridersSnapshot) {
    ioInstance.to(`rider:${rider.id}`).emit('rider:moved', {
      rider,
      serverTime: new Date().toISOString(),
    });
  }
}

export function emitSimState(state: SimRuntimeState): void {
  if (!ioInstance) return;
  ioInstance.to('admins').emit('sim:state', state);
}
