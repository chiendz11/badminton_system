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

const bearer = (sub = "manager-1", role = "center_manager") =>
  "Bearer " +
  signUser(
    { authVersion: 0, sub, role },
    { issuer: config.issuer, audience: config.audience, expiresIn: "1h" },
  );

describe("Wave 2A partner onboarding & SaaS subscription proxy routes", () => {
  it("allows public partner application submission and public subscription-plans listing without auth", async () => {
    const calls: Array<{ url: string; method?: string; headers: Record<string, string> }> = [];
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return Response.json({ items: [] }, { status: 200 });
    });

    const app = createApp(config, transport);

    await request(app)
      .post("/api/booking/partner-applications")
      .send({
        applicantName: "Anh An",
        applicantEmail: "an@example.test",
        applicantPhone: "0912345678",
        centerName: "Sân An",
        address: "Cầu Giấy",
        totalCourts: 4,
      })
      .expect(200);

    await request(app).get("/api/booking/subscription-plans").expect(200);

    expect(calls[0].url).toBe("http://core:3000/api/v1/partner-applications");
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(calls[1].url).toBe("http://core:3000/api/v1/subscription-plans");
  });

  it("enforces auth and matches static routes (/branch, /mine) before :applicationId params", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({ url: String(url), method: init?.method });
      return Response.json({ ok: true }, { status: 200 });
    });

    const app = createApp(config, transport);
    const managerAuth = bearer("manager-1", "center_manager");
    const adminAuth = bearer("admin-1", "super_admin");

    await request(app).get("/api/booking/partner-applications/mine").expect(401);
    await request(app).post("/api/booking/partner-applications/branch").send({}).expect(401);
    await request(app).get(`/api/booking/centers/${uuid}/subscription`).expect(401);

    await request(app)
      .get("/api/booking/partner-applications/mine")
      .set("Authorization", managerAuth)
      .expect(200);

    await request(app)
      .post("/api/booking/partner-applications/branch")
      .set("Authorization", managerAuth)
      .send({ centerName: "Chi nhánh 2" })
      .expect(200);

    await request(app)
      .post(`/api/booking/partner-applications/${uuid}/approve`)
      .set("Authorization", adminAuth)
      .send({ initialStatus: "TRIAL" })
      .expect(200);

    await request(app)
      .post(`/api/booking/centers/${uuid}/publish`)
      .set("Authorization", managerAuth)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/booking/centers/${uuid}/subscription/checkout`)
      .set("Authorization", managerAuth)
      .set("Idempotency-Key", "sub-checkout-001")
      .send({ planCode: "MONTHLY_STANDARD" })
      .expect(200);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET http://core:3000/api/v1/partner-applications/mine",
      "POST http://core:3000/api/v1/partner-applications/branch",
      `POST http://core:3000/api/v1/partner-applications/${uuid}/approve`,
      `POST http://core:3000/api/v1/centers/${uuid}/publish`,
      `POST http://core:3000/api/v1/centers/${uuid}/subscription/checkout`,
    ]);
  });

  it("forwards subscription PayOS webhook raw body without forwarding Authorization header", async () => {
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith("/api/v1/subscriptions/payos/webhook")) {
        seenHeaders = (init?.headers ?? {}) as Record<string, string>;
        seenBody = Buffer.isBuffer(init?.body)
          ? init.body.toString("utf8")
          : String(init?.body ?? "");
        return Response.json({ status: "PAID" }, { status: 200 });
      }
      return Response.json({ ok: true }, { status: 200 });
    });

    const app = createApp(config, transport);
    const rawPayload = JSON.stringify({ data: { orderCode: 12345 }, signature: "sig" });

    await request(app)
      .post("/api/booking/subscriptions/payos/webhook")
      .set("Authorization", "Bearer should-be-stripped")
      .set("Content-Type", "application/json")
      .send(rawPayload)
      .expect(200);

    expect(seenBody).toBe(rawPayload);
    expect(seenHeaders.Authorization).toBeUndefined();
  });
});
