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

const sessionId = "11111111-1111-4111-8111-111111111111";
const participantId = "22222222-2222-4222-8222-222222222222";

const bearer = (sub = "user-1", role = "user") =>
  "Bearer " +
  signUser(
    { authVersion: 0, sub, role },
    { issuer: config.issuer, audience: config.audience, expiresIn: "1h" },
  );

describe("Wave 3A social-sessions proxy routes", () => {
  it("allows public reads for social-sessions while requiring auth on reputation & mutations", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({ url: String(url), method: init?.method });
      return Response.json({ items: [] }, { status: 200 });
    });

    const app = createApp(config, transport);
    const userAuth = bearer("user-1", "user");
    const managerAuth = bearer("manager-1", "center_manager");

    await request(app).get("/api/booking/social-sessions").expect(200);
    await request(app).get(`/api/booking/social-sessions/${sessionId}`).expect(200);

    await request(app).get("/api/booking/social-sessions/reputation/user-1").expect(401);
    await request(app).post(`/api/booking/social-sessions/${sessionId}/join`).send({}).expect(401);

    await request(app)
      .get("/api/booking/social-sessions/reputation/user-1")
      .set("Authorization", userAuth)
      .expect(200);
    await request(app)
      .post(`/api/booking/social-sessions/${sessionId}/join`)
      .set("Authorization", userAuth)
      .send({ gender: "MALE", spotsCount: 1 })
      .expect(200);
    await request(app)
      .post(`/api/booking/social-sessions/${sessionId}/participants/${participantId}/check-in`)
      .set("Authorization", managerAuth)
      .send({ markPaid: true })
      .expect(200);

    expect(calls.map((c) => `${c.method ?? "GET"} ${c.url}`)).toEqual([
      "GET http://core:3000/api/v1/social-sessions",
      `GET http://core:3000/api/v1/social-sessions/${sessionId}`,
      "GET http://core:3000/api/v1/social-sessions/reputation/user-1",
      `POST http://core:3000/api/v1/social-sessions/${sessionId}/join`,
      `POST http://core:3000/api/v1/social-sessions/${sessionId}/participants/${participantId}/check-in`,
    ]);
  });
});
