import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, CheckCircle2, Clock, Copy, QrCode, Upload, X } from "lucide-react";
import {
  fetchManualPaymentInfo,
  submitManualPaymentProof,
  uploadPaymentBillImage,
  type ManualPaymentInfo,
} from "../api/manualPayment";
import { formatRemaining, remainingMs, useNow } from "./countdown.js";

function extractError(err: unknown, fallback: string): string {
  const e = err as {
    response?: { data?: { message?: string | string[] } };
    message?: string;
  };
  const msg = e?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  if (typeof msg === "string" && msg.trim()) return msg;
  if (typeof e?.message === "string" && e.message.trim()) return e.message;
  return fallback;
}

export default function VietQrManualModal({
  bookingId,
  onClose,
  onSubmitted,
}: {
  bookingId: string;
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  const [info, setInfo] = useState<ManualPaymentInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [billFileIdInput, setBillFileIdInput] = useState("");
  const [busy, setBusy] = useState(false);

  const now = useNow(Boolean(info?.expiresAt));

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    fetchManualPaymentInfo(bookingId)
      .then((res) => {
        if (active) setInfo(res);
      })
      .catch((err) => {
        if (active) setLoadError(extractError(err, "Không tải được thông tin VietQR"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [bookingId]);

  const msLeft = info ? remainingMs(info.expiresAt, now) : 0;
  const isExpired = Boolean(info && msLeft <= 0);

  async function handleCopy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Đã sao chép ${label}`);
    } catch {
      toast.error("Không thể sao chép tự động");
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    if (!selectedFile && !billFileIdInput.trim()) {
      toast.error("Vui lòng chọn ảnh chụp bill chuyển khoản");
      return;
    }

    setBusy(true);
    try {
      const fileId = selectedFile
        ? await uploadPaymentBillImage(selectedFile, info.centerId)
        : billFileIdInput.trim();
      await submitManualPaymentProof(info.bookingId, fileId);
      toast.success("Đã gửi bill chuyển khoản! Đơn đang chờ chủ sân duyệt.");
      onSubmitted?.();
    } catch (err) {
      toast.error(extractError(err, "Không gửi được xác nhận chuyển khoản"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vietqr-modal-title"
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 max-h-[90vh] overflow-y-auto space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2
            id="vietqr-modal-title"
            className="text-lg font-bold text-slate-900 flex items-center gap-2"
          >
            <QrCode size={18} className="text-emerald-600" />
            <span>Chuyển khoản VietQR trực tiếp</span>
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
            Đang tải thông tin thanh toán…
          </p>
        ) : loadError ? (
          <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800">
            {loadError}
          </div>
        ) : info ? (
          <>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-sm space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Cụm sân:</span>
                <span className="font-semibold text-slate-900">{info.centerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Số tiền cần chuyển:</span>
                <span className="font-bold text-emerald-700">
                  {info.amount.toLocaleString("vi-VN")}đ
                </span>
              </div>
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500">Nội dung CK:</span>
                <span className="inline-flex items-center gap-1.5">
                  <code className="bg-white border border-slate-200 px-2 py-0.5 rounded text-xs font-semibold">
                    {info.transferContent}
                  </code>
                  <button
                    type="button"
                    aria-label="Copy nội dung chuyển khoản"
                    onClick={() => void handleCopy(info.transferContent, "nội dung CK")}
                    className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                  >
                    <Copy size={13} />
                  </button>
                </span>
              </div>
              {info.bankAccountNo && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Tài khoản nhận:</span>
                  <span className="font-medium text-slate-800">
                    {info.bankAccountNo} · {info.bankAccountName}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center pt-1 border-t border-slate-200/80">
                <span className="text-slate-500 flex items-center gap-1">
                  <Clock size={13} />
                  <span>Thời gian giữ đơn:</span>
                </span>
                <span
                  role="timer"
                  className={`font-mono font-bold ${isExpired ? "text-rose-600" : "text-emerald-700"}`}
                >
                  {formatRemaining(msLeft)}
                </span>
              </div>
            </div>

            {isExpired ? (
              <div
                role="alert"
                className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 space-y-1.5"
              >
                <p className="font-bold flex items-center gap-1.5 text-sm">
                  <AlertTriangle size={16} />
                  <span>Đã hết thời gian thanh toán (00:00)</span>
                </p>
                <p>
                  Mã QR đã được ẩn để tránh chuyển khoản muộn gây trùng lịch. Nếu bạn đã lỡ chuyển tiền sau khi hết hạn, vui lòng liên hệ trực tiếp quản lý cụm sân kèm mã đơn <strong>{info.transferContent}</strong> để được đối soát.
                </p>
              </div>
            ) : !info.configured || !info.vietQrUrl ? (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                Cụm sân chưa hoàn tất cấu hình tài khoản VietQR. Vui lòng liên hệ quản lý sân hoặc dùng cổng PayOS.
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 py-2">
                <img
                  src={info.vietQrUrl}
                  alt="Mã VietQR thanh toán đặt sân"
                  className="w-52 h-52 rounded-xl border border-slate-200 bg-white object-contain p-1"
                />
                <p className="text-[11px] text-slate-500 text-center">
                  Quét QR chuyển khoản 100% trực tiếp về tài khoản chủ sân, sau đó tải ảnh bill và bấm xác nhận bên dưới.
                </p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3 border-t border-slate-100 pt-3">
              <div>
                <label
                  htmlFor="manual-bill-file"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Ảnh chụp bill chuyển khoản
                </label>
                <label
                  htmlFor="manual-bill-file"
                  className="flex items-center justify-center gap-2 w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  <Upload size={15} className="text-emerald-600" />
                  <span>
                    {selectedFile ? selectedFile.name : "Chọn ảnh bill (PNG/JPG)…"}
                  </span>
                </label>
                <input
                  id="manual-bill-file"
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </div>

              {!selectedFile && (
                <input
                  type="text"
                  aria-label="Hoặc nhập mã bill đã tải"
                  placeholder="Hoặc dán mã tham chiếu bill (nếu đã tải sẵn)…"
                  value={billFileIdInput}
                  onChange={(e) => setBillFileIdInput(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              )}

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
                  disabled={busy || (!selectedFile && !billFileIdInput.trim())}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>{busy ? "Đang gửi…" : "Tôi đã chuyển khoản"}</span>
                </button>
              </div>
            </form>
          </>
        ) : null}
      </div>
    </div>
  );
}
