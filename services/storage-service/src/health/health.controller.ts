import { timingSafeEqual } from "node:crypto";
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
import { Telemetry } from "../common/telemetry";
import { STORAGE_CONFIG, type StorageConfig } from "../config";
import { FILE_ASSET_MODEL, type FileAssetDoc } from "../metadata/file-asset.schema";
import {
  STORAGE_PROVIDER_TOKEN,
  type ObjectStorageProvider,
} from "../providers/storage-provider.interface";

@Controller()
export class HealthController {
  constructor(
    @InjectConnection() private readonly mongo: Connection,
    @InjectModel(FILE_ASSET_MODEL) private readonly assets: Model<FileAssetDoc>,
    @Inject(STORAGE_PROVIDER_TOKEN) private readonly provider: ObjectStorageProvider,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(STORAGE_CONFIG) private readonly config: StorageConfig,
  ) {}

  @Get("health/live")
  live() {
    return { status: "live" };
  }

  private async mongoUp(): Promise<boolean> {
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
    const [mongo, provider] = await Promise.all([this.mongoUp(), this.provider.isReady()]);
    if (!mongo || !provider) {
      throw new ServiceUnavailableException(
        !mongo ? "MongoDB unavailable" : `Storage provider (${this.provider.name}) unavailable`,
      );
    }
    return { status: "ready" };
  }

  @Get("metrics")
  async metrics(
    @Headers("authorization") authorization: string | undefined,
    @Res() res: Response,
  ) {
    if (this.config.metricsToken) {
      const expected = Buffer.from(`Bearer ${this.config.metricsToken}`);
      const actual = Buffer.from(authorization ?? "");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        throw new UnauthorizedException("Cần monitoring token");
      }
    }
    const metrics = this.telemetry.metrics;
    const up = await this.mongoUp();
    metrics.databaseUp.set(up ? 1 : 0);
    if (up) {
      metrics.pendingFiles.set(
        await this.assets.countDocuments({ status: "PENDING" }).catch(() => 0),
      );
    }
    res.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  }
}
