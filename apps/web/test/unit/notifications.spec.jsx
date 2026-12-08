import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import http from "../../src/shared/api/http.js";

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
        socket.server("connect");
      }),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
      removeAllListeners() {
        for (const key of Object.keys(handlers)) delete handlers[key];
      },
      /** Simulates the server side: connect / disconnect / pushed events. */
      server(event, payload) {
        if (event === "connect") socket.connected = true;
        if (event === "disconnect") socket.connected = false;
        for (const fn of handlers[event] || []) fn(payload);
      },
    };
    sockets.push(socket);
    return socket;
  }),
}));

const { default: NotificationBell, UNREAD_POLL_MS } = await import("../../src/shared/ui/NotificationBell.jsx");
const { default: Notifications } = await import("../../src/features/notifications/pages/Notifications.jsx");
const { resetNotificationStream } = await import("../../src/shared/notifications/notificationStream.js");

const POST_ID = "11111111-1111-4111-8111-111111111111";
let requests;
let counts;

const reply = (config, data, status = 200) => ({ status, statusText: "OK", headers: {}, config, data });
const countRequests = () => requests.filter((r) => r.url === "/api/notifications/unread-count").length;

function pushed(overrides = {}) {
  return {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    recipientUserId: "u-1",
    eventId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    type: "booking.reminder.v1",
    title: "Sắp đến giờ chơi",
    message: "Lịch chơi của bạn bắt đầu lúc 18:30.",
    priority: "HIGH",
    deepLink: { type: "BOOKING", targetId: POST_ID, urlPath: "/my-bookings" },
    isRead: false,
    readAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  sockets.length = 0;
  requests = [];
  counts = { unreadCount: 0, urgentUnreadCount: 0 };
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
});
afterEach(() => {
  delete window.__BADMINTON_SESSION__;
  resetNotificationStream();
  vi.useRealTimers();
});

function renderBell({ path = "/" } = {}) {
  http.defaults.adapter = async (config) => {
    requests.push(config);
    if (config.url === "/api/auth/refresh")
      return reply(config, { accessToken: "token-2", expiresIn: 900, profile: { userId: "u-1", name: "Khách" } });
    return reply(config, counts);
  };
  // Mounted the way Header mounts it: inside a <li> of ul.header-links.
  render(
    <MemoryRouter initialEntries={[path]}>
      <ul className="header-links">
        <li>
          <NotificationBell enabled />
        </li>
      </ul>
    </MemoryRouter>,
  );
}

const CONVERSATION_ID = "12121212-1212-4121-8121-121212121212";
const chatMessage = (conversationId = CONVERSATION_ID) =>
  pushed({
    id: "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0",
    type: "social.message-created.v1",
    title: "Tin nhắn mới",
    message: "Bạn có tin nhắn mới. Nhấn để mở cuộc trò chuyện.",
    priority: "NORMAL",
    deepLink: { type: "CONVERSATION", targetId: conversationId },
  });

