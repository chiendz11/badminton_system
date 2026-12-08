import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { BOOKING_EVENT_TYPES, eventTypeOf, IDENTITY_EVENT_TYPES } from "./envelope";
import { EVENT_SUBSCRIBER, type ConsumedMessage, type EventSubscriber } from "./event-bus";
import { IdentityEventsConsumer } from "./identity-events.consumer";
import { PassEventsConsumer } from "./pass-events.consumer";

export const CONSUMED_EVENT_TYPES = [
  ...Object.values(BOOKING_EVENT_TYPES),
  ...Object.values(IDENTITY_EVENT_TYPES),
] as readonly string[];

/**
 * Single consumer of the social-service queue: binds every routing key social-service handles and
 * hands each message to the handler of its `type`. Each handler validates the full envelope.
 */
@Injectable()
export class DomainEventsConsumer implements OnApplicationBootstrap, OnModuleDestroy {
  constructor(
    @Inject(EVENT_SUBSCRIBER) private readonly subscriber: EventSubscriber,
    @Inject(PassEventsConsumer) private readonly pass: PassEventsConsumer,
    @Inject(IdentityEventsConsumer) private readonly identity: IdentityEventsConsumer,
  ) {}

  async onApplicationBootstrap() {
    await this.subscriber.start([...CONSUMED_EVENT_TYPES], async (message) => {
      await this.handle(message);
    });
  }

  async onModuleDestroy() {
    await this.subscriber.close?.();
  }

  async handle(message: ConsumedMessage) {
    let type: string | undefined;
    try {
      type = eventTypeOf(JSON.parse(message.body.toString("utf8")));
    } catch {
      type = undefined;
    }
    if (type && (Object.values(IDENTITY_EVENT_TYPES) as string[]).includes(type)) return this.identity.handle(message);
    return this.pass.handle(message);
  }
}
