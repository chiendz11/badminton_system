import amqplib, { type Channel, type ChannelModel, type ConfirmChannel } from "amqplib";
import type { Telemetry } from "../common/observability/telemetry";
import type { DomainEventEnvelope } from "./envelope";
import type { ConsumedMessage, EventPublisher, EventSubscriber } from "./event-bus";

const RECONNECT_MS = 5000;

/** amqplib adapter for the shared topic exchange. Hidden behind EVENT_PUBLISHER / EVENT_SUBSCRIBER. */
export class AmqpEventBus implements EventPublisher, EventSubscriber {
  private publishConnection?: ChannelModel;
  private publishChannel?: ConfirmChannel;
  private connecting?: Promise<ConfirmChannel>;
  private consumerConnection?: ChannelModel;
  private consumerChannel?: Channel;
  private reconnectTimer?: NodeJS.Timeout;
  private closed = false;

  constructor(
    private readonly url: string,
    private readonly exchange: string,
    private readonly queue: string,
    private readonly telemetry: Telemetry,
  ) {}

  private async channel(): Promise<ConfirmChannel> {
    if (this.publishChannel) return this.publishChannel;
    this.connecting ??= (async () => {
      const connection = await amqplib.connect(this.url, { timeout: 5000 });
      const reset = () => {
        this.publishChannel = undefined;
        this.publishConnection = undefined;
      };
      connection.on("error", (err) => this.telemetry.logger.warn({ err }, "amqp.publisher.connection_error"));
      connection.on("close", reset);
      const channel = await connection.createConfirmChannel();
      channel.on("error", (err) => this.telemetry.logger.warn({ err }, "amqp.publisher.channel_error"));
      channel.on("close", () => (this.publishChannel = undefined));
      await channel.assertExchange(this.exchange, "topic", { durable: true });
      this.publishConnection = connection;
      this.publishChannel = channel;
      return channel;
    })().finally(() => (this.connecting = undefined));
    return this.connecting;
  }

  async publish(envelope: DomainEventEnvelope): Promise<void> {
    const channel = await this.channel();
    channel.publish(this.exchange, envelope.type, Buffer.from(JSON.stringify(envelope), "utf8"), {
      persistent: true,
      contentType: "application/json",
      messageId: envelope.id,
      correlationId: envelope.correlationId,
      type: envelope.type,
      timestamp: Math.floor(Date.now() / 1000),
    });
    await channel.waitForConfirms();
  }

  async start(routingKeys: string[], handle: (message: ConsumedMessage) => Promise<void>): Promise<void> {
    this.closed = false;
    try {
      const connection = await amqplib.connect(this.url, { timeout: 5000 });
      connection.on("error", (err) => this.telemetry.logger.warn({ err }, "amqp.consumer.connection_error"));
      connection.on("close", () => {
        this.consumerConnection = undefined;
        this.consumerChannel = undefined;
        this.scheduleReconnect(routingKeys, handle);
      });
      const channel = await connection.createChannel();
      await channel.assertExchange(this.exchange, "topic", { durable: true });
      await channel.assertQueue(this.queue, { durable: true });
      for (const key of routingKeys) await channel.bindQueue(this.queue, this.exchange, key);
      await channel.prefetch(10);
      await channel.consume(this.queue, (message) => {
        if (!message) return;
        handle({ body: message.content }).then(
          () => channel.ack(message),
          (err) => {
            this.telemetry.logger.warn({ err }, "amqp.consumer.handle_failed");
            // Transient failure (Mongo down): give the broker a moment before redelivery.
            setTimeout(() => {
              try {
                channel.nack(message, false, true);
              } catch {
                /* channel already closed; broker redelivers */
              }
            }, 1000).unref();
          },
        );
      });
      this.consumerConnection = connection;
      this.consumerChannel = channel;
      this.telemetry.logger.info({ queue: this.queue, routingKeys }, "amqp.consumer.started");
    } catch (err) {
      this.telemetry.logger.warn({ err }, "amqp.consumer.start_failed");
      this.scheduleReconnect(routingKeys, handle);
    }
  }

  private scheduleReconnect(routingKeys: string[], handle: (message: ConsumedMessage) => Promise<void>) {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.start(routingKeys, handle);
    }, RECONNECT_MS);
    this.reconnectTimer.unref();
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.consumerChannel?.close().catch(() => undefined);
    await this.consumerConnection?.close().catch(() => undefined);
    await this.publishChannel?.close().catch(() => undefined);
    await this.publishConnection?.close().catch(() => undefined);
  }
}
