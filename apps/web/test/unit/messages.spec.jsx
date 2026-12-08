import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";

const sockets = vi.hoisted(() => []);
vi.mock("socket.io-client", () => ({
  io: vi.fn((url, options) => {
    const handlers = {};
    const socket = {
      url,
      options,
      connected: false,
      sent: [],
      on(event, fn) {
        (handlers[event] ||= []).push(fn);
        return socket;
      },
      emit(event, payload) {
        socket.sent.push([event, payload]);
        return socket;
      },
      connect: vi.fn(() => {
        socket.connected = true;
        socket.server("connect");
      }),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
      removeAllListeners() {
        for (const key of Object.keys(handlers)) delete handlers[key];
      },
      server(event, payload) {
        if (event === "connect") socket.connected = true;
        for (const fn of handlers[event] || []) fn(payload);
      },
    };
    // The header bell's /notifications socket is covered by notifications.spec.
    if (options?.path !== "/notification-socket") sockets.push(socket);
    return socket;
  }),
}));

const { default: Messages } = await import("../../src/features/social/pages/Messages.jsx");

const CONV_ID = "66666666-6666-4666-8666-666666666666";
const POST_ID = "11111111-1111-4111-8111-111111111111";
let requests;

const reply = (config, data, status = 200) => ({ status, statusText: "OK", headers: {}, config, data });

beforeEach(() => {
  sockets.length = 0;
  requests = [];
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
  http.defaults.adapter = async (config) => {
    requests.push(config);
    switch (config.url) {
      case "/api/social/conversations":
        return reply(config, {
          items: [
            {
              id: CONV_ID,
              type: "PASS_BOOKING",
              contextId: POST_ID,
              memberUserIds: ["seller-1", "buyer-1"],
              writeAllowed: true,
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        });
      case `/api/social/conversations/${CONV_ID}/messages`:
        return reply(config, { items: [], nextCursor: null });
      case `/api/booking/pass-posts/${POST_ID}`:
        return reply(config, {
          id: POST_ID,
          sellerUserId: "seller-1",
          bookingSnapshot: { centerName: "Cầu Giấy", date: "2030-01-07", selections: [] },
        });
      case "/api/social/friendships":
        return reply(config, { items: [], nextCursor: null });
      case "/api/auth/refresh":
        return reply(config, {
          accessToken: "token-2",
          expiresIn: 900,
          profile: { userId: "buyer-1", name: "Người mua" },
        });
      default:
        return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
    }
  };
});
afterEach(() => {
  delete window.__BADMINTON_SESSION__;
});

function renderChat() {
  render(
    <MemoryRouter initialEntries={[`/messages/${CONV_ID}`]}>
      <SessionProvider session={{ profile: { userId: "buyer-1", name: "Người mua" } }}>
        <Routes>
          <Route path="/messages/:conversationId" element={<Messages />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("/messages chat", () => {
  it("connects to /social with handshake auth, joins the room, sends with clientMessageId and clears 'sending' on ack", async () => {
    renderChat();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    expect(socket.url).toBe("/social");
    expect(socket.options.path).toBe("/socket.io");
    const auth = vi.fn();
    socket.options.auth(auth);
    expect(auth).toHaveBeenCalledWith({ accessToken: "token-1" });

    act(() => socket.server("connect"));
    expect(socket.sent).toContainEqual(["joinConversation", { conversationId: CONV_ID }]);
    expect((await screen.findAllByText("Người bán seller-1")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Pass sân · Cầu Giấy · 07\/01\/2030/).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("Nội dung tin nhắn"), { target: { value: "Sân còn không bạn?" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi" }));
    const [, payload] = socket.sent.find(([event]) => event === "sendMessage");
    expect(payload).toEqual({ conversationId: CONV_ID, clientMessageId: expect.stringMatching(/^[A-Za-z0-9_-]{8,}$/), content: "Sân còn không bạn?" });
    expect(screen.getByText("Đang gửi...")).toBeInTheDocument();

    act(() =>
      socket.server("messageAck", {
        messageId: "99999999-9999-4999-8999-999999999999",
        clientMessageId: payload.clientMessageId,
        conversationId: CONV_ID,
      }),
    );
    expect(screen.queryByText("Đang gửi...")).not.toBeInTheDocument();

    // Server echo of our own message must not duplicate it.
    act(() =>
      socket.server("newMessage", {
        id: "99999999-9999-4999-8999-999999999999",
        conversationId: CONV_ID,
        senderUserId: "buyer-1",
        clientMessageId: payload.clientMessageId,
        content: "Sân còn không bạn?",
        createdAt: new Date().toISOString(),
      }),
    );
    expect(screen.getAllByText("Sân còn không bạn?")).toHaveLength(1);

    // A peer message is shown and marked read.
    act(() =>
      socket.server("newMessage", {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        conversationId: CONV_ID,
        senderUserId: "seller-1",
        clientMessageId: "peer-client-1",
        content: "Còn nhé",
        createdAt: new Date().toISOString(),
      }),
    );
    // In the thread and as the list preview.
    expect(screen.getAllByText("Còn nhé")).toHaveLength(2);
    expect(socket.sent).toContainEqual([
      "markRead",
      { conversationId: CONV_ID, messageId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
    ]);
  });

  it("locks the input when conversationUpdated says writeAllowed=false", async () => {
    renderChat();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    act(() => socket.server("connect"));
    await screen.findByRole("button", { name: "Gửi" });

    act(() => socket.server("conversationUpdated", { conversationId: CONV_ID, writeAllowed: false }));
    expect(screen.getByText("Bài pass đã đóng, cuộc trò chuyện chỉ đọc")).toBeInTheDocument();
    expect(screen.getByLabelText("Nội dung tin nhắn")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Gửi" })).not.toBeInTheDocument();
  });

  it("refreshes the token and reconnects after TOKEN_EXPIRED", async () => {
    renderChat();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    act(() => socket.server("connect"));
    act(() => {
      socket.connected = false;
      socket.server("error", { code: "TOKEN_EXPIRED", requestId: "r-1" });
    });
    await waitFor(() => expect(socket.connect).toHaveBeenCalled());
    expect(requests.some((r) => r.url === "/api/auth/refresh")).toBe(true);
    expect(window.__BADMINTON_SESSION__.accessToken).toBe("token-2");
    // Rejoins the open room after reconnecting.
    expect(socket.sent.filter(([e]) => e === "joinConversation")).toHaveLength(2);
  });
});
