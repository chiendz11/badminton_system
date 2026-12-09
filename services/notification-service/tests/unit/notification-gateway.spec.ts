import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SocketAuthError, type SocketActor } from "../../src/common/auth/verify-actor";
import { Telemetry } from "../../src/common/telemetry";
import { loadConfig } from "../../src/config";
import {
  handshakeToken,
  NotificationGateway,
  originAllowed,
  SOCKET_NAMESPACE,
  SOCKET_PATH,
} from "../../src/realtime/notification.gateway";
import { NotificationRealtime } from "../../src/realtime/notification-realtime";

const ORIGIN = "http://localhost:8082";
const counts = { unreadCount: 2, urgentUnreadCount: 1 };

let http: HttpServer;
let gateway: NotificationGateway;
let telemetry: Telemetry;
let base: string;
const sockets: Socket[] = [];
let expiresInMs = 60_000;

// Stand-in for the RS256 verifier: "good-<userId>" is valid, "down" means JWKS unavailable.
const verify = vi.fn(async (token: string): Promise<SocketActor> => {
  if (token === "down") throw new SocketAuthError("IDENTITY_UNAVAILABLE");
  if (!token.startsWith("good-")) throw new SocketAuthError("UNAUTHENTICATED");
  return { userId: token.slice(5), role: "user", expiresAt: Date.now() + expiresInMs } as SocketActor;
});

beforeAll(async () => {
  telemetry = new Telemetry();
  const config = loadConfig({ SOCKET_ALLOWED_ORIGINS: `${ORIGIN},http://localhost:5173` });
  const realtime = new NotificationRealtime({} as never, telemetry);
  vi.spyOn(realtime, "counts").mockResolvedValue(counts);
  gateway = new NotificationGateway({ httpAdapter: undefined } as never, telemetry, config, realtime, verify);
  http = createServer();
  gateway.attach(http);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
  expiresInMs = 60_000;
});

afterAll(async () => {
  await gateway.onModuleDestroy();
  await new Promise((resolve) => http.close(resolve));
});

function connect(options: {
  auth?: Record<string, unknown>;
  origin?: string | null;
  query?: Record<string, string>;
  namespace?: string;
}) {
  const socket = ioClient(base + (options.namespace ?? SOCKET_NAMESPACE), {
    path: SOCKET_PATH,
    transports: ["websocket"],
    auth: options.auth ?? {},
    extraHeaders: options.origin === null ? {} : { origin: options.origin ?? ORIGIN },
    query: options.query,
    reconnection: false,
    forceNew: true,
  });
  sockets.push(socket);
  return socket;
}

function outcome(socket: Socket): Promise<"connected" | string> {
  return new Promise((resolve) => {
    socket.once("connect", () => resolve("connected"));
    socket.once("connect_error", (error) => resolve(error.message));
  });
}

async function rejectedCount(reason: string) {
  const metric = await telemetry.metrics.socketRejected.get();
  return metric.values.find((v) => v.labels.reason === reason)?.value ?? 0;
}

describe("handshake helpers", () => {
  it("accepts only exact allowlisted origins and refuses a missing Origin", () => {
    const allowed = new Set([ORIGIN]);
    expect(originAllowed(ORIGIN, allowed)).toBe(true);
    expect(originAllowed("http://evil.test", allowed)).toBe(false);
    expect(originAllowed(`${ORIGIN}/`, allowed)).toBe(false);
    expect(originAllowed(undefined, allowed)).toBe(false);
  });

  it("reads the token from auth only and refuses any token on the query string", () => {
    expect(handshakeToken({ auth: { accessToken: "t" }, query: {} })).toBe("t");
    expect(handshakeToken({ auth: {}, query: {} })).toBeUndefined();
    expect(handshakeToken({ auth: { accessToken: "" } })).toBeUndefined();
    expect(handshakeToken({ auth: { accessToken: 42 } })).toBeUndefined();
    expect(handshakeToken({ auth: { accessToken: "t" }, query: { token: "t" } })).toBeUndefined();
    expect(handshakeToken({ auth: {}, query: { accessToken: "t" } })).toBeUndefined();
  });

  it("refuses a wildcard or malformed SOCKET_ALLOWED_ORIGINS at startup", () => {
    expect(() => loadConfig({ SOCKET_ALLOWED_ORIGINS: "*" })).toThrow(/SOCKET_ALLOWED_ORIGINS/);
    expect(() => loadConfig({ SOCKET_ALLOWED_ORIGINS: "http://localhost:5173/app" })).toThrow(/SOCKET_ALLOWED_ORIGINS/);
    expect(loadConfig({}).socketAllowedOrigins).toEqual(["http://localhost:5173"]);
    expect(loadConfig({ REDIS_URL: "redis://redis:6379/0" }).redisUrl).toBe("redis://redis:6379/0");
    expect(loadConfig({ SOCKET_IO_REDIS_ADAPTER_ENABLED: "false" }).socketIoRedisAdapterEnabled).toBe(false);
  });

  it("enables and tears down the Socket.IO Redis adapter cleanly", async () => {
    const t = new Telemetry();
    const cfg = loadConfig({ SOCKET_ALLOWED_ORIGINS: ORIGIN });
    const rt = new NotificationRealtime({} as never, t);
    const gw = new NotificationGateway({ httpAdapter: undefined } as never, t, cfg, rt, verify);
    const srv = createServer();
    const io = gw.attach(srv);
    const quit = vi.fn(async () => "OK");
    const sub = { on: vi.fn(), connect: vi.fn(async () => undefined), quit, pSubscribe: vi.fn(async () => undefined), pUnsubscribe: vi.fn(async () => undefined), publish: vi.fn(async () => 0) };
    const pub = { on: vi.fn(), connect: vi.fn(async () => undefined), quit, duplicate: vi.fn(() => sub), publish: vi.fn(async () => 0) };
    const adapterSpy = vi.spyOn(io, "adapter").mockImplementation(() => io as never);

    expect(await gw.enableRedisAdapter("redis://localhost:6379", () => pub as never)).toBe(true);
    expect(adapterSpy).toHaveBeenCalledTimes(1);
    await gw.onModuleDestroy();
    expect(quit).toHaveBeenCalledTimes(2);
    srv.close();
  });
});

