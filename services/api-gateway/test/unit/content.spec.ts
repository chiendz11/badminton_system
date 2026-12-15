import { jwksUrl, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";
import { isContentRoute } from "../../src/routes/content.route";

const config = {
  coreUrl: "http://core",
  aiUrl: "http://ai",
  contentUrl: "http://content:3001",
  contentTimeout: 100,
  identityJwksUrl: jwksUrl,
  issuer: "badminton-identity",
  audience: "badminton-system",
  origins: [],
  metricsToken: "monitor",
  timeout: 100,
  aiTimeout: 100,
};
const uuid = "11111111-1111-4111-8111-111111111111";
const legacyId = "507f1f77bcf86cd799439011";
const key = "idem-key-0001";

function bearer(userId = "customer", role = "user") {
  return `Bearer ${signUser({ authVersion: 0, sub: userId, role }, {
    issuer: config.issuer,
    audience: config.audience,
    expiresIn: "1h",
  })}`;
}
function setup(response = () => new Response(JSON.stringify({ ok: true }), { status: 200 })) {
  const transport = vi.fn(async (_url: URL | string, _init?: RequestInit) => response());
  return { transport, server: createApp(config as never, transport as never) };
}
const call = (transport: ReturnType<typeof setup>["transport"], index = 0) => {
  const [url, init] = transport.mock.calls[index];
  return { url: String(url), init: init as RequestInit & { headers: Record<string, string> } };
};

describe("Content gateway boundary", () => {
  it("cho phép đọc tin công khai không cần đăng nhập và giữ nguyên query", async () => {
    const { transport, server } = setup();
    await request(server).get("/api/content/news?limit=2&status=PUBLISHED").expect(200);
    const { url, init } = call(transport);
    expect(url).toBe("http://content:3001/content/news?limit=2&status=PUBLISHED");
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("chuyển tiếp Bearer, X-Request-Id và Idempotency-Key cho PUT duyệt tin kèm body", async () => {
    const { transport, server } = setup();
    const auth = bearer("admin-1", "super_admin");
    await request(server)
      .put(`/api/content/news/${uuid}/publication`)
      .set("Authorization", auth)
      .set("X-Request-Id", "req-1")
      .set("Idempotency-Key", key)
      .send({ status: "REJECTED", reason: "Thiếu thông tin" })
      .expect(200);
    const { url, init } = call(transport);
    expect(url).toBe(`http://content:3001/content/news/${uuid}/publication`);
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({
      Authorization: auth,
      "X-Request-Id": "req-1",
      "Idempotency-Key": key,
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual({ status: "REJECTED", reason: "Thiếu thông tin" });
  });

  it("chuyển tiếp đủ các route review/báo cáo/kiểm duyệt theo contract", async () => {
    const { transport, server } = setup();
    const auth = bearer("customer");
    const admin = bearer("admin-1", "super_admin");
    await request(server).get(`/api/content/centers/${uuid}/reviews?limit=5`).expect(200);
    await request(server).post(`/api/content/centers/${uuid}/reviews`).set("Authorization", auth)
      .set("Idempotency-Key", key).send({ bookingId: uuid, stars: 5, comment: "ok" }).expect(200);
    await request(server).post(`/api/content/reviews/${uuid}/report`).set("Authorization", auth)
      .set("Idempotency-Key", key).send({ reason: "SPAM" }).expect(200);
    await request(server).put(`/api/content/reviews/${uuid}/moderation`).set("Authorization", admin)
      .set("Idempotency-Key", key).send({ status: "HIDDEN", reason: "Spam" }).expect(200);
    await request(server).get("/api/content/reviews/reports").set("Authorization", admin).expect(200);
    await request(server).get("/api/content/reviews?status=HIDDEN").set("Authorization", admin).expect(200);
    await request(server).patch(`/api/content/news/${uuid}`).set("Authorization", admin).send({ title: "x" }).expect(200);
    await request(server).delete(`/api/content/news/${uuid}`).set("Authorization", admin).expect(200);
    expect(transport.mock.calls.map(([url, init]) => `${init?.method} ${new URL(String(url)).pathname}`)).toEqual([
      `GET /content/centers/${uuid}/reviews`,
      `POST /content/centers/${uuid}/reviews`,
      `POST /content/reviews/${uuid}/report`,
      `PUT /content/reviews/${uuid}/moderation`,
      "GET /content/reviews/reports",
      "GET /content/reviews",
      `PATCH /content/news/${uuid}`,
      `DELETE /content/news/${uuid}`,
    ]);
  });

  it("vẫn nhận ObjectId 24-hex của dữ liệu cũ", async () => {
    const { transport, server } = setup();
    await request(server).get(`/api/content/news/${legacyId}`).expect(200);
    expect(call(transport).url).toBe(`http://content:3001/content/news/${legacyId}`);
  });

  it("không chuyển tiếp đường dẫn hoặc phương thức ngoài contract", async () => {
    const { transport, server } = setup();
    const admin = bearer("admin-1", "super_admin");
    for (const [method, path] of [
      ["get", "/api/content/ratings"], // route cũ đã bỏ
      ["get", "/api/content/metrics"],
      ["get", "/api/content/health/ready"],
      ["delete", "/api/content/news"], // xóa cả collection
      ["put", `/api/content/news/${uuid}`], // PUT chỉ dành cho /publication
      ["post", `/api/content/news/${uuid}/publication`],
      ["post", "/api/content/reviews/reports"],
      ["get", "/api/content/centers/not-a-uuid/reviews"],
      ["get", `/api/content/centers/${legacyId}/reviews`], // centerId chỉ chấp nhận UUID
      ["get", "/api/content/news/%2e%2e%2fadmin"],
      ["get", `/api/content/news/${uuid}/publication`],
    ] as const) {
      const response = await request(server)[method](path).set("Authorization", admin).send({});
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("bỏ Idempotency-Key sai định dạng thay vì chuyển tiếp", async () => {
    const { transport, server } = setup();
    await request(server).put(`/api/content/news/${uuid}/publication`)
      .set("Authorization", bearer("admin-1", "super_admin"))
      .set("Idempotency-Key", "bad key!")
      .send({ status: "PUBLISHED" }).expect(200);
    expect(call(transport).init.headers["Idempotency-Key"]).toBeUndefined();
  });

  it("trả nguyên mã lỗi của upstream; 502 khi upstream chết, 504 khi quá hạn, 502 khi redirect", async () => {
    const forbidden = setup(() => new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 }));
    await request(forbidden.server).post("/api/content/news").set("Authorization", bearer()).send({}).expect(403);

    const down = createApp(config as never, (async () => { throw new TypeError("fetch failed"); }) as never);
    await request(down).get("/api/content/news").expect(502);

    const slow = createApp(config as never, (async () => {
      throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    }) as never);
    await request(slow).get("/api/content/news").expect(504);

    const redirect = setup(() => new Response(null, { status: 302, headers: { location: "http://evil" } }));
    await request(redirect.server).get("/api/content/news").expect(502);
  });

  it("isContentRoute: bảng route gọn và chặt", () => {
    expect(isContentRoute("GET", "/news")).toBe(true);
    expect(isContentRoute("GET", "/news/")).toBe(true);
    expect(isContentRoute("PUT", `/reviews/${uuid}/moderation`)).toBe(true);
    expect(isContentRoute("PUT", `/reviews/${uuid}/reply`)).toBe(true);
    expect(isContentRoute("PUT", "/news")).toBe(false);
    expect(isContentRoute("GET", `/news/${uuid}x`)).toBe(false);
  });

  it("chuyển tiếp PUT /api/content/reviews/:reviewId/reply và POST /api/booking/bookings/:bookingId/complete", async () => {
    const { transport, server } = setup();
    const manager = bearer("manager-1", "center_manager");

    await request(server)
      .put(`/api/content/reviews/${uuid}/reply`)
      .set("Authorization", manager)
      .set("Idempotency-Key", "gateway-key-0001")
      .send({ reply: "Cảm ơn bạn!" })
      .expect(200);
    expect(call(transport).url).toBe(`http://content:3001/content/reviews/${uuid}/reply`);

    await request(server)
      .post(`/api/booking/bookings/${uuid}/complete`)
      .set("Authorization", manager)
      .expect(200);
    expect(call(transport, 1).url).toBe(`${config.coreUrl}/api/v1/bookings/${uuid}/complete`);
  });
});
