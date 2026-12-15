import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import http from "../../src/shared/api/http.js";
import PartnerRegisterPage from "../../src/features/partner/pages/PartnerRegisterPage";

const originalAdapter = http.defaults.adapter;

afterEach(() => {
  http.defaults.adapter = originalAdapter;
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <PartnerRegisterPage />
    </QueryClientProvider>,
  );
}

describe("Flow 1 & 2: Public /partner landing & application form", () => {
  it("loads public SaaS plans and submits partner onboarding application", async () => {
    const calls: Array<{ method?: string; url?: string; data?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ method: config.method, url: config.url, data: config.data });
      if (config.url === "/api/booking/subscription-plans") {
        return {
          data: {
            items: [
              {
                id: "plan-trial",
                code: "TRIAL_14",
                name: "Dùng thử 14 ngày",
                description: "Dùng thử miễn phí toàn bộ tính năng.",
                billingCycle: "TRIAL",
                priceVnd: 0,
                durationDays: 14,
                maxCourts: 10,
                isActive: true,
              },
              {
                id: "plan-month",
                code: "MONTHLY_STANDARD",
                name: "Gói Tháng Tiêu Chuẩn",
                description: "Không hoa hồng đơn đặt.",
                billingCycle: "MONTHLY",
                priceVnd: 500000,
                durationDays: 30,
                maxCourts: 20,
                isActive: true,
              },
            ],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/partner-applications") {
        return {
          data: {
            id: "app-001",
            status: "PENDING_REVIEW",
            centerName: "CLB Cầu Lông Hoàng Gia",
            requestedPlanCode: "MONTHLY_STANDARD",
            createdAt: "2030-01-10T10:00:00Z",
          },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    renderPage();

    const planMatches = await screen.findAllByText("Gói Tháng Tiêu Chuẩn");
    expect(planMatches.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("500.000 đ")).toBeInTheDocument();

    fireEvent.click(planMatches[0]);

    fireEvent.change(screen.getByPlaceholderText("Nguyễn Văn An"), {
      target: { value: "Trần Chủ Sân" },
    });
    fireEvent.change(screen.getByPlaceholderText("chusan@cumsancaugiay.vn"), {
      target: { value: "chusansao@example.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("0912345678"), {
      target: { value: "0988777666" },
    });
    fireEvent.change(screen.getByPlaceholderText("CLB Cầu Lông Sao Mai"), {
      target: { value: "CLB Cầu Lông Hoàng Gia" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("128 Xuân Thủy, Cầu Giấy, Hà Nội"),
      { target: { value: "25 Nguyễn Phong Sắc, Cầu Giấy" } },
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Gửi hồ sơ đăng ký đối tác/i }),
    );

    expect(
      await screen.findByText(/Đã gửi hồ sơ hợp tác thành công/i),
    ).toBeInTheDocument();

    await waitFor(() => {
      const submitCall = calls.find(
        (c) => c.url === "/api/booking/partner-applications",
      );
      expect(submitCall).toBeTruthy();
      expect(JSON.parse(String(submitCall?.data))).toMatchObject({
        applicantName: "Trần Chủ Sân",
        applicantEmail: "chusansao@example.com",
        requestedPlanCode: "MONTHLY_STANDARD",
      });
    });
  });
});
