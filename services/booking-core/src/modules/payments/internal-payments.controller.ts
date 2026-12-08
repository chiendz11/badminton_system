import { M2M_SCOPES } from "@badminton/auth-contracts";
import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  InternalTokenGuard,
  RequireServiceScope,
} from "../../common/auth/internal-token.guard";
import { VerifiedPaymentEventDto } from "./dto/payment.dto";
import { PaymentsService } from "./payments.service";

/** Normalized events from a trusted adapter; never the raw PayOS webhook. */
@Controller("internal/booking/payments")
@UseGuards(InternalTokenGuard)
export class InternalPaymentsController {
  constructor(
    @Inject(PaymentsService) private readonly service: PaymentsService,
  ) {}

  @Post("verified-events")
  @HttpCode(200)
  @RequireServiceScope(M2M_SCOPES.bookingPaymentsWrite)
  async verified(@Body() event: VerifiedPaymentEventDto) {
    const result = await this.service.apply(event, "internal");
    if (result.conflict)
      throw new ConflictException(
        "providerEventId đã được dùng cho nội dung khác",
      );
    return result.status;
  }
}
