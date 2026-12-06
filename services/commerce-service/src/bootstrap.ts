import {
  BadRequestException,
  INestApplication,
  ValidationPipe,
} from "@nestjs/common";
import type { NextFunction, Response } from "express";
import helmet from "helmet";
import { loadEnvironment } from "./common/config/environment";
import { CommerceExceptionFilter } from "./common/http/http-exception.filter";
import {
  requestContextMiddleware,
  type RequestWithContext,
} from "./common/http/request-context";
import { Telemetry } from "./common/observability/telemetry";

export function configureCommerceApp(app: INestApplication): void {
  const env = loadEnvironment();
  const telemetry = app.get(Telemetry);

  app.use(helmet());
  app.use(requestContextMiddleware);
  app.use((req: RequestWithContext, res: Response, next: NextFunction) => {
    const startedAt = process.hrtime.bigint();
    res.on("finish", () => {
      const elapsedSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      const route = req.route?.path ? String(req.route.path) : req.path;
      const labels = {
        method: req.method,
        route,
        status: String(res.statusCode),
      };
      telemetry.metrics.requests.inc(labels);
      telemetry.metrics.duration.observe(labels, elapsedSeconds);
    });
    next();
  });

  app.enableCors({
    origin: env.corsOrigins,
    credentials: true,
    exposedHeaders: ["X-Request-Id"],
  });

  app.setGlobalPrefix("api/v1", {
    exclude: ["health/live", "health/ready", "metrics"],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) => {
        const messages = errors.flatMap((err) =>
          err.constraints ? Object.values(err.constraints) : [err.property],
        );
        return new BadRequestException({
          code: "VALIDATION_ERROR",
          message: messages,
        });
      },
    }),
  );

  app.useGlobalFilters(new CommerceExceptionFilter());
}