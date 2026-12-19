import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

// S2: Concurrency Race-Condition Test
// Fires 50 simultaneous VUs at the exact same court + time slot.
// Acceptance: booking_created_201 == 1, booking_unexpected_err == 0 (zero double-booking).

const BASE_URL = __ENV.BASE_URL || 'https://chienqtdemodeploy.app';
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';
const COURT_ID = __ENV.COURT_ID || 'CHANGE_ME_COURT_ID';
const SLOT_START = __ENV.SLOT_START || '2026-12-25T12:00:00.000Z';
const SLOT_END = __ENV.SLOT_END || '2026-12-25T13:00:00.000Z';

const created201 = new Counter('booking_created_201');
const conflict409 = new Counter('booking_conflict_409');
const unexpectedErr = new Counter('booking_unexpected_err');

export const options = {
  scenarios: {
    single_slot_race: {
      executor: 'per-vu-iterations',
      vus: 50,
      iterations: 1,
      maxDuration: '30s',
    },
  },
  thresholds: {
    booking_created_201: ['count==1'],
    booking_unexpected_err: ['count==0'],
  },
};

export default function () {
  const payload = JSON.stringify({
    courtId: COURT_ID,
    startTime: SLOT_START,
    endTime: SLOT_END,
    idempotencyKey: `k6-race-vu-${__VU}-${Date.now()}`,
  });

  const params = {
    headers: {
      'Content-Type': 'application/json',
      ...(AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {}),
    },
    tags: { endpoint: 'booking_race_hold' },
  };

  const res = http.post(`${BASE_URL}/api/bookings/holds`, payload, params);

  if (res.status === 201 || res.status === 200) {
    created201.add(1);
  } else if (res.status === 409) {
    conflict409.add(1);
  } else {
    unexpectedErr.add(1);
  }

  check(res, {
    'status is 200/201 or 409 conflict': (r) => r.status === 200 || r.status === 201 || r.status === 409,
  });
}
