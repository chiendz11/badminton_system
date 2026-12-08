import type { INestApplication } from "@nestjs/common";
import { getConnectionToken } from "@nestjs/mongoose";
import { Test } from "@nestjs/testing";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import type { Connection } from "mongoose";
import { randomUUID } from "node:crypto";
import { io as ioClient, type Socket } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module";
import { configureHttp } from "../../src/bootstrap/http";
import { EVENT_PUBLISHER, EVENT_SUBSCRIBER } from "../../src/events/event-bus";
import { OutboxService } from "../../src/events/outbox.service";
import { DisabledUserDirectory, USER_DIRECTORY } from "../../src/directory/user-directory";
import {
  expectValid,
  serverEvent,
  socialValidator,
  validateDomainEvent,
  validateError,
  validateSocketEvent,
} from "../support/contracts";
import { FakeBus } from "../support/fake-bus";
import { startFakeCore } from "../support/fake-core";
import { installTestIdentity, userToken } from "../support/identity";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

let mongo: StartedMongoDBContainer;
let app: INestApplication;
let base: string;
let core: Awaited<ReturnType<typeof startFakeCore>>;
let db: Connection;
const bus = new FakeBus();
const sockets: Socket[] = [];

const ids = new Map<string, string>();
/** Identity user ids are UUIDs: each readable test name stands for one random UUID. */
const U = (name: string) => {
  let id = ids.get(name);
  if (!id) ids.set(name, (id = randomUUID()));
  return id;
};
const sorted = (...names: string[]) => names.map(U).sort();
/** Directory stand-in: every user is active except the ones listed here. */
const unknownUsers = new Set<string>();
class TestDirectory extends DisabledUserDirectory {
  override async isActiveUser(userId: string) {
    return !unknownUsers.has(userId);
  }
}

const auth = (name: string) => ({ Authorization: "Bearer " + userToken(U(name)) });
const key = () => "key-" + randomUUID();
const http = () => request(base);

function connect(token: string | undefined, options: { origin?: string | null; query?: Record<string, string> } = {}) {
  const socket = ioClient(base + "/social", {
    path: "/socket.io",
    transports: ["websocket"],
    auth: token ? { accessToken: token } : {},
    extraHeaders: options.origin === null ? {} : { origin: options.origin ?? ORIGIN },
    query: options.query,
    reconnection: false,
    forceNew: true,
  });
  sockets.push(socket);
  return socket;
}

function connected(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", (error) => reject(error));
  });
}

async function openSocket(name: string) {
  const socket = connect(userToken(U(name)));
  await connected(socket);
  return socket;
}

function nextEvent<T = Record<string, unknown>>(socket: Socket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      expectValid(validateSocketEvent, serverEvent(event, payload));
      resolve(payload);
    });
  });
}

function collect(socket: Socket, event: string) {
  const seen: unknown[] = [];
  socket.on(event, (payload: unknown) => seen.push(payload));
  return seen;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function befriend(a: string, b: string) {
  const requested = await http().post(`${API}/friendships`).set(auth(a)).set("Idempotency-Key", key()).send({ targetUserId: U(b) });
  expect(requested.status).toBe(201);
  const accepted = await http().put(`${API}/friendships/${requested.body.id}/accept`).set(auth(b));
  expect(accepted.status).toBe(200);
  return requested.body.id as string;
}

async function openPrivate(a: string, b: string) {
  const res = await http()
    .post(`${API}/conversations`)
    .set(auth(a))
    .set("Idempotency-Key", key())
    .send({ type: "PRIVATE", peerUserId: U(b) });
  expect(res.status).toBe(201);
  return res.body as { id: string; memberUserIds: string[]; writeAllowed: boolean };
}

function passEvent(type: "booking.pass-transferred.v1" | "booking.pass-closed.v1", postId: string, id = randomUUID()) {
  return {
    id,
    type,
    aggregateId: randomUUID(),
    createdAt: new Date().toISOString(),
    schemaVersion: 1,
    producer: "booking-core",
    correlationId: "it-" + id,
    payload:
      type === "booking.pass-transferred.v1"
        ? { transferId: randomUUID(), postId, bookingId: randomUUID(), fromUserId: "seller", toUserId: "buyer" }
        : { postId, status: "CANCELLED" },
  };
}

beforeAll(async () => {
  installTestIdentity();
  mongo = await new MongoDBContainer("mongo:8").start();
  core = await startFakeCore();
  process.env.MONGODB_URI = `${mongo.getConnectionString()}/social_it?directConnection=true`;
  process.env.SOCKET_ALLOWED_ORIGINS = ORIGIN;
  process.env.BOOKING_CORE_INTERNAL_URL = core.url;
  process.env.IDENTITY_TOKEN_URL = core.url + "/oauth/token";
  process.env.M2M_CLIENT_ID = "social-service";
  process.env.M2M_CLIENT_SECRET = "integration-secret-".padEnd(40, "x");
  process.env.PASS_STATUS_TTL_MS = "0";
  delete process.env.RABBITMQ_URL;
  delete process.env.METRICS_TOKEN;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EVENT_PUBLISHER)
    .useValue(bus)
    .overrideProvider(EVENT_SUBSCRIBER)
    .useValue(bus)
    .overrideProvider(USER_DIRECTORY)
    .useValue(new TestDirectory())
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  configureHttp(app);
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  db = app.get(getConnectionToken());
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await app?.close();
  await core?.close();
  await mongo?.stop();
});

