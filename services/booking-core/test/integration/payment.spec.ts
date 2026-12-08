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
import { PaymentExpiryWorker } from "../../src/modules/payments/payment-expiry.worker";
import { PAYMENT_PROVIDER } from "../../src/modules/payments/payment-provider";
import { FakePaymentProvider } from "../support/fake-payment-provider";

const centerId = "11111111-1111-4111-8111-111111111111",
  courtId = "22222222-2222-4222-8222-222222222221";
let app: INestApplication,
  db: PrismaService,
  container: StartedPostgreSqlContainer | undefined;
let now = new Date("2030-01-07T10:00:00Z");
const provider = new FakePaymentProvider();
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
const RECONCILIATION = "booking.payment-reconciliation.v1";
const SUCCEEDED = "booking.payment-succeeded.v1";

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
const newKey = () => `pay-key-${String(++keySeq).padStart(6, "0")}`;

async function confirmedBooking(user = "payer", slots = [600]) {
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
  return booking.body as { id: string; totalPrice: number };
}
function checkout(
  bookingId: string,
  user = "payer",
  key: string | null = newKey(),
) {
  const req = http()
    .post("/api/v1/payments/checkout")
    .set("Authorization", `Bearer ${token(user)}`);
  if (key) req.set("Idempotency-Key", key);
  return req.send({ bookingId });
}
const webhook = (body: unknown) =>
  http()
    .post("/api/v1/payments/payos/webhook")
    .send(body as object);
async function orderCodeOf(attemptId: string) {
  return Number(
    (await db.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } }))
      .providerOrderCode,
  );
}
async function paidWebhook(
  attemptId: string,
  amount = 80000,
  reference = "FT0001",
) {
  const orderCode = await orderCodeOf(attemptId);
  return provider.signedWebhook({
    orderCode,
    amount,
    reference,
    paymentLinkId: `link-${orderCode}`,
  });
}
const attemptStatus = async (id: string) =>
  (await db.paymentAttempt.findUniqueOrThrow({ where: { id } })).status;
const bookingPayment = async (id: string) =>
  (await db.booking.findUniqueOrThrow({ where: { id } })).paymentStatus;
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
        // Accounts named *manager / *admin act as centre managers / super
        // admins in these tests.
        role: userId.endsWith("manager")
          ? "center_manager"
          : userId.endsWith("admin")
            ? "super_admin"
            : "user",
        isActive: true,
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
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(provider)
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
  provider.created.length = 0;
  provider.failNext = false;
  provider.disabled = false;
  provider.takenTimes = 0;
  provider.rejected.length = 0;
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

test("checkout charges the server amount, owner only, idempotent", async () => {
  const booking = await confirmedBooking();
  expect(booking.totalPrice).toBe(80000);

  await checkout(booking.id, "stranger").expect(403);
  await checkout(booking.id, "payer", null).expect(400);
  await http()
    .post("/api/v1/payments/checkout")
    .set("Authorization", `Bearer ${token("payer")}`)
    .set("Idempotency-Key", newKey())
    .send({ bookingId: booking.id, amount: 1 })
    .expect(400);
  await http()
    .post("/api/v1/payments/checkout")
    .set("Idempotency-Key", newKey())
    .send({ bookingId: booking.id })
    .expect(401);
  await checkout("33333333-3333-4333-8333-333333333333").expect(404);

  const key = newKey();
  const created = await checkout(booking.id, "payer", key).expect(201);
  expect(created.body).toEqual({
    paymentAttemptId: expect.any(String),
    bookingId: booking.id,
    checkoutUrl: expect.stringMatching(
      /^https:\/\/pay\.payos\.test\/web\/\d+$/,
    ),
    amount: 80000,
    currency: "VND",
    status: "PENDING",
    expiresAt: "2030-01-07T10:15:00.000Z",
  });
  expect(provider.created).toHaveLength(1);
  expect(provider.created[0]).toMatchObject({
    amount: 80000,
    expiresAt: new Date("2030-01-07T10:15:00Z"),
  });
  expect(provider.created[0].description.length).toBeLessThanOrEqual(25);

  const replay = await checkout(booking.id, "payer", key).expect(201);
  expect(replay.body).toEqual(created.body);
  const otherKey = await checkout(booking.id, "payer").expect(201);
  expect(otherKey.body.paymentAttemptId).toBe(created.body.paymentAttemptId);
  expect(provider.created).toHaveLength(1);
  const other = await confirmedBooking("payer", [720]);
  await checkout(other.id, "payer", key).expect(409);

  const id = created.body.paymentAttemptId;
  const status = await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(status.body).toEqual({
    paymentAttemptId: id,
    bookingId: booking.id,
    amount: 80000,
    currency: "VND",
    status: "PENDING",
    expiresAt: "2030-01-07T10:15:00.000Z",
    booking: {
      id: booking.id,
      centerName: expect.any(String),
      date: "2030-01-08",
      courts: [{ name: expect.any(String), slots: [600] }],
      amount: 80000,
    },
  });
  await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("stranger")}`)
    .expect(404);
  await http().get(`/api/v1/payments/${id}`).expect(401);

  const bookingView = await http()
    .get(`/api/v1/bookings/${booking.id}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(bookingView.body.paymentStatus).toBe("UNPAID");
  expect(bookingView.body.status).toBe("CONFIRMED");
});

