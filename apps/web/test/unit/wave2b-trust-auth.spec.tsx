import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import ForgotPasswordPage from "../../src/features/identity/pages/ForgotPasswordPage";
import ResetPasswordPage from "../../src/features/identity/pages/ResetPasswordPage";
import AdCampaignBanner from "../../src/features/trust/components/AdCampaignBanner";
import {
  BookingReviewModal,
  DisputeReportModal,
} from "../../src/features/trust/components/ReviewAndDisputeModals";

const originalAdapter = http.defaults.adapter;

afterEach(() => {
  http.defaults.adapter = originalAdapter;
});

describe("Wave 2B Web UI: Forgot/Reset Password, PR Banner, Review & Dispute Modals", () => {
  it("submits forgot-password and reset-password with hash token", async () => {
    const calls: Array<{ url?: string; data?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ url: config.url, data: config.data as string });
      return {
        data: { message: "OK" },
        status: 202,
        statusText: "Accepted",
        headers: {},
        config,
      };
    };

    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Địa chỉ email/i), {
      target: { value: "player@example.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Gửi liên kết đặt lại mật khẩu/i }),
    );

    expect(
      await screen.findByText(/Kiểm tra hộp thư của bạn/i),
    ).toBeInTheDocument();

    render(
      <MemoryRouter initialEntries={["/reset-password#token=reset-token-123"]}>
        <ResetPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/^Mật khẩu mới$/i), {
      target: { value: "NewPass123!" },
    });
    fireEvent.change(screen.getByLabelText(/Nhập lại mật khẩu mới/i), {
      target: { value: "NewPass123!" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Xác nhận đổi mật khẩu/i }),
    );

    expect(
      await screen.findByText(/Đặt lại mật khẩu thành công/i),
    ).toBeInTheDocument();
    expect(calls[1].url).toBe("/api/auth/reset-password");
    expect(JSON.parse(calls[1].data!)).toEqual({
      token: "reset-token-123",
      newPassword: "NewPass123!",
    });
  });

  it("renders active PR/tournament banner and submits review & dispute modals", async () => {
    const calls: Array<{ url?: string; data?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ url: config.url, data: config.data as string });
      if (config.url === "/api/booking/ad-campaigns/active") {
        return {
          data: {
            items: [
              {
                id: "ad-1",
                partnerName: "CLB Cầu Giấy",
                title: "Giải Cầu Lông Mùa Thu 2030",
                summary: "Tổng giải thưởng 50 triệu đồng",
                imageUrl: null,
                targetUrl: "https://example.com/giai",
                placement: "TOURNAMENT_SPOTLIGHT",
                startsAt: "2030-01-01T00:00:00Z",
                endsAt: "2030-02-01T00:00:00Z",
              },
            ],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: { id: "ok-1" }, status: 201, statusText: "Created", headers: {}, config };
    };

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <AdCampaignBanner />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("Giải Cầu Lông Mùa Thu 2030"),
    ).toBeInTheDocument();

    const onReviewDone = vi.fn();
    render(
      <BookingReviewModal
        bookingId="booking-1"
        centerId="center-1"
        centerName="Sân A"
        onClose={vi.fn()}
        onSubmitted={onReviewDone}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Nhận xét trải nghiệm sân/i), {
      target: { value: "Sân rất thoáng và sạch" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Gửi đánh giá/i }));

    render(
      <DisputeReportModal
        bookingId="booking-1"
        centerId="center-1"
        centerName="Sân A"
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Nội dung chi tiết/i), {
      target: { value: "Đã chuyển khoản nhưng nhân viên báo không thấy bill" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Gửi khiếu nại/i }));

    await waitFor(() => {
      expect(calls.some((c) => c.url === "/api/content/centers/center-1/reviews")).toBe(true);
      expect(calls.some((c) => c.url === "/api/booking/disputes")).toBe(true);
    });
  });
});