describe("health and HTTP hardening", () => {
  it("serves live/ready under /api/v1 and metrics at /metrics", async () => {
    const live = await http().get(`${API}/health/live`);
    expect(live.status).toBe(200);
    expectValid(socialValidator("Health"), live.body);
    expect(live.headers["x-content-type-options"]).toBe("nosniff");
    const ready = await http().get(`${API}/health/ready`);
    expect(ready.body).toEqual({ status: "ready" });
    const metrics = await http().get("/metrics");
    expect(metrics.status).toBe(200);
    expect(metrics.text).toMatch(/social_database_up\{[^}]*\} 1/);
  });

  it("rejects missing or invalid tokens with the error envelope", async () => {
    for (const headers of [{}, { Authorization: "Bearer nope" }]) {
      const res = await http().get(`${API}/conversations`).set(headers);
      expect(res.status).toBe(401);
      expectValid(validateError, res.body);
      expect(res.headers["x-request-id"]).toBe(res.body.requestId);
    }
  });

  it("rejects unknown body fields and missing Idempotency-Key", async () => {
    const extra = await http()
      .post(`${API}/friendships`)
      .set(auth("alice"))
      .set("Idempotency-Key", key())
      .send({ targetUserId: U("bob"), requesterUserId: "forged" });
    expect(extra.status).toBe(400);
    expect(extra.body.code).toBe("VALIDATION_FAILED");
    const noKey = await http().post(`${API}/friendships`).set(auth("alice")).send({ targetUserId: U("bob") });
    expect(noKey.status).toBe(400);
    expect(noKey.body.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
  });
});

describe("friendships", () => {
  it("request is idempotent per key, only the target accepts, events go to the outbox", async () => {
    const idem = key();
    const first = await http().post(`${API}/friendships`).set(auth("fa")).set("Idempotency-Key", idem).send({ targetUserId: U("fb") });
    expect(first.status).toBe(201);
    expectValid(socialValidator("Friendship"), first.body);
    expect(first.body).toMatchObject({ requesterUserId: U("fa"), targetUserId: U("fb"), status: "PENDING" });
    const replay = await http().post(`${API}/friendships`).set(auth("fa")).set("Idempotency-Key", idem).send({ targetUserId: U("fb") });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    const reused = await http().post(`${API}/friendships`).set(auth("fa")).set("Idempotency-Key", idem).send({ targetUserId: U("fc") });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    const reverse = await http().post(`${API}/friendships`).set(auth("fb")).set("Idempotency-Key", key()).send({ targetUserId: U("fa") });
    expect(reverse.status).toBe(409);
    expect(reverse.body.details).toEqual({ friendshipId: first.body.id, status: "PENDING" });

    const self = await http().post(`${API}/friendships`).set(auth("fa")).set("Idempotency-Key", key()).send({ targetUserId: U("fa") });
    expect(self.status).toBe(400);
    const byRequester = await http().put(`${API}/friendships/${first.body.id}/accept`).set(auth("fa"));
    expect(byRequester.status).toBe(403);
    const byStranger = await http().put(`${API}/friendships/${first.body.id}/accept`).set(auth("mallory"));
    expect(byStranger.status).toBe(404);
    const accepted = await http().put(`${API}/friendships/${first.body.id}/accept`).set(auth("fb"));
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe("ACCEPTED");
    const again = await http().put(`${API}/friendships/${first.body.id}/accept`).set(auth("fb"));
    expect(again.status).toBe(200);

    const list = await http().get(`${API}/friendships?limit=10`).set(auth("fb"));
    expectValid(socialValidator("FriendshipPage"), list.body);
    expect(list.body.items.map((f: { id: string }) => f.id)).toContain(first.body.id);
    const strangerList = await http().get(`${API}/friendships`).set(auth("mallory"));
    expect(strangerList.body).toEqual({ items: [], nextCursor: null });
  });
});

