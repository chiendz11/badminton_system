import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Telemetry } from "../../common/observability/telemetry";
import { PassPostsService } from "./pass-posts.service";

const DEFAULT_PASS_EXPIRY_POLL_MS = 60_000;

@Injectable()
export class PassExpiryWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PassPostsService) private readonly service: PassPostsService,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onModuleInit() {
    const intervalMs = Math.max(
      5000,
      Number(process.env.PASS_EXPIRY_POLL_MS || DEFAULT_PASS_EXPIRY_POLL_MS),
    );
    this.timer = setInterval(
      () =>
        void this.run().catch((err) =>
          this.telemetry.logger.error({ err }, "pass.expiry.failed"),
        ),
      intervalMs,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async run() {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.service.expireDue();
    } finally {
      this.running = false;
    }
  }
}
