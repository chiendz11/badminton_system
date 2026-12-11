import { Body, Controller, Get, Headers, HttpCode, Inject, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../common/auth/auth.guard";
import { CurrentActor } from "../common/auth/current-actor.decorator";
import type { VerifiedActor } from "../common/auth/verify-actor";
import { idempotencyKey } from "../common/http/idempotency-key";
import { ListQueryDto } from "../common/http/list.dto";
import { IdempotencyService } from "../idempotency/idempotency.service";
import { assertConversationBranch, ConversationCreateDto } from "./conversation.dto";
import { ConversationService } from "./conversation.service";

@Controller("conversations")
@UseGuards(AuthGuard)
export class ConversationController {
  constructor(
    @Inject(ConversationService) private readonly conversations: ConversationService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  list(@CurrentActor() actor: VerifiedActor, @Query() query: ListQueryDto) {
    return this.conversations.list(actor.userId, query.cursor, query.limit ?? 20);
  }

  @Get("unread-count")
  unreadCount(@CurrentActor() actor: VerifiedActor) {
    return this.conversations.unreadTotals(actor.userId);
  }

  @Post()
  @HttpCode(201)
  create(
    @CurrentActor() actor: VerifiedActor,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: ConversationCreateDto,
  ) {
    assertConversationBranch(body);
    return this.idempotency.run(actor.userId, "createConversation", idempotencyKey(key), body, async () => {
      const room =
        body.type === "PRIVATE"
          ? await this.conversations.openPrivate(actor.userId, body.peerUserId!)
          : body.type === "PASS_BOOKING"
            ? await this.conversations.openPassBooking(actor.userId, body.postId!)
            : await this.conversations.openSocialSession(actor.userId, body.sessionId!);
      return (await this.conversations.present(actor.userId, [room]))[0];
    });
  }
}
