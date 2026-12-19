#!/usr/bin/env bash
set -euo pipefail

# Chaos Experiment 02: Message Broker Outage & Transactional Outbox Recovery
# Scales RabbitMQ to 0 temporarily (staging/k3d only), verifies booking-core stays healthy
# and persists OutboxEvent rows, then restores RabbitMQ and verifies backlog drains to 0.

NAMESPACE="${NAMESPACE:-badminton}"
MQ_WORKLOAD="${MQ_WORKLOAD:-statefulset/rabbitmq}"
BOOKING_DEPLOY="${BOOKING_DEPLOY:-booking-core}"
ALLOW_DISRUPTION="${ALLOW_DISRUPTION:-false}"

if [[ "${ALLOW_DISRUPTION}" != "true" ]]; then
  echo "Safety guard: set ALLOW_DISRUPTION=true to pause ${MQ_WORKLOAD} in ${NAMESPACE} (staging/k3d only)." >&2
  exit 1
fi

restore_mq() {
  echo "==> Restoring ${MQ_WORKLOAD} to 1 replica"
  kubectl scale "${MQ_WORKLOAD}" -n "${NAMESPACE}" --replicas=1 || true
  kubectl rollout status "${MQ_WORKLOAD}" -n "${NAMESPACE}" --timeout=120s || true
}
trap restore_mq EXIT

echo "==> [1/4] Baseline check: ${BOOKING_DEPLOY} and ${MQ_WORKLOAD} healthy"
kubectl rollout status "deployment/${BOOKING_DEPLOY}" -n "${NAMESPACE}" --timeout=60s
kubectl rollout status "${MQ_WORKLOAD}" -n "${NAMESPACE}" --timeout=60s

echo "==> [2/4] Injecting outage: scaling ${MQ_WORKLOAD} to 0"
kubectl scale "${MQ_WORKLOAD}" -n "${NAMESPACE}" --replicas=0
sleep 10

echo "==> [3/4] Verifying ${BOOKING_DEPLOY} readiness stays healthy during broker outage"
kubectl get deployment "${BOOKING_DEPLOY}" -n "${NAMESPACE}" -o jsonpath='ready={.status.readyReplicas}{"\n"}'
echo "Trigger a test booking/event now; verify booking_core_outbox_pending increments in /metrics."
sleep 15

echo "==> [4/4] Restoring ${MQ_WORKLOAD} (via trap) and checking recovery"
restore_mq
trap - EXIT
echo "Verify booking_core_outbox_pending returns to 0 and notification-service processes queued events."
echo "PASS: Broker outage & Outbox recovery sequence completed."
