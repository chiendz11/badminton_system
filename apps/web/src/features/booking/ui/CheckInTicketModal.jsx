import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2, Download, QrCode, X } from "lucide-react";
import { formatDate, formatVnd, slotRanges } from "../../pass/ui/passFormat.js";

export function buildBookingQrPayload(bookingId) {
  return `BADMINTON247:BOOKING:${bookingId || ""}`;
}

export default function CheckInTicketModal({ booking, onClose }) {
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrError, setQrError] = useState("");

  const bookingId = booking?.bookingId || booking?.id || "";
  const qrPayload = buildBookingQrPayload(bookingId);

  useEffect(() => {
    if (!bookingId) return undefined;
    let active = true;
    setQrError("");
    QRCode.toDataURL(qrPayload, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrError("Không tạo được mã QR. Vui lòng thử lại.");
      });
    return () => {
      active = false;
    };
  }, [bookingId, qrPayload]);

  if (!booking) return null;

  const statusLower = (booking.status || "").toLowerCase();
  const isCheckedIn = statusLower === "checked_in";
  const centerLabel = booking.centerName || booking.center || "Cụm sân cầu lông";
  const dateLabel = booking.date ? formatDate(String(booking.date)) : "Đang cập nhật";
  const timeLabel = booking.court_time
    ? booking.court_time
    : Array.isArray(booking.slots) && booking.slots.length > 0
      ? `${booking.courtName ? `${booking.courtName}: ` : ""}${slotRanges(booking.slots)}`
      : "Theo lịch đặt";
  const amountValue = booking.price ?? booking.totalAmount ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-ticket-title"
      data-testid="checkin-ticket-modal"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between bg-emerald-700 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <QrCode size={22} />
            <div>
              <h2 id="checkin-ticket-title" className="text-lg font-bold leading-tight">
                Vé QR Check-in
              </h2>
              <p className="text-xs text-emerald-100">
                Xuất trình tại quầy lễ tân khi đến sân
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng vé QR"
            className="rounded-lg p-1 text-emerald-100 hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Trạng thái vé
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${
                isCheckedIn
                  ? "bg-blue-50 text-blue-700"
                  : "bg-emerald-50 text-emerald-700"
              }`}
            >
              <CheckCircle2 size={14} />
              {isCheckedIn ? "Đã check-in" : "Đã thanh toán • Sẵn sàng"}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-5">
            {qrError ? (
              <p role="alert" className="text-sm text-rose-600 text-center">
                {qrError}
              </p>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Mã QR check-in ${bookingId}`}
                data-testid="checkin-ticket-qr-image"
                className="h-52 w-52 rounded-xl bg-white p-2 shadow-sm"
              />
            ) : (
              <div className="flex h-52 w-52 items-center justify-center text-sm text-slate-500">
                Đang tạo mã QR...
              </div>
            )}
            <p
              className="mt-3 rounded-lg bg-white px-3 py-1 font-mono text-xs font-semibold text-slate-700 border border-slate-200"
              data-testid="checkin-ticket-code"
            >
              {bookingId}
            </p>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Cụm sân</span>
              <span className="font-semibold text-slate-900 text-right">{centerLabel}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Ngày chơi</span>
              <span className="font-semibold text-slate-900">{dateLabel}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500">Sân &amp; Khung giờ</span>
              <span className="font-semibold text-slate-900 text-right whitespace-pre-line">
                {timeLabel}
              </span>
            </div>
            <div className="flex justify-between gap-3 border-t border-slate-200 pt-2">
              <span className="text-slate-500">Tổng thanh toán</span>
              <span className="font-bold text-emerald-700">{formatVnd(amountValue)}</span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-500 text-center">
            Nhân viên quầy sân có thể quét mã QR hoặc đối chiếu mã booking{" "}
            <span className="font-semibold text-slate-700">{booking.orderId || bookingId}</span>{" "}
            để hoàn tất check-in nhanh chóng.
          </p>

          <div className="flex items-center gap-3">
            {qrDataUrl && (
              <a
                href={qrDataUrl}
                download={`ve-checkin-${bookingId}.png`}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-600 bg-white px-4 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors"
              >
                <Download size={16} /> Tải mã QR
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex flex-1 items-center justify-center rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
