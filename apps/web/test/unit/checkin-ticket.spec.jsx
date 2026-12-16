import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import CheckInTicketModal, {
  buildBookingQrPayload,
} from "../../src/features/booking/ui/CheckInTicketModal.jsx";
import HistoryTab from "../../src/features/booking/ui/HistoryTab.jsx";
import * as userApi from "../../src/features/booking/api/booking_service/rest/user.api.js";
import * as centerApi from "../../src/features/centers/api/center_service/grahql/center.api.js";
import * as passApi from "../../src/features/pass/api/passPosts.js";

vi.mock("qrcode", () => ({
  default: {
    toDataURL: vi.fn(),
  },
}));
vi.mock("../../src/features/booking/api/booking_service/rest/user.api.js", () => ({
  getBookingHistory: vi.fn(),
}));
vi.mock("../../src/features/centers/api/center_service/grahql/center.api.js", () => ({
  getAllCentersGQL: vi.fn(),
}));
vi.mock("../../src/features/pass/api/passPosts.js", () => ({
  listPassPosts: vi.fn(),
}));

describe("CheckInTicketModal & HistoryTab QR ticket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    QRCode.toDataURL.mockResolvedValue("data:image/png;base64,MOCK_QR");
    centerApi.getAllCentersGQL.mockResolvedValue([]);
    passApi.listPassPosts.mockResolvedValue({ items: [] });
  });

  it("renders E-ticket modal and generates QR payload for booking", async () => {
    const onClose = vi.fn();
    render(
      <CheckInTicketModal
        booking={{
          bookingId: "bk-qr-1",
          orderId: "ORD-001",
          centerName: "Cầu Lông Xanh — Cầu Giấy",
          date: "2030-05-10",
          court_time: "Sân 1: 18:00-19:00",
          price: 120000,
          status: "confirmed",
          paymentStatus: "PAID",
        }}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(QRCode.toDataURL).toHaveBeenCalledWith(
        buildBookingQrPayload("bk-qr-1"),
        expect.objectContaining({ width: 240 }),
      );
    });
    const img = await screen.findByTestId("checkin-ticket-qr-image");
    expect(img).toHaveAttribute("src", "data:image/png;base64,MOCK_QR");
    expect(screen.getByTestId("checkin-ticket-code")).toHaveTextContent("bk-qr-1");
    expect(screen.getByText("Cầu Lông Xanh — Cầu Giấy")).toBeVisible();
  });

  it("shows Vé QR Check-in only for PAID confirmed/checked_in bookings in HistoryTab", async () => {
    userApi.getBookingHistory.mockResolvedValue({
      bookingHistory: [
        {
          bookingId: "bk-paid",
          orderId: "ORD-PAID",
          center: "Cầu Lông Xanh",
          centerId: "c-1",
          centerName: "Cầu Lông Xanh",
          court_time: "Sân 1: 18:00-19:00",
          date: "2030-05-10",
          startsAt: "2030-05-10T11:00:00Z",
          endsAt: "2030-05-10T12:00:00Z",
          price: 120000,
          status: "confirmed",
          paymentStatus: "PAID",
        },
        {
          bookingId: "bk-unpaid",
          orderId: "ORD-UNPAID",
          center: "Cầu Lông Xanh",
          centerId: "c-1",
          centerName: "Cầu Lông Xanh",
          court_time: "Sân 2: 19:00-20:00",
          date: "2030-05-10",
          startsAt: "2030-05-10T12:00:00Z",
          endsAt: "2030-05-10T13:00:00Z",
          price: 120000,
          status: "confirmed",
          paymentStatus: "UNPAID",
        },
        {
          bookingId: "bk-cancelled",
          orderId: "ORD-CANCEL",
          center: "Cầu Lông Xanh",
          centerId: "c-1",
          centerName: "Cầu Lông Xanh",
          court_time: "Sân 3: 20:00-21:00",
          date: "2030-05-10",
          startsAt: "2030-05-10T13:00:00Z",
          endsAt: "2030-05-10T14:00:00Z",
          price: 120000,
          status: "cancelled",
          paymentStatus: "PAID",
        },
      ],
      total: 3,
      totalPages: 1,
    });

    render(
      <MemoryRouter>
        <HistoryTab
          user={{ userId: "user-1" }}
          navigate={vi.fn()}
          promptAction={vi.fn()}
          getStatusClass={() => "status-confirmed"}
          getStatusText={(s) => s}
        />
      </MemoryRouter>,
    );

    const qrBtn = await screen.findByTestId("qr-ticket-button-bk-paid");
    expect(qrBtn).toBeVisible();
    expect(screen.queryByTestId("qr-ticket-button-bk-unpaid")).toBeNull();
    expect(screen.queryByTestId("qr-ticket-button-bk-cancelled")).toBeNull();

    fireEvent.click(qrBtn);
    await screen.findByTestId("checkin-ticket-modal");
    expect(screen.getByTestId("checkin-ticket-code")).toHaveTextContent("bk-paid");
  });
});
