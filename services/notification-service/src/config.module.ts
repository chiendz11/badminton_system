import { Global, Module } from "@nestjs/common";
import { loadConfig, NOTIFICATION_CONFIG } from "./config";
import { Telemetry } from "./common/telemetry";

@Global()
@Module({
  providers: [{ provide: NOTIFICATION_CONFIG, useFactory: () => loadConfig() }, Telemetry],
  exports: [NOTIFICATION_CONFIG, Telemetry],
})
export class ConfigModule {}
