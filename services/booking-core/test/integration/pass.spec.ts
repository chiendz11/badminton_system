import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import Ajv2020 from "ajv/dist/2020";
import formats from "ajv-formats";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import "reflect-metadata";
import request from "supertest";
import {
  keys,
  signM2m,
  signUser,
} from "../../../../packages/auth-contracts/test/keys";
import { AppModule } from "../../src/app.module";
import { configureHttp } from "../../src/bootstrap/http";
import { Clock, Telemetry } from "../../src/common/observability/telemetry";
import { PrismaService } from "../../src/infrastructure/database/prisma.service";
import {
  OUTBOX_PUBLISHER,
  type OutboxPublisher,
} from "../../src/infrastructure/outbox/outbox-publisher";
import { OutboxRelayWorker } from "../../src/infrastructure/outbox/outbox-relay.worker";
import type { PublishedOutboxEnvelope } from "../../src/infrastructure/outbox/outbox.service";
import { IdentityClientService } from "../../src/modules/internal/identity-client.service";
import { PassExpiryWorker } from "../../src/modules/pass-posts/pass-expiry.worker";

const centerId = "11111111-1111-4111-8111-111111111111",
  courtId = "22222222-2222-4222-8222-222222222221";
let app: INestApplication,
  db: PrismaService,
  container: StartedPostgreSqlContainer | undefined;
let now = new Date("2030-01-07T10:00:00Z");
const published: PublishedOutboxEnvelope[] = [];
const publisher: OutboxPublisher = {
  async publish(envelope) {
    published.push(envelope);
  },
};
const ajv = new Ajv2020({ allErrors: true });
formats(ajv);
const validateDomainEvent = ajv.compile(
  JSON.parse(
    readFileSync(
      path.resolve("../../contracts/events/domain-event.schema.json"),
      "utf8",
    ),
  ),
);

function token(userId: string, role = "user") {
  return signUser(
    { authVersion: 0, role, name: `Tên ${userId}` },
    {
      subject: userId,
      issuer: "badminton-identity",
      audience: "badminton-system",
      expiresIn: "1h",
    },
  );
}
const http = () => request(app.getHttpServer());
let keySeq = 0;
const newKey = () => `pass-key-${String(++keySeq).padStart(6, "0")}`;

async function confirmedBooking(user = "seller", slots = [600]) {
  const held = await http()
    .post("/api/v1/reservations")
    .set("Authorization", `Bearer ${token(user)}`)
    .set("Idempotency-Key", newKey())
    .send({ centerId, date: "2030-01-08", selections: [{ courtId, slots }] })
    .expect(201);
  const booking = await http()
    .post(`/api/v1/reservations/${held.body.id}/confirm`)
    .set("Authorization", `Bearer ${token(user)}`)
    .expect(200);
  return booking.body.id as string;
}
function createPost(
  bookingId: string,
  user = "seller",
  key = newKey(),
  body: Record<string, unknown> = {},
) {
  return http()
    .post("/api/v1/pass-posts")
    .set("Authorization", `Bearer ${token(user)}`)
    .set("Idempotency-Key", key)
    .send({ bookingId, resalePrice: 70000, description: "Bận việc", ...body });
}
function interest(
  postId: string,
  user: string,
  method: "put" | "delete" = "put",
) {
  return http()
    [method](`/api/v1/pass-posts/${postId}/interest`)
    .set("Authorization", `Bearer ${token(user)}`);
}
function transfer(
  postId: string,
  receiverUserId: string,
  key = newKey(),
  user = "seller",
) {
  return http()
    .post(`/api/v1/pass-posts/${postId}/transfer`)
    .set("Authorization", `Bearer ${token(user)}`)
    .set("Idempotency-Key", key)
    .send({ receiverUserId });
}
const outboxCount = (type: string) => db.outboxEvent.count({ where: { type } });

