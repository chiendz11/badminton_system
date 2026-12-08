import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PaymentResult, { POLL_INTERVAL_MS } from "../../src/features/payments/pages/PaymentResult.jsx";
import { resumeCheckout, startCheckout } from "../../src/features/payments/ui/startCheckout.js";
import { formatRemaining, shortOrderCode } from "../../src/features/payments/ui/countdown.js";
import { PENDING_ATTEMPT_KEY } from "../../src/features/payments/api/payments.js";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import http from "../../src/shared/api/http.js";

const ATTEMPT_ID = "88888888-8888-4888-8888-888888888888";
const BOOKING_ID = "55555555-5555-4555-8555-555555555555";
let requests;

beforeEach(() => {
  requests = [];
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

const reply = (config, data, status = 200) => ({ status, statusText: "OK", headers: {}, config, data });

describe("PayOS checkout", () => {
  it("posts {bookingId} with a per-booking stable Idempotency-Key and redirects to checkoutUrl", async () => {
    http.defaults.adapter = async (config) => {
      requests.push(config);
      return reply(config, {
        paymentAttemptId: ATTEMPT_ID,
        bookingId: BOOKING_ID,
        checkoutUrl: "https://pay.payos.vn/web/abc",
        amount: 200000,
        currency: "VND",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }, 201);
    };
    const redirect = vi.fn();
    expect(await startCheckout(BOOKING_ID, { redirect })).toBeNull();
    expect(await startCheckout(BOOKING_ID, { redirect })).toBeNull();
    expect(requests[0].url).toBe("/api/booking/payments/checkout");
    expect(JSON.parse(requests[0].data)).toEqual({ bookingId: BOOKING_ID });
    expect(requests[0].headers["Idempotency-Key"]).toBe(requests[1].headers["Idempotency-Key"]);
    expect(redirect).toHaveBeenCalledWith("https://pay.payos.vn/web/abc");
    expect(JSON.parse(sessionStorage.getItem(PENDING_ATTEMPT_KEY))).toEqual({
      paymentAttemptId: ATTEMPT_ID,
      bookingId: BOOKING_ID,
    });
  });

  it("reports an unconfigured gateway on 503 without redirecting", async () => {
    http.defaults.adapter = async (config) => {
      throw { response: { status: 503, data: {} }, config };
    };
    const redirect = vi.fn();
    expect(await startCheckout(BOOKING_ID, { redirect })).toMatch(/Cổng thanh toán chưa được cấu hình/);
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("/payments/return", () => {
  it("polls the payment attempt until it SUCCEEDED", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.setItem(PENDING_ATTEMPT_KEY, JSON.stringify({ paymentAttemptId: ATTEMPT_ID, bookingId: BOOKING_ID }));
    const statuses = ["PENDING", "PENDING", "SUCCEEDED"];
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url.startsWith("/api/notifications")) return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
      return reply(config, {
        paymentAttemptId: ATTEMPT_ID,
        bookingId: BOOKING_ID,
        amount: 200000,
        currency: "VND",
        status: statuses.shift() ?? "SUCCEEDED",
      });
    };
    render(
      <MemoryRouter initialEntries={["/payments/return?orderCode=123&status=PAID"]}>
        <SessionProvider session={{ profile: { userId: "u-1", name: "Khách" } }}>
          <Routes>
            <Route path="/payments/return" element={<PaymentResult variant="return" />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Đang chờ hệ thống xác nhận thanh toán...")).toBeInTheDocument();
    expect(screen.getByText(/không phải bằng chứng thanh toán/)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    expect(await screen.findByText("Thanh toán thành công")).toBeInTheDocument();
    const polls = requests.filter((r) => r.url === `/api/booking/payments/${ATTEMPT_ID}`);
    expect(polls).toHaveLength(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    });
    expect(requests.filter((r) => r.url === `/api/booking/payments/${ATTEMPT_ID}`)).toHaveLength(3);
    expect(sessionStorage.getItem(PENDING_ATTEMPT_KEY)).toBeNull();
  });

  it("stops on 400 (malformed id) with a Vietnamese message, never the validator text", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url.startsWith("/api/notifications")) return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
      throw {
        response: { status: 400, data: { statusCode: 400, message: "Validation failed (uuid v 4 is expected)" } },
        config,
      };
    };
    render(
      <MemoryRouter initialEntries={["/payments/return?paymentAttemptId=abc"]}>
        <SessionProvider session={{ profile: { userId: "u-1", name: "Khách" } }}>
          <Routes>
            <Route path="/payments/return" element={<PaymentResult variant="return" />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Không tìm thấy phiên thanh toán.");
    expect(screen.queryByText(/Validation failed/)).not.toBeInTheDocument();
    expect(screen.queryByText("Đang chờ hệ thống xác nhận thanh toán...")).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    });
    expect(requests.filter((r) => r.url.startsWith("/api/booking/payments/"))).toHaveLength(1);
  });

  it("cancel page: says the payment was cancelled, no spinner or countdown, offers to pay again while the link is valid", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.setItem(PENDING_ATTEMPT_KEY, JSON.stringify({ paymentAttemptId: ATTEMPT_ID, bookingId: BOOKING_ID }));
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url.startsWith("/api/notifications")) return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
      if (config.url === "/api/booking/payments/checkout")
        return reply(config, {
          paymentAttemptId: ATTEMPT_ID,
          bookingId: BOOKING_ID,
          checkoutUrl: "https://pay.payos.vn/web/abc",
          amount: 160000,
          currency: "VND",
          status: "PENDING",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }, 201);
      return reply(config, {
        paymentAttemptId: ATTEMPT_ID,
        bookingId: BOOKING_ID,
        amount: 160000,
        currency: "VND",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      });
    };
    const redirect = vi.fn();
    render(
      <MemoryRouter initialEntries={["/payments/cancel?orderCode=123&status=CANCELLED&cancel=true"]}>
        <SessionProvider session={{ profile: { userId: "u-1", name: "Khách" } }}>
          <Routes>
            <Route path="/payments/cancel" element={<PaymentResult variant="cancel" redirect={redirect} />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Bạn đã hủy thanh toán" })).toBeInTheDocument();
    expect(await screen.findByText(/Booking vẫn chưa được thanh toán/)).toBeInTheDocument();
    expect(screen.queryByText("Đang chờ hệ thống xác nhận thanh toán...")).not.toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Về lịch sử đặt sân" })).toHaveAttribute("href", "/my-bookings?tab=history");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    });
    // One read only: the cancel page does not poll.
    expect(requests.filter((r) => r.url === `/api/booking/payments/${ATTEMPT_ID}`)).toHaveLength(1);
    await act(async () => {
      screen.getByRole("button", { name: "Thanh toán lại" }).click();
    });
    expect(requests.some((r) => r.url === "/api/booking/payments/checkout")).toBe(true);
    expect(redirect).toHaveBeenCalledWith("https://pay.payos.vn/web/abc");
  });

  it("cancel page: no pay-again button once the link expired", async () => {
    sessionStorage.setItem(PENDING_ATTEMPT_KEY, JSON.stringify({ paymentAttemptId: ATTEMPT_ID, bookingId: BOOKING_ID }));
    http.defaults.adapter = async (config) => {
      if (config.url.startsWith("/api/notifications")) return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
      return reply(config, {
        paymentAttemptId: ATTEMPT_ID,
        bookingId: BOOKING_ID,
        amount: 160000,
        currency: "VND",
        status: "EXPIRED",
        expiresAt: new Date(Date.now() - 1_000).toISOString(),
      });
    };
    render(
      <MemoryRouter initialEntries={["/payments/cancel"]}>
        <SessionProvider session={{ profile: { userId: "u-1", name: "Khách" } }}>
          <PaymentResult variant="cancel" />
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Phiên thanh toán đã hết hạn")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thanh toán lại" })).not.toBeInTheDocument();
  });

  it("explains when no attempt is stored in this browser", async () => {
    http.defaults.adapter = async (config) => reply(config, {});
    render(
      <MemoryRouter initialEntries={["/payments/cancel"]}>
        <SessionProvider session={{ profile: { userId: "u-1", name: "Khách" } }}>
          <PaymentResult variant="cancel" />
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Không tìm thấy phiên thanh toán trong trình duyệt này/)).toBeInTheDocument();
  });
});

