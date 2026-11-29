import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import os from "node:os";
import { createRequire } from "node:module";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../../../..");
const runId = "identity-authorization-" + randomUUID().slice(0, 8);
const containers = [];
let prisma, database, state;
const identityRequire = createRequire(
  path.join(root, "services/identity/package.json"),
);
const { PrismaClient } = identityRequire("./generated/client");
const { hash } = identityRequire("bcryptjs");
const jwt = identityRequire("jsonwebtoken");
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const signingKid = "system-test-key";
const children = [];
const checks = [];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const port = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const value = server.address().port;
      server.close(() => resolve(value));
    });
  });
async function start(service, number, env) {
  const file = path.join(os.tmpdir(), `${runId}-${service}.log`);
  const descriptor = fs.openSync(file, "a");
  const child = spawn(process.execPath, ["dist/main.js"], {
    cwd: path.join(root, "services", service),
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(number),
      ...(service === "identity" ? {
        JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
        JWT_KEY_ID: signingKid,
      } : {}),
      RABBITMQ_URL: "",
      ...env,
    },
    stdio: ["ignore", descriptor, descriptor],
    windowsHide: true,
  });
  fs.closeSync(descriptor);
  children.push(child);
  const health = service === "identity" ? "/health/ready" : "/health/live";
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null)
      throw Error(
        `${service} startup failed: ${fs.readFileSync(file, "utf8").slice(-4000)}`,
      );
    try {
      const response = await fetch(`http://127.0.0.1:${number}${health}`);
      if (response.ok) return child;
    } catch {}
    await pause(250);
  }
  throw Error(
    `${service} readiness timeout: ${fs.readFileSync(file, "utf8").slice(-4000)}`,
  );
}
async function request(
  base,
  method,
  url,
  body,
  token,
  status = 200,
  extraHeaders = {},
) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.equal(response.status, status, `${method} ${url}: ${text}`);
  return text ? JSON.parse(text) : undefined;
}
function pass(message) {
  checks.push(message);
  console.log("PASS " + message);
}
async function findMail(predicate) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const mailbox = await (
      await fetch("http://" + state.mailPort + "/api/v1/messages")
    ).json();
    const message = mailbox.messages.find(predicate);
    if (message) return message;
    await pause(100);
  }
  throw Error("Expected Mailpit message was not indexed before the deadline");
}
async function main() {
  const docker = (...args) =>
    execFileSync("docker", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const pg = runId + "-pg",
    mailContainer = runId + "-mail";
  docker(
    "run",
    "-d",
    "--rm",
    "--name",
    pg,
    "-p",
    "127.0.0.1::5432",
    "-e",
    "POSTGRES_USER=identity",
    "-e",
    "POSTGRES_PASSWORD=isolated_test",
    "-e",
    "POSTGRES_DB=identity_w10_test",
    "postgres:16-alpine",
  );
  containers.push(pg);
  docker(
    "run",
    "-d",
    "--rm",
    "--name",
    mailContainer,
    "-p",
    "127.0.0.1::8025",
    "ghcr.io/axllent/mailpit:v1.33.1",
  );
  containers.push(mailContainer);
  for (let attempt = 0; ; attempt++) {
    try {
      docker("exec", pg, "pg_isready", "-h", "127.0.0.1", "-U", "identity");
      break;
    } catch {
      if (attempt >= 80) throw Error("Test PostgreSQL readiness timeout");
      await pause(250);
    }
  }
  docker("exec", pg, "createdb", "-U", "identity", "booking_w10_test");
  state = {
    pgPort: docker("port", pg, "5432/tcp"),
    mailPort: docker("port", mailContainer, "8025/tcp"),
  };
  database = "postgresql://identity:isolated_test@" + state.pgPort;
  for (const [service, dbName] of [
    ["identity", "identity_w10_test"],
    ["booking-core", "booking_w10_test"],
  ]) {
    const packageRequire = createRequire(
      path.join(root, "services", service, "package.json"),
    );
    execFileSync(
      process.execPath,
      [packageRequire.resolve("prisma/build/index.js"), "migrate", "deploy"],
      {
        cwd: path.join(root, "services", service),
        env: { ...process.env, DATABASE_URL: database + "/" + dbName },
        stdio: "pipe",
      },
    );
  }
  prisma = new PrismaClient({
    datasources: { db: { url: database + "/identity_w10_test" } },
  });
  const ip = await port(),
    cp = await port(),
    gp = await port();
  const identity = `http://127.0.0.1:${ip}`,
    core = `http://127.0.0.1:${cp}`,
    gateway = `http://127.0.0.1:${gp}`;
  const clients = ["booking-core", "api-gateway"].map((clientId) => ({
    clientId,
    clientSecret: `isolated-test-${clientId}-secret00000000`,
    allowedScopes: ["identity:users:read"],
    allowedAudiences: ["badminton-identity-api"],
  }));
  const bookingReader = {
    clientId: "system-test-booking-reader",
    clientSecret: "isolated-system-test-booking-reader-secret",
    allowedScopes: ["booking:centers:ownership:read"],
    allowedAudiences: ["badminton-booking-core-api"],
  };
  clients.push(bookingReader);
  const clientEnv = (id) => ({
    IDENTITY_TOKEN_URL: identity + "/oauth/token",
    M2M_CLIENT_ID: id,
    M2M_CLIENT_SECRET: clients.find((client) => client.clientId === id).clientSecret,
  });
  const identityEnv = {
    M2M_CLIENTS_JSON: JSON.stringify(clients),
    DATABASE_URL: database + "/identity_w10_test",
    MAILPIT_URL: "http://" + state.mailPort,
    COOKIE_SECURE: "true",
  };
  let identityProcess = await start("identity", ip, identityEnv);
  await start("booking-core", cp, {
    ...clientEnv("booking-core"),
    DATABASE_URL: database + "/booking_w10_test",
    IDENTITY_INTERNAL_URL: identity,
    IDENTITY_JWKS_URL: identity + "/.well-known/jwks.json",
  });
  await start("api-gateway", gp, {
    ...clientEnv("api-gateway"),
    IDENTITY_SERVICE_URL: identity,
    IDENTITY_JWKS_URL: identity + "/.well-known/jwks.json",
    BOOKING_CORE_URL: core,
  });
  const password = "Isolated-live-test1!";
  const passwordHash = await hash(password, 4);
  const suffix = Date.now();
  const users = await Promise.all(
    ["super_admin", "center_manager", "user", "center_manager", "user"].map(
      (role, index) =>
        prisma.user.create({
          data: {
            role,
            email: `account-${suffix}-${index}@example.test`,
            passwordHash,
            isVerified: true,
            profile: { create: { name: `Account ${index}` } },
          },
        }),
    ),
  );
  const [admin, manager, customer, replacement, otherCustomer] = users;
  const login = async (user) =>
    (
      await request(gateway, "POST", "/api/auth/login", {
        email: user.email,
        password,
      })
    ).accessToken;
  const adminToken = await login(admin),
    managerToken = await login(manager),
    customerToken = await login(customer),
    replacementToken = await login(replacement);
  pass(
    "Identity, Gateway and Core boot with distinct OAuth clients and real DB-backed login",
  );
  const centerData = {
    name: "Isolated integration center",
    address: "123 Test Address",
    phone: "0912345678",
    managerId: manager.id,
    totalCourts: 1,
    isActive: true,
  };
  await request(
    core,
    "POST",
    "/api/v1/centers",
    { ...centerData, managerId: admin.id },
    adminToken,
    400,
  );
  await request(
    core,
    "POST",
    "/api/v1/centers",
    { ...centerData, managerId: customer.id },
    adminToken,
    400,
  );
  const center = await request(
    core,
    "POST",
    "/api/v1/centers",
    centerData,
    adminToken,
    201,
  );
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${center.id}`,
    { description: "Manager operation" },
    managerToken,
  );
  pass(
    "Only verified active center_manager can be assigned; manager operates the assigned center",
  );
  const serviceToken = (await request(identity, "POST", "/oauth/token", {
    grant_type: "client_credentials",
    client_id: bookingReader.clientId,
    client_secret: bookingReader.clientSecret,
    scope: bookingReader.allowedScopes[0],
    audience: bookingReader.allowedAudiences[0],
  })).access_token;
  const lookup = await request(core, "GET", `/internal/booking/centers/${center.id}/ownership`,
    undefined, serviceToken);
  assert.equal(lookup.managerId, manager.id);
  await request(core, "GET", `/internal/booking/centers/${center.id}/customers?date=2030-01-08`,
    undefined, serviceToken, 403);
  await request(identity, "GET", `/internal/identity/users/${manager.id}`,
    undefined, serviceToken, 401);
  await request(identity, "GET", "/api/v1/me", undefined, serviceToken, 401);
  await request(core, "GET", "/api/v1/bookings/me", undefined, serviceToken, 401);
  await request(gateway, "GET", "/api/identity/me", undefined, serviceToken, 401);
  pass("A real Identity-issued M2M JWT is accepted by Booking Core only for its audience and route scope");
  const otherToken = await login(otherCustomer);
  const otherCenter = await request(
    core,
    "POST",
    "/api/v1/centers",
    { ...centerData, name: "Other center", managerId: replacement.id },
    adminToken,
    201,
  );
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${otherCenter.id}`,
    { description: "Cross-center attack" },
    managerToken,
    403,
  );
  await request(
    core,
    "POST",
    "/api/v1/centers",
    centerData,
    customerToken,
    403,
    { "x-user-role": "super_admin", "x-user-id": admin.id },
  );
  await request(
    gateway,
    "PATCH",
    "/api/identity/me",
    { name: "Untrusted", role: "super_admin" },
    customerToken,
    400,
  );
  assert.equal(
    (await prisma.user.findUnique({ where: { id: customer.id } })).role,
    "user",
  );
  const forged = jwt.sign(
    { role: "super_admin", authVersion: 0 },
    "legacy-test-secret",
    {
      subject: customer.id,
      issuer: "badminton-identity",
      audience: "badminton-system",
      expiresIn: 900,
    },
  );
  await request(gateway, "GET", "/api/identity/users", undefined, forged, 401);
  await request(
    core,
    "GET",
    "/api/v1/centers?managed=true",
    undefined,
    forged,
    401,
  );
  const noExpiry = jwt.sign(
    { role: "user", authVersion: 0 },
    privateKey,
    {
      algorithm: "RS256",
      keyid: signingKid,
      subject: customer.id,
      issuer: "badminton-identity",
      audience: "badminton-system",
    },
  );
  await request(
    core,
    "GET",
    "/api/v1/centers?managed=true",
    undefined,
    noExpiry,
    401,
  );
  await request(gateway, "GET", "/api/identity/me", undefined, noExpiry, 401);
  const bookingDate = new Date(Date.now() + 2 * 86400000)
    .toISOString()
    .slice(0, 10);
  const held = await request(
    core,
    "POST",
    "/api/v1/reservations",
    {
      centerId: center.id,
      date: bookingDate,
      selections: [{ courtId: center.courts[0].id, slots: [600] }],
    },
    customerToken,
    201,
    { "Idempotency-Key": "identity-idor-system-hold" },
  );
  await request(
    core,
    "POST",
    `/api/v1/reservations/${held.id}/confirm`,
    {},
    otherToken,
    404,
  );
  const booking = await request(
    core,
    "POST",
    `/api/v1/reservations/${held.id}/confirm`,
    {},
    customerToken,
  );
  const own = await request(
    core,
    "GET",
    `/api/v1/bookings/${booking.id}`,
    undefined,
    customerToken,
  );
  assert.equal(own.userId, customer.id);
  await request(
    core,
    "GET",
    `/api/v1/bookings/${booking.id}`,
    undefined,
    otherToken,
    403,
  );
  await request(
    gateway,
    "GET",
    `/api/user/${customer.id}/booking-history`,
    undefined,
    otherToken,
    403,
  );
  await request(
    identity,
    "GET",
    `/internal/identity/users/${customer.id}`,
    undefined,
    customerToken,
    401,
  );
  await request(
    gateway,
    "GET",
    `/internal/identity/users/${customer.id}`,
    undefined,
    adminToken,
    404,
  );
  await request(
    core,
    "GET",
    `/internal/booking/centers/${center.id}/ownership`,
    undefined,
    adminToken,
    401,
  );
  pass(
    "Real IDOR, cross-center access, forged role/header, missing-expiry token and internal route attacks are rejected",
  );
  await request(
    gateway,
    "PATCH",
    `/api/identity/users/${customer.id}/status`,
    { isActive: false, reason: "Test immediate ban" },
    adminToken,
  );
  await request(
    gateway,
    "GET",
    "/api/identity/me",
    undefined,
    customerToken,
    401,
  );
  await request(
    core,
    "GET",
    "/api/v1/centers?managed=true",
    undefined,
    customerToken,
    401,
  );
  await request(
    core,
    "GET",
    "/API/v1/centers?managed=true",
    undefined,
    customerToken,
    401,
  );
  await request(
    gateway,
    "PATCH",
    `/api/identity/users/${customer.id}/status`,
    { isActive: true, reason: "Test restore" },
    adminToken,
  );
  await request(
    core,
    "GET",
    "/api/v1/centers?managed=true",
    undefined,
    customerToken,
    401,
  );
  await login(customer);
  pass(
    "Ban applies on next Gateway/Core request and old access tokens remain invalid after unban",
  );
  const result = await request(
    gateway,
    "PUT",
    `/api/identity/users/${manager.id}/role`,
    { role: "user", reason: "Contract violation test" },
    adminToken,
  );
  assert.equal(result.notificationEmailSent, true);
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${center.id}`,
    { description: "Denied stale role" },
    managerToken,
    401,
  );
  await request(
    gateway,
    "GET",
    "/api/identity/users",
    undefined,
    managerToken,
    401,
  );
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${center.id}`,
    { description: "Platform temporary takeover" },
    adminToken,
  );
  await request(
    gateway,
    "PUT",
    `/api/identity/users/${manager.id}/role`,
    {
      role: "center_manager",
      reason: "New role without automatic reassignment",
    },
    adminToken,
  );
  const restoredManagerToken = await login(manager);
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${center.id}`,
    { description: "Old assignment cannot revive" },
    restoredManagerToken,
    403,
  );
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${center.id}`,
    { managerId: replacement.id },
    adminToken,
  );
  await request(
    core,
    "PATCH",
    `/api/v1/centers/${center.id}`,
    { description: "New manager operation" },
    replacementToken,
  );
  await findMail(
    (message) =>
      message.Subject === "Thông báo chuẩn bị thu hồi quyền quản lý trung tâm",
  );
  pass(
    "Demotion notice arrives in Mailpit, old rights stop, platform takes over and hands over to replacement",
  );
  const legacy = await prisma.user.create({
    data: {
      email: `legacy-${suffix}@example.test`,
      role: "user",
      passwordHash,
      isVerified: false,
      profile: { create: { name: "Legacy unverified" } },
    },
  });
  await request(
    gateway,
    "POST",
    "/api/auth/login",
    { email: legacy.email, password },
    undefined,
    401,
  );
  await request(
    gateway,
    "POST",
    "/api/auth/resend-verification",
    { email: legacy.email },
    undefined,
    202,
  );
  const mail = await findMail((message) =>
    message.To.some((recipient) => recipient.Address === legacy.email),
  );
  assert.ok(mail, "Legacy first verification email missing");
  const detail = await (
    await fetch("http://" + state.mailPort + "/api/v1/message/" + mail.ID)
  ).json();
  const match = detail.Text.match(/http[^\s]+#token=([A-Za-z0-9_-]{43})/);
  assert.ok(match, "Verification link missing");
  await request(
    gateway,
    "POST",
    "/api/auth/verify-email",
    { token: match[1] },
    undefined,
    204,
  );
  await login(legacy);
  pass(
    "Legacy accounts must verify; resend issues their first token and verification restores login",
  );
  const cookieUser = await prisma.user.create({
    data: {
      email: `cookies-${suffix}@example.test`,
      passwordHash,
      isVerified: true,
      profile: { create: { name: "Cookie security test" } },
    },
  });
  async function sessionCall(route, body, cookie, expected = 200) {
    const response = await fetch(gateway + "/api/auth/" + route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body || {}),
    });
    assert.equal(response.status, expected, "Session API status for " + route);
    const header = response.headers.get("set-cookie");
    const content = await response.text();
    return {
      cookie: header?.split(";")[0],
      header,
      data: content ? JSON.parse(content) : undefined,
    };
  }
  const cookieLogin = () =>
    sessionCall("login", { email: cookieUser.email, password });
  const first = await cookieLogin();
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/api/auth"])
    assert.ok(first.header.includes(flag), "Missing cookie flag " + flag);
  assert.ok(!first.header.includes("Domain="), "Cookie is host-scoped");
  const rotated = await sessionCall("refresh", undefined, first.cookie);
  assert.ok(rotated.cookie !== first.cookie, "Refresh cookie must rotate");
  await sessionCall("refresh", undefined, first.cookie, 401);
  await sessionCall("refresh", undefined, rotated.cookie, 401);
  const concurrent = await cookieLogin();
  const attempts = await Promise.all(
    [0, 1].map(() =>
      fetch(gateway + "/api/auth/refresh", {
        method: "POST",
        headers: { Cookie: concurrent.cookie },
      }),
    ),
  );
  assert.deepEqual(
    attempts.map((response) => response.status).sort(),
    [200, 401],
  );
  const successful = attempts.find((response) => response.status === 200);
  const concurrentCookie = successful.headers.get("set-cookie").split(";")[0];
  await Promise.all(attempts.map((response) => response.arrayBuffer()));
  await sessionCall("refresh", undefined, concurrentCookie, 401);
  const last = await cookieLogin();
  const logout = await sessionCall("logout", undefined, last.cookie, 204);
  assert.ok(
    logout.header.includes("Expires=Thu, 01 Jan 1970"),
    "Logout expires refresh cookie",
  );
  await sessionCall("refresh", undefined, last.cookie, 401);
  await sessionCall("logout", undefined, undefined, 204);
  pass(
    "Real Secure/HttpOnly/SameSite/path cookie attributes, rotation, sequential/concurrent reuse and idempotent logout verified",
  );
  identityProcess.kill();
  await new Promise((resolve) => identityProcess.once("exit", resolve));
  await request(gateway, "GET", "/api/identity/me", undefined, adminToken, 503);
  await request(
    core,
    "GET",
    "/api/v1/centers?managed=true",
    undefined,
    adminToken,
    503,
  );
  identityProcess = await start("identity", ip, identityEnv);
  await request(
    core,
    "GET",
    "/api/v1/centers?managed=true",
    undefined,
    adminToken,
  );
  pass(
    "Identity outage fails closed at both boundaries and recovers after restart",
  );
  console.log(`SYSTEM AUTHORIZATION CHECKS PASSED ${checks.length}`);
}
main()
  .catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const child of children) if (child.exitCode === null) child.kill();
    await prisma?.$disconnect();
    for (const name of containers.reverse()) {
      try {
        execFileSync("docker", ["rm", "-f", name], { stdio: "pipe" });
      } catch {
        console.error("Could not remove test container " + name);
      }
    }
  });