describe("header bell", () => {
  it("opens /notifications on /notification-socket with the token in handshake auth only", async () => {
    renderBell();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const [socket] = sockets;
    expect(socket.url).toBe("/notifications");
    expect(socket.options.path).toBe("/notification-socket");
    expect(socket.options.query).toBeUndefined();
    const auth = await new Promise((resolve) => socket.options.auth(resolve));
    expect(auth).toEqual({ accessToken: "token-1" });
    socket.server("connect");
    expect(socket.sent).toEqual([]);
  });

  it("while the socket is down: fetches once, polls every 2 minutes and turns red when urgent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBell();
    await waitFor(() => expect(countRequests()).toBe(1));
    expect(screen.queryByTestId("notification-badge")).not.toBeInTheDocument();

    counts = { unreadCount: 3, urgentUnreadCount: 1 };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNREAD_POLL_MS);
    });
    const badge = await screen.findByTestId("notification-badge");
    expect(badge).toHaveTextContent("3");
    expect(badge.className).toContain("bg-red-600");
    expect(screen.getByRole("link", { name: "Thông báo, 3 chưa đọc" })).toHaveAttribute("href", "/notifications");
  });

  it("polls only while the socket is disconnected", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBell();
    await waitFor(() => expect(countRequests()).toBe(1));
    const [socket] = sockets;
    act(() => socket.server("connect"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNREAD_POLL_MS * 3);
    });
    expect(countRequests()).toBe(1);

    act(() => socket.server("disconnect", "transport close"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNREAD_POLL_MS);
    });
    expect(countRequests()).toBe(2);

    act(() => socket.server("connect"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNREAD_POLL_MS * 2);
    });
    expect(countRequests()).toBe(2);
  });

  it("updates the badge and shows a toast as soon as notification.created arrives", async () => {
    renderBell();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() => socket.server("notification.created", { notification: pushed(), unreadCount: 4, urgentUnreadCount: 0 }));
    expect(screen.getByTestId("notification-badge")).toHaveTextContent("4");
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Sắp đến giờ chơi");
    expect(toast).toHaveTextContent("Lịch chơi của bạn bắt đầu lúc 18:30.");
    fireEvent.click(screen.getByRole("button", { name: "Đóng thông báo" }));
    expect(screen.queryByTestId("notification-toast")).not.toBeInTheDocument();
  });

  it("renders the toast outside the header menu so header link styles cannot reach it", async () => {
    renderBell();
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() => socket.server("notification.created", { notification: pushed(), unreadCount: 1, urgentUnreadCount: 0 }));
    const toast = screen.getByTestId("notification-toast");
    expect(toast.closest(".header-links")).toBeNull();
    expect(toast.closest("li")).toBeNull();
    expect(toast.parentElement).toBe(document.body);
    expect(toast).toHaveAttribute("role", "status");
    expect(toast).toHaveAttribute("aria-live", "polite");
  });

  it("skips the toast for a chat message of the conversation already open, but keeps the badge", async () => {
    renderBell({ path: `/messages/${CONVERSATION_ID}` });
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() => socket.server("notification.created", { notification: chatMessage(), unreadCount: 1, urgentUnreadCount: 0 }));
    expect(screen.getByTestId("notification-badge")).toHaveTextContent("1");
    expect(screen.queryByTestId("notification-toast")).not.toBeInTheDocument();
    const other = "34343434-3434-4343-8343-343434343434";
    act(() =>
      socket.server("notification.created", { notification: chatMessage(other), unreadCount: 2, urgentUnreadCount: 0 }),
    );
    expect(screen.getByTestId("notification-toast")).toHaveTextContent("Tin nhắn mới");
  });

  it("makes URGENT notifications stand out as an alert with a red badge", async () => {
    renderBell();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() =>
      socket.server("notification.created", {
        notification: pushed({ priority: "URGENT", title: "Sân tạm đóng", message: "Mất điện sân 2." }),
        unreadCount: 1,
        urgentUnreadCount: 1,
      }),
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("KHẨN");
    expect(alert).toHaveTextContent("Sân tạm đóng");
    expect(alert.className).toContain("bg-red-600");
    expect(screen.getByTestId("notification-badge").className).toContain("bg-red-600");
  });

  it("follows notification.read-state from other tabs and ignores malformed payloads", async () => {
    counts = { unreadCount: 5, urgentUnreadCount: 0 };
    renderBell();
    expect(await screen.findByTestId("notification-badge")).toHaveTextContent("5");
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() => socket.server("notification.read-state", { unreadCount: -1, urgentUnreadCount: 0 }));
    expect(screen.getByTestId("notification-badge")).toHaveTextContent("5");
    act(() => socket.server("notification.read-state", { unreadCount: 0, urgentUnreadCount: 0 }));
    expect(screen.queryByTestId("notification-badge")).not.toBeInTheDocument();
  });

  it("closes the toast of a notification deleted in another tab", async () => {
    renderBell();
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() => socket.server("notification.created", { notification: pushed(), unreadCount: 1, urgentUnreadCount: 0 }));
    expect(screen.getByTestId("notification-toast")).toBeInTheDocument();
    act(() => socket.server("notification.deleted", { ids: ["eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"] }));
    expect(screen.getByTestId("notification-toast")).toBeInTheDocument();
    act(() => socket.server("notification.deleted", { ids: [pushed().id] }));
    act(() => socket.server("notification.read-state", { unreadCount: 0, urgentUnreadCount: 0 }));
    expect(screen.queryByTestId("notification-toast")).not.toBeInTheDocument();
    expect(screen.queryByTestId("notification-badge")).not.toBeInTheDocument();
  });

  it("refreshes the session and reconnects after TOKEN_EXPIRED", async () => {
    renderBell();
    await waitFor(() => expect(sockets).toHaveLength(1));
    const [socket] = sockets;
    act(() => socket.server("connect"));
    act(() => {
      socket.server("error", { code: "TOKEN_EXPIRED", requestId: "r-1" });
      socket.server("disconnect", "io server disconnect");
    });
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(1));
    expect(requests.filter((r) => r.url === "/api/auth/refresh")).toHaveLength(1);
    expect(window.__BADMINTON_SESSION__.accessToken).toBe("token-2");
    const auth = await new Promise((resolve) => socket.options.auth(resolve));
    expect(auth).toEqual({ accessToken: "token-2" });
  });

  it("neither polls nor opens a socket without an access token", async () => {
    delete window.__BADMINTON_SESSION__;
    renderBell();
    await new Promise((r) => setTimeout(r, 20));
    expect(requests).toHaveLength(0);
    expect(sockets).toHaveLength(0);
  });
});