describe("payment countdown and order summary", () => {
  it("formats mm:ss and the gateway-style short order code (last 6, upper case)", () => {
    expect(formatRemaining(125_000)).toBe("02:05");
    expect(formatRemaining(900_000)).toBe("15:00");
    expect(formatRemaining(1)).toBe("00:01");
    expect(formatRemaining(-5)).toBe("00:00");
    expect(shortOrderCode("55555555-5555-4555-8555-555555555555")).toBe("#555555");
    // Same rule as the gateway's legacy orderId: booking.id.slice(-6).toUpperCase().
    expect(shortOrderCode("ab12cd34-0000-4000-8000-0000001a2b3c")).toBe("#1A2B3C");
    expect(shortOrderCode("")).toBe("");
    expect(shortOrderCode(undefined)).toBe("");
  });

  it("reopens a still-pending link without a new checkout, refuses an expired one", () => {
    const redirect = vi.fn();
    const pending = {
      paymentAttemptId: ATTEMPT_ID,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      checkoutUrl: "https://pay.payos.vn/web/abc",
    };
    expect(resumeCheckout(BOOKING_ID, pending, { redirect })).toBe(true);
    expect(redirect).toHaveBeenCalledWith("https://pay.payos.vn/web/abc");
    expect(JSON.parse(sessionStorage.getItem(PENDING_ATTEMPT_KEY))).toEqual({
      paymentAttemptId: ATTEMPT_ID,
      bookingId: BOOKING_ID,
    });
    redirect.mockClear();
    expect(
      resumeCheckout(BOOKING_ID, { ...pending, expiresAt: new Date(Date.now() - 1).toISOString() }, { redirect }),
    ).toBe(false);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("shows the order and counts down to expiresAt while PENDING", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const expiresAt = new Date(Date.now() + 70_000).toISOString();
    let status = "PENDING";
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url.startsWith("/api/notifications")) return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
      return reply(config, {
        paymentAttemptId: ATTEMPT_ID,
        bookingId: BOOKING_ID,
        amount: 160000,
        currency: "VND",
        status,
        expiresAt,
        booking: {
          id: BOOKING_ID,
          centerName: "Cầu Giấy",
          date: "2030-01-08",
          courts: [{ name: "Sân 1", slots: [600, 660] }],
          amount: 160000,
        },
      });
    };
    render(
      <MemoryRouter initialEntries={[`/payments/return?paymentAttemptId=${ATTEMPT_ID}`]}>
        <SessionProvider session={{ profile: { userId: "u-1", name: "Khách" } }}>
          <Routes>
            <Route path="/payments/return" element={<PaymentResult variant="return" />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
    const details = await screen.findByLabelText("Chi tiết đơn");
    expect(details).toHaveTextContent("#555555");
    expect(details).toHaveTextContent("Cầu Giấy");
    expect(details).toHaveTextContent("08/01/2030");
    expect(details).toHaveTextContent("Sân 1: 10:00–12:00");
    expect(details).toHaveTextContent(/160\.000\s*₫/);

    const timer = screen.getByRole("timer");
    expect(timer).toHaveTextContent(/Link thanh toán hết hạn sau 01:[01]\d/);
    expect(timer).not.toHaveClass("text-red-600");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByRole("timer")).toHaveTextContent(/00:5\d/);
    expect(screen.getByRole("timer")).toHaveClass("text-red-600");

    status = "EXPIRED";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(await screen.findByText("Phiên thanh toán đã hết hạn")).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    // The summary stays for the finished attempt.
    expect(screen.getByLabelText("Chi tiết đơn")).toHaveTextContent("#555555");
  });
});