test("PayOS webhook sent twice (and concurrently) settles exactly once", async () => {
  const booking = await confirmedBooking();
  const id = (await checkout(booking.id).expect(201)).body.paymentAttemptId;
  const body = await paidWebhook(id);

  const first = await webhook(body).expect(200);
  expect(first.body).toEqual({ received: true, status: "SUCCEEDED" });
  await webhook(body).expect(200);
  await Promise.all([webhook(body).expect(200), webhook(body).expect(200)]);

  expect(await attemptStatus(id)).toBe("SUCCEEDED");
  expect(await bookingPayment(booking.id)).toBe("PAID");
  expect(await db.paymentProviderEvent.count()).toBe(1);
  expect(await outboxCount(RECONCILIATION)).toBe(0);
  expect(await outboxCount(SUCCEEDED)).toBe(1);
  await app.get(OutboxRelayWorker).flushPending();
  const succeeded = published.filter((e) => e.type === SUCCEEDED);
  expect(succeeded).toHaveLength(1);
  expect(validateDomainEvent(succeeded[0])).toBe(true);
  const paidAt = (
    await db.booking.findUniqueOrThrow({ where: { id: booking.id } })
  ).paidAt;
  expect(succeeded[0]).toMatchObject({
    aggregateId: id,
    schemaVersion: 1,
    producer: "booking-core",
    payload: {
      paymentAttemptId: id,
      bookingId: booking.id,
      userId: "payer",
      amount: 80000,
      currency: "VND",
      paidAt: paidAt?.toISOString(),
    },
  });
  // A later replay of the same webhook does not announce the payment again.
  await webhook(body).expect(200);
  await app.get(OutboxRelayWorker).flushPending();
  expect(published.filter((e) => e.type === SUCCEEDED)).toHaveLength(1);
  expect(await outboxCount(SUCCEEDED)).toBe(1);
  const view = await http()
    .get(`/api/v1/bookings/${booking.id}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(view.body.paymentStatus).toBe("PAID");
  // Paid bookings cannot start another checkout; booking state is unchanged.
  await checkout(booking.id).expect(409);
  expect(view.body.status).toBe("CONFIRMED");
});

test("concurrent distinct webhooks for one attempt mark the booking paid once", async () => {
  const booking = await confirmedBooking();
  const id = (await checkout(booking.id).expect(201)).body.paymentAttemptId;
  const [a, b] = await Promise.all([
    paidWebhook(id, 80000, "FT-A"),
    paidWebhook(id, 80000, "FT-B"),
  ]);
  await Promise.all([webhook(a).expect(200), webhook(b).expect(200)]);
  expect(await attemptStatus(id)).toBe("SUCCEEDED");
  expect(await db.paymentProviderEvent.count()).toBe(2);
  // The second transaction is extra money and goes to reconciliation.
  expect(await outboxCount(RECONCILIATION)).toBe(1);
  expect(await outboxCount(SUCCEEDED)).toBe(1);
});

test("bad signatures are rejected; signed unknown orders are acknowledged", async () => {
  const booking = await confirmedBooking();
  const id = (await checkout(booking.id).expect(201)).body.paymentAttemptId;
  const body = await paidWebhook(id);
  await webhook({ ...body, signature: "f".repeat(64) }).expect(400);
  await webhook({ ...body, data: { ...body.data, amount: 1 } }).expect(400);
  await webhook({ hello: "world" }).expect(400);
  expect(await attemptStatus(id)).toBe("PENDING");
  expect(await bookingPayment(booking.id)).toBe("UNPAID");

  const unknown = await provider.signedWebhook({
    orderCode: 123,
    amount: 3000,
  });
  const ack = await webhook(unknown).expect(200);
  expect(ack.body).toEqual({ received: true, ignored: true });
  expect(await db.paymentProviderEvent.count()).toBe(0);
});

test("late webhook after expiry and amount mismatch go to reconciliation", async () => {
  const late = await confirmedBooking();
  const lateId = (await checkout(late.id).expect(201)).body.paymentAttemptId;
  now = new Date("2030-01-07T10:15:00Z");
  const status = await http()
    .get(`/api/v1/payments/${lateId}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(status.body.status).toBe("EXPIRED");
  expect(await app.get(PaymentExpiryWorker).run()).toBe(1);
  expect(await attemptStatus(lateId)).toBe("EXPIRED");
  await webhook(await paidWebhook(lateId)).expect(200);
  expect(await attemptStatus(lateId)).toBe("REQUIRES_RECONCILIATION");
  expect(await bookingPayment(late.id)).toBe("UNPAID");

  now = new Date("2030-01-07T11:00:00Z");
  const mismatch = await confirmedBooking("payer", [720]);
  const mismatchId = (await checkout(mismatch.id).expect(201)).body
    .paymentAttemptId;
  await webhook(await paidWebhook(mismatchId, 1000, "FT-SHORT")).expect(200);
  expect(await attemptStatus(mismatchId)).toBe("REQUIRES_RECONCILIATION");
  expect(await bookingPayment(mismatch.id)).toBe("UNPAID");

  // A new attempt can still be opened for the unpaid booking.
  const retry = await checkout(late.id).expect(201);
  expect(retry.body.paymentAttemptId).not.toBe(lateId);
  expect(await outboxCount(SUCCEEDED)).toBe(0);

  await app.get(OutboxRelayWorker).flushPending();
  const events = published.filter((e) => e.type === RECONCILIATION);
  expect(events).toHaveLength(2);
  for (const envelope of events) {
    expect(validateDomainEvent(envelope)).toBe(true);
    expect(envelope).toMatchObject({
      schemaVersion: 1,
      producer: "booking-core",
    });
  }
  expect(events.map((e) => e.payload)).toEqual(
    expect.arrayContaining([
      {
        paymentAttemptId: lateId,
        bookingId: late.id,
        userId: "payer",
        amount: 80000,
        reason: "Payment received after the checkout attempt expired",
      },
      {
        paymentAttemptId: mismatchId,
        bookingId: mismatch.id,
        userId: "payer",
        amount: 1000,
        reason: "Amount mismatch: expected 80000 VND, received 1000 VND",
      },
    ]),
  );
});

test("internal verified-events requires M2M scope and shares the idempotent path", async () => {
  const booking = await confirmedBooking();
  const id = (await checkout(booking.id).expect(201)).body.paymentAttemptId;
  const orderCode = String(await orderCodeOf(id));
  const event = {
    providerEventId: "evt-0001",
    providerOrderCode: orderCode,
    paymentAttemptId: id,
    amount: 80000,
    currency: "VND",
    result: "SUCCEEDED",
    occurredAt: "2030-01-07T10:01:00Z",
  };
  const url = "/internal/booking/payments/verified-events";
  const m2m = (scope = "booking:payments:write") =>
    signM2m("badminton-booking-core-api", scope);

  await http().post(url).send(event).expect(401);
  await http()
    .post(url)
    .auth(token("payer"), { type: "bearer" })
    .send(event)
    .expect(401);
  await http()
    .post(url)
    .auth(m2m("booking:pass-posts:read"), { type: "bearer" })
    .send(event)
    .expect(403);
  await http()
    .post(url)
    .auth(m2m(), { type: "bearer" })
    .send({ ...event, extra: true })
    .expect(400);
  await http()
    .post(url)
    .auth(m2m(), { type: "bearer" })
    .send({ ...event, providerOrderCode: "999999999" })
    .expect(409);
  await http()
    .post(url)
    .auth(m2m(), { type: "bearer" })
    .send({
      ...event,
      paymentAttemptId: "33333333-3333-4333-8333-333333333333",
    })
    .expect(404);

  const ok = await http()
    .post(url)
    .auth(m2m(), { type: "bearer" })
    .send(event)
    .expect(200);
  expect(ok.body).toEqual({
    paymentAttemptId: id,
    bookingId: booking.id,
    amount: 80000,
    currency: "VND",
    status: "SUCCEEDED",
    expiresAt: expect.any(String),
  });
  const again = await http()
    .post(url)
    .auth(m2m(), { type: "bearer" })
    .send(event)
    .expect(200);
  expect(again.body).toEqual(ok.body);
  await http()
    .post(url)
    .auth(m2m(), { type: "bearer" })
    .send({ ...event, amount: 1 })
    .expect(409);
  expect(await db.paymentProviderEvent.count()).toBe(1);
  expect(await bookingPayment(booking.id)).toBe("PAID");
  expect(await outboxCount(SUCCEEDED)).toBe(1);
});

test("order codes do not depend on the database sequence alone", async () => {
  const booking = await confirmedBooking();
  const created = await checkout(booking.id).expect(201);
  const code = await orderCodeOf(created.body.paymentAttemptId);
  // epochSeconds * 1000 + (sequence % 1000): a fresh database does not
  // restart at 100001 and collide with codes another stack already used.
  expect(code).toBeGreaterThan(1_000_000_000_000);
  expect(Number.isSafeInteger(code)).toBe(true);
  expect(provider.created[0].description.length).toBeLessThanOrEqual(25);
});

test("an order code PayOS already knows is replaced and retried", async () => {
  const booking = await confirmedBooking();
  provider.takenTimes = 2;
  const created = await checkout(booking.id).expect(201);
  expect(provider.rejected).toHaveLength(2);
  expect(provider.created).toHaveLength(1);
  const code = await orderCodeOf(created.body.paymentAttemptId);
  expect(provider.rejected).not.toContain(code);
  expect(provider.created[0].orderCode).toBe(code);
  expect(provider.created[0].description).toBe(`DATSAN ${code}`);
  expect(
    await db.paymentAttempt.count({ where: { bookingId: booking.id } }),
  ).toBe(1);

  // Every candidate taken: give up with 503 and free the key.
  const other = await confirmedBooking("payer", [720]);
  provider.takenTimes = 10;
  await checkout(other.id).expect(503);
  const failed = await db.paymentAttempt.findFirstOrThrow({
    where: { bookingId: other.id },
  });
  expect(failed.status).toBe("FAILED");
  expect(failed.idempotencyKey).toBeNull();
});

test("provider unavailable answers 503 and the same key can retry", async () => {
  const booking = await confirmedBooking();
  provider.disabled = true;
  await checkout(booking.id).expect(503);
  provider.disabled = false;

  const key = newKey();
  provider.failNext = true;
  await checkout(booking.id, "payer", key).expect(503);
  const failed = await db.paymentAttempt.findFirstOrThrow({
    where: { bookingId: booking.id },
  });
  expect(failed.status).toBe("FAILED");
  expect(failed.idempotencyKey).toBeNull();
  const retry = await checkout(booking.id, "payer", key).expect(201);
  expect(retry.body.paymentAttemptId).not.toBe(failed.id);

  // A booking that already started cannot be paid online.
  now = new Date("2030-01-08T03:00:00Z");
  await checkout(booking.id).expect(409);
});

const contract = JSON.parse(
  readFileSync(path.resolve("../../contracts/booking/openapi.json"), "utf8"),
);
const contractAjv = new Ajv2020({ strict: false });
formats(contractAjv);
contractAjv.addSchema({
  $id: "booking-openapi",
  components: contract.components,
});
const validatePaymentStatus = contractAjv.getSchema(
  "booking-openapi#/components/schemas/PaymentStatus",
)!;

test("payment status: expiresAt for everyone allowed, order detail only for payer/owner", async () => {
  const booking = await confirmedBooking("payer", [600, 660]);
  const created = await checkout(booking.id).expect(201);
  const id = created.body.paymentAttemptId;

  const own = await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(own.body.expiresAt).toBe(created.body.expiresAt);
  expect(own.body.booking).toEqual({
    id: booking.id,
    centerName: "Test Center",
    date: "2030-01-08",
    courts: [{ name: "Court 1", slots: [600, 660] }],
    amount: booking.totalPrice,
  });
  expect(validatePaymentStatus(own.body)).toBe(true);

  const manager = await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("manager", "center_manager")}`)
    .expect(200);
  expect(manager.body.booking).toBeUndefined();
  expect(manager.body.expiresAt).toBe(created.body.expiresAt);
  expect(validatePaymentStatus(manager.body)).toBe(true);
  await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("other-manager", "center_manager")}`)
    .expect(404);

  // Past expiresAt the read reports EXPIRED with the same deadline.
  now = new Date(Date.parse(created.body.expiresAt) + 1000);
  const expired = await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(expired.body).toMatchObject({
    status: "EXPIRED",
    expiresAt: created.body.expiresAt,
  });
});

