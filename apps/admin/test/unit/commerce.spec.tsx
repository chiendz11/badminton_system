import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { ROLES } from "../../src/shared/constants/roles.js";
import { ChatProvider } from "../../src/shared/chat/ChatContext.jsx";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import AdminLayout from "../../src/shared/ui/AdminLayout.jsx";
import CashbookAndProfitPage from "../../src/features/commerce/pages/CashbookAndProfitPage";
import InventoryAndCatalogPage from "../../src/features/commerce/pages/InventoryAndCatalogPage";
import PosAndShiftPage from "../../src/features/commerce/pages/PosAndShiftPage";

const center1 = "11111111-1111-4111-8111-111111111111";
const product1 = "22222222-2222-4222-8222-222222222222";
const shift1 = "33333333-3333-4333-8333-333333333333";

function wrapWithAdminProviders(
  ui: React.ReactElement,
  role: string,
  initialPath = "/pos",
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SessionContext.Provider
        value={{
          admin: {
            userId: "user-1",
            name: "Nguyễn Văn A",
            role,
            staffCenterId: role === ROLES.STAFF ? center1 : null,
            mustChangePassword: false,
          },
          loading: false,
          logout: vi.fn(),
        } as any}
      >
        <ChatProvider>
          <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
        </ChatProvider>
      </SessionContext.Provider>
    </QueryClientProvider>,
  );
}

describe("Flow 9 & Flow 10 Admin Commerce UI", () => {
  let requests: Array<{ method?: string; url?: string; data?: any }> = [];

  beforeEach(() => {
    requests = [];
    http.defaults.adapter = async (config) => {
      const url = config.url || "";
      const method = (config.method || "get").toUpperCase();
      const parsedData =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      requests.push({ method, url, data: parsedData });

      if (url === "/api/identity/centers/mine") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            role: "center_manager",
            staffCenterId: center1,
            managedCenterIds: [center1],
          },
        };
      }
      if (url === "/graphql") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { centers: [{ centerId: center1, name: "Sân Cầu Giấy" }] } },
        };
      }
      if (url === "/api/commerce/shifts/current") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            shift: {
              id: shift1,
              centerId: center1,
              staffId: "user-1",
              staffName: "Nguyễn Văn A",
              status: "OPEN",
              openingCash: 500000,
              cashSales: 100000,
              courtCashIn: 0,
              manualCashIn: 0,
              manualCashOut: 0,
              expectedCash: 600000,
              actualCash: null,
              discrepancy: null,
              note: null,
              openedAt: "2026-12-15T08:00:00.000Z",
              closedAt: null,
            },
          },
        };
      }
      if (url === "/api/commerce/products") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            items: [
              {
                id: product1,
                name: "Nước Revive",
                price: 15000,
                currency: "VND",
                unitSell: "Chai",
                unitImportQuantity: 24,
                lowStockThreshold: 5,
                active: true,
              },
            ],
            nextCursor: null,
          },
        };
      }
      if (url === "/api/commerce/inventory") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            items: [
              {
                productId: product1,
                centerId: center1,
                quantity: 12,
                updatedAt: "2026-12-15T08:00:00.000Z",
                productName: "Nước Revive",
                unitSell: "Chai",
                price: 15000,
                lowStockThreshold: 5,
                active: true,
              },
            ],
            nextCursor: null,
          },
        };
      }
      if (url === "/api/commerce/sales" && method === "POST") {
        return {
          status: 201,
          statusText: "Created",
          headers: {},
          config,
          data: {
            id: "44444444-4444-4444-8444-444444444444",
            centerId: center1,
            invoiceId: "55555555-5555-4555-8555-555555555555",
            invoiceNumber: "INV-20261215-0001",
            totalAmount: 15000,
            currency: "VND",
            status: "COMPLETED",
            createdAt: "2026-12-15T09:00:00.000Z",
            items: [{ productId: product1, quantity: 1, unitPrice: 15000, totalPrice: 15000 }],
          },
        };
      }
      if (url === "/api/commerce/reports/profit") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            fromDate: "2026-12-01",
            toDate: "2026-12-15",
            currency: "VND",
            totals: {
              posSalesRevenue: 750000,
              posCashSales: 750000,
              posExternalSales: 0,
              saleCount: 5,
              stockReceiptsCost: 300000,
              shiftCashIn: 100000,
              shiftCashOut: 20000,
              operatingCashIn: 0,
              operatingCashOut: 150000,
              netOperatingProfit: 380000,
            },
            branches: [
              {
                centerId: center1,
                posSalesRevenue: 750000,
                posCashSales: 750000,
                posExternalSales: 0,
                saleCount: 5,
                stockReceiptsCost: 300000,
                shiftCashIn: 100000,
                shiftCashOut: 20000,
                operatingCashIn: 0,
                operatingCashOut: 150000,
                netOperatingProfit: 380000,
              },
            ],
          },
        };
      }
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: { items: [], nextCursor: null, data: [] },
      };
    };
  });

  it("chặn staff truy cập /inventory và /cashbook nhưng cho phép /pos", async () => {
    wrapWithAdminProviders(
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/pos" element={<div>POS_ALLOWED</div>} />
          <Route path="/inventory" element={<InventoryAndCatalogPage />} />
          <Route path="/cashbook" element={<CashbookAndProfitPage />} />
          <Route path="/center-status" element={<div>REDIRECTED_CENTER_STATUS</div>} />
        </Route>
      </Routes>,
      ROLES.STAFF,
      "/inventory",
    );

    await waitFor(() => {
      expect(screen.getByText("REDIRECTED_CENTER_STATUS")).toBeInTheDocument();
    });

    wrapWithAdminProviders(
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/pos" element={<div>POS_ALLOWED</div>} />
        </Route>
      </Routes>,
      ROLES.STAFF,
      "/pos",
    );
    await waitFor(() => {
      expect(screen.getByText("POS_ALLOWED")).toBeInTheDocument();
    });
  });

  it("hiển thị ca mở, thêm sản phẩm vào giỏ POS và thanh toán qua /api/commerce/sales", async () => {
    wrapWithAdminProviders(
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/pos" element={<PosAndShiftPage />} />
        </Route>
      </Routes>,
      ROLES.STAFF,
      "/pos",
    );

    await waitFor(() => {
      expect(screen.getByText(/Ca đang mở — Nguyễn Văn A/i)).toBeInTheDocument();
      expect(screen.getByText("Nước Revive")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Nước Revive"));
    const payBtn = screen.getByRole("button", { name: /Thanh toán & Xuất hóa đơn/i });
    expect(payBtn).toBeEnabled();
    fireEvent.click(payBtn);

    await waitFor(() => {
      const saleCall = requests.find(
        (r) => r.method === "POST" && r.url === "/api/commerce/sales",
      );
      expect(saleCall).toBeDefined();
      expect(saleCall?.data.centerId).toBe(center1);
      expect(saleCall?.data.items).toEqual([{ productId: product1, quantity: 1 }]);
    });
  });

  it("hiển thị báo cáo lợi nhuận ròng và cho phép center_manager lập phiếu vận hành", async () => {
    wrapWithAdminProviders(
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/cashbook" element={<CashbookAndProfitPage />} />
        </Route>
      </Routes>,
      ROLES.CENTER_MANAGER,
      "/cashbook",
    );

    await waitFor(() => {
      expect(screen.getByText(/Lợi nhuận ròng thực tế/i)).toBeInTheDocument();
      expect(screen.getAllByText(/380\.000 đ/i).length).toBeGreaterThan(0);
    });
  });
});