describe("gateway authentication", () => {
  it("refuses a handshake without a token", async () => {
    const before = await rejectedCount("missing_token");
    expect(await outcome(connect({}))).toBe("UNAUTHENTICATED");
    expect(await rejectedCount("missing_token")).toBe(before + 1);
  });

  it("refuses a token sent on the query string, even with a valid auth token", async () => {
    expect(await outcome(connect({ query: { accessToken: "good-u1" } }))).toBe("UNAUTHENTICATED");
    expect(await outcome(connect({ auth: { accessToken: "good-u1" }, query: { token: "good-u1" } }))).toBe(
      "UNAUTHENTICATED",
    );
  });

  it("refuses an origin outside the allowlist and a missing Origin before the handshake", async () => {
    const before = await rejectedCount("origin");
    expect(await outcome(connect({ auth: { accessToken: "good-u1" }, origin: "http://evil.test" }))).not.toBe(
      "connected",
    );
    expect(await outcome(connect({ auth: { accessToken: "good-u1" }, origin: null }))).not.toBe("connected");
    expect(await rejectedCount("origin")).toBe(before + 2);
  });

  it("refuses invalid tokens and reports an unavailable JWKS distinctly", async () => {
    expect(await outcome(connect({ auth: { accessToken: "forged" } }))).toBe("UNAUTHENTICATED");
    expect(await outcome(connect({ auth: { accessToken: "down" } }))).toBe("IDENTITY_UNAVAILABLE");
  });

  it("refuses the default namespace", async () => {
    expect(await outcome(connect({ auth: { accessToken: "good-u1" }, namespace: "/" }))).toBe("NAMESPACE_NOT_FOUND");
  });

  it("accepts a valid token, joins the user's room and sends the current totals", async () => {
    const socket = connect({ auth: { accessToken: "good-u1" } });
    const state = new Promise((resolve) => socket.once("notification.read-state", resolve));
    expect(await outcome(socket)).toBe("connected");
    expect(await state).toEqual(counts);
  });

  it("emits TOKEN_EXPIRED and disconnects when the token expires", async () => {
    expiresInMs = 300;
    const socket = connect({ auth: { accessToken: "good-u2" } });
    const error = new Promise((resolve) => socket.once("error", resolve));
    const closed = new Promise((resolve) => socket.once("disconnect", resolve));
    expect(await outcome(socket)).toBe("connected");
    expect(await error).toEqual({ code: "TOKEN_EXPIRED", requestId: expect.any(String) });
    expect(await closed).toBe("io server disconnect");
  });
});

describe("realtime push is best effort", () => {
  const doc = {
    _id: "a1104000-0000-4000-8000-0000000000a1",
    eventId: "a1104000-0000-4000-8000-0000000000e1",
    type: "booking.reminder.v1",
    recipientUserId: "u-online",
    channel: "IN_APP",
    title: "Sắp đến giờ chơi",
    message: "Lịch chơi của bạn bắt đầu lúc 18:00.",
    priority: "HIGH",
    deepLink: null,
    isRead: false,
    readAt: null,
    createdAt: new Date("2026-12-08T08:00:00Z"),
  } as never;

  function hub(to: () => unknown, countDocuments = vi.fn().mockResolvedValue(1)) {
    const t = new Telemetry();
    const realtime = new NotificationRealtime({ countDocuments } as never, t);
    const rooms = new Set(["user:u-online"]);
    realtime.attach({ adapter: { rooms }, to } as never);
    return { realtime, t, countDocuments };
  }

  it("resolves and counts a failure when the emit throws", async () => {
    const { realtime, t } = hub(() => {
      throw new Error("adapter down");
    });
    await expect(realtime.notifyCreated([doc])).resolves.toBeUndefined();
    await expect(realtime.notifyReadState("u-online")).resolves.toBeUndefined();
    const failures = (await t.metrics.realtimeEmitFailures.get()).values;
    expect(failures.map((v) => [v.labels.event, v.value]).sort()).toEqual([
      ["notification.created", 1],
      ["notification.read-state", 1],
    ]);
  });

  it("skips offline recipients and EMAIL rows without querying counts", async () => {
    const emit = vi.fn();
    const { realtime, countDocuments } = hub(() => ({ emit }));
    await realtime.notifyCreated([
      { ...(doc as object), recipientUserId: "u-offline" } as never,
      { ...(doc as object), channel: "EMAIL" } as never,
    ]);
    expect(countDocuments).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
    await realtime.notifyCreated([doc]);
    expect(emit).toHaveBeenCalledWith("notification.created", {
      notification: expect.objectContaining({ id: "a1104000-0000-4000-8000-0000000000a1", isRead: false }),
      unreadCount: 1,
      urgentUnreadCount: 1,
    });
  });
});