test("owner booking view carries the resumable pendingPayment, others do not", async () => {
  const booking = await confirmedBooking();
  const mine = () =>
    http()
      .get("/api/v1/bookings/me")
      .set("Authorization", `Bearer ${token("payer")}`)
      .expect(200);
  expect((await mine()).body.items[0].pendingPayment).toBeNull();

  const created = await checkout(booking.id).expect(201);
  const pending = {
    paymentAttemptId: created.body.paymentAttemptId,
    expiresAt: created.body.expiresAt,
    checkoutUrl: created.body.checkoutUrl,
  };
  expect((await mine()).body.items[0].pendingPayment).toEqual(pending);
  const detail = await http()
    .get(`/api/v1/bookings/${booking.id}`)
    .set("Authorization", `Bearer ${token("payer")}`)
    .expect(200);
  expect(detail.body.pendingPayment).toEqual(pending);

  // Managers see the booking without the owner's payment link.
  const managed = await http()
    .get(`/api/v1/bookings/${booking.id}`)
    .set("Authorization", `Bearer ${token("manager", "center_manager")}`)
    .expect(200);
  expect(managed.body.pendingPayment).toBeUndefined();
  expect(managed.body.passPost).toBeUndefined();
  const centre = await http()
    .get(`/api/v1/centers/${centerId}/bookings`)
    .set("Authorization", `Bearer ${token("manager", "center_manager")}`)
    .expect(200);
  expect(centre.body.items[0].pendingPayment).toBeUndefined();

  // Expired link: no longer offered, the UI creates a new one.
  now = new Date(Date.parse(created.body.expiresAt));
  expect((await mine()).body.items[0].pendingPayment).toBeNull();

  // Paid booking: never offered either.
  now = new Date("2030-01-07T10:00:00Z");
  const fresh = await checkout(booking.id).expect(201);
  expect((await mine()).body.items[0].pendingPayment.paymentAttemptId).toBe(
    fresh.body.paymentAttemptId,
  );
  await webhook(await paidWebhook(fresh.body.paymentAttemptId)).expect(200);
  const paid = (await mine()).body.items[0];
  expect(paid.paymentStatus).toBe("PAID");
  expect(paid.pendingPayment).toBeNull();
});

