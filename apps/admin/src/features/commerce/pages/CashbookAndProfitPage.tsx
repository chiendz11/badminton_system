import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Download, Plus, TrendingUp, Wallet } from "lucide-react";
import { ALL_BRANCHES, useBranch } from "../../../shared/branch/BranchContext";
import {
  buildCsvContent,
  createCashVoucher,
  getProfitReport,
  listCashVouchers,
  listShifts,
  type CashVoucherType,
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

function triggerCsvDownload(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function CashbookAndProfitPage() {
  const branchCtx = useBranch();
  const branches = useMemo(() => branchCtx?.branches ?? [], [branchCtx?.branches]);
  const selectedBranchId = branchCtx?.selectedBranchId ?? ALL_BRANCHES;
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);

  // Operating voucher form
  const [formCenterId, setFormCenterId] = useState("");
  const [voucherType, setVoucherType] = useState<CashVoucherType>("OUT");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Tiền thuê mặt bằng");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (selectedBranchId && selectedBranchId !== ALL_BRANCHES) {
      setFormCenterId(selectedBranchId);
    } else if (branches.length > 0 && !branches.some((b) => b.centerId === formCenterId)) {
      setFormCenterId(branches[0].centerId);
    }
  }, [selectedBranchId, branches, formCenterId]);

  const queryParams = useMemo(() => {
    if (selectedBranchId && selectedBranchId !== ALL_BRANCHES) {
      return { centerId: selectedBranchId, fromDate, toDate };
    }
    const ids = branches.map((b) => b.centerId).join(",");
    return { ...(ids ? { centerIds: ids } : {}), fromDate, toDate };
  }, [selectedBranchId, branches, fromDate, toDate]);

  const profitQuery = useQuery({
    queryKey: ["commerce", "profit", queryParams],
    queryFn: () => getProfitReport(queryParams),
  });

  const vouchersQuery = useQuery({
    queryKey: ["commerce", "vouchers", queryParams],
    queryFn: () => listCashVouchers({ ...queryParams, limit: 50 }),
  });

  const shiftsQuery = useQuery({
    queryKey: ["commerce", "shifts", queryParams],
    queryFn: () => listShifts({ ...queryParams, limit: 50 }),
  });

  const branchName = (id: string) =>
    branches.find((b) => b.centerId === id)?.name || id.slice(0, 8);

  const createVoucherMutation = useMutation({
    mutationFn: (payload: Parameters<typeof createCashVoucher>[0]) =>
      createCashVoucher(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["commerce", "profit"] });
      void queryClient.invalidateQueries({ queryKey: ["commerce", "vouchers"] });
      setAmount("");
      setNote("");
      toast.success("Đã ghi nhận phiếu thu/chi vận hành.");
    },
    onError: (err) => toast.error(errorMessage(err, "Không thể lập phiếu vận hành")),
  });

  const handleSubmitVoucher = (e: FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!formCenterId) {
      toast.error("Vui lòng chọn chi nhánh.");
      return;
    }
    if (!Number.isInteger(num) || num < 1) {
      toast.error("Số tiền phải >= 1đ.");
      return;
    }
    createVoucherMutation.mutate({
      centerId: formCenterId,
      type: voucherType,
      scope: "OPERATING",
      amount: num,
      category: category.trim(),
      note: note.trim() || undefined,
    });
  };

  const handleExportVouchers = () => {
    const csv = buildCsvContent(
      ["Chi nhánh", "Phạm vi", "Loại", "Số tiền", "Hạng mục", "Ghi chú", "Người lập", "Thời gian"],
      (vouchersQuery.data?.items ?? []).map((v) => [
        branchName(v.centerId),
        v.scope,
        v.type,
        v.amount,
        v.category,
        v.note ?? "",
        v.createdByName,
        v.createdAt,
      ]),
    );
    triggerCsvDownload(`so-thu-chi-${fromDate}-${toDate}.csv`, csv);
  };

  const handleExportShifts = () => {
    const csv = buildCsvContent(
      [
        "Chi nhánh",
        "Nhân viên",
        "Trạng thái",
        "Đầu két",
        "POS tiền mặt",
        "Tiền sân gộp",
        "Thu ca",
        "Chi ca",
        "Kỳ vọng",
        "Thực tế",
        "Chênh lệch",
        "Mở ca",
        "Đóng ca",
      ],
      (shiftsQuery.data?.items ?? []).map((s) => [
        branchName(s.centerId),
        s.staffName,
        s.status,
        s.openingCash,
        s.cashSales,
        s.courtCashIn,
        s.manualCashIn,
        s.manualCashOut,
        s.expectedCash,
        s.actualCash ?? "",
        s.discrepancy ?? "",
        s.openedAt,
        s.closedAt ?? "",
      ]),
    );
    triggerCsvDownload(`giao-ca-${fromDate}-${toDate}.csv`, csv);
  };

  const totals = profitQuery.data?.totals;

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Sổ Quỹ Thu–Chi, Giao Ca & Lợi Nhuận Đa Chi Nhánh
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Tổng hợp doanh thu POS, chi phí nhập kho, phiếu vận hành và chênh lệch két theo{" "}
            <strong>
              {selectedBranchId === ALL_BRANCHES ? "tất cả chi nhánh" : branchName(selectedBranchId)}
            </strong>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input
            type="date"
            aria-label="Từ ngày"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-1.5"
          />
          <span className="text-slate-400">→</span>
          <input
            type="date"
            aria-label="Đến ngày"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-1.5"
          />
        </div>
      </div>

      {/* KPI cards */}
      {totals && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <span className="text-xs text-slate-500">Doanh thu POS ({totals.saleCount} đơn)</span>
            <p className="mt-1 text-xl font-bold text-emerald-700">{vnd(totals.posSalesRevenue)}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <span className="text-xs text-slate-500">Chi phí nhập kho</span>
            <p className="mt-1 text-xl font-bold text-amber-700">{vnd(totals.stockReceiptsCost)}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <span className="text-xs text-slate-500">Chi vận hành & trong ca</span>
            <p className="mt-1 text-xl font-bold text-rose-700">
              {vnd(totals.operatingCashOut + totals.shiftCashOut)}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-xs">
            <span className="text-xs text-emerald-700 font-medium flex items-center gap-1">
              <TrendingUp size={14} /> Lợi nhuận ròng thực tế
            </span>
            <p className="mt-1 text-xl font-bold text-emerald-900">
              {vnd(totals.netOperatingProfit)}
            </p>
          </div>
        </div>
      )}

      {/* Multi-branch breakdown */}
      {(profitQuery.data?.branches ?? []).length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-base font-bold text-slate-900 mb-3">
            So sánh kết quả từng chi nhánh
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-4">Chi nhánh</th>
                  <th className="py-2 pr-4">Doanh thu POS</th>
                  <th className="py-2 pr-4">Thu sân / ca</th>
                  <th className="py-2 pr-4">Nhập kho</th>
                  <th className="py-2 pr-4">Chi vận hành</th>
                  <th className="py-2">Lợi nhuận ròng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(profitQuery.data?.branches ?? []).map((b) => (
                  <tr key={b.centerId}>
                    <td className="py-2.5 pr-4 font-semibold text-slate-900">
                      {branchName(b.centerId)}
                    </td>
                    <td className="py-2.5 pr-4 text-emerald-700">{vnd(b.posSalesRevenue)}</td>
                    <td className="py-2.5 pr-4">{vnd(b.shiftCashIn + b.operatingCashIn)}</td>
                    <td className="py-2.5 pr-4 text-amber-700">{vnd(b.stockReceiptsCost)}</td>
                    <td className="py-2.5 pr-4 text-rose-700">{vnd(b.operatingCashOut + b.shiftCashOut)}</td>
                    <td className="py-2.5 font-bold text-slate-900">{vnd(b.netOperatingProfit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Operating cash voucher form + ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleSubmitVoucher}
          className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-xs text-sm"
        >
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Plus size={18} className="text-emerald-600" />
            <span>Phiếu thu/chi vận hành</span>
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Chi nhánh</label>
            <select
              value={formCenterId}
              onChange={(e) => setFormCenterId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            >
              {branches.map((b) => (
                <option key={b.centerId} value={b.centerId}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setVoucherType("OUT")}
              className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                voucherType === "OUT"
                  ? "bg-rose-600 text-white border-rose-600"
                  : "bg-white text-slate-700 border-slate-300"
              }`}
            >
              Chi vận hành (OUT)
            </button>
            <button
              type="button"
              onClick={() => setVoucherType("IN")}
              className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                voucherType === "IN"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-slate-700 border-slate-300"
              }`}
            >
              Thu khác (IN)
            </button>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Số tiền (VND)</label>
            <input
              type="number"
              min={1}
              required
              aria-label="Số tiền phiếu vận hành"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Hạng mục</label>
            <input
              type="text"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Diễn giải</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>
          <button
            type="submit"
            disabled={createVoucherMutation.isPending}
            className="w-full py-2 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer"
          >
            {createVoucherMutation.isPending ? "Đang lưu..." : "Ghi sổ vận hành"}
          </button>
        </form>

        <section className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Wallet size={18} className="text-emerald-600" />
              <span>Sổ phiếu thu / chi</span>
            </h2>
            <button
              type="button"
              onClick={handleExportVouchers}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
            >
              <Download size={14} />
              <span>Xuất CSV</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-3">Chi nhánh</th>
                  <th className="py-2 pr-3">Phạm vi</th>
                  <th className="py-2 pr-3">Hạng mục</th>
                  <th className="py-2 pr-3">Số tiền</th>
                  <th className="py-2">Người lập</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(vouchersQuery.data?.items ?? []).map((v) => (
                  <tr key={v.id}>
                    <td className="py-2 pr-3 font-medium">{branchName(v.centerId)}</td>
                    <td className="py-2 pr-3 text-xs">{v.scope}</td>
                    <td className="py-2 pr-3">
                      <span className="font-medium text-slate-900">{v.category}</span>
                      {v.note && <span className="block text-xs text-slate-500">{v.note}</span>}
                    </td>
                    <td
                      className={`py-2 pr-3 font-bold ${
                        v.type === "IN" ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {v.type === "IN" ? "+" : "-"}
                      {vnd(v.amount)}
                    </td>
                    <td className="py-2 text-xs text-slate-600">{v.createdByName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Shift history table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Lịch sử giao ca nhân viên</h2>
          <button
            type="button"
            onClick={handleExportShifts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
          >
            <Download size={14} />
            <span>Xuất CSV ca trực</span>
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-3">Chi nhánh</th>
                <th className="py-2 pr-3">Nhân viên</th>
                <th className="py-2 pr-3">Đầu két</th>
                <th className="py-2 pr-3">Kỳ vọng</th>
                <th className="py-2 pr-3">Thực tế</th>
                <th className="py-2 pr-3">Chênh lệch</th>
                <th className="py-2">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(shiftsQuery.data?.items ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="py-2 pr-3 font-medium">{branchName(s.centerId)}</td>
                  <td className="py-2 pr-3">{s.staffName}</td>
                  <td className="py-2 pr-3">{vnd(s.openingCash)}</td>
                  <td className="py-2 pr-3 font-medium">{vnd(s.expectedCash)}</td>
                  <td className="py-2 pr-3">
                    {s.actualCash !== null ? vnd(s.actualCash) : "—"}
                  </td>
                  <td
                    className={`py-2 pr-3 font-bold ${
                      s.discrepancy === null || s.discrepancy === 0
                        ? "text-emerald-700"
                        : "text-rose-700"
                    }`}
                  >
                    {s.discrepancy === null
                      ? "—"
                      : `${s.discrepancy > 0 ? "+" : ""}${vnd(s.discrepancy)}`}
                  </td>
                  <td className="py-2 text-xs font-semibold">
                    {s.status === "OPEN" ? "Đang mở" : "Đã đóng"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
