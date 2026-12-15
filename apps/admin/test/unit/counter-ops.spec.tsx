import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { ROLES } from "../../src/shared/constants/roles.js";
import {
  BookingActionControls,
  CounterBookingModal,
} from "../../src/features/booking/ui/CounterOpsModals";
import ReconciliationModal from "../../src/features/booking/ui/ReconciliationModal";

const centerId = "11111111-1111-4111-8111-111111111111";
const courtId = "22222222-2222-4222-8222-222222222222";
const bookingId = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn(async () => undefined) },
  });
});

describe("Wave 1 PR #3: Admin CounterOps UI & role gating", () => {
  it("gates Reschedule and Force Cancel strictly to center_manager / super_admin", () => {
    const confirmedBill = {
      bookingId,
      bookingStatus: "confirmed",
      paymentStatus: "PAID",
      bookDate: "2030-01-10",
      courtBookingDetails: [{ courtId, timeslots: [18] }],
    };

    const { rerender } = render(
      <BookingActionControls bill={confirmedBill} userRole={ROLES.STAFF} />,
    );
    expect(screen.getByRole("button", { name: /Check-in/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /NO_SHOW/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Reschedule/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Force Cancel/i }),
    ).not.toBeInTheDocument();

    rerender(
      <BookingActionControls
        bill={confirmedBill}
        userRole={ROLES.CENTER_MANAGER}
      />,
    );
    expect(screen.getByRole("button", { name: /Reschedule/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Force Cancel/i }),
    ).toBeInTheDocument();
  });

  it("shows approve/reject bill actions on WAITING_APPROVAL and triggers API", async () => {
    const calls: Array<{ url?: string; method?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ url: config.url, method: config.method });
      return {
        data: { id: bookingId, status: "CONFIRMED", paymentStatus: "PAID" },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };
    const onUpdated = vi.fn();

    render(
      <BookingActionControls
        bill={{
          bookingId,
          bookingStatus: "waiting_approval",
          paymentStatus: "UNPAID",
        }}
        userRole={ROLES.STAFF}
        onUpdated={onUpdated}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Duyệt thanh toán/i }),
    );
    await waitFor(() => {
      expect(calls).toEqual([
        {
          url: `/api/booking/bookings/${bookingId}/approve-payment`,
          method: "post",
        },
      ]);
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });
  });

  it("submits PHONE_BOOKING counter hold and displays VietQR copy actions", async () => {
    const calls: Array<{
      url?: string;
      method?: string;
      headers?: Record<string, unknown>;
      data?: string;
    }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({
        url: config.url,
        method: config.method,
        headers: config.headers as Record<string, unknown>,
        data: config.data as string,
      });
      return {
        data: {
          reservationId: "44444444-4444-4444-8444-444444444444",
          status: "HELD",
          channel: "PHONE_BOOKING",
          expiresAt: "2030-01-10T10:15:00.000Z",
          totalPrice: 120000,
          transferContent: "DATSAN 44444444",
          vietQrUrl:
            "https://img.vietqr.io/image/970415-123456-compact2.png?amount=120000",
        },
        status: 201,
        statusText: "Created",
        headers: {},
        config,
      };
    };

    const { rerender } = render(
      <CounterBookingModal
        open
        onClose={vi.fn()}
        centerId={centerId}
        courts={[{ courtId, name: "Sân 1" }]}
        defaultDate="2030-01-10"
        userRole={ROLES.STAFF}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Gọi điện giữ chỗ/i }),
    );
    expect(
      screen.queryByText(/Khách quen — chốt ngay thu sau/i),
    ).not.toBeInTheDocument();

    rerender(
      <CounterBookingModal
        open
        onClose={vi.fn()}
        centerId={centerId}
        courts={[{ courtId, name: "Sân 1" }]}
        defaultDate="2030-01-10"
        userRole={ROLES.CENTER_MANAGER}
      />,
    );
    expect(
      screen.getByText(/Khách quen — chốt ngay thu sau/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Tên khách hàng/i), {
      target: { value: "Anh Minh" },
    });
    fireEvent.change(screen.getByLabelText(/Số điện thoại/i), {
      target: { value: "0909123456" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Giữ chỗ qua điện thoại/i }),
    );

    expect(
      await screen.findByText(/Đã giữ chỗ trong 15 phút/i),
    ).toBeInTheDocument();
    expect(screen.getByAltText("Mã VietQR giữ chỗ")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Copy link ảnh QR/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "https://img.vietqr.io/image/970415-123456-compact2.png?amount=120000",
    );
    expect(calls[0].url).toBe("/api/booking/bookings/counter");
    expect(calls[0].headers?.["Idempotency-Key"]).toBeTruthy();
  });

  it("loads REQUIRES_RECONCILIATION attempts and submits reconciliation decision", async () => {
    const attemptId = "55555555-5555-4555-8555-555555555555";
    const calls: Array<{ url?: string; method?: string; data?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ url: config.url, method: config.method, data: config.data as string });
      if (config.url === "/api/booking/payments/reconciliations") {
        return {
          data: {
            items: [
              {
                paymentAttemptId: attemptId,
                bookingId,
                amount: 120000,
                currency: "VND",
                status: "REQUIRES_RECONCILIATION",
                expiresAt: "2030-01-10T10:15:00Z",
                settledAt: "2030-01-10T10:16:00Z",
                centerId,
                centerName: "Cụm Sân Cầu Giấy",
                bookingDate: "2030-01-10",
                customerName: "Nguyễn Văn A",
                selections: [],
              },
            ],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return {
        data: { paymentAttemptId: attemptId, status: "RECONCILED" },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };

    const onReconciled = vi.fn();
    render(
      <ReconciliationModal
        open
        onClose={vi.fn()}
        centerId={centerId}
        onReconciled={onReconciled}
      />,
    );

    expect(await screen.findByText(/Nguyễn Văn A/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Ghi chú đối soát/i), {
      target: { value: "Đã đối soát VCB và khôi phục lịch" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Xác nhận đối soát/i }),
    );

    await waitFor(() => {
      const postCall = calls.find((c) => c.method === "post");
      expect(postCall?.url).toBe(`/api/booking/payments/${attemptId}/reconcile`);
      expect(JSON.parse(postCall!.data!)).toEqual({
        resolution: "RESTORE_BOOKING",
        reason: "Đã đối soát VCB và khôi phục lịch",
      });
      expect(onReconciled).toHaveBeenCalledTimes(1);
    });
  });
});
