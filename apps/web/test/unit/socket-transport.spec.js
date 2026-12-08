import { afterEach, describe, expect, it, vi } from "vitest";

// Browsers drop the Origin header on same-origin polling GETs, and both socket
// servers reject handshakes without an allowed Origin. Starting with polling
// therefore fails with 403 in a real browser; only the WebSocket upgrade
// always carries Origin.
const calls = vi.hoisted(() => []);
vi.mock("socket.io-client", () => ({
  io: vi.fn((url, options) => {
    calls.push({ url, options });
    return { on: vi.fn(), onAny: vi.fn(), off: vi.fn(), close: vi.fn(), disconnect: vi.fn(), removeAllListeners: vi.fn(), connected: false };
  }),
}));

afterEach(() => {
  calls.length = 0;
});

describe("socket transports", () => {
  it("chat socket connects over WebSocket only", async () => {
    const { connectSocialSocket } = await import("../../src/features/social/api/socket.js");
    connectSocialSocket();
    expect(calls.at(-1).options.transports).toEqual(["websocket"]);
  });

  it("notification socket connects over WebSocket only", async () => {
    const stream = await import("../../src/shared/notifications/notificationStream.js");
    const stop = stream.subscribeNotificationStream(() => {});
    expect(calls.at(-1).options.path).toBe("/notification-socket");
    expect(calls.at(-1).options.transports).toEqual(["websocket"]);
    if (typeof stop === "function") stop();
    stream.resetNotificationStream();
  });
});
