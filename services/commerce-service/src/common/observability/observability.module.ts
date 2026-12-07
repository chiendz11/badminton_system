import { Global, Module } from "@nestjs/common";
import { MetricsGuard } from "./metrics.guard";
import { Telemetry } from "./telemetry";

@Global()
@Module({
  providers: [Telemetry, MetricsGuard],
  exports: [Telemetry, MetricsGuard],
})
export class ObservabilityModule {}