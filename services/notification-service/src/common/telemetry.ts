import { createLogger } from "@badminton/observability";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export function createNotificationMetrics() {
  const registry = new Registry();
  registry.setDefaultLabels({ service: "notification-service" });
  collectDefaultMetrics({ register: registry });
  return {
    registry,
    requests: new Counter({
      name: "notification_http_requests_total",
      help: "Completed HTTP requests",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    }),
    eventsConsumed: new Counter({
      name: "notification_events_consumed_total",
      help: "Domain events handled by the consumer",
      labelNames: ["type", "outcome"],
      registers: [registry],
    }),
    eventRetries: new Counter({
      name: "notification_event_retries_total",
      help: "Transient failures retried with backoff",
      labelNames: ["type"],
      registers: [registry],
    }),
    deadLettered: new Counter({
      name: "notification_dead_lettered_total",
      help: "Messages rejected to the dead-letter queue",
      labelNames: ["reason"],
      registers: [registry],
    }),
    notificationsCreated: new Counter({
      name: "notification_created_total",
      help: "Notifications persisted",
      labelNames: ["channel", "priority"],
      registers: [registry],
    }),
    unresolvedRecipients: new Counter({
      name: "notification_unresolved_recipients_total",
      help: "Events whose recipients could not be resolved from configured directories",
      labelNames: ["type", "reason"],
      registers: [registry],
    }),
    emailDeliveries: new Counter({
      name: "notification_email_deliveries_total",
      help: "Email delivery outcomes",
      labelNames: ["outcome"],
      registers: [registry],
    }),
    processingSeconds: new Histogram({
      name: "notification_event_processing_seconds",
      help: "Time to persist one domain event",
      labelNames: ["type"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
      registers: [registry],
    }),
    brokerUp: new Gauge({
      name: "notification_broker_up",
      help: "RabbitMQ consumer channel is open",
      registers: [registry],
    }),
    databaseUp: new Gauge({
      name: "notification_database_up",
      help: "MongoDB reachable during the latest scrape",
      registers: [registry],
    }),
    dlqDepth: new Gauge({
      name: "notification_dlq_messages",
      help: "Messages waiting in the dead-letter queue during the latest scrape",
      registers: [registry],
    }),
    socketConnections: new Gauge({
      name: "notification_socket_connections",
      help: "Open /notifications Socket.IO connections on this replica",
      registers: [registry],
    }),
    socketRejected: new Counter({
      name: "notification_socket_rejected_total",
      help: "Socket.IO handshakes refused",
      labelNames: ["reason"],
      registers: [registry],
    }),
    realtimeEmitted: new Counter({
      name: "notification_realtime_emitted_total",
      help: "Realtime events pushed to a connected recipient room",
      labelNames: ["event"],
      registers: [registry],
    }),
    realtimeEmitFailures: new Counter({
      name: "notification_realtime_emit_failures_total",
      help: "Realtime pushes that failed; the notification itself is already stored",
      labelNames: ["event"],
      registers: [registry],
    }),
    emailPending: new Gauge({
      name: "notification_email_pending",
      help: "Email notifications awaiting delivery",
      registers: [registry],
    }),
  };
}

export class Telemetry {
  readonly logger = createLogger(undefined, "notification-service");
  readonly metrics = createNotificationMetrics();
}
