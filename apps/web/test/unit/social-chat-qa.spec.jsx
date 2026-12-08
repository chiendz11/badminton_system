import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
      removeAllListeners() {
        for (const key of Object.keys(handlers)) delete handlers[key];
      },
      server(event, payload) {
        if (event === "connect") socket.connected = true;
        if (event === "disconnect") socket.connected = false;
        for (const fn of handlers[event] || []) fn(payload);
      },
    };
    if (options?.path !== "/notification-socket") sockets.push(socket);
    return socket;
  }),
}));

const { default: Messages } = await import("../../src/features/social/pages/Messages.jsx");

const ME = "me-1";
const PEER = "peer-1";
const CONV_ID = "66666666-6666-4666-8666-666666666666";
const MSG = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
const FID = (n) => `77777777-7777-4777-8777-${String(n).padStart(12, "0")}`;
const at = (n) => new Date(Date.UTC(2030, 0, 1, 10, 0, n)).toISOString();
const message = (n, sender = PEER) => ({
  id: MSG(n),
  conversationId: CONV_ID,
  senderUserId: sender,
  clientMessageId: `client-${n}`,
  content: `tin ${n}`,
  createdAt: at(n),
});
const conversation = (extra = {}) => ({
  id: CONV_ID,
  type: "PRIVATE",
  memberUserIds: [ME, PEER],
  members: [
    { userId: ME, displayName: "Tôi" },
    { userId: PEER, displayName: "Bạn Một" },
  ],
  writeAllowed: true,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: at(0),
  ...extra,
});
const friendship = (n, peer, name, status = "ACCEPTED") => ({
  id: FID(n),
  requesterUserId: peer,
  targetUserId: ME,
  requesterDisplayName: name,
  targetDisplayName: "Tôi",
  status,
});

let requests;
let routes;
const reply = (config, data, status = 200) => {
  if (status >= 400) {
    const error = new Error("Request failed with status " + status);
    error.response = { status, data, config, headers: {} };
    error.config = config;
    throw error;
  }
  return { status, statusText: "OK", headers: {}, config, data };
};

beforeEach(() => {
  sockets.length = 0;
  requests = [];
  routes = {
    "GET /api/social/conversations": () => ({ items: [conversation()], nextCursor: null }),
    [`GET /api/social/conversations/${CONV_ID}/messages`]: () => ({ items: [message(2), message(1)], nextCursor: null }),
    "GET /api/social/friendships": () => ({ items: [], nextCursor: null }),
  };
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
  http.defaults.adapter = async (config) => {
    requests.push(config);
    const handler = routes[`${config.method.toUpperCase()} ${config.url}`];
    if (!handler) return reply(config, { unreadCount: 0, conversationsWithUnread: 0, urgentUnreadCount: 0 });
    const result = await handler(config);
    if (result && result.__status) return reply(config, result.body, result.__status);
    return reply(config, result);
  };
});
afterEach(() => {
  delete window.__BADMINTON_SESSION__;
  vi.restoreAllMocks();
});

