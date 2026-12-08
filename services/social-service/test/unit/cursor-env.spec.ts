import { describe, expect, it } from "vitest";
import { validateEnvironment } from "../../src/common/config/environment";
import { decodeCursor, encodeCursor, page } from "../../src/common/http/cursor";

describe("cursor", () => {
  it("round-trips and rejects tampering", () => {
    const position = { at: new Date("2026-12-07T10:00:00Z"), id: "abc" };
    expect(decodeCursor(encodeCursor(position))).toEqual(position);
    expect(() => decodeCursor("not-base64-json")).toThrow();
    expect(() => decodeCursor(Buffer.from('["x","y"]').toString("base64url"))).toThrow();
  });

  it("emits nextCursor only when more rows exist", () => {
    const rows = [1, 2, 3].map((n) => ({ at: new Date(n), id: String(n) }));
    expect(page(rows, 3, (r) => r).nextCursor).toBeNull();
    expect(page(rows, 2, (r) => r).nextCursor).not.toBeNull();
  });
});

describe("environment validation", () => {
  it("rejects wildcard origins and partial M2M configuration", () => {
    expect(() => validateEnvironment({ MONGODB_URI: "mongodb://x", SOCKET_ALLOWED_ORIGINS: "*" })).toThrow(/must not contain/);
    expect(() => validateEnvironment({ MONGODB_URI: "mongodb://x", M2M_CLIENT_ID: "social-service" })).toThrow(/configured together/);
    expect(() => validateEnvironment({ MONGODB_URI: "mongodb://x", NODE_ENV: "production" })).toThrow(/METRICS_TOKEN/);
  });

  it("accepts a complete local configuration", () => {
    expect(() =>
      validateEnvironment({
        MONGODB_URI: "mongodb://x",
        SOCKET_ALLOWED_ORIGINS: "http://localhost:5173,http://localhost:8080",
        BOOKING_CORE_INTERNAL_URL: "http://api:3000",
        IDENTITY_TOKEN_URL: "http://identity:8084/oauth/token",
        M2M_CLIENT_ID: "social-service",
        M2M_CLIENT_SECRET: "x".repeat(32),
      }),
    ).not.toThrow();
  });
});
