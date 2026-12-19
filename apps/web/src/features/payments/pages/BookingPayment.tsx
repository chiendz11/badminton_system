import { useContext, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  QrCode,
  ShieldCheck,
  Upload,
} from "lucide-react";
import Header from "../../../shared/ui/Header.jsx";
import Footer from "../../../shared/ui/Footer.jsx";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import {
  fetchManualPaymentInfo,
  submitManualPaymentProof,
  uploadPaymentBillImage,
  type ManualPaymentInfo,
} from "../api/manualPayment";
import { formatRemaining, remainingMs, useNow } from "../ui/countdown.js";
import { startCheckout } from "../ui/startCheckout.js";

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

export default function BookingPayment() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const { user } = useContext(SessionContext);

  const [info, setInfo] = useState<ManualPaymentInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [payosError, setPayosError] = useState("");
  const [startingPayos, setStartingPayos] = useState(false);
  const [useVietQrFallback, setUseVietQrFallback] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const now = useNow(
    Boolean(
      info?.expiresAt &&
        info.paymentStatus !== "PAID" &&
        info.bookingStatus !== "WAITING_APPROVAL" &&
        !submitted,
    ),
  );

  useEffect(() => {
    if (!bookingId) {
      setLoadError("Không tìm thấy mã đơn đặt sân.");
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError("");
    setPayosError("");
    setUseVietQrFallback(false);
    setSubmitted(false);
    fetchManualPaymentInfo(bookingId)
      .then((res) => {
        if (active) setInfo(res);
      })
      .catch((err) => {
        if (active) {
          setLoadError(
            extractError(err, "Không tải được thông tin thanh toán của đơn đặt sân."),
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [bookingId]);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  const msLeft = info ? remainingMs(info.expiresAt, now) : 0;
  const isExpired = Boolean(info && msLeft <= 0);
  const isPaid = info?.paymentStatus === "PAID";
  const isWaitingApproval =
    submitted ||
    info?.bookingStatus?.toUpperCase() === "WAITING_APPROVAL";
  const showPayOs =
    info?.mode === "PAYOS_AUTO" && !useVietQrFallback;

  async function handleCopy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Đã sao chép ${label}`);
    } catch {
      toast.error("Không thể sao chép tự động");
    }
  }

  async function handleStartPayos() {
    if (!info) return;
    setPayosError("");
    setStartingPayos(true);
    const error = await startCheckout(info.bookingId);
    if (error) {
      setPayosError(error);
      setStartingPayos(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
  }

  async function handleSubmitProof(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    if (!selectedFile) {
      toast.error("Vui lòng chọn ảnh chụp bill chuyển khoản");
      return;
    }
    setSubmitting(true);
    try {
      const fileId = await uploadPaymentBillImage(selectedFile, info.centerId);
      await submitManualPaymentProof(info.bookingId, fileId);
      setSubmitted(true);
      toast.success("Đã gửi bill chuyển khoản! Đơn đang chờ chủ sân duyệt.");
    } catch (err) {
      toast.error(extractError(err, "Không gửi được xác nhận chuyển khoản"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Header />
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 pt-24 pb-10">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <Link
              to="/my-bookings"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:text-emerald-800 mb-2"
            >
              <ArrowLeft size={16} />
              <span>Về Lịch sử đặt sân</span>
            </Link>
            <h1 className="text-2xl font-bold text-slate-900">
              Thanh toán đơn đặt sân
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Hoàn tất thanh toán để giữ sân và nhận Vé QR Check-in tại quầy.
            </p>
          </div>
          {!isPaid && !isWaitingApproval && info && (
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-2.5 shadow-sm text-right shrink-0">
              <div className="text-xs text-slate-500 flex items-center justify-end gap-1">
                <Clock size={13} />
                <span>Thời gian giữ đơn</span>
              </div>
              <div
                role="timer"
                className={`font-mono text-lg font-bold ${
                  isExpired ? "text-rose-600" : "text-emerald-700"
                }`}
              >
                {formatRemaining(msLeft)}
              </div>
            </div>
          )}
        </div>

        {!user && !loading && loadError ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center shadow-sm space-y-4">
            <p className="text-slate-700 font-medium">
              Vui lòng đăng nhập để thanh toán đơn đặt sân của bạn.
            </p>
            <button
              type="button"
              onClick={() => navigate("/centers")}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
            >
              Quay lại trang chủ
            </button>
          </div>
        ) : loading ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-slate-500 shadow-sm">
            Đang tải thông tin thanh toán…
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-2xl bg-rose-50 border border-rose-200 p-6 text-rose-800 space-y-3"
          >
            <p className="font-semibold flex items-center gap-2">
              <AlertTriangle size={18} />
              <span>Không tải được thông tin thanh toán</span>
            </p>
            <p className="text-sm">{loadError}</p>
            <Link
              to="/my-bookings"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-900 underline"
            >
              Quay về Lịch sử đặt sân
            </Link>
          </div>
        ) : info ? (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-6">
            {/* Order Summary Column */}
            <section className="md:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 shadow-sm h-fit space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-base font-bold text-slate-900">
                  Thông tin đơn hàng
                </h2>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {info.mode === "PAYOS_AUTO" ? "PayOS QR" : "VietQR chủ sân"}
                </span>
              </div>

              <div className="space-y-3 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Cụm sân</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {info.centerName}
                  </span>
                </div>

                <div className="flex justify-between items-center gap-2">
                  <span className="text-slate-500">Nội dung CK</span>
                  <span className="inline-flex items-center gap-1.5">
                    <code className="bg-slate-50 border border-slate-200 px-2 py-0.5 rounded text-xs font-bold text-slate-800">
                      {info.transferContent}
                    </code>
                    <button
                      type="button"
                      aria-label="Copy nội dung chuyển khoản"
                      onClick={() =>
                        void handleCopy(info.transferContent, "nội dung CK")
                      }
                      className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                    >
                      <Copy size={14} />
                    </button>
                  </span>
                </div>

                {info.bankAccountNo && (
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-slate-500">Số tài khoản</span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-800">
                        {info.bankAccountNo}
                      </span>
                      <button
                        type="button"
                        aria-label="Copy số tài khoản"
                        onClick={() =>
                          void handleCopy(info.bankAccountNo!, "số tài khoản")
                        }
                        className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                      >
                        <Copy size={14} />
                      </button>
                    </span>
                  </div>
                )}

                {info.bankAccountName && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Chủ tài khoản</span>
                    <span className="font-medium text-slate-800 text-right">
                      {info.bankAccountName}
                    </span>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-3 flex justify-between items-baseline gap-2">
                  <span className="font-semibold text-slate-700">Tổng cộng</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-2xl font-bold text-emerald-700">
                      {info.amount.toLocaleString("vi-VN")}đ
                    </span>
                    <button
                      type="button"
                      aria-label="Copy số tiền"
                      onClick={() =>
                        void handleCopy(String(info.amount), "số tiền")
                      }
                      className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                    >
                      <Copy size={14} />
                    </button>
                  </span>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs text-slate-600 flex items-start gap-2">
                <ShieldCheck size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  {info.mode === "PAYOS_AUTO"
                    ? "Thanh toán qua PayOS được đối soát tự động 24/7 và cấp Vé QR ngay lập tức."
                    : "Tiền chuyển 100% trực tiếp vào tài khoản chủ sân. Sau khi tải ảnh bill, chủ sân sẽ kiểm tra và duyệt đơn nhanh chóng."}
                </span>
              </div>
            </section>

            {/* Payment Action Column */}
            <section className="md:col-span-3 rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-5">
              {isPaid ? (
                <div className="py-8 text-center space-y-4">
                  <CheckCircle2 size={48} className="text-emerald-600 mx-auto" />
                  <h2 className="text-xl font-bold text-slate-900">
                    Đơn đặt sân đã được thanh toán
                  </h2>
                  <p className="text-sm text-slate-600">
                    Bạn có thể xem chi tiết đơn và mở Vé QR Check-in tại mục Lịch sử đặt sân.
                  </p>
                  <Link
                    to="/my-bookings"
                    className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                  >
                    Xem lịch sử & Vé QR Check-in
                  </Link>
                </div>
              ) : isWaitingApproval ? (
                <div className="py-8 text-center space-y-4">
                  <Clock size={48} className="text-amber-500 mx-auto" />
                  <h2 className="text-xl font-bold text-slate-900">
                    Đã gửi ảnh bill — Đang chờ chủ sân duyệt
                  </h2>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Chủ sân <strong>{info.centerName}</strong> đã nhận được yêu cầu xác nhận cho đơn{" "}
                    <strong>{info.transferContent}</strong>. Ngay khi duyệt, hệ thống sẽ gửi thông báo và cấp Vé QR Check-in cho bạn.
                  </p>
                  <Link
                    to="/my-bookings"
                    className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                  >
                    Về Lịch sử đặt sân
                  </Link>
                </div>
              ) : showPayOs ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                    <CreditCard size={20} className="text-emerald-600" />
                    <h2 className="text-lg font-bold text-slate-900">
                      Thanh toán QR tự động qua PayOS
                    </h2>
                  </div>
                  <p className="text-sm text-slate-600">
                    Cụm sân <strong>{info.centerName}</strong> hỗ trợ cổng thanh toán tự động PayOS. Bấm nút bên dưới để mở mã QR thanh toán và tự động xác nhận ngay khi tiền về.
                  </p>
                  {payosError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-sm text-rose-800"
                    >
                      {payosError}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={startingPayos || isExpired}
                    onClick={() => void handleStartPayos()}
                    className="w-full py-3 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <QrCode size={18} />
                    <span>
                      {startingPayos
                        ? "Đang mở cổng PayOS..."
                        : "Thanh toán qua PayOS (QR tự động)"}
                    </span>
                  </button>
                  {info.configured && info.vietQrUrl && (
                    <button
                      type="button"
                      onClick={() => setUseVietQrFallback(true)}
                      className="w-full py-2.5 px-4 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-medium cursor-pointer"
                    >
                      Hoặc chuyển khoản VietQR trực tiếp tới chủ sân
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <QrCode size={20} className="text-emerald-600" />
                      <span>Quét mã VietQR chuyển khoản chủ sân</span>
                    </h2>
                    {useVietQrFallback && (
                      <button
                        type="button"
                        onClick={() => setUseVietQrFallback(false)}
                        className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                      >
                        Dùng lại PayOS
                      </button>
                    )}
                  </div>

                  {isExpired ? (
                    <div
                      role="alert"
                      className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800 space-y-1.5"
                    >
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle size={16} />
                        <span>Đã hết thời gian thanh toán (00:00)</span>
                      </p>
                      <p>
                        Mã QR đã được ẩn để tránh chuyển khoản muộn gây trùng lịch. Nếu bạn đã lỡ chuyển tiền sau khi hết hạn, vui lòng liên hệ quản lý sân kèm mã đơn{" "}
                        <strong>{info.transferContent}</strong>.
                      </p>
                    </div>
                  ) : !info.configured || !info.vietQrUrl ? (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-800">
                      Cụm sân chưa hoàn tất cấu hình tài khoản thanh toán. Vui lòng liên hệ trực tiếp quản lý cụm sân để được hỗ trợ.
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3 py-2">
                      <img
                        src={info.vietQrUrl}
                        alt="Mã VietQR thanh toán đặt sân"
                        className="w-60 h-60 rounded-2xl border border-slate-200 bg-white object-contain p-2 shadow-sm"
                      />
                      <p className="text-xs text-slate-500 text-center max-w-sm">
                        Mở ứng dụng ngân hàng quét mã QR (đã điền sẵn số tiền{" "}
                        <strong>{info.amount.toLocaleString("vi-VN")}đ</strong> và nội dung{" "}
                        <strong>{info.transferContent}</strong>), sau đó tải ảnh bill bên dưới để hoàn tất.
                      </p>
                    </div>
                  )}

                  <form
                    onSubmit={handleSubmitProof}
                    className="space-y-4 border-t border-slate-100 pt-4"
                  >
                    <div>
                      <label
                        htmlFor="checkout-bill-file"
                        className="block text-sm font-semibold text-slate-800 mb-1.5"
                      >
                        Tải ảnh chụp bill chuyển khoản
                      </label>
                      <label
                        htmlFor="checkout-bill-file"
                        className="flex flex-col items-center justify-center gap-2 w-full rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 px-4 py-4 text-sm font-medium text-slate-700 cursor-pointer transition-colors"
                      >
                        {previewUrl ? (
                          <img
                            src={previewUrl}
                            alt="Xem trước ảnh bill"
                            className="max-h-40 rounded-lg object-contain border border-slate-200"
                          />
                        ) : (
                          <Upload size={22} className="text-emerald-600" />
                        )}
                        <span>
                          {selectedFile
                            ? selectedFile.name
                            : "Chọn ảnh chụp màn hình bill (PNG/JPG)…"}
                        </span>
                      </label>
                      <input
                        id="checkout-bill-file"
                        type="file"
                        accept="image/*"
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={submitting || !selectedFile || isExpired}
                      className="w-full py-3 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 size={18} />
                      <span>
                        {submitting
                          ? "Đang gửi ảnh bill..."
                          : "Tôi đã chuyển khoản — Gửi ảnh bill"}
                      </span>
                    </button>
                  </form>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 text-center">
                <Link
                  to="/my-bookings"
                  className="text-xs font-medium text-slate-500 hover:text-slate-700 underline"
                >
                  Để sau, về Lịch sử đặt sân
                </Link>
              </div>
            </section>
          </div>
        ) : null}
      </main>
      <Footer />
    </div>
  );
}
