import { useEffect, useState, type FormEvent } from "react";
import toast from "react-hot-toast";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Copy,
  CreditCard,
  PhoneCall,
  QrCode,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserX,
  Wrench,
  X,
} from "lucide-react";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  approveBookingPayment,
  cancelCourtBlock,
  checkInBooking,
  completeBooking,
  createCounterBooking,
  createCourtBlock,
  fetchCenterPaymentConfig,
  forceCancelBooking,
  listCourtBlocks,
  markBookingNoShow,
  rejectBookingPayment,
  rescheduleBooking,
  upsertCenterPaymentConfig,
  type CenterPaymentMode,
  type CounterChannel,
  type CourtBlockItem,
  type CourtBlockType,
  type PhoneBookingHoldResponse,
} from "../api/counterOps";

export interface CourtOption {
  courtId?: string;
  _id?: string;
  id?: string;
  name?: string;
}

function getCourtId(c: CourtOption): string {
  return c.courtId || c._id || c.id || "";
}

function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isManagerOrSuper(role?: string): boolean {
  return role === ROLES.CENTER_MANAGER || role === ROLES.SUPER_ADMIN;
}

function extractApiError(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string | string[] } } };
  const msg = e?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  if (typeof msg === "string" && msg.trim()) return msg;
  return fallback;
}

