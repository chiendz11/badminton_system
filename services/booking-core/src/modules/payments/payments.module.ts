import { Module } from "@nestjs/common";
import { InternalTokenGuard } from "../../common/auth/internal-token.guard";
import { OutboxModule } from "../../infrastructure/outbox/outbox.module";
import { InternalPaymentsController } from "./internal-payments.controller";
import { PaymentExpiryWorker } from "./payment-expiry.worker";
import { PAYMENT_PROVIDER, PayosPaymentProvider } from "./payment-provider";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";
import { PayosWebhookController } from "./payos-webhook.controller";

@Module({
  imports: [OutboxModule],
  providers: [
    PaymentsService,
    PaymentExpiryWorker,
    InternalTokenGuard,
    {
      provide: PAYMENT_PROVIDER,
      useFactory: () => PayosPaymentProvider.fromEnv(),
    },
  ],
  controllers: [
    PaymentsController,
    PayosWebhookController,
    InternalPaymentsController,
  ],
  exports: [PaymentsService, PaymentExpiryWorker, PAYMENT_PROVIDER],
})
export class PaymentsModule {}
