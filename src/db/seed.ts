import 'dotenv/config';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { db, pool } from './index.ts';
import { orderEvents, orders, riders, stores, users } from './schema.ts';

function generateSeedOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

const NAGPUR_STORES = [
  { name: 'Sitabuldi Fresh Hub', lat: 21.1458, lng: 79.0882 },
  { name: 'Dharampeth Kitchens', lat: 21.1419, lng: 79.0604 },
  { name: 'Civil Lines Mart', lat: 21.1544, lng: 79.0762 },
  { name: 'Sadar Express Depot', lat: 21.1609, lng: 79.0825 },
  { name: 'Pratap Nagar Pantry', lat: 21.1165, lng: 79.0512 },
];

const RIDER_SEEDS = [
  { name: 'Ravi Deshmukh', lat: 21.1482, lng: 79.0841 },
  { name: 'Amit Tiwari', lat: 21.1395, lng: 79.0655 },
  { name: 'Vikram Meshram', lat: 21.1571, lng: 79.0792 },
  { name: 'Suresh Pawar', lat: 21.1632, lng: 79.0875 },
  { name: 'Kiran Wankhede', lat: 21.1211, lng: 79.0558 },
  { name: 'Deepak Borkar', lat: 21.1338, lng: 79.0921 },
  { name: 'Nikhil Chavan', lat: 21.1512, lng: 79.0623 },
  { name: 'Manoj Raut', lat: 21.1275, lng: 79.0734 },
  { name: 'Prashant Kale', lat: 21.1665, lng: 79.0711 },
  { name: 'Rahul Gedam', lat: 21.1426, lng: 79.0985 },
];

const CUSTOMER_NAMES = [
  'Aarav Kulkarni',
  'Priya Deshmukh',
  'Rohan Joshi',
  'Sneha Patil',
  'Vikram Shinde',
  'Neha Verma',
  'Kabir Sharma',
  'Ananya Iyer',
  'Siddharth Nair',
  'Meera Deshpande',
  'Omkar Gokhale',
  'Tanvi Bhosale',
];

function randomCustomerNear(store: { lat: number; lng: number }) {
  // Within ~0.8 to 4.8 km of store
  const angle = Math.random() * Math.PI * 2;
  const radiusDeg = 0.008 + Math.random() * 0.036;
  return {
    lat: Number((store.lat + Math.sin(angle) * radiusDeg).toFixed(6)),
    lng: Number((store.lng + Math.cos(angle) * radiusDeg).toFixed(6)),
  };
}

function randomAmount(): string {
  return (120 + Math.floor(Math.random() * 1680)).toFixed(2);
}

