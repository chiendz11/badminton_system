import { Controller, Get, Headers, Inject, Res, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/mongoose";
import type { Response } from "express";
import type { Connection } from "mongoose";
import { Telemetry } from "../common/observability/telemetry";
import { OutboxService } from "../events/outbox.service";

/** Served under /api/v1 (contracts/social servers). */
@Controller("health")
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get("live")
  live() {
    return { status: "live" };
  }

  @Get("ready")
  async ready() {
    try {
      if (this.connection.readyState !== 1 || !this.connection.db) throw new Error("not connected");
      await this.connection.db.admin().ping();
      return { status: "ready" };
    } catch {
      throw new ServiceUnavailableException("MongoDB unavailable");
    }
  }
}

/** Prometheus scrape at /metrics (outside the API prefix), protected by METRICS_TOKEN when set. */
@Controller()
export class MetricsController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(OutboxService) private readonly outbox: OutboxService,
  ) {}

  @Get("metrics")
  async metrics(@Headers("authorization") authorization: string | undefined, @Res() res: Response) {
    if (process.env.METRICS_TOKEN && authorization !== `Bearer ${process.env.METRICS_TOKEN}`)
      throw new UnauthorizedException();
    try {
      await this.connection.db!.admin().ping();
      this.telemetry.metrics.outboxPending.set(await this.outbox.pendingCount());
      this.telemetry.metrics.databaseUp.set(1);
    } catch {
      this.telemetry.metrics.databaseUp.set(0);
    }
    res.type(this.telemetry.metrics.registry.contentType).send(await this.telemetry.metrics.registry.metrics());
  }
}
