import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { firebaseAuth } from '../lib/firebase.ts';
import type { ActivityFeedItem, SimState } from '../types/domain.ts';

export interface RiderMovePayload {
  riders: Array<{
    id: number;
    lat: number;
    lng: number;
    isOnline: boolean;
    totalDelivered: number;
  }>;
  serverTime: string;
}

interface UseSocketOptions {
  enabled: boolean;
  jwtToken: string | null;
  onOrderUpdated?: () => void;
  onRidersMoved?: (payload: RiderMovePayload) => void;
  onSingleRiderMoved?: (payload: {
    rider: { id: number; lat: number; lng: number; isOnline: boolean; totalDelivered: number };
    serverTime: string;
  }) => void;
  onActivityNew?: (item: ActivityFeedItem) => void;
  onSimState?: (state: SimState) => void;
}

export function useSocket({
  enabled,
  jwtToken,
  onOrderUpdated,
  onRidersMoved,
  onSingleRiderMoved,
  onActivityNew,
  onSimState,
}: UseSocketOptions) {
  const [connected, setConnected] = useState(false);
  const callbacksRef = useRef({
    onOrderUpdated,
    onRidersMoved,
    onSingleRiderMoved,
    onActivityNew,
    onSimState,
  });
  callbacksRef.current = {
    onOrderUpdated,
    onRidersMoved,
    onSingleRiderMoved,
    onActivityNew,
    onSimState,
  };

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let socket: Socket | null = null;
    let active = true;

    async function connectSocket() {
      let token = jwtToken;
      if (!token && firebaseAuth.currentUser) {
        token = await firebaseAuth.currentUser.getIdToken();
      }
      if (!token || !active) return;

      socket = io({
        auth: { token },
        transports: ['websocket', 'polling'],
      });

      socket.on('connect', () => {
        if (active) setConnected(true);
      });

      socket.on('disconnect', () => {
        if (active) setConnected(false);
      });

      socket.on('connect_error', () => {
        if (active) setConnected(false);
      });

      socket.on('order:updated', () => {
        callbacksRef.current.onOrderUpdated?.();
      });

      socket.on('riders:moved', (payload: RiderMovePayload) => {
        callbacksRef.current.onRidersMoved?.(payload);
      });

      socket.on('rider:moved', (payload: any) => {
        callbacksRef.current.onSingleRiderMoved?.(payload);
      });

      socket.on('activity:new', (item: ActivityFeedItem) => {
        callbacksRef.current.onActivityNew?.(item);
      });

      socket.on('sim:state', (state: SimState) => {
        callbacksRef.current.onSimState?.(state);
      });
    }

    void connectSocket();

    return () => {
      active = false;
      setConnected(false);
      socket?.disconnect();
    };
  }, [enabled, jwtToken]);

  return { connected };
}