describe("private conversations and membership", () => {
  let conversationId: string;

  beforeAll(async () => {
    await befriend("alice", "bob");
    conversationId = (await openPrivate("alice", "bob")).id;
  });

  it("requires friendship and returns the same room on repeat", async () => {
    const notFriends = await http()
      .post(`${API}/conversations`)
      .set(auth("alice"))
      .set("Idempotency-Key", key())
      .send({ type: "PRIVATE", peerUserId: U("mallory") });
    expect(notFriends.status).toBe(403);
    expect(notFriends.body.code).toBe("FRIENDSHIP_REQUIRED");
    const again = await openPrivate("bob", "alice");
    expect(again.id).toBe(conversationId);
    expectValid(socialValidator("Conversation"), again);
    expect(again.memberUserIds).toEqual(sorted("alice", "bob"));
  });

  it("a stranger cannot read, write or mark read (REST 403)", async () => {
    const read = await http().get(`${API}/conversations/${conversationId}/messages`).set(auth("mallory"));
    expect(read.status).toBe(403);
    expectValid(validateError, read.body);
    const write = await http()
      .post(`${API}/conversations/${conversationId}/messages`)
      .set(auth("mallory"))
      .send({ clientMessageId: "mallory-0001", content: "xin chào" });
    expect(write.status).toBe(403);
    const mark = await http()
      .put(`${API}/conversations/${conversationId}/read`)
      .set(auth("mallory"))
      .send({ messageId: randomUUID() });
    expect(mark.status).toBe(403);
    // Unknown ids answer exactly like other people's rooms, so ids cannot be probed.
    const unknown = await http().get(`${API}/conversations/${randomUUID()}/messages`).set(auth("mallory"));
    expect(unknown.status).toBe(403);
    expect(unknown.body.code).toBe(read.body.code);
    const list = await http().get(`${API}/conversations`).set(auth("mallory"));
    expect(list.body.items).toEqual([]);
  });

  it("a stranger is refused on the socket for join, send and markRead", async () => {
    const mallory = await openSocket("mallory");
    for (const [event, payload] of [
      ["joinConversation", { conversationId }],
      ["sendMessage", { conversationId, clientMessageId: "mallory-0002", content: "hi" }],
      ["markRead", { conversationId, messageId: randomUUID() }],
    ] as const) {
      const error = nextEvent(mallory, "error");
      mallory.emit(event, payload);
      expect((await error).code).toBe("CONVERSATION_FORBIDDEN");
    }
    const forged = nextEvent(mallory, "error");
    mallory.emit("sendMessage", { conversationId, clientMessageId: "mallory-0003", content: "hi", senderUserId: U("alice") });
    expect((await forged).code).toBe("VALIDATION_FAILED");
    const history = await http().get(`${API}/conversations/${conversationId}/messages`).set(auth("alice"));
    expect(history.body.items).toEqual([]);
  });

  it("sending twice with one clientMessageId persists one message and acks the same id", async () => {
    const alice = await openSocket("alice");
    const bob = await openSocket("bob");
    const mallory = await openSocket("mallory");
    const bobJoined = nextEvent(bob, "error", 300).catch(() => "no-error");
    bob.emit("joinConversation", { conversationId });
    expect(await bobJoined).toBe("no-error");
    const received = collect(bob, "newMessage");
    const leaked = collect(mallory, "newMessage");

    const payload = { conversationId, clientMessageId: "alice-msg-0001", content: "Chào bạn" };
    const firstAck = nextEvent(alice, "messageAck");
    alice.emit("sendMessage", payload);
    const ack1 = await firstAck;
    const secondAck = nextEvent(alice, "messageAck");
    alice.emit("sendMessage", payload);
    const ack2 = await secondAck;
    expect(ack2.messageId).toBe(ack1.messageId);

    const viaRest = await http().post(`${API}/conversations/${conversationId}/messages`).set(auth("alice")).send({
      clientMessageId: payload.clientMessageId,
      content: payload.content,
    });
    expect(viaRest.status).toBe(201);
    expect(viaRest.body.id).toBe(ack1.messageId);
    expectValid(socialValidator("Message"), viaRest.body);

    const conflict = nextEvent(alice, "error");
    alice.emit("sendMessage", { ...payload, content: "nội dung khác" });
    expect((await conflict).code).toBe("CLIENT_MESSAGE_ID_CONFLICT");
    const restConflict = await http().post(`${API}/conversations/${conversationId}/messages`).set(auth("alice")).send({
      clientMessageId: payload.clientMessageId,
      content: "nội dung khác",
    });
    expect(restConflict.status).toBe(409);

    await sleep(200);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ id: ack1.messageId, senderUserId: U("alice"), content: "Chào bạn" });
    expect(leaked).toHaveLength(0);
    expect(await db.collection("messages").countDocuments({ conversationId })).toBe(1);
  });

  it("paginates history newest first and keeps the read cursor forward-only", async () => {
    const ids: string[] = [];
    for (const n of [2, 3, 4]) {
      const res = await http()
        .post(`${API}/conversations/${conversationId}/messages`)
        .set(auth("bob"))
        .send({ clientMessageId: `bob-msg-000${n}`, content: `tin ${n}` });
      ids.push(res.body.id);
      await sleep(5);
    }
    const first = await http().get(`${API}/conversations/${conversationId}/messages?limit=2`).set(auth("alice"));
    expectValid(socialValidator("MessagePage"), first.body);
    expect(first.body.items.map((m: { id: string }) => m.id)).toEqual([ids[2], ids[1]]);
    const second = await http()
      .get(`${API}/conversations/${conversationId}/messages?limit=2&cursor=${first.body.nextCursor}`)
      .set(auth("alice"));
    expect(second.body.items[0].id).toBe(ids[0]);
    expect(second.body.nextCursor).toBeNull();

    const bob = await openSocket("bob");
    bob.emit("joinConversation", { conversationId });
    await sleep(100);
    const receipt = nextEvent(bob, "readReceipt");
    const newest = await http().put(`${API}/conversations/${conversationId}/read`).set(auth("alice")).send({ messageId: ids[2] });
    expect(newest.status).toBe(204);
    expect(await receipt).toEqual({ conversationId, userId: U("alice"), messageId: ids[2] });
    await http().put(`${API}/conversations/${conversationId}/read`).set(auth("alice")).send({ messageId: ids[0] });
    const cursor = await db.collection("read_cursors").findOne({ conversationId, userId: U("alice") });
    expect(cursor?.lastReadMessageId).toBe(ids[2]);

    const other = await openPrivate("alice", "bob");
    expect(other.id).toBe(conversationId);
    await befriend("alice", "carol");
    const carolRoom = await openPrivate("alice", "carol");
    const foreignMessage = await http()
      .put(`${API}/conversations/${carolRoom.id}/read`)
      .set(auth("alice"))
      .send({ messageId: ids[0] });
    expect(foreignMessage.status).toBe(404);
    expect(foreignMessage.body.code).toBe("MESSAGE_NOT_FOUND");
  });
});

