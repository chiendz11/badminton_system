import {
  Body,
  Controller,
  Get,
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
import {
  CheckInParticipantDto,
  CreateSocialSessionDto,
  JoinSocialSessionDto,
  ListSocialSessionsDto,
} from "./dto/social-session.dto";
import { SocialSessionsService } from "./social-sessions.service";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1/social-sessions")
export class SocialSessionsController {
  constructor(
    @Inject(SocialSessionsService)
    private readonly service: SocialSessionsService,
  ) {}

  @Get()
  list(@Req() req: AuthRequest, @Query() query: ListSocialSessionsDto) {
    return this.service.list(query, req.actor);
  }

  // Must be declared before `:sessionId` so `"reputation"` is not matched as UUID.
  @Get("reputation/:userId")
  @UseGuards(AuthGuard)
  reputation(@Param("userId") userId: string) {
    return this.service.getReputation(userId);
  }

  @Get(":sessionId")
  get(@Req() req: AuthRequest, @Param("sessionId", uuid) sessionId: string) {
    return this.service.get(sessionId, req.actor);
  }

  @Post()
  @UseGuards(AuthGuard)
  create(@Req() req: AuthRequest, @Body() data: CreateSocialSessionDto) {
    return this.service.create(req.actor, data);
  }

  @Post(":sessionId/join")
  @UseGuards(AuthGuard)
  join(
    @Req() req: AuthRequest,
    @Param("sessionId", uuid) sessionId: string,
    @Body() data: JoinSocialSessionDto,
  ) {
    return this.service.join(req.actor, sessionId, data);
  }

  @Post(":sessionId/cancel-participation")
  @UseGuards(AuthGuard)
  cancelParticipation(
    @Req() req: AuthRequest,
    @Param("sessionId", uuid) sessionId: string,
  ) {
    return this.service.cancelParticipation(req.actor, sessionId);
  }

  @Post(":sessionId/participants/:participantId/confirm-payment")
  @UseGuards(AuthGuard)
  confirmPayment(
    @Req() req: AuthRequest,
    @Param("sessionId", uuid) sessionId: string,
    @Param("participantId", uuid) participantId: string,
  ) {
    return this.service.confirmPayment(req.actor, sessionId, participantId);
  }

  @Post(":sessionId/participants/:participantId/check-in")
  @UseGuards(AuthGuard)
  checkInParticipant(
    @Req() req: AuthRequest,
    @Param("sessionId", uuid) sessionId: string,
    @Param("participantId", uuid) participantId: string,
    @Body() data: CheckInParticipantDto,
  ) {
    return this.service.checkInParticipant(
      req.actor,
      sessionId,
      participantId,
      data,
    );
  }

  @Post(":sessionId/participants/:participantId/no-show")
  @UseGuards(AuthGuard)
  markNoShow(
    @Req() req: AuthRequest,
    @Param("sessionId", uuid) sessionId: string,
    @Param("participantId", uuid) participantId: string,
  ) {
    return this.service.markNoShow(req.actor, sessionId, participantId);
  }

  @Post(":sessionId/complete")
  @UseGuards(AuthGuard)
  complete(@Req() req: AuthRequest, @Param("sessionId", uuid) sessionId: string) {
    return this.service.completeSession(req.actor, sessionId);
  }

  @Post(":sessionId/cancel")
  @UseGuards(AuthGuard)
  cancel(@Req() req: AuthRequest, @Param("sessionId", uuid) sessionId: string) {
    return this.service.cancelSession(req.actor, sessionId);
  }
}
