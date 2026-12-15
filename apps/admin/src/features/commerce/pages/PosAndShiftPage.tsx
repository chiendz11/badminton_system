import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  Clock,
  Minus,
  Plus,
  Receipt,
  ShoppingCart,
  Trash2,
  Wallet,
} from "lucide-react";
import { useBranch, ALL_BRANCHES } from "../../../shared/branch/BranchContext";
import { getAllBookingsForAdmin } from "../../booking/api/booking_service/rest/booking.api.js";
import {
  approveBookingPayment,
  completeBooking,
} from "../../booking/api/counterOps";
import {
  closeShift,
  createCashVoucher,
  createSale,
  getCurrentShift,
  listInventory,
  listProducts,
  listSales,
  openShift,
  type CashVoucherType,
  type CommerceProduct,
  type PaymentMethod,
} from "../api/commerce";

interface AdminBookingItem {
  _id?: string;
  id?: string;
  userName?: string;
  bookingStatus?: string;
  paymentStatus?: string;
  price?: number;
  court_time?: string;
}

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

export default function PosAndShiftPage() {
  const branchCtx = useBranch();
  const branches = useMemo(() => branchCtx?.branches ?? [], [branchCtx?.branches]);
  const queryClient = useQueryClient();

  const [localCenterId, setLocalCenterId] = useState<string>("");
  useEffect(() => {
    const selected = branchCtx?.selectedBranchId;
    if (selected && selected !== ALL_BRANCHES) {
      setLocalCenterId(selected);
    } else if (branches.length > 0 && !branches.some((b) => b.centerId === localCenterId)) {
      setLocalCenterId(branches[0].centerId);
    }
  }, [branchCtx?.selectedBranchId, branches, localCenterId]);

  const centerId = localCenterId;

  // POS cart & booking link
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Array<{ product: CommerceProduct; quantity: number }>>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [saleNote, setSaleNote] = useState("");
  const [linkedBookingId, setLinkedBookingId] = useState("");
  const [collectCourtFeeTogether, setCollectCourtFeeTogether] = useState(false);

  // Shift & CashVoucher modals/forms
  const [openingCashInput, setOpeningCashInput] = useState("500000");
  const [openNoteInput, setOpenNoteInput] = useState("");
  const [closeOpen, setCloseOpen] = useState(false);
  const [actualCashInput, setActualCashInput] = useState("");
  const [closeNoteInput, setCloseNoteInput] = useState("");

  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherType, setVoucherType] = useState<CashVoucherType>("OUT");
  const [voucherAmount, setVoucherAmount] = useState("");
  const [voucherCategory, setVoucherCategory] = useState("Chi mua đá / shipper");
  const [voucherNote, setVoucherNote] = useState("");

  const shiftQuery = useQuery({
    queryKey: ["commerce", "current-shift", centerId],
    enabled: Boolean(centerId),
    queryFn: () => getCurrentShift(centerId),
  });

  const productsQuery = useQuery({
    queryKey: ["commerce", "products", "active"],
    queryFn: () => listProducts({ active: true, limit: 100 }),
  });

  const inventoryQuery = useQuery({
    queryKey: ["commerce", "inventory", centerId],
    enabled: Boolean(centerId),
    queryFn: () => listInventory(centerId, 100),
  });

  const salesQuery = useQuery({
    queryKey: ["commerce", "sales", centerId, shiftQuery.data?.shift?.id ?? "all"],
    enabled: Boolean(centerId),
    queryFn: () =>
      listSales({
        centerId,
        shiftId: shiftQuery.data?.shift?.id,
        limit: 20,
      }),
  });

  const checkedInBookingsQuery = useQuery({
    queryKey: ["admin", "checked-in-bookings", centerId],
    enabled: Boolean(centerId),
    retry: false,
    queryFn: async (): Promise<AdminBookingItem[]> => {
      try {
        const res = await getAllBookingsForAdmin({
          page: 1,
          limit: 30,
          centerId,
          status: "checked_in",
        });
        return Array.isArray(res?.data) ? res.data : [];
      } catch {
        return [];
      }
    },
  });

  const stockByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of inventoryQuery.data?.items ?? []) {
      map.set(row.productId, row.quantity);
    }
    return map;
  }, [inventoryQuery.data?.items]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (productsQuery.data?.items ?? []).filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
      );
    });
  }, [productsQuery.data?.items, search]);

  const checkedInBookings = useMemo(
    () => checkedInBookingsQuery.data ?? [],
    [checkedInBookingsQuery.data],
  );
  const selectedBooking = useMemo(
    () =>
      checkedInBookings.find(
        (b) => (b._id || b.id) === linkedBookingId,
      ) ?? null,
    [checkedInBookings, linkedBookingId],
  );

  const posTotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [cart],
  );

  const courtPriceToCollect =
    selectedBooking &&
    selectedBooking.paymentStatus === "UNPAID" &&
    collectCourtFeeTogether
      ? Number(selectedBooking.price || 0)
      : 0;

  const grandTotal = posTotal + courtPriceToCollect;

  const addToCart = (product: CommerceProduct) => {
    const available = stockByProduct.get(product.id) ?? 0;
    const currentQty = cart.find((c) => c.product.id === product.id)?.quantity ?? 0;
    if (currentQty + 1 > available) {
      toast.error(`"${product.name}" chỉ còn ${available} ${product.unitSell} trong kho.`);
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === product.id);
      if (idx === -1) return [...prev, { product, quantity: 1 }];
      return prev.map((c, i) =>
        i === idx ? { ...c, quantity: c.quantity + 1 } : c,
      );
    });
  };

  const updateCartQty = (productId: string, delta: number) => {
    const available = stockByProduct.get(productId) ?? 0;
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.product.id !== productId) return c;
          const next = c.quantity + delta;
          if (next > available) {
            toast.error(`Vượt quá tồn kho hiện tại (${available}).`);
            return c;
          }
          return { ...c, quantity: next };
        })
        .filter((c) => c.quantity > 0),
    );
  };

  const openShiftMutation = useMutation({
    mutationFn: (payload: Parameters<typeof openShift>[0]) => openShift(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "current-shift", centerId] });
      toast.success("Đã mở ca trực mới.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể mở ca trực")),
  });

  const closeShiftMutation = useMutation({
    mutationFn: ({ shiftId, actualCash, note }: { shiftId: string; actualCash: number; note?: string }) =>
      closeShift(shiftId, { actualCash, note }),
    onSuccess: (closed) => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "current-shift", centerId] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "sales", centerId] });
      setCloseOpen(false);
      setActualCashInput("");
      setCloseNoteInput("");
      const diff = closed.discrepancy ?? 0;
      toast.success(
        diff === 0
          ? "Đã đóng ca khớp quỹ 100%."
          : `Đã đóng ca (chênh lệch ${diff > 0 ? "+" : ""}${vnd(diff)}).`,
      );
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể đóng ca trực")),
  });

  const voucherMutation = useMutation({
    mutationFn: (payload: Parameters<typeof createCashVoucher>[0]) =>
      createCashVoucher(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "current-shift", centerId] });
      setVoucherOpen(false);
      setVoucherAmount("");
      setVoucherNote("");
      toast.success("Đã lập phiếu thu/chi trong ca.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể lập phiếu")),
  });

  const checkoutMutation = useMutation({
    mutationFn: async () => {
      const bookingId = selectedBooking?._id || selectedBooking?.id;
      if (bookingId && selectedBooking?.paymentStatus === "UNPAID" && collectCourtFeeTogether) {
        await approveBookingPayment(bookingId);
        await completeBooking(bookingId);
      }
      return createSale({
        centerId,
        items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
        paymentMethod,
        ...(bookingId ? { bookingId } : {}),
        ...(shiftQuery.data?.shift?.id ? { shiftId: shiftQuery.data.shift.id } : {}),
        ...(saleNote.trim() ? { note: saleNote.trim() } : {}),
        ...(paymentMethod === "CASH" && courtPriceToCollect > 0
          ? { courtCashAmount: courtPriceToCollect }
          : {}),
      });
    },
    onSuccess: (sale) => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "inventory", centerId] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "current-shift", centerId] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "sales", centerId] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "checked-in-bookings", centerId] });
      setCart([]);
      setSaleNote("");
      setLinkedBookingId("");
      setCollectCourtFeeTogether(false);
      toast.success(`Thanh toán thành công (${sale.invoiceNumber || sale.id.slice(0, 8)}).`);
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể chốt hóa đơn POS")),
  });

  const currentShift = shiftQuery.data?.shift ?? null;
  const activeBranchName =
    branches.find((b) => b.centerId === centerId)?.name || "Chi nhánh hiện tại";

  const handleOpenShift = (e: FormEvent) => {
    e.preventDefault();
    const amount = Number(openingCashInput);
    if (!Number.isInteger(amount) || amount < 0) {
      toast.error("Tiền đầu két không hợp lệ.");
      return;
    }
    openShiftMutation.mutate({
      centerId,
      openingCash: amount,
      note: openNoteInput.trim() || undefined,
    });
  };

  const handleCloseShift = (e: FormEvent) => {
    e.preventDefault();
    if (!currentShift) return;
    const actualCash = Number(actualCashInput);
    if (!Number.isInteger(actualCash) || actualCash < 0) {
      toast.error("Số tiền kiểm đếm thực tế không hợp lệ.");
      return;
    }
    closeShiftMutation.mutate({
      shiftId: currentShift.id,
      actualCash,
      note: closeNoteInput.trim() || undefined,
    });
  };

  const handleCreateVoucher = (e: FormEvent) => {
    e.preventDefault();
    const amount = Number(voucherAmount);
    if (!Number.isInteger(amount) || amount < 1) {
      toast.error("Số tiền phiếu phải >= 1đ.");
      return;
    }
    if (!voucherCategory.trim()) {
      toast.error("Vui lòng nhập hạng mục thu/chi.");
      return;
    }
    voucherMutation.mutate({
      centerId,
      shiftId: currentShift?.id,
      type: voucherType,
      scope: "SHIFT",
      amount,
      category: voucherCategory.trim(),
      note: voucherNote.trim() || undefined,
    });
  };

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            POS Quầy & Giao Ca ({activeBranchName})
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Bán nước, ống cầu, dịch vụ gắn sân đang CHECKED_IN và đối soát tiền mặt cuối ca.
          </p>
        </div>

        {branches.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <span>Cơ sở POS:</span>
            <select
              aria-label="Chọn cơ sở POS"
              value={centerId}
              onChange={(e) => setLocalCenterId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {branches.map((b) => (
                <option key={b.centerId} value={b.centerId}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Banner ca trực */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Clock size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {currentShift
                  ? `Ca đang mở — ${currentShift.staffName}`
                  : "Chưa mở ca trực cho cơ sở này"}
              </h2>
              <p className="text-xs text-slate-500">
                {currentShift
                  ? `Mở lúc ${new Date(currentShift.openedAt).toLocaleString("vi-VN")}`
                  : "Mở ca để tự động gắn các giao dịch tiền mặt và thu/chi lặt vặt trong ca."}
              </p>
            </div>
          </div>

          {currentShift ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setVoucherOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Wallet size={15} />
                <span>Phiếu thu/chi trong ca</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActualCashInput(String(currentShift.expectedCash));
                  setCloseOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 cursor-pointer"
              >
                <span>Đóng ca & Đối soát</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleOpenShift} className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={0}
                step={1000}
                aria-label="Tiền lẻ đầu két (VND)"
                placeholder="Tiền đầu két (VND)"
                value={openingCashInput}
                onChange={(e) => setOpeningCashInput(e.target.value)}
                className="w-40 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
              />
              <input
                type="text"
                placeholder="Ghi chú mở ca"
                value={openNoteInput}
                onChange={(e) => setOpenNoteInput(e.target.value)}
                className="w-44 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button
                type="submit"
                disabled={!centerId || openShiftMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {openShiftMutation.isPending ? "Đang mở..." : "Mở ca trực"}
              </button>
            </form>
          )}
        </div>

        {currentShift && (
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-6 gap-3 pt-4 border-t border-slate-100 text-sm">
            <div>
              <span className="text-xs text-slate-500 block">Tiền đầu két</span>
              <strong className="text-slate-900">{vnd(currentShift.openingCash)}</strong>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Bán POS tiền mặt</span>
              <strong className="text-emerald-700">{vnd(currentShift.cashSales)}</strong>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Thu tiền sân gộp</span>
              <strong className="text-emerald-700">{vnd(currentShift.courtCashIn)}</strong>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Phiếu thu ca</span>
              <strong className="text-sky-700">+{vnd(currentShift.manualCashIn)}</strong>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Phiếu chi ca</span>
              <strong className="text-rose-700">-{vnd(currentShift.manualCashOut)}</strong>
            </div>
            <div className="bg-emerald-50 rounded-xl px-3 py-1.5">
              <span className="text-xs text-emerald-700 block">Két kỳ vọng</span>
              <strong className="text-emerald-900">{vnd(currentShift.expectedCash)}</strong>
            </div>
          </div>
        )}
      </section>

      {/* POS grid + Cart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShoppingCart size={18} className="text-emerald-600" />
              <span>Danh mục sản phẩm & dịch vụ</span>
            </h2>
            <input
              type="search"
              placeholder="Tìm nước, ống cầu, vợt..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-60 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          {filteredProducts.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              Chưa có sản phẩm phù hợp hoặc chưa nhập kho cho cơ sở này.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {filteredProducts.map((product) => {
                const stock = stockByProduct.get(product.id) ?? 0;
                const low = stock <= (product.lowStockThreshold ?? 5);
                return (
                  <button
                    key={product.id}
                    type="button"
                    disabled={stock <= 0}
                    onClick={() => addToCart(product)}
                    className="text-left rounded-xl border border-slate-200 p-3.5 hover:border-emerald-400 hover:bg-emerald-50/40 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-slate-900 text-sm">{product.name}</span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          stock <= 0
                            ? "bg-slate-100 text-slate-500"
                            : low
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        Tồn: {stock}
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-bold text-emerald-700">
                      {vnd(product.price)}{" "}
                      <span className="text-xs font-normal text-slate-500">
                        / {product.unitSell}
                      </span>
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Cart & Checkout */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Receipt size={18} className="text-emerald-600" />
            <span>Hóa đơn hiện tại</span>
          </h2>

          {cart.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">Chưa có món nào trong giỏ.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {cart.map(({ product, quantity }) => (
                <li key={product.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{product.name}</p>
                    <p className="text-xs text-slate-500">{vnd(product.price)}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={`Giảm ${product.name}`}
                      onClick={() => updateCartQty(product.id, -1)}
                      className="p-1 rounded-lg border border-slate-200 hover:bg-slate-100 cursor-pointer"
                    >
                      <Minus size={13} />
                    </button>
                    <span className="w-6 text-center text-sm font-semibold">{quantity}</span>
                    <button
                      type="button"
                      aria-label={`Tăng ${product.name}`}
                      onClick={() => updateCartQty(product.id, 1)}
                      className="p-1 rounded-lg border border-slate-200 hover:bg-slate-100 cursor-pointer"
                    >
                      <Plus size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Xóa ${product.name}`}
                      onClick={() => updateCartQty(product.id, -quantity)}
                      className="p-1 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-3 pt-3 border-t border-slate-100 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Gắn với sân đang đánh (CHECKED_IN)
              </label>
              <select
                aria-label="Gắn booking đang CHECKED_IN"
                value={linkedBookingId}
                onChange={(e) => {
                  setLinkedBookingId(e.target.value);
                  setCollectCourtFeeTogether(false);
                }}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">-- Khách mua lẻ không gắn sân --</option>
                {checkedInBookings.map((b) => {
                  const id = b._id || b.id || "";
                  return (
                    <option key={id} value={id}>
                      {b.userName || "Khách"} · {b.court_time || id.slice(0, 8)} (
                      {b.paymentStatus === "UNPAID" ? `Chưa thu ${vnd(b.price || 0)}` : "Đã trả sân"})
                    </option>
                  );
                })}
              </select>
            </div>

            {selectedBooking?.paymentStatus === "UNPAID" && (
              <label className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={collectCourtFeeTogether}
                  onChange={(e) => setCollectCourtFeeTogether(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Thu gộp tiền sân ({vnd(selectedBooking.price || 0)}) + tiền POS và chốt đơn sân{" "}
                  <strong>PAID + COMPLETED</strong>
                </span>
              </label>
            )}

            <div>
              <span className="block text-xs font-medium text-slate-600 mb-1">
                Phương thức thanh toán
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentMethod("CASH")}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                    paymentMethod === "CASH"
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-white text-slate-700 border-slate-300"
                  }`}
                >
                  Tiền mặt (vào ca)
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod("EXTERNAL_REFERENCE")}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                    paymentMethod === "EXTERNAL_REFERENCE"
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-white text-slate-700 border-slate-300"
                  }`}
                >
                  Chuyển khoản QR sân
                </button>
              </div>
            </div>

            <input
              type="text"
              placeholder="Ghi chú hóa đơn..."
              value={saleNote}
              onChange={(e) => setSaleNote(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            />

            <div className="flex items-center justify-between text-sm pt-2 border-t border-slate-100">
              <span className="text-slate-600">Tiền POS</span>
              <strong>{vnd(posTotal)}</strong>
            </div>
            {courtPriceToCollect > 0 && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-600">Tiền sân thu gộp</span>
                <strong>{vnd(courtPriceToCollect)}</strong>
              </div>
            )}
            <div className="flex items-center justify-between text-base font-bold text-slate-900">
              <span>Tổng thanh toán</span>
              <span className="text-emerald-700">{vnd(grandTotal)}</span>
            </div>

            <button
              type="button"
              disabled={cart.length === 0 || checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate()}
              className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {checkoutMutation.isPending ? "Đang xử lý..." : "Thanh toán & Xuất hóa đơn"}
            </button>
          </div>
        </section>
      </div>

      {/* Recent sales */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-base font-bold text-slate-900 mb-3">
          Hóa đơn POS gần đây
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-4">Số hóa đơn</th>
                <th className="py-2 pr-4">Phương thức</th>
                <th className="py-2 pr-4">Tiền hàng</th>
                <th className="py-2 pr-4">Tiền sân gộp</th>
                <th className="py-2 pr-4">Ghi chú</th>
                <th className="py-2">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(salesQuery.data?.items ?? []).map((sale) => (
                <tr key={sale.id}>
                  <td className="py-2.5 pr-4 font-semibold text-slate-900">
                    {sale.invoiceNumber || sale.id.slice(0, 8)}
                  </td>
                  <td className="py-2.5 pr-4">
                    {sale.paymentMethod === "CASH" ? "Tiền mặt" : "Chuyển khoản QR"}
                  </td>
                  <td className="py-2.5 pr-4 font-medium text-emerald-700">
                    {vnd(sale.totalAmount)}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-700">
                    {sale.courtCashAmount ? vnd(sale.courtCashAmount) : "—"}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-500">{sale.note || "—"}</td>
                  <td className="py-2.5 text-xs text-slate-500">
                    {new Date(sale.createdAt).toLocaleString("vi-VN")}
                  </td>
                </tr>
              ))}
              {(salesQuery.data?.items ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-500">
                    Chưa có hóa đơn bán hàng nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal Phiếu thu/chi trong ca */}
      {voucherOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateVoucher}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">
              Phiếu thu / chi trong ca trực
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setVoucherType("OUT")}
                className={`py-2 rounded-xl border text-sm font-semibold cursor-pointer ${
                  voucherType === "OUT"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                Phiếu CHI (OUT)
              </button>
              <button
                type="button"
                onClick={() => setVoucherType("IN")}
                className={`py-2 rounded-xl border text-sm font-semibold cursor-pointer ${
                  voucherType === "IN"
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                Phiếu THU (IN)
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Số tiền (VND)</label>
              <input
                type="number"
                min={1}
                required
                aria-label="Số tiền phiếu trong ca"
                value={voucherAmount}
                onChange={(e) => setVoucherAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Hạng mục</label>
              <input
                type="text"
                required
                aria-label="Hạng mục phiếu trong ca"
                value={voucherCategory}
                onChange={(e) => setVoucherCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Lý do chi tiết</label>
              <input
                type="text"
                value={voucherNote}
                onChange={(e) => setVoucherNote(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVoucherOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={voucherMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
              >
                Lưu phiếu
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Đóng ca */}
      {closeOpen && currentShift && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCloseShift}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">Đóng ca & Bàn giao két</h3>
            <p className="text-sm text-slate-600">
              Tiền mặt kỳ vọng trong két:{" "}
              <strong className="text-emerald-700">{vnd(currentShift.expectedCash)}</strong>
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Tiền mặt thực tế kiểm đếm (VND)
              </label>
              <input
                type="number"
                min={0}
                required
                aria-label="Tiền thực tế trong két"
                value={actualCashInput}
                onChange={(e) => setActualCashInput(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {actualCashInput !== "" && Number.isFinite(Number(actualCashInput)) && (
              <p className="text-xs font-medium text-slate-700">
                Chênh lệch dự kiến:{" "}
                <span
                  className={
                    Number(actualCashInput) - currentShift.expectedCash === 0
                      ? "text-emerald-700"
                      : "text-rose-700"
                  }
                >
                  {vnd(Number(actualCashInput) - currentShift.expectedCash)}
                </span>
              </p>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Ghi chú bàn giao
              </label>
              <input
                type="text"
                value={closeNoteInput}
                onChange={(e) => setCloseNoteInput(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCloseOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={closeShiftMutation.isPending}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
              >
                Xác nhận đóng ca
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