test("webhook result comes from the signed data.code, not the unsigned envelope", async () => {
  const booking = await confirmedBooking();
  const id = (await checkout(booking.id).expect(201)).body.paymentAttemptId;
  const signed = await paidWebhook(id);
  // Top-level code/success are outside the signature and are ignored.
  await webhook({ ...signed, code: "01", success: false, desc: "x" }).expect(
    200,
  );
  expect(await attemptStatus(id)).toBe("SUCCEEDED");
  expect(await bookingPayment(booking.id)).toBe("PAID");

  // A replay of the same transaction with different signed content keeps the
  // first outcome and is logged as a conflict.
  const warn = jest.spyOn(app.get(Telemetry).logger, "warn");
  try {
    const orderCode = await orderCodeOf(id);
    const changed = await provider.signedWebhook({
      orderCode,
      amount: 80000,
      reference: "FT0001",
      paymentLinkId: `link-${orderCode}`,
      code: "07",
    });
    await webhook(changed).expect(200);
    expect(await attemptStatus(id)).toBe("SUCCEEDED");
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ paymentAttemptId: id }),
      "payment.webhook.conflict",
    );
  } finally {
    warn.mockRestore();
  }

  // Signed data.code other than "00" is a failed payment even if the
  // envelope claims success.
  const other = await confirmedBooking("payer", [720]);
  const otherId = (await checkout(other.id).expect(201)).body.paymentAttemptId;
  const oc = await orderCodeOf(otherId);
  await webhook(
    await provider.signedWebhook(
      { orderCode: oc, amount: 80000, reference: "FT-F", code: "07" },
      { code: "00", success: true },
    ),
  ).expect(200);
  expect(await attemptStatus(otherId)).toBe("FAILED");
  expect(await bookingPayment(other.id)).toBe("UNPAID");
});

