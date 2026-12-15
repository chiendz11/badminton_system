import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import { BranchContext } from "../../src/shared/branch/BranchContext";
import PartnerApplicationsPage from "../../src/features/partner/pages/PartnerApplicationsPage";
import SubscriptionManagementPage from "../../src/features/partner/pages/SubscriptionManagementPage";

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

describe("Wave 2A Admin UI: Partner Applications & SaaS Subscriptions", () => {
  it("allows super_admin to approve partner application and displays 1-time temp password", async () => {
    const appId = "app-uuid-1";
    http.defaults.adapter = async (config) => {
      if (config.url === "/api/booking/partner-applications") {
        return {
          data: {
            items: [
              {
                id: appId,
                type: "NEW_PARTNER",
                status: "PENDING_REVIEW",
                applicantUserId: null,
                applicantName: "Nguyễn Chủ Sân",
                applicantEmail: "newpartner@example.com",
                applicantPhone: "0912345678",
                centerName: "Cụm Sân Mỹ Đình",
                address: "8 Lê Quang Đạo",
                totalCourts: 6,
                documentFileIds: [],
                requestedPlanCode: "TRIAL_14",
                notes: "Cần duyệt sớm",
                createdCenterId: null,
                provisionedUserId: null,
                reviewedBy: null,
                reviewNote: null,
                reviewedAt: null,
                createdAt: "2030-01-10T10:00:00Z",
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
      if (config.url === "/api/booking/subscription-plans") {
        return {
          data: {
            items: [
              {
                id: "plan-trial",
                code: "TRIAL_14",
                name: "Dùng thử 14 ngày",
                description: "",
                billingCycle: "TRIAL",
                priceVnd: 0,
                durationDays: 14,
                maxCourts: 10,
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
      if (config.url === `/api/booking/partner-applications/${appId}/approve`) {
        return {
          data: {
            application: { id: appId, status: "APPROVED" },
            center: { id: "center-new-1", name: "Cụm Sân Mỹ Đình", isActive: false },
            subscription: { id: "sub-1", status: "TRIAL" },
            credentials: {
              userId: "user-mgr-1",
              email: "newpartner@example.com",
              temporaryPassword: "InitPass@2030",
              mustChangePassword: true,
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    render(
      <MemoryRouter>
        <QueryClientProvider client={makeClient()}>
          <SessionContext.Provider
            value={
              {
                admin: { userId: "admin-1", role: "super_admin", name: "Super" },
                loading: false,
              } as never
            }
          >
            <PartnerApplicationsPage />
          </SessionContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Cụm Sân Mỹ Đình")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Duyệt$/i }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Xác nhận duyệt & Tạo cụm sân nháp/i,
      }),
    );

    expect(await screen.findByText("InitPass@2030")).toBeInTheDocument();
  });

  it("lets center_manager publish draft center, renew SaaS via PayOS, and request add-branch", async () => {
    const centerId = "11111111-1111-4111-8111-111111111111";
    const calls: string[] = [];

    http.defaults.adapter = async (config) => {
      calls.push(`${config.method} ${config.url}`);
      if (config.url === "/api/booking/subscription-plans") {
        return {
          data: {
            items: [
              {
                id: "plan-month",
                code: "MONTHLY_STANDARD",
                name: "Gói Tháng Tiêu Chuẩn",
                description: "Gia hạn 30 ngày",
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
      if (config.url === `/api/booking/centers/${centerId}/subscription`) {
        return {
          data: {
            center: { id: centerId, name: "Chi nhánh Cầu Giấy", isActive: false },
            subscription: {
              id: "sub-1",
              centerId,
              planId: "plan-month",
              status: "TRIAL",
              startsAt: "2030-01-01T00:00:00Z",
              endsAt: "2030-01-15T00:00:00Z",
              graceEndsAt: "2030-01-18T00:00:00Z",
              autoHiddenAt: null,
              plan: {
                id: "plan-month",
                code: "TRIAL_14",
                name: "Dùng thử 14 ngày",
                description: "",
                billingCycle: "TRIAL",
                priceVnd: 0,
                durationDays: 14,
                maxCourts: 10,
                isActive: true,
              },
            },
            invoices: [],
            publishReadiness: { ok: true, reasons: [] },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/partner-applications/mine") {
        return { data: { items: [] }, status: 200, statusText: "OK", headers: {}, config };
      }
      if (config.url === `/api/booking/centers/${centerId}/publish`) {
        return {
          data: { id: centerId, name: "Chi nhánh Cầu Giấy", isActive: true, published: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === `/api/booking/centers/${centerId}/subscription/checkout`) {
        return {
          data: {
            invoice: { id: "inv-1", providerOrderCode: 999999, amount: 500000 },
            checkoutUrl: "https://pay.payos.vn/web/sub-999",
            expiresAt: "2030-01-10T10:15:00Z",
          },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/partner-applications/branch") {
        return {
          data: { id: "branch-req-1", status: "PENDING_REVIEW", centerName: "Cơ sở Hà Đông" },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    render(
      <MemoryRouter>
        <QueryClientProvider client={makeClient()}>
          <SessionContext.Provider
            value={
              {
                admin: { userId: "mgr-1", role: "center_manager", name: "Chủ sân" },
                loading: false,
              } as never
            }
          >
            <BranchContext.Provider
              value={{
                branches: [{ centerId, name: "Chi nhánh Cầu Giấy" }],
                selectedBranchId: centerId,
                setSelectedBranchId: () => {},
                activeBranch: { centerId, name: "Chi nhánh Cầu Giấy" },
                loading: false,
                isStaff: false,
              }}
            >
              <SubscriptionManagementPage />
            </BranchContext.Provider>
          </SessionContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Chi nhánh Cầu Giấy/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Mở bán lên hệ thống/i }));
    fireEvent.click(screen.getByRole("button", { name: /Gia hạn qua PayOS/i }));

    fireEvent.click(screen.getByRole("button", { name: /Yêu cầu mở thêm chi nhánh/i }));
    fireEvent.change(screen.getByPlaceholderText("Tên chi nhánh mới *"), {
      target: { value: "Cơ sở Hà Đông" },
    });
    fireEvent.change(screen.getByPlaceholderText("Địa chỉ chi nhánh *"), {
      target: { value: "50 Quang Trung, Hà Đông" },
    });
    fireEvent.change(screen.getByPlaceholderText("SĐT chi nhánh *"), {
      target: { value: "0909888777" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Gửi yêu cầu$/i }));

    await waitFor(() => {
      expect(calls).toContain(`post /api/booking/centers/${centerId}/publish`);
      expect(calls).toContain(`post /api/booking/centers/${centerId}/subscription/checkout`);
      expect(calls).toContain("post /api/booking/partner-applications/branch");
    });
  });
});
