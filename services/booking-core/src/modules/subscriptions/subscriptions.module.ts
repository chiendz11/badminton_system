import { Module } from "@nestjs/common";
import { OutboxModule } from "../../infrastructure/outbox/outbox.module";
import { PaymentsModule } from "../payments/payments.module";
import { SubscriptionLifecycleWorker } from "./subscription-lifecycle.worker";
import { SubscriptionPayosWebhookController } from "./subscription-payos-webhook.controller";
import { SubscriptionsController } from "./subscriptions.controller";
import { SubscriptionsService } from "./subscriptions.service";

@Module({
  imports: [OutboxModule, PaymentsModule],
  controllers: [SubscriptionsController, SubscriptionPayosWebhookController],
  providers: [SubscriptionsService, SubscriptionLifecycleWorker],
  exports: [SubscriptionsService, SubscriptionLifecycleWorker],
})
export class SubscriptionsModule {}
