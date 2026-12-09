import { INestApplication, RequestMethod, ValidationPipe } from "@nestjs/common";
import { getConnectionToken } from "@nestjs/mongoose";
import type { Express, Request, Response } from "express";
import helmet from "helmet";
import type { Connection } from "mongoose";
import { corsOrigins } from "../common/config/environment";
import { ApiExceptionFilter } from "../common/http/api-exception.filter";
import { createRequestTelemetryMiddleware } from "../common/observability/request-telemetry.middleware";
import { Telemetry } from "../common/observability/telemetry";

export const API_PREFIX = "api/v1";

export function configureHttp(app: INestApplication) {
  const telemetry = app.get(Telemetry);
  const http = app.getHttpAdapter().getInstance() as Express;
  http.get("/health/live", (_req: Request, res: Response) => {
    res.json({ status: "live" });
  });
  http.get("/health/ready", async (_req: Request, res: Response) => {
    try {
      const connection = app.get<Connection>(getConnectionToken(), { strict: false });
      if (!connection || connection.readyState !== 1 || !connection.db) {
        return res.status(503).json({ status: "not_ready" });
      }
      await connection.db.admin().ping();
      return res.json({ status: "ready" });
    } catch {
      return res.status(503).json({ status: "not_ready" });
    }
  });
  app.setGlobalPrefix(API_PREFIX, { exclude: [{ path: "metrics", method: RequestMethod.GET }] });
  app.use(helmet());
  app.use(createRequestTelemetryMiddleware(telemetry));
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter(telemetry));
  const origins = corsOrigins();
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allowed: boolean) => void) =>
      callback(null, !origin || origins.has(origin)),
    exposedHeaders: ["X-Request-Id"],
  });
}
