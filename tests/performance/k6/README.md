# k6 Load & Concurrency Test Suite

Four automated non-functional verification scripts covering read scaling, single-slot race conditions, mixed peak HPA load, and payment webhook idempotency.

## Run with Docker (`grafana/k6`)

```bash
# S1: Browse & Search (ramping 20 -> 50 -> 100 VUs)
docker run --rm -i -e BASE_URL="https://web.badminton.local" \
  grafana/k6:0.55.2 run - < tests/performance/k6/01-browse-search.js

# S2: Single-Slot Booking Race Test (50 VUs -> exactly 1 created, 0 double-booking)
docker run --rm -i \
  -e BASE_URL="https://web.badminton.local" \
  -e AUTH_TOKEN="<jwt>" \
  -e COURT_ID="<court-uuid>" \
  grafana/k6:0.55.2 run - < tests/performance/k6/02-booking-race.js

# S3: Mixed Peak Traffic (verifies p95 < 2s and HPA CPU >= 70% scaling)
docker run --rm -i -e BASE_URL="https://web.badminton.local" \
  grafana/k6:0.55.2 run - < tests/performance/k6/03-mixed-peak.js

# S4: PayOS Webhook Idempotency Burst (30 concurrent identical replays)
docker run --rm -i \
  -e BASE_URL="https://web.badminton.local" \
  -e PAYOS_CHECKSUM_KEY="<sandbox-checksum>" \
  grafana/k6:0.55.2 run - < tests/performance/k6/04-webhook-idempotency.js
```

> Add `--insecure-skip-tls-verify` to `k6 run` when targeting local self-signed `k3d` TLS endpoints.
