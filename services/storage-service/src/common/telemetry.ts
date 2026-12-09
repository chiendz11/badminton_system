import { createLogger } from "@badminton/observability";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export function createStorageMetrics() {
  const registry = new Registry();
  registry.setDefaultLabels({ service: "storage-service" });
  collectDefaultMetrics({ register: registry });
  return {
    registry,
    requests: new Counter({
      name: "storage_service_http_requests_total",
      help: "Completed HTTP requests",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    }),
    httpDurationSeconds: new Histogram({
      name: "storage_service_http_duration_seconds",
      help: "HTTP request latency in seconds",
      labelNames: ["method", "route", "status"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
      registers: [registry],
    }),
    uploadsTotal: new Counter({
      name: "storage_service_uploads_total",
      help: "File upload outcomes by provider and asset type",
      labelNames: ["provider", "type", "outcome"],
      registers: [registry],
    }),
    databaseUp: new Gauge({
      name: "storage_service_database_up",
      help: "MongoDB reachable during the latest scrape",
      registers: [registry],
    }),
    pendingFiles: new Gauge({
      name: "storage_service_pending_files",
      help: "Number of PENDING upload metadata records awaiting completion",
      registers: [registry],
    }),
  };
}

export class Telemetry {
  readonly logger = createLogger(undefined, "storage-service");
  readonly metrics = createStorageMetrics();
}