beforeAll(async () => {
  process.env.IDENTITY_TEST_JWKS = JSON.stringify(keys.jwks);
  process.env.RESERVATION_TTL_SECONDS = "60";
  process.env.METRICS_TOKEN = "integration-metrics";
  if (process.env.DATABASE_URL) {
    const database = new URL(process.env.DATABASE_URL).pathname.slice(1);
    if (database !== "ci" && !database.endsWith("_test"))
      throw new Error(
        "Refusing destructive integration tests against a non-test database",
      );
  } else {
    container = await new PostgreSqlContainer("postgres:16-alpine")
      .withDatabase("booking_test")
      .start();
    process.env.DATABASE_URL = container.getConnectionUri();
  }
  execFileSync(
    process.execPath,
    [require.resolve("prisma/build/index.js"), "migrate", "deploy"],
    { env: process.env, stdio: "pipe" },
  );
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IdentityClientService)
    .useValue({
      account: async (userId: string) => ({
        userId,
        // Accounts named *manager act as centre managers in these tests.
        role: userId.endsWith("manager") ? "center_manager" : "user",
        isActive: !userId.startsWith("locked"),
        isVerified: true,
        authVersion: 0,
      }),
      assertManageableUser: async () => {
        throw new Error("not used");
      },
    })
    .overrideProvider(Clock)
    .useValue({ now: () => now })
    .overrideProvider(OUTBOX_PUBLISHER)
    .useValue(publisher)
    .compile();
  app = module.createNestApplication({ logger: false });
  app.get(Telemetry).logger.level = "silent";
  configureHttp(app);
  await app.init();
  db = app.get(PrismaService);
});
afterAll(async () => {
  if (app) await app.close();
  if (container) await container.stop();
  delete process.env.DATABASE_URL;
});
beforeEach(async () => {
  now = new Date("2030-01-07T10:00:00Z");
  published.length = 0;
  await db.$transaction([
    db.outboxEvent.deleteMany(),
    db.paymentProviderEvent.deleteMany(),
    db.paymentAttempt.deleteMany(),
    db.passTransfer.deleteMany(),
    db.passInterest.deleteMany(),
    db.passPost.deleteMany(),
    db.bookingReminder.deleteMany(),
    db.booking.deleteMany(),
    db.slotAllocation.deleteMany(),
    db.reservation.deleteMany(),
    db.bookingSeries.deleteMany(),
    db.pricingBand.deleteMany(),
    db.court.deleteMany(),
    db.center.deleteMany(),
  ]);
  await db.center.create({
    data: {
      id: centerId,
      name: "Test Center",
      address: "18 Duy Tan",
      phone: "0901234567",
      managerId: "manager",
      facilities: [],
      pricing: {
        create: [
          {
            dayType: "WEEKDAY",
            startMinute: 300,
            endMinute: 1440,
            pricePerHour: 80000,
          },
          {
            dayType: "WEEKEND",
            startMinute: 300,
            endMinute: 1440,
            pricePerHour: 130000,
          },
        ],
      },
      courts: { create: { id: courtId, name: "Court 1" } },
    },
  });
});

