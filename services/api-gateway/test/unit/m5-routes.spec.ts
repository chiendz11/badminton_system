import { jwksUrl, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";

const config = {
  coreUrl: "http://core",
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

describe("social proxy /api/social/* → Social /api/v1/*", () => {
  it("forwards the user token, request id and query string", async () => {
    const transport = upstream(() => Response.json({ items: [], nextCursor: null }));
    const auth = bearer();
    await request(createApp(config, transport))
      .get("/api/social/conversations?limit=5&cursor=abc")
      .set("Authorization", auth)
      .set("X-Request-Id", "social-request-0001")
      .expect(200, { items: [], nextCursor: null });
    const { url, init, headers } = call(transport);
    expect(url).toBe("http://social:3004/api/v1/conversations?limit=5&cursor=abc");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("manual");
    expect(headers).toEqual({
      Accept: "application/json",
      Authorization: auth,
      "X-Request-Id": "social-request-0001",
    });
  });

  it("relays JSON bodies, Idempotency-Key and the provider status", async () => {
    const transport = upstream(() => Response.json({ messageId: id }, { status: 201 }));
    await request(createApp(config, transport))
      .post(`/api/social/conversations/${id}/messages`)
      .set("Authorization", bearer())
      .set("Idempotency-Key", "idem-key-0001")
      .send({ clientMessageId: "m-1", body: "Chào bạn" })
      .expect(201, { messageId: id });
    const { url, init, headers } = call(transport);
    expect(url).toBe(`http://social:3004/api/v1/conversations/${id}/messages`);
    expect(JSON.parse(String(init.body))).toEqual({ clientMessageId: "m-1", body: "Chào bạn" });
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["Idempotency-Key"]).toBe("idem-key-0001");
  });

  it("requires a verified user before calling Social", async () => {
    const transport = upstream();
    await request(createApp(config, transport)).get("/api/social/friendships").expect(401);
    expect(transport).not.toHaveBeenCalled();
  });

  it("maps friend search and directory upsert, keeping q/limit and relaying 204/503", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        Response.json({ items: [{ userId: "u2", displayName: "Nguyễn Văn An", friendStatus: "NONE" }] }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { code: "DIRECTORY_UNAVAILABLE", message: "Tạm thời không tìm được người dùng", requestId: "r" },
          { status: 503 },
        ),
      );
    const server = createApp(config, transport);
    const auth = bearer();
    await request(server).put("/api/social/directory/me").set("Authorization", auth).expect(204);
    await request(server)
      .get("/api/social/users/search?q=nguy%E1%BB%85n&limit=5")
      .set("Authorization", auth)
      .expect(200, { items: [{ userId: "u2", displayName: "Nguyễn Văn An", friendStatus: "NONE" }] });
    await request(server)
      .get("/api/social/users/search?q=an")
      .set("Authorization", auth)
      .expect(503)
      .expect((res) => expect(res.body.code).toBe("DIRECTORY_UNAVAILABLE"));
    expect(transport.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      "PUT http://social:3004/api/v1/directory/me",
      "GET http://social:3004/api/v1/users/search?q=nguy%E1%BB%85n&limit=5",
      "GET http://social:3004/api/v1/users/search?q=an",
    ]);
    expect(call(transport, 0).headers.Authorization).toBe(auth);
  });

  it("requires a verified user for friend search and directory upsert", async () => {
    const transport = upstream();
    const server = createApp(config, transport);
    await request(server).put("/api/social/directory/me").expect(401);
    await request(server).get("/api/social/users/search?q=an").expect(401);
    expect(transport).not.toHaveBeenCalled();
  });

  it("maps decline, unfriend (DELETE) and unread-count, forwarding Idempotency-Key and relaying 204", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ unreadCount: 3, conversationsWithUnread: 2 }));
    const server = createApp(config, transport);
    const auth = bearer();
    await request(server)
      .put(`/api/social/friendships/${id}/decline`)
      .set("Authorization", auth)
      .set("Idempotency-Key", "decline-key-0001")
      .expect(204);
    await request(server)
      .delete(`/api/social/friendships/${id}`)
      .set("Authorization", auth)
      .set("Idempotency-Key", "remove-key-0001")
      .expect(204);
    await request(server)
      .get("/api/social/conversations/unread-count")
      .set("Authorization", auth)
      .expect(200, { unreadCount: 3, conversationsWithUnread: 2 });
    expect(transport.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      `PUT http://social:3004/api/v1/friendships/${id}/decline`,
      `DELETE http://social:3004/api/v1/friendships/${id}`,
      "GET http://social:3004/api/v1/conversations/unread-count",
    ]);
    expect(call(transport, 0).headers["Idempotency-Key"]).toBe("decline-key-0001");
    expect(call(transport, 1).headers["Idempotency-Key"]).toBe("remove-key-0001");
    expect(call(transport, 1).init.body).toBeUndefined();
    for (const index of [0, 1, 2]) expect(call(transport, index).headers.Authorization).toBe(auth);
  });

  it("requires a verified user for decline, unfriend and unread-count", async () => {
    const transport = upstream();
    const server = createApp(config, transport);
    await request(server).put(`/api/social/friendships/${id}/decline`).expect(401);
    await request(server).delete(`/api/social/friendships/${id}`).expect(401);
    await request(server).get("/api/social/conversations/unread-count").expect(401);
    expect(transport).not.toHaveBeenCalled();
  });

  it("relays provider errors unchanged (e.g. 403 CONVERSATION_FORBIDDEN)", async () => {
    const body = { code: "CONVERSATION_FORBIDDEN", message: "Không có quyền", requestId: "r" };
    const transport = upstream(() => Response.json(body, { status: 403 }));
    await request(createApp(config, transport))
      .put(`/api/social/conversations/${id}/read`)
      .set("Authorization", bearer())
      .send({ messageId: id })
      .expect(403, body);
  });
});

