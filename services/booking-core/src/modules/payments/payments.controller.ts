import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import { CheckoutDto } from "./dto/payment.dto";
import { ReconcilePaymentDto } from "./dto/reconcile-payment.dto";
import { PaymentsService } from "./payments.service";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1/payments")
export class PaymentsController {
  constructor(
    @Inject(PaymentsService) private readonly service: PaymentsService,
  ) {}

  @Post("checkout")
  @UseGuards(AuthGuard)
  @HttpCode(201)
  checkout(
    @Req() req: AuthRequest,
    @Body() data: CheckoutDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.checkout(req.actor, data.bookingId, key);
  }

  @Get("reconciliations")
  @UseGuards(AuthGuard)
  reconciliations(
    @Req() req: AuthRequest,
    @Query("centerId") centerId?: string,
  ) {
    return this.service.listReconciliations(
      req.actor,
      centerId?.trim() || undefined,
    );
  }

  @Get(":paymentAttemptId")
  @UseGuards(AuthGuard)
  status(@Req() req: AuthRequest, @Param("paymentAttemptId", uuid) id: string) {
    return this.service.get(req.actor, id);
  }

  @Post(":paymentAttemptId/reconcile")
  @UseGuards(AuthGuard)
  reconcile(
    @Req() req: AuthRequest,
    @Param("paymentAttemptId", uuid) id: string,
    @Body() data: ReconcilePaymentDto,
  ) {
    return this.service.reconcile(req.actor, id, data);
  }
}
