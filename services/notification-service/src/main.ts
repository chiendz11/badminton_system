import "reflect-metadata";
import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureHttp } from "./bootstrap-http";
import { loadConfig } from "./config";
import { Telemetry } from "./common/telemetry";

async function main() {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
  configureHttp(app);
  app.enableShutdownHooks();
  await app.listen(config.port, "0.0.0.0");
  app.get(Telemetry).logger.info({ port: config.port }, "notification-service.started");
}

void main().catch((error) => {
  process.stderr.write(
    JSON.stringify({ level: "fatal", message: "notification-service.startup.failed", error: String(error) }) + "\n",
  );
  process.exitCode = 1;
});