test("transfer expires the seller's open payment link; a late payment is reconciled", async () => {
  const booking = await confirmedBooking("seller");
  const sellerAttempt = (await checkout(booking.id, "seller").expect(201)).body
    .paymentAttemptId;
  const postId = (
    await http()
      .post("/api/v1/pass-posts")
      .set("Authorization", `Bearer ${token("seller")}`)
      .set("Idempotency-Key", newKey())
      .send({ bookingId: booking.id, resalePrice: 70000 })
      .expect(201)
  ).body.id;
  await http()
    .put(`/api/v1/pass-posts/${postId}/interest`)
    .set("Authorization", `Bearer ${token("buyer")}`)
    .expect(204);
  await http()
    .post(`/api/v1/pass-posts/${postId}/transfer`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .set("Idempotency-Key", newKey())
    .send({ receiverUserId: "buyer" })
    .expect(200);
  expect(await attemptStatus(sellerAttempt)).toBe("EXPIRED");

  // The seller's history no longer offers the link.
  const sellerHistory = await http()
    .get("/api/v1/bookings/me")
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200);
  expect(
    sellerHistory.body.items.filter(
      (item: { id: string; pendingPayment?: unknown }) =>
        item.id === booking.id && item.pendingPayment,
    ),
  ).toHaveLength(0);
  await http()
    .get(`/api/v1/payments/${sellerAttempt}`)
    .set("Authorization", `Bearer ${token("seller")}`)
    .expect(200)
    .expect((res) => expect(res.body.status).toBe("EXPIRED"));

  // The new owner can check out right away.
  const buyerAttempt = (await checkout(booking.id, "buyer").expect(201)).body
    .paymentAttemptId;

  // The seller's old link is paid late: reconciliation, booking untouched,
  // nothing announced to the seller.
  await webhook(await paidWebhook(sellerAttempt)).expect(200);
  expect(await attemptStatus(sellerAttempt)).toBe("REQUIRES_RECONCILIATION");
  expect(await bookingPayment(booking.id)).toBe("UNPAID");
  expect(await outboxCount(SUCCEEDED)).toBe(0);
  expect(await outboxCount(RECONCILIATION)).toBe(1);

  // The new owner's payment still goes through and is announced to them.
  await webhook(await paidWebhook(buyerAttempt, 80000, "FT-BUYER")).expect(200);
  expect(await bookingPayment(booking.id)).toBe("PAID");
  await app.get(OutboxRelayWorker).flushPending();
  const succeeded = published.filter((e) => e.type === SUCCEEDED);
  expect(succeeded.map((e) => e.payload)).toEqual([
    expect.objectContaining({
      paymentAttemptId: buyerAttempt,
      userId: "buyer",
    }),
  ]);
});

