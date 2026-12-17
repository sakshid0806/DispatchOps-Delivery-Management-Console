import assert from 'node:assert/strict';
import { scoreAndRankRiders } from '../services/assignmentService.ts';
import { TRANSITIONS } from '../services/orderStateMachine.ts';

// 1. State machine transition matrix verification
assert.deepEqual(TRANSITIONS.placed, ['accepted', 'cancelled']);
assert.deepEqual(TRANSITIONS.accepted, ['rider_assigned', 'cancelled']);
assert.deepEqual(TRANSITIONS.rider_assigned, ['picked_up']);
assert.deepEqual(TRANSITIONS.picked_up, ['delivered']);
assert.deepEqual(TRANSITIONS.delivered, []);
assert.deepEqual(TRANSITIONS.cancelled, []);

// 2. 2-order limit and nearest-free-rider fairness scoring
const store = { lat: 21.1458, lng: 79.0882 };
const candidates = [
  { id: 1, name: 'Full Rider', lat: 21.1459, lng: 79.0883, total_delivered: 2, active_orders: 2 },
  { id: 2, name: 'Near Free Rider', lat: 21.1490, lng: 79.0900, total_delivered: 10, active_orders: 0 },
  { id: 3, name: 'Far Free Rider', lat: 21.1700, lng: 79.1200, total_delivered: 5, active_orders: 0 },
];

const ranked = scoreAndRankRiders(candidates, store);
assert.equal(ranked.length, 2, 'Riders with 2 active orders must be excluded');
assert.equal(ranked[0]?.id, 2, 'Nearest free rider must win when active loads are equal');

console.log('All business rule unit checks passed.');
