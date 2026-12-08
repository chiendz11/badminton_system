import { Module, type Provider } from "@nestjs/common";
import { HttpPassPostsClient, PASS_POSTS_CLIENT } from "./clients/booking-core.client";
import { ObservabilityModule } from "./common/observability/observability.module";
import { Telemetry } from "./common/observability/telemetry";
import { ConversationController } from "./conversation/conversation.controller";
import { ConversationService } from "./conversation/conversation.service";
import { AmqpEventBus } from "./events/amqp-event-bus";
import { DisabledEventBus, EVENT_PUBLISHER, EVENT_SUBSCRIBER } from "./events/event-bus";
import { OutboxService } from "./events/outbox.service";
import { PassEventsConsumer } from "./events/pass-events.consumer";
import { DomainEventsConsumer } from "./events/domain-events.consumer";
import { IdentityEventsConsumer } from "./events/identity-events.consumer";
import { DirectoryController } from "./directory/directory.controller";
import { DirectoryService } from "./directory/directory.service";
import { DisplayNameService } from "./directory/display-names";
import { createUserDirectory } from "./directory/directory.factory";
import { USER_DIRECTORY } from "./directory/user-directory";
import { createUserDirectorySource, USER_DIRECTORY_SOURCE } from "./directory/user-directory-source";
import {
  DIRECTORY_SYNC_INTERVAL,
  DirectorySyncService,
  directorySyncInterval,
} from "./directory/directory-sync.service";
import { FriendshipController } from "./friendship/friendship.controller";
import { FriendshipService } from "./friendship/friendship.service";
import { REALTIME, RealtimeHub } from "./gateway/realtime";
import { SocialGateway } from "./gateway/social.gateway";
import { HealthController, MetricsController } from "./health/health.controller";
import { IdempotencyService } from "./idempotency/idempotency.service";
import { MessageController } from "./message/message.controller";
import { MessageService } from "./message/message.service";
import { PersistenceModule } from "./persistence/persistence.module";

const EVENT_BUS = Symbol("EVENT_BUS");

/** One amqplib adapter serves both ports; without RABBITMQ_URL events stay in the outbox. */
const eventBusProviders: Provider[] = [
  {
    provide: EVENT_BUS,
    inject: [Telemetry],
    useFactory: (telemetry: Telemetry) =>
      process.env.RABBITMQ_URL
        ? new AmqpEventBus(
            process.env.RABBITMQ_URL,
            process.env.RABBITMQ_EXCHANGE || "badminton.events",
            process.env.RABBITMQ_QUEUE || "social-service.booking-events",
            telemetry,
          )
        : new DisabledEventBus(),
  },
  { provide: EVENT_PUBLISHER, useExisting: EVENT_BUS },
  { provide: EVENT_SUBSCRIBER, useExisting: EVENT_BUS },
];

@Module({
  imports: [ObservabilityModule, PersistenceModule],
  controllers: [
    HealthController,
    MetricsController,
    FriendshipController,
    ConversationController,
    MessageController,
    DirectoryController,
  ],
  providers: [
    ...eventBusProviders,
    { provide: PASS_POSTS_CLIENT, useFactory: () => new HttpPassPostsClient() },
    RealtimeHub,
    { provide: REALTIME, useExisting: RealtimeHub },
    OutboxService,
    IdempotencyService,
    FriendshipService,
    ConversationService,
    MessageService,
    { provide: USER_DIRECTORY, useFactory: () => createUserDirectory() },
    DirectoryService,
    DisplayNameService,
    { provide: USER_DIRECTORY_SOURCE, useFactory: () => createUserDirectorySource() ?? null },
    { provide: DIRECTORY_SYNC_INTERVAL, useFactory: () => directorySyncInterval() },
    DirectorySyncService,
    PassEventsConsumer,
    IdentityEventsConsumer,
    DomainEventsConsumer,
    SocialGateway,
  ],
})
export class AppModule {}
