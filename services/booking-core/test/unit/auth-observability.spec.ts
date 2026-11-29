import { createLogger, createMetrics } from "@badminton/observability";
import { keys, signUser, testKey } from "../../../../packages/auth-contracts/test/keys";
import { Writable } from "node:stream";
import { verifyActor } from "../../src/common/auth/verify-actor";
import { validateEnvironment } from "../../src/common/config/environment";
beforeEach(() => {
  process.env.IDENTITY_TEST_JWKS = JSON.stringify(keys.jwks);
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = "postgresql://unused/ci";
});
test("verifies identity issuer, audience and canonical role", async () => {
  const token = signUser({ role: "user", authVersion: 0 }, {
    expiresIn: 900, subject: "user-1",
  });
  await expect(verifyActor(token)).resolves.toMatchObject({ userId: "user-1" });
  const forged = signUser({ role: "user", authVersion: 0 }, {
    expiresIn: 900, subject: "user-1",
  }, testKey(keys.kid));
  await expect(verifyActor(forged)).rejects.toThrow();
});
test("rejects an expired token, a missing role and unexpected issuer", async () => {
  for (const [payload, options] of [
    [{ role: "user", exp: 1 }, {}],
    [{}, { expiresIn: 900 }],
    [{ role: "user" }, { expiresIn: 900, issuer: "other" }],
  ] as const) {
    const token = signUser({ authVersion: 0, ...payload }, { subject: "user-1", ...options });
    await expect(verifyActor(token)).rejects.toThrow();
  }
});
test("production rejects the committed local example metrics token", () => {
  process.env.NODE_ENV = "production";
  process.env.METRICS_TOKEN = "local-monitoring-only";
  expect(() => validateEnvironment()).toThrow("example metrics token");
  delete process.env.METRICS_TOKEN;
});
test("redacts credentials while retaining structured request correlation", () => {
  let output = "";
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });
  const logger = createLogger(stream);
  logger.info(
    {
      authorization: "Bearer secret-value",
      cookie: "session=abc",
      password: "private",
      requestId: "request-123",
    },
    "http.request",
  );
  const record = JSON.parse(output);
  expect(record.authorization).toBe("[REDACTED]");
  expect(record.password).toBe("[REDACTED]");
  expect(record.requestId).toBe("request-123");
  expect(output).not.toContain("secret-value");
});
test("metrics are scoped to a registry and avoid user/court ID labels", async () => {
  const first = createMetrics(),
    second = createMetrics();
  first.transitions.inc({ action: "confirmed" });
  first.requests.inc({
    method: "GET",
    route: "/api/v1/bookings/:id",
    status: "200",
  });
  const output = await first.registry.metrics();
  expect(output).toContain("booking_core_transitions_total");
  expect(output).not.toContain("userId");
  expect(await second.registry.metrics()).not.toContain('action="confirmed"');
});
