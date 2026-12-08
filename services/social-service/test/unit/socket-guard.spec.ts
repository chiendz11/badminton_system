import { describe, expect, it } from "vitest";
import { handshakeToken, originAllowed } from "../../src/gateway/social.gateway";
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
