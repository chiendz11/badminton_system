import { useEffect, useState, type FormEvent } from "react";
import toast from "react-hot-toast";
import { ShieldAlert, X } from "lucide-react";
import {
  fetchReconciliations,
  reconcilePaymentAttempt,
  type ReconciliationItem,
} from "../api/counterOps";

function extractError(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string | string[] } } };
  const msg = e?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  if (typeof msg === "string" && msg.trim()) return msg;
  return fallback;
}

export default function ReconciliationModal({
  open,
  onClose,
  centerId,
  onReconciled,
}: {
  open: boolean;
  onClose: () => void;
  centerId?: string;
  onReconciled?: () => void;
}) {
  const [items, setItems] = useState<ReconciliationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string>("");
  const [resolution, setResolution] = useState<
    "RESTORE_BOOKING" | "REFUNDED_DIRECTLY" | "RESCHEDULED"
  >("RESTORE_BOOKING");
  const [reason, setReason] = useState("");
  const [refundProofFileId, setRefundProofFileId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    fetchReconciliations(centerId)
      .then((res) => {
        const rows = res.items || [];
        setItems(rows);
        setSelectedId((prev) =>
          rows.some((r) => r.paymentAttemptId === prev)
            ? prev
            : (rows[0]?.paymentAttemptId ?? ""),
        );
      })
      .catch(() => {
        setItems([]);
      })
      .finally(() => setLoading(false));
  }, [open, centerId]);

  if (!open) return null;

  async function handleReconcile(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || reason.trim().length < 3) return;
    setBusy(true);
    try {
      await reconcilePaymentAttempt(selectedId, {
        resolution,
        reason: reason.trim(),
        ...(refundProofFileId.trim()
          ? { refundProofFileId: refundProofFileId.trim() }
          : {}),
      });
      toast.success("Đã chốt đối soát thanh toán muộn");
      setReason("");
      setRefundProofFileId("");
      const updated = await fetchReconciliations(centerId);
      setItems(updated.items || []);
      setSelectedId(updated.items?.[0]?.paymentAttemptId ?? "");
      onReconciled?.();
    } catch (err) {
      toast.error(extractError(err, "Không thể chốt đối soát"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reconcile-modal-title"
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 max-h-[90vh] overflow-y-auto space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2
            id="reconcile-modal-title"
            className="text-lg font-bold text-slate-900 flex items-center gap-2"
          >
            <ShieldAlert size={18} className="text-amber-600" />
            <span>Đối soát chuyển khoản muộn (REQUIRES_RECONCILIATION)</span>
          </h2>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">
            Đang tải danh sách cần đối soát…
          </p>
        ) : items.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            Không có giao dịch chuyển khoản muộn nào đang chờ đối soát.
          </div>
        ) : (
          <form onSubmit={handleReconcile} className="space-y-4">
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {items.map((item) => {
                const active = item.paymentAttemptId === selectedId;
                return (
                  <label
                    key={item.paymentAttemptId}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-xs cursor-pointer ${
                      active
                        ? "border-emerald-500 bg-emerald-50/70"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="radio"
                        name="reconcile-attempt"
                        checked={active}
                        onChange={() => setSelectedId(item.paymentAttemptId)}
                        className="mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <p className="font-bold text-slate-900">
                          {item.customerName} · {item.centerName}
                        </p>
                        <p className="text-slate-600">
                          Ngày {item.bookingDate} · Mã đơn{" "}
                          <code>{item.bookingId.slice(0, 8).toUpperCase()}</code>
                        </p>
                      </div>
                    </div>
                    <span className="font-bold text-rose-700 whitespace-nowrap">
                      {item.amount.toLocaleString("vi-VN")}đ
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label
                  htmlFor="reconcile-resolution"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Phương án xử lý
                </label>
                <select
                  id="reconcile-resolution"
                  value={resolution}
                  onChange={(e) =>
                    setResolution(
                      e.target.value as
                        | "RESTORE_BOOKING"
                        | "REFUNDED_DIRECTLY"
                        | "RESCHEDULED",
                    )
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                >
                  <option value="RESTORE_BOOKING">
                    Khôi phục giữ chỗ (nếu slot vẫn trống)
                  </option>
                  <option value="REFUNDED_DIRECTLY">
                    Đã hoàn tiền trực tiếp cho khách
                  </option>
                  <option value="RESCHEDULED">
                    Đã thỏa thuận dời sang slot trống khác
                  </option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="reconcile-proof"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Mã bill hoàn / đối chứng (tùy chọn)
                </label>
                <input
                  id="reconcile-proof"
                  type="text"
                  value={refundProofFileId}
                  onChange={(e) => setRefundProofFileId(e.target.value)}
                  placeholder="VD: fileId ảnh CK hoàn tiền…"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="reconcile-reason"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Ghi chú đối soát (bắt buộc)
              </label>
              <input
                id="reconcile-reason"
                type="text"
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="VD: Đã kiểm tra sao kê và khôi phục lịch / hoàn tiền qua VCB…"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={busy || !selectedId || reason.trim().length < 3}
                className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {busy ? "Đang lưu…" : "Xác nhận đối soát"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
