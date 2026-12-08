import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config";
import { Telemetry } from "../../src/common/telemetry";
import { EventConsumer } from "../../src/consumers/event-consumer.service";
import { PermanentEventError, TransientEventError } from "../../src/consumers/event-processor.service";
import { parseDomainEvent } from "../../src/events/domain-event";
import { notificationId } from "../../src/notification/notification.repository";
import { samples } from "../support/events";

function consumerWith(process: () => Promise<unknown>, maxAttempts = 3) {
  const config = loadConfig({ CONSUMER_MAX_ATTEMPTS: String(maxAttempts), CONSUMER_RETRY_BASE_MS: "1" });
  const recordAttempt = vi.fn().mockResolvedValue(undefined);
  const processor = { process: vi.fn(process) };
  const consumer = new EventConsumer(processor as any, { recordAttempt } as any, config, new Telemetry());
  return { consumer, processor, recordAttempt };
}

const body = Buffer.from(JSON.stringify(samples["booking.reminder.v1"]()));

describe("event consumer retry policy", () => {
  it("acks after a successful persist", async () => {
    const event = parseDomainEvent(body);
    const { consumer } = consumerWith(async () => ({ status: "processed", event, recipients: 1 }));
    await expect(consumer.handle(body)).resolves.toBe("ack");
  });

  it("dead-letters schema errors immediately without retrying", async () => {
    const { consumer, processor, recordAttempt } = consumerWith(async () => {
      throw new PermanentEventError("bad", "invalid_schema");
    });
    await expect(consumer.handle(body)).resolves.toBe("dead-letter");
    expect(processor.process).toHaveBeenCalledTimes(1);
    expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ outcome: "DEAD_LETTERED", attempt: 1 }));
  });

  it("retries transient failures with backoff, then dead-letters", async () => {
    const { consumer, processor, recordAttempt } = consumerWith(async () => {
      throw new TransientEventError("mongo down");
    }, 3);
    await expect(consumer.handle(body)).resolves.toBe("dead-letter");
    expect(processor.process).toHaveBeenCalledTimes(3);
    expect(recordAttempt.mock.calls.map(([a]) => a.outcome)).toEqual(["RETRY", "RETRY", "DEAD_LETTERED"]);
  });

  it("recovers when a retry succeeds", async () => {
    const event = parseDomainEvent(body);
    let calls = 0;
    const { consumer } = consumerWith(async () => {
      if (++calls < 2) throw new Error("timeout");
      return { status: "processed", event, recipients: 1 };
    });
    await expect(consumer.handle(body)).resolves.toBe("ack");
    expect(calls).toBe(2);
  });

  it("never throws even when attempt history cannot be written", async () => {
    const config = loadConfig({ CONSUMER_MAX_ATTEMPTS: "1", CONSUMER_RETRY_BASE_MS: "1" });
    const consumer = new EventConsumer(
      { process: async () => Promise.reject(new Error("db")) } as any,
      { recordAttempt: async () => Promise.reject(new Error("db")) } as any,
      config,
      new Telemetry(),
    );
    await expect(consumer.handle(body)).resolves.toBe("dead-letter");
  });
});

describe("domain event parsing", () => {
  it("rejects invalid JSON, unknown types and payload drift", () => {
    expect(() => parseDomainEvent(Buffer.from("{"))).toThrow(/JSON/);
    expect(() => parseDomainEvent(JSON.stringify({ ...samples["booking.reminder.v1"](), type: "x.y.v1" }))).toThrow(
      /Unknown/,
    );
    const drift = samples["booking.pass-closed.v1"]();
    (drift.payload as any).sellerUserId = "user-seller";
    expect(() => parseDomainEvent(JSON.stringify(drift))).toThrow(/domain-event.schema.json/);
  });
});

describe("notification ids", () => {
  it("are stable UUIDs per (eventId, recipient, channel)", () => {
    const a = notificationId("e1", "u1", "IN_APP");
    expect(a).toBe(notificationId("e1", "u1", "IN_APP"));
    expect(a).not.toBe(notificationId("e1", "u1", "EMAIL"));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("configuration", () => {
  it("requires M2M settings together and parses super admins", () => {
    expect(() => loadConfig({ M2M_CLIENT_ID: "notification-service" })).toThrow();
    const config = loadConfig({ SUPER_ADMIN_USER_IDS: " admin-1, ,admin-2 " });
    expect(config.superAdminUserIds).toEqual(["admin-1", "admin-2"]);
    expect(config.bookingCore).toBeUndefined();
    expect(config.smtp).toBeUndefined();
    expect(config.rabbit.exchange).toBe("badminton.events");
    expect(config.rabbit.deadLetterQueue).toBe("notification.dlq");
    expect(config.identity).toBeUndefined();
  });

  it("configures Identity lookups only with M2M credentials and IDENTITY_INTERNAL_URL", () => {
    const m2m = {
      IDENTITY_TOKEN_URL: "http://identity:8084/oauth/token",
      M2M_CLIENT_ID: "notification-service",
      M2M_CLIENT_SECRET: "local-notification-m2m-secret-change-me-0004",
    };
    expect(() => loadConfig(m2m)).toThrow(/IDENTITY_INTERNAL_URL/);
    expect(loadConfig({ IDENTITY_INTERNAL_URL: "http://identity:8084" }).identity).toBeUndefined();
    const identityOnly = loadConfig({ ...m2m, IDENTITY_INTERNAL_URL: "http://identity:8084" });
    expect(identityOnly.identity).toMatchObject({ origin: "http://identity:8084", cacheTtlMs: 60_000 });
    expect(identityOnly.bookingCore).toBeUndefined();
    const both = loadConfig({
      ...m2m,
      IDENTITY_INTERNAL_URL: "http://identity:8084",
      BOOKING_CORE_INTERNAL_URL: "http://api:3000",
      IDENTITY_CACHE_TTL_SECONDS: "5",
    });
    expect(both.identity?.cacheTtlMs).toBe(5000);
    expect(both.bookingCore?.origin).toBe("http://api:3000");
    expect(() => loadConfig({ ...m2m, IDENTITY_INTERNAL_URL: "http://identity:8084/internal" })).toThrow();
  });
});
