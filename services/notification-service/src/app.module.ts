import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { BookingCoreCenterDirectory } from "./adapters/booking-core.client";
import {
  IdentityAudienceDirectory,
  IdentityDirectoryClient,
  IdentityEmailDirectory,
  IdentitySuperAdminDirectory,
} from "./adapters/identity.client";
import {
  AUDIENCE_DIRECTORY,
  CENTER_DIRECTORY,
  EMAIL_DIRECTORY,
  NoEmailDirectory,
  StaticSuperAdminDirectory,
  SUPER_ADMIN_DIRECTORY,
  UnconfiguredAudienceDirectory,
  UnconfiguredCenterDirectory,
} from "./adapters/directories";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "./config";
import { ConfigModule } from "./config.module";
import { verifySocketToken } from "./common/auth/verify-actor";
import { NotificationGateway, SOCKET_TOKEN_VERIFIER } from "./realtime/notification.gateway";
import { NotificationRealtime } from "./realtime/notification-realtime";
import { Telemetry } from "./common/telemetry";
import { EventConsumer } from "./consumers/event-consumer.service";
import { EventProcessor } from "./consumers/event-processor.service";
import { RabbitMqService } from "./consumers/rabbitmq.service";
import { DisabledMailSender, EmailDispatcher, MAIL_SENDER, SmtpMailSender } from "./delivery/email-dispatcher.service";
import { HealthController } from "./health/health.controller";
import { CampaignsService } from "./notification/campaigns.service";
import { NotificationRepository } from "./notification/notification.repository";
import { NotificationsController } from "./notification/notifications.controller";
import { NotificationsService } from "./notification/notifications.service";
import {
  BROADCAST_CAMPAIGN_MODEL,
  BroadcastCampaignSchema,
  DELIVERY_ATTEMPT_MODEL,
  DeliveryAttemptSchema,
  INBOX_EVENT_MODEL,
  InboxEventSchema,
  NOTIFICATION_MODEL,
  NotificationSchema,
  PASS_POST_PROJECTION_MODEL,
  PassPostProjectionSchema,
} from "./notification/schemas";

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forRootAsync({
      inject: [NOTIFICATION_CONFIG],
      useFactory: (config: NotificationConfig) => ({
        uri: config.mongoUri,
        serverSelectionTimeoutMS: 5000,
        autoIndex: true,
      }),
    }),
    MongooseModule.forFeature([
      { name: NOTIFICATION_MODEL, schema: NotificationSchema },
      { name: INBOX_EVENT_MODEL, schema: InboxEventSchema },
      { name: DELIVERY_ATTEMPT_MODEL, schema: DeliveryAttemptSchema },
      { name: BROADCAST_CAMPAIGN_MODEL, schema: BroadcastCampaignSchema },
      { name: PASS_POST_PROJECTION_MODEL, schema: PassPostProjectionSchema },
    ]),
  ],
  controllers: [NotificationsController, HealthController],
  providers: [
    NotificationRepository,
    NotificationsService,
    CampaignsService,
    EventProcessor,
    EventConsumer,
    RabbitMqService,
    EmailDispatcher,
    NotificationRealtime,
    NotificationGateway,
    { provide: SOCKET_TOKEN_VERIFIER, useValue: verifySocketToken },
    {
      provide: IdentityDirectoryClient,
      inject: [NOTIFICATION_CONFIG],
      useFactory: (config: NotificationConfig) =>
        config.identity ? new IdentityDirectoryClient(config.identity.origin, config.identity.credentials) : null,
    },
    // Identity first; SUPER_ADMIN_USER_IDS is only used when Identity is not configured.
    {
      provide: SUPER_ADMIN_DIRECTORY,
      inject: [NOTIFICATION_CONFIG, IdentityDirectoryClient, Telemetry],
      useFactory: (config: NotificationConfig, client: IdentityDirectoryClient | null, telemetry: Telemetry) => {
        if (!client || !config.identity) return new StaticSuperAdminDirectory(config.superAdminUserIds);
        if (config.superAdminUserIds.length)
          telemetry.logger.warn("SUPER_ADMIN_USER_IDS is ignored because IDENTITY_INTERNAL_URL is configured");
        return new IdentitySuperAdminDirectory(client, config.identity.cacheTtlMs);
      },
    },
    {
      provide: AUDIENCE_DIRECTORY,
      inject: [IdentityDirectoryClient],
      useFactory: (client: IdentityDirectoryClient | null) =>
        client ? new IdentityAudienceDirectory(client) : new UnconfiguredAudienceDirectory(),
    },
    {
      provide: EMAIL_DIRECTORY,
      inject: [NOTIFICATION_CONFIG, IdentityDirectoryClient],
      useFactory: (config: NotificationConfig, client: IdentityDirectoryClient | null) =>
        client && config.identity
          ? new IdentityEmailDirectory(client, config.identity.cacheTtlMs)
          : new NoEmailDirectory(),
    },
    {
      provide: CENTER_DIRECTORY,
      inject: [NOTIFICATION_CONFIG],
      useFactory: (config: NotificationConfig) =>
        config.bookingCore
          ? new BookingCoreCenterDirectory(config.bookingCore.origin, config.bookingCore.credentials)
          : new UnconfiguredCenterDirectory(),
    },
    {
      provide: MAIL_SENDER,
      inject: [NOTIFICATION_CONFIG],
      useFactory: (config: NotificationConfig) =>
        config.smtp ? new SmtpMailSender(config.smtp) : new DisabledMailSender(),
    },
  ],
})
export class AppModule {}