describe("friendship lifecycle: decline, cancel, unfriend", () => {
  const send = (actor: string, conversationId: string, clientMessageId: string, content = "xin chào") =>
    http().post(`${API}/conversations/${conversationId}/messages`).set(auth(actor)).send({ clientMessageId, content });
  const requestFriend = (from: string, to: string) =>
    http().post(`${API}/friendships`).set(auth(from)).set("Idempotency-Key", key()).send({ targetUserId: U(to) });

  it("only the target declines; the key replays 204; the requester can ask again afterwards", async () => {
    const first = await requestFriend("dc-a", "dc-b");
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ requesterDisplayName: null, targetDisplayName: null });
    const id = first.body.id as string;
    const noKey = await http().put(`${API}/friendships/${id}/decline`).set(auth("dc-b"));
    expect(noKey.status).toBe(400);
    expect(noKey.body.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    const byRequester = await http().put(`${API}/friendships/${id}/decline`).set(auth("dc-a")).set("Idempotency-Key", key());
    expect(byRequester.status).toBe(403);
    expect(byRequester.body.code).toBe("FRIENDSHIP_DECLINE_FORBIDDEN");
    const byStranger = await http().put(`${API}/friendships/${id}/decline`).set(auth("mallory")).set("Idempotency-Key", key());
    expect(byStranger.status).toBe(404);
    expectValid(validateError, byStranger.body);

    const idem = key();
    const declined = await http().put(`${API}/friendships/${id}/decline`).set(auth("dc-b")).set("Idempotency-Key", idem);
    expect(declined.status).toBe(204);
    expect(declined.text).toBe("");
    const replay = await http().put(`${API}/friendships/${id}/decline`).set(auth("dc-b")).set("Idempotency-Key", idem);
    expect(replay.status).toBe(204);
    const gone = await http().put(`${API}/friendships/${id}/decline`).set(auth("dc-b")).set("Idempotency-Key", key());
    expect(gone.status).toBe(404);
    expect(await db.collection("friendships").countDocuments({ id })).toBe(0);

    const again = await requestFriend("dc-a", "dc-b");
    expect(again.status).toBe(201);
    expect(again.body.id).not.toBe(id);
    // The declining side may also send the request now.
    const cancel = await http().delete(`${API}/friendships/${again.body.id}`).set(auth("dc-a")).set("Idempotency-Key", key());
    expect(cancel.status).toBe(204);
    const reverse = await requestFriend("dc-b", "dc-a");
    expect(reverse.status).toBe(201);
  });

  it("only the requester cancels a pending request; the target is told to decline", async () => {
    const sent = await requestFriend("cc-a", "cc-b");
    const id = sent.body.id as string;
    const byTarget = await http().delete(`${API}/friendships/${id}`).set(auth("cc-b")).set("Idempotency-Key", key());
    expect(byTarget.status).toBe(403);
    expect(byTarget.body.code).toBe("FRIENDSHIP_CANCEL_FORBIDDEN");
    const byStranger = await http().delete(`${API}/friendships/${id}`).set(auth("mallory")).set("Idempotency-Key", key());
    expect(byStranger.status).toBe(404);
    const idem = key();
    const cancelled = await http().delete(`${API}/friendships/${id}`).set(auth("cc-a")).set("Idempotency-Key", idem);
    expect(cancelled.status).toBe(204);
    const replay = await http().delete(`${API}/friendships/${id}`).set(auth("cc-a")).set("Idempotency-Key", idem);
    expect(replay.status).toBe(204);
    const listed = await http().get(`${API}/friendships`).set(auth("cc-b"));
    expect(listed.body.items).toEqual([]);
  });

  it("unfriending locks the PRIVATE room for both, befriending again reopens it", async () => {
    const friendshipId = await befriend("uf-a", "uf-b");
    const room = await openPrivate("uf-a", "uf-b");
    expect((await send("uf-a", room.id, "uf-a-msg-0001")).status).toBe(201);
    const a = await openSocket("uf-a");
    const b = await openSocket("uf-b");
    const aLocked = nextEvent(a, "conversationUpdated");
    const bLocked = nextEvent(b, "conversationUpdated");
    const removed = await http().delete(`${API}/friendships/${friendshipId}`).set(auth("uf-b")).set("Idempotency-Key", key());
    expect(removed.status).toBe(204);
    expect(await aLocked).toEqual({ conversationId: room.id, writeAllowed: false });
    expect(await bLocked).toEqual({ conversationId: room.id, writeAllowed: false });

    const blocked = await send("uf-a", room.id, "uf-a-msg-0002");
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("FRIENDSHIP_REQUIRED");
    const listed = await http().get(`${API}/conversations`).set(auth("uf-a"));
    expect(listed.body.items.find((c: { id: string }) => c.id === room.id).writeAllowed).toBe(false);
    const history = await http().get(`${API}/conversations/${room.id}/messages`).set(auth("uf-b"));
    expect(history.body.items).toHaveLength(1);
    const twice = await http().delete(`${API}/friendships/${friendshipId}`).set(auth("uf-a")).set("Idempotency-Key", key());
    expect(twice.status).toBe(404);

    const aOpened = nextEvent(a, "conversationUpdated");
    await befriend("uf-b", "uf-a");
    expect(await aOpened).toEqual({ conversationId: room.id, writeAllowed: true });
    const reopened = await openPrivate("uf-a", "uf-b");
    expect(reopened).toMatchObject({ id: room.id, writeAllowed: true });
    expect((await send("uf-a", room.id, "uf-a-msg-0003")).status).toBe(201);
  });

  it("unread counts and last message per conversation, totals, and reset by the read cursor", async () => {
    await befriend("ur-a", "ur-b");
    await befriend("ur-a", "ur-c");
    const ab = await openPrivate("ur-a", "ur-b");
    const ac = await openPrivate("ur-a", "ur-c");
    const a = await openSocket("ur-a");
    // ur-a has not joined the room: newMessage still reaches its personal room (list/badge updates).
    const pushed = nextEvent<{ conversationId: string }>(a, "newMessage");
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const res = await send("ur-b", ab.id, `ur-b-msg-000${n}`, `tin ${n}`);
      ids.push(res.body.id);
      await sleep(5);
    }
    expect((await pushed).conversationId).toBe(ab.id);
    const long = "Sân 3 tối nay ".repeat(20);
    await send("ur-c", ac.id, "ur-c-msg-0001", long);
    await send("ur-a", ac.id, "ur-a-msg-0001", "ok");

    const listed = await http().get(`${API}/conversations`).set(auth("ur-a"));
    expectValid(socialValidator("ConversationPage"), listed.body);
    const byId = (id: string) => listed.body.items.find((c: { id: string }) => c.id === id);
    expect(byId(ab.id)).toMatchObject({ unreadCount: 3, lastMessage: { id: ids[2], senderUserId: U("ur-b"), body: "tin 3" } });
    expect(byId(ac.id).unreadCount).toBe(1);
    expect(byId(ac.id).lastMessage).toMatchObject({ senderUserId: U("ur-a"), body: "ok" });
    expect(byId(ab.id).members).toEqual(sorted("ur-a", "ur-b").map((userId) => ({ userId, displayName: null })));

    const totals = await http().get(`${API}/conversations/unread-count`).set(auth("ur-a"));
    expect(totals.status).toBe(200);
    expectValid(socialValidator("UnreadCount"), totals.body);
    expect(totals.body).toEqual({ unreadCount: 4, conversationsWithUnread: 2 });
    const own = await http().get(`${API}/conversations/unread-count`).set(auth("ur-b"));
    expect(own.body).toEqual({ unreadCount: 0, conversationsWithUnread: 0 });

    const receipt = nextEvent(a, "readReceipt");
    await http().put(`${API}/conversations/${ab.id}/read`).set(auth("ur-a")).send({ messageId: ids[1] });
    expect(await receipt).toEqual({ conversationId: ab.id, userId: U("ur-a"), messageId: ids[1] });
    expect((await http().get(`${API}/conversations/unread-count`).set(auth("ur-a"))).body).toEqual({
      unreadCount: 2,
      conversationsWithUnread: 2,
    });
    await http().put(`${API}/conversations/${ab.id}/read`).set(auth("ur-a")).send({ messageId: ids[2] });
    const after = await http().get(`${API}/conversations`).set(auth("ur-a"));
    expect(after.body.items.find((c: { id: string }) => c.id === ab.id).unreadCount).toBe(0);

    const created = await http()
      .post(`${API}/conversations`)
      .set(auth("ur-c"))
      .set("Idempotency-Key", key())
      .send({ type: "PRIVATE", peerUserId: U("ur-a") });
    expectValid(socialValidator("Conversation"), created.body);
    expect(created.body).toMatchObject({ id: ac.id, unreadCount: 1, lastMessage: { body: "ok" } });
    const indexes = await db.collection("messages").indexes();
    expect(indexes.some((i) => JSON.stringify(i.key) === JSON.stringify({ conversationId: 1, createdAt: -1, id: -1 }))).toBe(true);
  });
});

