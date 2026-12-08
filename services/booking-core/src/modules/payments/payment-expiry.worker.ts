import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Telemetry } from "../../common/observability/telemetry";
import { PaymentsService } from "./payments.service";

const DEFAULT_PAYMENT_EXPIRY_POLL_MS = 60_000;

/** Moves PENDING attempts past expiresAt to EXPIRED (reads already report it). */
@Injectable()
export class PaymentExpiryWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PaymentsService) private readonly service: PaymentsService,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onModuleInit() {
    const intervalMs = Math.max(
      5000,
      Number(
        process.env.PAYMENT_EXPIRY_POLL_MS || DEFAULT_PAYMENT_EXPIRY_POLL_MS,
      ),
    );
    this.timer = setInterval(
      () =>
        void this.run().catch((err) =>
          this.telemetry.logger.error({ err }, "payment.expiry.failed"),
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
