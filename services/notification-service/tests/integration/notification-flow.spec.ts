import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { RabbitMQContainer, type StartedRabbitMQContainer } from "@testcontainers/rabbitmq";
import amqp, { type ChannelModel, type ConfirmChannel } from "amqplib";
import type { Model } from "mongoose";
import { getModelToken } from "@nestjs/mongoose";
import { io as ioClient, type Socket } from "socket.io-client";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { keys, signUser } from "../../../../packages/auth-contracts/test/keys";
import { CENTER_DIRECTORY, type CenterDirectory } from "../../src/adapters/directories";
import { AppModule } from "../../src/app.module";
import { configureHttp } from "../../src/bootstrap-http";
import { RabbitMqService } from "../../src/consumers/rabbitmq.service";
import type { DomainEvent } from "../../src/events/domain-event";
import { NotificationRepository } from "../../src/notification/notification.repository";
import { toView } from "../../src/notification/notifications.service";
import {
  BROADCAST_CAMPAIGN_MODEL,
  DELIVERY_ATTEMPT_MODEL,
  INBOX_EVENT_MODEL,
  NOTIFICATION_MODEL,
  type BroadcastCampaignDoc,
  type DeliveryAttemptDoc,
  type InboxEventDoc,
  type NotificationDoc,
} from "../../src/notification/schemas";
import { event, ids, samples } from "../support/events";
import { expectSchema } from "../support/openapi";

const CENTER = ids.center;
const WEB_ORIGIN = "http://localhost:8082";
const OTHER_CENTER = "a1104000-0000-4000-8000-000000000099";

let mongo: StartedMongoDBContainer;
let rabbit: StartedRabbitMQContainer;
let mailpit: StartedTestContainer;
let app: INestApplication;
let publisher: ChannelModel;
let channel: ConfirmChannel;
let notifications: Model<NotificationDoc>;
let inbox: Model<InboxEventDoc>;
let attempts: Model<DeliveryAttemptDoc>;
let campaigns: Model<BroadcastCampaignDoc>;
let mailpitApi: string;

let identityServer: Server;
const centers: CenterDirectory = {
  configured: true,
  ownership: async (centerId, managerId) =>
    centerId === CENTER
      ? {
          centerId,
          managerId: "manager-1",
          isActive: true,
          ...(managerId === undefined ? {} : { isManager: managerId === "manager-1" }),
        }
      : null,
  customersOn: async (centerId) => (centerId === CENTER ? ["urgent-user-1", "urgent-user-2"] : null),
};

/**
 * Stand-in for Identity's private API: POST /oauth/token plus the two internal
 * recipient endpoints, with the same shapes as contracts/identity/openapi.json.
 * Pages hold at most two users so every multi-user listing spans several pages.
 */
const M2M_SECRET = "local-notification-m2m-secret-change-me-0004";
const IDENTITY_SCOPE = "identity:users:contact-read identity:users:directory-read";
const IDENTITY_PAGE = 2;
const identityUsers = [
  { userId: "admin-1", role: "super_admin", isActive: true },
  { userId: "admin-off", role: "super_admin", isActive: false },
  { userId: "bc-user-1", role: "user", isActive: true },
  { userId: "bc-user-2", role: "user", isActive: true },
  { userId: "bc-user-off", role: "user", isActive: false },
  { userId: "manager-1", role: "center_manager", isActive: true },
].sort((a, b) => a.userId.localeCompare(b.userId));
const identityLog: string[] = [];
const contactEmail = (userId: string) => `${userId}@identity.example.test`;

function startIdentity(): Promise<string> {
  identityServer = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://identity.test");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "POST" && url.pathname === "/oauth/token") {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        const basic = Buffer.from(`notification-service:${M2M_SECRET}`).toString("base64");
        if (req.headers.authorization !== `Basic ${basic}`) return json(401, { error: "invalid_client" });
        if (form.get("audience") !== "badminton-identity-api" || form.get("scope") !== IDENTITY_SCOPE)
          return json(400, { error: "invalid_scope" });
        identityLog.push("token");
        json(200, { access_token: "identity-m2m-token", token_type: "Bearer", expires_in: 300, scope: IDENTITY_SCOPE });
      });
      return;
    }
    if (req.headers.authorization !== "Bearer identity-m2m-token") return json(401, { message: "no token" });
    identityLog.push(`${url.pathname}${url.search}`);
    const contact = /^\/internal\/identity\/users\/([^/]+)\/contact$/.exec(url.pathname);
    if (req.method === "GET" && contact) {
      const userId = decodeURIComponent(contact[1]);
      if (userId === "ghost-user") return json(404, { message: "Không tìm thấy tài khoản" });
      return json(200, {
        userId,
        email: contactEmail(userId),
        displayName: userId,
        isActive: true,
        isVerified: userId !== "unverified-user",
      });
    }
    if (req.method === "GET" && url.pathname === "/internal/identity/users") {
      const role = url.searchParams.get("role");
      const isActive = url.searchParams.get("isActive");
      const cursor = url.searchParams.get("cursor");
      const after = cursor ? Buffer.from(cursor, "base64url").toString() : "";
      const matching = identityUsers.filter(
        (u) =>
          (!role || u.role === role) &&
          (isActive === null || String(u.isActive) === isActive) &&
          u.userId > after,
      );
      const items = matching.slice(0, IDENTITY_PAGE).map((u) => ({ ...u, displayName: u.userId }));
      return json(200, {
        items,
        nextCursor:
          matching.length > IDENTITY_PAGE ? Buffer.from(items[items.length - 1].userId).toString("base64url") : null,
      });
    }
    json(404, { message: "not found" });
  });
  return new Promise((resolve) =>
    identityServer.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(identityServer.address() as AddressInfo).port}`),
    ),
  );
}

async function mailTo(address: string, subject: string) {
  return until(
    async () =>
      (
        (await (await fetch(`${mailpitApi}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)).json()) as {
          messages: Array<{ Subject: string; To: Array<{ Address: string }> }>;
        }
      ).messages.filter((m) => m.Subject === subject && m.To.some((to) => to.Address === address)),
    (found) => found.length > 0,
  );
}

