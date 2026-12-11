import { M2M_SCOPES } from "@badminton/auth-contracts";
import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from "@nestjs/common";
import {
  InternalTokenGuard,
  RequireServiceScope,
} from "../../common/auth/internal-token.guard";
import { SocialSessionsService } from "./social-sessions.service";

const uuid = new ParseUUIDPipe({ version: "4" });

/** Private M2M read used by social-service to open and gate SOCIAL_SESSION group chats. */
@Controller("internal/booking/social-sessions")
@UseGuards(InternalTokenGuard)
export class InternalSocialSessionsController {
  constructor(
    @Inject(SocialSessionsService)
    private readonly service: SocialSessionsService,
  ) {}

  @Get(":sessionId")
  @RequireServiceScope(M2M_SCOPES.bookingPassPostsRead)
  summary(@Param("sessionId", uuid) sessionId: string) {
    return this.service.getInternalSummary(sessionId);
  }
}