test("owner posts a CONFIRMED booking; idempotency, D5 and VALID/INVALID rules", async () => {
  const bookingId = await confirmedBooking();
  const eligible = await http()
    .get(`/api/v1/bookings/${bookingId}/pass-eligibility`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(eligible.body).toEqual({ bookingId, eligible: true, reasons: [] });

  await createPost(bookingId, "stranger").expect(403);
  await http()
    .post("/api/v1/pass-posts")
    .set("Authorization", `Bearer ${token("seller")}`)
    .send({ bookingId, resalePrice: 1 })
    .expect(400);
  await createPost(bookingId, "seller", newKey(), { resalePrice: -1 }).expect(
    400,
  );
  await createPost(bookingId, "seller", newKey(), { resalePrice: 1.5 }).expect(
    400,
  );
  await createPost(bookingId, "seller", newKey(), { sellerUserId: "x" }).expect(
    400,
  );
  await http()
    .post("/api/v1/pass-posts")
    .set("Idempotency-Key", newKey())
    .send({ bookingId, resalePrice: 1 })
    .expect(401);

  const key = newKey();
  const created = await createPost(bookingId, "seller", key).expect(201);
  expect(created.body).toMatchObject({
    bookingId,
    sellerUserId: "seller",
    resalePrice: 70000,
    currency: "VND",
    status: "ACTIVE",
    version: 1,
    description: "Bận việc",
    // Slot 10:00 VN on 2030-01-08 closes at 09:00 VN = 02:00Z.
    expiresAt: "2030-01-08T02:00:00.000Z",
    interestCount: 0,
    bookingSnapshot: {
      centerId,
      centerName: "Test Center",
      date: "2030-01-08",
      originalPrice: 80000,
      currency: "VND",
      selections: [
        { courtId, courtName: "Court 1", slots: [600], price: 80000 },
      ],
    },
  });
  const replay = await createPost(bookingId, "seller", key).expect(201);
  expect(replay.body.id).toBe(created.body.id);
  await createPost(bookingId, "seller", key, { resalePrice: 1 }).expect(409);
  await createPost(bookingId, "seller").expect(409);
  expect(await outboxCount("booking.pass-created.v1")).toBe(1);

  const after = await http()
    .get(`/api/v1/bookings/${bookingId}/pass-eligibility`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(after.body).toEqual({
    bookingId,
    eligible: false,
    reasons: ["POST_EXISTS"],
  });
  const stranger = await http()
    .get(`/api/v1/bookings/${bookingId}/pass-eligibility`)
    .set("Authorization", `Bearer ${token("stranger")}`)
    .expect(200);
  expect(stranger.body).toEqual({
    bookingId,
    eligible: false,
    reasons: ["NOT_OWNER"],
  });

  const list = await http()
    .get(`/api/v1/pass-posts?centerId=${centerId}&date=2030-01-08`)
    .expect(200);
  expect(list.body.items.map((p: { id: string }) => p.id)).toEqual([
    created.body.id,
  ]);
  expect(list.body.nextCursor).toBeNull();
  expect(list.body.items[0].viewerInterested).toBeUndefined();
  await http()
    .get("/api/v1/pass-posts?date=2030-01-09")
    .expect(200)
    .expect((r) => {
      expect(r.body.items).toEqual([]);
    });
  await http().get("/api/v1/pass-posts?status=SOLD").expect(401);
  await http().get("/api/v1/pass-posts?cursor=!!").expect(400);
  await http().get(`/api/v1/pass-posts/${created.body.id}`).expect(200);
  await http()
    .get("/api/v1/pass-posts/33333333-3333-4333-8333-333333333333")
    .expect(404);
});

test("list paginates with a cursor", async () => {
  const ids: string[] = [];
  for (const slot of [600, 660, 720]) {
    const bookingId = await confirmedBooking("seller", [slot]);
    ids.push((await createPost(bookingId).expect(201)).body.id);
    now = new Date(now.getTime() + 1000);
  }
  const first = await http().get("/api/v1/pass-posts?limit=2").expect(200);
  expect(first.body.items).toHaveLength(2);
  expect(first.body.nextCursor).toEqual(expect.any(String));
  const second = await http()
    .get(`/api/v1/pass-posts?limit=2&cursor=${first.body.nextCursor}`)
    .expect(200);
  expect(second.body.nextCursor).toBeNull();
  expect(
    [...first.body.items, ...second.body.items].map(
      (p: { id: string }) => p.id,
    ),
  ).toEqual([...ids].reverse());
});

test("interest is idempotent, seller-only roster, and no self-interest", async () => {
  const postId = (await createPost(await confirmedBooking()).expect(201)).body
    .id;
  await interest(postId, "seller").expect(403);
  await interest(postId, "buyer").expect(204);
  await interest(postId, "buyer").expect(204);
  expect(await db.passInterest.count()).toBe(1);
  expect(await outboxCount("booking.pass-interest-added.v1")).toBe(1);

  const viewed = await http()
    .get(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(200);
  expect(viewed.body).toMatchObject({
    interestCount: 1,
    viewerInterested: true,
  });

  await http()
    .get(`/api/v1/pass-posts/${postId}/interests`)
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(403);
  const roster = await http()
    .get(`/api/v1/pass-posts/${postId}/interests`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(roster.body).toEqual({
    items: [
      {
        userId: "buyer",
        displayName: "Tên buyer",
        createdAt: expect.any(String),
      },
    ],
    nextCursor: null,
  });

  await interest(postId, "buyer", "delete").expect(204);
  await interest(postId, "buyer", "delete").expect(204);
  expect(await db.passInterest.count()).toBe(0);
});

test("seller transfers to an interested receiver: owner moves, post SOLD, audit + outbox", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  await interest(postId, "buyer").expect(204);

  await transfer(postId, "buyer", newKey(), "buyer").expect(403);
  await transfer(postId, "seller").expect(400);
  await transfer(postId, "not-interested").expect(409);
  await transfer(postId, "locked-user").expect(409);
  await http()
    .post(`/api/v1/pass-posts/${postId}/transfer`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .send({ receiverUserId: "buyer" })
    .expect(400);

  const key = newKey();
  const done = await transfer(postId, "buyer", key).expect(200);
  expect(done.body).toEqual({
    transferId: expect.any(String),
    postId,
    bookingId,
    fromUserId: "seller",
    toUserId: "buyer",
    transferredAt: now.toISOString(),
    postStatus: "SOLD",
  });
  const replay = await transfer(postId, "buyer", key).expect(200);
  expect(replay.body.transferId).toBe(done.body.transferId);
  await transfer(postId, "other", key).expect(409);
  await transfer(postId, "buyer").expect(409);

  const booking = await db.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { reservation: true },
  });
  expect(booking).toMatchObject({
    ownerUserId: "buyer",
    ownerUserName: "Tên buyer",
  });
  expect(booking.reservation.userId).toBe("seller");
  expect(
    (await db.passPost.findUniqueOrThrow({ where: { id: postId } })).status,
  ).toBe("SOLD");
  expect(await db.passTransfer.count()).toBe(1);
  expect(await outboxCount("booking.pass-transferred.v1")).toBe(1);
  expect(await outboxCount("booking.pass-closed.v1")).toBe(0);

  const buyerHistory = await http()
    .get("/api/v1/bookings/me")
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(200);
  expect(buyerHistory.body.items.map((b: { id: string }) => b.id)).toEqual([
    bookingId,
  ]);
  expect(buyerHistory.body.items[0].userId).toBe("buyer");
  const sellerHistory = await http()
    .get("/api/v1/bookings/me")
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(sellerHistory.body.total).toBe(0);
  await http()
    .get(`/api/v1/bookings/${bookingId}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(403);

  // Strict No-Cancel still applies to the new owner.
  await http()
    .post(`/api/v1/bookings/${bookingId}/cancel`)
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(403);
  // SOLD cannot be cancelled; interest on a closed post conflicts.
  await http()
    .delete(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(409);
  await interest(postId, "late").expect(409);
  // The old seller lost ownership; the new owner may repost (D5).
  await createPost(bookingId, "seller").expect(403);
  await createPost(bookingId, "buyer").expect(201);

  const relay = app.get(OutboxRelayWorker);
  await relay.flushPending();
  const passEvents = published.filter((e) =>
    e.type.startsWith("booking.pass-"),
  );
  expect(passEvents.map((e) => e.type).sort()).toEqual([
    "booking.pass-created.v1",
    "booking.pass-created.v1",
    "booking.pass-interest-added.v1",
    "booking.pass-transferred.v1",
  ]);
  for (const envelope of passEvents)
    expect({
      type: envelope.type,
      valid: validateDomainEvent(envelope),
    }).toEqual({
      type: envelope.type,
      valid: true,
    });
  expect(
    passEvents.find((e) => e.type === "booking.pass-transferred.v1")?.payload,
  ).toEqual({
    transferId: done.body.transferId,
    postId,
    bookingId,
    fromUserId: "seller",
    toUserId: "buyer",
  });
});

test("two concurrent transfers to different receivers: exactly one succeeds", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  await interest(postId, "buyer-a").expect(204);
  await interest(postId, "buyer-b").expect(204);

  const results = await Promise.all([
    transfer(postId, "buyer-a"),
    transfer(postId, "buyer-b"),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = results.find((r) => r.status === 200)!.body.toUserId;
  expect(
    (await db.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      .ownerUserId,
  ).toBe(winner);
  expect(await db.passTransfer.count()).toBe(1);
  expect(await outboxCount("booking.pass-transferred.v1")).toBe(1);
  const post = await db.passPost.findUniqueOrThrow({ where: { id: postId } });
  expect(post).toMatchObject({ status: "SOLD", version: 2 });
});

test("seller cancels: CANCELLED, replay 204, others 403, repost allowed", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  await http()
    .delete(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(403);
  for (let i = 0; i < 2; i++)
    await http()
      .delete(`/api/v1/pass-posts/${postId}`)
      .set("Authorization", `Bearer ${token("seller")}`)
      .expect(204);
  expect(await outboxCount("booking.pass-closed.v1")).toBe(1);
  const closed = await db.outboxEvent.findFirstOrThrow({
    where: { type: "booking.pass-closed.v1" },
  });
  expect(closed.payload).toEqual({ postId, status: "CANCELLED" });
  await interest(postId, "buyer").expect(409);
  expect(
    (await db.booking.findUniqueOrThrow({ where: { id: bookingId } })).status,
  ).toBe("CONFIRMED");
  await createPost(bookingId).expect(201);
});

test("expiry worker closes posts after the cutoff and blocks late actions", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  now = new Date("2030-01-08T02:00:00.000Z");

  expect(
    (await http().get("/api/v1/pass-posts").expect(200)).body.items,
  ).toEqual([]);
  expect(
    (await http().get(`/api/v1/pass-posts/${postId}`).expect(200)).body.status,
  ).toBe("EXPIRED");
  await createPost(bookingId).expect(409);
  const eligibility = await http()
    .get(`/api/v1/bookings/${bookingId}/pass-eligibility`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(eligibility.body.reasons).toEqual(["BOOKING_STARTED"]);

  const worker = app.get(PassExpiryWorker);
  expect(await worker.run()).toBe(1);
  expect(await worker.run()).toBe(0);
  const post = await db.passPost.findUniqueOrThrow({ where: { id: postId } });
  expect(post).toMatchObject({ status: "EXPIRED", version: 2 });
  const closed = await db.outboxEvent.findMany({
    where: { type: "booking.pass-closed.v1" },
  });
  expect(closed.map((e) => e.payload)).toEqual([{ postId, status: "EXPIRED" }]);
  await http()
    .delete(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(409);
  const mine = await http()
    .get("/api/v1/pass-posts?status=EXPIRED")
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(mine.body.items.map((p: { id: string }) => p.id)).toEqual([postId]);
});

test("transfer of a post past its cutoff expires it and returns 409", async () => {
  const postId = (await createPost(await confirmedBooking()).expect(201)).body
    .id;
  await interest(postId, "buyer").expect(204);
  now = new Date("2030-01-08T02:30:00.000Z");
  await transfer(postId, "buyer").expect(409);
  expect(
    (await db.passPost.findUniqueOrThrow({ where: { id: postId } })).status,
  ).toBe("EXPIRED");
  expect(await outboxCount("booking.pass-closed.v1")).toBe(1);
  expect(await db.passTransfer.count()).toBe(0);
});

test("internal pass-post read requires the booking:pass-posts:read M2M scope", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  const url = `/internal/booking/pass-posts/${postId}`;
  await http().get(url).expect(401);
  await http().get(url).auth(token("seller"), { type: "bearer" }).expect(401);
  await http()
    .get(url)
    .auth(
      signM2m("badminton-booking-core-api", "booking:centers:ownership:read"),
      { type: "bearer" },
    )
    .expect(403);
  const ok = await http()
    .get(url)
    .auth(signM2m("badminton-booking-core-api", "booking:pass-posts:read"), {
      type: "bearer",
    })
    .expect(200);
  expect(ok.body).toEqual({
    id: postId,
    bookingId,
    sellerUserId: "seller",
    status: "ACTIVE",
    expiresAt: "2030-01-08T02:00:00.000Z",
  });
  await http()
    .get("/internal/booking/pass-posts/33333333-3333-4333-8333-333333333333")
    .auth(signM2m("badminton-booking-core-api", "booking:pass-posts:read"), {
      type: "bearer",
    })
    .expect(404);
});

function edit(postId: string, body: Record<string, unknown>, user = "seller") {
  return http()
    .patch(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token(user)}`)
    .send(body);
}

test("seller edits price/description of an ACTIVE post; others and closed posts are refused", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  const outboxBefore = await db.outboxEvent.count();

  await http()
    .patch(`/api/v1/pass-posts/${postId}`)
    .send({ resalePrice: 1 })
    .expect(401);
  await edit(postId, { resalePrice: 60000 }, "buyer").expect(403);
  await edit(postId, {}).expect(400);
  await edit(postId, { resalePrice: -1 }).expect(400);
  await edit(postId, { resalePrice: 1.5 }).expect(400);
  await edit(postId, { resalePrice: Number.MAX_SAFE_INTEGER + 1 }).expect(400);
  await edit(postId, { description: "x".repeat(2001) }).expect(400);
  await edit(postId, { resalePrice: 1, status: "SOLD" }).expect(400);
  await edit("33333333-3333-4333-8333-333333333333", { resalePrice: 1 }).expect(
    404,
  );

  const changed = await edit(postId, {
    resalePrice: 60000,
    description: "  Giảm giá  ",
  }).expect(200);
  expect(changed.body).toMatchObject({
    id: postId,
    resalePrice: 60000,
    description: "Giảm giá",
    status: "ACTIVE",
    version: 2,
  });
  // Only description: price kept. Blank description clears it.
  const cleared = await edit(postId, { description: "   " }).expect(200);
  expect(cleared.body.resalePrice).toBe(60000);
  expect(cleared.body.description).toBeUndefined();
  expect(cleared.body.version).toBe(3);
  // Same values: no version bump.
  const same = await edit(postId, { resalePrice: 60000 }).expect(200);
  expect(same.body.version).toBe(3);
  // No domain event type exists for edits.
  expect(await db.outboxEvent.count()).toBe(outboxBefore);

  await http()
    .delete(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(204);
  await edit(postId, { resalePrice: 50000 }).expect(409);

  const second = (await createPost(bookingId).expect(201)).body.id;
  await interest(second, "buyer").expect(204);
  await transfer(second, "buyer").expect(200);
  await edit(second, { resalePrice: 50000 }).expect(409);
  expect(
    (await db.passPost.findUniqueOrThrow({ where: { id: second } }))
      .resalePrice,
  ).toBe(70000);
});

test("editing a post past its cutoff expires it and returns 409", async () => {
  const bookingId = await confirmedBooking();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  now = new Date("2030-01-08T02:00:00.000Z");
  await edit(postId, { resalePrice: 10000 }).expect(409);
  const post = await db.passPost.findUniqueOrThrow({ where: { id: postId } });
  expect(post).toMatchObject({ status: "EXPIRED", resalePrice: 70000 });
  expect(await outboxCount("booking.pass-closed.v1")).toBe(1);
});

test("edit racing a transfer: serialised, never lost or applied to a SOLD post", async () => {
  for (let round = 0; round < 5; round++) {
    const bookingId = await confirmedBooking("seller", [600 + round * 60]);
    const postId = (await createPost(bookingId).expect(201)).body.id;
    await interest(postId, "buyer").expect(204);
    const [edited, sold] = await Promise.all([
      edit(postId, { resalePrice: 10000 + round }),
      transfer(postId, "buyer"),
    ]);
    expect(sold.status).toBe(200);
    expect([200, 409]).toContain(edited.status);
    const post = await db.passPost.findUniqueOrThrow({ where: { id: postId } });
    expect(post.status).toBe("SOLD");
    if (edited.status === 200) {
      // The edit committed first; the transfer then sold the edited post.
      expect(post).toMatchObject({ resalePrice: 10000 + round, version: 3 });
    } else {
      expect(post).toMatchObject({ resalePrice: 70000, version: 2 });
    }
    expect(
      (await db.booking.findUniqueOrThrow({ where: { id: bookingId } }))
        .ownerUserId,
    ).toBe("buyer");
  }
});

test("owner booking view shows their latest pass post; buyer and managers do not get the seller's", async () => {
  const bookingId = await confirmedBooking();
  const mine = async (user: string) =>
    (
      await http()
        .get("/api/v1/bookings/me")
        .set("Authorization", `Bearer ${token(user)}`)
        .expect(200)
    ).body.items.find((b: { id: string }) => b.id === bookingId);

  expect((await mine("seller")).passPost).toBeNull();
  const postId = (await createPost(bookingId).expect(201)).body.id;
  await interest(postId, "buyer").expect(204);
  await interest(postId, "buyer-2").expect(204);
  expect((await mine("seller")).passPost).toEqual({
    id: postId,
    status: "ACTIVE",
    resalePrice: 70000,
    interestCount: 2,
  });
  const detail = await http()
    .get(`/api/v1/bookings/${bookingId}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(detail.body.passPost.id).toBe(postId);
  const managed = await http()
    .get(`/api/v1/bookings/${bookingId}`)
    .set("Authorization", `Bearer ${token("manager", "center_manager")}`)
    .expect(200);
  expect(managed.body.passPost).toBeUndefined();

  // Past the cutoff before the worker runs: reported EXPIRED.
  const realNow = now;
  now = new Date("2030-01-08T02:00:00.000Z");
  expect((await mine("seller")).passPost.status).toBe("EXPIRED");
  now = realNow;

  await http()
    .delete(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(204);
  expect((await mine("seller")).passPost).toMatchObject({
    id: postId,
    status: "CANCELLED",
  });

  const again = (await createPost(bookingId).expect(201)).body.id;
  expect((await mine("seller")).passPost).toMatchObject({
    id: again,
    status: "ACTIVE",
    interestCount: 0,
  });
  await interest(again, "buyer").expect(204);
  await transfer(again, "buyer").expect(200);
  // Seller no longer owns it; the buyer sees the booking without the seller's post.
  expect(await mine("seller")).toBeUndefined();
  const bought = await mine("buyer");
  expect(bought.passPost).toBeNull();
  expect(bought.pendingPayment).toBeNull();
  // The seller still finds the sold listing under their posts.
  const sold = await http()
    .get("/api/v1/pass-posts?mine=true&status=SOLD")
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(sold.body.items.map((p: { id: string }) => p.id)).toEqual([again]);
});

test("resalePrice is capped at the int4 column range; null fields are 400", async () => {
  const bookingId = await confirmedBooking();
  await createPost(bookingId, "seller", newKey(), {
    resalePrice: 2147483648,
  }).expect(400);
  await createPost(bookingId, "seller", newKey(), {
    resalePrice: null,
  }).expect(400);
  await createPost(bookingId, "seller", newKey(), {
    description: null,
  }).expect(400);
  const postId = (
    await createPost(bookingId, "seller", newKey(), {
      resalePrice: 2147483647,
    }).expect(201)
  ).body.id;
  await edit(postId, { resalePrice: 2147483648 }).expect(400);
  await edit(postId, { resalePrice: null }).expect(400);
  await edit(postId, { description: null }).expect(400);
  await edit(postId, { resalePrice: 2147483647, description: null }).expect(
    400,
  );
  const ok = await edit(postId, { resalePrice: 2147483646 }).expect(200);
  expect(ok.body.resalePrice).toBe(2147483646);
});

test("removing interest from a SOLD or CANCELLED post is 409 like adding", async () => {
  const sold = (await createPost(await confirmedBooking()).expect(201)).body.id;
  await interest(sold, "buyer").expect(204);
  await interest(sold, "watcher").expect(204);
  await transfer(sold, "buyer").expect(200);
  await interest(sold, "watcher", "delete").expect(409);
  await interest(sold, "watcher").expect(409);

  const cancelled = (
    await createPost(await confirmedBooking("seller", [720])).expect(201)
  ).body.id;
  await interest(cancelled, "watcher").expect(204);
  await http()
    .delete(`/api/v1/pass-posts/${cancelled}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(204);
  await interest(cancelled, "watcher", "delete").expect(409);
  // The roster of a closed post is kept as it was.
  expect(await db.passInterest.count({ where: { postId: cancelled } })).toBe(1);
  await interest(
    "33333333-3333-4333-8333-333333333333",
    "watcher",
    "delete",
  ).expect(404);
});

test("interest toggled off and on announces only the first time", async () => {
  const postId = (await createPost(await confirmedBooking()).expect(201)).body
    .id;
  await interest(postId, "buyer").expect(204);
  await interest(postId, "buyer", "delete").expect(204);
  await interest(postId, "buyer").expect(204);
  await interest(postId, "buyer", "delete").expect(204);
  await interest(postId, "buyer").expect(204);
  expect(await db.passInterest.count({ where: { postId } })).toBe(1);
  expect(await outboxCount("booking.pass-interest-added.v1")).toBe(1);
  const viewed = await http()
    .get(`/api/v1/pass-posts/${postId}`)
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(200);
  expect(viewed.body).toMatchObject({
    interestCount: 1,
    viewerInterested: true,
  });
  // Another person still announces their first interest.
  await interest(postId, "other").expect(204);
  expect(await outboxCount("booking.pass-interest-added.v1")).toBe(2);
});
