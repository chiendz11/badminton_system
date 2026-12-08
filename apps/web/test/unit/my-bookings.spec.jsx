import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyBookings from "../../src/features/booking/pages/MyBookings.jsx";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import http from "../../src/shared/api/http.js";
const requests = [];
beforeEach(() => {
  localStorage.clear();
  requests.length = 0;
  http.defaults.adapter = async (config) => {
    requests.push(config);
    return {
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data:
        config.url === "/graphql"
          ? { data: { centers: [] } }
          : config.url.includes("statistics")
            ? {}
            : { bookingHistory: [], total: 0, totalPages: 1 },
    };
  };
});
describe("booking history extracted from the original profile UI", () => {
  it("loads history/statistics from Core without profile, social or notification requests", async () => {
    render(
      <MemoryRouter>
        <SessionProvider
          session={{ profile: { userId: "customer", name: "Khách" } }}
        >
          <MyBookings />
        </SessionProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: "Lịch sử" }, { timeout: 3000 });
    await waitFor(() =>
      expect(
        requests.some((r) => r.url === "/api/user/customer/booking-history"),
      ).toBe(true),
    );
    for (const name of [
      "Thông tin",
      "Hồ sơ mở rộng",
      "Bạn bè",
      "Tin nhắn",
      "Tìm bạn",
    ])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Đã xác nhận" }));
    await waitFor(() => expect(requests.some((r) => r.url.includes("booking-history") && r.params?.status === "confirmed")).toBe(true));
    expect(screen.queryByRole("columnheader", { name: "Phương thức" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Thống kê" }));
    await waitFor(() =>
      expect(requests.some((r) => r.url === "/api/user/me/statistics")).toBe(
        true,
      ),
    );
    expect(
      requests.every(
        (r) =>
          r.url === "/graphql" ||
          r.url.startsWith("/api/user/") ||
          // Seller's sold listings, shown under the history.
          r.url === "/api/booking/pass-posts",
      ),
    ).toBe(true);
    expect(
      requests.some((r) =>
        /^\/api\/(users|social|notification|ratings)/.test(r.url),
      ),
    ).toBe(false);
  });
});

describe("pass and payment actions in booking history", () => {
  const future = new Date(Date.now() + 2 * 86_400_000);
  const row = (bookingId, paymentStatus) => ({
    bookingId,
    orderId: bookingId.slice(-6).toUpperCase(),
    center: "Cầu Giấy",
    court_time: "Sân 1: 17:00–18:00",
    date: future.toISOString().slice(0, 10),
    startsAt: future.toISOString(),
    endsAt: new Date(future.getTime() + 3_600_000).toISOString(),
    status: "confirmed",
    paymentStatus,
    price: 200000,
  });

  it("offers Thanh toán only for UNPAID, shows Đã thanh toán for PAID, and opens the pass modal", async () => {
    http.defaults.adapter = async (config) => {
      requests.push(config);
      const data =
        config.url === "/graphql"
          ? { data: { centers: [] } }
          : config.url.endsWith("/pass-eligibility")
            ? { bookingId: "b-unpaid-000001", eligible: true, reasons: [] }
            : {
                bookingHistory: [row("b-unpaid-000001", "UNPAID"), row("b-paid-0000002", "PAID")],
                total: 2,
                totalPages: 1,
              };
      return { status: 200, statusText: "OK", headers: {}, config, data };
    };
    render(
      <MemoryRouter>
        <SessionProvider session={{ profile: { userId: "customer", name: "Khách" } }}>
          <MyBookings />
        </SessionProvider>
      </MemoryRouter>,
    );
    await screen.findByText("#000001", {}, { timeout: 3000 });
    expect(screen.getAllByRole("button", { name: /Thanh toán/ })).toHaveLength(1);
    expect(screen.getByText("Đã thanh toán")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /Pass sân/ })[0]);
    expect(await screen.findByRole("dialog", { name: /Đăng tin Pass Sân/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(requests.some((r) => r.url === "/api/booking/bookings/b-unpaid-000001/pass-eligibility")).toBe(true),
    );
  });
});

describe("pass state and payment countdown in booking history", () => {
  const future = new Date(Date.now() + 2 * 86_400_000);
  const row = (bookingId, extra = {}) => ({
    bookingId,
    orderId: bookingId.slice(-6).toUpperCase(),
    center: "Cầu Giấy",
    court_time: "Sân 1: 17:00–18:00",
    date: future.toISOString().slice(0, 10),
    startsAt: future.toISOString(),
    endsAt: new Date(future.getTime() + 3_600_000).toISOString(),
    status: "confirmed",
    paymentStatus: "PAID",
    price: 200000,
    passPost: null,
    pendingPayment: null,
    ...extra,
  });
  const soldPost = {
    id: "99999999-9999-4999-8999-999999999999",
    bookingId: "b-sold-0000009",
    sellerUserId: "customer",
    resalePrice: 150000,
    currency: "VND",
    status: "SOLD",
    expiresAt: future.toISOString(),
    version: 2,
    bookingSnapshot: {
      centerId: "c",
      centerName: "Long Biên",
      date: "2030-01-07",
      selections: [{ courtId: "k", courtName: "Sân 2", slots: [1020], price: 200000 }],
      originalPrice: 200000,
      currency: "VND",
    },
  };
  let history;
  const serve = (config) => {
    requests.push(config);
    if (config.url === "/graphql") return { data: { centers: [] } };
    if (config.url === "/api/notifications/unread-count") return { unreadCount: 0, urgentUnreadCount: 0 };
    if (config.url === "/api/booking/pass-posts") return { items: [soldPost], nextCursor: null };
    if (config.method === "delete") return null;
    return { bookingHistory: history, total: history.length, totalPages: 1 };
  };
  beforeEach(() => {
    http.defaults.adapter = async (config) => ({ status: 200, statusText: "OK", headers: {}, config, data: serve(config) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={["/my-bookings"]}>
        <SessionProvider session={{ profile: { userId: "customer", name: "Khách" } }}>
          <Routes>
            <Route path="/my-bookings" element={<MyBookings />} />
            <Route path="/pass-market" element={<h1>Chợ Pass mở</h1>} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
  const rowOf = (orderId) => screen.getByText(orderId).closest("tr");

  it("badges each pass state, hides Pass sân while listed and links to the post", async () => {
    history = [
      row("b-active-000001", { passPost: { id: "p-active", status: "ACTIVE", resalePrice: 150000, interestCount: 2 } }),
      row("b-cancel-000002", { passPost: { id: "p-cancel", status: "CANCELLED", resalePrice: 1, interestCount: 0 } }),
      row("b-expire-000003", { passPost: { id: "p-expire", status: "EXPIRED", resalePrice: 1, interestCount: 0 } }),
      row("b-nopass-000004"),
    ];
    renderPage();
    await screen.findByText("#000001", {}, { timeout: 3000 });
    const active = rowOf("#000001");
    expect(within(active).getByTestId("pass-status")).toHaveTextContent("Pass: Đang rao · 2 quan tâm");
    expect(within(active).queryByRole("button", { name: /Pass sân/ })).not.toBeInTheDocument();
    expect(within(rowOf("#000002")).getByTestId("pass-status")).toHaveTextContent("Pass: Đã gỡ");
    expect(within(rowOf("#000003")).getByTestId("pass-status")).toHaveTextContent("Pass: Hết hạn");
    // Closed listings can be posted again.
    expect(within(rowOf("#000002")).getByRole("button", { name: /Pass sân/ })).toBeInTheDocument();
    expect(within(rowOf("#000004")).queryByTestId("pass-status")).not.toBeInTheDocument();

    // Sold bookings left this history; the seller still sees them below.
    const sold = await screen.findByTestId("sold-passes");
    expect(sold).toHaveTextContent("Long Biên");
    expect(sold).toHaveTextContent("Đã bán");
    const list = requests.find((r) => r.url === "/api/booking/pass-posts");
    expect(list.params).toMatchObject({ mine: "true", status: "SOLD" });

    fireEvent.click(within(active).getByRole("button", { name: /Xem tin/ }));
    expect(await screen.findByRole("heading", { name: "Chợ Pass mở" })).toBeInTheDocument();
  });

  it("asks in-app before Gỡ tin, then deletes the post and reloads the history", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    history = [row("b-active-000001", { passPost: { id: "p-active", status: "ACTIVE", resalePrice: 1, interestCount: 0 } })];
    renderPage();
    await screen.findByText("#000001", {}, { timeout: 3000 });
    const loads = () => requests.filter((r) => r.url.includes("booking-history")).length;
    const before = loads();
    fireEvent.click(within(rowOf("#000001")).getByRole("button", { name: /Gỡ tin/ }));
    expect(screen.getByRole("heading", { name: "Gỡ tin pass" })).toBeInTheDocument();
    history = [row("b-active-000001", { passPost: { id: "p-active", status: "CANCELLED", resalePrice: 1, interestCount: 0 } })];
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByText("Đã gỡ tin pass.")).toBeInTheDocument();
    expect(requests.some((r) => r.method === "delete" && r.url === "/api/booking/pass-posts/p-active")).toBe(true);
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    expect(await screen.findByText("Pass: Đã gỡ")).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("counts down a pending PayOS link, offers Tiếp tục thanh toán, then Thanh toán once it expires", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    history = [
      row("b-unpaid-000001", {
        paymentStatus: "UNPAID",
        pendingPayment: {
          paymentAttemptId: "88888888-8888-4888-8888-888888888888",
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
          checkoutUrl: "https://pay.payos.vn/web/abc",
        },
      }),
    ];
    renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100);
    });
    await screen.findByText("#000001");
    const cell = rowOf("#000001");
    const timer = within(cell).getByRole("timer");
    expect(timer).toHaveTextContent(/Link thanh toán hết hạn sau 01:[23]\d/);
    expect(timer).not.toHaveClass("countdown-urgent");
    expect(within(cell).getByRole("button", { name: /Tiếp tục thanh toán/ })).toBeInTheDocument();
    expect(within(cell).queryByRole("button", { name: /^Thanh toán$/ })).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(40_000);
    });
    expect(within(cell).getByRole("timer")).toHaveTextContent(/00:[45]\d/);
    expect(within(cell).getByRole("timer")).toHaveClass("countdown-urgent");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(52_000);
    });
    expect(within(cell).queryByRole("timer")).not.toBeInTheDocument();
    expect(within(cell).queryByRole("button", { name: /Tiếp tục thanh toán/ })).not.toBeInTheDocument();
    expect(within(cell).getByRole("button", { name: /Thanh toán/ })).toBeInTheDocument();
  });

  it("counts down a pending hold in red under a minute and reloads when it runs out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    history = [
      row("b-hold-0000001", {
        status: "pending",
        paymentStatus: "UNPAID",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
      }),
    ];
    renderPage();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100);
    });
    await screen.findByText("#000001");
    const timer = within(rowOf("#000001")).getByRole("timer");
    expect(timer).toHaveTextContent(/Giữ chỗ hết hạn sau 00:2\d/);
    expect(timer).toHaveClass("countdown-urgent");
    const loads = () => requests.filter((r) => r.url.includes("booking-history")).length;
    const before = loads();
    history = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    expect(await screen.findByText("Không tìm thấy lịch sử đặt sân nào.")).toBeInTheDocument();
  });
});
