import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module";
import { configureHttp } from "../../src/bootstrap/http";
import { EVENT_PUBLISHER, EVENT_SUBSCRIBER } from "../../src/events/event-bus";
import { expectValid, socialValidator, validateDomainEvent, validateError } from "../support/contracts";
import { FakeBus } from "../support/fake-bus";
import { installTestIdentity, userToken } from "../support/identity";

const API = "/api/v1";
const MEILI_KEY = "integration-meili-master-key-0001";

let mongo: StartedMongoDBContainer;
let meili: StartedTestContainer;
let app: INestApplication;
let base: string;
const bus = new FakeBus();
const http = () => request(base);

const users = {
  me: randomUUID(),
  an: randomUUID(),
  binh: randomUUID(),
  cuong: randomUUID(),
  dung: randomUUID(),
  locked: randomUUID(),
};
const names: Record<keyof typeof users, string> = {
  me: "Nguyễn Thị Tôi",
  an: "Nguyễn Văn An",
  binh: "Trần Nguyên Bình",
  cuong: "Nguyễn Cường",
  dung: "Nguyễn Dũng",
  locked: "Nguyễn Bị Khóa",
};
const auth = (who: keyof typeof users) => ({ Authorization: "Bearer " + userToken(users[who], { name: names[who] }) });
const key = () => "key-" + randomUUID();

async function index(who: keyof typeof users) {
  const res = await http().put(`${API}/directory/me`).set(auth(who));
  expect(res.status).toBe(204);
  expect(res.text).toBe("");
}

async function search(q: string, who: keyof typeof users = "me", limit?: number) {
  const res = await http()
    .get(`${API}/users/search`)
    .query(limit ? { q, limit } : { q })
    .set(auth(who));
  return res;
}

function userUpdated(userId: string, isActive: boolean, version: number) {
  return {
    id: randomUUID(),
    type: "identity.user-updated.v1",
    aggregateId: userId,
    createdAt: new Date().toISOString(),
    schemaVersion: 1,
    producer: "identity-service",
    correlationId: "it-" + version,
    payload: { userId, isActive, role: "user", version },
  };
}

beforeAll(async () => {
  installTestIdentity();
  [mongo, meili] = await Promise.all([
    new MongoDBContainer("mongo:8").start(),
    new GenericContainer("getmeili/meilisearch:v1.10")
      .withEnvironment({ MEILI_MASTER_KEY: MEILI_KEY, MEILI_ENV: "development", MEILI_NO_ANALYTICS: "true" })
      .withExposedPorts(7700)
      .withWaitStrategy(Wait.forHttp("/health", 7700).forStatusCode(200))
      .start(),
  ]);
  process.env.MONGODB_URI = `${mongo.getConnectionString()}/social_directory_it?directConnection=true`;
  process.env.MEILI_URL = `http://${meili.getHost()}:${meili.getMappedPort(7700)}`;
  process.env.MEILI_MASTER_KEY = MEILI_KEY;
  process.env.MEILI_USERS_INDEX = "users_it";
  process.env.MEILI_TIMEOUT_MS = "1500";
  delete process.env.RABBITMQ_URL;
  delete process.env.METRICS_TOKEN;
  delete process.env.BOOKING_CORE_INTERNAL_URL;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EVENT_PUBLISHER)
    .useValue(bus)
    .overrideProvider(EVENT_SUBSCRIBER)
    .useValue(bus)
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  configureHttp(app);
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});

afterAll(async () => {
  await app?.close();
  await meili?.stop().catch(() => undefined);
  await mongo?.stop();
  for (const name of ["MEILI_URL", "MEILI_MASTER_KEY", "MEILI_USERS_INDEX", "MEILI_TIMEOUT_MS"]) delete process.env[name];
});

