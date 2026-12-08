import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Telemetry } from "../../src/common/observability/telemetry";
import { AmqpEventBus } from "../../src/events/amqp-event-bus";
import { buildEnvelope, type DomainEventEnvelope } from "../../src/events/envelope";

/** Exercises the amqplib adapter against a real broker: topic exchange, routing key = type. */
describe("AmqpEventBus against RabbitMQ", () => {
  let broker: StartedTestContainer;
  let url: string;
  const buses: AmqpEventBus[] = [];

  beforeAll(async () => {
    broker = await new GenericContainer("rabbitmq:3-management-alpine")
      .withExposedPorts(5672)
      .withWaitStrategy(Wait.forLogMessage(/Server startup complete/))
      .start();
    url = `amqp://guest:guest@${broker.getHost()}:${broker.getMappedPort(5672)}`;
  });

  afterAll(async () => {
    for (const bus of buses) await bus.close();
    await broker?.stop();
  });

  it("delivers only bound routing keys to the consumer queue", async () => {
    const exchange = "badminton.events";
    const consumer = new AmqpEventBus(url, exchange, "social-service.it-" + randomUUID(), new Telemetry());
    const producer = new AmqpEventBus(url, exchange, "unused", new Telemetry());
    buses.push(consumer, producer);
    const received: DomainEventEnvelope[] = [];
    let resolveSecond: () => void;
    const gotTwo = new Promise<void>((resolve) => (resolveSecond = resolve));
    let failOnce = true;
    await consumer.start(["booking.pass-closed.v1"], async (message) => {
      const envelope = JSON.parse(message.body.toString("utf8"));
      if (failOnce) {
        // A rejected handler must lead to redelivery, not loss.
        failOnce = false;
        throw new Error("transient");
      }
      received.push(envelope);
      if (received.length === 1) resolveSecond();
    });
    const ignored = buildEnvelope({ type: "booking.pass-created.v1", aggregateId: randomUUID(), correlationId: "it", payload: {} });
    const wanted = buildEnvelope({
      type: "booking.pass-closed.v1",
      aggregateId: randomUUID(),
      correlationId: "it",
      payload: { postId: randomUUID(), status: "EXPIRED" },
    });
    await producer.publish(ignored);
    await producer.publish(wanted);
    await Promise.race([gotTwo, new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 10_000))]);
    expect(received.map((e) => e.id)).toEqual([wanted.id]);
  });
});
