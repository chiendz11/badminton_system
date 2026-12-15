import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InvalidProviderPayload } from "../../common/domain/payment";
import {
  InvalidWebhookSignature,
  PaymentProviderUnavailable,
} from "../payments/payment-provider";
import { SubscriptionsService } from "./subscriptions.service";

@Controller("api/v1/subscriptions/payos")
export class SubscriptionPayosWebhookController {
  constructor(
    @Inject(SubscriptionsService)
    private readonly service: SubscriptionsService,
  ) {}

  @Post("webhook")
  @HttpCode(200)
  async webhook(@Body() body: Record<string, unknown>) {
    try {
      return await this.service.handlePayosWebhook(body);
    } catch (error) {
      if (
        error instanceof InvalidWebhookSignature ||
        error instanceof InvalidProviderPayload
      ) {
        throw new BadRequestException(error.message);
      }
      if (error instanceof PaymentProviderUnavailable) {
        throw new ServiceUnavailableException(error.message);
      }
      throw error;
    }
  }
}
