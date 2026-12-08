import {
  Controller,
  Get,
  Headers,
  Inject,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { InjectConnection, InjectModel } from "@nestjs/mongoose";
import type { Response } from "express";
import type { Connection, Model } from "mongoose";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "../config";
import { Telemetry } from "../common/telemetry";
import { RabbitMqService } from "../consumers/rabbitmq.service";
import { NOTIFICATION_MODEL, type NotificationDoc } from "../notification/schemas";

@Controller()
export class HealthController {
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @InjectModel(NOTIFICATION_MODEL) private readonly notifications: Model<NotificationDoc>,
    @Inject(RabbitMqService) private readonly broker: RabbitMqService,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(NOTIFICATION_CONFIG) private readonly config: NotificationConfig,
  ) {}

  @Get("health/live")
  live() {
    return { status: "live" };
  }

  private async mongoUp() {
    try {
      if (this.mongo.readyState !== 1 || !this.mongo.db) return false;
      await this.mongo.db.admin().ping();
      return true;
    } catch {
      return false;
    }
  }

  @Get("health/ready")
  async ready() {
    const [mongo, broker] = [await this.mongoUp(), this.broker.connected || !this.config.rabbit.consumerEnabled];
    if (!mongo || !broker)
      throw new ServiceUnavailableException(
        !mongo ? "MongoDB unavailable" : "RabbitMQ unavailable",
      );
    return { status: "ready" };
  }

  @Get("metrics")
  async metrics(@Headers("authorization") authorization: string | undefined, @Res() res: Response) {
    if (this.config.metricsToken && authorization !== `Bearer ${this.config.metricsToken}`)
      throw new UnauthorizedException();
    const metrics = this.telemetry.metrics;
    const up = await this.mongoUp();
    metrics.databaseUp.set(up ? 1 : 0);
    if (up)
      metrics.emailPending.set(
        await this.notifications.countDocuments({ channel: "EMAIL", deliveryStatus: "PENDING" }).catch(() => 0),
      );
    const depth = await this.broker.deadLetterDepth();
    if (depth !== undefined) metrics.dlqDepth.set(depth);
    metrics.brokerUp.set(this.broker.connected ? 1 : 0);
    res.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  }
}