describe("input hardening", () => {
  const requestFriend = (from: string, targetUserId: unknown) =>
    http().post(`${API}/friendships`).set(auth(from)).set("Idempotency-Key", key()).send({ targetUserId });

  it("friend requests need an existing active Identity UUID; case and spaces do not dodge SELF_FRIENDSHIP", async () => {
    unknownUsers.add(U("ghost"));
    const ghost = await requestFriend("hx-a", U("ghost"));
    expect(ghost.status).toBe(404);
    expect(ghost.body.code).toBe("USER_NOT_FOUND");
    expectValid(validateError, ghost.body);
    expect(await db.collection("friendships").countDocuments({ targetUserId: U("ghost") })).toBe(0);

    for (const bad of ["bob", "", "not-a-uuid-at-all"]) {
      const res = await requestFriend("hx-a", bad);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_FAILED");
    }
    const self = await requestFriend("hx-a", ` ${U("hx-a").toUpperCase()} `);
    expect(self.status).toBe(400);
    expect(self.body.code).toBe("SELF_FRIENDSHIP");
    const upper = await requestFriend("hx-a", U("hx-b").toUpperCase());
    expect(upper.status).toBe(201);
    expect(upper.body.targetUserId).toBe(U("hx-b"));
  });

  it("caps unanswered requests one user has sent (429 TOO_MANY_PENDING_REQUESTS); answered ones free a slot", async () => {
    const now = new Date();
    await db.collection("friendships").insertMany(
      Array.from({ length: 100 }, (_, n) => {
        const target = randomUUID();
        return {
          id: randomUUID(),
          requesterUserId: U("spammer"),
          targetUserId: target,
          pairKey: JSON.stringify([U("spammer"), target].sort()),
          status: "PENDING",
          createdAt: new Date(now.getTime() - n),
          updatedAt: now,
        };
      }),
    );
    const refused = await requestFriend("spammer", U("victim"));
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ code: "TOO_MANY_PENDING_REQUESTS", details: { limit: 100 } });
    expectValid(validateError, refused.body);
    // Requests to the spammer are not counted against them.
    expect((await requestFriend("victim", U("spammer"))).status).toBe(201);
    await db.collection("friendships").deleteOne({ requesterUserId: U("spammer"), targetUserId: { $ne: U("victim") } });
    expect((await requestFriend("spammer", U("victim-2"))).status).toBe(201);
  });

  it("accepting or declining a request the requester already withdrew is 404, not a stale 200", async () => {
    const sent = await requestFriend("wd-a", U("wd-b"));
    const id = sent.body.id as string;
    const cancelled = await http().delete(`${API}/friendships/${id}`).set(auth("wd-a")).set("Idempotency-Key", key());
    expect(cancelled.status).toBe(204);
    const accept = await http().put(`${API}/friendships/${id}/accept`).set(auth("wd-b"));
    expect(accept.status).toBe(404);
    const decline = await http().put(`${API}/friendships/${id}/decline`).set(auth("wd-b")).set("Idempotency-Key", key());
    expect(decline.status).toBe(404);
  });

  it("whitespace-only messages are refused on REST and socket; the limit counts code points", async () => {
    await befriend("ws-a", "ws-b");
    const room = await openPrivate("ws-a", "ws-b");
    const post = (clientMessageId: string, content: string) =>
      http().post(`${API}/conversations/${room.id}/messages`).set(auth("ws-a")).send({ clientMessageId, content });
    for (const [n, content] of ["   ", "\n\t", "\u00a0\u3000", "x".repeat(4001), "😀".repeat(4001)].entries()) {
      const res = await post(`ws-a-bad-000${n}`, content);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_FAILED");
    }
    const emoji = await post("ws-a-emoji-0001", "😀".repeat(4000));
    expect(emoji.status).toBe(201);
    expectValid(socialValidator("Message"), emoji.body);
    const padded = await post("ws-a-pad-0001", "  chào  ");
    expect(padded.body.content).toBe("  chào  ");

    const socket = await openSocket("ws-a");
    const error = nextEvent(socket, "error");
    socket.emit("sendMessage", { conversationId: room.id, clientMessageId: "ws-a-sock-0001", content: " \n " });
    expect((await error).code).toBe("VALIDATION_FAILED");
    expect(await db.collection("messages").countDocuments({ conversationId: room.id })).toBe(2);
  });

  it("an oversized or malformed JSON body is a 4xx error envelope, not 500", async () => {
    await befriend("big-a", "big-b");
    const room = await openPrivate("big-a", "big-b");
    const tooLarge = await http()
      .post(`${API}/conversations/${room.id}/messages`)
      .set(auth("big-a"))
      .send({ clientMessageId: "big-a-msg-0001", content: "x".repeat(300_000) });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.code).toBe("PAYLOAD_TOO_LARGE");
    expectValid(validateError, tooLarge.body);
    const malformed = await http()
      .post(`${API}/conversations/${room.id}/messages`)
      .set(auth("big-a"))
      .set("Content-Type", "application/json")
      .send('{"clientMessageId": ');
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("VALIDATION_FAILED");
    expectValid(validateError, malformed.body);
  });
});