function token(userId: string, role: "user" | "center_manager" | "super_admin" = "user") {
  return "Bearer " + signUser({ role, name: userId, authVersion: 1 }, { subject: userId, expiresIn: 900 });
}

async function until<T>(probe: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await probe();
    if (done(value)) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out; last value ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function publish(e: DomainEvent | Record<string, unknown>, routingKey = String(e.type)) {
  channel.publish("badminton.events", routingKey, Buffer.from(JSON.stringify(e)), {
    persistent: true,
    contentType: "application/json",
  });
  await channel.waitForConfirms();
}

async function dlqMessages(): Promise<Record<string, unknown>[]> {
  const found: Record<string, unknown>[] = [];
  for (;;) {
    const message = await channel.get("notification.dlq", { noAck: true });
    if (!message) return found;
    found.push(JSON.parse(message.content.toString()));
  }
}

const processed = (eventId: string) => () => inbox.countDocuments({ eventId });

beforeAll(async () => {
  [mongo, rabbit, mailpit] = await Promise.all([
    new MongoDBContainer("mongo:8").start(),
    new RabbitMQContainer("rabbitmq:3-management-alpine").start(),
    new GenericContainer("ghcr.io/axllent/mailpit:v1.33.1")
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp("/livez", 8025))
      .start(),
  ]);
  mailpitApi = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}`;
  const identityUrl = await startIdentity();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("IDENTITY_TEST_JWKS", JSON.stringify(keys.jwks));
  vi.stubEnv("MONGODB_URI", `${mongo.getConnectionString()}/notification_it?directConnection=true`);
  vi.stubEnv("RABBITMQ_URL", rabbit.getAmqpUrl());
  vi.stubEnv("CONSUMER_MAX_ATTEMPTS", "3");
  vi.stubEnv("CONSUMER_RETRY_BASE_MS", "20");
  // Identity is configured, so this static list must be ignored.
  vi.stubEnv("SUPER_ADMIN_USER_IDS", "static-admin");
  vi.stubEnv("IDENTITY_INTERNAL_URL", identityUrl);
  vi.stubEnv("IDENTITY_TOKEN_URL", `${identityUrl}/oauth/token`);
  vi.stubEnv("M2M_CLIENT_ID", "notification-service");
  vi.stubEnv("M2M_CLIENT_SECRET", M2M_SECRET);
  vi.stubEnv("IDENTITY_CACHE_TTL_SECONDS", "60");
  vi.stubEnv("SMTP_HOST", mailpit.getHost());
  vi.stubEnv("SMTP_PORT", String(mailpit.getMappedPort(1025)));
  vi.stubEnv("MAIL_FROM", "Badminton Test <noreply@badminton.test>");
  vi.stubEnv("EMAIL_DISPATCH_INTERVAL_MS", "200");
  vi.stubEnv("METRICS_TOKEN", "metrics-test-token");
  vi.stubEnv("SOCKET_ALLOWED_ORIGINS", `${WEB_ORIGIN},http://localhost:5173`);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CENTER_DIRECTORY)
    .useValue(centers)
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  configureHttp(app);
  await app.init();
  // A real listening port, so socket.io-client can reach /notification-socket.
  await app.listen(0, "127.0.0.1");
  notifications = app.get(getModelToken(NOTIFICATION_MODEL));
  inbox = app.get(getModelToken(INBOX_EVENT_MODEL));
  attempts = app.get(getModelToken(DELIVERY_ATTEMPT_MODEL));
  campaigns = app.get(getModelToken(BROADCAST_CAMPAIGN_MODEL));
  await Promise.all([notifications.init(), inbox.init(), campaigns.init()]);
  const broker = app.get(RabbitMqService);
  await until(async () => broker.connected, Boolean);

  publisher = await amqp.connect(rabbit.getAmqpUrl());
  channel = await publisher.createConfirmChannel();
});

afterAll(async () => {
  await publisher?.close().catch(() => undefined);
  await app?.close();
  vi.unstubAllEnvs();
  await Promise.all([mongo?.stop(), rabbit?.stop(), mailpit?.stop()]);
  await new Promise((resolve) => identityServer?.close(resolve));
});

