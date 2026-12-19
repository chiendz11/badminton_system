import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import BookingPayment from "../../src/features/payments/pages/BookingPayment";

vi.mock("../../src/shared/ui/Header.jsx", () => ({
  default: () => <header data-testid="header" />,
}));
vi.mock("../../src/shared/ui/Footer.jsx", () => ({
  default: () => <footer data-testid="footer" />,
}));

const bookingId = "33333333-3333-4333-8333-333333333333";
const centerId = "11111111-1111-4111-8111-111111111111";

const originalAdapter = http.defaults.adapter;
afterEach(() => {
  http.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

function renderCheckout() {
  return render(
    <MemoryRouter initialEntries={[`/payments/checkout/${bookingId}`]}>
      <SessionProvider session={{ profile: { userId: "cust-1", name: "Khách" } }}>
        <Routes>
          <Route path="/payments/checkout/:bookingId" element={<BookingPayment />} />
          <Route path="/my-bookings" element={<div>MY_BOOKINGS</div>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("Unified BookingPayment page", () => {
  it("renders center VietQR in VIETQR_MANUAL mode, uploads bill, and shows WAITING_APPROVAL", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:preview"),
      revokeObjectURL: vi.fn(),
    });
    http.defaults.adapter = async (config) => {
      calls.push(`${config.method?.toUpperCase()} ${config.url}`);
      if (config.url?.endsWith("/manual-payment-info")) {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            bookingId,
            centerId,
            centerName: "CLB Cầu Lông Hồ Tây Arena",
            amount: 260000,
            paymentStatus: "UNPAID",
            bookingStatus: "CONFIRMED",
            mode: "VIETQR_MANUAL",
            configured: true,
            bankBin: "970418",
            bankAccountNo: "2151000889900",
            bankAccountName: "HO TAY ARENA CLUB",
            transferContent: "DATSAN 33333333",
            vietQrUrl: "https://img.vietqr.io/image/970418-2151000889900-compact2.png?amount=260000",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            billImageFileId: null,
          },
        };
      }
      if (config.url === "/api/storage/files/presign") {
        const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
        expect(body.type).toBe("PAYMENT_PROOF");
        return {
          status: 201,
          statusText: "Created",
          headers: {},
          config,
          data: {
            fileId: "bill-uuid-1",
            uploadUrl: "https://s3.badminton.local/signed-put",
            method: "PUT",
            headers: { "Content-Type": "image/png" },
          },
        };
      }
      if (config.url === "/api/storage/files/bill-uuid-1/complete") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { id: "bill-uuid-1", status: "READY", type: "PAYMENT_PROOF" },
        };
      }
      if (config.url?.endsWith("/manual-payment-proof")) {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { id: bookingId, status: "WAITING_APPROVAL" },
        };
      }
      return { status: 200, statusText: "OK", headers: {}, config, data: {} };
    };

    renderCheckout();

    const qrImg = await screen.findByAltText("Mã VietQR thanh toán đặt sân");
    expect(qrImg).toHaveAttribute(
      "src",
      expect.stringContaining("https://img.vietqr.io/image/970418-2151000889900"),
    );
    expect(screen.getByText("2151000889900")).toBeInTheDocument();

    const fileInput = document.getElementById("checkout-bill-file") as HTMLInputElement;
    const file = new File(["pngbytes"], "bill.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    fireEvent.click(screen.getByRole("button", { name: /Tôi đã chuyển khoản — Gửi ảnh bill/i }));

    await waitFor(() => {
      expect(screen.getByText(/Đã gửi ảnh bill — Đang chờ chủ sân duyệt/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://s3.badminton.local/signed-put",
      expect.objectContaining({ method: "PUT", body: file }),
    );
    expect(calls).toEqual([
      `GET /api/booking/bookings/${bookingId}/manual-payment-info`,
      "POST /api/storage/files/presign",
      "POST /api/storage/files/bill-uuid-1/complete",
      `POST /api/booking/bookings/${bookingId}/manual-payment-proof`,
    ]);
  });

  it("renders PayOS auto checkout CTA when mode is PAYOS_AUTO and offers VietQR fallback", async () => {
    http.defaults.adapter = async (config) => ({
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data: {
        bookingId,
        centerId,
        centerName: "Cầu Lông Xanh",
        amount: 150000,
        paymentStatus: "UNPAID",
        bookingStatus: "CONFIRMED",
        mode: "PAYOS_AUTO",
        configured: true,
        bankBin: "970422",
        bankAccountNo: "090123456789",
        bankAccountName: "CLB CAU LONG XANH",
        transferContent: "DATSAN 33333333",
        vietQrUrl: "https://img.vietqr.io/image/970422-090123456789-compact2.png?amount=150000",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        billImageFileId: null,
      },
    });

    renderCheckout();

    expect(
      await screen.findByRole("button", { name: /Thanh toán qua PayOS \(QR tự động\)/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Hoặc chuyển khoản VietQR trực tiếp/i }),
    );
    expect(await screen.findByAltText("Mã VietQR thanh toán đặt sân")).toBeInTheDocument();
  });

  it("renders PAID confirmation state when booking is already paid", async () => {
    http.defaults.adapter = async (config) => ({
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data: {
        bookingId,
        centerId,
        centerName: "Cầu Lông Xanh",
        amount: 150000,
        paymentStatus: "PAID",
        bookingStatus: "CONFIRMED",
        mode: "VIETQR_MANUAL",
        configured: true,
        bankBin: null,
        bankAccountNo: null,
        bankAccountName: null,
        transferContent: "DATSAN 33333333",
        vietQrUrl: null,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        billImageFileId: null,
      },
    });

    renderCheckout();

    expect(
      await screen.findByText(/Đơn đặt sân đã được thanh toán/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Xem lịch sử & Vé QR Check-in/i }),
    ).toHaveAttribute("href", "/my-bookings");
  });
});
