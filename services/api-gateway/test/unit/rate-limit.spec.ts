import express from "express";
import { describe, expect, it } from "vitest";
import {
  createRateLimitMiddleware,
  MemoryRateLimitCounter,
} from "../../src/middleware/rate-limit.middleware";

async function invokeApp(app: express.Express, path: string) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("unexpected address");
    const res = await fetch(`http://127.0.0.1:${addr.port}${path}`);
    return {
      status: res.status,
      headers: res.headers,
      body: await res.json(),
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("api-gateway rate limiting", () => {
  it("enforces tier limits, returns 429 with Retry-After, and isolates auth vs ai vs health", async () => {
    const app = express();
    app.use(
      createRateLimitMiddleware(
        {
          enabled: true,
          windowMs: 60_000,
          authMax: 2,
          aiMax: 1,
          storageMax: 2,
          generalMax: 5,
        },
        undefined,
        new MemoryRateLimitCounter(),
      ),
    );
    app.get("/health/live", (_req, res) => res.json({ status: "live" }));
    app.get("/api/auth/login", (_req, res) => res.json({ ok: true }));
    app.get("/api/ai/chat", (_req, res) => res.json({ ok: true }));

    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("unexpected address");
      const base = `http://127.0.0.1:${addr.port}`;

      expect((await fetch(`${base}/api/auth/login`)).status).toBe(200);
      expect((await fetch(`${base}/api/auth/login`)).status).toBe(200);
      const blockedAuth = await fetch(`${base}/api/auth/login`);
      expect(blockedAuth.status).toBe(429);
      expect(Number(blockedAuth.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      expect(blockedAuth.headers.get("x-ratelimit-remaining")).toBe("0");

      // Separate bucket for /api/ai still succeeds on first hit then blocks on second
      expect((await fetch(`${base}/api/ai/chat`)).status).toBe(200);
      expect((await fetch(`${base}/api/ai/chat`)).status).toBe(429);

      // Health endpoints always bypass rate limiting
      for (let i = 0; i < 4; i++) {
        expect((await fetch(`${base}/health/live`)).status).toBe(200);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("is a no-op when disabled", async () => {
    const app = express();
    app.use(createRateLimitMiddleware({ enabled: false, windowMs: 60_000, authMax: 1, aiMax: 1, storageMax: 1, generalMax: 1 }));
    app.get("/api/auth/login", (_req, res) => res.json({ ok: true }));
    expect((await invokeApp(app, "/api/auth/login")).status).toBe(200);
    expect((await invokeApp(app, "/api/auth/login")).status).toBe(200);
  });
});
