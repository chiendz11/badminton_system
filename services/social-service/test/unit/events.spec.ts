import { describe, expect, it, vi } from "vitest";
import { Telemetry } from "../../src/common/observability/telemetry";
import { buildEnvelope, parseBookingPassEvent } from "../../src/events/envelope";
import { PassEventsConsumer } from "../../src/events/pass-events.consumer";

const POST = "b0000000-0000-4000-8000-000000000001";
const transferred = {
  id: "e0000000-0000-4000-8000-000000000001",
  type: "booking.pass-transferred.v1",
  aggregateId: "d0000000-0000-4000-8000-000000000001",
  createdAt: "2026-12-07T10:00:00Z",
  schemaVersion: 1,
  producer: "booking-core",
  correlationId: "req-1",
  payload: {
    transferId: "f0000000-0000-4000-8000-000000000001",
    postId: POST,
    bookingId: "d0000000-0000-4000-8000-000000000001",
    fromUserId: "seller",
    toUserId: "buyer",
  },
};

describe("booking pass event parsing", () => {
  it("maps pass-transferred to SOLD and pass-closed to its status", () => {
    expect(parseBookingPassEvent(transferred)).toEqual({ id: transferred.id, type: transferred.type, postId: POST, status: "SOLD" });
    expect(
      parseBookingPassEvent({ ...transferred, type: "booking.pass-closed.v1", payload: { postId: POST, status: "EXPIRED" } }),
    ).toMatchObject({ status: "EXPIRED" });
  });

  it.each([
    ["wrong producer", { ...transferred, producer: "social-service" }],
    ["wrong version", { ...transferred, schemaVersion: 2 }],
    ["extra field", { ...transferred, extra: true }],
    ["extra payload field", { ...transferred, payload: { ...transferred.payload, status: "SOLD" } }],
    ["closed with SOLD", { ...transferred, type: "booking.pass-closed.v1", payload: { postId: POST, status: "SOLD" } }],
    ["unrelated type", { ...transferred, type: "booking.pass-created.v1" }],
    ["not an object", "nope"],
  ])("rejects %s", (_name, value) => {
    expect(parseBookingPassEvent(value)).toBeUndefined();
  });

  it("builds social envelopes with schemaVersion 1 and producer social-service", () => {
    const envelope = buildEnvelope({ type: "social.friendship-requested.v1", aggregateId: POST, correlationId: "", payload: {} });
    expect(envelope).toMatchObject({ schemaVersion: 1, producer: "social-service", correlationId: "social-service" });
  });
});

describe("pass events consumer", () => {
  function setup(seen: boolean) {
    const inbox = { exists: vi.fn(async () => (seen ? { _id: 1 } : null)), create: vi.fn(async () => ({})) };
    const conversations = { lockPassConversations: vi.fn(async () => 2) };
    const consumer = new PassEventsConsumer(inbox as never, conversations as never, new Telemetry());
    return { consumer, inbox, conversations };
  }
  const message = (value: unknown) => ({ body: Buffer.from(JSON.stringify(value)) });

  it("locks rooms and records the event in the inbox", async () => {
    const { consumer, inbox, conversations } = setup(false);
    await expect(consumer.handle(message(transferred))).resolves.toBe("processed");
    expect(conversations.lockPassConversations).toHaveBeenCalledWith(POST, "SOLD");
    expect(inbox.create).toHaveBeenCalledWith(expect.objectContaining({ eventId: transferred.id }));
  });

  it("skips an event already in the inbox", async () => {
    const { consumer, conversations } = setup(true);
    await expect(consumer.handle(message(transferred))).resolves.toBe("duplicate");
    expect(conversations.lockPassConversations).not.toHaveBeenCalled();
  });

  it("acks and drops malformed messages without touching rooms", async () => {
    const { consumer, conversations } = setup(false);
    await expect(consumer.handle({ body: Buffer.from("{not json") })).resolves.toBe("rejected");
    expect(conversations.lockPassConversations).not.toHaveBeenCalled();
  });
});
