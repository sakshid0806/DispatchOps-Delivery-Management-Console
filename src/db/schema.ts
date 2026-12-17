import {
  boolean,
  doublePrecision,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['admin', 'rider']);

export const orderStatusEnum = pgEnum('order_status', [
  'placed',
  'accepted',
  'rider_assigned',
  'picked_up',
  'delivered',
  'cancelled',
]);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(), // Firebase Auth UID for Google Sign-In users
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  role: userRoleEnum('role').notNull().default('admin'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stores = pgTable('stores', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
});

export const riders = pgTable('riders', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  isOnline: boolean('is_online').default(true).notNull(),
  totalDelivered: integer('total_delivered').default(0).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id),
    customerName: text('customer_name'),
    customerLat: doublePrecision('customer_lat').notNull(),
    customerLng: doublePrecision('customer_lng').notNull(),
    amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
    status: orderStatusEnum('status').notNull().default('placed'),
    riderId: integer('rider_id').references(() => riders.id),
    assignmentReason: text('assignment_reason'),
    deliveryOtp: text('delivery_otp'),
    otpGeneratedAt: timestamp('otp_generated_at', { withTimezone: true }),
    otpVerifiedAt: timestamp('otp_verified_at', { withTimezone: true }),
    otpVerifiedBy: text('otp_verified_by'),
    otpRecordNote: text('otp_record_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
  },
  (table) => [
    index('idx_orders_status').on(table.status),
    index('idx_orders_rider').on(table.riderId, table.status),
  ],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fromStatus: orderStatusEnum('from_status'),
    toStatus: orderStatusEnum('to_status').notNull(),
    actor: text('actor').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_order_events_order').on(table.orderId, table.createdAt)],
);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];
