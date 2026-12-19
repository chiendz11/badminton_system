#!/usr/bin/env bash
set -euo pipefail

# Chaos Experiment 01: Pod Failure Under Load
# Verifies >= 2 replicas + PDB continuity when a runtime pod is forcefully terminated.

NAMESPACE="${NAMESPACE:-badminton}"
APP_LABEL="${APP_LABEL:-booking-core}"
BASE_URL="${BASE_URL:-https://web.badminton.local}"
K6_SCRIPT="$(cd "$(dirname "$0")/../performance/k6" && pwd)/01-browse-search.js"

echo "==> [1/5] Checking deployment replicas and PDB for ${APP_LABEL} in ${NAMESPACE}"
READY="$(kubectl get deployment "${APP_LABEL}" -n "${NAMESPACE}" -o jsonpath='{.status.readyReplicas}')"
if [[ "${READY:-0}" -lt 2 ]]; then
  echo "ERROR: Expected at least 2 ready replicas before chaos test, found ${READY:-0}." >&2
  exit 1
fi
kubectl get pdb "${APP_LABEL}" -n "${NAMESPACE}"

echo "==> [2/5] Starting k6 browse traffic in background against ${BASE_URL}"
docker run --rm -i -e BASE_URL="${BASE_URL}" \
  grafana/k6:0.55.2 run --insecure-skip-tls-verify --duration 45s --vus 20 - < "${K6_SCRIPT}" &
K6_PID=$!

sleep 10
VICTIM_POD="$(kubectl get pods -n "${NAMESPACE}" -l "app=${APP_LABEL}" -o jsonpath='{.items[0].metadata.name}')"
echo "==> [3/5] Injecting failure: deleting pod ${VICTIM_POD}"
kubectl delete pod "${VICTIM_POD}" -n "${NAMESPACE}" --grace-period=0 --force

echo "==> [4/5] Waiting for ${APP_LABEL} rollout recovery"
kubectl rollout status "deployment/${APP_LABEL}" -n "${NAMESPACE}" --timeout=120s

echo "==> [5/5] Waiting for k6 traffic completion"
wait "${K6_PID}"
echo "PASS: ${APP_LABEL} recovered cleanly while serving load."
