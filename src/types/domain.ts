export type UserRole = 'admin' | 'rider';

export type OrderStatus =
  | 'placed'
  | 'accepted'
  | 'rider_assigned'
  | 'picked_up'
  | 'delivered'
  | 'cancelled';

export type SlaStatus = 'ok' | 'warning' | 'breached';
export type OtpStatus = 'none' | 'pending' | 'verified';

export interface AuthUser {
  userId: number;
  name: string;
  email: string;
  role: UserRole;
  riderId: number | null;
  authProvider?: 'jwt' | 'firebase';
}

export interface StoreItem {
  id: number;
  name: string;
  lat: number;
  lng: number;
}

export interface RiderItem {
  id: number;
  name: string;
  lat: number;
  lng: number;
  isOnline: boolean;
  totalDelivered: number;
  activeOrders: number;
  updatedAt?: string;
}

export interface OrderItem {
  id: number;
  storeId: number;
  storeName: string;
  storeLat: number;
  storeLng: number;
  customerName: string;
  customerLat: number;
  customerLng: number;
  amount: number;
  status: OrderStatus;
  riderId: number | null;
  riderName: string | null;
  assignmentReason: string | null;
  otpStatus?: OtpStatus;
  deliveryOtp?: string | null;
  otpGeneratedAt?: string | null;
  otpVerifiedAt?: string | null;
  otpVerifiedBy?: string | null;
  otpRecordNote?: string | null;
  createdAt: string;
  acceptedAt: string | null;
  assignedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  etaSeconds: number | null;
  slaStatus: SlaStatus;
  remainingKm?: number | null;
}

export interface OtpRecordItem {
  orderId: number;
  storeName: string;
  customerName: string;
  amount: number;
  status: OrderStatus;
  riderId: number | null;
  riderName: string | null;
  otpStatus: 'pending' | 'verified';
  verifiedOtp: string | null;
  otpGeneratedAt: string | null;
  otpVerifiedAt: string | null;
  otpVerifiedBy: string | null;
  otpRecordNote: string | null;
}

export interface OrderEventItem {
  id: number;
  orderId: number;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actor: string;
  note: string | null;
  createdAt: string;
}

export interface ActivityFeedItem {
  id: string;
  orderId: number;
  fromStatus: string | null;
  toStatus: string;
  actor: string;
  message: string;
  createdAt: string;
}

export interface SimState {
  speedMultiplier: 1 | 5 | 10 | 20;
  paused: boolean;
  autoCancelSeconds: number;
  simTickMs: number;
}

export interface ReportsOverview {
  avgDeliveryMinutes: number;
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  activeOrders: number;
  cancelRatePercent: number;
  cancelSplit: {
    admin: number;
    autoTimeout: number;
  };
  ordersPerRider: Array<{
    riderId: number;
    name: string;
    isOnline: boolean;
    delivered: number;
    active: number;
  }>;
  ordersPerHour: Array<{
    hour: string;
    label: string;
    total: number;
    delivered: number;
    cancelled: number;
  }>;
}
