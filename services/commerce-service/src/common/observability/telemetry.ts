import { Injectable } from "@nestjs/common";
import { createLogger, createMetrics } from "@badminton/observability";

export type CommerceLogger = ReturnType<typeof createLogger>;
export type CommerceMetrics = ReturnType<typeof createMetrics>;

@Injectable()
export class Telemetry {
  readonly logger: CommerceLogger = createLogger(undefined, "commerce-service");
  readonly metrics: CommerceMetrics = createMetrics();

  constructor() {
    this.metrics.registry.setDefaultLabels({ service: "commerce-service" });
  }
}