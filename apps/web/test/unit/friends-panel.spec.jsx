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
const ID = (n) => `77777777-7777-4777-8777-00000000000${n}`;
const CONV_ID = "66666666-6666-4666-8666-666666666666";
const FRIENDSHIPS = [
  { id: ID(1), requesterUserId: "u-an", targetUserId: ME, requesterDisplayName: "Nguyễn Văn An", targetDisplayName: "Tôi", status: "PENDING" },
  { id: ID(2), requesterUserId: ME, targetUserId: "u-binh", requesterDisplayName: "Tôi", targetDisplayName: "Trần Thị Bình", status: "PENDING" },
  { id: ID(3), requesterUserId: "u-cuong", targetUserId: ME, requesterDisplayName: "Lê Cường", targetDisplayName: "Tôi", status: "ACCEPTED" },
  { id: ID(4), requesterUserId: ME, targetUserId: "u-dung", requesterDisplayName: null, targetDisplayName: null, status: "ACCEPTED" },
];
const CONVERSATION = {
  id: CONV_ID,
  type: "PRIVATE",
  memberUserIds: [ME, "u-cuong"],
  members: [
    { userId: ME, displayName: "Tôi" },
    { userId: "u-cuong", displayName: "Lê Cường" },
  ],
  writeAllowed: true,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: new Date().toISOString(),
};

let requests;
let failUnfriend;
const reply = (config, data, status = 200) => {
  if (status >= 400) {
    const error = new Error("Request failed with status " + status);
    error.response = { status, data, config, headers: {} };
    throw error;
  }
  return { status, statusText: "OK", headers: {}, config, data };
};

beforeEach(() => {
  sockets.length = 0;
  requests = [];
  failUnfriend = false;
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
  http.defaults.adapter = async (config) => {
    requests.push(config);
    const route = `${config.method.toUpperCase()} ${config.url}`;
    switch (route) {
      case "GET /api/social/friendships":
        return reply(config, { items: FRIENDSHIPS, nextCursor: null });
      case "GET /api/social/conversations":
        return reply(config, { items: [CONVERSATION], nextCursor: null });
      case `PUT /api/social/friendships/${ID(1)}/accept`:
        return reply(config, { ...FRIENDSHIPS[0], status: "ACCEPTED" });
      case `PUT /api/social/friendships/${ID(1)}/decline`:
      case `DELETE /api/social/friendships/${ID(2)}`:
        return reply(config, null, 204);
      case `DELETE /api/social/friendships/${ID(3)}`:
        if (failUnfriend) return reply(config, { code: "INTERNAL_ERROR", message: "Lỗi máy chủ", requestId: "r" }, 500);
        return reply(config, null, 204);
      default:
        return reply(config, { unreadCount: 0, conversationsWithUnread: 0, urgentUnreadCount: 0 });
    }
  };
});
afterEach(() => {
  delete window.__BADMINTON_SESSION__;
  vi.restoreAllMocks();
});

function renderMessages(path = "/messages") {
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

const panel = () => screen.getByRole("tabpanel");
const tab = (name) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });
const calls = (method, url) => requests.filter((r) => r.method === method && r.url === url);

