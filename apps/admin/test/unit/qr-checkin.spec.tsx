import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import QrCheckInModal, {
  parseBookingQrPayload,
} from "../../src/features/booking/ui/QrCheckInModal";

const bookingId = "40d573c4-fcde-479b-bf78-c96bc4b99049";
const originalAdapter = http.defaults.adapter;

afterEach(() => {
  http.defaults.adapter = originalAdapter;
});

describe("QrCheckInModal", () => {
  it("parses BADMINTON247:BOOKING payload, plain UUID, and rejects invalid strings", () => {
    expect(parseBookingQrPayload(`BADMINTON247:BOOKING:${bookingId}`)).toBe(
      bookingId,
    );
    expect(parseBookingQrPayload(`  ${bookingId.toUpperCase()}  `)).toBe(
      bookingId,
    );
    expect(parseBookingQrPayload("not-a-ticket")).toBeNull();
    expect(parseBookingQrPayload("")).toBeNull();
  });

  it("auto checks in a CONFIRMED + PAID booking when scanned", async () => {
    const calls: string[] = [];
    http.defaults.adapter = async (config) => {
      calls.push(`${config.method?.toUpperCase()} ${config.url}`);
      if (config.method === "get" && config.url === `/api/booking/bookings/${bookingId}`) {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            id: bookingId,
            centerId: "11111111-1111-4111-8111-111111111114",
            centerName: "CLB Cầu Lông Hồ Tây Arena",
            slotGranularity: 60,
            userName: "bui chien",
            date: "2026-12-20",
            status: "CONFIRMED",
            paymentStatus: "PAID",
            totalPrice: 323000,
            selections: [
              { courtId: "c1", courtName: "Sân 1", slots: [360] },
            ],
          },
        };
      }
      if (
        config.method === "post" &&
        config.url === `/api/booking/bookings/${bookingId}/check-in`
      ) {
        return { status: 200, statusText: "OK", headers: {}, config, data: { status: "CHECKED_IN" } };
      }
      return { status: 200, statusText: "OK", headers: {}, config, data: {} };
    };

    const onCheckedIn = vi.fn();
    render(
      <QrCheckInModal open onClose={vi.fn()} onCheckedIn={onCheckedIn} />,
    );

    const input = screen.getByPlaceholderText(/BADMINTON247:BOOKING/i);
    fireEvent.change(input, {
      target: { value: `BADMINTON247:BOOKING:${bookingId}` },
    });
    fireEvent.click(screen.getByRole("button", { name: /Tra cứu & Check-in/i }));

    await waitFor(() => {
      expect(screen.getByText(/Check-in thành công!/i)).toBeInTheDocument();
      expect(screen.getByText("bui chien")).toBeInTheDocument();
      expect(screen.getByText("Sân 1")).toBeInTheDocument();
      expect(onCheckedIn).toHaveBeenCalledTimes(1);
    });
    expect(calls).toEqual([
      `GET /api/booking/bookings/${bookingId}`,
      `POST /api/booking/bookings/${bookingId}/check-in`,
    ]);
  });

  it("shows already-checked-in warning and skips duplicate check-in", async () => {
    const calls: string[] = [];
    http.defaults.adapter = async (config) => {
      calls.push(`${config.method?.toUpperCase()} ${config.url}`);
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          id: bookingId,
          centerId: "11111111-1111-4111-8111-111111111114",
          centerName: "CLB Cầu Lông Hồ Tây Arena",
          slotGranularity: 60,
          userName: "bui chien",
          date: "2026-12-20",
          status: "CHECKED_IN",
          paymentStatus: "PAID",
          totalPrice: 323000,
          selections: [{ courtId: "c1", courtName: "Sân 1", slots: [360] }],
        },
      };
    };

    render(<QrCheckInModal open onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/BADMINTON247:BOOKING/i), {
      target: { value: bookingId },
    });
    fireEvent.click(screen.getByRole("button", { name: /Tra cứu & Check-in/i }));

    expect(
      await screen.findByText(/Đơn này đã được check-in trước đó/i),
    ).toBeInTheDocument();
    expect(calls).toEqual([`GET /api/booking/bookings/${bookingId}`]);
  });
});
