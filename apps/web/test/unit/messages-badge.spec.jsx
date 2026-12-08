import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import Header, { SOCIAL_UNREAD_EVENT as HEADER_EVENT, UNREAD_POLL_MS } from "../../src/shared/ui/Header.jsx";
import { requestUnreadRefresh, SOCIAL_UNREAD_EVENT } from "../../src/features/social/unreadMessages.js";
import { relativeTime } from "../../src/features/social/ui/conversationLabel.js";

const sockets = vi.hoisted(() => []);
vi.mock("socket.io-client", () => ({
  io: vi.fn((url, options) => {
    const handlers = {};
    const socket = {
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
      connect: vi.fn(),
      disconnect: vi.fn(),
      removeAllListeners() {
        for (const key of Object.keys(handlers)) delete handlers[key];
      },
      server(event, payload) {
        if (event === "connect") socket.connected = true;
        for (const fn of handlers[event] || []) fn(payload);
      },
    };
    if (options?.path !== "/notification-socket") sockets.push(socket);
    return socket;
  }),
}));

const { default: Messages } = await import("../../src/features/social/pages/Messages.jsx");

const ME = "me-1";
const ROOM_A = "66666666-6666-4666-8666-00000000000a";
const ROOM_B = "66666666-6666-4666-8666-00000000000b";
const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
const room = (id, peer, peerName, extra) => ({
  id,
  type: "PRIVATE",
  memberUserIds: [ME, peer],
  members: [
    { userId: ME, displayName: "Tôi" },
    { userId: peer, displayName: peerName },
  ],
  writeAllowed: true,
  updatedAt: extra.lastMessage?.createdAt ?? minutesAgo(60),
  ...extra,
});

let requests;
let unreadTotal;
const reply = (config, data, status = 200) => ({ status, statusText: "OK", headers: {}, config, data });

beforeEach(() => {
  sockets.length = 0;
  requests = [];
  unreadTotal = 3;
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
  http.defaults.adapter = async (config) => {
    requests.push(config);
    switch (config.url) {
      case "/api/social/conversations":
        return reply(config, {
          items: [
            room(ROOM_A, "u-an", "Nguyễn Văn An", {
              unreadCount: 3,
              lastMessage: { id: "m-3", senderUserId: "u-an", body: "Tối nay đánh sân 3 nhé", createdAt: minutesAgo(5) },
            }),
            room(ROOM_B, "u-binh", null, {
              unreadCount: 0,
              lastMessage: { id: "m-9", senderUserId: ME, body: "Ok bạn", createdAt: minutesAgo(30) },
            }),
          ],
          nextCursor: null,
        });
      case `/api/social/conversations/${ROOM_A}/messages`:
        return reply(config, {
          items: [
            { id: "99999999-9999-4999-8999-000000000004", conversationId: ROOM_A, senderUserId: ME, clientMessageId: "c-4", content: "Ừ", createdAt: minutesAgo(4) },
            { id: "99999999-9999-4999-8999-000000000003", conversationId: ROOM_A, senderUserId: "u-an", clientMessageId: "c-3", content: "Tối nay đánh sân 3 nhé", createdAt: minutesAgo(5) },
          ],
          nextCursor: null,
        });
      case "/api/social/friendships":
        return reply(config, { items: [], nextCursor: null });
      case "/api/social/conversations/unread-count":
        return reply(config, { unreadCount: unreadTotal, conversationsWithUnread: unreadTotal ? 1 : 0 });
      default:
        return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
    }
  };
});
afterEach(() => {
  delete window.__BADMINTON_SESSION__;
  vi.useRealTimers();
});

