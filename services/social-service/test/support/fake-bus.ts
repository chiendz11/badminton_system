import type { DomainEventEnvelope } from "../../src/events/envelope";
import type { ConsumedMessage, EventPublisher, EventSubscriber } from "../../src/events/event-bus";

/** In-memory stand-in for RabbitMQ: records publishes, lets tests deliver booking events. */
export class FakeBus implements EventPublisher, EventSubscriber {
  readonly published: DomainEventEnvelope[] = [];
  routingKeys: string[] = [];
  private handler?: (message: ConsumedMessage) => Promise<void>;

  async publish(envelope: DomainEventEnvelope) {
    this.published.push(envelope);
  }

  async start(routingKeys: string[], handle: (message: ConsumedMessage) => Promise<void>) {
    this.routingKeys = routingKeys;
    this.handler = handle;
  }

  async deliver(envelope: unknown) {
    if (!this.handler) throw new Error("consumer not started");
    await this.handler({ body: Buffer.from(JSON.stringify(envelope)) });
  }
}
