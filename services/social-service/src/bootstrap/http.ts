import { INestApplication, RequestMethod, ValidationPipe } from "@nestjs/common";
import helmet from "helmet";
import { corsOrigins } from "../common/config/environment";
import { ApiExceptionFilter } from "../common/http/api-exception.filter";
import { createRequestTelemetryMiddleware } from "../common/observability/request-telemetry.middleware";
import { Telemetry } from "../common/observability/telemetry";

export const API_PREFIX = "api/v1";

export function configureHttp(app: INestApplication) {
  const telemetry = app.get(Telemetry);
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