describe("/notifications", () => {
  const items = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      recipientUserId: "u-1",
      eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      type: "booking.pass-interest-added.v1",
      title: "Có người quan tâm tin pass",
      message: "Một người vừa quan tâm tin pass của bạn.",
      priority: "NORMAL",
      deepLink: { type: "PASS_POST", targetId: POST_ID, urlPath: `/pass-market?postId=${POST_ID}` },
      isRead: false,
      readAt: null,
      createdAt: new Date().toISOString(),
    },
  ];
  let pageItems;
  let pageCursor;
  // Per-test answer for DELETE requests: (config) => Promise<response>; default 204 / {deletedCount}.
  let onDelete;

  function failure(config, status, data) {
    const error = new Error("Request failed with status " + status);
    error.response = { status, data, config, headers: {} };
    error.config = config;
    return Promise.reject(error);
  }

  function renderPage({ entries = ["/notifications"], list = items } = {}) {
    pageItems = list;
    pageCursor = null;
    onDelete = undefined;
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.method === "delete") {
        if (onDelete) return onDelete(config);
        return config.url === "/api/notifications" ? reply(config, { deletedCount: 1 }) : reply(config, null, 204);
      }
      if (config.url === "/api/notifications")
        return reply(config, config.params?.cursor ? { items: [], nextCursor: null } : { items: pageItems, nextCursor: pageCursor });
      if (config.url === "/api/notifications/unread-count") return reply(config, counts);
      return reply(config, null, 204);
    };
    render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <SessionProvider session={{ accessToken: "token-1", profile: { userId: "u-1", name: "Khách" } }}>
          <Routes>
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/pass-market" element={<h1>Chợ Pass thử</h1>} />
            <Route path="/" element={<h1>Trang chủ thử</h1>} />
            <Route path="/my-bookings" element={<h1>Lịch đặt thử</h1>} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
  }

  const readItem = {
    ...items[0],
    id: "99999999-9999-4999-8999-999999999999",
    message: "Thông báo cũ đã đọc.",
    isRead: true,
    readAt: new Date().toISOString(),
    createdAt: new Date(Date.now() - 60_000).toISOString(),
  };
  const deleteRequests = () => requests.filter((r) => r.method === "delete").map((r) => r.url);
  const rowWith = (text) => rowsOf().find((row) => row.textContent.includes(text));
  const rowsOf = () => within(screen.getByRole("main")).getAllByRole("listitem");
  const listRequests = () => requests.filter((r) => r.url === "/api/notifications").length;

  it("marks a notification read on the server, then follows its deep link", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Có người quan tâm tin pass/ }));
    expect(await screen.findByRole("heading", { name: "Chợ Pass thử" })).toBeInTheDocument();
    const methods = requests.map((r) => `${r.method.toUpperCase()} ${r.url}`);
    expect(methods).toContain(`PUT /api/notifications/${items[0].id}/read`);
  });

  it("filters unread and marks all read", async () => {
    renderPage();
    await screen.findByText("Một người vừa quan tâm tin pass của bạn.");
    fireEvent.click(screen.getByRole("tab", { name: "Chưa đọc" }));
    await waitFor(() =>
      expect(requests.some((r) => r.url === "/api/notifications" && r.params.unread === true)).toBe(true),
    );
    await screen.findByText("Một người vừa quan tâm tin pass của bạn.");
    fireEvent.click(screen.getByRole("button", { name: "Đánh dấu tất cả đã đọc" }));
    expect(await screen.findByText("Bạn đã đọc hết thông báo.")).toBeInTheDocument();
    expect(requests.some((r) => r.method === "put" && r.url === "/api/notifications/read-all")).toBe(true);
  });

  it("puts a pushed notification on top without reloading, sharing one socket with the bell", async () => {
    renderPage();
    await screen.findByText("Một người vừa quan tâm tin pass của bạn.");
    expect(sockets).toHaveLength(1);
    const [socket] = sockets;
    act(() => socket.server("connect"));
    const before = listRequests();
    act(() => socket.server("notification.created", { notification: pushed(), unreadCount: 2, urgentUnreadCount: 0 }));
    act(() => socket.server("notification.created", { notification: pushed(), unreadCount: 2, urgentUnreadCount: 0 }));
    const rows = rowsOf();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Lịch chơi của bạn bắt đầu lúc 18:30.");
    expect(rows[1]).toHaveTextContent("Một người vừa quan tâm tin pass của bạn.");
    expect(listRequests()).toBe(before);
  });

  it("marks everything read when another tab reads all, and catches up after a reconnect", async () => {
    renderPage();
    await screen.findByText("Một người vừa quan tâm tin pass của bạn.");
    const [socket] = sockets;
    act(() => socket.server("connect"));
    expect(screen.getByLabelText("Chưa đọc")).toBeInTheDocument();
    act(() => socket.server("notification.read-state", { unreadCount: 0, urgentUnreadCount: 0 }));
    expect(screen.queryByLabelText("Chưa đọc")).not.toBeInTheDocument();

    pageItems = [pushed({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", message: "Bỏ lỡ khi mất mạng." }), ...items];
    act(() => socket.server("disconnect", "transport close"));
    act(() => socket.server("connect"));
    expect(await screen.findByText("Bỏ lỡ khi mất mạng.")).toBeInTheDocument();
    expect(rowsOf()).toHaveLength(2);
  });

  it("marks exactly the rows another tab read, URGENT included, while other unread rows stay unread", async () => {
    const urgent = pushed({ priority: "URGENT", message: "Sân ngập, tạm dừng." });
    renderPage({ list: [urgent, items[0]] });
    await screen.findByText("Sân ngập, tạm dừng.");
    const [socket] = sockets;
    act(() => socket.server("connect"));
    const unreadDot = (text) => within(rowWith(text)).queryByLabelText("Chưa đọc");
    expect(unreadDot("Sân ngập, tạm dừng.")).toBeInTheDocument();
    act(() =>
      socket.server("notification.read-state", { unreadCount: 1, urgentUnreadCount: 0, notificationIds: [urgent.id] }),
    );
    expect(unreadDot("Sân ngập, tạm dừng.")).not.toBeInTheDocument();
    expect(unreadDot("Một người vừa quan tâm tin pass của bạn.")).toBeInTheDocument();
    // Now read, the URGENT row can be deleted here too.
    expect(within(rowWith("Sân ngập, tạm dừng.")).getByRole("button", { name: "Xoá thông báo" })).toBeEnabled();

    act(() => socket.server("notification.read-state", { unreadCount: 0, urgentUnreadCount: 0, all: true }));
    expect(screen.queryByLabelText("Chưa đọc")).not.toBeInTheDocument();
  });

  it("drops rows read in another tab from the Chưa đọc list", async () => {
    const urgent = pushed({ priority: "URGENT", message: "Sân ngập, tạm dừng." });
    renderPage({ list: [urgent, items[0]] });
    await screen.findByText("Sân ngập, tạm dừng.");
    fireEvent.click(screen.getByRole("tab", { name: /^Chưa đọc/ }));
    await waitFor(() => expect(requests.some((r) => r.url === "/api/notifications" && r.params.unread === true)).toBe(true));
    await screen.findByText("Sân ngập, tạm dừng.");
    const [socket] = sockets;
    act(() =>
      socket.server("notification.read-state", { unreadCount: 1, urgentUnreadCount: 0, notificationIds: [urgent.id] }),
    );
    expect(screen.queryByText("Sân ngập, tạm dừng.")).not.toBeInTheDocument();
    expect(screen.getByText("Một người vừa quan tâm tin pass của bạn.")).toBeInTheDocument();
  });

  it("reloads the first page after deleting read notifications, so a stale Xem thêm goes away", async () => {
    renderPage({ list: [items[0], readItem] });
    pageCursor = "cursor-1";
    await screen.findByText("Thông báo cũ đã đọc.");
    expect(await screen.findByRole("button", { name: "Xem thêm" })).toBeInTheDocument();
    pageItems = [items[0]];
    pageCursor = null;
    const before = listRequests();
    fireEvent.click(screen.getByRole("button", { name: "Xoá các thông báo đã đọc" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Xoá" }));
    expect(await screen.findByText("Đã xoá 1 thông báo đã đọc.")).toBeInTheDocument();
    await waitFor(() => expect(listRequests()).toBeGreaterThan(before));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Xem thêm" })).not.toBeInTheDocument());
    expect(rowsOf()).toHaveLength(1);
  });

  it("shows the unread total on the Chưa đọc tab and follows the socket", async () => {
    counts = { unreadCount: 3, urgentUnreadCount: 0 };
    renderPage();
    const tab = screen.getByRole("tab", { name: /^Chưa đọc/ });
    await waitFor(() => expect(within(tab).getByTestId("unread-tab-count")).toHaveTextContent("3"));
    const [socket] = sockets;
    act(() => socket.server("notification.read-state", { unreadCount: 120, urgentUnreadCount: 1 }));
    expect(within(tab).getByTestId("unread-tab-count")).toHaveTextContent("99+");
    act(() => socket.server("notification.read-state", { unreadCount: 0, urgentUnreadCount: 0 }));
    expect(within(tab).queryByTestId("unread-tab-count")).not.toBeInTheDocument();
  });

  it("removes a notification at once, then confirms it on the server", async () => {
    renderPage();
    await screen.findByText("Một người vừa quan tâm tin pass của bạn.");
    let answer;
    onDelete = (config) => new Promise((resolve) => (answer = () => resolve(reply(config, null, 204))));
    const before = countRequests();
    fireEvent.click(within(rowsOf()[0]).getByRole("button", { name: "Xoá thông báo" }));
    // Gone before the server answered.
    expect(screen.queryByText("Một người vừa quan tâm tin pass của bạn.")).not.toBeInTheDocument();
    await waitFor(() => expect(deleteRequests()).toEqual([`/api/notifications/${items[0].id}`]));
    await act(async () => answer());
    expect(screen.getByText("Chưa có thông báo nào.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The unread total is refreshed after the delete.
    await waitFor(() => expect(countRequests()).toBeGreaterThan(before));
  });

  it("puts the notification back in place and explains when the delete fails", async () => {
    renderPage({ list: [items[0], readItem] });
    await screen.findByText("Thông báo cũ đã đọc.");
    onDelete = (config) => failure(config, 500, { code: "INTERNAL_ERROR", message: "", requestId: "r" });
    fireEvent.click(within(rowsOf()[0]).getByRole("button", { name: "Xoá thông báo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Không xoá được thông báo.");
    const rows = rowsOf();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Một người vừa quan tâm tin pass của bạn.");
    expect(rows[1]).toHaveTextContent("Thông báo cũ đã đọc.");
  });

  it("treats 404 as already deleted and does not offer delete on an unread URGENT one", async () => {
    renderPage({ list: [pushed({ priority: "URGENT", message: "Sân ngập, tạm dừng." }), readItem] });
    await screen.findByText("Sân ngập, tạm dừng.");
    const urgentDelete = within(rowWith("Sân ngập, tạm dừng.")).getByRole("button", { name: "Xoá thông báo" });
    expect(urgentDelete).toBeDisabled();
    expect(urgentDelete).toHaveAttribute("title", "Mở đọc thông báo khẩn trước khi xoá");

    onDelete = (config) => failure(config, 404, { code: "NOT_FOUND", message: "Không tìm thấy thông báo", requestId: "r" });
    fireEvent.click(within(rowWith("Thông báo cũ đã đọc.")).getByRole("button", { name: "Xoá thông báo" }));
    await waitFor(() => expect(deleteRequests()).toHaveLength(1));
    expect(screen.queryByText("Thông báo cũ đã đọc.")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks in the page before deleting every read notification, then removes only the read ones", async () => {
    renderPage({ list: [items[0], readItem] });
    await screen.findByText("Thông báo cũ đã đọc.");
    const confirm = vi.spyOn(window, "confirm");

    fireEvent.click(screen.getByRole("button", { name: "Xoá các thông báo đã đọc" }));
    let dialog = screen.getByRole("alertdialog", { name: "Xoá các thông báo đã đọc?" });
    expect(within(dialog).getByRole("button", { name: "Huỷ" })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Huỷ" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(deleteRequests()).toEqual([]);

    let answer;
    onDelete = (config) => new Promise((resolve) => (answer = () => resolve(reply(config, { deletedCount: 1 }))));
    fireEvent.click(screen.getByRole("button", { name: "Xoá các thông báo đã đọc" }));
    dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Xoá" }));
    expect(screen.queryByText("Thông báo cũ đã đọc.")).not.toBeInTheDocument();
    expect(screen.getByText("Một người vừa quan tâm tin pass của bạn.")).toBeInTheDocument();
    await waitFor(() => expect(deleteRequests()).toHaveLength(1));
    const bulk = requests.find((r) => r.method === "delete");
    expect(bulk.url).toBe("/api/notifications");
    expect(bulk.params).toEqual({ read: true });
    await act(async () => answer());
    expect(screen.getByRole("status")).toHaveTextContent("Đã xoá 1 thông báo đã đọc.");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("restores the read notifications when the bulk delete fails", async () => {
    renderPage({ list: [items[0], readItem] });
    await screen.findByText("Thông báo cũ đã đọc.");
    onDelete = (config) => failure(config, 503, { code: "SERVICE_UNAVAILABLE", message: "", requestId: "r" });
    fireEvent.click(screen.getByRole("button", { name: "Xoá các thông báo đã đọc" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Xoá" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Dịch vụ đang tạm thời không sẵn sàng.");
    expect(rowsOf().map((row) => row.textContent.includes("Thông báo cũ đã đọc."))).toEqual([false, true]);
  });

  it("drops notifications deleted in another tab when notification.deleted arrives", async () => {
    renderPage({ list: [items[0], readItem] });
    await screen.findByText("Thông báo cũ đã đọc.");
    const [socket] = sockets;
    act(() => socket.server("notification.deleted", { ids: ["not-a-uuid"] }));
    expect(rowsOf()).toHaveLength(2);
    act(() => socket.server("notification.deleted", { ids: [readItem.id] }));
    expect(rowsOf()).toHaveLength(1);
    expect(screen.queryByText("Thông báo cũ đã đọc.")).not.toBeInTheDocument();
    expect(deleteRequests()).toEqual([]);
  });

  it("Quay lại goes back in history, or home when the page was opened directly", async () => {
    renderPage({ entries: ["/my-bookings", "/notifications"] });
    fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));
    expect(await screen.findByRole("heading", { name: "Lịch đặt thử" })).toBeInTheDocument();
  });

  it("Quay lại opens the home page without in-app history", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Quay lại" }));
    expect(await screen.findByRole("heading", { name: "Trang chủ thử" })).toBeInTheDocument();
  });
});