export function CounterBookingModal({
  open,
  onClose,
  centerId,
  courts,
  defaultDate,
  userRole,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  centerId: string;
  courts: CourtOption[];
  defaultDate?: string;
  userRole?: string;
  onCreated?: () => void;
}) {
  const canTrustPayLater = isManagerOrSuper(userRole);
  const [channel, setChannel] = useState<CounterChannel>("WALK_IN");
  const [date, setDate] = useState(defaultDate || todayStr());
  const [courtId, setCourtId] = useState("");
  const [selectedHours, setSelectedHours] = useState<number[]>([18]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [payNow, setPayNow] = useState(true);
  const [trustedCustomerPayLater, setTrustedCustomerPayLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const [holdResult, setHoldResult] = useState<PhoneBookingHoldResponse | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    setHoldResult(null);
    if (defaultDate) setDate(defaultDate);
    if (courts.length > 0 && !courtId) {
      setCourtId(getCourtId(courts[0]));
    }
  }, [open, defaultDate, courts, courtId]);

  if (!open) return null;

  function toggleHour(hour: number) {
    setSelectedHours((prev) =>
      prev.includes(hour) ? prev.filter((h) => h !== hour) : [...prev, hour].sort((a, b) => a - b),
    );
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Đã sao chép ${label}`);
    } catch {
      toast.error("Không thể sao chép tự động");
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!centerId || !courtId || selectedHours.length === 0) {
      toast.error("Vui lòng chọn sân và ít nhất 1 khung giờ");
      return;
    }
    setBusy(true);
    try {
      const res = await createCounterBooking({
        centerId,
        channel,
        date,
        selections: [{ courtId, slots: selectedHours.map((h) => h * 60) }],
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        ...(channel === "WALK_IN" ? { payNow } : {}),
        ...(channel === "PHONE_BOOKING" && canTrustPayLater
          ? { trustedCustomerPayLater }
          : {}),
      });
      if ("vietQrUrl" in res && res.reservationId) {
        setHoldResult(res);
        toast.success("Đã giữ chỗ 15 phút cho khách đặt qua điện thoại");
      } else {
        toast.success(
          channel === "WALK_IN"
            ? "Đã tạo đơn khách vãng lai & check-in"
            : "Đã tạo đơn đặt điện thoại (khách quen)",
        );
        onClose();
      }
      onCreated?.();
    } catch (err) {
      toast.error(extractApiError(err, "Không thể tạo đơn tại quầy"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="counter-modal-title"
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id="counter-modal-title" className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <PhoneCall size={18} className="text-emerald-600" />
            <span>Đặt sân tại quầy / Điện thoại</span>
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

        {holdResult ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900 space-y-2">
              <p className="font-bold">Đã giữ chỗ trong 15 phút</p>
              <p>
                Số tiền:{" "}
                <strong>{holdResult.totalPrice.toLocaleString()}đ</strong> · Nội
                dung CK: <code>{holdResult.transferContent}</code>
              </p>
              {holdResult.vietQrUrl ? (
                <div className="flex flex-col items-center gap-2 pt-2">
                  <img
                    src={holdResult.vietQrUrl}
                    alt="Mã VietQR giữ chỗ"
                    className="w-48 h-48 rounded-lg border border-emerald-200 bg-white object-contain"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        copyText(holdResult.vietQrUrl!, "link ảnh QR")
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      <Copy size={13} />
                      <span>Copy link ảnh QR</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(holdResult.transferContent, "nội dung CK")
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      <Copy size={13} />
                      <span>Copy nội dung CK</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                  Cụm sân chưa cấu hình STK/VietQR nên chưa sinh được ảnh QR tự
                  động.
                </p>
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
              >
                Hoàn tất
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => setChannel("WALK_IN")}
                className={`py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  channel === "WALK_IN"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-slate-600"
                }`}
              >
                Vãng lai tại quầy (WALK_IN)
              </button>
              <button
                type="button"
                onClick={() => setChannel("PHONE_BOOKING")}
                className={`py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  channel === "PHONE_BOOKING"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-slate-600"
                }`}
              >
                Gọi điện giữ chỗ (PHONE)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="counter-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên khách hàng
                </label>
                <input
                  id="counter-name"
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="counter-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Số điện thoại
                </label>
                <input
                  id="counter-phone"
                  type="tel"
                  required
                  minLength={8}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="counter-date" className="block text-xs font-semibold text-slate-700 mb-1">
                  Ngày chơi
                </label>
                <input
                  id="counter-date"
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="counter-court" className="block text-xs font-semibold text-slate-700 mb-1">
                  Chọn sân
                </label>
                <select
                  id="counter-court"
                  value={courtId}
                  onChange={(e) => setCourtId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {courts.map((c) => {
                    const id = getCourtId(c);
                    return (
                      <option key={id} value={id}>
                        {c.name || id}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1">
                Khung giờ (bội số 1h)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: 18 }, (_, i) => i + 6).map((hour) => {
                  const active = selectedHours.includes(hour);
                  return (
                    <button
                      key={hour}
                      type="button"
                      onClick={() => toggleHour(hour)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                        active
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {hour}:00
                    </button>
                  );
                })}
              </div>
            </div>

            {channel === "WALK_IN" && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={payNow}
                  onChange={(e) => setPayNow(e.target.checked)}
                />
                <span>Thu tiền ngay tại quầy (PAID), bỏ chọn nếu đánh xong thanh toán sau</span>
              </label>
            )}

            {channel === "PHONE_BOOKING" && canTrustPayLater && (
              <label className="flex items-center gap-2 text-xs font-medium text-amber-800 bg-amber-50 p-2.5 rounded-xl border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trustedCustomerPayLater}
                  onChange={(e) => setTrustedCustomerPayLater(e.target.checked)}
                />
                <span>Khách quen — chốt ngay thu sau tại sân (Quyền Quản lý)</span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
              >
                {busy
                  ? "Đang xử lý…"
                  : channel === "WALK_IN"
                    ? "Tạo đơn & Check-in"
                    : "Giữ chỗ qua điện thoại"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function CenterPaymentConfigModal({
  open,
  onClose,
  centerId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  centerId: string;
  onSaved?: () => void;
}) {
  const [mode, setMode] = useState<CenterPaymentMode>("VIETQR_MANUAL");
  const [bankBin, setBankBin] = useState("");
  const [bankAccountNo, setBankAccountNo] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");
  const [payosClientId, setPayosClientId] = useState("");
  const [payosApiKey, setPayosApiKey] = useState("");
  const [payosChecksumKey, setPayosChecksumKey] = useState("");
  const [hasPayos, setHasPayos] = useState(false);
  const [alreadyConfigured, setAlreadyConfigured] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !centerId) return;
    fetchCenterPaymentConfig(centerId)
      .then((cfg) => {
        setMode(cfg.mode || "VIETQR_MANUAL");
        setBankBin(cfg.bankBin || "");
        setBankAccountNo(cfg.bankAccountNo || "");
        setBankAccountName(cfg.bankAccountName || "");
        setPayosClientId(cfg.payosClientId || "");
        setHasPayos(cfg.hasPayosConfig);
        setAlreadyConfigured(Boolean(cfg.configured));
        setCurrentPassword("");
        setPayosApiKey("");
        setPayosChecksumKey("");
      })
      .catch(() => {
        // leave defaults
      });
  }, [open, centerId]);

  if (!open) return null;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await upsertCenterPaymentConfig(centerId, {
        mode,
        bankBin: bankBin.trim(),
        bankAccountNo: bankAccountNo.trim(),
        bankAccountName: bankAccountName.trim(),
        ...(mode === "PAYOS_AUTO" && payosClientId.trim()
          ? { payosClientId: payosClientId.trim() }
          : {}),
        ...(mode === "PAYOS_AUTO" && payosApiKey.trim()
          ? { payosApiKey: payosApiKey.trim() }
          : {}),
        ...(mode === "PAYOS_AUTO" && payosChecksumKey.trim()
          ? { payosChecksumKey: payosChecksumKey.trim() }
          : {}),
        ...(alreadyConfigured && currentPassword
          ? { currentPassword }
          : {}),
      });
      toast.success("Đã lưu cấu hình nhận tiền cụm sân");
      onSaved?.();
      onClose();
    } catch (err) {
      toast.error(extractApiError(err, "Không thể lưu cấu hình thanh toán"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-cfg-title"
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id="payment-cfg-title" className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <QrCode size={18} className="text-emerald-600" />
            <span>Cấu hình VietQR / PayOS cụm sân</span>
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

        <form onSubmit={handleSave} className="space-y-3.5">
          <div>
            <label htmlFor="cfg-mode" className="block text-xs font-semibold text-slate-700 mb-1">
              Chế độ nhận tiền
            </label>
            <select
              id="cfg-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as CenterPaymentMode)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="VIETQR_MANUAL">VietQR Thủ công (Duyệt bill 1 click)</option>
              <option value="PAYOS_AUTO">PayOS Tự động (Webhook 2–5s)</option>
            </select>
          </div>

          <div>
            <label htmlFor="cfg-bin" className="block text-xs font-semibold text-slate-700 mb-1">
              Mã BIN ngân hàng (VD: 970415 VietinBank)
            </label>
            <input
              id="cfg-bin"
              type="text"
              required
              value={bankBin}
              onChange={(e) => setBankBin(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="cfg-acc" className="block text-xs font-semibold text-slate-700 mb-1">
              Số tài khoản nhận tiền
            </label>
            <input
              id="cfg-acc"
              type="text"
              required
              value={bankAccountNo}
              onChange={(e) => setBankAccountNo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="cfg-owner" className="block text-xs font-semibold text-slate-700 mb-1">
              Tên chủ tài khoản
            </label>
            <input
              id="cfg-owner"
              type="text"
              required
              value={bankAccountName}
              onChange={(e) => setBankAccountName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {mode === "PAYOS_AUTO" && (
            <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-600">
                {hasPayos
                  ? "Đã lưu sẵn credentials PayOS (bỏ trống Key nếu không thay đổi)."
                  : "Nhập đủ thông tin PayOS riêng của cụm sân:"}
              </p>
              <input
                type="text"
                placeholder="PayOS Client ID"
                value={payosClientId}
                onChange={(e) => setPayosClientId(e.target.value)}
                required={!hasPayos}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              />
              <input
                type="password"
                placeholder="PayOS API Key"
                value={payosApiKey}
                onChange={(e) => setPayosApiKey(e.target.value)}
                required={!hasPayos}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              />
              <input
                type="password"
                placeholder="PayOS Checksum Key"
                value={payosChecksumKey}
                onChange={(e) => setPayosChecksumKey(e.target.value)}
                required={!hasPayos}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
              />
            </div>
          )}

          {alreadyConfigured && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
              <label
                htmlFor="cfg-reauth-password"
                className="block text-xs font-semibold text-amber-900"
              >
                Xác nhận mật khẩu đăng nhập để đổi cấu hình nhận tiền *
              </label>
              <input
                id="cfg-reauth-password"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Nhập mật khẩu tài khoản của bạn"
                className="w-full rounded-lg border border-amber-300 px-2.5 py-1.5 text-xs bg-white"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
            >
              {busy ? "Đang lưu…" : "Lưu cấu hình"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CourtBlockModal({
  open,
  onClose,
  centerId,
  courts,
  defaultDate,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  centerId: string;
  courts: CourtOption[];
  defaultDate?: string;
  onChanged?: () => void;
}) {
  const [date, setDate] = useState(defaultDate || todayStr());
  const [courtId, setCourtId] = useState("");
  const [startHour, setStartHour] = useState(18);
  const [endHour, setEndHour] = useState(20);
  const [type, setType] = useState<CourtBlockType>("MAINTENANCE");
  const [reason, setReason] = useState("");
  const [blocks, setBlocks] = useState<CourtBlockItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !centerId) return;
    if (defaultDate) setDate(defaultDate);
    if (courts.length > 0 && !courtId) {
      setCourtId(getCourtId(courts[0]));
    }
    listCourtBlocks(centerId, date)
      .then((res) => setBlocks(res.items || []))
      .catch(() => setBlocks([]));
  }, [open, centerId, date, defaultDate, courts, courtId]);

  if (!open) return null;

  async function refreshBlocks() {
    const res = await listCourtBlocks(centerId, date);
    setBlocks(res.items || []);
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!courtId || endHour <= startHour) {
      toast.error("Chọn sân và khung giờ kết thúc lớn hơn bắt đầu");
      return;
    }
    setBusy(true);
    try {
      await createCourtBlock(centerId, {
        courtIds: [courtId],
        date,
        startMinute: startHour * 60,
        endMinute: endHour * 60,
        type,
        reason: reason.trim(),
      });
      toast.success("Đã khóa khung giờ sân");
      setReason("");
      await refreshBlocks();
      onChanged?.();
    } catch (err) {
      toast.error(extractApiError(err, "Không thể tạo khóa sân"));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(blockId: string) {
    try {
      await cancelCourtBlock(centerId, blockId);
      toast.success("Đã gỡ khóa sân");
      await refreshBlocks();
      onChanged?.();
    } catch (err) {
      toast.error(extractApiError(err, "Không thể gỡ khóa"));
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="block-modal-title"
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 max-h-[90vh] overflow-y-auto space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2 id="block-modal-title" className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Wrench size={18} className="text-amber-600" />
            <span>Khóa sân bảo trì / Sự kiện nội bộ</span>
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

        <form onSubmit={handleCreate} className="space-y-3 border-b border-slate-100 pb-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="block-date" className="block text-xs font-semibold text-slate-700 mb-1">
                Ngày
              </label>
              <input
                id="block-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="block-type" className="block text-xs font-semibold text-slate-700 mb-1">
                Loại khóa
              </label>
              <select
                id="block-type"
                value={type}
                onChange={(e) => setType(e.target.value as CourtBlockType)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="MAINTENANCE">Bảo trì (MAINTENANCE)</option>
                <option value="INTERNAL_EVENT">Sự kiện nội bộ</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="block-court" className="block text-xs font-semibold text-slate-700 mb-1">
                Sân
              </label>
              <select
                id="block-court"
                value={courtId}
                onChange={(e) => setCourtId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                {courts.map((c) => {
                  const id = getCourtId(c);
                  return (
                    <option key={id} value={id}>
                      {c.name || id}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label htmlFor="block-start" className="block text-xs font-semibold text-slate-700 mb-1">
                Từ giờ
              </label>
              <input
                id="block-start"
                type="number"
                min={5}
                max={23}
                value={startHour}
                onChange={(e) => setStartHour(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="block-end" className="block text-xs font-semibold text-slate-700 mb-1">
                Đến giờ
              </label>
              <input
                id="block-end"
                type="number"
                min={6}
                max={24}
                value={endHour}
                onChange={(e) => setEndHour(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="block-reason" className="block text-xs font-semibold text-slate-700 mb-1">
              Lý do khóa sân
            </label>
            <input
              id="block-reason"
              type="text"
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="VD: Thay bóng đèn LED / Giải giao lưu nội bộ"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer"
            >
              {busy ? "Đang khóa…" : "Khóa khung giờ"}
            </button>
          </div>
        </form>

        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase text-slate-500">
            Lịch khóa ngày {date}
          </h3>
          {blocks.length === 0 ? (
            <p className="text-xs text-slate-500">Chưa có lịch khóa nào.</p>
          ) : (
            <ul className="space-y-2">
              {blocks.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-800">
                      {b.courtName} · {b.type}
                    </p>
                    <p className="text-slate-500">{b.reason}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemove(b.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 size={12} />
                    <span>Gỡ</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function BookingActionControls({
  bill,
  userRole,
  onUpdated,
}: {
  bill: {
    bookingId: string;
    bookingStatus: string;
    paymentStatus?: string;
    bookDate?: string;
    courtBookingDetails?: Array<{
      courtId: string;
      courtName?: string;
      timeslots: number[];
    }>;
  };
  userRole?: string;
  onUpdated?: () => void;
}) {
  const manager = isManagerOrSuper(userRole);
  const status = (bill.bookingStatus || "").toLowerCase();
  const [checkInNote, setCheckInNote] = useState("");
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [forceCancelMode, setForceCancelMode] = useState(false);
  const [forceReason, setForceReason] = useState("");
  const [rescheduleMode, setRescheduleMode] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState(
    bill.bookDate ? bill.bookDate.slice(0, 10) : todayStr(),
  );
  const [rescheduleHour, setRescheduleHour] = useState(19);
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [busy, setBusy] = useState(false);

  const canActCounter =
    userRole === ROLES.STAFF || isManagerOrSuper(userRole);
  if (!canActCounter) return null;

  async function runAction(fn: () => Promise<unknown>, okMsg: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(okMsg);
      onUpdated?.();
    } catch (err) {
      toast.error(extractApiError(err, "Thao tác thất bại"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-slate-200 pt-4 mt-4 space-y-3">
      <h3 className="text-xs font-bold uppercase text-slate-500 flex items-center gap-1.5">
        <ShieldAlert size={14} className="text-emerald-600" />
        <span>Nghiệp vụ vận hành quầy</span>
      </h3>

      {status === "waiting_approval" && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(
                () => approveBookingPayment(bill.bookingId),
                "Đã duyệt bill & xác nhận PAID",
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
          >
            <CheckCircle2 size={14} />
            <span>Duyệt thanh toán (PAID)</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setRejectMode((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 cursor-pointer"
          >
            <Ban size={14} />
            <span>Từ chối bill</span>
          </button>
        </div>
      )}

      {rejectMode && status === "waiting_approval" && (
        <div className="flex gap-2">
          <input
            type="text"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Nhập lý do từ chối bill…"
            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <button
            type="button"
            disabled={busy || rejectReason.trim().length < 3}
            onClick={() =>
              void runAction(
                () =>
                  rejectBookingPayment(bill.bookingId, rejectReason.trim()),
                "Đã từ chối bill và giải phóng sân",
              )
            }
            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
          >
            Xác nhận từ chối
          </button>
        </div>
      )}

      {status === "confirmed" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={checkInNote}
              onChange={(e) => setCheckInNote(e.target.value)}
              placeholder="Ghi chú check-in (VD: Khách nhận pass ngoài)…"
              className="flex-1 min-w-[180px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => checkInBooking(bill.bookingId, checkInNote),
                  "Check-in thành công",
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
            >
              <UserCheck size={14} />
              <span>Check-in</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => markBookingNoShow(bill.bookingId),
                  "Đã đánh dấu NO_SHOW & mở lại sân",
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 cursor-pointer"
            >
              <UserX size={14} />
              <span>NO_SHOW</span>
            </button>
          </div>
        </div>
      )}

        {(status === "confirmed" || status === "checked_in") &&
          bill.paymentStatus === "PAID" && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => completeBooking(bill.bookingId),
                  "Đã chốt hoàn thành ca chơi (COMPLETED)",
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 cursor-pointer"
            >
              <CheckCircle2 size={14} />
              <span>Đã chơi xong</span>
            </button>
          )}

        {(status === "confirmed" || status === "checked_in") &&
          bill.paymentStatus === "UNPAID" && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(
                () => approveBookingPayment(bill.bookingId),
                "Đã xác nhận thu tiền (PAID)",
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
          >
            <CreditCard size={14} />
            <span>Xác nhận thu tiền (PAID)</span>
          </button>
        )}

      {manager &&
        (status === "confirmed" ||
          status === "waiting_approval" ||
          status === "checked_in") && (
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap gap-2">
              {status !== "checked_in" && (
                <button
                  type="button"
                  onClick={() => setRescheduleMode((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  <CalendarClock size={14} />
                  <span>Đổi giờ / Đổi sân (Reschedule)</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setForceCancelMode((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-50 cursor-pointer"
              >
                <Ban size={14} />
                <span>Force Cancel (Ngoại lệ)</span>
              </button>
            </div>

            {rescheduleMode && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  />
                  <input
                    type="number"
                    min={5}
                    max={23}
                    value={rescheduleHour}
                    onChange={(e) => setRescheduleHour(Number(e.target.value))}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  />
                </div>
                <input
                  type="text"
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  placeholder="Lý do đổi lịch (VD: Sân 1 dột mái)…"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                />
                <button
                  type="button"
                  disabled={
                    busy ||
                    rescheduleReason.trim().length < 3 ||
                    !bill.courtBookingDetails?.[0]?.courtId
                  }
                  onClick={() =>
                    void runAction(
                      () =>
                        rescheduleBooking(bill.bookingId, {
                          date: rescheduleDate,
                          selections: [
                            {
                              courtId: bill.courtBookingDetails![0].courtId,
                              slots: [rescheduleHour * 60],
                            },
                          ],
                          reason: rescheduleReason.trim(),
                        }),
                      "Đã dời lịch thành công",
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  Xác nhận đổi lịch
                </button>
              </div>
            )}

            {forceCancelMode && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={forceReason}
                  onChange={(e) => setForceReason(e.target.value)}
                  placeholder="Lý do hủy ngoại lệ…"
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={busy || forceReason.trim().length < 3}
                  onClick={() =>
                    void runAction(
                      () =>
                        forceCancelBooking(bill.bookingId, forceReason.trim()),
                      "Đã Force Cancel & giải phóng slot",
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Xác nhận Force Cancel
                </button>
              </div>
            )}
          </div>
        )}
    </div>
  );
}
