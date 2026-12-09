import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { Telemetry } from "../../src/common/observability/telemetry";
import { RealtimeHub } from "../../src/gateway/realtime";
import { handshakeToken, originAllowed, SocialGateway } from "../../src/gateway/social.gateway";
import { parseClientEvent } from "../../src/gateway/socket-payloads";

const conversationId = "a1104000-0000-4000-8000-000000000005";

describe("socket handshake guard", () => {
  it("accepts the token only from handshake.auth.accessToken", () => {
    expect(handshakeToken({ auth: { accessToken: "abc" }, query: {} })).toBe("abc");
    expect(handshakeToken({ auth: {}, query: {} })).toBeUndefined();
    expect(handshakeToken({ auth: { accessToken: "" }, query: {} })).toBeUndefined();
    expect(handshakeToken({ auth: { accessToken: 42 }, query: {} })).toBeUndefined();
    expect(handshakeToken({ auth: { accessToken: "x".repeat(8193) }, query: {} })).toBeUndefined();
  });

  it("refuses the connection when a token is also put on the URL query string", () => {
    for (const key of ["accessToken", "token", "access_token", "authorization"])
      expect(handshakeToken({ auth: { accessToken: "abc" }, query: { [key]: "abc" } })).toBeUndefined();
  });

  it("requires an allowlisted Origin header", () => {
    const allowed = new Set(["http://localhost:5173"]);
    expect(originAllowed("http://localhost:5173", allowed)).toBe(true);
    expect(originAllowed("http://evil.example", allowed)).toBe(false);
    expect(originAllowed(undefined, allowed)).toBe(false);
    expect(originAllowed("http://localhost:5173/", allowed)).toBe(false);
  });

  it("attaches and tears down the Socket.IO Redis adapter cleanly", async () => {
    const telemetry = new Telemetry();
    const hub = new RealtimeHub();
    const gateway = new SocialGateway({ httpAdapter: undefined } as never, telemetry, {} as never, {} as never, hub);
    const http = createServer();
    (gateway as unknown as { adapterHost: { httpAdapter: { getHttpServer: () => unknown } } }).adapterHost = {
      httpAdapter: { getHttpServer: () => http },
    };
    gateway.onApplicationBootstrap();
    const quit = vi.fn(async () => "OK");
    const sub = { on: vi.fn(), connect: vi.fn(async () => undefined), quit, pSubscribe: vi.fn(async () => undefined), pUnsubscribe: vi.fn(async () => undefined), publish: vi.fn(async () => 0) };
    const pub = { on: vi.fn(), connect: vi.fn(async () => undefined), quit, duplicate: vi.fn(() => sub), publish: vi.fn(async () => 0) };
    const ioRef = (gateway as unknown as { io: { adapter: (...args: unknown[]) => unknown } }).io;
    const adapterSpy = vi.spyOn(ioRef, "adapter").mockImplementation(() => ioRef);

    expect(await gateway.enableRedisAdapter("redis://localhost:6379", () => pub as never)).toBe(true);
    expect(adapterSpy).toHaveBeenCalledTimes(1);
    await gateway.onModuleDestroy();
    expect(quit).toHaveBeenCalledTimes(2);
    http.close();
  });
});

describe("socket payload validation", () => {
  it("rejects client-supplied sender identity and unknown fields", () => {
    expect(
      parseClientEvent("sendMessage", {
        conversationId,
        clientMessageId: "message-0001",
        content: "hi",
        senderUserId: "forged",
      }),
    ).toBeUndefined();
    expect(parseClientEvent("joinConversation", { conversationId, userId: "x" })).toBeUndefined();
  });

  it("enforces formats and lengths", () => {
    expect(parseClientEvent("joinConversation", { conversationId: "room-1" })).toBeUndefined();
    expect(parseClientEvent("joinConversation", "not-an-object")).toBeUndefined();
    expect(parseClientEvent("sendMessage", { conversationId, clientMessageId: "short", content: "hi" })).toBeUndefined();
    expect(parseClientEvent("sendMessage", { conversationId, clientMessageId: "has space!", content: "hi" })).toBeUndefined();
    expect(parseClientEvent("sendMessage", { conversationId, clientMessageId: "message-0001", content: "" })).toBeUndefined();
    expect(
      parseClientEvent("sendMessage", { conversationId, clientMessageId: "message-0001", content: "x".repeat(4001) }),
    ).toBeUndefined();
    expect(parseClientEvent("markRead", { conversationId, messageId: "nope" })).toBeUndefined();
  });

  it("accepts well-formed payloads", () => {
    expect(parseClientEvent("sendMessage", { conversationId, clientMessageId: "message-0001", content: "hi" })).toEqual({
      event: "sendMessage",
      payload: { conversationId, clientMessageId: "message-0001", content: "hi" },
    });
    expect(parseClientEvent("markRead", { conversationId, messageId: conversationId })?.event).toBe("markRead");
  });
});
