import { jwksUrl, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";

const config = {
  coreUrl: "http://core:3000",
  identityUrl: "http://identity:8084",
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

const bearer = (sub = "user-1", role = "user") =>
  "Bearer " +
  signUser(
    { authVersion: 0, sub, role },
    { issuer: config.issuer, audience: config.audience, expiresIn: "1h" },
  );

describe("Wave 2B security, ads, B2B revenue, reviews & disputes proxy routes", () => {
  it("relays forgot-password, reset-password, verify-password to Identity", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({ url: String(url), method: init?.method });
      return Response.json({ ok: true }, { status: 200 });
    });

    const app = createApp(config, transport);

    await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "user@example.test" })
      .expect(200);
    await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "t1", newPassword: "Password123!" })
      .expect(200);
    await request(app)
      .post("/api/auth/verify-password")
      .set("Authorization", bearer("manager-1", "center_manager"))
      .send({ currentPassword: "secret" })
      .expect(200);

    expect(calls.map((c) => c.url)).toEqual([
      "http://identity:8084/api/auth/forgot-password",
      "http://identity:8084/api/auth/reset-password",
      "http://identity:8084/api/auth/verify-password",
    ]);
  });

  it("allows public active ads & center reviews while gating B2B revenue, booking reviews & disputes", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({ url: String(url), method: init?.method });
      return Response.json({ items: [] }, { status: 200 });
    });

    const app = createApp(config, transport);
    const userAuth = bearer("user-1", "user");
    const adminAuth = bearer("admin-1", "super_admin");

    await request(app).get("/api/booking/ad-campaigns/active").expect(200);
    await request(app).get(`/api/booking/centers/${uuid}/reviews`).expect(200);

    await request(app).get("/api/booking/revenue/b2b").expect(401);
    await request(app).get("/api/booking/disputes/mine").expect(401);
    await request(app).post(`/api/booking/bookings/${uuid}/review`).send({}).expect(401);

    await request(app)
      .get("/api/booking/revenue/b2b")
      .set("Authorization", adminAuth)
      .expect(200);
    await request(app)
      .get("/api/booking/disputes/mine")
      .set("Authorization", userAuth)
      .expect(200);
    await request(app)
      .post(`/api/booking/bookings/${uuid}/review`)
      .set("Authorization", userAuth)
      .send({ rating: 5, comment: "Rất tốt" })
      .expect(200);
    await request(app)
      .post(`/api/booking/disputes/${uuid}/resolve`)
      .set("Authorization", adminAuth)
      .send({ status: "RESOLVED", actionTaken: "WARN_CENTER", resolutionNote: "Đã xử lý" })
      .expect(200);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET http://core:3000/api/v1/ad-campaigns/active",
      `GET http://core:3000/api/v1/centers/${uuid}/reviews`,
      "GET http://core:3000/api/v1/revenue/b2b",
      "GET http://core:3000/api/v1/disputes/mine",
      `POST http://core:3000/api/v1/bookings/${uuid}/review`,
      `POST http://core:3000/api/v1/disputes/${uuid}/resolve`,
    ]);
  });
});