describe("notification proxy /api/notifications* → Notification /api/v1/notifications*", () => {
  it("maps unread-count, read-all and per-notification read", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ unreadCount: 2, urgentUnreadCount: 0 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const server = createApp(config, transport);
    await request(server)
      .get("/api/notifications/unread-count")
      .set("Authorization", bearer())
      .expect(200, { unreadCount: 2, urgentUnreadCount: 0 });
    await request(server).put("/api/notifications/read-all").set("Authorization", bearer()).expect(204);
    await request(server).put(`/api/notifications/${id}/read`).set("Authorization", bearer()).expect(204);
    expect(transport.mock.calls.map(([url]) => url)).toEqual([
      "http://notification:3006/api/v1/notifications/unread-count",
      "http://notification:3006/api/v1/notifications/read-all",
      `http://notification:3006/api/v1/notifications/${id}/read`,
    ]);
  });

  it("maps per-notification delete and delete-read with its query string, relaying the provider status", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        Response.json({ code: "NOT_FOUND", message: "Không tìm thấy thông báo", requestId: "r" }, { status: 404 }),
      )
      .mockResolvedValueOnce(Response.json({ deletedCount: 3 }));
    const server = createApp(config, transport);
    await request(server).delete(`/api/notifications/${id}`).set("Authorization", bearer()).expect(204);
    await request(server).delete(`/api/notifications/${id}`).set("Authorization", bearer()).expect(404);
    await request(server)
      .delete("/api/notifications?read=true")
      .set("Authorization", bearer())
      .expect(200, { deletedCount: 3 });
    expect(transport.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      `DELETE http://notification:3006/api/v1/notifications/${id}`,
      `DELETE http://notification:3006/api/v1/notifications/${id}`,
      "DELETE http://notification:3006/api/v1/notifications?read=true",
    ]);
    expect(call(transport).headers.Authorization).toMatch(/^Bearer /);
  });

  it("does not forward a delete with an unsafe id or without a user", async () => {
    const transport = upstream();
    const server = createApp(config, transport);
    await request(server).delete("/api/notifications/..%2Fread-all").set("Authorization", bearer()).expect(404);
    await request(server).delete(`/api/notifications/${id}`).expect(401);
    await request(server).delete("/api/notifications?read=true").expect(401);
    expect(transport).not.toHaveBeenCalled();
  });

  it("requires a verified user", async () => {
    const transport = upstream();
    await request(createApp(config, transport)).get("/api/notifications").expect(401);
    expect(transport).not.toHaveBeenCalled();
  });
});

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
      .get("/api/social/friendships")
      .set("Authorization", bearer())
      .expect(502);
    const failed = vi.fn<typeof fetch>(async () => {
      throw new TypeError("connect ECONNREFUSED 10.0.0.7");
    });
    const response = await request(createApp(config, failed))
      .get("/api/notifications")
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
      "/api/social/health/ready",
      "/api/social/internal/anything",
      "/api/notifications/health/ready",
      "/api/booking/payments/payos/webhook/extra",
      "/api/social/conversations/..%2F..%2Finternal/messages",
    ]) {
      await request(server).get(path).set("Authorization", bearer()).expect(404);
    }
    await request(server)
      .post("/internal/booking/payments/verified-events")
      .send({})
      .expect(404);
    await request(server)
      .put("/api/social/conversations/a.b/read")
      .set("Authorization", bearer())
      .send({})
      .expect(404);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("storage proxy /api/storage/* → Storage /api/v1/*", () => {
  it("forwards multipart binary uploads with exact boundary header and Idempotency-Key", async () => {
    const transport = upstream(() =>
      Response.json(
        {
          id,
          uploaderUserId: "customer",
          type: "AVATAR",
          mimeType: "image/png",
          sizeBytes: 8,
          status: "READY",
        },
        { status: 201 },
      ),
    );
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await request(createApp(config, transport))
      .post("/api/storage/files")
      .set("Authorization", bearer())
      .set("Idempotency-Key", "upload-key-001")
      .field("type", "AVATAR")
      .attach("file", pngHeader, { filename: "avatar.png", contentType: "image/png" })
      .expect(201);

    const { url, init, headers } = call(transport);
    expect(url).toBe("http://storage:3007/api/v1/files");
    expect(init.method).toBe("POST");
    expect(headers["Idempotency-Key"]).toBe("upload-key-001");
    expect(headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(Buffer.isBuffer(init.body) || init.body instanceof Uint8Array).toBe(true);
    expect(Buffer.from(init.body as Uint8Array).includes(pngHeader)).toBe(true);
  });

  it("maps get, bulk-urls, and delete and rejects unauthenticated requests", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id, status: "READY" }))
      .mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const server = createApp(config, transport);
    const auth = bearer();

    await request(server).post("/api/storage/files").expect(401);
    await request(server).get(`/api/storage/files/${id}`).set("Authorization", auth).expect(200);
    await request(server)
      .post("/api/storage/files/bulk-urls")
      .set("Authorization", auth)
      .send({ fileIds: [id] })
      .expect(200);
    await request(server).delete(`/api/storage/files/${id}`).set("Authorization", auth).expect(204);

    expect(transport.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      `GET http://storage:3007/api/v1/files/${id}`,
      "POST http://storage:3007/api/v1/files/bulk-urls",
      `DELETE http://storage:3007/api/v1/files/${id}`,
    ]);
  });
});
