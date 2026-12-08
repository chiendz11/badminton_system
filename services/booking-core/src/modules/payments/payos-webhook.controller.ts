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
} from "./payment-provider";
import { PaymentsService } from "./payments.service";

/**
 * Public PayOS webhook: no user JWT. Authenticity comes only from the PayOS
 * checksum signature verified by the SDK. Gateway/ingress must route this
 * path before its authentication middleware.
 */
@Controller("api/v1/payments/payos")
export class PayosWebhookController {
  constructor(
    @Inject(PaymentsService) private readonly service: PaymentsService,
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
      )
        throw new BadRequestException(error.message);
      if (error instanceof PaymentProviderUnavailable)
        throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }
}