describe("user directory (Mongo + Meilisearch)", () => {
  it("PUT /directory/me indexes the caller from the JWT and is idempotent", async () => {
    for (const who of Object.keys(users) as (keyof typeof users)[]) await index(who);
    await index("an");
    const res = await search("Văn An");
    expect(res.status).toBe(200);
    expectValid(socialValidator("UserSearchPage"), res.body);
    expect(res.body.items[0]).toEqual({ userId: users.an, displayName: "Nguyễn Văn An", friendStatus: "NONE" });
  });

  it("matches without Vietnamese accents and never returns the caller", async () => {
    const res = await search("nguyen", "me", 20);
    expect(res.status).toBe(200);
    const ids = res.body.items.map((item: { userId: string }) => item.userId);
    expect(ids).toEqual(expect.arrayContaining([users.an, users.binh, users.cuong, users.dung, users.locked]));
    expect(ids).not.toContain(users.me);
    for (const item of res.body.items) expect(Object.keys(item).sort()).not.toContain("email");
    const binh = await search("binh");
    expect(binh.body.items.map((item: { displayName: string }) => item.displayName)).toContain("Trần Nguyên Bình");
  });

  it("computes friendStatus NONE / REQUESTED / INCOMING / FRIENDS from friendships", async () => {
    const requested = await http()
      .post(`${API}/friendships`)
      .set(auth("me"))
      .set("Idempotency-Key", key())
      .send({ targetUserId: users.an });
    expect(requested.status).toBe(201);
    const incoming = await http()
      .post(`${API}/friendships`)
      .set(auth("binh"))
      .set("Idempotency-Key", key())
      .send({ targetUserId: users.me });
    const friends = await http()
      .post(`${API}/friendships`)
      .set(auth("cuong"))
      .set("Idempotency-Key", key())
      .send({ targetUserId: users.me });
    expect((await http().put(`${API}/friendships/${friends.body.id}/accept`).set(auth("me"))).status).toBe(200);

    const res = await search("nguyen", "me", 20);
    const byId = Object.fromEntries(res.body.items.map((item: { userId: string }) => [item.userId, item]));
    expect(byId[users.an]).toMatchObject({ friendStatus: "REQUESTED", friendshipId: requested.body.id });
    expect(byId[users.binh]).toMatchObject({ friendStatus: "INCOMING", friendshipId: incoming.body.id });
    expect(byId[users.cuong]).toMatchObject({ friendStatus: "FRIENDS", friendshipId: friends.body.id });
    expect(byId[users.dung]).toEqual({ userId: users.dung, displayName: "Nguyễn Dũng", friendStatus: "NONE" });
    // The other side sees the mirror status.
    const mirror = await search("Tôi", "an");
    expect(mirror.body.items.find((item: { userId: string }) => item.userId === users.me)).toMatchObject({
      friendStatus: "INCOMING",
    });
  });

  it("validates q (2..100 after trim) and limit (1..20)", async () => {
    for (const query of [
      { q: " a " },
      { q: "x".repeat(101) },
      {},
      { q: "ab", limit: 21 },
      { q: "ab", limit: 0 },
      // Punctuation only: Meilisearch would treat it as "match everything" and return the directory.
      { q: ".." },
      { q: "!!" },
      { q: "@@" },
      { q: "\0\0" },
      { q: "a." },
    ]) {
      const res = await http().get(`${API}/users/search`).query(query).set(auth("me"));
      expect(res.status).toBe(400);
      expectValid(validateError, res.body);
      expect(res.body.code).toBe("VALIDATION_FAILED");
    }
    const limited = await search("nguyen", "me", 2);
    expect(limited.body.items).toHaveLength(2);
    const unauth = await http().get(`${API}/users/search`).query({ q: "ab" });
    expect(unauth.status).toBe(401);
    expect((await http().put(`${API}/directory/me`)).status).toBe(401);
  });

  it("friend requests go only to users the directory knows as active (404 USER_NOT_FOUND otherwise)", async () => {
    const send = (targetUserId: string) =>
      http().post(`${API}/friendships`).set(auth("dung")).set("Idempotency-Key", key()).send({ targetUserId });
    const unknown = await send(randomUUID());
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("USER_NOT_FOUND");
    expectValid(validateError, unknown.body);
    const lockedUser = randomUUID();
    await bus.deliver(userUpdated(lockedUser, false, 1));
    expect((await send(lockedUser)).status).toBe(404);
    const known = await send(users.locked.toUpperCase());
    expect(known.status).toBe(201);
    expect(known.body.targetUserId).toBe(users.locked);
    // Withdraw it so the lock test below starts from no relationship.
    expect((await http().delete(`${API}/friendships/${known.body.id}`).set(auth("dung")).set("Idempotency-Key", key())).status).toBe(204);
  });

  it("identity.user-updated.v1 (isActive=false) removes the user from results; the user cannot re-activate itself", async () => {
    expect(bus.routingKeys).toContain("identity.user-updated.v1");
    const lock = userUpdated(users.locked, false, 2);
    expect(validateDomainEvent(lock)).toBe(true);
    await bus.deliver(lock);
    await bus.deliver(lock); // redelivery: deduped by the inbox
    let ids = (await search("khoa")).body.items.map((item: { userId: string }) => item.userId);
    expect(ids).not.toContain(users.locked);
    await index("locked"); // still holds a valid token
    ids = (await search("khoa")).body.items.map((item: { userId: string }) => item.userId);
    expect(ids).not.toContain(users.locked);
    await bus.deliver(userUpdated(users.locked, true, 1)); // older version: ignored
    expect((await search("khoa")).body.items).toHaveLength(0);
    await bus.deliver(userUpdated(users.locked, true, 3));
    ids = (await search("khoa")).body.items.map((item: { userId: string }) => item.userId);
    expect(ids).toContain(users.locked);
  });

  it("friendships and conversations carry display names read from the directory in one batch", async () => {
    const friendships = await http().get(`${API}/friendships`).set(auth("me"));
    expect(friendships.status).toBe(200);
    expectValid(socialValidator("FriendshipPage"), friendships.body);
    const withCuong = friendships.body.items.find((f: { requesterUserId: string }) => f.requesterUserId === users.cuong);
    expect(withCuong).toMatchObject({ requesterDisplayName: "Nguyễn Cường", targetDisplayName: "Nguyễn Thị Tôi" });
    const opened = await http()
      .post(`${API}/conversations`)
      .set(auth("me"))
      .set("Idempotency-Key", key())
      .send({ type: "PRIVATE", peerUserId: users.cuong });
    expect(opened.status).toBe(201);
    expectValid(socialValidator("Conversation"), opened.body);
    const listed = await http().get(`${API}/conversations`).set(auth("cuong"));
    expectValid(socialValidator("ConversationPage"), listed.body);
    const members = listed.body.items[0].members as { userId: string; displayName: string | null }[];
    expect(Object.fromEntries(members.map((m) => [m.userId, m.displayName]))).toEqual({
      [users.me]: "Nguyễn Thị Tôi",
      [users.cuong]: "Nguyễn Cường",
    });
  });

  it("Meilisearch down → 503 DIRECTORY_UNAVAILABLE while the rest of social keeps answering", async () => {
    await meili.stop();
    const res = await search("nguyen");
    expect(res.status).toBe(503);
    expectValid(validateError, res.body);
    expect(res.body.code).toBe("DIRECTORY_UNAVAILABLE");
    const put = await http().put(`${API}/directory/me`).set(auth("me"));
    expect(put.status).toBe(503);
    expect(put.body.code).toBe("DIRECTORY_UNAVAILABLE");
    // A friend request cannot be checked against the directory: fail closed, nothing stored.
    const request = await http()
      .post(`${API}/friendships`)
      .set(auth("an"))
      .set("Idempotency-Key", key())
      .send({ targetUserId: users.dung });
    expect(request.status).toBe(503);
    expect(request.body.code).toBe("DIRECTORY_UNAVAILABLE");
    // Names are best effort: the lists still answer 200, with null names.
    const friendships = await http().get(`${API}/friendships`).set(auth("me"));
    expect(friendships.status).toBe(200);
    expectValid(socialValidator("FriendshipPage"), friendships.body);
    expect(friendships.body.items.length).toBeGreaterThan(0);
    for (const item of friendships.body.items)
      expect(item).toMatchObject({ requesterDisplayName: null, targetDisplayName: null });
    const conversations = await http().get(`${API}/conversations`).set(auth("me"));
    expect(conversations.status).toBe(200);
    expectValid(socialValidator("ConversationPage"), conversations.body);
    expect(conversations.body.items[0].members.map((m: { displayName: unknown }) => m.displayName)).toEqual([null, null]);
    const unread = await http().get(`${API}/conversations/unread-count`).set(auth("me"));
    expect(unread.status).toBe(200);
    const ready = await http().get(`${API}/health/ready`);
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: "ready" });
    // A user-updated event cannot be applied now: the handler rejects so RabbitMQ redelivers it later.
    await expect(bus.deliver(userUpdated(users.dung, false, 2))).rejects.toThrow();
  });
});
