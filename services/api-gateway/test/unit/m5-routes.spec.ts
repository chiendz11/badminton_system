import { jwksUrl, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";

const config = {
  coreUrl: "http://core",
  identityJwksUrl: jwksUrl,
  issuer: "badminton-identity",
  audience: "badminton-system",
  origins: [],
  metricsToken: "monitor",
  timeout: 100,
};
const id = "11111111-1111-4111-8111-111111111111";
const bearer = () =>
  "Bearer " +
  signUser({ authVersion: 0, sub: "customer", role: "user" }, {
    issuer: config.issuer,
    audience: config.audience,
    expiresIn: "1h",
  });

function upstream(response: () => Response = () => Response.json({ ok: true })) {
  return vi.fn<typeof fetch>(async () => response());
}
function call(transport: ReturnType<typeof upstream>, index = 0) {
  const [url, init] = transport.mock.calls[index] as [string, RequestInit];
  return { url, init, headers: init.headers as Record<string, string> };
}

describe("pass/payment proxy /api/booking/<path> → Core /api/v1/<path>", () => {
  it("serves pass-post reads anonymously and forwards the token when present", async () => {
    const transport = upstream(() => Response.json({ items: [], nextCursor: null }));
    const server = createApp(config, transport);
    await request(server).get("/api/booking/pass-posts?status=ACTIVE").expect(200);
    await request(server).get(`/api/booking/pass-posts/${id}`).expect(200);
    const auth = bearer();
    await request(server).get("/api/booking/pass-posts?mine=true").set("Authorization", auth).expect(200);
    expect(call(transport, 0).url).toBe("http://core/api/v1/pass-posts?status=ACTIVE");
    expect(call(transport, 0).headers.Authorization).toBeUndefined();
    expect(call(transport, 1).url).toBe(`http://core/api/v1/pass-posts/${id}`);
    expect(call(transport, 2).headers.Authorization).toBe(auth);
  });

  it("maps pass mutations, pass-eligibility and payments with a required token", async () => {
    const transport = upstream(() => Response.json({}, { status: 201 }));
    const server = createApp(config, transport);
    for (const [method, path] of [
      ["post", "/api/booking/pass-posts"],
      ["patch", `/api/booking/pass-posts/${id}`],
      ["delete", `/api/booking/pass-posts/${id}`],
      ["put", `/api/booking/pass-posts/${id}/interest`],
      ["delete", `/api/booking/pass-posts/${id}/interest`],
      ["get", `/api/booking/pass-posts/${id}/interests`],
      ["post", `/api/booking/pass-posts/${id}/transfer`],
      ["get", `/api/booking/bookings/${id}/pass-eligibility`],
      ["post", "/api/booking/payments/checkout"],
      ["get", `/api/booking/payments/${id}`],
    ] as const) {
      await request(server)[method](path).expect(401);
      await request(server)[method](path).set("Authorization", bearer()).expect(201);
    }
    expect(transport.mock.calls.map(([url]) => url)).toEqual([
      "http://core/api/v1/pass-posts",
      `http://core/api/v1/pass-posts/${id}`,
      `http://core/api/v1/pass-posts/${id}`,
      `http://core/api/v1/pass-posts/${id}/interest`,
      `http://core/api/v1/pass-posts/${id}/interest`,
      `http://core/api/v1/pass-posts/${id}/interests`,
      `http://core/api/v1/pass-posts/${id}/transfer`,
      `http://core/api/v1/bookings/${id}/pass-eligibility`,
      "http://core/api/v1/payments/checkout",
      `http://core/api/v1/payments/${id}`,
    ]);
  });

  it("relays the pass edit as PATCH with its JSON body and the Core status", async () => {
    const transport = upstream(() => Response.json({ id, resalePrice: 90000 }));
    await request(createApp(config, transport))
      .patch(`/api/booking/pass-posts/${id}`)
      .set("Authorization", bearer())
      .send({ resalePrice: 90000, description: "Giảm giá" })
      .expect(200, { id, resalePrice: 90000 });
    const { url, init, headers } = call(transport);
    expect(url).toBe(`http://core/api/v1/pass-posts/${id}`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ resalePrice: 90000, description: "Giảm giá" });
    expect(headers["Content-Type"]).toBe("application/json");
    const conflict = upstream(() => Response.json({ message: "Bài pass đã chuyển nhượng" }, { status: 409 }));
    await request(createApp(config, conflict))
      .patch(`/api/booking/pass-posts/${id}`)
      .set("Authorization", bearer())
      .send({ resalePrice: 1 })
      .expect(409);
    await request(createApp(config, conflict))
      .patch("/api/booking/pass-posts/..%2Fbookings")
      .set("Authorization", bearer())
      .send({ resalePrice: 1 })
      .expect(404);
    expect(conflict).toHaveBeenCalledTimes(1);
  });

  it("relays the PayOS webhook without a token, byte for byte, and never forwards Authorization", async () => {
    const transport = upstream(() => Response.json({ success: true }));
    const raw = '{"code":"00","desc":"success",  "data":{"orderCode":123,"amount":80000},"signature":"abc"}';
    await request(createApp(config, transport))
      .post("/api/booking/payments/payos/webhook")
      .set("Content-Type", "application/json")
      .set("Authorization", "Bearer not-a-user-token")
      .send(raw)
      .expect(200, { success: true });
    const { url, init, headers } = call(transport);
    expect(url).toBe("http://core/api/v1/payments/payos/webhook");
    expect(Buffer.from(init.body as Uint8Array).toString("utf8")).toBe(raw);
    expect(headers.Authorization).toBeUndefined();
    expect(headers["Content-Type"]).toBe("application/json");
  });
});

