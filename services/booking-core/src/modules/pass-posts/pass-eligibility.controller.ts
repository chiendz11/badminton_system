import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import { PassPostsService } from "./pass-posts.service";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1/bookings")
@UseGuards(AuthGuard)
export class PassEligibilityController {
  constructor(
    @Inject(PassPostsService) private readonly service: PassPostsService,
  ) {}

  @Get(":bookingId/pass-eligibility") eligibility(
    @Req() req: AuthRequest,
    @Param("bookingId", uuid) bookingId: string,
  ) {
    return this.service.eligibility(req.actor, bookingId);
  }
}
