import { NestFactory } from "@nestjs/core";
import "dotenv/config";
import "reflect-metadata";
import { AppModule } from "./app.module";
import { configureCommerceApp } from "./bootstrap";
import { validateEnvironment } from "./common/config/environment";
import { Telemetry } from "./common/observability/telemetry";

async function main(): Promise<void> {
  const env = validateEnvironment();
  const app = await NestFactory.create(AppModule, { logger: false });
  configureCommerceApp(app);
  app.enableShutdownHooks();

  await app.listen(env.port, "0.0.0.0");
  app.get(Telemetry).logger.info({ port: env.port }, "commerce-service.started");
}

void main().catch((error) => {
  process.stderr.write(
    JSON.stringify({
      level: "fatal",
      message: "commerce-service.startup.failed",
      error: String(error),
    }) + "\n",
  );
  process.exitCode = 1;
});