describe("socket handshake", () => {
  it.each([
    ["no token", () => connect(undefined)],
    ["token in query string", () => connect(undefined, { query: { accessToken: userToken("alice") } })],
    ["token in query and auth", () => connect(userToken("alice"), { query: { token: userToken("alice") } })],
    ["expired token", () => connect(userToken("alice", { expiresInSeconds: -5 }))],
    ["origin not allowlisted", () => connect(userToken("alice"), { origin: "http://evil.example" })],
    ["missing origin", () => connect(userToken("alice"), { origin: null })],
  ])("rejects %s", async (_name, make) => {
    await expect(connected(make())).rejects.toBeTruthy();
  });

  it("drops the socket when the token expires", async () => {
    const socket = connect(userToken("alice", { expiresInSeconds: 2 }));
    await connected(socket);
    const error = await nextEvent(socket, "error", 5000);
    expect(error.code).toBe("TOKEN_EXPIRED");
    await sleep(100);
    expect(socket.connected).toBe(false);
  });
});

describe("PASS_BOOKING conversations", () => {
  const postId = randomUUID();
  let conversationId: string;

  beforeAll(() => {
    core.posts.set(postId, { sellerUserId: U("seller"), status: "ACTIVE" });
  });

  async function openPass(actor: string, id: string) {
    return http()
      .post(`${API}/conversations`)
      .set(auth(actor))
      .set("Idempotency-Key", key())
      .send({ type: "PASS_BOOKING", postId: id });
  }

  it("opens the seller/buyer room from Core and reopening returns the same room", async () => {
    const opened = await openPass("buyer", postId);
    expect(opened.status).toBe(201);
    expectValid(socialValidator("Conversation"), opened.body);
    expect(opened.body).toMatchObject({ type: "PASS_BOOKING", contextId: postId, memberUserIds: sorted("buyer", "seller"), writeAllowed: true });
    conversationId = opened.body.id;
    const reopened = await openPass("buyer", postId);
    expect(reopened.body.id).toBe(conversationId);
    const tokenCall = core.seen.find((c) => c.path === "/oauth/token");
    expect(new URLSearchParams(tokenCall?.body).get("scope")).toBe("booking:pass-posts:read");
    expect(core.seen.some((c) => c.path === `/internal/booking/pass-posts/${postId}` && c.authorization === "Bearer svc-token")).toBe(true);

    const otherBuyer = await openPass("buyer-2", postId);
    expect(otherBuyer.status).toBe(201);
    expect(otherBuyer.body.id).not.toBe(conversationId);
    expect(otherBuyer.body.memberUserIds).toEqual(sorted("buyer-2", "seller"));
  });

  it.each([
    ["the seller", "seller", () => postId, 400, "SELF_CONVERSATION"],
    ["a sold post", "buyer", () => seed("SOLD"), 409, "PASS_POST_NOT_ACTIVE"],
    ["an unknown post", "buyer", () => randomUUID(), 404, "PASS_POST_NOT_FOUND"],
    ["Core failing (fail-closed)", "buyer", () => seed("error"), 503, "BOOKING_CORE_UNAVAILABLE"],
  ])("refuses %s", async (_name, actor, id, status, code) => {
    const res = await openPass(actor, id());
    expect(res.status).toBe(status);
    expect(res.body.code).toBe(code);
  });

  it("pass-transferred locks the room, notifies sockets and blocks sending; redelivery is deduped", async () => {
    const buyer = await openSocket("buyer");
    const seller = await openSocket("seller");
    const sent = await http()
      .post(`${API}/conversations/${conversationId}/messages`)
      .set(auth("seller"))
      .send({ clientMessageId: "seller-msg-0001", content: "Sân vẫn còn nhé" });
    expect(sent.status).toBe(201);

    const buyerUpdate = nextEvent(buyer, "conversationUpdated");
    const sellerUpdates = collect(seller, "conversationUpdated");
    const event = passEvent("booking.pass-transferred.v1", postId);
    expectValid(validateDomainEvent, event);
    await bus.deliver(event);
    expect(await buyerUpdate).toEqual({ conversationId, writeAllowed: false });

    const listed = await http().get(`${API}/conversations`).set(auth("buyer"));
    expect(listed.body.items.find((c: { id: string }) => c.id === conversationId).writeAllowed).toBe(false);

    const blocked = await http()
      .post(`${API}/conversations/${conversationId}/messages`)
      .set(auth("buyer"))
      .send({ clientMessageId: "buyer-msg-0001", content: "Cho mình mua" });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("CONVERSATION_READ_ONLY");
    const socketBlocked = nextEvent(buyer, "error");
    buyer.emit("sendMessage", { conversationId, clientMessageId: "buyer-msg-0002", content: "alo" });
    expect((await socketBlocked).code).toBe("CONVERSATION_READ_ONLY");

    // Replaying the seller's earlier message still returns it (idempotent), history stays readable.
    const replay = await http()
      .post(`${API}/conversations/${conversationId}/messages`)
      .set(auth("seller"))
      .send({ clientMessageId: "seller-msg-0001", content: "Sân vẫn còn nhé" });
    expect(replay.body.id).toBe(sent.body.id);
    const history = await http().get(`${API}/conversations/${conversationId}/messages`).set(auth("buyer"));
    expect(history.body.items).toHaveLength(1);

    const reopened = await openPass("buyer", postId);
    expect(reopened.status).toBe(201);
    expect(reopened.body).toMatchObject({ id: conversationId, writeAllowed: false });

    await bus.deliver(event);
    await sleep(200);
    expect(sellerUpdates.length).toBeGreaterThanOrEqual(1);
    const before = sellerUpdates.length;
    await bus.deliver(event);
    await sleep(100);
    expect(sellerUpdates.length).toBe(before);
    expect(await db.collection("inbox_events").countDocuments({ eventId: event.id })).toBe(1);
    expect([...bus.routingKeys].sort()).toEqual([
      "booking.pass-closed.v1",
      "booking.pass-transferred.v1",
      "identity.user-updated.v1",
    ]);
  });

  it("re-verifies Core when the cached status is stale and fails closed", async () => {
    const id = seed("ACTIVE");
    const opened = await openPass("buyer", id);
    const room = opened.body.id as string;
    core.posts.set(id, "error");
    const unavailable = await http()
      .post(`${API}/conversations/${room}/messages`)
      .set(auth("buyer"))
      .send({ clientMessageId: "buyer-msg-0010", content: "còn không?" });
    expect(unavailable.status).toBe(503);
    core.posts.set(id, { sellerUserId: U("seller"), status: "CANCELLED" });
    const closed = await http()
      .post(`${API}/conversations/${room}/messages`)
      .set(auth("buyer"))
      .send({ clientMessageId: "buyer-msg-0011", content: "còn không?" });
    expect(closed.status).toBe(403);
    expect(closed.body.code).toBe("CONVERSATION_READ_ONLY");
    expect((await db.collection("conversations").findOne({ id: room }))?.writeAllowed).toBe(false);
    expect(await db.collection("messages").countDocuments({ conversationId: room })).toBe(0);
  });

  it("pass-closed locks every buyer's room for the post", async () => {
    const id = seed("ACTIVE");
    const a = (await openPass("buyer-a", id)).body.id;
    const b = (await openPass("buyer-b", id)).body.id;
    await bus.deliver(passEvent("booking.pass-closed.v1", id));
    const rows = await db.collection("conversations").find({ id: { $in: [a, b] } }).toArray();
    expect(rows.map((r) => r.writeAllowed)).toEqual([false, false]);
    expect(rows.every((r) => r.postStatus === "CANCELLED")).toBe(true);
  });

  function seed(status: string) {
    const id = randomUUID();
    core.posts.set(id, status === "error" ? "error" : { sellerUserId: U("seller"), status });
    return id;
  }
});

describe("outbox publication", () => {
  it("publishes contract-valid social events once each, routing key = type", async () => {
    const outbox = app.get(OutboxService);
    let total = 0;
    for (let i = 0; i < 10; i += 1) {
      const n = await outbox.flush(50);
      total += n;
      if (n === 0) break;
    }
    expect(total).toBe(bus.published.length);
    expect(await outbox.flush()).toBe(0);
    const types = new Set(bus.published.map((e) => e.type));
    expect(types).toEqual(
      new Set(["social.message-created.v1", "social.friendship-requested.v1", "social.friendship-accepted.v1"]),
    );
    for (const envelope of bus.published) expectValid(validateDomainEvent, envelope);
    const messageIds = bus.published
      .filter((e) => e.type === "social.message-created.v1")
      .map((e) => (e.payload as { messageId: string }).messageId);
    expect(new Set(messageIds).size).toBe(messageIds.length);
    expect(await db.collection("messages").countDocuments()).toBe(messageIds.length);
  });
});
