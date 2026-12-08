import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020";
import formats from "ajv-formats";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Telemetry } from "../../src/common/observability/telemetry";
import { OutboxRelayWorker } from "../../src/infrastructure/outbox/outbox-relay.worker";
import { buildOutboxEnvelope } from "../../src/infrastructure/outbox/outbox.service";
import { IdentityClientService } from "../../src/modules/internal/identity-client.service";

const domainEventSchema = JSON.parse(
  readFileSync(
    path.resolve("../../contracts/events/domain-event.schema.json"),
    "utf8",
  ),
);
const bookingEventSchema = JSON.parse(
  readFileSync(
    path.resolve("../../contracts/events/booking-event.schema.json"),
    "utf8",
  ),
);

const ajv = new Ajv({ allErrors: true });
formats(ajv);
const ajv2020 = new Ajv2020({ allErrors: true });
formats(ajv2020);
const validateDomainEvent = ajv2020.compile(domainEventSchema);
const validateBookingEvent = ajv.compile(bookingEventSchema);

describe("Outbox envelope formatting", () => {
  test("formats baseline booking.confirmed.v1 event for booking-event schema", () => {
    const envelope = buildOutboxEnvelope({
      id: "11111111-1111-4111-8111-111111111111",
      type: "booking.confirmed.v1",
      aggregateId: "22222222-2222-4222-8222-222222222222",
      createdAt: new Date("2030-01-01T00:00:00.000Z"),
      correlationId: "req-123",
      payload: {
        bookingId: "22222222-2222-4222-8222-222222222222",
        reservationId: "33333333-3333-4333-8333-333333333333",
        centerId: "44444444-4444-4444-8444-444444444444",
        userId: "user-1",
        date: "2030-01-02",
        totalPrice: 100000,
        selections: [
          {
            courtId: "55555555-5555-4555-8555-555555555555",
            courtName: "Sân 1",
            slots: [600],
            price: 100000,
          },
        ],
      },
    });
    expect(validateBookingEvent(envelope)).toBe(true);
  });

  test("formats v1 domain events to strictly match domain-event.schema.json", () => {
    const samples = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        type: "booking.center-assigned.v1",
        aggregateId: "44444444-4444-4444-8444-444444444444",
        createdAt: new Date("2030-01-01T00:00:00.000Z"),
        correlationId: "req-center",
        payload: {
          centerId: "44444444-4444-4444-8444-444444444444",
          centerName: "Sân Cầu Lông A",
          managerId: "manager-1",
          isActive: false,
        },
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        type: "booking.series-confirmed.v1",
        aggregateId: "55555555-5555-4555-8555-555555555555",
        createdAt: new Date("2030-01-01T00:00:00.000Z"),
        correlationId: null,
        payload: {
          seriesId: "55555555-5555-4555-8555-555555555555",
          centerId: "44444444-4444-4444-8444-444444444444",
          recipientUserId: "user-1",
          totalOccurrences: 4,
          startDate: "2030-01-08",
          endDate: "2030-01-15",
        },
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        type: "booking.reminder.v1",
        aggregateId: "66666666-6666-4666-8666-666666666666",
        createdAt: new Date("2030-01-01T00:00:00.000Z"),
        correlationId: "req-rem",
        payload: {
          bookingId: "66666666-6666-4666-8666-666666666666",
          centerId: "44444444-4444-4444-8444-444444444444",
          userId: "user-1",
          date: "2030-01-08",
          startMinute: 600,
          reminderWindow: "T-24h",
        },
      },
      ...[
        {
          type: "booking.pass-created.v1",
          payload: {
            postId: "77777777-7777-4777-8777-777777777777",
            bookingId: "66666666-6666-4666-8666-666666666666",
            sellerUserId: "seller-1",
            expiresAt: "2030-01-08T09:00:00.000Z",
          },
        },
        {
          type: "booking.pass-interest-added.v1",
          payload: {
            postId: "77777777-7777-4777-8777-777777777777",
            sellerUserId: "seller-1",
            buyerUserId: "buyer-1",
          },
        },
        {
          type: "booking.pass-transferred.v1",
          payload: {
            transferId: "88888888-8888-4888-8888-888888888888",
            postId: "77777777-7777-4777-8777-777777777777",
            bookingId: "66666666-6666-4666-8666-666666666666",
            fromUserId: "seller-1",
            toUserId: "buyer-1",
          },
        },
        {
          type: "booking.pass-closed.v1",
          payload: {
            postId: "77777777-7777-4777-8777-777777777777",
            status: "EXPIRED",
          },
        },
        {
          type: "booking.payment-succeeded.v1",
          payload: {
            paymentAttemptId: "77777777-7777-4777-8777-777777777777",
            bookingId: "66666666-6666-4666-8666-666666666666",
            userId: "payer-1",
            amount: 80000,
            currency: "VND",
            paidAt: "2030-01-07T10:01:00.000Z",
          },
        },
      ].map((event, index) => ({
        id: `9999999${index}-9999-4999-8999-999999999999`,
        aggregateId: "77777777-7777-4777-8777-777777777777",
        createdAt: new Date("2030-01-01T00:00:00.000Z"),
        correlationId: index % 2 ? null : "req-pass",
        ...event,
      })),
    ];

    for (const row of samples) {
      const envelope = buildOutboxEnvelope(row);
      expect({ type: row.type, valid: validateDomainEvent(envelope) }).toEqual({
        type: row.type,
        valid: true,
      });
    }
  });
});

