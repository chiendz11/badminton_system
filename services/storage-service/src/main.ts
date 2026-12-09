import "reflect-metadata";
import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureHttp } from "./bootstrap-http";
import { Telemetry } from "./common/telemetry";
import { STORAGE_CONFIG, type StorageConfig } from "./config";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureHttp(app);
  app.enableShutdownHooks();

  const config = app.get<StorageConfig>(STORAGE_CONFIG);
  const telemetry = app.get(Telemetry);
  await app.listen(config.port);
  telemetry.logger.info(
    { port: config.port, provider: config.provider },
    "storage-service.started",
  );
}

void bootstrap();