describe("friends panel on /messages", () => {
  it("shows the three tabs with counts and opens incoming requests first", async () => {
    renderMessages();
    await waitFor(() => expect(tab("Lời mời đến")).toHaveTextContent("Lời mời đến 1"));
    expect(tab("Đã gửi")).toHaveTextContent("Đã gửi 1");
    expect(tab("Bạn bè")).toHaveTextContent("Bạn bè 2");
    expect(tab("Lời mời đến")).toHaveAttribute("aria-selected", "true");
    expect(within(panel()).getByText("Nguyễn Văn An")).toBeInTheDocument();
  });

  it("accepts an incoming request: it moves to Bạn bè", async () => {
    renderMessages();
    fireEvent.click(await screen.findByRole("button", { name: "Chấp nhận lời mời của Nguyễn Văn An" }));
    await waitFor(() => expect(tab("Bạn bè")).toHaveTextContent("Bạn bè 3"));
    expect(tab("Lời mời đến")).toHaveTextContent("Lời mời đến 0");
  });

  it("declines an incoming request with an Idempotency-Key and removes it", async () => {
    renderMessages();
    fireEvent.click(await screen.findByRole("button", { name: "Từ chối lời mời của Nguyễn Văn An" }));
    await waitFor(() => expect(tab("Lời mời đến")).toHaveTextContent("Lời mời đến 0"));
    const [put] = calls("put", `/api/social/friendships/${ID(1)}/decline`);
    expect(put.headers["Idempotency-Key"]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(screen.getByText("Không có lời mời nào đang chờ.")).toBeInTheDocument();
  });

  it("cancels a sent request from the Đã gửi tab", async () => {
    renderMessages();
    await waitFor(() => expect(tab("Đã gửi")).toHaveTextContent("Đã gửi 1"));
    fireEvent.click(tab("Đã gửi"));
    fireEvent.click(within(panel()).getByRole("button", { name: "Huỷ lời mời gửi Trần Thị Bình" }));
    await waitFor(() => expect(tab("Đã gửi")).toHaveTextContent("Đã gửi 0"));
    expect(calls("delete", `/api/social/friendships/${ID(2)}`)[0].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("unfriends only after the in-app confirmation (never window.confirm) and locks the private chat", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm").mockImplementation(() => true);
    renderMessages(`/messages/${CONV_ID}`);
    await waitFor(() => expect(tab("Bạn bè")).toHaveTextContent("Bạn bè 2"));
    fireEvent.click(tab("Bạn bè"));
    // Names come from the friendship (Social) or fall back to a short id.
    expect(within(panel()).getByText("Lê Cường")).toBeInTheDocument();
    expect(within(panel()).getByText("Người dùng u-dung")).toBeInTheDocument();

    fireEvent.click(within(panel()).getByRole("button", { name: "Huỷ kết bạn với Lê Cường" }));
    let dialog = screen.getByRole("alertdialog", { name: "Huỷ kết bạn?" });
    expect(within(dialog).getByRole("button", { name: "Giữ lại" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls("delete", `/api/social/friendships/${ID(3)}`)).toHaveLength(0);

    fireEvent.click(within(panel()).getByRole("button", { name: "Huỷ kết bạn với Lê Cường" }));
    dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Huỷ kết bạn" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(tab("Bạn bè")).toHaveTextContent("Bạn bè 1");
    expect(calls("delete", `/api/social/friendships/${ID(3)}`)[0].headers["Idempotency-Key"]).toBeTruthy();
    expect(nativeConfirm).not.toHaveBeenCalled();
    // The open private chat turns read-only right away.
    expect(await screen.findByText("Cuộc trò chuyện chỉ đọc")).toBeInTheDocument();
    expect(screen.getByLabelText("Nội dung tin nhắn")).toBeDisabled();
  });

  it("keeps the dialog open with the error when unfriending fails", async () => {
    failUnfriend = true;
    renderMessages();
    await waitFor(() => expect(tab("Bạn bè")).toHaveTextContent("Bạn bè 2"));
    fireEvent.click(tab("Bạn bè"));
    fireEvent.click(within(panel()).getByRole("button", { name: "Huỷ kết bạn với Lê Cường" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Huỷ kết bạn" }));
    expect(await within(screen.getByRole("alertdialog")).findByRole("alert")).toHaveTextContent("Lỗi máy chủ");
    expect(tab("Bạn bè")).toHaveTextContent("Bạn bè 2");
  });

  it("reopens the chat input when the server says writeAllowed=true again (friends again)", async () => {
    renderMessages(`/messages/${CONV_ID}`);
    await waitFor(() => expect(sockets).toHaveLength(1));
    act(() => sockets[0].server("conversationUpdated", { conversationId: CONV_ID, writeAllowed: false }));
    expect(await screen.findByText("Cuộc trò chuyện chỉ đọc")).toBeInTheDocument();
    act(() => sockets[0].server("conversationUpdated", { conversationId: CONV_ID, writeAllowed: true }));
    expect(screen.getByLabelText("Nội dung tin nhắn")).toBeEnabled();
  });
});
