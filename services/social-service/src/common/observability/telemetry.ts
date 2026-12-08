import { createLogger } from "@badminton/observability";
import { Injectable } from "@nestjs/common";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";
import { SERVICE_NAME } from "../config/environment";

export function createSocialMetrics() {
  const registry = new Registry();
  registry.setDefaultLabels({ service: SERVICE_NAME });
  collectDefaultMetrics({ register: registry });
  return {
    registry,
    requests: new Counter({
      name: "social_http_requests_total",
      help: "Completed HTTP requests",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    }),
    duration: new Histogram({
      name: "social_http_duration_seconds",
      help: "HTTP request duration",
      labelNames: ["method", "route", "status"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
      registers: [registry],
    }),
    socketConnections: new Gauge({
      name: "social_socket_connections",
      help: "Open authenticated /social sockets",
      registers: [registry],
    }),
    socketRejected: new Counter({
      name: "social_socket_rejected_total",
      help: "Rejected socket handshakes or actions",
      labelNames: ["reason"],
      registers: [registry],
    }),
    messages: new Counter({
      name: "social_messages_total",
      help: "Message send outcomes",
      labelNames: ["outcome"],
      registers: [registry],
    }),
    outboxPending: new Gauge({
      name: "social_outbox_pending",
      help: "Domain events awaiting publication",
      registers: [registry],
    }),
    databaseUp: new Gauge({
      name: "social_database_up",
      help: "MongoDB reachable during the latest scrape",
      registers: [registry],
    }),
    consumedEvents: new Counter({
      name: "social_consumed_events_total",
      help: "Consumed domain events (booking pass, identity user)",
      labelNames: ["type", "outcome"],
      registers: [registry],
    }),
    directorySyncRuns: new Counter({
      name: "social_directory_sync_runs_total",
      help: "Full directory syncs from Identity (trigger: startup_empty|interval)",
      labelNames: ["trigger", "outcome"],
      registers: [registry],
    }),
    directorySyncUsers: new Counter({
      name: "social_directory_sync_users_total",
      help: "Identity users handled by directory syncs, by outcome",
      labelNames: ["outcome"],
      registers: [registry],
    }),
    directorySyncLastSuccess: new Gauge({
      name: "social_directory_sync_last_success_timestamp_seconds",
      help: "Unix time of the last completed directory sync (0 = none since start)",
      registers: [registry],
    }),
    directorySyncDuration: new Histogram({
      name: "social_directory_sync_duration_seconds",
      help: "Duration of directory syncs, successful or not",
      buckets: [0.1, 0.5, 1, 5, 15, 60, 300, 900],
      registers: [registry],
    }),
  };
}

@Injectable()
export class Telemetry {
  readonly logger = createLogger(undefined, SERVICE_NAME);
  readonly metrics = createSocialMetrics();
}
