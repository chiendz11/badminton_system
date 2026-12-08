import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../common/auth/auth.guard";
import { CurrentActor, RequestId } from "../common/auth/current-actor.decorator";
import type { VerifiedActor } from "../common/auth/verify-actor";
import { ListQueryDto } from "../common/http/list.dto";
import { MessageCreateDto, ReadRequestDto } from "./message.dto";
import { MessageService } from "./message.service";

@Controller("conversations/:conversationId")
@UseGuards(AuthGuard)
export class MessageController {
  constructor(@Inject(MessageService) private readonly messages: MessageService) {}

  @Get("messages")
  list(
    @CurrentActor() actor: VerifiedActor,
    @Param("conversationId", new ParseUUIDPipe()) conversationId: string,
    @Query() query: ListQueryDto,
  ) {
    return this.messages.list(actor.userId, conversationId, query.cursor, query.limit ?? 20);
  }

  @Post("messages")
  @HttpCode(201)
  async send(
    @CurrentActor() actor: VerifiedActor,
    @RequestId() requestId: string,
    @Param("conversationId", new ParseUUIDPipe()) conversationId: string,
    @Body() body: MessageCreateDto,
  ) {
    return (await this.messages.send(actor.userId, conversationId, body, requestId)).message;
  }

  @Put("read")
  @HttpCode(204)
  async read(
    @CurrentActor() actor: VerifiedActor,
    @Param("conversationId", new ParseUUIDPipe()) conversationId: string,
    @Body() body: ReadRequestDto,
  ): Promise<void> {
    await this.messages.markRead(actor.userId, conversationId, body.messageId);
  }
}