describe("request body errors", () => {
  it("answers malformed JSON with 400 and oversized bodies with 413, in Vietnamese, without parser text", async () => {
    const transport = upstream();
    const server = createApp(config, transport);
    const bad = await request(server)
      .patch(`/api/booking/pass-posts/${id}`)
      .set("Authorization", bearer())
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
    expect(bad.body.message).toBe("Nội dung yêu cầu không phải JSON hợp lệ");
    expect(bad.text).not.toMatch(/Unexpected|position|JSON at/);
    const large = await request(server)
      .patch(`/api/booking/pass-posts/${id}`)
      .set("Authorization", bearer())
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ description: "x".repeat(300_000) }))
      .expect(413);
    expect(large.body.message).toBe("Nội dung yêu cầu quá lớn");
    const hook = await request(server)
      .post("/api/booking/payments/payos/webhook")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ data: "x".repeat(100_000) }))
      .expect(413);
    expect(hook.body.message).toBe("Nội dung yêu cầu quá lớn");
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("upstream failures and private routes", () => {
  it("maps redirect → 502, network error → 502 and timeout → 504 without leaking details", async () => {
    const redirect = upstream(() => new Response(null, { status: 302, headers: { Location: "http://evil" } }));
    await request(createApp(config, redirect))
      .get(`/api/booking/payments/${id}`)
      .set("Authorization", bearer())
      .expect(502);
    const failed = vi.fn<typeof fetch>(async () => {
      throw new TypeError("connect ECONNREFUSED 10.0.0.7");
    });
    const response = await request(createApp(config, failed))
      .get("/api/booking/pass-posts?mine=true")
      .set("Authorization", bearer())
      .expect(502);
    expect(response.text).not.toContain("10.0.0.7");
    const slow = vi.fn<typeof fetch>(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    await request(createApp(config, slow)).get("/api/booking/pass-posts").expect(504);
  });

  it("never exposes /internal/*, provider health or non-allowlisted segments", async () => {
    const transport = upstream();
    const server = createApp(config, transport);
    for (const path of [
      `/internal/booking/pass-posts/${id}`,
      `/api/booking/internal/booking/pass-posts/${id}`,
      `/api/internal/booking/payments/verified-events`,
      "/api/booking/payments/payos/webhook/extra",
      "/api/booking/pass-posts/..%2F..%2Finternal/interests",
    ]) {
      await request(server).get(path).set("Authorization", bearer()).expect(404);
    }
    await request(server)
      .post("/internal/booking/payments/verified-events")
      .send({})
      .expect(404);
    await request(server)
      .put("/api/booking/pass-posts/a.b/interest")
      .set("Authorization", bearer())
      .send({})
      .expect(404);
    expect(transport).not.toHaveBeenCalled();
  });
});
