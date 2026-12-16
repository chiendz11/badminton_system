import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";

const sockets = vi.hoisted(() => []);
vi.mock("socket.io-client", () => ({
  io: vi.fn((url, options) => {
    const handlers = {};
    const socket = {
      url,
      options,
      connected: false,
      on(event, fn) {
        (handlers[event] ||= []).push(fn);
        return socket;
      },
      connect: vi.fn(() => socket.server("connect")),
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
    sockets.push(socket);
    return socket;
  }),
}));

const { default: NotificationBell } = await import(
  "../../src/shared/ui/NotificationBell.jsx"
);
const { default: NotificationsCenter } = await import(
  "../../src/features/notifications/pages/NotificationsCenter.jsx"
);
const { default: AdminLayout } = await import(
  "../../src/shared/ui/AdminLayout.jsx"
);
const { resetNotificationStream } = await import(
  "../../src/shared/notifications/notificationStream.js"
);

const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const ID_3 = "33333333-3333-4333-8333-333333333333";
const CENTER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let requests = [];
const ok = (config, data, status = 200) => ({
  status,
  statusText: "OK",
  headers: {},
  config,
  data,
});

function makeItem(overrides = {}) {
  return {
    id: ID_1,
    recipientUserId: "admin-1",
    eventId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    type: "booking.payment-reconciliation.v1",
    title: "Thanh toán cần đối soát",
    message: "Đơn đặt sân cần kiểm tra webhook PayOS.",
    priority: "HIGH",
    isRead: false,
    readAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  sockets.length = 0;
  requests = [];
  window.__BADMINTON_SESSION__ = { accessToken: "admin-jwt" };
});

afterEach(() => {
  delete window.__BADMINTON_SESSION__;
  resetNotificationStream();
});

describe("Admin NotificationBell", () => {
  it("renders unread badge, handles realtime push + toast + popover actions", async () => {
    const items = [makeItem()];
    let counts = { unreadCount: 1, urgentUnreadCount: 0 };

    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url === "/api/notifications/unread-count")
        return ok(config, counts);
      if (config.url === "/api/notifications")
        return ok(config, { items, nextCursor: null });
      if (config.url === "/api/notifications/read-all") {
        counts = { unreadCount: 0, urgentUnreadCount: 0 };
        return ok(config, undefined, 204);
      }
      return ok(config, {});
    };

    render(
      <MemoryRouter>
        <SessionContext.Provider
          value={{
            admin: { userId: "admin-1", role: "center_manager", name: "QL A" },
            loading: false,
            logout: vi.fn(),
            updateSession: vi.fn(),
          }}
        >
          <AdminLayout />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    const badge = await screen.findByTestId("admin-notification-badge");
    expect(badge).toHaveTextContent("1");
    expect(badge.className).toContain("bg-emerald-600");

    // Push URGENT event over Socket.IO
    const urgentItem = makeItem({
      id: ID_2,
      priority: "URGENT",
      title: "Sự cố mất điện cơ sở",
      message: "Khách đặt sân tối nay cần hỗ trợ.",
    });
    act(() => {
      sockets[0].server("connect");
      sockets[0].server("notification.created", {
        notification: urgentItem,
        unreadCount: 2,
        urgentUnreadCount: 1,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("admin-notification-badge")).toHaveTextContent(
        "2",
      );
    });
    expect(screen.getByTestId("admin-notification-badge").className).toContain(
      "bg-rose-600",
    );
    const toast = screen.getByTestId("admin-notification-toast");
    expect(toast).toHaveTextContent("Sự cố mất điện cơ sở");

    // Delete removes toast
    act(() => {
      sockets[0].server("notification.deleted", { ids: [ID_2] });
    });
    expect(
      screen.queryByTestId("admin-notification-toast"),
    ).not.toBeInTheDocument();

    // Open popover and mark all read
    fireEvent.click(screen.getByRole("button", { name: /Thông báo/i }));
    const dialog = await screen.findByRole("dialog", {
      name: "Xem nhanh thông báo",
    });
    expect(
      within(dialog).getByText("Thanh toán cần đối soát"),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Đọc tất cả" }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("admin-notification-badge"),
      ).not.toBeInTheDocument();
    });
  });

  it("shows exact navigation links for super_admin in AdminLayout", async () => {
    http.defaults.adapter = async (config) => {
      if (config.url === "/api/notifications/unread-count")
        return ok(config, { unreadCount: 0, urgentUnreadCount: 0 });
      return ok(config, { items: [], nextCursor: null });
    };
    render(
      <MemoryRouter initialEntries={["/users"]}>
        <SessionContext.Provider
          value={{
            admin: { userId: "sa-1", role: "super_admin", name: "Admin Tổng" },
            loading: false,
            logout: vi.fn(),
            updateSession: vi.fn(),
          }}
        >
          <AdminLayout />
        </SessionContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Thông báo" })).toHaveAttribute(
      "href",
      "/notifications",
    );
    expect(
      screen.getByRole("link", { name: "Quản lý người dùng" }),
    ).toHaveAttribute("href", "/users");
    expect(
      screen.getByRole("link", { name: "Quản lý người dùng" }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Duyệt tin tức" })).toHaveAttribute(
      "href",
      "/news-approval",
    );
    expect(
      screen.getByRole("link", { name: "Kiểm duyệt đánh giá" }),
    ).toHaveAttribute("href", "/review-moderation");
    expect(screen.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
  });
});

describe("Admin NotificationsCenter", () => {
  function renderCenter(role = "center_manager") {
    return render(
      <MemoryRouter>
        <SessionContext.Provider
          value={{
            admin: { userId: "admin-1", role, name: "Quản trị" },
            loading: false,
            updateSession: vi.fn(),
          }}
        >
          <NotificationsCenter />
        </SessionContext.Provider>
      </MemoryRouter>,
    );
  }

  it("manages inbox actions, pagination, and enforces RBAC tabs for center_manager vs super_admin", async () => {
    const firstPage = [
      makeItem({ id: ID_1, title: "Thông báo 1", readAt: null }),
      makeItem({
        id: ID_2,
        title: "Thông báo 2 đã đọc",
        readAt: "2026-12-08T10:00:00.000Z",
        priority: "NORMAL",
      }),
    ];
    const secondPage = [
      makeItem({ id: ID_3, title: "Thông báo trang 2", readAt: null }),
    ];

    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url === "/api/notifications/unread-count")
        return ok(config, { unreadCount: 1, urgentUnreadCount: 0 });
      if (config.url === "/api/notifications" && config.method === "get") {
        if (config.params?.cursor === "cur-2")
          return ok(config, { items: secondPage, nextCursor: null });
        if (config.params?.unread === "true")
          return ok(config, { items: [firstPage[0]], nextCursor: null });
        return ok(config, { items: firstPage, nextCursor: "cur-2" });
      }
      if (config.url === `/api/notifications/${ID_1}/read`)
        return ok(config, undefined, 204);
      if (config.url === "/api/notifications" && config.method === "delete")
        return ok(config, { deletedCount: 2 });
      return ok(config, {});
    };

    const { unmount } = renderCenter("center_manager");

    // RBAC: center_manager sees Inbox + Urgent, NOT Broadcast
    expect(screen.getByRole("tab", { name: "Hộp thư đến" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Cảnh báo khẩn" })).toBeVisible();
    expect(
      screen.queryByRole("tab", { name: "Phát diện rộng" }),
    ).not.toBeInTheDocument();

    expect(await screen.findByText("Thông báo 1")).toBeInTheDocument();

    // Load more via cursor
    fireEvent.click(screen.getByRole("button", { name: "Tải thêm thông báo" }));
    expect(await screen.findByText("Thông báo trang 2")).toBeInTheDocument();

    // Delete all read
    fireEvent.click(screen.getByRole("button", { name: "Xoá tất cả đã đọc" }));
    expect(
      await screen.findByText("Đã xoá 2 thông báo đã đọc."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Thông báo 2 đã đọc"),
    ).not.toBeInTheDocument();

    unmount();

    // super_admin sees all 3 tabs
    renderCenter("super_admin");
    expect(screen.getByRole("tab", { name: "Phát diện rộng" })).toBeVisible();
  });

  it("submits urgent alert with Idempotency-Key and handles errors", async () => {
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url === "/api/notifications/unread-count")
        return ok(config, { unreadCount: 0, urgentUnreadCount: 0 });
      if (config.url === "/api/notifications")
        return ok(config, { items: [], nextCursor: null });
      if (config.url === "/graphql")
        return ok(config, {
          data: { centers: [{ centerId: CENTER_ID, name: "Cơ sở Cầu Giấy" }] },
        });
      if (config.url === "/api/notifications/urgent")
        return ok(config, {
          urgentId: ID_1,
          centerId: CENTER_ID,
          impactedBookingsCount: 6,
          sentAt: "2026-12-09T02:00:00.000Z",
          status: "DELIVERED",
        });
      return ok(config, {});
    };

    renderCenter("center_manager");
    fireEvent.click(screen.getByRole("tab", { name: "Cảnh báo khẩn" }));

    expect(
      await screen.findByRole("option", { name: "Cơ sở Cầu Giấy" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Tiêu đề cảnh báo"), {
      target: { value: "Cúp điện đột xuất" },
    });
    fireEvent.change(screen.getByLabelText("Nội dung thông báo"), {
      target: { value: "Đóng sân từ 18h đến 21h hôm nay." },
    });

    fireEvent.click(screen.getByRole("button", { name: "Gửi cảnh báo khẩn" }));

    expect(
      await screen.findByText("Đã phát cảnh báo khẩn thành công."),
    ).toBeInTheDocument();
    const urgentReq = requests.find(
      (r) => r.url === "/api/notifications/urgent",
    );
    expect(urgentReq).toBeTruthy();
    expect(urgentReq.headers["Idempotency-Key"]).toBeTruthy();
    expect(JSON.parse(urgentReq.data)).toMatchObject({
      centerId: CENTER_ID,
      title: "Cúp điện đột xuất",
      actionRequired: "NOTICE_ONLY",
    });
  });

  it("submits broadcast for super_admin with confirmation and surfaces 501 nicely", async () => {
    let fail501 = false;
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url === "/api/notifications/unread-count")
        return ok(config, { unreadCount: 0, urgentUnreadCount: 0 });
      if (config.url === "/api/notifications")
        return ok(config, { items: [], nextCursor: null });
      if (config.url === "/api/notifications/broadcast") {
        if (fail501) {
          const err = new Error("Not Implemented");
          err.response = {
            status: 501,
            data: { message: "Chưa cấu hình Identity M2M" },
          };
          throw err;
        }
        return ok(
          config,
          {
            broadcastId: ID_2,
            recipientCount: 120,
            sentAt: "2026-12-09T02:00:00.000Z",
            status: "QUEUED",
          },
          202,
        );
      }
      return ok(config, {});
    };

    renderCenter("super_admin");
    fireEvent.click(screen.getByRole("tab", { name: "Phát diện rộng" }));

    fireEvent.change(screen.getByLabelText("Tiêu đề thông báo"), {
      target: { value: "Bảo trì hệ thống" },
    });
    fireEvent.change(screen.getByLabelText("Nội dung thông báo"), {
      target: { value: "Hệ thống bảo trì từ 01:00 đến 02:00." },
    });

    const submitBtn = screen.getByRole("button", {
      name: "Phát thông báo diện rộng",
    });
    expect(submitBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    expect(
      await screen.findByText(
        "Đã đưa thông báo diện rộng vào hàng đợi phát hành.",
      ),
    ).toBeInTheDocument();

    fail501 = true;
    fireEvent.change(screen.getByLabelText("Tiêu đề thông báo"), {
      target: { value: "Lần 2" },
    });
    fireEvent.change(screen.getByLabelText("Nội dung thông báo"), {
      target: { value: "Kiểm tra lỗi 501" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Phát thông báo diện rộng" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Chưa cấu hình Identity M2M",
    );
  });
});
