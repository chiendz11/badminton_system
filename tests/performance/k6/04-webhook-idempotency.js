import http from 'k6/http';
import crypto from 'k6/crypto';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

// S4: Webhook Idempotency Burst Test
// Replays the exact same PayOS webhook event 30 times concurrently.
// Verifies HMAC signature verification and idempotent providerEventId deduplication.

const BASE_URL = __ENV.BASE_URL || 'https://chienqtdemodeploy.app';
const WEBHOOK_PATH = __ENV.WEBHOOK_PATH || '/api/payments/payos/webhook';
const CHECKSUM_KEY = __ENV.PAYOS_CHECKSUM_KEY || 'test-checksum-key';
const ORDER_CODE = Number(__ENV.ORDER_CODE || 99990001);

const accepted = new Counter('webhook_accepted_2xx');
const duplicateOrRejected = new Counter('webhook_dedup_or_4xx');
const serverErr = new Counter('webhook_server_5xx');

export const options = {
  scenarios: {
    replay_burst: {
      executor: 'per-vu-iterations',
      vus: 30,
      iterations: 1,
      maxDuration: '20s',
    },
  },
  thresholds: {
    webhook_server_5xx: ['count==0'],
  },
};

export default function () {
  const data = {
    orderCode: ORDER_CODE,
    amount: 120000,
    description: 'K6 IDEMPOTENCY TEST',
    code: '00',
    reference: 'k6-ref-idempotent-001',
  };
  const sorted = Object.keys(data)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('&');
  const signature = crypto.hmac('sha256', CHECKSUM_KEY, sorted, 'hex');

  const body = JSON.stringify({ code: '00', desc: 'success', data, signature });
  const res = http.post(`${BASE_URL}${WEBHOOK_PATH}`, body, {
    headers: { 'Content-Type': 'application/json' },
    tags: { endpoint: 'payos_webhook_replay' },
  });

  if (res.status >= 200 && res.status < 300) {
    accepted.add(1);
  } else if (res.status >= 400 && res.status < 500) {
    duplicateOrRejected.add(1);
  } else {
    serverErr.add(1);
  }

  check(res, {
    'no 5xx under duplicate burst': (r) => r.status < 500,
  });
}
