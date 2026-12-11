import { jwksUrl, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";

const config = {
  coreUrl: "http://core:3000",
  socialUrl: "http://social:3004",
  notificationUrl: "http://notification:3006",
  storageUrl: "http://storage:3007",
  identityJwksUrl: jwksUrl,
  issuer: "badminton-identity",
  audience: "badminton-system",
  origins: [],
  metricsToken: "monitor",
  timeout: 100,
  socialTimeout: 100,
  notificationTimeout: 100,
  storageTimeout: 100,
};

const uuid = "11111111-1111-4111-8111-111111111111";
const uuid2 = "22222222-2222-4222-8222-222222222222";

const bearer = (role = "center_manager") =>
  "Bearer " +
  signUser(
    { authVersion: 0, sub: "manager-1", role },
    {
      issuer: config.issuer,
      audience: config.audience,
      expiresIn: "1h",
    },
  );

function upstream(response: () => Response = () => Response.json({ ok: true })) {
  return vi.fn<typeof fetch>(async () => response());
}

describe("Alobo Wave 1 /api/booking/* proxy routes", () => {
  it("requires authentication on all new Wave 1 booking/counter/payment routes", async () => {
    const transport = upstream();
    const app = createApp(config, transport);

    await request(app).get(`/api/booking/centers/${uuid}/payment-config`).expect(401);
    await request(app).put(`/api/booking/centers/${uuid}/payment-config`).send({}).expect(401);
    await request(app).post(`/api/booking/centers/${uuid}/court-blocks`).send({}).expect(401);
    await request(app).post("/api/booking/bookings/counter").send({}).expect(401);
    await request(app).post(`/api/booking/bookings/${uuid}/check-in`).send({}).expect(401);
    await request(app).post(`/api/booking/payments/${uuid}/reconcile`).send({}).expect(401);
    expect(transport).not.toHaveBeenCalled();
  });

  it("forwards counter, payment-config, court-blocks, lifecycle and reconcile requests to Core /api/v1/*", async () => {
    const auth = bearer("center_manager");
    const calls: Array<{ url: string; method?: string; headers: Record<string, string> }> = [];
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return Response.json({ ok: true }, { status: 200 });
    });
    const app = createApp(config, transport);

    await request(app)
      .put(`/api/booking/centers/${uuid}/payment-config`)
      .set("Authorization", auth)
      .send({ mode: "VIETQR_MANUAL", bankBin: "970415", bankAccountNo: "123456", bankAccountName: "CHU SAN" })
      .expect(200);

    await request(app)
      .post(`/api/booking/centers/${uuid}/court-blocks`)
      .set("Authorization", auth)
      .send({ courtIds: [uuid2], date: "2030-01-10", startMinute: 480, endMinute: 600, type: "MAINTENANCE", reason: "Sửa đèn" })
      .expect(200);

    await request(app)
      .delete(`/api/booking/centers/${uuid}/court-blocks/${uuid2}`)
      .set("Authorization", auth)
      .expect(200);

    await request(app)
      .post("/api/booking/bookings/counter")
      .set("Authorization", auth)
      .set("Idempotency-Key", "idem-counter-001")
      .send({ channel: "WALK_IN" })
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/manual-payment-proof`)
      .set("Authorization", auth)
      .send({ billImageFileId: "bill-1" })
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/approve-payment`)
      .set("Authorization", auth)
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/reject-payment`)
      .set("Authorization", auth)
      .send({ reason: "Sai số tiền" })
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/check-in`)
      .set("Authorization", auth)
      .send({ note: "Khách pass" })
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/no-show`)
      .set("Authorization", auth)
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/reschedule`)
      .set("Authorization", auth)
      .send({ date: "2030-01-12", selections: [], reason: "Dột mái" })
      .expect(200);

    await request(app)
      .post(`/api/booking/bookings/${uuid}/force-cancel`)
      .set("Authorization", auth)
      .send({ reason: "Mất điện" })
      .expect(200);

    await request(app)
      .post(`/api/booking/payments/${uuid}/reconcile`)
      .set("Authorization", auth)
      .send({ resolution: "REFUNDED_DIRECTLY", reason: "Đã hoàn trực tiếp" })
      .expect(200);

    await request(app)
      .get(`/api/booking/payments/reconciliations?centerId=${uuid}`)
      .set("Authorization", auth)
      .expect(200);

    await request(app)
      .get(`/api/booking/bookings/${uuid}/manual-payment-info`)
      .set("Authorization", auth)
      .expect(200);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `PUT http://core:3000/api/v1/centers/${uuid}/payment-config`,
      `POST http://core:3000/api/v1/centers/${uuid}/court-blocks`,
      `DELETE http://core:3000/api/v1/centers/${uuid}/court-blocks/${uuid2}`,
      `POST http://core:3000/api/v1/bookings/counter`,
      `POST http://core:3000/api/v1/bookings/${uuid}/manual-payment-proof`,
      `POST http://core:3000/api/v1/bookings/${uuid}/approve-payment`,
      `POST http://core:3000/api/v1/bookings/${uuid}/reject-payment`,
      `POST http://core:3000/api/v1/bookings/${uuid}/check-in`,
      `POST http://core:3000/api/v1/bookings/${uuid}/no-show`,
      `POST http://core:3000/api/v1/bookings/${uuid}/reschedule`,
      `POST http://core:3000/api/v1/bookings/${uuid}/force-cancel`,
      `POST http://core:3000/api/v1/payments/${uuid}/reconcile`,
      `GET http://core:3000/api/v1/payments/reconciliations?centerId=${uuid}`,
      `GET http://core:3000/api/v1/bookings/${uuid}/manual-payment-info`,
    ]);
    expect(calls[3].headers["Idempotency-Key"]).toBe("idem-counter-001");
  });
});