describe("OutboxRelayWorker", () => {
  test("marks published rows and increments attempts on failure without stopping batch", async () => {
    const rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        type: "booking.center-assigned.v1",
        aggregateId: "44444444-4444-4444-8444-444444444444",
        createdAt: new Date("2030-01-01T00:00:00.000Z"),
        correlationId: "corr-1",
        attempts: 0,
        publishedAt: null,
        payload: {
          centerId: "44444444-4444-4444-8444-444444444444",
          centerName: "Sân A",
          managerId: "m1",
          isActive: false,
        },
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        type: "booking.reminder.v1",
        aggregateId: "66666666-6666-4666-8666-666666666666",
        createdAt: new Date("2030-01-01T00:01:00.000Z"),
        correlationId: "corr-2",
        attempts: 0,
        publishedAt: null,
        payload: {
          bookingId: "66666666-6666-4666-8666-666666666666",
          centerId: "44444444-4444-4444-8444-444444444444",
          userId: "u1",
          date: "2030-01-02",
          startMinute: 600,
          reminderWindow: "T-2h",
        },
      },
    ];
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      outboxEvent: {
        findMany: jest.fn().mockResolvedValue(rows),
        updateMany,
        update,
      },
    } as any;

    const publish = jest
      .fn()
      .mockRejectedValueOnce(new Error("broker down"))
      .mockResolvedValueOnce(undefined);
    const telemetry = new Telemetry();
    telemetry.logger.level = "silent";

    const fixedNow = new Date("2030-01-01T00:02:00.000Z");
    const worker = new OutboxRelayWorker(
      prisma,
      { publish },
      { now: () => fixedNow },
      telemetry,
    );

    const published = await worker.flushPending();
    expect(published).toBe(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: rows[0].id },
      data: { attempts: { increment: 1 } },
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: rows[1].id, publishedAt: null },
      data: { publishedAt: fixedNow },
    });
  });
});

describe("IdentityClientService", () => {
  const saved = { ...process.env };
  const originalFetch = global.fetch;
  afterEach(() => {
    process.env = { ...saved };
    global.fetch = originalFetch;
  });

  test("fetches service credentials once and keeps validating the current account on each lookup", async () => {
    const telemetry = new Telemetry();
    telemetry.logger.level = "silent";
    await expect(new IdentityClientService(telemetry).account("m1")).rejects.toThrow(ServiceUnavailableException);

    process.env.IDENTITY_INTERNAL_URL = "http://identity:8084";
    process.env.IDENTITY_TOKEN_URL = "http://identity:8084/oauth/token";
    process.env.M2M_CLIENT_ID = "booking-core";
    process.env.M2M_CLIENT_SECRET = "isolated-booking-fixture-secret-0001";
    const upstream = jest.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith("/oauth/token"))
        return Response.json({ access_token: "service-jwt", token_type: "Bearer", expires_in: 300, scope: "identity:users:read" });
      expect(options?.headers).toMatchObject({ Authorization: "Bearer service-jwt" });
      if (url.endsWith("/missing")) return new Response(null, { status: 404 });
      const userId = url.endsWith("/m1") ? "m1" : "u1";
      return Response.json({
        userId, role: userId === "m1" ? "center_manager" : "user",
        isActive: true, isVerified: true, authVersion: 0,
      });
    });
    global.fetch = upstream as typeof fetch;
    const client = new IdentityClientService(telemetry);
    await expect(client.assertManageableUser("m1")).resolves.toMatchObject({ userId: "m1", role: "center_manager" });
    await expect(client.assertManageableUser("u1")).rejects.toThrow(BadRequestException);
    await expect(client.assertManageableUser("missing")).rejects.toThrow(BadRequestException);
    expect(upstream.mock.calls.filter(([url]) => url.endsWith("/oauth/token"))).toHaveLength(1);
  });
});
