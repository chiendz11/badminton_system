import type { DomainEventEnvelope } from "./envelope";

/** Port for publishing envelopes to the badminton.events topic exchange (routing key = type). */
export const EVENT_PUBLISHER = Symbol("EVENT_PUBLISHER");
export interface EventPublisher {
  publish(envelope: DomainEventEnvelope): Promise<void>;
  close?(): Promise<void>;
}

export interface ConsumedMessage {
  body: Buffer;
}

/** Port for consuming booking events. `handle` resolving = ack; rejecting = nack/requeue. */
export const EVENT_SUBSCRIBER = Symbol("EVENT_SUBSCRIBER");
export interface EventSubscriber {
  start(routingKeys: string[], handle: (message: ConsumedMessage) => Promise<void>): Promise<void>;
  close?(): Promise<void>;
}

/** Used when RABBITMQ_URL is absent (local dev/tests): events stay in the outbox, nothing is consumed. */
export class DisabledEventBus implements EventPublisher, EventSubscriber {
  async publish(): Promise<void> {
    throw new Error("RABBITMQ_URL is not configured");
  }
  async start(): Promise<void> {}
}
