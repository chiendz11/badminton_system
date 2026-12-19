# Chaos & Resilience Test Suite

Repeatable resilience verification scripts intended for local `k3d` staging (or an isolated non-production namespace):

1. **`01-pod-failure-under-load.sh`** — Terminates a live `booking-core` (or `api-gateway`) pod during active `k6` load to verify `2/2` replica continuity, `PodDisruptionBudget (minAvailable: 1)`, readiness probe failover, and zero downtime.
2. **`02-rabbitmq-outbox-recovery.sh`** — Simulates a temporary RabbitMQ outage (`ALLOW_DISRUPTION=true`) to verify `booking-core` stays available, buffers events durably via `OutboxEvent`, and drains backlog automatically once the broker returns.

```bash
chmod +x tests/chaos/*.sh
# 1. Pod failure under load (k3d staging)
BASE_URL="https://web.badminton.local" ./tests/chaos/01-pod-failure-under-load.sh

# 2. Broker outage & Outbox recovery (k3d staging only)
ALLOW_DISRUPTION=true ./tests/chaos/02-rabbitmq-outbox-recovery.sh
```