export async function runSeed() {
  console.log('Resetting database tables and seeding Nagpur fleet & 200 orders...');

  await db.delete(orderEvents);
  await db.delete(orders);
  await db.delete(riders);
  await db.delete(stores);
  await db.delete(users);

  const adminHash = await bcrypt.hash('Admin@123', 10);
  const riderHash = await bcrypt.hash('Rider@123', 10);

  await db.insert(users).values({
    name: 'Operations Admin',
    email: 'admin@demo.com',
    passwordHash: adminHash,
    role: 'admin',
  });

  const insertedStores = await db.insert(stores).values(NAGPUR_STORES).returning();

  const insertedRiders: Array<{ id: number; name: string; lat: number; lng: number }> = [];
  for (let i = 0; i < RIDER_SEEDS.length; i++) {
    const seed = RIDER_SEEDS[i]!;
    const [riderUser] = await db
      .insert(users)
      .values({
        name: seed.name,
        email: `rider${i + 1}@demo.com`,
        passwordHash: riderHash,
        role: 'rider',
      })
      .returning();

    const [rider] = await db
      .insert(riders)
      .values({
        userId: riderUser.id,
        name: seed.name,
        lat: seed.lat,
        lng: seed.lng,
        isOnline: true,
        totalDelivered: 0,
      })
      .returning();

    insertedRiders.push(rider);
  }

  const now = Date.now();
  const riderDeliveredCounts = new Map<number, number>();
  for (const r of insertedRiders) {
    riderDeliveredCounts.set(r.id, 0);
  }

  const orderEventRows: Array<{
    orderId: number;
    fromStatus: 'placed' | 'accepted' | 'rider_assigned' | 'picked_up' | 'delivered' | 'cancelled' | null;
    toStatus: 'placed' | 'accepted' | 'rider_assigned' | 'picked_up' | 'delivered' | 'cancelled';
    actor: string;
    note: string;
    createdAt: Date;
  }> = [];

  // 1. 122 Delivered orders spread across the past 20 hours
  for (let i = 0; i < 122; i++) {
    const store = insertedStores[i % insertedStores.length]!;
    const rider = insertedRiders[i % insertedRiders.length]!;
    const cust = randomCustomerNear(store);

    const minutesAgo = 30 + Math.floor(Math.random() * 1150);
    const createdAt = new Date(now - minutesAgo * 60_000);
    const acceptedAt = new Date(createdAt.getTime() + (20 + Math.floor(Math.random() * 40)) * 1000);
    const assignedAt = new Date(acceptedAt.getTime() + 1000);
    const pickedUpAt = new Date(assignedAt.getTime() + (120 + Math.floor(Math.random() * 240)) * 1000);
    const deliveredAt = new Date(pickedUpAt.getTime() + (180 + Math.floor(Math.random() * 360)) * 1000);

    const otpCode = generateSeedOtp();
    const otpVerified = i % 5 !== 0; // ~80% verified by admin for audit record history
    const otpVerifiedAt = otpVerified ? new Date(assignedAt.getTime() + 18_000) : null;

    const [order] = await db
      .insert(orders)
      .values({
        storeId: store.id,
        customerName: CUSTOMER_NAMES[i % CUSTOMER_NAMES.length]!,
        customerLat: cust.lat,
        customerLng: cust.lng,
        amount: randomAmount(),
        status: 'delivered',
        riderId: rider.id,
        assignmentReason: `Picked ${rider.name}: nearest available rider near ${store.name}.`,
        deliveryOtp: otpCode,
        otpGeneratedAt: assignedAt,
        otpVerifiedAt,
        otpVerifiedBy: otpVerified ? 'Operations Admin (admin:1)' : null,
        otpRecordNote: otpVerified ? 'Verified rider handover OTP at dispatch' : null,
        createdAt,
        acceptedAt,
        assignedAt,
        pickedUpAt,
        deliveredAt,
      })
      .returning();

    riderDeliveredCounts.set(rider.id, (riderDeliveredCounts.get(rider.id) ?? 0) + 1);

    orderEventRows.push(
      { orderId: order.id, fromStatus: null, toStatus: 'placed', actor: 'admin:1', note: `Order placed at ${store.name}`, createdAt },
      { orderId: order.id, fromStatus: 'placed', toStatus: 'accepted', actor: 'admin:1', note: 'Accepted by admin', createdAt: acceptedAt },
      { orderId: order.id, fromStatus: 'accepted', toStatus: 'rider_assigned', actor: 'system:assign', note: `Assigned to ${rider.name}`, createdAt: assignedAt },
    );
    if (otpVerified && otpVerifiedAt) {
      orderEventRows.push({
        orderId: order.id,
        fromStatus: 'rider_assigned',
        toStatus: 'rider_assigned',
        actor: 'admin:1',
        note: `Received & verified Rider OTP (${otpCode}) — Verified rider handover OTP at dispatch`,
        createdAt: otpVerifiedAt,
      });
    }
    orderEventRows.push(
      { orderId: order.id, fromStatus: 'rider_assigned', toStatus: 'picked_up', actor: 'system:sim', note: `${rider.name} picked up order`, createdAt: pickedUpAt },
      { orderId: order.id, fromStatus: 'picked_up', toStatus: 'delivered', actor: 'system:sim', note: `${rider.name} delivered order`, createdAt: deliveredAt },
    );
  }

  // Update each rider's totalDelivered count accurately
  for (const [riderId, count] of riderDeliveredCounts.entries()) {
    await db.execute(sql`UPDATE riders SET total_delivered = ${count} WHERE id = ${riderId}`);
  }

  // 2. 25 Cancelled orders (10 admin, 15 auto_timeout)
  for (let i = 0; i < 25; i++) {
    const store = insertedStores[i % insertedStores.length]!;
    const cust = randomCustomerNear(store);
    const isTimeout = i >= 10;
    const minutesAgo = 15 + Math.floor(Math.random() * 900);
    const createdAt = new Date(now - minutesAgo * 60_000);
    const cancelledAt = new Date(createdAt.getTime() + (isTimeout ? 120_000 : 45_000));

    const [order] = await db
      .insert(orders)
      .values({
        storeId: store.id,
        customerName: CUSTOMER_NAMES[(i + 3) % CUSTOMER_NAMES.length]!,
        customerLat: cust.lat,
        customerLng: cust.lng,
        amount: randomAmount(),
        status: 'cancelled',
        createdAt,
        cancelledAt,
        cancelReason: isTimeout ? 'auto_timeout' : 'admin',
      })
      .returning();

    orderEventRows.push(
      { orderId: order.id, fromStatus: null, toStatus: 'placed', actor: 'admin:1', note: `Order placed at ${store.name}`, createdAt },
      {
        orderId: order.id,
        fromStatus: 'placed',
        toStatus: 'cancelled',
        actor: isTimeout ? 'system:autocancel' : 'admin:1',
        note: isTimeout ? 'Not accepted within 120 seconds' : 'Cancelled by admin',
        createdAt: cancelledAt,
      },
    );
  }

  // 3. 19 Placed orders (recent timestamps so countdown bars are alive)
  for (let i = 0; i < 19; i++) {
    const store = insertedStores[i % insertedStores.length]!;
    const cust = randomCustomerNear(store);
    const ageSec = 5 + i * 4;
    const createdAt = new Date(now - ageSec * 1000);

    const [order] = await db
      .insert(orders)
      .values({
        storeId: store.id,
        customerName: CUSTOMER_NAMES[(i + 5) % CUSTOMER_NAMES.length]!,
        customerLat: cust.lat,
        customerLng: cust.lng,
        amount: randomAmount(),
        status: 'placed',
        createdAt,
      })
      .returning();

    orderEventRows.push({
      orderId: order.id,
      fromStatus: null,
      toStatus: 'placed',
      actor: 'admin:1',
      note: `Order placed at ${store.name}`,
      createdAt,
    });
  }

  // 4. 18 Accepted orders (waiting for available rider capacity)
  for (let i = 0; i < 18; i++) {
    const store = insertedStores[i % insertedStores.length]!;
    const cust = randomCustomerNear(store);
    const createdAt = new Date(now - (45 + i * 5) * 1000);
    const acceptedAt = new Date(createdAt.getTime() + 15_000);

    const [order] = await db
      .insert(orders)
      .values({
        storeId: store.id,
        customerName: CUSTOMER_NAMES[(i + 7) % CUSTOMER_NAMES.length]!,
        customerLat: cust.lat,
        customerLng: cust.lng,
        amount: randomAmount(),
        status: 'accepted',
        createdAt,
        acceptedAt,
      })
      .returning();

    orderEventRows.push(
      { orderId: order.id, fromStatus: null, toStatus: 'placed', actor: 'admin:1', note: `Order placed at ${store.name}`, createdAt },
      { orderId: order.id, fromStatus: 'placed', toStatus: 'accepted', actor: 'admin:1', note: 'Accepted by admin', createdAt: acceptedAt },
    );
  }

  // 5. Active orders (8 rider_assigned + 8 picked_up = 16 total), strictly respecting max 2 active per rider!
  // Distribution across 10 riders: riders 0..6 get 2 active orders, riders 7..8 get 1 active order, rider 9 gets 0 (free!)
  const activeAssignments: Array<{ riderIndex: number; status: 'rider_assigned' | 'picked_up' }> = [
    { riderIndex: 0, status: 'picked_up' },
    { riderIndex: 0, status: 'rider_assigned' },
    { riderIndex: 1, status: 'picked_up' },
    { riderIndex: 1, status: 'rider_assigned' },
    { riderIndex: 2, status: 'picked_up' },
    { riderIndex: 2, status: 'rider_assigned' },
    { riderIndex: 3, status: 'picked_up' },
    { riderIndex: 3, status: 'rider_assigned' },
    { riderIndex: 4, status: 'picked_up' },
    { riderIndex: 4, status: 'rider_assigned' },
    { riderIndex: 5, status: 'picked_up' },
    { riderIndex: 5, status: 'rider_assigned' },
    { riderIndex: 6, status: 'picked_up' },
    { riderIndex: 6, status: 'rider_assigned' },
    { riderIndex: 7, status: 'picked_up' },
    { riderIndex: 8, status: 'rider_assigned' },
  ];

  const riderPositioned = new Set<number>();

  for (let i = 0; i < activeAssignments.length; i++) {
    const spec = activeAssignments[i]!;
    const rider = insertedRiders[spec.riderIndex]!;
    const store = insertedStores[i % insertedStores.length]!;
    const cust = randomCustomerNear(store);

    const createdAt = new Date(now - (180 + i * 12) * 1000);
    const acceptedAt = new Date(createdAt.getTime() + 18_000);
    const assignedAt = new Date(acceptedAt.getTime() + 1000);
    const pickedUpAt = spec.status === 'picked_up' ? new Date(assignedAt.getTime() + 75_000) : null;

    const activeOtp = generateSeedOtp();
    const activeOtpVerified = spec.status === 'picked_up' && i % 4 === 0;
    const activeOtpVerifiedAt = activeOtpVerified ? new Date(assignedAt.getTime() + 12_000) : null;

    const [order] = await db
      .insert(orders)
      .values({
        storeId: store.id,
        customerName: CUSTOMER_NAMES[(i + 2) % CUSTOMER_NAMES.length]!,
        customerLat: cust.lat,
        customerLng: cust.lng,
        amount: randomAmount(),
        status: spec.status,
        riderId: rider.id,
        assignmentReason: `Picked ${rider.name}: nearest free rider near ${store.name}.`,
        deliveryOtp: activeOtp,
        otpGeneratedAt: assignedAt,
        otpVerifiedAt: activeOtpVerifiedAt,
        otpVerifiedBy: activeOtpVerified ? 'Operations Admin (admin:1)' : null,
        otpRecordNote: activeOtpVerified ? 'Rider handover OTP verified by admin' : null,
        createdAt,
        acceptedAt,
        assignedAt,
        pickedUpAt,
      })
      .returning();

    // Position the rider mid-route on their primary (first) active job
    if (!riderPositioned.has(rider.id)) {
      riderPositioned.add(rider.id);
      const midLat =
        spec.status === 'picked_up'
          ? (store.lat + cust.lat) / 2
          : (rider.lat + store.lat) / 2;
      const midLng =
        spec.status === 'picked_up'
          ? (store.lng + cust.lng) / 2
          : (rider.lng + store.lng) / 2;
      await db.execute(
        sql`UPDATE riders SET lat = ${midLat}, lng = ${midLng} WHERE id = ${rider.id}`,
      );
    }

    orderEventRows.push(
      { orderId: order.id, fromStatus: null, toStatus: 'placed', actor: 'admin:1', note: `Order placed at ${store.name}`, createdAt },
      { orderId: order.id, fromStatus: 'placed', toStatus: 'accepted', actor: 'admin:1', note: 'Accepted by admin', createdAt: acceptedAt },
      { orderId: order.id, fromStatus: 'accepted', toStatus: 'rider_assigned', actor: 'system:assign', note: `Assigned to ${rider.name}`, createdAt: assignedAt },
    );
    if (activeOtpVerified && activeOtpVerifiedAt) {
      orderEventRows.push({
        orderId: order.id,
        fromStatus: 'rider_assigned',
        toStatus: 'rider_assigned',
        actor: 'admin:1',
        note: `Received & verified Rider OTP (${activeOtp}) — Rider handover OTP verified by admin`,
        createdAt: activeOtpVerifiedAt,
      });
    }
    if (pickedUpAt) {
      orderEventRows.push({
        orderId: order.id,
        fromStatus: 'rider_assigned',
        toStatus: 'picked_up',
        actor: 'system:sim',
        note: `${rider.name} arrived at ${store.name}`,
        createdAt: pickedUpAt,
      });
    }
  }

  // Batch insert all order_events
  const chunkSize = 200;
  for (let i = 0; i < orderEventRows.length; i += chunkSize) {
    await db.insert(orderEvents).values(orderEventRows.slice(i, i + chunkSize));
  }

  console.log(
    `Seed complete: 1 admin, ${insertedRiders.length} riders, ${insertedStores.length} stores, 200 orders, ${orderEventRows.length} events.`,
  );
}

// Run when invoked directly via `npm run seed`
const isDirectExecution = process.argv[1]?.includes('seed');
if (isDirectExecution) {
  runSeed()
    .then(async () => {
      await pool.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await pool.end();
      process.exit(1);
    });
}
