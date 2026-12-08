import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import amqp, { type Channel, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from "amqplib";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "../config";
import { Telemetry } from "../common/telemetry";
import { EVENT_TYPES, isValidDomainEvent, type DomainEvent } from "../events/domain-event";
import { EventConsumer } from "./event-consumer.service";

/**
 * Owns the broker connection: declares the topology, consumes the service queue
 * with manual ACK and publishes events produced by this service.
 *
 * Topology:
 *   badminton.events (topic) --24 routing keys--> notification-service.events
 *   notification-service.events --x-dead-letter-exchange--> notification.dlx --> notification.dlq
 */
@Injectable()
export class RabbitMqService implements OnApplicationBootstrap, OnApplicationShutdown {
  private connection?: ChannelModel;
  private consumeChannel?: Channel;
  private publishChannel?: ConfirmChannel;
  private consumerTag?: string;
  private stopping = false;
  private reconnectTimer?: NodeJS.Timeout;
  private connecting?: Promise<void>;
  private backoffMs = 1000;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    @Inject(NOTIFICATION_CONFIG) private readonly config: NotificationConfig,
    @Inject(EventConsumer) private readonly consumer: EventConsumer,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.rabbit.consumerEnabled) return;
    void this.connect();
  }

  get connected() {
    return Boolean(this.connection && this.consumeChannel && this.publishChannel);
  }

  /** Connects (or waits for the current attempt). Resolves even on failure; see `connected`. */
  connect(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    this.connecting ??= this.open()
      .then(() => {
        this.backoffMs = 1000;
      })
      .catch((error) => {
        this.telemetry.logger.warn({ err: String(error) }, "rabbitmq.connect.failed");
        void this.teardown();
        this.scheduleReconnect();
      })
      .finally(() => {
        this.connecting = undefined;
      });
    return this.connecting;
  }

  private scheduleReconnect() {
    if (this.stopping || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, delay);
    this.reconnectTimer.unref();
  }

  private async open() {
    const { rabbit } = this.config;
    const connection = await amqp.connect(rabbit.url, { timeout: 5000 });
    this.connection = connection;
    const lost = () => {
      if (this.connection !== connection) return;
      this.telemetry.metrics.brokerUp.set(0);
      this.connection = undefined;
      this.consumeChannel = undefined;
      this.publishChannel = undefined;
      this.consumerTag = undefined;
      this.scheduleReconnect();
    };
    connection.on("error", () => undefined);
    connection.on("close", lost);

    const channel = await connection.createChannel();
    channel.on("error", () => undefined);
    channel.on("close", () => {
      if (this.consumeChannel === channel) void connection.close().catch(() => undefined);
    });
    await channel.assertExchange(rabbit.exchange, "topic", { durable: true });
    await channel.assertExchange(rabbit.deadLetterExchange, "direct", { durable: true });
    await channel.assertQueue(rabbit.deadLetterQueue, { durable: true });
    await channel.bindQueue(rabbit.deadLetterQueue, rabbit.deadLetterExchange, rabbit.deadLetterQueue);
    await channel.assertQueue(rabbit.queue, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": rabbit.deadLetterExchange,
        "x-dead-letter-routing-key": rabbit.deadLetterQueue,
      },
    });
    for (const type of EVENT_TYPES) await channel.bindQueue(rabbit.queue, rabbit.exchange, type);
    await channel.prefetch(rabbit.prefetch);

    const publishChannel = await connection.createConfirmChannel();
    publishChannel.on("error", () => undefined);
    publishChannel.on("close", () => {
      if (this.publishChannel === publishChannel) void connection.close().catch(() => undefined);
    });

    this.consumeChannel = channel;
    this.publishChannel = publishChannel;
    const { consumerTag } = await channel.consume(
      rabbit.queue,
      (message) => {
        if (!message) return;
        this.track(this.handle(channel, message));
      },
      { noAck: false },
    );
    this.consumerTag = consumerTag;
    this.telemetry.metrics.brokerUp.set(1);
    this.telemetry.logger.info({ queue: rabbit.queue, bindings: EVENT_TYPES.length }, "rabbitmq.consumer.started");
  }

  private track(work: Promise<void>) {
    this.inFlight.add(work);
    void work.finally(() => this.inFlight.delete(work));
  }

  private async handle(channel: Channel, message: ConsumeMessage) {
    const decision = await this.consumer.handle(message.content);
    try {
      if (decision === "ack") channel.ack(message);
      else channel.nack(message, false, false);
    } catch {
      // Channel already closed: the broker redelivers; persistence is idempotent.
    }
  }

  /** Publishes an event produced by this service and waits for the broker confirm. */
  async publish(event: DomainEvent) {
    if (!isValidDomainEvent(event)) throw new Error(`Refusing to publish invalid ${event.type}`);
    if (!this.publishChannel) await this.connect();
    const channel = this.publishChannel;
    if (!channel) throw new Error("RabbitMQ is not connected");
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("RabbitMQ confirm timeout")), 5000);
      channel.publish(
        this.config.rabbit.exchange,
        event.type,
        Buffer.from(JSON.stringify(event)),
        {
          persistent: true,
          contentType: "application/json",
          messageId: event.id,
          correlationId: event.correlationId,
          type: event.type,
        },
        (error) => {
          clearTimeout(timeout);
          if (error) reject(error);
          else resolve();
        },
      );
    });
  }

  /** Current DLQ depth, or undefined when the broker is unreachable. */
  async deadLetterDepth(): Promise<number | undefined> {
    const channel = this.consumeChannel;
    if (!channel) return undefined;
    try {
      return (await channel.checkQueue(this.config.rabbit.deadLetterQueue)).messageCount;
    } catch {
      return undefined;
    }
  }

  private async teardown() {
    const connection = this.connection;
    this.connection = undefined;
    this.consumeChannel = undefined;
    this.publishChannel = undefined;
    this.consumerTag = undefined;
    this.telemetry.metrics.brokerUp.set(0);
    await connection?.close().catch(() => undefined);
  }

  async onApplicationShutdown() {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.connecting;
    if (this.consumeChannel && this.consumerTag)
      await this.consumeChannel.cancel(this.consumerTag).catch(() => undefined);
    this.consumer.stop();
    await Promise.allSettled([...this.inFlight]);
    await this.teardown();
  }
}