describe("consumer", () => {
  it("dedupes a redelivered event into one notification per recipient", async () => {
    const transferred = samples["booking.pass-transferred.v1"]();
    await publish(transferred);
    await publish(transferred);
    await until(processed(transferred.id), (n) => n === 1);
    // Give the second copy time to be consumed as a duplicate.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const rows = await notifications.find({ eventId: transferred.id }).lean();
    expect(rows.map((r) => `${r.recipientUserId}/${r.channel}`).sort()).toEqual([
      "user-buyer/IN_APP",
      "user-seller/IN_APP",
    ]);
    expect(await inbox.countDocuments({ eventId: transferred.id })).toBe(1);
  });

  it("sends schema-invalid events straight to notification.dlq", async () => {
    const bad = samples["booking.pass-created.v1"]();
    delete (bad.payload as Record<string, unknown>).sellerUserId;
    await publish(bad);
    const dead = await until(dlqMessages, (m) => m.length > 0);
    expect(dead.map((m) => m.id)).toContain(bad.id);
    expect(await notifications.countDocuments({ eventId: bad.id })).toBe(0);
    const history = await attempts.find({ eventId: bad.id }).lean();
    expect(history.map((h) => h.outcome)).toEqual(["DEAD_LETTERED"]);
  });

  it("retries a failing persist with backoff, then dead-letters it", async () => {
    const repository = app.get(NotificationRepository);
    const spy = vi.spyOn(repository, "insertNew").mockRejectedValue(new Error("simulated write failure"));
    const reminder = samples["booking.reminder.v1"]();
    try {
      await publish(reminder);
      const dead = await until(dlqMessages, (m) => m.length > 0);
      expect(dead.map((m) => m.id)).toContain(reminder.id);
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
    const history = await attempts.find({ eventId: reminder.id }).sort({ attempt: 1 }).lean();
    expect(history.map((h) => [h.attempt, h.outcome])).toEqual([
      [1, "RETRY"],
      [2, "RETRY"],
      [3, "DEAD_LETTERED"],
    ]);
    expect(await inbox.countDocuments({ eventId: reminder.id })).toBe(0);
  });

  it("delivers the priority events to the expected recipients", async () => {
    const expectations: Array<[DomainEvent, string[]]> = [
      [samples["booking.pass-created.v1"](), ["user-seller"]],
      [samples["booking.pass-interest-added.v1"](), ["user-seller"]],
      [samples["social.message-created.v1"](), ["user-b"]],
      [samples["social.friendship-requested.v1"](), ["user-b"]],
      [samples["social.friendship-accepted.v1"](), ["user-a"]],
      [samples["booking.reminder.v1"](), ["user-1"]],
      [samples["booking.series-confirmed.v1"](), ["user-1"]],
      [samples["booking.payment-reconciliation.v1"](), ["admin-1", "user-1"]],
      [samples["booking.payment-succeeded.v1"](), ["user-payer"]],
    ];
    for (const [e] of expectations) await publish(e);
    for (const [e, who] of expectations) {
      await until(processed(e.id), (n) => n === 1);
      const rows = await notifications.find({ eventId: e.id, channel: "IN_APP" }).lean();
      expect(rows.map((r) => r.recipientUserId).sort(), e.type).toEqual(who);
    }
  });

  it("re-inserting the same (eventId, recipient, channel) is a no-op even without the inbox check", async () => {
    const repository = app.get(NotificationRepository);
    const e = samples["booking.payment-reconciliation.v1"]();
    const docs = repository.buildDocuments(e, [
      { recipientUserId: "dup-user", title: "A", message: "B", priority: "URGENT" },
    ], new Date());
    await expect(repository.insertNotifications(docs)).resolves.toBe(2);
    await expect(repository.insertNotifications(docs)).resolves.toBe(0);
    expect(await notifications.countDocuments({ eventId: e.id })).toBe(2);
  });

  it("consumes every one of the 24 routing keys", async () => {
    const created = samples["booking.pass-created.v1"]();
    await publish(created);
    await until(processed(created.id), (n) => n === 1);
    const all = Object.values(samples).map((make) => make());
    for (const e of all) await publish(e);
    for (const e of all) await until(processed(e.id), (n) => n === 1);
    expect(await dlqMessages()).toEqual([]);
  });

  it("resolves the seller of a closed pass from the earlier pass-created event", async () => {
    const postId = randomUUID();
    const created = event("booking.pass-created.v1", {
      postId,
      bookingId: ids.booking,
      sellerUserId: "closing-seller",
      expiresAt: "2026-12-20T10:00:00.000Z",
    });
    const closed = event("booking.pass-closed.v1", { postId, status: "CANCELLED" });
    await publish(created);
    await until(processed(created.id), (n) => n === 1);
    await publish(closed);
    await until(processed(closed.id), (n) => n === 1);
    const [row] = await notifications.find({ eventId: closed.id }).lean();
    expect(row).toMatchObject({ recipientUserId: "closing-seller", title: "Tin pass đã được gỡ" });
  });

  it("emails URGENT notifications through SMTP and records the EMAIL channel separately", async () => {
    const reconciliation = samples["booking.payment-reconciliation.v1"]();
    await publish(reconciliation);
    await until(processed(reconciliation.id), (n) => n === 1);
    const sent = await until(
      () => notifications.find({ eventId: reconciliation.id, channel: "EMAIL" }).lean(),
      (rows) => rows.length === 2 && rows.every((r) => r.deliveryStatus === "SENT"),
    );
    expect(sent.map((r) => r.recipientUserId).sort()).toEqual(["admin-1", "user-1"]);
    // Addresses come from Identity's /contact endpoint.
    await mailTo(contactEmail("user-1"), "[Khẩn] Thanh toán cần đối soát");
    await mailTo(contactEmail("admin-1"), "[Khẩn] Giao dịch PayOS cần đối soát");
    expect(identityLog).toContain("/internal/identity/users/user-1/contact");
    const history = await attempts.find({ eventId: reconciliation.id, channel: "EMAIL" }).lean();
    expect(history.every((h) => h.outcome === "SENT")).toBe(true);
  });
});

describe("Identity-backed recipients", () => {
  it("takes payment-reconciliation super admins from Identity, not SUPER_ADMIN_USER_IDS", async () => {
    const e = samples["booking.payment-reconciliation.v1"]();
    await publish(e);
    await until(processed(e.id), (n) => n === 1);
    const rows = await notifications.find({ eventId: e.id, channel: "IN_APP" }).lean();
    expect(rows.map((r) => r.recipientUserId).sort()).toEqual(["admin-1", "user-1"]);
    expect(identityLog).toContain("/internal/identity/users?limit=500&role=super_admin&isActive=true");
  });

  it("notifies only the payer once when a payment succeeds, without an email copy", async () => {
    const e = samples["booking.payment-succeeded.v1"]();
    await publish(e);
    await publish(e);
    await until(processed(e.id), (n) => n === 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const rows = await notifications.find({ eventId: e.id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recipientUserId: "user-payer",
      channel: "IN_APP",
      priority: "NORMAL",
      title: "Thanh toán thành công",
      message: "Bạn đã thanh toán 180.000 đ cho lịch đặt sân #000002. Hẹn gặp bạn ở sân!",
      deepLink: { type: "BOOKING", targetId: ids.booking, urlPath: "/my-bookings" },
    });
  });

  it("skips URGENT email for unverified or unknown accounts with a clear reason", async () => {
    const unverified = event("identity.user-updated.v1", {
      userId: "unverified-user",
      isActive: false,
      role: "user",
      version: 3,
    });
    const ghost = event("identity.user-updated.v1", { userId: "ghost-user", isActive: false, role: "user", version: 3 });
    await publish(unverified);
    await publish(ghost);
    const rows = await until(
      () => notifications.find({ eventId: { $in: [unverified.id, ghost.id] }, channel: "EMAIL" }).lean(),
      (found) => found.length === 2 && found.every((r) => r.deliveryStatus === "SKIPPED"),
    );
    expect(Object.fromEntries(rows.map((r) => [r.recipientUserId, r.lastError]))).toEqual({
      "unverified-user": "EMAIL_NOT_VERIFIED",
      "ghost-user": "USER_NOT_FOUND",
    });
    const history = await attempts.find({ eventId: { $in: [unverified.id, ghost.id] }, channel: "EMAIL" }).lean();
    expect(history.map((h) => h.outcome)).toEqual(["SKIPPED", "SKIPPED"]);
  });

  it("broadcasts to ALL active users across Identity pages, once each, even when replayed", async () => {
    const server = app.getHttpServer();
    const body = { title: "Thông báo chung", message: "Lịch nghỉ Tết", targetAudience: "ALL" };
    const before = identityLog.length;
    const accepted = await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-all-01")
      .send(body)
      .expect(202);
    const campaign = await until(
      () => campaigns.findById(accepted.body.broadcastId).lean(),
      (c) => c?.status === "SENT",
    );
    const expected = ["admin-1", "bc-user-1", "bc-user-2", "manager-1"];
    expect(campaign?.recipientCount).toBe(4);
    const recipientsOf = async () =>
      (await notifications.find({ eventId: campaign!.eventId }).lean()).map((n) => `${n.recipientUserId}/${n.channel}`).sort();
    expect(await recipientsOf()).toEqual(expected.map((id) => `${id}/IN_APP`));
    const listings = identityLog.slice(before).filter((line) => line.startsWith("/internal/identity/users?"));
    expect(listings).toHaveLength(2);
    expect(listings[0]).toBe("/internal/identity/users?limit=500&isActive=true");
    expect(listings[1]).toMatch(/&cursor=/);

    // Replay the broadcast event: once with the inbox row, once without it.
    const replay: DomainEvent = {
      id: campaign!.eventId,
      type: "notification.broadcast.v1",
      aggregateId: campaign!._id,
      createdAt: new Date(campaign!.createdAt).toISOString(),
      schemaVersion: 1,
      producer: "notification-service",
      correlationId: "req-replay",
      payload: { broadcastId: campaign!._id, ...body, priority: "NORMAL" },
    };
    await publish(replay);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await inbox.deleteMany({ eventId: campaign!.eventId });
    await publish(replay);
    await until(processed(campaign!.eventId), (n) => n === 1);
    expect(await recipientsOf()).toEqual(expected.map((id) => `${id}/IN_APP`));
    await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-all-01")
      .send(body)
      .expect(202);
    expect(await recipientsOf()).toHaveLength(4);
  });
});

describe("REST", () => {
  const owner = "rest-user";
  let clock = Date.now();
  const seed = async (count: number, priority: "NORMAL" | "URGENT" = "NORMAL") => {
    const repository = app.get(NotificationRepository);
    for (let i = 0; i < count; i++) {
      const e = { id: randomUUID(), type: "booking.reminder.v1" };
      const docs = repository.buildDocuments(
        e,
        [{ recipientUserId: owner, title: `Tiêu đề ${i}`, message: `Nội dung ${i}`, priority }],
        new Date((clock += 1000)),
      );
      await repository.insertNotifications(docs);
    }
  };

  it("requires a valid user JWT", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/notifications").expect(401);
    expectSchema("Error", res.body);
    expect(res.headers["x-request-id"]).toBeTruthy();
  });

  it("lists only the actor's notifications with cursor pagination and unread filter", async () => {
    await seed(3);
    await seed(1, "URGENT");
    const server = app.getHttpServer();
    const first = await request(server)
      .get("/api/v1/notifications?limit=3")
      .set("Authorization", token(owner))
      .expect(200);
    expectSchema("NotificationPage", first.body);
    expect(first.body.items).toHaveLength(3);
    expect(first.body.items.every((n: { recipientUserId: string }) => n.recipientUserId === owner)).toBe(true);
    expect(first.body.items[0].priority).toBe("URGENT");
    const second = await request(server)
      .get(`/api/v1/notifications?limit=3&cursor=${first.body.nextCursor}`)
      .set("Authorization", token(owner))
      .expect(200);
    expectSchema("NotificationPage", second.body);
    expect(second.body.items).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();

    const other = await request(server).get("/api/v1/notifications").set("Authorization", token("someone-else")).expect(200);
    expect(other.body.items).toEqual([]);

    const bad = await request(server).get("/api/v1/notifications?limit=500").set("Authorization", token(owner)).expect(400);
    expectSchema("Error", bad.body);
    await request(server).get("/api/v1/notifications?cursor=nope").set("Authorization", token(owner)).expect(400);
  });

  it("counts unread, marks one read (owner only) and marks all read idempotently", async () => {
    const server = app.getHttpServer();
    const count = await request(server).get("/api/v1/notifications/unread-count").set("Authorization", token(owner)).expect(200);
    expectSchema("UnreadCountResponse", count.body);
    expect(count.body).toEqual({ unreadCount: 4, urgentUnreadCount: 1 });

    const list = await request(server).get("/api/v1/notifications?unread=true").set("Authorization", token(owner)).expect(200);
    const target = list.body.items[0].id as string;
    await request(server).put(`/api/v1/notifications/${target}/read`).set("Authorization", token("intruder")).expect(404);
    await request(server).put(`/api/v1/notifications/${target}/read`).set("Authorization", token(owner)).expect(204);
    await request(server).put(`/api/v1/notifications/${target}/read`).set("Authorization", token(owner)).expect(204);
    await request(server).put(`/api/v1/notifications/not-a-uuid/read`).set("Authorization", token(owner)).expect(400);
    const afterOne = await request(server).get("/api/v1/notifications/unread-count").set("Authorization", token(owner));
    expect(afterOne.body).toEqual({ unreadCount: 3, urgentUnreadCount: 0 });

    const read = await request(server).get("/api/v1/notifications?unread=false").set("Authorization", token(owner));
    expect(read.body.items).toHaveLength(1);
    expect(read.body.items[0].readAt).toEqual(expect.any(String));

    await request(server).put("/api/v1/notifications/read-all").set("Authorization", token(owner)).expect(204);
    await request(server).put("/api/v1/notifications/read-all").set("Authorization", token(owner)).expect(204);
    const after = await request(server).get("/api/v1/notifications/unread-count").set("Authorization", token(owner));
    expect(after.body).toEqual({ unreadCount: 0, urgentUnreadCount: 0 });
  });

  it("broadcast: super_admin only, idempotent, fanned out by the consumer", async () => {
    const server = app.getHttpServer();
    const body = { title: "Bảo trì", message: "Hệ thống bảo trì 0h-2h", targetAudience: "PLAYERS" };
    await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("u", "user"))
      .set("Idempotency-Key", "broadcast-key-1")
      .send(body)
      .expect(403);
    await request(server).post("/api/v1/notifications/broadcast").set("Authorization", token("admin-1", "super_admin")).send(body).expect(400);
    const accepted = await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-key-1")
      .send(body)
      .expect(202);
    expectSchema("BroadcastNotificationResponse", accepted.body);
    expect(accepted.body.status).toBe("QUEUED");
    const { broadcastId } = accepted.body;
    const campaign = await until(
      () => campaigns.findById(broadcastId).lean(),
      (c) => c?.status === "SENT",
    );
    expect(campaign?.recipientCount).toBe(2);
    expect(
      (await notifications.find({ eventId: campaign!.eventId, channel: "IN_APP" }).lean()).map((n) => n.recipientUserId).sort(),
    ).toEqual(["bc-user-1", "bc-user-2"]);

    const replay = await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-key-1")
      .send(body)
      .expect(202);
    expect(replay.body).toMatchObject({ broadcastId, status: "SENT", recipientCount: 2 });
    const conflict = await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-key-1")
      .send({ ...body, title: "Khác" })
      .expect(409);
    expectSchema("Error", conflict.body);
  });

  it("urgent: checks center ownership, delivers URGENT in-app + email, replays idempotently", async () => {
    const server = app.getHttpServer();
    const body = { centerId: CENTER, date: "2026-12-07", title: "Mất điện", message: "Sân tạm dừng 1 giờ" };
    await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("user-x", "user"))
      .set("Idempotency-Key", "urgent-key-01")
      .send(body)
      .expect(403);
    await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-2", "center_manager"))
      .set("Idempotency-Key", "urgent-key-01")
      .send(body)
      .expect(403);
    await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-1", "center_manager"))
      .set("Idempotency-Key", "urgent-key-02")
      .send({ ...body, centerId: OTHER_CENTER })
      .expect(404);
    const ok = await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-1", "center_manager"))
      .set("Idempotency-Key", "urgent-key-01")
      .send(body)
      .expect(200);
    expectSchema("UrgentNotificationResponse", ok.body);
    expect(ok.body).toMatchObject({ centerId: CENTER, impactedBookingsCount: 2, status: "DELIVERED" });
    const campaign = await campaigns.findById(ok.body.urgentId).lean();
    const rows = await notifications.find({ eventId: campaign!.eventId }).lean();
    expect(rows.map((r) => `${r.recipientUserId}/${r.channel}/${r.priority}`).sort()).toEqual([
      "urgent-user-1/EMAIL/URGENT",
      "urgent-user-1/IN_APP/URGENT",
      "urgent-user-2/EMAIL/URGENT",
      "urgent-user-2/IN_APP/URGENT",
    ]);
    const replay = await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-1", "center_manager"))
      .set("Idempotency-Key", "urgent-key-01")
      .send(body)
      .expect(200);
    expect(replay.body).toEqual(ok.body);
    // The published notification.urgent.v1 reaches our own consumer as a duplicate.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await notifications.countDocuments({ eventId: campaign!.eventId })).toBe(4);
  });

  it("rejects whitespace-only campaign text with 400 and trims what it stores", async () => {
    const server = app.getHttpServer();
    const blank = await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-1", "center_manager"))
      .set("Idempotency-Key", "urgent-blank-01")
      .send({ centerId: CENTER, date: "2026-12-07", title: "   ", message: "Sân tạm dừng" })
      .expect(400);
    expectSchema("Error", blank.body);
    expect(blank.body.code).toBe("VALIDATION_ERROR");
    await request(server)
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-blank-01")
      .send({ title: "Bảo trì", message: " \n\t " })
      .expect(400);
    // Upper-case center id and padded text: same center, trimmed copy.
    const ok = await request(server)
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-1", "center_manager"))
      .set("Idempotency-Key", "urgent-trim-01")
      .send({ centerId: CENTER.toUpperCase(), date: "2026-12-07", title: "  Mất nước  ", message: " Tạm dừng " })
      .expect(200);
    const campaign = await campaigns.findById(ok.body.urgentId).lean();
    const row = await notifications.findOne({ eventId: campaign!.eventId, channel: "IN_APP" }).lean();
    expect(row).toMatchObject({ title: "Mất nước", message: "Tạm dừng" });
  });

  it("answers 413 PAYLOAD_TOO_LARGE, not 500, for an oversized body", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-huge-01")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ title: "x", message: "y".repeat(200_000) }))
      .expect(413);
    expectSchema("Error", res.body);
    expect(res.body.code).toBe("PAYLOAD_TOO_LARGE");
    const malformed = await request(app.getHttpServer())
      .post("/api/v1/notifications/broadcast")
      .set("Authorization", token("admin-1", "super_admin"))
      .set("Idempotency-Key", "broadcast-bad-json")
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
    expect(malformed.body.code).toBe("VALIDATION_ERROR");
  });

  it("reads and deletes a notification addressed by an upper-case id", async () => {
    await seed(1);
    const server = app.getHttpServer();
    const list = await request(server).get("/api/v1/notifications?unread=true").set("Authorization", token(owner)).expect(200);
    const id = (list.body.items[0].id as string).toUpperCase();
    await request(server).put(`/api/v1/notifications/${id}/read`).set("Authorization", token(owner)).expect(204);
    await request(server).delete(`/api/v1/notifications/${id}`).set("Authorization", token(owner)).expect(204);
    await request(server).delete(`/api/v1/notifications/${id}`).set("Authorization", token(owner)).expect(404);
  });
});

