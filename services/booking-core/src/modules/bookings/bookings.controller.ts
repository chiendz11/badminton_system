import {
  Body,
  Delete,
  Controller,
  Get,
  Headers,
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
import { ListDto } from "../../common/http/list.dto";
import { BookingsCommandService } from "./bookings-command.service";
import { BookingsQueryService } from "./bookings-query.service";
import {
  CheckInBookingDto,
  CounterBookingDto,
  ManualPaymentProofDto,
  ReasonRequiredDto,
  RescheduleBookingDto,
} from "./dto/booking-ops.dto";
import { FixedBookingDto } from "./dto/fixed-booking.dto";
import { FixedBookingsService } from "./fixed-bookings.service";
const uuid = new ParseUUIDPipe({ version: "4" });
@Controller("api/v1/bookings")
@UseGuards(AuthGuard)
export class BookingsController {
  constructor(
    @Inject(BookingsQueryService)
    private readonly service: BookingsQueryService,
    @Inject(BookingsCommandService)
    private readonly commands: BookingsCommandService,
    @Inject(FixedBookingsService)
    private readonly fixedBookings: FixedBookingsService,
  ) {}
  @Get() all(@Req() req: AuthRequest, @Query() query: ListDto) {
    return this.service.listBookings(req.actor, query, undefined, true);
  }
  @Get("me") mine(@Req() req: AuthRequest, @Query() query: ListDto) {
    return this.service.listBookings(req.actor, query);
  }
  @Get("me/stats") stats(@Req() req: AuthRequest, @Query() query: ListDto) {
    return this.service.stats(req.actor, query.period);
  }
  @Post("fixed") fixed(
    @Req() req: AuthRequest,
    @Body() data: FixedBookingDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.fixedBookings.fixed(req.actor, data, key);
  }
  @Post("counter")
  counterBooking(
    @Req() req: AuthRequest,
    @Body() data: CounterBookingDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.commands.counterBooking(req.actor, data, key);
  }
  @Get(":id/manual-payment-info")
  manualPaymentInfo(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
  ) {
    return this.service.manualPaymentInfo(req.actor, id);
  }
  @Get(":id") get(@Req() req: AuthRequest, @Param("id", uuid) id: string) {
    return this.service.get(req.actor, id);
  }
  @Delete(":id") hide(@Req() req: AuthRequest, @Param("id", uuid) id: string) {
    return this.commands.hide(req.actor, id);
  }
  @Post(":id/cancel") cancel(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
  ) {
    return this.commands.cancel(req.actor, id);
  }
  @Post(":id/manual-payment-proof")
  manualPaymentProof(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: ManualPaymentProofDto,
  ) {
    return this.commands.submitManualPaymentProof(req.actor, id, data);
  }
  @Post(":id/approve-payment")
  approvePayment(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
  ) {
    return this.commands.approveManualPayment(req.actor, id);
  }
  @Post(":id/reject-payment")
  rejectPayment(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: ReasonRequiredDto,
  ) {
    return this.commands.rejectManualPayment(req.actor, id, data);
  }
  @Post(":id/check-in")
  checkIn(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: CheckInBookingDto,
  ) {
    return this.commands.checkIn(req.actor, id, data);
  }
  @Post(":id/complete")
  complete(@Req() req: AuthRequest, @Param("id", uuid) id: string) {
    return this.commands.completeBooking(req.actor, id);
  }
  @Post(":id/no-show")
  noShow(@Req() req: AuthRequest, @Param("id", uuid) id: string) {
    return this.commands.markNoShow(req.actor, id);
  }
  @Post(":id/reschedule")
  reschedule(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: RescheduleBookingDto,
  ) {
    return this.commands.reschedule(req.actor, id, data);
  }
  @Post(":id/force-cancel")
  forceCancel(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: ReasonRequiredDto,
  ) {
    return this.commands.forceCancel(req.actor, id, data);
  }
}
