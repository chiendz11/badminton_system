import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import VietQrManualModal from "../../src/features/payments/ui/VietQrManualModal";

const bookingId = "33333333-3333-4333-8333-333333333333";
const centerId = "11111111-1111-4111-8111-111111111111";

describe("Flow 4: Customer VietQR Manual Payment & Proof Upload Modal", () => {
  it("renders VietQR image, uploads bill to storage, and submits proof", async () => {
    const calls: Array<{ url?: string; method?: string; data?: unknown }> = [];
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    http.defaults.adapter = async (config) => {
      calls.push({ url: config.url, method: config.method, data: config.data });
      if (config.url?.endsWith("/manual-payment-info")) {
        return {
          data: {
            bookingId,
            centerId,
            centerName: "Cụm Sân Cầu Giấy",
            amount: 150000,
            paymentStatus: "UNPAID",
            bookingStatus: "CONFIRMED",
            mode: "VIETQR_MANUAL",
            configured: true,
            bankBin: "970415",
            bankAccountNo: "123456789",
            bankAccountName: "CHU SAN CAU GIAY",
            transferContent: "DATSAN 33333333",
            vietQrUrl:
              "https://img.vietqr.io/image/970415-123456789-compact2.png?amount=150000",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            billImageFileId: null,
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/storage/files/presign") {
        const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
        expect(body.type).toBe("PAYMENT_PROOF");
        return {
          data: {
            fileId: "uploaded-bill-file-123",
            uploadUrl: "https://s3.badminton.local/signed-put-modal",
            method: "PUT",
            headers: { "Content-Type": "image/png" },
          },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/storage/files/uploaded-bill-file-123/complete") {
        return {
          data: { id: "uploaded-bill-file-123", status: "READY", type: "PAYMENT_PROOF" },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url?.endsWith("/manual-payment-proof")) {
        return {
          data: { id: bookingId, status: "WAITING_APPROVAL" },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    const onSubmitted = vi.fn();
    render(
      <VietQrManualModal
        bookingId={bookingId}
        onClose={vi.fn()}
        onSubmitted={onSubmitted}
      />,
    );

    const qrImg = await screen.findByAltText("Mã VietQR thanh toán đặt sân");
    expect(qrImg).toHaveAttribute(
      "src",
      expect.stringContaining("https://img.vietqr.io/image/970415-123456789"),
    );

    const fileInput = document.getElementById("manual-bill-file") as HTMLInputElement;
    const file = new File(["pngdata"], "bill.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    fireEvent.click(
      screen.getByRole("button", { name: /Tôi đã chuyển khoản/i }),
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://s3.badminton.local/signed-put-modal",
        expect.objectContaining({ method: "PUT", body: file }),
      );
      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        `get /api/booking/bookings/${bookingId}/manual-payment-info`,
        "post /api/storage/files/presign",
        "post /api/storage/files/uploaded-bill-file-123/complete",
        `post /api/booking/bookings/${bookingId}/manual-payment-proof`,
      ]);
      expect(
        JSON.parse(calls[3].data as string),
      ).toEqual({ billImageFileId: "uploaded-bill-file-123" });
      expect(onSubmitted).toHaveBeenCalledTimes(1);
    });
  });

  it("hides the VietQR image and displays an expiration alert when countdown hits 00:00", async () => {
    http.defaults.adapter = async (config) => ({
      data: {
        bookingId,
        centerId,
        centerName: "Cụm Sân Cầu Giấy",
        amount: 150000,
        paymentStatus: "UNPAID",
        bookingStatus: "CONFIRMED",
        mode: "VIETQR_MANUAL",
        configured: true,
        bankBin: "970415",
        bankAccountNo: "123456789",
        bankAccountName: "CHU SAN CAU GIAY",
        transferContent: "DATSAN 33333333",
        vietQrUrl: "https://img.vietqr.io/image/970415-123456789-compact2.png",
        expiresAt: new Date(Date.now() - 10_000).toISOString(),
        billImageFileId: null,
      },
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    });

    render(<VietQrManualModal bookingId={bookingId} onClose={vi.fn()} />);

    expect(
      await screen.findByText(/Đã hết thời gian thanh toán \(00:00\)/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByAltText("Mã VietQR thanh toán đặt sân"),
    ).not.toBeInTheDocument();
  });
});
