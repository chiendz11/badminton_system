import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../common/auth/auth.guard";
import { CurrentActor, RequestId } from "../common/auth/current-actor.decorator";
import type { VerifiedActor } from "../common/auth/verify-actor";
import { idempotencyKey } from "../common/http/idempotency-key";
import { ListQueryDto } from "../common/http/list.dto";
import { IdempotencyService } from "../idempotency/idempotency.service";
import { FriendshipRequestDto } from "./friendship.dto";
import { FriendshipService } from "./friendship.service";

@Controller("friendships")
@UseGuards(AuthGuard)
export class FriendshipController {
  constructor(
    @Inject(FriendshipService) private readonly friendships: FriendshipService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  list(@CurrentActor() actor: VerifiedActor, @Query() query: ListQueryDto) {
    return this.friendships.list(actor.userId, query.cursor, query.limit ?? 20);
  }

  @Post()
  @HttpCode(201)
  request(
    @CurrentActor() actor: VerifiedActor,
    @RequestId() requestId: string,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: FriendshipRequestDto,
  ) {
    return this.idempotency.run(actor.userId, "requestFriend", idempotencyKey(key), body, () =>
      this.friendships.request(actor.userId, body.targetUserId, requestId),
    );
  }

  @Put(":friendshipId/accept")
  accept(
    @CurrentActor() actor: VerifiedActor,
    @RequestId() requestId: string,
    @Param("friendshipId", new ParseUUIDPipe()) friendshipId: string,
  ) {
    return this.friendships.accept(actor.userId, friendshipId, requestId);
  }

  /** Target declines a pending request (the request is deleted; it can be sent again later). */
  @Put(":friendshipId/decline")
  @HttpCode(204)
  async decline(
    @CurrentActor() actor: VerifiedActor,
    @Headers("idempotency-key") key: string | undefined,
    @Param("friendshipId", new ParseUUIDPipe()) friendshipId: string,
  ): Promise<void> {
    await this.idempotency.run(actor.userId, "declineFriend", idempotencyKey(key), { friendshipId }, async () => {
      await this.friendships.decline(actor.userId, friendshipId);
      return null;
    });
  }

  /** Requester cancels a pending request, or either side unfriends. */
  @Delete(":friendshipId")
  @HttpCode(204)
  async remove(
    @CurrentActor() actor: VerifiedActor,
    @Headers("idempotency-key") key: string | undefined,
    @Param("friendshipId", new ParseUUIDPipe()) friendshipId: string,
  ): Promise<void> {
    await this.idempotency.run(actor.userId, "removeFriend", idempotencyKey(key), { friendshipId }, async () => {
      await this.friendships.remove(actor.userId, friendshipId);
      return null;
    });
  }
}
