import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  commerceApi,
  createIdempotencyKey,
} from "../../../shared/api/commerce.js";

const CONTRACT_STATUSES = ["ACTIVE", "EXPIRED", "SUSPENDED"];

function formatMoney(val) {
  return Number(val || 0).toLocaleString("vi-VN") + " đ";
}

export default function CommerceAdminPage() {
  const { admin } = useContext(SessionContext) || {};
  const isSuperAdmin = admin?.role === ROLES.SUPER_ADMIN;

  const [tab, setTab] = useState("pos");
  const [centerId, setCenterId] = useState(admin?.centerId || "");
  const [products, setProducts] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [salesReport, setSalesReport] = useState(null);
  const [invoiceDetail, setInvoiceDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Giỏ hàng POS + Idempotency-Key chống double-click
  const [cart, setCart] = useState([]);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [externalRef, setExternalRef] = useState("");
  const [saleIdemKey, setSaleIdemKey] = useState(() => createIdempotencyKey());
  const [submittingSale, setSubmittingSale] = useState(false);

  // Báo cáo doanh thu theo ngày
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Tạo hợp đồng B2B mới (super_admin) khớp 100% với PartnerContract trong schema.prisma
  const [contractForm, setContractForm] = useState({
    centerId: "",
    managerId: "",
    packageType: "MONTHLY_3",
    monthlyFee: "500000",
    startDate: "",
    endDate: "",
    statusNote: "",
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = centerId ? { centerId } : {};
      const [prodRes, invRes, conRes] = await Promise.all([
        commerceApi.listProducts(params),
        commerceApi.listInventory(params),
        commerceApi.listContracts(params),
      ]);
      setProducts(prodRes.data?.items || prodRes.data || []);
      setInventory(invRes.data?.items || invRes.data || []);
      setContracts(conRes.data?.items || conRes.data || []);
    } catch (err) {
      setError(
        err?.response?.data?.message || "Không tải được dữ liệu Commerce.",
      );
    } finally {
      setLoading(false);
    }
  }, [centerId]);

  const loadSalesReport = useCallback(async () => {
    try {
      const res = await commerceApi.getSalesReport({
        ...(centerId ? { centerId } : {}),
        ...(dateFrom ? { from: dateFrom } : {}),
        ...(dateTo ? { to: dateTo } : {}),
      });
      setSalesReport(res.data);
    } catch (err) {
      setError(
        err?.response?.data?.message || "Không tải được báo cáo doanh thu.",
      );
    }
  }, [centerId, dateFrom, dateTo]);

  useEffect(() => {
    loadData();
    loadSalesReport();
  }, [loadData, loadSalesReport]);

  const addToCart = (product) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        return prev.map((i) =>
          i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          unitPrice: Number(product.price || 0),
          unitSell: product.unitSell || "",
          quantity: 1,
        },
      ];
    });
  };

  const updateCartQty = (productId, qty) => {
    const num = Number(qty);
    if (num <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, quantity: num } : i)),
    );
  };

  const totalAmount = useMemo(
    () => cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [cart],
  );

  const handleViewInvoice = async (invoiceId) => {
    try {
      const res = await commerceApi.getInvoice(invoiceId);
      setInvoiceDetail(res.data);
    } catch (err) {
      setError(
        err?.response?.data?.message || "Không lấy được chi tiết hóa đơn.",
      );
    }
  };

  const handleCreateSale = async (e) => {
    e.preventDefault();
    if (submittingSale || cart.length === 0) return;
    setSubmittingSale(true);
    setError("");
    setMessage("");
    try {
      const res = await commerceApi.createSale(
        {
          ...(centerId ? { centerId } : {}),
          paymentMethod,
          ...(paymentMethod === "EXTERNAL_REFERENCE" && externalRef
            ? { externalReference: externalRef }
            : {}),
          items: cart.map(({ productId, quantity }) => ({
            productId,
            quantity,
          })),
        },
        saleIdemKey,
      );
      const created = res.data;
      setMessage(
        `Tạo đơn POS thành công (${created.id || created.saleId || "OK"}).`,
      );
      setCart([]);
      setExternalRef("");
      setSaleIdemKey(createIdempotencyKey());
      if (created.invoiceId || created.invoice?.id) {
        await handleViewInvoice(created.invoiceId || created.invoice.id);
      }
      await Promise.all([loadData(), loadSalesReport()]);
    } catch (err) {
      setError(err?.response?.data?.message || "Tạo đơn POS thất bại.");
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleCreateContract = async (e) => {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      await commerceApi.createContract({
        centerId: contractForm.centerId.trim(),
        managerId: contractForm.managerId.trim(),
        packageType: contractForm.packageType,
        monthlyFee: Number(contractForm.monthlyFee),
        startDate: contractForm.startDate,
        endDate: contractForm.endDate,
        ...(contractForm.statusNote.trim()
          ? { statusNote: contractForm.statusNote.trim() }
          : {}),
      });
      setMessage("Đã tạo hợp đồng B2B SaaS mới.");
      setContractForm({
        centerId: "",
        managerId: "",
        packageType: "MONTHLY_3",
        monthlyFee: "500000",
        startDate: "",
        endDate: "",
        statusNote: "",
      });
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Tạo hợp đồng thất bại.");
    }
  };

  const handleChangeContractStatus = async (contractId, status) => {
    setError("");
    setMessage("");
    try {
      await commerceApi.updateContractStatus(contractId, status);
      setMessage(`Đã cập nhật trạng thái hợp đồng thành ${status}.`);
      await loadData();
    } catch (err) {
      setError(
        err?.response?.data?.message || "Cập nhật trạng thái hợp đồng thất bại.",
      );
    }
  };

  const rows = Array.isArray(salesReport?.items)
    ? salesReport.items
    : Array.isArray(salesReport?.rows)
      ? salesReport.rows
      : [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">
          Quản lý Commerce (POS, Kho & Hợp đồng)
        </h1>
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Lọc theo Center ID..."
            value={centerId}
            onChange={(e) => setCenterId(e.target.value)}
            className="border rounded px-3 py-1.5 text-sm"
          />
          <button
            type="button"
            onClick={() => {
              loadData();
              loadSalesReport();
            }}
            className="px-3 py-1.5 rounded bg-emerald-600 text-white text-sm"
          >
            Làm mới
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3 rounded bg-emerald-50 text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3 rounded bg-red-50 text-red-800">{error}</div>
      )}
      {loading && <p className="text-sm text-gray-500">Đang tải dữ liệu...</p>}

      <div className="flex gap-2 border-b pb-2">
        <button
          type="button"
          onClick={() => setTab("pos")}
          className={`px-4 py-2 rounded ${tab === "pos" ? "bg-emerald-600 text-white" : "bg-gray-100"}`}
        >
          Bán hàng POS & Doanh thu
        </button>
        <button
          type="button"
          onClick={() => setTab("inventory")}
          className={`px-4 py-2 rounded ${tab === "inventory" ? "bg-emerald-600 text-white" : "bg-gray-100"}`}
        >
          Tồn kho
        </button>
        <button
          type="button"
          onClick={() => setTab("contracts")}
          className={`px-4 py-2 rounded ${tab === "contracts" ? "bg-emerald-600 text-white" : "bg-gray-100"}`}
        >
          Hợp đồng B2B SaaS
        </button>
      </div>

      {tab === "pos" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Danh sách mặt hàng */}
            <div className="border rounded p-4 space-y-3">
              <h2 className="font-semibold text-lg">Chọn mặt hàng</h2>
              <div className="divide-y">
                {products.map((p) => (
                  <div
                    key={p.id}
                    className="py-2 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-medium">{p.name}</div>
                      <div className="text-sm text-gray-500">
                        {p.barcode ? `Barcode: ${p.barcode} • ` : ""}
                        {formatMoney(p.price)} / {p.unitSell || "đơn vị"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => addToCart(p)}
                      className="px-3 py-1 rounded bg-emerald-600 text-white text-sm"
                    >
                      + Thêm
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Giỏ hàng & Thanh toán POS */}
            <form
              onSubmit={handleCreateSale}
              className="border rounded p-4 space-y-4"
            >
              <h2 className="font-semibold text-lg">Đơn bán hàng POS</h2>
              {cart.length === 0 ? (
                <p className="text-sm text-gray-500">Chưa chọn mặt hàng nào.</p>
              ) : (
                <div className="space-y-2">
                  {cart.map((item) => (
                    <div
                      key={item.productId}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="flex-1">
                        {item.name}
                        {item.unitSell ? ` (${item.unitSell})` : ""}
                      </span>
                      <input
                        type="number"
                        min={1}
                        value={item.quantity}
                        onChange={(e) =>
                          updateCartQty(item.productId, e.target.value)
                        }
                        className="w-20 border rounded px-2 py-1 text-right"
                      />
                      <span className="w-28 text-right">
                        {formatMoney(item.unitPrice * item.quantity)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-3">
                <label className="text-sm">Thanh toán:</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="border rounded px-2 py-1 text-sm"
                >
                  <option value="CASH">Tiền mặt (CASH)</option>
                  <option value="EXTERNAL_REFERENCE">
                    Chuyển khoản / Mã tham chiếu
                  </option>
                </select>
                {paymentMethod === "EXTERNAL_REFERENCE" && (
                  <input
                    type="text"
                    placeholder="Mã giao dịch..."
                    value={externalRef}
                    onChange={(e) => setExternalRef(e.target.value)}
                    className="border rounded px-2 py-1 text-sm flex-1"
                  />
                )}
              </div>

              <div className="flex items-center justify-between font-bold text-base border-t pt-3">
                <span>Tổng cộng:</span>
                <span>{formatMoney(totalAmount)}</span>
              </div>

              <button
                type="submit"
                disabled={submittingSale || cart.length === 0}
                className="w-full py-2 rounded bg-emerald-700 text-white font-medium disabled:opacity-50"
              >
                {submittingSale ? "Đang tạo đơn..." : "Tạo đơn & Xuất hóa đơn"}
              </button>
            </form>
          </div>

          {/* Hóa đơn chi tiết + hỗ trợ In */}
          {invoiceDetail && (
            <div className="border rounded p-4 bg-gray-50 space-y-3">
              <div className="flex items-center justify-between print:hidden">
                <h3 className="font-semibold text-lg">
                  Hóa đơn #{invoiceDetail.invoiceNumber || invoiceDetail.id}
                </h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-1 rounded bg-slate-800 text-white text-sm"
                  >
                    In hóa đơn
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceDetail(null)}
                    className="px-3 py-1 rounded border text-sm"
                  >
                    Đóng
                  </button>
                </div>
              </div>
              <pre className="text-xs bg-white p-3 rounded border overflow-auto">
                {JSON.stringify(invoiceDetail, null, 2)}
              </pre>
            </div>
          )}

          {/* Báo cáo doanh thu POS */}
          <div className="border rounded p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold text-lg">Báo cáo doanh thu POS</h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="border rounded px-2 py-1 text-sm"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="border rounded px-2 py-1 text-sm"
                />
                <button
                  type="button"
                  onClick={loadSalesReport}
                  className="px-3 py-1 rounded bg-emerald-600 text-white text-sm"
                >
                  Xem báo cáo
                </button>
              </div>
            </div>

            {salesReport && (
              <div className="text-sm font-medium">
                Tổng doanh thu:{" "}
                {formatMoney(
                  salesReport.totalRevenue ?? salesReport.totalAmount ?? 0,
                )}
                {salesReport.totalOrders !== undefined
                  ? ` • Tổng đơn: ${salesReport.totalOrders}`
                  : ""}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b text-left bg-gray-50">
                    <th className="p-2">Mã đơn / Hóa đơn</th>
                    <th className="p-2">Thanh toán</th>
                    <th className="p-2">Thành tiền</th>
                    <th className="p-2">Hóa đơn</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => (
                    <tr key={r.id || r.saleId || idx} className="border-b">
                      <td className="p-2">{r.id || r.saleId || "-"}</td>
                      <td className="p-2">{r.paymentMethod || "-"}</td>
                      <td className="p-2">
                        {formatMoney(r.totalAmount ?? r.amount ?? 0)}
                      </td>
                      <td className="p-2">
                        {(r.invoiceId || r.invoice?.id) && (
                          <button
                            type="button"
                            onClick={() =>
                              handleViewInvoice(r.invoiceId || r.invoice.id)
                            }
                            className="text-emerald-700 underline"
                          >
                            Xem hóa đơn
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === "inventory" && (
        <div className="border rounded p-4">
          <h2 className="font-semibold text-lg mb-3">Danh sách tồn kho</h2>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b text-left bg-gray-50">
                <th className="p-2">Sản phẩm</th>
                <th className="p-2">Cơ sở (Center)</th>
                <th className="p-2">Tồn kho</th>
              </tr>
            </thead>
            <tbody>
              {inventory.map((row, idx) => (
                <tr key={row.id || idx} className="border-b">
                  <td className="p-2">
                    {row.product?.name || row.productName || row.productId}
                  </td>
                  <td className="p-2">{row.centerId || "-"}</td>
                  <td className="p-2 font-medium">
                    {row.quantity ?? 0}{" "}
                    {row.product?.unitSell || row.unitSell || ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "contracts" && (
        <div className="space-y-6">
          {isSuperAdmin && (
            <form
              onSubmit={handleCreateContract}
              className="border rounded p-4 grid grid-cols-1 md:grid-cols-6 gap-3"
            >
              <input
                type="text"
                required
                placeholder="Center ID (UUID)"
                value={contractForm.centerId}
                onChange={(e) =>
                  setContractForm({ ...contractForm, centerId: e.target.value })
                }
                className="border rounded px-3 py-1.5 text-sm"
              />
              <input
                type="text"
                required
                placeholder="Manager ID"
                value={contractForm.managerId}
                onChange={(e) =>
                  setContractForm({
                    ...contractForm,
                    managerId: e.target.value,
                  })
                }
                className="border rounded px-3 py-1.5 text-sm"
              />
              <select
                value={contractForm.packageType}
                onChange={(e) =>
                  setContractForm({
                    ...contractForm,
                    packageType: e.target.value,
                  })
                }
                className="border rounded px-3 py-1.5 text-sm"
              >
                <option value="MONTHLY_3">MONTHLY_3</option>
                <option value="MONTHLY_6">MONTHLY_6</option>
                <option value="YEARLY_1">YEARLY_1</option>
              </select>
              <input
                type="number"
                required
                placeholder="Phí/tháng (VNĐ)"
                value={contractForm.monthlyFee}
                onChange={(e) =>
                  setContractForm({
                    ...contractForm,
                    monthlyFee: e.target.value,
                  })
                }
                className="border rounded px-3 py-1.5 text-sm"
              />
              <input
                type="date"
                required
                title="Ngày bắt đầu (startDate)"
                value={contractForm.startDate}
                onChange={(e) =>
                  setContractForm({
                    ...contractForm,
                    startDate: e.target.value,
                  })
                }
                className="border rounded px-3 py-1.5 text-sm"
              />
              <div className="flex gap-2">
                <input
                  type="date"
                  required
                  title="Ngày kết thúc (endDate)"
                  value={contractForm.endDate}
                  onChange={(e) =>
                    setContractForm({
                      ...contractForm,
                      endDate: e.target.value,
                    })
                  }
                  className="border rounded px-3 py-1.5 text-sm flex-1"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded bg-emerald-600 text-white text-sm"
                >
                  Tạo
                </button>
              </div>
              <input
                type="text"
                placeholder="Ghi chú hợp đồng (statusNote - tùy chọn)"
                value={contractForm.statusNote}
                onChange={(e) =>
                  setContractForm({
                    ...contractForm,
                    statusNote: e.target.value,
                  })
                }
                className="border rounded px-3 py-1.5 text-sm md:col-span-6"
              />
            </form>
          )}

          <div className="border rounded p-4 overflow-x-auto">
            <h2 className="font-semibold text-lg mb-3">
              Danh sách hợp đồng B2B SaaS
            </h2>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b text-left bg-gray-50">
                  <th className="p-2">Center ID</th>
                  <th className="p-2">Manager ID</th>
                  <th className="p-2">Gói</th>
                  <th className="p-2">Phí/tháng</th>
                  <th className="p-2">Thời hạn</th>
                  <th className="p-2">Trạng thái</th>
                  {isSuperAdmin && <th className="p-2">Đổi trạng thái</th>}
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr key={c.id} className="border-b">
                    <td className="p-2">{c.centerId}</td>
                    <td className="p-2">{c.managerId}</td>
                    <td className="p-2">{c.packageType}</td>
                    <td className="p-2">{formatMoney(c.monthlyFee)}</td>
                    <td className="p-2">
                      {c.startDate} → {c.endDate}
                    </td>
                    <td className="p-2 font-semibold">
                      {c.status}
                      {c.statusNote && (
                        <div className="text-xs font-normal text-gray-500">
                          {c.statusNote}
                        </div>
                      )}
                    </td>
                    {isSuperAdmin && (
                      <td className="p-2">
                        <select
                          value={c.status}
                          onChange={(e) =>
                            handleChangeContractStatus(c.id, e.target.value)
                          }
                          className="border rounded px-2 py-1 text-sm"
                        >
                          {CONTRACT_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}