function renderAt(path) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider session={{ profile: { userId: ME, name: "Tôi" } }}>
        <Routes>
          <Route path="/messages" element={<Messages />} />
          <Route path="/messages/:conversationId" element={<Messages />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

const list = () => screen.getByRole("complementary", { name: "Danh sách cuộc trò chuyện" });
const item = (title) => within(list()).getByText(title).closest("button");
const unreadCalls = () => requests.filter((r) => r.url === "/api/social/conversations/unread-count");

describe("conversation list", () => {
  it("shows real names, the last message with relative time and the unread count", async () => {
    renderAt("/messages");
    const an = await waitFor(() => item("Nguyễn Văn An"));
    expect(within(an).getByText("Tối nay đánh sân 3 nhé")).toBeInTheDocument();
    expect(within(an).getByText("5 phút")).toBeInTheDocument();
    expect(within(an).getByLabelText("3 tin chưa đọc")).toHaveTextContent("3");
    // No name from the directory: short id fallback; own last message is prefixed.
    const binh = item("Bạn bè u-binh");
    expect(within(binh).getByText("Bạn: Ok bạn")).toBeInTheDocument();
    expect(within(binh).queryByLabelText(/tin chưa đọc/)).not.toBeInTheDocument();
  });

  it("opening a conversation clears its count and marks the newest message from the peer read", async () => {
    renderAt("/messages");
    fireEvent.click(await waitFor(() => item("Nguyễn Văn An")));
    await waitFor(() => expect(sockets).toHaveLength(1));
    await waitFor(() =>
      expect(sockets[0].sent).toContainEqual([
        "markRead",
        { conversationId: ROOM_A, messageId: "99999999-9999-4999-8999-000000000003" },
      ]),
    );
    expect(within(item("Nguyễn Văn An")).queryByLabelText(/tin chưa đọc/)).not.toBeInTheDocument();
  });

  it("a newMessage for a room that is not open raises its count and preview; our own readReceipt clears it", async () => {
    renderAt(`/messages/${ROOM_A}`);
    await waitFor(() => expect(sockets).toHaveLength(1));
    await waitFor(() => item("Bạn bè u-binh"));
    act(() =>
      sockets[0].server("newMessage", {
        id: "99999999-9999-4999-8999-000000000010",
        conversationId: ROOM_B,
        senderUserId: "u-binh",
        clientMessageId: "c-10",
        content: "Mai rảnh không?",
        createdAt: new Date().toISOString(),
      }),
    );
    const binh = item("Bạn bè u-binh");
    expect(within(binh).getByText("Mai rảnh không?")).toBeInTheDocument();
    expect(within(binh).getByText("Vừa xong")).toBeInTheDocument();
    expect(within(binh).getByLabelText("1 tin chưa đọc")).toBeInTheDocument();
    // Read in another tab: the server echoes our readReceipt to our personal room.
    act(() => sockets[0].server("readReceipt", { conversationId: ROOM_B, userId: ME, messageId: "99999999-9999-4999-8999-000000000010" }));
    expect(within(item("Bạn bè u-binh")).queryByLabelText(/tin chưa đọc/)).not.toBeInTheDocument();
  });
});

describe("relativeTime", () => {
  it("formats minutes, hours, yesterday and dates", () => {
    const now = new Date(2026, 11, 8, 15, 0).getTime();
    expect(relativeTime(new Date(now - 20_000).toISOString(), now)).toBe("Vừa xong");
    expect(relativeTime(new Date(now - 7 * 60_000).toISOString(), now)).toBe("7 phút");
    expect(relativeTime(new Date(2026, 11, 8, 10, 0).toISOString(), now)).toBe("5 giờ");
    expect(relativeTime(new Date(2026, 11, 7, 22, 0).toISOString(), now)).toBe("Hôm qua");
    expect(relativeTime(new Date(2026, 10, 2, 9, 0).toISOString(), now)).toBe("02/11");
    expect(relativeTime(new Date(2025, 0, 5).toISOString(), now)).toBe("05/01/2025");
    expect(relativeTime("không phải ngày", now)).toBe("");
  });
});

describe("Header 'Tin nhắn' badge", () => {
  function renderHeader(session) {
    render(
      <MemoryRouter>
        <SessionProvider session={session}>
          <Header />
        </SessionProvider>
      </MemoryRouter>,
    );
  }

  it("shows the unread total from unread-count with an accessible label", async () => {
    renderHeader({ profile: { userId: ME, name: "Tôi" } });
    const link = await screen.findByRole("link", { name: "Tin nhắn, 3 tin chưa đọc" });
    expect(link).toHaveAttribute("href", "/messages");
    expect(within(link).getByTestId("messages-unread-badge")).toHaveTextContent("3");
  });

  it("refetches when the chat page signals and hides the badge at 0", async () => {
    expect(HEADER_EVENT).toBe(SOCIAL_UNREAD_EVENT);
    renderHeader({ profile: { userId: ME, name: "Tôi" } });
    await screen.findByRole("link", { name: "Tin nhắn, 3 tin chưa đọc" });
    unreadTotal = 0;
    requestUnreadRefresh();
    await waitFor(() => expect(screen.getByRole("link", { name: "Tin nhắn" })).toBeInTheDocument());
    expect(screen.queryByTestId("messages-unread-badge")).not.toBeInTheDocument();
    // Mount + the signalled refetch (a debounced signal left by an earlier test may add one).
    expect(unreadCalls().length).toBeGreaterThanOrEqual(2);
  });

  it("polls every 60 s while signed in", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderHeader({ profile: { userId: ME, name: "Tôi" } });
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    await act(async () => {
      vi.advanceTimersByTime(UNREAD_POLL_MS);
    });
    await waitFor(() => expect(unreadCalls()).toHaveLength(2));
  });

  it("makes no request when signed out", async () => {
    renderHeader(null);
    window.dispatchEvent(new Event(SOCIAL_UNREAD_EVENT));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unreadCalls()).toHaveLength(0);
    expect(screen.queryByRole("link", { name: /Tin nhắn/ })).not.toBeInTheDocument();
  });
});