describe("realtime push (/notifications on /notification-socket)", () => {
  const open: Socket[] = [];
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
  });

  type Received = { event: string; payload: any };
  async function connectAs(userId: string) {
    const address = app.getHttpServer().address() as AddressInfo;
    const socket = ioClient(`http://127.0.0.1:${address.port}/notifications`, {
      path: "/notification-socket",
      transports: ["websocket"],
      auth: { accessToken: token(userId).slice(7) },
      extraHeaders: { origin: WEB_ORIGIN },
      reconnection: false,
      forceNew: true,
    });
    open.push(socket);
    const received: Received[] = [];
    socket.onAny((event, payload) => received.push({ event, payload }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("connect_error", reject);
    });
    // The initial read-state proves the socket has joined its room.
    await until(async () => received.length, (n) => n > 0);
    return { socket, received };
  }
  const created = (received: Received[]) => received.filter((r) => r.event === "notification.created");
  const unread = (userId: string, priority?: NotificationDoc["priority"]) =>
    notifications.countDocuments({
      recipientUserId: userId,
      channel: "IN_APP" as const,
      isRead: false,
      ...(priority ? { priority } : {}),
    });

  it("pushes notification.created with fresh totals to the recipient only, once per stored row", async () => {
    const buyer = await connectAs("rt-buyer");
    const seller = await connectAs("rt-seller");
    const other = await connectAs("rt-other");
    expect(buyer.received[0]).toEqual({
      event: "notification.read-state",
      payload: { unreadCount: 0, urgentUnreadCount: 0 },
    });
    const transferred = samples["booking.pass-transferred.v1"]();
    Object.assign(transferred.payload as object, { fromUserId: "rt-seller", toUserId: "rt-buyer" });
    await publish(transferred);
    await publish(transferred);
    await until(async () => created(buyer.received).length + created(seller.received).length, (n) => n === 2);
    await until(processed(transferred.id), (n) => n === 1);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const [push] = created(buyer.received);
    const row = await notifications.findOne({ eventId: transferred.id, recipientUserId: "rt-buyer" }).lean();
    expect(push.payload).toEqual({ notification: toView(row!), unreadCount: 1, urgentUnreadCount: 0 });
    expect(created(buyer.received)).toHaveLength(1);
    expect(created(seller.received)).toHaveLength(1);
    expect(created(seller.received)[0].payload.notification.recipientUserId).toBe("rt-seller");
    expect(created(other.received)).toHaveLength(0);
  });

  it("pushes URGENT notifications from POST /urgent with the urgent total", async () => {
    const recipient = await connectAs("urgent-user-1");
    const res = await request(app.getHttpServer())
      .post("/api/v1/notifications/urgent")
      .set("Authorization", token("manager-1", "center_manager"))
      .set("Idempotency-Key", "urgent-realtime-01")
      .send({ centerId: CENTER, date: "2026-12-09", title: "Sân ngập", message: "Sân 2 tạm dừng" })
      .expect(200);
    const [push] = await until(async () => created(recipient.received), (found) => found.length === 1);
    expect(push.payload.notification).toMatchObject({ priority: "URGENT", title: "Sân ngập" });
    expect(push.payload.unreadCount).toBe(await unread("urgent-user-1"));
    expect(push.payload.urgentUnreadCount).toBe(await unread("urgent-user-1", "URGENT"));
    expect(push.payload.urgentUnreadCount).toBeGreaterThan(0);
    expect(res.body.status).toBe("DELIVERED");
  });

  it("read and read-all push notification.read-state to every tab of the user", async () => {
    const tabA = await connectAs("rt-reader");
    const tabB = await connectAs("rt-reader");
    const outsider = await connectAs("rt-other");
    const first = samples["booking.reminder.v1"]();
    const second = samples["booking.reminder.v1"]();
    for (const e of [first, second]) {
      Object.assign(e.payload as object, { userId: "rt-reader" });
      await publish(e);
    }
    await until(async () => created(tabB.received).length, (n) => n === 2);
    const states = (received: Received[]) => received.filter((r) => r.event === "notification.read-state");

    const one = await notifications.findOne({ eventId: first.id, channel: "IN_APP" }).lean();
    await request(app.getHttpServer())
      .put(`/api/v1/notifications/${one!._id}/read`)
      .set("Authorization", token("rt-reader"))
      .expect(204);
    await until(async () => states(tabB.received).length, (n) => n === 2);
    expect(states(tabB.received)[1].payload).toEqual({ unreadCount: 1, urgentUnreadCount: 0, notificationIds: [one!._id] });

    await request(app.getHttpServer())
      .put("/api/v1/notifications/read-all")
      .set("Authorization", token("rt-reader"))
      .expect(204);
    for (const tab of [tabA, tabB]) {
      await until(async () => states(tab.received).length, (n) => n === 3);
      expect(states(tab.received)[2].payload).toEqual({ unreadCount: 0, urgentUnreadCount: 0, all: true });
    }
    expect(states(outsider.received)).toHaveLength(1);
  });

  it("a socket that drops mid-flight loses no stored notification", async () => {
    const leaving = await connectAs("rt-leaver");
    const reminder = samples["booking.reminder.v1"]();
    Object.assign(reminder.payload as object, { userId: "rt-leaver" });
    await publish(reminder);
    leaving.socket.close();
    await until(processed(reminder.id), (n) => n === 1);
    expect(await notifications.countDocuments({ eventId: reminder.id, recipientUserId: "rt-leaver" })).toBe(1);

    // Offline the whole time: stored, ACKed, nothing dead-lettered; the next connect reports it.
    const later = samples["booking.reminder.v1"]();
    Object.assign(later.payload as object, { userId: "rt-leaver" });
    await publish(later);
    await until(processed(later.id), (n) => n === 1);
    expect((await dlqMessages()).map((m) => m.id)).not.toContain(later.id);
    const back = await connectAs("rt-leaver");
    expect(back.received[0].payload).toEqual({ unreadCount: 2, urgentUnreadCount: 0 });
  });

  describe("delete", () => {
    const server = () => app.getHttpServer();
    const del = (path: string, userId: string) =>
      request(server()).delete(`/api/v1/notifications${path}`).set("Authorization", token(userId));
    const listIds = async (userId: string) =>
      (await request(server()).get("/api/v1/notifications?limit=100").set("Authorization", token(userId)).expect(200))
        .body.items.map((n: { id: string }) => n.id) as string[];
    const countsOf = async (userId: string) =>
      (await request(server()).get("/api/v1/notifications/unread-count").set("Authorization", token(userId)).expect(200))
        .body;
    const of = (received: Received[], event: string) => received.filter((r) => r.event === event);
    async function remind(userId: string) {
      const e = samples["booking.reminder.v1"]();
      Object.assign(e.payload as object, { userId });
      await publish(e);
      await until(processed(e.id), (n) => n === 1);
      const row = await notifications.findOne({ eventId: e.id, channel: "IN_APP" }).lean();
      return { event: e, id: row!._id };
    }
    async function urgentFor(userId: string) {
      const repository = app.get(NotificationRepository);
      const docs = repository.buildDocuments(
        { id: randomUUID(), type: "notification.urgent.v1" },
        [{ recipientUserId: userId, title: "Sân ngập", message: "Sân 2 tạm dừng", priority: "URGENT" }],
        new Date(),
      );
      await repository.insertNotifications(docs);
      return docs[0]._id;
    }

    it("deletes only the recipient's own notification; others, unknown and repeat deletes are 404", async () => {
      const { id } = await remind("del-owner");
      const intruder = await del(`/${id}`, "del-intruder").expect(404);
      expectSchema("Error", intruder.body);
      await del(`/${randomUUID()}`, "del-owner").expect(404);
      await del("/not-a-uuid", "del-owner").expect(400);
      expect(await countsOf("del-owner")).toEqual({ unreadCount: 1, urgentUnreadCount: 0 });

      await del(`/${id}`, "del-owner").expect(204);
      await del(`/${id}`, "del-owner").expect(404);
      expect(await listIds("del-owner")).not.toContain(id);
      // Deleted unread rows leave the totals, and read/read-all cannot touch them any more.
      expect(await countsOf("del-owner")).toEqual({ unreadCount: 0, urgentUnreadCount: 0 });
      await request(server()).put(`/api/v1/notifications/${id}/read`).set("Authorization", token("del-owner")).expect(404);
      const row = await notifications.findById(id).lean();
      expect(row).toMatchObject({ isRead: false, deletedAt: expect.any(Date) });
    });

    it("a deleted notification stays deleted when its event is redelivered, inbox kept or lost", async () => {
      const tab = await connectAs("del-redeliver");
      const { event: e, id } = await remind("del-redeliver");
      await until(async () => created(tab.received).length, (n) => n === 1);
      await del(`/${id}`, "del-redeliver").expect(204);

      // Inbox kept: the consumer skips the copy as a duplicate.
      await publish(e);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(await notifications.findById(id).lean()).toMatchObject({ deletedAt: expect.any(Date) });
      // Inbox lost (crash between insert and the inbox write): only the unique key stands in the way.
      await inbox.deleteOne({ eventId: e.id });
      await publish(e);
      await until(processed(e.id), (n) => n === 1);
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect(await notifications.countDocuments({ eventId: e.id, channel: "IN_APP" })).toBe(1);
      expect(await notifications.findById(id).lean()).toMatchObject({ deletedAt: expect.any(Date) });
      expect(await listIds("del-redeliver")).not.toContain(id);
      expect(created(tab.received)).toHaveLength(1);
      expect(await countsOf("del-redeliver")).toEqual({ unreadCount: 0, urgentUnreadCount: 0 });
    });

    it("an unread URGENT notification must be read before it can be deleted", async () => {
      const id = await urgentFor("del-urgent");
      const refused = await del(`/${id}`, "del-urgent").expect(409);
      expectSchema("Error", refused.body);
      expect(refused.body.code).toBe("URGENT_UNREAD");
      expect(await listIds("del-urgent")).toContain(id);
      expect(await del("?read=true", "del-urgent").expect(200)).toHaveProperty("body", { deletedCount: 0 });
      expect(await listIds("del-urgent")).toContain(id);

      await request(server()).put(`/api/v1/notifications/${id}/read`).set("Authorization", token("del-urgent")).expect(204);
      await del(`/${id}`, "del-urgent").expect(204);
      expect(await listIds("del-urgent")).toEqual([]);
      // The EMAIL copy of the URGENT alert is a separate row and is not affected.
      expect(await notifications.countDocuments({ recipientUserId: "del-urgent", channel: "EMAIL", deletedAt: null })).toBe(1);
    });

    it("bulk deletes only the actor's read notifications and requires read=true", async () => {
      const a = await remind("del-bulk");
      const b = await remind("del-bulk");
      const keep = await remind("del-bulk");
      const other = await remind("del-bulk-other");
      for (const { id } of [a, b])
        await request(server()).put(`/api/v1/notifications/${id}/read`).set("Authorization", token("del-bulk")).expect(204);
      await request(server()).put("/api/v1/notifications/read-all").set("Authorization", token("del-bulk-other")).expect(204);

      expectSchema("Error", (await del("", "del-bulk").expect(400)).body);
      await del("?read=false", "del-bulk").expect(400);
      const res = await del("?read=true", "del-bulk").expect(200);
      expectSchema("DeleteNotificationsResponse", res.body);
      expect(res.body).toEqual({ deletedCount: 2 });
      expect(await listIds("del-bulk")).toEqual([keep.id]);
      expect(await listIds("del-bulk-other")).toEqual([other.id]);
      expect(await del("?read=true", "del-bulk").expect(200)).toHaveProperty("body", { deletedCount: 0 });
    });

    it("pushes notification.deleted and the new totals to every tab of the user only", async () => {
      const tabA = await connectAs("del-rt");
      const tabB = await connectAs("del-rt");
      const outsider = await connectAs("del-rt-other");
      const first = await remind("del-rt");
      const second = await remind("del-rt");
      await until(async () => created(tabB.received).length, (n) => n === 2);

      await del(`/${first.id}`, "del-rt").expect(204);
      for (const tab of [tabA, tabB]) {
        await until(async () => of(tab.received, "notification.deleted").length, (n) => n === 1);
        expect(of(tab.received, "notification.deleted")[0].payload).toEqual({ ids: [first.id] });
        await until(async () => of(tab.received, "notification.read-state").length, (n) => n === 2);
        expect(of(tab.received, "notification.read-state")[1].payload).toEqual({ unreadCount: 1, urgentUnreadCount: 0 });
        // deleted comes before the read-state that follows it.
        const order = tab.received.map((r) => r.event).filter((e) => e !== "notification.created");
        expect(order.slice(-2)).toEqual(["notification.deleted", "notification.read-state"]);
      }

      await request(server()).put(`/api/v1/notifications/${second.id}/read`).set("Authorization", token("del-rt")).expect(204);
      await del("?read=true", "del-rt").expect(200, { deletedCount: 1 });
      await until(async () => of(tabA.received, "notification.deleted").length, (n) => n === 2);
      expect(of(tabA.received, "notification.deleted")[1].payload).toEqual({ ids: [second.id] });
      expect(of(outsider.received, "notification.deleted")).toHaveLength(0);
    });
  });
});

describe("operations", () => {
  it("reports live, ready and protected metrics", async () => {
    const server = app.getHttpServer();
    await request(server).get("/health/live").expect(200, { status: "live" });
    await request(server).get("/health/ready").expect(200, { status: "ready" });
    await request(server).get("/metrics").expect(401);
    const metrics = await request(server).get("/metrics").set("Authorization", "Bearer metrics-test-token").expect(200);
    expect(metrics.text).toContain("notification_dead_lettered_total");
    expect(metrics.text).toMatch(/^notification_broker_up\{[^}]*\} 1$/m);
  });
});