function renderMessages(path = `/messages/${CONV_ID}`) {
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

const calls = (method, url) => requests.filter((r) => r.method === method && r.url === url);
const bubbles = () =>
  within(screen.getByTestId("message-list"))
    .queryAllByText(/^tin \d+$/)
    .map((node) => node.textContent);

describe("chat survives a socket reconnect", () => {
  it("reloads conversations and the newest page of the open room, merges by id in order, then marks read", async () => {
    renderMessages();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    act(() => socket.server("connect"));
    await waitFor(() => expect(bubbles()).toEqual(["tin 1", "tin 2"]));
    const listsBefore = calls("get", "/api/social/conversations").length;
    const pagesBefore = calls("get", `/api/social/conversations/${CONV_ID}/messages`).length;

    // A message arrives over the socket, then the connection drops and two more are sent meanwhile.
    act(() => socket.server("newMessage", message(3)));
    act(() => socket.server("disconnect", "transport close"));
    routes[`GET /api/social/conversations/${CONV_ID}/messages`] = () => ({
      items: [message(5), message(4), message(3), message(2)],
      nextCursor: "older",
    });
    routes["GET /api/social/conversations"] = () => ({
      items: [conversation({ lastMessage: { id: MSG(5), senderUserId: PEER, body: "tin 5", createdAt: at(5) }, updatedAt: at(5) })],
      nextCursor: null,
    });
    socket.sent.length = 0;
    act(() => socket.server("connect"));

    await waitFor(() => expect(bubbles()).toEqual(["tin 1", "tin 2", "tin 3", "tin 4", "tin 5"]));
    expect(calls("get", "/api/social/conversations").length).toBe(listsBefore + 1);
    expect(calls("get", `/api/social/conversations/${CONV_ID}/messages`).length).toBe(pagesBefore + 1);
    expect(socket.sent[0]).toEqual(["joinConversation", { conversationId: CONV_ID }]);
    await waitFor(() =>
      expect(socket.sent).toContainEqual(["markRead", { conversationId: CONV_ID, messageId: MSG(5) }]),
    );
    // The reload does not throw away older history that was already loaded.
    expect(screen.queryByRole("button", { name: "Tải tin nhắn cũ hơn" })).not.toBeInTheDocument();
  });

  it("keeps a message that was still being sent when the reload does not contain it", async () => {
    renderMessages();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    act(() => socket.server("connect"));
    await waitFor(() => expect(bubbles()).toEqual(["tin 1", "tin 2"]));
    fireEvent.change(screen.getByLabelText("Nội dung tin nhắn"), { target: { value: "đang gửi dở" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi" }));
    act(() => socket.server("disconnect", "transport close"));
    act(() => socket.server("connect"));
    await waitFor(() => expect(calls("get", `/api/social/conversations/${CONV_ID}/messages`)).toHaveLength(2));
    expect(screen.getByText("đang gửi dở")).toBeInTheDocument();
    expect(bubbles()).toEqual(["tin 1", "tin 2"]);
  });

  it("the first connect does not reload anything", async () => {
    renderMessages();
    await waitFor(() => expect(sockets).toHaveLength(1));
    await waitFor(() => expect(calls("get", `/api/social/conversations/${CONV_ID}/messages`)).toHaveLength(1));
    act(() => sockets[0].server("connect"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls("get", "/api/social/conversations")).toHaveLength(1);
    expect(calls("get", `/api/social/conversations/${CONV_ID}/messages`)).toHaveLength(1);
  });
});

describe("message list scrolling", () => {
  function stubList(list, { scrollHeight, clientHeight, scrollTop }) {
    let top = scrollTop;
    Object.defineProperty(list, "scrollHeight", { configurable: true, get: () => scrollHeight });
    Object.defineProperty(list, "clientHeight", { configurable: true, get: () => clientHeight });
    Object.defineProperty(list, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value) => {
        top = value;
      },
    });
  }

  it("scrolls the list itself (never the window) and only follows new messages near the bottom or own sends", async () => {
    const scrollIntoView = vi.spyOn(window.HTMLElement.prototype, "scrollIntoView");
    renderMessages();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0];
    act(() => socket.server("connect"));
    await waitFor(() => expect(bubbles()).toEqual(["tin 1", "tin 2"]));
    const list = screen.getByTestId("message-list");

    // Reading older messages, far from the bottom: a peer message must not yank the view.
    stubList(list, { scrollHeight: 2000, clientHeight: 400, scrollTop: 300 });
    fireEvent.scroll(list);
    act(() => socket.server("newMessage", message(3)));
    expect(list.scrollTop).toBe(300);

    // Near the bottom: follow.
    stubList(list, { scrollHeight: 2100, clientHeight: 400, scrollTop: 1650 });
    fireEvent.scroll(list);
    act(() => socket.server("newMessage", message(4)));
    expect(list.scrollTop).toBe(2100);

    // Own send always goes to the bottom.
    stubList(list, { scrollHeight: 2200, clientHeight: 400, scrollTop: 100 });
    fireEvent.scroll(list);
    fireEvent.change(screen.getByLabelText("Nội dung tin nhắn"), { target: { value: "của tôi" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi" }));
    expect(list.scrollTop).toBe(2200);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("the page is a fixed-height column: the list scrolls inside, the composer stays in view", async () => {
    renderMessages();
    const list = await screen.findByTestId("message-list");
    expect(list.className).toMatch(/\bmin-h-0\b/);
    expect(list.className).toMatch(/\boverflow-y-auto\b/);
    const root = list.closest("[data-testid='messages-page']");
    expect(root.className).toMatch(/h-\[100dvh\]/);
    expect(root.className).toMatch(/\boverflow-hidden\b/);
  });
});

describe("composer", () => {
  async function ready() {
    renderMessages();
    await waitFor(() => expect(sockets).toHaveLength(1));
    act(() => sockets[0].server("connect"));
    return sockets[0];
  }
  const sendCount = (socket) => socket.sent.filter(([event]) => event === "sendMessage").length;

  it("Enter while an IME is composing does not send", async () => {
    const socket = await ready();
    const input = screen.getByLabelText("Nội dung tin nhắn");
    fireEvent.change(input, { target: { value: "Việt" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(sendCount(socket)).toBe(0);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(sendCount(socket)).toBe(1);
  });

  it("counts the 4000 limit in code points like the server: 4000 emoji send, 4001 do not", async () => {
    const socket = await ready();
    const input = screen.getByLabelText("Nội dung tin nhắn");
    expect(input).not.toHaveAttribute("maxLength");
    fireEvent.change(input, { target: { value: "😀".repeat(4001) } });
    expect(screen.getByRole("button", { name: "Gửi" })).toBeDisabled();
    expect(screen.getByText(/4001\/4000/)).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(sendCount(socket)).toBe(0);
    fireEvent.change(input, { target: { value: "😀".repeat(4000) } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi" }));
    expect(socket.sent.find(([event]) => event === "sendMessage")[1].content).toBe("😀".repeat(4000));
  });

  it("whitespace-only drafts cannot be sent", async () => {
    const socket = await ready();
    const input = screen.getByLabelText("Nội dung tin nhắn");
    fireEvent.change(input, { target: { value: " \n　 " } });
    expect(screen.getByRole("button", { name: "Gửi" })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(sendCount(socket)).toBe(0);
  });
});

describe("friends panel data", () => {
  it("loads every page of friendships (following nextCursor)", async () => {
    const pageOne = Array.from({ length: 50 }, (_, n) => friendship(n + 1, `p-${n + 1}`, `Người ${n + 1}`));
    routes["GET /api/social/friendships"] = (config) =>
      config.params?.cursor === "page-2"
        ? { items: [friendship(51, "p-51", "Người cuối danh sách")], nextCursor: null }
        : { items: pageOne, nextCursor: "page-2" };
    renderMessages("/messages");
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Bạn bè/ })).toHaveTextContent("Bạn bè 51"));
    expect(screen.getByText("Người cuối danh sách")).toBeInTheDocument();
  });

  it("stops after a safe number of pages even if the server keeps returning a cursor", async () => {
    let n = 0;
    routes["GET /api/social/friendships"] = () => {
      n += 1;
      return { items: [friendship(n, `p-${n}`, `Người ${n}`)], nextCursor: `c-${n}` };
    };
    renderMessages("/messages");
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Bạn bè/ })).toHaveTextContent("Bạn bè 20"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls("get", "/api/social/friendships")).toHaveLength(20);
  });

  it("shows a load error with Thử lại instead of an empty list", async () => {
    let fail = true;
    routes["GET /api/social/friendships"] = () =>
      fail
        ? { __status: 503, body: { code: "SERVICE_UNAVAILABLE", message: "Dịch vụ bận", requestId: "r" } }
        : { items: [friendship(1, "p-1", "Lê Cường")], nextCursor: null };
    renderMessages("/messages");
    const alert = await within(screen.getByRole("region", { name: "Bạn bè" })).findByRole("alert");
    expect(alert).toHaveTextContent("Không tải được danh sách bạn bè");
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Lê Cường")).toBeInTheDocument();
  });

  it("an action on a relationship the other side already removed (404) explains it and reloads the list", async () => {
    let gone = false;
    routes["GET /api/social/friendships"] = () => ({
      items: gone ? [] : [friendship(1, "p-1", "Nguyễn Văn An", "PENDING")],
      nextCursor: null,
    });
    routes[`PUT /api/social/friendships/${FID(1)}/accept`] = () => {
      gone = true;
      return { __status: 404, body: { code: "FRIENDSHIP_NOT_FOUND", message: "Không tìm thấy lời mời kết bạn", requestId: "r" } };
    };
    renderMessages("/messages");
    fireEvent.click(await screen.findByRole("button", { name: "Chấp nhận lời mời của Nguyễn Văn An" }));
    expect(await screen.findByText("Quan hệ này đã thay đổi, đã tải lại danh sách.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Lời mời đến/ })).toHaveTextContent("Lời mời đến 0"));
    expect(calls("get", "/api/social/friendships")).toHaveLength(2);
  });

  it("reloads friendships when the server says a conversation changed (friend status moved)", async () => {
    renderMessages("/messages");
    await waitFor(() => expect(sockets).toHaveLength(1));
    await waitFor(() => expect(calls("get", "/api/social/friendships")).toHaveLength(1));
    routes["GET /api/social/friendships"] = () => ({ items: [friendship(9, "p-9", "Bạn mới")], nextCursor: null });
    act(() => sockets[0].server("conversationUpdated", { conversationId: CONV_ID, writeAllowed: true }));
    expect(await screen.findByText("Bạn mới")).toBeInTheDocument();
  });

  it("long names truncate and the action buttons never shrink", async () => {
    routes["GET /api/social/friendships"] = () => ({
      items: [friendship(1, "p-1", "Nguyễn Thị Phương Thảo Hoàng Gia Bảo Ngọc Trâm Anh Long Tên")],
      nextCursor: null,
    });
    renderMessages("/messages");
    const name = await screen.findByText(/Nguyễn Thị Phương Thảo/);
    expect(name.className).toMatch(/\bmin-w-0\b/);
    expect(name.className).toMatch(/\btruncate\b/);
    const unfriend = screen.getByRole("button", { name: /^Huỷ kết bạn với/ });
    expect(unfriend.parentElement.className).toMatch(/\bshrink-0\b/);
  });
});

describe("friend search results with the same name", () => {
  it("adds a short id hint only to rows whose display name repeats", async () => {
    routes["GET /api/social/users/search"] = () => ({
      items: [
        { userId: "aaaaaaaa-0000-4000-8000-00000000a1b2", displayName: "Nguyễn Văn An", friendStatus: "NONE" },
        { userId: "bbbbbbbb-0000-4000-8000-00000000c3d4", displayName: "Nguyễn Văn An", friendStatus: "NONE" },
        { userId: "cccccccc-0000-4000-8000-00000000e5f6", displayName: "Trần Bình", friendStatus: "NONE" },
      ],
    });
    renderMessages("/messages");
    fireEvent.change(screen.getByLabelText("Tìm bạn bè"), { target: { value: "nguyen" } });
    const list = await screen.findByRole("list", { name: "Kết quả tìm bạn bè" });
    expect(within(list).getByText("#a1b2")).toBeInTheDocument();
    expect(within(list).getByText("#c3d4")).toBeInTheDocument();
    expect(within(list).queryByText("#e5f6")).not.toBeInTheDocument();
  });
});
