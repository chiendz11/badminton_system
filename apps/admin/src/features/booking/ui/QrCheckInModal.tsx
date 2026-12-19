import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import jsQR from "jsqr";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Keyboard,
  Loader2,
  QrCode,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import {
  checkInBooking,
  getBookingById,
  type BookingLookupView,
} from "../api/counterOps";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Parses `BADMINTON247:BOOKING:<uuid>`, plain `<uuid>`, or any payload embedding a booking UUID. */
export function parseBookingQrPayload(raw: string): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  const prefixed = trimmed.match(/^BADMINTON247:BOOKING:(.+)$/i);
  const candidate = prefixed ? prefixed[1].trim() : trimmed;
  const match = candidate.match(UUID_RE);
  return match ? match[0].toLowerCase() : null;
}

function formatMinutes(totalMinutes: number): string {
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatSlotRanges(slots: number[], granularity = 60): string {
  const step = granularity === 30 ? 30 : 60;
  return [...slots]
    .sort((a, b) => a - b)
    .map((m) => `${formatMinutes(m)}–${formatMinutes(m + step)}`)
    .join(", ");
}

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

type ScanMode = "usb" | "camera" | "image";

export default function QrCheckInModal({
  open,
  onClose,
  onCheckedIn,
}: {
  open: boolean;
  onClose: () => void;
  onCheckedIn?: () => void;
}) {
  const [mode, setMode] = useState<ScanMode>("usb");
  const [autoCheckIn, setAutoCheckIn] = useState(true);
  const [manualInput, setManualInput] = useState("");
  const [checkInNote, setCheckInNote] = useState("Quét vé QR tại quầy");

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [booking, setBooking] = useState<BookingLookupView | null>(null);
  const [checkedInNow, setCheckedInNow] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scanningLockRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const resetForNextScan = useCallback(() => {
    setError("");
    setBooking(null);
    setCheckedInNow(false);
    setManualInput("");
    scanningLockRef.current = false;
    window.setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setError("");
      setBooking(null);
      setCheckedInNow(false);
      setManualInput("");
      setCameraError("");
      scanningLockRef.current = false;
      return;
    }
    if (mode === "usb") {
      window.setTimeout(() => inputRef.current?.focus(), 50);
    }
    return () => {
      stopCamera();
    };
  }, [open, mode, stopCamera]);

  const handleDecodedPayload = useCallback(
    async (raw: string) => {
      const bookingId = parseBookingQrPayload(raw);
      if (!bookingId) {
        setError("Không tìm thấy mã booking hợp lệ trong QR (định dạng BADMINTON247:BOOKING:<UUID>).");
        return;
      }
      if (scanningLockRef.current) return;
      scanningLockRef.current = true;
      stopCamera();
      setBusy(true);
      setError("");
      setBooking(null);
      setCheckedInNow(false);

      try {
        const found = await getBookingById(bookingId);
        setBooking(found);

        const status = (found.status || "").toUpperCase();
        const paid = (found.paymentStatus || "").toUpperCase() === "PAID";
        if (autoCheckIn && status === "CONFIRMED" && paid) {
          await checkInBooking(found.id, checkInNote.trim() || "Quét vé QR tại quầy");
          setBooking({
            ...found,
            status: "CHECKED_IN",
            checkedInAt: new Date().toISOString(),
          });
          setCheckedInNow(true);
          toast.success(`Đã check-in thành công cho ${found.userName}!`);
          onCheckedIn?.();
        }
      } catch (err) {
        setError(extractError(err, "Không tìm thấy hoặc không thể check-in đơn đặt sân này."));
        scanningLockRef.current = false;
      } finally {
        setBusy(false);
      }
    },
    [autoCheckIn, checkInNote, onCheckedIn, stopCamera],
  );

  async function handleStartCamera() {
    setCameraError("");
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Trình duyệt không hỗ trợ truy cập camera. Hãy dùng chế độ Tải ảnh QR PNG hoặc Máy quét USB.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      timerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2 || scanningLockRef.current) return;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imageData.data, w, h, { inversionAttempts: "dontInvert" });
        if (code?.data) {
          void handleDecodedPayload(code.data);
        }
      }, 250);
    } catch (err) {
      stopCamera();
      setCameraError(
        extractError(err, "Không mở được camera. Hãy cấp quyền Camera trên trình duyệt hoặc dùng ảnh PNG / dán mã."),
      );
    }
  }

  function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          setError("Không thể đọc dữ liệu ảnh trên trình duyệt này.");
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, canvas.width, canvas.height);
        if (!decoded?.data) {
          setError("Không nhận diện được mã QR trong ảnh này. Hãy chọn ảnh vé QR rõ nét.");
          return;
        }
        void handleDecodedPayload(decoded.data);
      };
      img.onerror = () => setError("Không mở được tệp ảnh đã chọn.");
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  }

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    void handleDecodedPayload(manualInput);
  }

  async function handleManualCheckIn() {
    if (!booking) return;
    setBusy(true);
    setError("");
    try {
      await checkInBooking(booking.id, checkInNote.trim() || "Quét vé QR tại quầy");
      setBooking({
        ...booking,
        status: "CHECKED_IN",
        checkedInAt: new Date().toISOString(),
      });
      setCheckedInNow(true);
      toast.success(`Đã check-in thành công cho ${booking.userName}!`);
      onCheckedIn?.();
    } catch (err) {
      setError(extractError(err, "Check-in thất bại."));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  const statusUpper = (booking?.status || "").toUpperCase();
  const paymentUpper = (booking?.paymentStatus || "").toUpperCase();
  const alreadyCheckedIn =
    !checkedInNow && (statusUpper === "CHECKED_IN" || statusUpper === "COMPLETED");
  const canConfirmCheckIn = statusUpper === "CONFIRMED";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-checkin-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-emerald-700 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <QrCode className="h-5 w-5" />
            <div>
              <h2 id="qr-checkin-title" className="text-base font-bold leading-tight">
                Quét QR Check-in tại quầy
              </h2>
              <p className="text-xs text-emerald-100">
                Hỗ trợ Webcam laptop, ảnh vé PNG hoặc máy quét mã vạch USB
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="rounded-full p-1 hover:bg-emerald-600 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Mode Tabs */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: "usb", label: "Quét USB / Mã", icon: Keyboard },
                { id: "camera", label: "Webcam", icon: Camera },
                { id: "image", label: "Ảnh QR PNG", icon: Upload },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  stopCamera();
                  setMode(id);
                  setError("");
                  setCameraError("");
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer transition-colors ${
                  mode === id
                    ? "bg-emerald-50 border-emerald-500 text-emerald-800"
                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoCheckIn}
              onChange={(e) => setAutoCheckIn(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>
              <strong>Tự động Check-in ngay</strong> khi quét vé đã thanh toán (PAID)
            </span>
          </label>

          {/* Scanner Areas */}
          {!booking && (
            <>
              {mode === "usb" && (
                <form onSubmit={handleManualSubmit} className="space-y-2.5">
                  <input
                    ref={inputRef}
                    type="text"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    placeholder="Quét mã bằng máy USB hoặc dán BADMINTON247:BOOKING:..."
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:ring-2 focus:ring-emerald-500 outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || !manualInput.trim()}
                    className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold py-2.5 text-sm cursor-pointer"
                  >
                    {busy ? "Đang kiểm tra vé…" : "Tra cứu & Check-in"}
                  </button>
                </form>
              )}

              {mode === "camera" && (
                <div className="space-y-3">
                  <div className="relative rounded-xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className={`w-full h-full object-cover ${cameraActive ? "block" : "hidden"}`}
                    />
                    <canvas ref={canvasRef} className="hidden" />
                    {!cameraActive && (
                      <div className="text-center text-slate-300 text-xs px-4 space-y-2">
                        <Camera className="h-8 w-8 mx-auto opacity-70" />
                        <p>Bấm nút bên dưới để bật webcam và đưa mã QR trước ống kính.</p>
                      </div>
                    )}
                  </div>
                  {cameraError && (
                    <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                      {cameraError}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={cameraActive ? stopCamera : () => void handleStartCamera()}
                    className={`w-full rounded-xl py-2.5 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer ${
                      cameraActive
                        ? "bg-slate-200 text-slate-800 hover:bg-slate-300"
                        : "bg-emerald-600 text-white hover:bg-emerald-700"
                    }`}
                  >
                    {cameraActive ? (
                      <>
                        <CameraOff className="h-4 w-4" />
                        <span>Tắt Camera</span>
                      </>
                    ) : (
                      <>
                        <Camera className="h-4 w-4" />
                        <span>Bật Camera quét QR</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {mode === "image" && (
                <div>
                  <label
                    htmlFor="qr-checkin-image"
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 hover:bg-emerald-50 p-6 cursor-pointer text-center"
                  >
                    <Upload className="h-7 w-7 text-emerald-600" />
                    <span className="text-sm font-semibold text-emerald-900">
                      Chọn file ảnh vé QR (PNG/JPG)
                    </span>
                    <span className="text-xs text-slate-500">
                      Dùng ảnh tải từ nút “Tải mã QR” của khách để quét ngay trên laptop
                    </span>
                  </label>
                  <input
                    id="qr-checkin-image"
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="sr-only"
                  />
                </div>
              )}
            </>
          )}

          {busy && (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-emerald-700 font-medium">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Đang xử lý vé QR…</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800 flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Result Card */}
          {booking && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              {checkedInNow && (
                <div className="rounded-lg bg-emerald-100 border border-emerald-300 text-emerald-900 px-3 py-2 text-sm font-bold flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                  <span>Check-in thành công!</span>
                </div>
              )}

              {alreadyCheckedIn && (
                <div className="rounded-lg bg-amber-100 border border-amber-300 text-amber-900 px-3 py-2 text-sm font-semibold flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-700" />
                  <span>Đơn này đã được check-in trước đó</span>
                </div>
              )}

              <div className="text-sm space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Khách hàng:</span>
                  <span className="font-bold text-slate-900">{booking.userName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Cụm sân:</span>
                  <span className="font-semibold text-slate-800 text-right">{booking.centerName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Ngày chơi:</span>
                  <span className="font-medium text-slate-800">{booking.date}</span>
                </div>
                <div className="flex justify-between gap-2 items-center">
                  <span className="text-slate-500">Thanh toán:</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                      paymentUpper === "PAID"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {paymentUpper === "PAID" ? "Đã thanh toán (PAID)" : paymentUpper}
                  </span>
                </div>
                <div className="border-t border-slate-200 pt-2 space-y-1">
                  {booking.selections?.map((sel, i) => (
                    <div key={`${sel.courtId}-${i}`} className="flex justify-between text-xs">
                      <span className="font-semibold text-emerald-700">
                        {sel.courtName || `Sân ${sel.courtId.slice(0, 6)}`}
                      </span>
                      <span className="font-mono text-slate-700">
                        {formatSlotRanges(sel.slots || [], booking.slotGranularity || 60)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2">
                  <span className="font-semibold text-slate-700">Tổng tiền:</span>
                  <span className="font-bold text-emerald-700">
                    {(booking.totalPrice || 0).toLocaleString("vi-VN")}đ
                  </span>
                </div>
              </div>

              {canConfirmCheckIn && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  {paymentUpper !== "PAID" && (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                      Lưu ý: Đơn chưa ghi nhận thanh toán PAID. Hãy xác minh khách đã trả tiền trước khi check-in.
                    </p>
                  )}
                  <input
                    type="text"
                    value={checkInNote}
                    onChange={(e) => setCheckInNote(e.target.value)}
                    placeholder="Ghi chú check-in…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleManualCheckIn()}
                    className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold py-2.5 text-sm cursor-pointer"
                  >
                    Xác nhận Check-in
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={resetForNextScan}
                className="w-full rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold py-2 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Quét vé tiếp theo</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
