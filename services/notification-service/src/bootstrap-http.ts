import { INestApplication, RequestMethod, ValidationPipe } from "@nestjs/common";
import helmet from "helmet";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "./config";
import { ApiExceptionFilter } from "./common/http/api-exception.filter";
import { requestContext } from "./common/http/request-context.middleware";
import { Telemetry } from "./common/telemetry";

export const API_PREFIX = "api/v1";

export function configureHttp(app: INestApplication) {
  const telemetry = app.get(Telemetry);
  const config = app.get<NotificationConfig>(NOTIFICATION_CONFIG);
  app.setGlobalPrefix(API_PREFIX, {
    exclude: [
      { path: "health/live", method: RequestMethod.GET },
      { path: "health/ready", method: RequestMethod.GET },
      { path: "metrics", method: RequestMethod.GET },
    ],
  });
  app.use(helmet());
  app.use(requestContext(telemetry));
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter(telemetry));
  const origins = new Set(config.corsOrigins);
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allowed: boolean) => void) =>
      callback(null, !origin || origins.has(origin)),
    exposedHeaders: ["X-Request-Id"],
  });
}
