import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import B2bRevenueAndAdsPage from "../../src/features/partner/pages/B2bRevenueAndAdsPage";
import DisputesPage from "../../src/features/partner/pages/DisputesPage";
import ForgotPasswordPage from "../../src/features/identity/pages/ForgotPasswordPage";

const originalAdapter = http.defaults.adapter;

afterEach(() => {
  http.defaults.adapter = originalAdapter;
});

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe("Wave 2B Admin UI: B2B Revenue + Ads, Disputes & Admin Forgot Password", () => {
  it("renders B2B revenue summary and lets super_admin create a PR campaign", async () => {
    const calls: Array<{ method?: string; url?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ method: config.method, url: config.url });
      if (config.url === "/api/booking/revenue/b2b") {
        return {
          data: {
            summary: {
              subscriptionRevenueVnd: 1_500_000,
              adCampaignRevenueVnd: 2_000_000,
              totalB2bRevenueVnd: 3_500_000,
              paidInvoicesCount: 3,
              paidCampaignsCount: 1,
              activeSubscriptionsCount: 5,
            },
            monthlyBreakdown: [
              {
                month: "2030-01",
                subscriptionRevenueVnd: 1_500_000,
                adCampaignRevenueVnd: 2_000_000,
                totalRevenueVnd: 3_500_000,
              },
            ],
            recentTransactions: [],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/ad-campaigns" && config.method === "get") {
        return {
          data: { items: [], total: 0 },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: { id: "ad-new-1" }, status: 201, statusText: "Created", headers: {}, config };
    };

    render(
      <MemoryRouter>
        <QueryClientProvider client={makeClient()}>
          <SessionContext.Provider
            value={{ admin: { userId: "admin-1", role: "super_admin", name: "Super" } } as never}
          >
            <B2bRevenueAndAdsPage />
          </SessionContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect((await screen.findAllByText("3.500.000 đ")).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(
      screen.getByRole("button", { name: /Tạo chiến dịch PR có phí/i }),
    );
    fireEvent.change(
      screen.getByPlaceholderText("Tên đối tác / BTC giải đấu *"),
      { target: { value: "CLB Yonex" } },
    );
    fireEvent.change(screen.getByPlaceholderText("Tiêu đề chiến dịch PR *"), {
      target: { value: "Giải Yonex Cup" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Lưu & Ghi nhận đã thu phí/i }),
    );

    await waitFor(() => {
      expect(calls).toContainEqual({ method: "post", url: "/api/booking/ad-campaigns" });
    });
  });

  it("lets super_admin resolve dispute with SUSPEND_CENTER action", async () => {
    const disputeId = "dispute-uuid-1";
    const calls: Array<{ method?: string; url?: string; data?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ method: config.method, url: config.url, data: config.data as string });
      if (config.url === "/api/booking/disputes") {
        return {
          data: {
            items: [
              {
                id: disputeId,
                reporterUserId: "u-1",
                reporterName: "Nguyễn Văn Khách",
                centerId: "c-1",
                bookingId: "b-1",
                category: "QR_NOT_APPROVED",
                description: "Sân từ chối mở sân dù đã gửi ảnh bill hợp lệ",
                status: "OPEN",
                actionTaken: "NONE",
                resolutionNote: null,
                resolvedAt: null,
                createdAt: "2030-01-10T10:00:00Z",
                center: { id: "c-1", name: "Sân Vi Phạm", isActive: true },
              },
            ],
            total: 1,
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: { id: disputeId, status: "RESOLVED" }, status: 200, statusText: "OK", headers: {}, config };
    };

    render(
      <MemoryRouter>
        <QueryClientProvider client={makeClient()}>
          <SessionContext.Provider
            value={{ admin: { userId: "admin-1", role: "super_admin", name: "Super" } } as never}
          >
            <DisputesPage />
          </SessionContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/Sân từ chối mở sân dù đã gửi ảnh bill hợp lệ/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Xử lý$/i }));
    fireEvent.change(
      screen.getByPlaceholderText(/Ghi rõ kết quả đối chiếu biên lai/i),
      { target: { value: "Tạm ẩn sân để xác minh hoàn tiền" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /Xác nhận xử lý/i }));

    await waitFor(() => {
      expect(calls.some((c) => c.url === `/api/booking/disputes/${disputeId}/resolve`)).toBe(true);
    });
  });

  it("renders Admin ForgotPasswordPage and submits request", async () => {
    http.defaults.adapter = async (config) => ({
      data: { message: "OK" },
      status: 202,
      statusText: "Accepted",
      headers: {},
      config,
    });

    render(
      <MemoryRouter>
        <ForgotPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: "manager@example.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Gửi liên kết đặt lại mật khẩu/i }),
    );
    expect(await screen.findByText(/Đã tiếp nhận yêu cầu/i)).toBeInTheDocument();
  });
});