test("payment status of someone else's attempt is 404, not 403", async () => {
  const booking = await confirmedBooking();
  const id = (await checkout(booking.id).expect(201)).body.paymentAttemptId;
  for (const [user, role] of [
    ["stranger", "user"],
    ["other-manager", "center_manager"],
  ]) {
    const res = await http()
      .get(`/api/v1/payments/${id}`)
      .set("Authorization", `Bearer ${token(user, role)}`)
      .expect(404);
    expect(res.body.message).toBe("Không tìm thấy phiên thanh toán");
  }
  await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("manager", "center_manager")}`)
    .expect(200);
  await http()
    .get(`/api/v1/payments/${id}`)
    .set("Authorization", `Bearer ${token("root-admin", "super_admin")}`)
    .expect(200);
});

test("malformed and oversized bodies answer 400/413 with no parser details", async () => {
  const bad = await http()
    .post("/api/v1/payments/payos/webhook")
    .set("Content-Type", "application/json")
    .send("{not json")
    .expect(400);
  expect(bad.body.message).toBe("Nội dung yêu cầu không phải JSON hợp lệ");
  expect(JSON.stringify(bad.body)).not.toMatch(/Unexpected|JSON at position/);

  const huge = JSON.stringify({ data: "x".repeat(200_000) });
  const tooLarge = await http()
    .post("/api/v1/payments/payos/webhook")
    .set("Content-Type", "application/json")
    .send(huge)
    .expect(413);
  expect(tooLarge.body.message).toBe("Nội dung yêu cầu quá lớn");
  await http()
    .post("/api/v1/reservations")
    .set("Authorization", `Bearer ${token("payer")}`)
    .set("Idempotency-Key", newKey())
    .set("Content-Type", "application/json")
    .send(huge)
    .expect(413);
  await http()
    .post("/api/v1/reservations")
    .set("Authorization", `Bearer ${token("payer")}`)
    .set("Idempotency-Key", newKey())
    .set("Content-Type", "application/json")
    .send("[")
    .expect(400);
});
