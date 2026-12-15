import { jwksUrl, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";

const config = {
  coreUrl: "http://core",
  commerceUrl: "http://commerce:3003",
  commerceTimeout: 200,
  identityJwksUrl: jwksUrl,
  issuer: "badminton-identity",
  audience: "badminton-system",
  origins: [],
  metricsToken: "monitor",
  timeout: 100,
};

function bearer(userId = "staff-1", role: "staff" | "center_manager" | "super_admin" = "staff") {
  return `Bearer ${signUser(
    { authVersion: 0, sub: userId, role },
    { issuer: config.issuer, audience: config.audience, expiresIn: "1h" },
  )}`;
}

describe("Commerce gateway proxy", () => {
  it("từ chối 401 khi không có token", async () => {
    const transport = vi.fn<typeof fetch>();
    const app = createApp(config as never, transport as never);
    await request(app).get("/api/commerce/products").expect(401);
    expect(transport).not.toHaveBeenCalled();
  });

  it("chuyển tiếp Authorization, Idempotency-Key, X-Request-Id và query params sang commerce-service", async () => {
    const transport = vi.fn<typeof fetch>(async (_url, init) =>
      Response.json(
        { id: "sale-1" },
        { status: init?.method === "POST" ? 201 : 200 },
      ),
    );
    const app = createApp(config as never, transport as never);
    const auth = bearer("manager-1", "center_manager");

    await request(app)
      .post("/api/commerce/sales")
      .set("Authorization", auth)
      .set("Idempotency-Key", "pos-sale-0001")
      .set("X-Request-Id", "req-pos-123")
      .send({ centerId: "11111111-1111-4111-8111-111111111111", items: [], paymentMethod: "CASH" })
      .expect(201);

    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0];
    expect(String(url)).toBe("http://commerce:3003/api/v1/sales");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe(auth);
    expect(headers["Idempotency-Key"]).toBe("pos-sale-0001");
    expect(headers["X-Request-Id"]).toBe("req-pos-123");

    await request(app)
      .get("/api/commerce/shifts/current?centerId=11111111-1111-4111-8111-111111111111")
      .set("Authorization", auth)
      .expect(200);
    expect(String(transport.mock.calls[1][0])).toBe(
      "http://commerce:3003/api/v1/shifts/current?centerId=11111111-1111-4111-8111-111111111111",
    );
  });

  it("trả 502 khi commerce-service down và 504 khi timeout", async () => {
    const downApp = createApp(
      config as never,
      (async () => {
        throw new TypeError("fetch failed");
      }) as never,
    );
    await request(downApp)
      .get("/api/commerce/products")
      .set("Authorization", bearer("manager-1", "center_manager"))
      .expect(502);

    const slowApp = createApp(
      config as never,
      (async () => {
        throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      }) as never,
    );
    await request(slowApp)
      .get("/api/commerce/products")
      .set("Authorization", bearer("manager-1", "center_manager"))
      .expect(504);
  });
});
