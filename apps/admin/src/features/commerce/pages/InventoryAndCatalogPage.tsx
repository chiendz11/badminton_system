import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { ArrowDownToLine, Package, Plus, SlidersHorizontal } from "lucide-react";
import { ALL_BRANCHES, useBranch } from "../../../shared/branch/BranchContext";
import {
  adjustStock,
  createProduct,
  listInventory,
  listProducts,
  listStockMovements,
  receiveStock,
  updateProduct,
  type ProductCategory,
} from "../api/commerce";

function vnd(n: number): string {
  return `${Number(n || 0).toLocaleString("vi-VN")} đ`;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    return e.response?.data?.message || e.message || fallback;
  }
  return fallback;
}

export default function InventoryAndCatalogPage() {
  const branchCtx = useBranch();
  const branches = useMemo(() => branchCtx?.branches ?? [], [branchCtx?.branches]);
  const queryClient = useQueryClient();

  const [centerId, setCenterId] = useState("");
  useEffect(() => {
    const selected = branchCtx?.selectedBranchId;
    if (selected && selected !== ALL_BRANCHES) {
      setCenterId(selected);
    } else if (branches.length > 0 && !branches.some((b) => b.centerId === centerId)) {
      setCenterId(branches[0].centerId);
    }
  }, [branchCtx?.selectedBranchId, branches, centerId]);

  // Create product form
  const [prodOpen, setProdOpen] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("20000");
  const [unitSell, setUnitSell] = useState("Chai");
  const [unitImportQty, setUnitImportQty] = useState("24");
  const [category, setCategory] = useState<ProductCategory>("DRINK");
  const [lowThreshold, setLowThreshold] = useState("5");

  // Receipt form
  const [receiptProductId, setReceiptProductId] = useState("");
  const [receiptQtyImport, setReceiptQtyImport] = useState("2");
  const [receiptUnitConv, setReceiptUnitConv] = useState("24");
  const [receiptImportPrice, setReceiptImportPrice] = useState("150000");
  const [supplier, setSupplier] = useState("");

  // Adjustment form
  const [adjustProductId, setAdjustProductId] = useState("");
  const [adjustDelta, setAdjustDelta] = useState("-1");
  const [adjustReason, setAdjustReason] = useState("");

  const productsQuery = useQuery({
    queryKey: ["commerce", "products", "all"],
    queryFn: () => listProducts({ limit: 100 }),
  });

  const inventoryQuery = useQuery({
    queryKey: ["commerce", "inventory", centerId],
    enabled: Boolean(centerId),
    queryFn: () => listInventory(centerId, 100),
  });

  const movementsQuery = useQuery({
    queryKey: ["commerce", "movements", centerId],
    enabled: Boolean(centerId),
    queryFn: () => listStockMovements(centerId, 50),
  });

  const products = useMemo(
    () => productsQuery.data?.items ?? [],
    [productsQuery.data?.items],
  );
  useEffect(() => {
    if (products.length > 0 && !receiptProductId) {
      setReceiptProductId(products[0].id);
      setReceiptUnitConv(String(products[0].unitImportQuantity || 1));
    }
    if (products.length > 0 && !adjustProductId) {
      setAdjustProductId(products[0].id);
    }
  }, [products, receiptProductId, adjustProductId]);

  const createProdMutation = useMutation({
    mutationFn: (payload: Parameters<typeof createProduct>[0]) =>
      createProduct(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "products"] });
      setProdOpen(false);
      setName("");
      toast.success("Đã thêm sản phẩm vào danh mục.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể tạo sản phẩm")),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      updateProduct(id, { active }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "products"] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "inventory", centerId] });
      toast.success("Đã cập nhật trạng thái sản phẩm.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể cập nhật")),
  });

  const receiptMutation = useMutation({
    mutationFn: (payload: Parameters<typeof receiveStock>[0]) =>
      receiveStock(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "inventory", centerId] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "movements", centerId] });
      setSupplier("");
      toast.success("Đã nhập kho thành công.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể nhập kho")),
  });

  const adjustMutation = useMutation({
    mutationFn: (payload: Parameters<typeof adjustStock>[0]) =>
      adjustStock(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "inventory", centerId] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "movements", centerId] });
      setAdjustReason("");
      toast.success("Đã ghi nhận điều chỉnh tồn kho.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể điều chỉnh tồn kho")),
  });

  const handleCreateProduct = (e: FormEvent) => {
    e.preventDefault();
    createProdMutation.mutate({
      name: name.trim(),
      price: Number(price),
      unitSell: unitSell.trim(),
      unitImportQuantity: Number(unitImportQty),
      category,
      lowStockThreshold: Number(lowThreshold),
      active: true,
    });
  };

  const handleReceiveStock = (e: FormEvent) => {
    e.preventDefault();
    if (!centerId || !receiptProductId) return;
    receiptMutation.mutate({
      centerId,
      supplier: supplier.trim() || undefined,
      items: [
        {
          productId: receiptProductId,
          quantityImport: Number(receiptQtyImport),
          unitImportQuantity: Number(receiptUnitConv),
          importPrice: Number(receiptImportPrice),
        },
      ],
    });
  };

  const handleAdjustStock = (e: FormEvent) => {
    e.preventDefault();
    if (!centerId || !adjustProductId) return;
    adjustMutation.mutate({
      centerId,
      productId: adjustProductId,
      deltaQuantity: Number(adjustDelta),
      reason: adjustReason.trim(),
    });
  };

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Quản lý Kho & Danh mục Hàng hóa
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Cấu hình sản phẩm, nhập kho theo đơn vị quy đổi và kiểm kê tồn kho theo từng cơ sở.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {branches.length > 0 && (
            <select
              aria-label="Chọn cơ sở kho"
              value={centerId}
              onChange={(e) => setCenterId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {branches.map((b) => (
                <option key={b.centerId} value={b.centerId}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setProdOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
          >
            <Plus size={15} />
            <span>Thêm sản phẩm</span>
          </button>
        </div>
      </div>

      {/* Nhập kho + Điều chỉnh kho */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleReceiveStock}
          className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs"
        >
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ArrowDownToLine size={18} className="text-emerald-600" />
            <span>Phiếu nhập kho</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Sản phẩm</label>
              <select
                value={receiptProductId}
                onChange={(e) => {
                  const id = e.target.value;
                  setReceiptProductId(id);
                  const prod = products.find((p) => p.id === id);
                  if (prod) setReceiptUnitConv(String(prod.unitImportQuantity));
                }}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (1 thùng/lốc = {p.unitImportQuantity} {p.unitSell})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Số thùng/đơn vị nhập</label>
              <input
                type="number"
                min={1}
                required
                value={receiptQtyImport}
                onChange={(e) => setReceiptQtyImport(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Quy đổi ra đơn vị bán</label>
              <input
                type="number"
                min={1}
                required
                value={receiptUnitConv}
                onChange={(e) => setReceiptUnitConv(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Giá nhập / 1 đơn vị nhập (VND)</label>
              <input
                type="number"
                min={0}
                required
                value={receiptImportPrice}
                onChange={(e) => setReceiptImportPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nhà cung cấp</label>
              <input
                type="text"
                placeholder="VD: Đại lý Yonex"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={!centerId || !receiptProductId || receiptMutation.isPending}
            className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            {receiptMutation.isPending ? "Đang nhập..." : "Lưu phiếu nhập kho"}
          </button>
        </form>

        <form
          onSubmit={handleAdjustStock}
          className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs"
        >
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <SlidersHorizontal size={18} className="text-sky-600" />
            <span>Kiểm kê / Điều chỉnh tồn kho</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Sản phẩm</label>
              <select
                value={adjustProductId}
                onChange={(e) => setAdjustProductId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Chênh lệch (+ / -)</label>
              <input
                type="number"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Lý do kiểm kê / xuất hủy</label>
              <input
                type="text"
                required
                placeholder="Hỏng vỏ / kiểm kê cuối tuần"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={!centerId || !adjustProductId || adjustMutation.isPending}
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {adjustMutation.isPending ? "Đang lưu..." : "Ghi nhận điều chỉnh"}
          </button>
        </form>
      </div>

      {/* Tồn kho hiện tại & Danh mục */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
            <Package size={18} className="text-emerald-600" />
            <span>Tồn kho cơ sở</span>
          </h2>
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-3">Sản phẩm</th>
                <th className="py-2 pr-3">Giá bán</th>
                <th className="py-2 pr-3">Tồn</th>
                <th className="py-2">Ngưỡng cảnh báo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(inventoryQuery.data?.items ?? []).map((row) => (
                <tr key={row.productId}>
                  <td className="py-2 pr-3 font-medium text-slate-900">
                    {row.productName || row.productId}
                  </td>
                  <td className="py-2 pr-3">{row.price !== undefined ? vnd(row.price) : "—"}</td>
                  <td className="py-2 pr-3 font-bold">
                    <span
                      className={
                        row.quantity <= (row.lowStockThreshold ?? 5)
                          ? "text-rose-600"
                          : "text-emerald-700"
                      }
                    >
                      {row.quantity} {row.unitSell || ""}
                    </span>
                  </td>
                  <td className="py-2 text-slate-500">{row.lowStockThreshold ?? 5}</td>
                </tr>
              ))}
              {(inventoryQuery.data?.items ?? []).length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-center text-slate-500">
                    Chưa có tồn kho tại cơ sở này.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-bold text-slate-900 mb-3">Danh mục sản phẩm</h2>
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-3">Tên</th>
                <th className="py-2 pr-3">Giá</th>
                <th className="py-2 pr-3">Quy đổi</th>
                <th className="py-2">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {products.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3 font-medium text-slate-900">{p.name}</td>
                  <td className="py-2 pr-3">{vnd(p.price)}</td>
                  <td className="py-2 pr-3 text-slate-600">
                    {p.unitImportQuantity} {p.unitSell}
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() =>
                        toggleActiveMutation.mutate({ id: p.id, active: !p.active })
                      }
                      className={`px-2.5 py-0.5 rounded-full text-xs font-semibold cursor-pointer ${
                        p.active
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {p.active ? "Đang bán" : "Tạm ngừng"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      {/* Lịch sử xuất nhập */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-base font-bold text-slate-900 mb-3">Thẻ kho gần đây</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-4">Sản phẩm</th>
                <th className="py-2 pr-4">Loại</th>
                <th className="py-2 pr-4">Thay đổi</th>
                <th className="py-2 pr-4">Tồn sau</th>
                <th className="py-2 pr-4">Ghi chú</th>
                <th className="py-2">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(movementsQuery.data?.items ?? []).map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-4 font-medium text-slate-900">
                    {m.productName || m.productId}
                  </td>
                  <td className="py-2 pr-4">{m.movementType}</td>
                  <td
                    className={`py-2 pr-4 font-bold ${
                      m.quantityChange >= 0 ? "text-emerald-700" : "text-rose-700"
                    }`}
                  >
                    {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                  </td>
                  <td className="py-2 pr-4">{m.balanceAfter}</td>
                  <td className="py-2 pr-4 text-slate-500">{m.note || "—"}</td>
                  <td className="py-2 text-xs text-slate-500">
                    {new Date(m.createdAt).toLocaleString("vi-VN")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {prodOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateProduct}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-3 shadow-xl text-sm"
          >
            <h3 className="text-lg font-bold text-slate-900">Thêm sản phẩm mới</h3>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tên sản phẩm</label>
              <input
                type="text"
                required
                aria-label="Tên sản phẩm mới"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Giá bán (VND)</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Nhóm hàng</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ProductCategory)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                >
                  <option value="DRINK">Đồ uống</option>
                  <option value="SHUTTLECOCK">Cầu lông</option>
                  <option value="RACKET_RENTAL">Thuê vợt</option>
                  <option value="STRINGING">Căng vợt</option>
                  <option value="OTHER">Khác</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Đơn vị bán</label>
                <input
                  type="text"
                  required
                  value={unitSell}
                  onChange={(e) => setUnitSell(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Quy đổi / đơn vị nhập</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={unitImportQty}
                  onChange={(e) => setUnitImportQty(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ngưỡng tồn thấp</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={lowThreshold}
                  onChange={(e) => setLowThreshold(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProdOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={createProdMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold cursor-pointer"
              >
                Tạo sản phẩm
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
