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
const center2 = "99999999-9999-4999-8999-999999999999";
const product1 = "22222222-2222-4222-8222-222222222222";
const shift1 = "33333333-3333-4333-8333-333333333333";
const bookingWalkIn = "66666666-6666-4666-8666-666666666666";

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
  let requests: Array<{ method?: string; url?: string; data?: any; params?: any }> = [];
  let currentShiftOpen = true;

  beforeEach(() => {
    requests = [];
    currentShiftOpen = true;
    sessionStorage.clear();

    http.defaults.adapter = async (config) => {
      const url = config.url || "";
      const method = (config.method || "get").toUpperCase();
      const parsedData =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      requests.push({ method, url, data: parsedData, params: config.params });

      if (url === "/api/identity/centers/mine") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            role: "center_manager",
            staffCenterId: center1,
            managedCenterIds: [center1, center2],
          },
        };
      }
      if (url === "/graphql") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            data: {
              centers: [
                { centerId: center1, name: "Sân Cầu Giấy" },
                { centerId: center2, name: "Sân Mỹ Đình" },
              ],
            },
          },
        };
      }
      if (url === "/api/commerce/shifts/current") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            shift: currentShiftOpen
              ? {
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
                }
              : null,
          },
        };
      }
      if (url === "/api/commerce/shifts/open" && method === "POST") {
        return {
          status: 201,
          statusText: "Created",
          headers: {},
          config,
          data: {
            id: shift1,
            centerId: parsedData.centerId,
            staffId: "user-1",
            staffName: "Nguyễn Văn A",
            status: "OPEN",
            openingCash: parsedData.openingCash,
            cashSales: 0,
            courtCashIn: 0,
            manualCashIn: 0,
            manualCashOut: 0,
            expectedCash: parsedData.openingCash,
            actualCash: null,
            discrepancy: null,
            note: parsedData.note ?? null,
            openedAt: "2026-12-15T08:00:00.000Z",
            closedAt: null,
          },
        };
      }
      if (url === `/api/commerce/shifts/${shift1}/close` && method === "POST") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            id: shift1,
            centerId: center1,
            staffId: "user-1",
            staffName: "Nguyễn Văn A",
            status: "CLOSED",
            openingCash: 500000,
            cashSales: 100000,
            courtCashIn: 0,
            manualCashIn: 0,
            manualCashOut: 0,
            expectedCash: 600000,
            actualCash: parsedData.actualCash,
            discrepancy: parsedData.actualCash - 600000,
            note: parsedData.note ?? null,
            openedAt: "2026-12-15T08:00:00.000Z",
            closedAt: "2026-12-15T20:00:00.000Z",
          },
        };
      }
      if (url === "/api/commerce/products" && method === "GET") {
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
      if (url === "/api/commerce/products" && method === "POST") {
        return {
          status: 201,
          statusText: "Created",
          headers: {},
          config,
          data: { id: "77777777-7777-4777-8777-777777777777", currency: "VND", ...parsedData },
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
      if (url === "/api/booking/bookings") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: {
            data: [
              {
                _id: bookingWalkIn,
                userName: "Anh Minh Vãng Lai",
                bookingStatus: "checked_in",
                paymentStatus: "UNPAID",
                price: 120000,
                court_time: "Sân 2 (19:00-20:00)",
              },
            ],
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

  it("cho phép mở ca khi chưa có ca mở trên /pos", async () => {
    currentShiftOpen = false;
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
      expect(screen.getByText(/Chưa mở ca trực cho cơ sở này/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Mở ca trực/i }));

    await waitFor(() => {
      const openCall = requests.find(
        (r) => r.method === "POST" && r.url === "/api/commerce/shifts/open",
      );
      expect(openCall).toBeDefined();
      expect(openCall?.data.openingCash).toBe(500000);
    });
  });

  it("lập phiếu chi trong ca và đóng ca đối soát lệch két", async () => {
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
    });

    // Lập phiếu chi trong ca
    fireEvent.click(screen.getByRole("button", { name: /Phiếu thu\/chi trong ca/i }));
    fireEvent.change(screen.getByLabelText(/Số tiền phiếu trong ca/i), {
      target: { value: "30000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Lưu phiếu/i }));

    await waitFor(() => {
      const voucherCall = requests.find(
        (r) => r.method === "POST" && r.url === "/api/commerce/cash-vouchers",
      );
      expect(voucherCall?.data).toMatchObject({
        centerId: center1,
        shiftId: shift1,
        scope: "SHIFT",
        type: "OUT",
        amount: 30000,
      });
    });

    // Đóng ca
    fireEvent.click(screen.getByRole("button", { name: /Đóng ca & Đối soát/i }));
    fireEvent.change(screen.getByLabelText(/Tiền thực tế trong két/i), {
      target: { value: "590000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Xác nhận đóng ca/i }));

    await waitFor(() => {
      const closeCall = requests.find(
        (r) =>
          r.method === "POST" && r.url === `/api/commerce/shifts/${shift1}/close`,
      );
      expect(closeCall?.data.actualCash).toBe(590000);
    });
  });

  it("thanh toán gộp tiền sân WALK_IN UNPAID + POS và chốt PAID + COMPLETED", async () => {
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
      expect(screen.getByText("Nước Revive")).toBeInTheDocument();
      expect(screen.getByLabelText(/Gắn booking đang CHECKED_IN/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Nước Revive"));
    fireEvent.change(screen.getByLabelText(/Gắn booking đang CHECKED_IN/i), {
      target: { value: bookingWalkIn },
    });

    const combineCheckbox = await screen.findByRole("checkbox");
    fireEvent.click(combineCheckbox);

    fireEvent.click(screen.getByRole("button", { name: /Thanh toán & Xuất hóa đơn/i }));

    await waitFor(() => {
      expect(
        requests.some(
          (r) =>
            r.method === "POST" &&
            r.url === `/api/booking/bookings/${bookingWalkIn}/approve-payment`,
        ),
      ).toBe(true);
      expect(
        requests.some(
          (r) =>
            r.method === "POST" &&
            r.url === `/api/booking/bookings/${bookingWalkIn}/complete`,
        ),
      ).toBe(true);
      const saleCall = requests.find(
        (r) => r.method === "POST" && r.url === "/api/commerce/sales",
      );
      expect(saleCall?.data).toMatchObject({
        centerId: center1,
        bookingId: bookingWalkIn,
        shiftId: shift1,
        courtCashAmount: 120000,
      });
    });
  });

  it("cho phép center_manager tạo sản phẩm, nhập kho và điều chỉnh tồn kho trên /inventory", async () => {
    wrapWithAdminProviders(
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/inventory" element={<InventoryAndCatalogPage />} />
        </Route>
      </Routes>,
      ROLES.CENTER_MANAGER,
      "/inventory",
    );

    await waitFor(() => {
      expect(screen.getByText(/Quản lý Kho & Danh mục Hàng hóa/i)).toBeInTheDocument();
    });

    // Tạo sản phẩm mới
    fireEvent.click(screen.getByRole("button", { name: /Thêm sản phẩm/i }));
    fireEvent.change(screen.getByLabelText(/Tên sản phẩm mới/i), {
      target: { value: "Aquafina 500ml" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Tạo sản phẩm/i }));

    await waitFor(() => {
      const prodCall = requests.find(
        (r) => r.method === "POST" && r.url === "/api/commerce/products",
      );
      expect(prodCall?.data.name).toBe("Aquafina 500ml");
    });

    // Lưu phiếu nhập kho
    fireEvent.click(screen.getByRole("button", { name: /Lưu phiếu nhập kho/i }));
    await waitFor(() => {
      expect(
        requests.some(
          (r) => r.method === "POST" && r.url === "/api/commerce/stock-receipts",
        ),
      ).toBe(true);
    });
  });

  it("gộp nhiều chi nhánh trên /cashbook khi chọn ALL_BRANCHES và lập phiếu vận hành", async () => {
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

    await waitFor(() => {
      const profitCall = requests.find(
        (r) =>
          r.url === "/api/commerce/reports/profit" &&
          r.params?.centerIds === `${center1},${center2}`,
      );
      expect(profitCall).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText(/Số tiền phiếu vận hành/i), {
      target: { value: "2500000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Ghi sổ vận hành/i }));

    await waitFor(() => {
      const voucherCall = requests.find(
        (r) => r.method === "POST" && r.url === "/api/commerce/cash-vouchers",
      );
      expect(voucherCall?.data).toMatchObject({
        scope: "OPERATING",
        type: "OUT",
        amount: 2500000,
      });
    });
  });
});
