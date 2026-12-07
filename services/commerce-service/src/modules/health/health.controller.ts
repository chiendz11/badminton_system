import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { MetricsGuard } from "../../common/observability/metrics.guard";
import { Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";

@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telemetry: Telemetry,
  ) {}

  @Get("health/live")
  live(): { status: "live" } {
    return { status: "live" };
  }

  @Get("health/ready")
  async ready(): Promise<{ status: "ready" }> {
    const dbOk = await this.prisma.ping();
    if (!dbOk) {
      throw new ServiceUnavailableException({
        code: "DEPENDENCY_UNAVAILABLE",
        message: "PostgreSQL database is unavailable",
      });
    }
    return { status: "ready" };
  }

  @Get("metrics")
  @UseGuards(MetricsGuard)
  @Header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
  async metrics(): Promise<string> {
    const dbOk = await this.prisma.ping();
    this.telemetry.metrics.databaseUp.set(dbOk ? 1 : 0);
    return this.telemetry.metrics.registry.metrics();
  }
}