import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Actor } from "@badminton/auth-contracts";
import { AuthGuard } from "../common/auth/auth.guard";
import type { AuthRequest } from "../common/auth/auth.types";
import { CurrentActor } from "../common/auth/current-actor.decorator";
import { Roles, RolesGuard } from "../common/auth/roles.guard";
import { CampaignsService } from "./campaigns.service";
import {
  BroadcastNotificationRequest,
  DeleteNotificationsQuery,
  ListNotificationsQuery,
  UrgentNotificationRequest,
} from "./notification.dto";
import { NotificationsService } from "./notifications.service";

@Controller("notifications")
@UseGuards(AuthGuard, RolesGuard)
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: ListNotificationsQuery) {
    return this.notifications.list(actor.userId, query);
  }

  @Get("unread-count")
  unreadCount(@CurrentActor() actor: Actor) {
    return this.notifications.unreadCount(actor.userId);
  }

  @Put("read-all")
  @HttpCode(204)
  async readAll(@CurrentActor() actor: Actor) {
    await this.notifications.markAllRead(actor.userId);
  }

  @Put(":notificationId/read")
  @HttpCode(204)
  async read(@CurrentActor() actor: Actor, @Param("notificationId") notificationId: string) {
    await this.notifications.markRead(actor.userId, notificationId);
  }

  /** Soft-deletes every read notification of the actor; `read=true` is mandatory. */
  @Delete()
  @HttpCode(200)
  removeRead(@CurrentActor() actor: Actor, @Query() _query: DeleteNotificationsQuery) {
    return this.notifications.removeRead(actor.userId);
  }

  @Delete(":notificationId")
  @HttpCode(204)
  async remove(@CurrentActor() actor: Actor, @Param("notificationId") notificationId: string) {
    await this.notifications.remove(actor.userId, notificationId);
  }

  @Post("broadcast")
  @HttpCode(202)
  @Roles("super_admin")
  broadcast(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: BroadcastNotificationRequest,
    @Req() req: AuthRequest,
  ) {
    return this.campaigns.broadcast(actor, key, body, req.requestId ?? "notification-api");
  }

  @Post("urgent")
  @HttpCode(200)
  @Roles("center_manager", "super_admin")
  urgent(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: UrgentNotificationRequest,
    @Req() req: AuthRequest,
  ) {
    return this.campaigns.urgent(actor, key, body, req.requestId ?? "notification-api");
  }
}
