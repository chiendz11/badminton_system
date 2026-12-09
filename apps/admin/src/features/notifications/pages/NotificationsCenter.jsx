import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  AlertTriangle,
  Bell,
  Building2,
  Check,
  CheckCheck,
  Inbox,
  Megaphone,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  announceNotificationsChanged,
  deleteNotification,
  deleteReadNotifications,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  sendBroadcastNotification,
  sendUrgentNotification,
} from "../../../shared/api/notifications.js";
import {
  createDraftKey,
  formatApiError,
  formatDateTime,
  priorityMeta,
  timeAgo,
  todayInHcm,
} from "../../../shared/notifications/notificationFormat.js";
import { useNotificationStream } from "../../../shared/notifications/useNotificationStream.js";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { getAllCentersGQL } from "../../centers/api/center_service/graphql/center.api.js";

const ACTION_OPTIONS = [
  {
    value: "NOTICE_ONLY",
    label: "Thông báo cho khách",
    hint: "Nhắc thay đổi vận hành / thời tiết, không hoàn tiền tự động.",
  },
  {
    value: "RELOCATE",
    label: "Hỗ trợ dời sân / đổi giờ",
    hint: "Thông báo khách liên hệ quầy để sắp xếp lại khung giờ chơi.",
  },
  {
    value: "REFUND_PENDING",
    label: "Đang xử lý hoàn tiền",
    hint: "Áp dụng khi cơ sở đóng cửa đột xuất và cần hoàn tiền vé.",
  },
];

const AUDIENCE_OPTIONS = [
  {
    value: "ALL",
    label: "Toàn hệ thống",
    hint: "Tất cả người chơi và quản lý sân đang hoạt động.",
  },
  {
    value: "PLAYERS",
    label: "Người chơi",
    hint: "Chỉ gửi tới tài khoản khách hàng (role user).",
  },
  {
    value: "MANAGERS",
    label: "Chủ / Quản lý sân",
    hint: "Chỉ gửi tới tài khoản center_manager.",
  },
];

const PRIORITY_OPTIONS = [
  { value: "NORMAL", label: "Thông thường" },
  { value: "HIGH", label: "Quan trọng" },
  { value: "URGENT", label: "Khẩn cấp (kèm Email SMTP)" },
];

const fieldClass =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-50";

function PreviewPanel({ badge, title, message, footer }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Xem trước nội dung gửi
        </span>
        {badge}
      </div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-2">
        <p className="text-sm font-bold text-slate-900 break-words">
          {title?.trim() || "Tiêu đề thông báo sẽ hiển thị tại đây"}
        </p>
        <p className="text-sm text-slate-600 whitespace-pre-wrap break-words">
          {message?.trim() || "Nội dung chi tiết gửi tới người nhận."}
        </p>
        {footer}
      </div>
    </div>
  );
}

function UrgentAlertForm() {
  const [centers, setCenters] = useState([]);
  const [loadingCenters, setLoadingCenters] = useState(true);
  const [manualCenter, setManualCenter] = useState(false);
  const [form, setForm] = useState({
    centerId: "",
    date: todayInHcm(),
    actionRequired: "NOTICE_ONLY",
    title: "",
    message: "",
  });
  const [idempotencyKey, setIdempotencyKey] = useState(() => createDraftKey());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    let active = true;
    setLoadingCenters(true);
    getAllCentersGQL()
      .then((list) => {
        if (!active) return;
        const normalized = Array.isArray(list) ? list : [];
        setCenters(normalized);
        if (normalized.length > 0) {
          setForm((prev) => ({
            ...prev,
            centerId: prev.centerId || normalized[0].centerId || "",
          }));
          setManualCenter(false);
        } else {
          setManualCenter(true);
        }
      })
      .catch(() => {
        if (active) setManualCenter(true);
      })
      .finally(() => {
        if (active) setLoadingCenters(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setIdempotencyKey(createDraftKey());
    setError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    setResult(null);
    try {
      const response = await sendUrgentNotification(
        {
          centerId: form.centerId.trim(),
          date: form.date,
          actionRequired: form.actionRequired,
          title: form.title.trim(),
          message: form.message.trim(),
        },
        idempotencyKey,
      );
      setResult(response);
      setIdempotencyKey(createDraftKey());
      setForm((prev) => ({ ...prev, title: "", message: "" }));
      announceNotificationsChanged();
    } catch (err) {
      setError(
        formatApiError(
          err,
          "Không gửi được cảnh báo khẩn, vui lòng kiểm tra lại thông tin.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCenter = centers.find((c) => c.centerId === form.centerId);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <AlertTriangle size={20} aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Gửi cảnh báo khẩn cho khách đặt sân
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hệ thống đẩy realtime in-app và gửi email SMTP tới các khách có
              lịch đặt trong ngày đã chọn.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            {error}
          </div>
        )}

        {result && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 space-y-1"
          >
            <p className="font-semibold">Đã phát cảnh báo khẩn thành công.</p>
            <p className="text-xs text-emerald-800">
              Mã chiến dịch: <code>{result.urgentId}</code> · Số lượt đặt bị ảnh
              hưởng: <strong>{result.impactedBookingsCount}</strong> · Trạng thái:{" "}
              <strong>{result.status}</strong>
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="urgent-center"
                className="text-xs font-semibold text-slate-700"
              >
                Cơ sở áp dụng
              </label>
              {centers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setManualCenter((v) => !v)}
                  className="text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer"
                >
                  {manualCenter ? "Chọn từ danh sách" : "Nhập UUID thủ công"}
                </button>
              )}
            </div>
            {!manualCenter && centers.length > 0 ? (
              <select
                id="urgent-center"
                value={form.centerId}
                onChange={(e) => updateField("centerId", e.target.value)}
                required
                disabled={submitting || loadingCenters}
                className={fieldClass}
              >
                {centers.map((center) => (
                  <option key={center.centerId} value={center.centerId}>
                    {center.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="urgent-center"
                type="text"
                value={form.centerId}
                onChange={(e) => updateField("centerId", e.target.value)}
                placeholder="UUID cơ sở (vd: 11111111-...)"
                required
                disabled={submitting}
                className={fieldClass}
              />
            )}
          </div>

          <div>
            <label
              htmlFor="urgent-date"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Ngày áp dụng (YYYY-MM-DD)
            </label>
            <input
              id="urgent-date"
              type="date"
              value={form.date}
              onChange={(e) => updateField("date", e.target.value)}
              required
              disabled={submitting}
              className={fieldClass}
            />
          </div>
        </div>

        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-2">
            Hướng dẫn xử lý kèm theo
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {ACTION_OPTIONS.map((option) => {
              const checked = form.actionRequired === option.value;
              return (
                <label
                  key={option.value}
                  className={`rounded-xl border p-3 cursor-pointer transition-all ${
                    checked
                      ? "border-rose-500 bg-rose-50/60 ring-1 ring-rose-500"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="actionRequired"
                    value={option.value}
                    checked={checked}
                    onChange={(e) =>
                      updateField("actionRequired", e.target.value)
                    }
                    className="sr-only"
                  />
                  <p className="text-xs font-bold text-slate-900">
                    {option.label}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {option.hint}
                  </p>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="urgent-title"
              className="text-xs font-semibold text-slate-700"
            >
              Tiêu đề cảnh báo
            </label>
            <span className="text-[11px] text-slate-400">
              {form.title.length}/200
            </span>
          </div>
          <input
            id="urgent-title"
            type="text"
            value={form.title}
            onChange={(e) => updateField("title", e.target.value)}
            maxLength={200}
            required
            placeholder="Ví dụ: Tạm ngưng sân 1-3 do sự cố điện"
            disabled={submitting}
            className={fieldClass}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="urgent-message"
              className="text-xs font-semibold text-slate-700"
            >
              Nội dung thông báo
            </label>
            <span className="text-[11px] text-slate-400">
              {form.message.length}/2000
            </span>
          </div>
          <textarea
            id="urgent-message"
            rows={4}
            value={form.message}
            onChange={(e) => updateField("message", e.target.value)}
            maxLength={2000}
            required
            placeholder="Mô tả rõ lý do, khung giờ bị ảnh hưởng và hướng dẫn liên hệ cho khách..."
            disabled={submitting}
            className={fieldClass}
          />
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-[11px] text-slate-400">
            Idempotency-Key: <code>{idempotencyKey.slice(0, 12)}…</code>
          </span>
          <button
            type="submit"
            disabled={
              submitting ||
              !form.centerId.trim() ||
              !form.title.trim() ||
              !form.message.trim()
            }
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
          >
            <Send size={15} aria-hidden="true" />
            <span>{submitting ? "Đang phát cảnh báo…" : "Gửi cảnh báo khẩn"}</span>
          </button>
        </div>
      </form>

      <div className="lg:col-span-5 space-y-4">
        <PreviewPanel
          badge={
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
              KHẨN CẤP · IN-APP + EMAIL
            </span>
          }
          title={form.title}
          message={form.message}
          footer={
            <div className="pt-2 border-t border-slate-200/70 flex flex-wrap gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Building2 size={12} aria-hidden="true" />
                {selectedCenter?.name || form.centerId || "Chưa chọn cơ sở"}
              </span>
              <span>Ngày: {form.date}</span>
            </div>
          }
        />

        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Nguyên tắc vận hành an toàn
          </h3>
          <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4">
            <li>Chỉ quản lý cơ sở hoặc Super Admin được phát cảnh báo của cơ sở đó.</li>
            <li>Hệ thống tự tra danh sách khách có lịch đặt trong ngày từ Booking Core.</li>
            <li>Mọi thông báo mức URGENT tự động xếp hàng gửi email qua SMTP/Mailpit.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function BroadcastForm() {
  const [form, setForm] = useState({
    targetAudience: "ALL",
    priority: "NORMAL",
    title: "",
    message: "",
  });
  const [confirmed, setConfirmed] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createDraftKey());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const needsConfirmation =
    form.priority === "URGENT" || form.targetAudience === "ALL";

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setIdempotencyKey(createDraftKey());
    setError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting || (needsConfirmation && !confirmed)) return;
    setSubmitting(true);
    setError("");
    setResult(null);
    try {
      const response = await sendBroadcastNotification(
        {
          targetAudience: form.targetAudience,
          priority: form.priority,
          title: form.title.trim(),
          message: form.message.trim(),
        },
        idempotencyKey,
      );
      setResult(response);
      setConfirmed(false);
      setIdempotencyKey(createDraftKey());
      setForm((prev) => ({ ...prev, title: "", message: "" }));
      announceNotificationsChanged();
    } catch (err) {
      setError(
        formatApiError(
          err,
          "Không gửi được thông báo diện rộng, vui lòng thử lại.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const meta = priorityMeta(form.priority);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Megaphone size={20} aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Phát thông báo toàn hệ thống (Super Admin)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Đẩy thông báo diện rộng qua RabbitMQ tới tập người chơi, quản lý
              cơ sở hoặc toàn bộ người dùng.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            {error}
          </div>
        )}

        {result && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 space-y-1"
          >
            <p className="font-semibold">
              Đã đưa thông báo diện rộng vào hàng đợi phát hành.
            </p>
            <p className="text-xs text-emerald-800">
              Mã chiến dịch: <code>{result.broadcastId}</code> · Số người nhận dự
              kiến: <strong>{result.recipientCount}</strong> · Trạng thái:{" "}
              <strong>{result.status}</strong>
            </p>
          </div>
        )}

        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-2">
            Đối tượng nhận thông báo
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {AUDIENCE_OPTIONS.map((option) => {
              const checked = form.targetAudience === option.value;
              return (
                <label
                  key={option.value}
                  className={`rounded-xl border p-3 cursor-pointer transition-all ${
                    checked
                      ? "border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="targetAudience"
                    value={option.value}
                    checked={checked}
                    onChange={(e) =>
                      updateField("targetAudience", e.target.value)
                    }
                    className="sr-only"
                  />
                  <p className="text-xs font-bold text-slate-900">
                    {option.label}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {option.hint}
                  </p>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <label
            htmlFor="broadcast-priority"
            className="block text-xs font-semibold text-slate-700 mb-1.5"
          >
            Mức độ ưu tiên
          </label>
          <select
            id="broadcast-priority"
            value={form.priority}
            onChange={(e) => updateField("priority", e.target.value)}
            disabled={submitting}
            className={fieldClass}
          >
            {PRIORITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="broadcast-title"
              className="text-xs font-semibold text-slate-700"
            >
              Tiêu đề thông báo
            </label>
            <span className="text-[11px] text-slate-400">
              {form.title.length}/200
            </span>
          </div>
          <input
            id="broadcast-title"
            type="text"
            value={form.title}
            onChange={(e) => updateField("title", e.target.value)}
            maxLength={200}
            required
            placeholder="Ví dụ: Bảo trì định kỳ hệ thống từ 01:00 - 02:00"
            disabled={submitting}
            className={fieldClass}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="broadcast-message"
              className="text-xs font-semibold text-slate-700"
            >
              Nội dung thông báo
            </label>
            <span className="text-[11px] text-slate-400">
              {form.message.length}/2000
            </span>
          </div>
          <textarea
            id="broadcast-message"
            rows={4}
            value={form.message}
            onChange={(e) => updateField("message", e.target.value)}
            maxLength={2000}
            required
            placeholder="Nhập nội dung chính thức gửi tới người dùng..."
            disabled={submitting}
            className={fieldClass}
          />
        </div>

        {needsConfirmation && (
          <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-amber-400 text-emerald-600 focus:ring-emerald-500"
            />
            <span>
              Tôi xác nhận nội dung này sẽ phát tới{" "}
              <strong>
                {
                  AUDIENCE_OPTIONS.find(
                    (opt) => opt.value === form.targetAudience,
                  )?.label
                }
              </strong>
              {form.priority === "URGENT"
                ? " với mức KHẨN CẤP (kèm gửi Email)"
                : ""}
              .
            </span>
          </label>
        )}

        <div className="flex items-center justify-between pt-2">
          <span className="text-[11px] text-slate-400">
            Idempotency-Key: <code>{idempotencyKey.slice(0, 12)}…</code>
          </span>
          <button
            type="submit"
            disabled={
              submitting ||
              !form.title.trim() ||
              !form.message.trim() ||
              (needsConfirmation && !confirmed)
            }
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            <Send size={15} aria-hidden="true" />
            <span>
              {submitting ? "Đang gửi chiến dịch…" : "Phát thông báo diện rộng"}
            </span>
          </button>
        </div>
      </form>

      <div className="lg:col-span-5 space-y-4">
        <PreviewPanel
          badge={
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${meta.pillClass}`}
            >
              {meta.label}
            </span>
          }
          title={form.title}
          message={form.message}
          footer={
            <div className="pt-2 border-t border-slate-200/70 text-[11px] text-slate-500">
              Đối tượng:{" "}
              <strong>
                {
                  AUDIENCE_OPTIONS.find(
                    (opt) => opt.value === form.targetAudience,
                  )?.label
                }
              </strong>
            </div>
          }
        />

        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Lưu ý phân phối
          </h3>
          <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4">
            <li>Chỉ Super Admin mới được phép phát thông báo diện rộng.</li>
            <li>Thông báo chạy qua hàng đợi RabbitMQ kèm chống trùng lặp.</li>
            <li>Khuyến nghị chọn mức Thông thường/Quan trọng cho tin bảo trì định kỳ.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function NotificationsCenter() {
  const { admin } = useContext(SessionContext) || {};
  const isSuperAdmin = admin?.role === "super_admin";

  const [tab, setTab] = useState("inbox");
  const [filterUnread, setFilterUnread] = useState(false);
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [counts, setCounts] = useState({
    unreadCount: 0,
    urgentUnreadCount: 0,
  });
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    if (tab === "broadcast" && !isSuperAdmin) setTab("inbox");
  }, [tab, isSuperAdmin]);

  const loadInbox = useCallback(async () => {
    setLoadingList(true);
    setError("");
    try {
      const [page, summary] = await Promise.all([
        listNotifications({
          unread: filterUnread ? true : undefined,
          limit: 20,
        }),
        getUnreadCount(),
      ]);
      setItems(Array.isArray(page?.items) ? page.items : []);
      setNextCursor(page?.nextCursor ?? null);
      setCounts({
        unreadCount: summary?.unreadCount ?? 0,
        urgentUnreadCount: summary?.urgentUnreadCount ?? 0,
      });
    } catch (err) {
      setError(formatApiError(err, "Không tải được danh sách thông báo."));
    } finally {
      setLoadingList(false);
    }
  }, [filterUnread]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const { connected } = useNotificationStream({
    enabled: Boolean(admin),
    onCreated: ({ notification, unreadCount, urgentUnreadCount }) => {
      setCounts({ unreadCount, urgentUnreadCount });
      setItems((prev) => {
        if (prev.some((item) => item.id === notification.id)) return prev;
        return [notification, ...prev];
      });
    },
    onReadState: ({ unreadCount, urgentUnreadCount, all, notificationIds }) => {
      setCounts({ unreadCount, urgentUnreadCount });
      setItems((prev) => {
        const now = new Date().toISOString();
        const updated = prev.map((item) =>
          all || notificationIds?.includes(item.id)
            ? { ...item, readAt: item.readAt || now }
            : item,
        );
        return filterUnread ? updated.filter((item) => !item.readAt) : updated;
      });
    },
    onDeleted: ({ ids }) => {
      setItems((prev) => prev.filter((item) => !ids.includes(item.id)));
      void getUnreadCount()
        .then((summary) =>
          setCounts({
            unreadCount: summary?.unreadCount ?? 0,
            urgentUnreadCount: summary?.urgentUnreadCount ?? 0,
          }),
        )
        .catch(() => {});
    },
  });

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listNotifications({
        unread: filterUnread ? true : undefined,
        cursor: nextCursor,
        limit: 20,
      });
      const more = Array.isArray(page?.items) ? page.items : [];
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...more.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(page?.nextCursor ?? null);
    } catch (err) {
      setError(formatApiError(err, "Không tải thêm được thông báo."));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleMarkRead = async (item) => {
    if (busyAction || item.readAt) return;
    setBusyAction(true);
    setError("");
    try {
      await markNotificationRead(item.id);
      const now = new Date().toISOString();
      setItems((prev) => {
        const updated = prev.map((entry) =>
          entry.id === item.id ? { ...entry, readAt: now } : entry,
        );
        return filterUnread ? updated.filter((entry) => !entry.readAt) : updated;
      });
      setCounts((prev) => ({
        unreadCount: Math.max(0, prev.unreadCount - 1),
        urgentUnreadCount:
          item.priority === "URGENT"
            ? Math.max(0, prev.urgentUnreadCount - 1)
            : prev.urgentUnreadCount,
      }));
      announceNotificationsChanged();
    } catch (err) {
      setError(formatApiError(err, "Không đánh dấu đã đọc được."));
    } finally {
      setBusyAction(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setError("");
    setFeedback("");
    try {
      await markAllNotificationsRead();
      const now = new Date().toISOString();
      setItems((prev) =>
        filterUnread ? [] : prev.map((entry) => ({ ...entry, readAt: entry.readAt || now })),
      );
      setCounts({ unreadCount: 0, urgentUnreadCount: 0 });
      setFeedback("Đã đánh dấu tất cả thông báo là đã đọc.");
      announceNotificationsChanged();
    } catch (err) {
      setError(formatApiError(err, "Không đánh dấu đã đọc tất cả được."));
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteOne = async (item) => {
    if (busyAction) return;
    setBusyAction(true);
    setError("");
    try {
      await deleteNotification(item.id);
      setItems((prev) => prev.filter((entry) => entry.id !== item.id));
      if (!item.readAt) {
        setCounts((prev) => ({
          unreadCount: Math.max(0, prev.unreadCount - 1),
          urgentUnreadCount:
            item.priority === "URGENT"
              ? Math.max(0, prev.urgentUnreadCount - 1)
              : prev.urgentUnreadCount,
        }));
      }
      announceNotificationsChanged();
    } catch (err) {
      setError(formatApiError(err, "Không xoá được thông báo."));
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteAllRead = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setError("");
    setFeedback("");
    try {
      const res = await deleteReadNotifications();
      setItems((prev) => prev.filter((entry) => !entry.readAt));
      setFeedback(`Đã xoá ${res?.deletedCount ?? 0} thông báo đã đọc.`);
      announceNotificationsChanged();
    } catch (err) {
      setError(formatApiError(err, "Không xoá được các thông báo đã đọc."));
    } finally {
      setBusyAction(false);
    }
  };

  const tabs = useMemo(() => {
    const base = [
      { id: "inbox", label: "Hộp thư đến", icon: Inbox },
      { id: "urgent", label: "Cảnh báo khẩn", icon: ShieldAlert },
    ];
    if (isSuperAdmin) {
      base.push({ id: "broadcast", label: "Phát diện rộng", icon: Megaphone });
    }
    return base;
  }, [isSuperAdmin]);

  return (
    <main className="min-h-screen bg-slate-50/70">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
        {/* Top summary header */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Trung tâm Thông báo
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                  connected
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-amber-50 text-amber-800 border-amber-200"
                }`}
              >
                <Radio
                  size={12}
                  className={connected ? "animate-pulse" : ""}
                  aria-hidden="true"
                />
                {connected ? "Trực tuyến" : "Đồng bộ định kỳ"}
              </span>
            </div>
            <p className="text-sm text-slate-500">
              Theo dõi hộp thư vận hành, phát cảnh báo khẩn theo cơ sở và thông
              báo toàn hệ thống.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-2 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                Chưa đọc
              </p>
              <p className="text-lg font-bold text-emerald-900">
                {counts.unreadCount}
              </p>
            </div>
            <div className="rounded-xl border border-rose-100 bg-rose-50/60 px-4 py-2 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-700">
                Khẩn cấp
              </p>
              <p className="text-lg font-bold text-rose-900">
                {counts.urgentUnreadCount}
              </p>
            </div>
          </div>
        </section>

        {/* Segmented Tabs */}
        <div
          role="tablist"
          aria-label="Chức năng thông báo"
          className="inline-flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm"
        >
          {tabs.map((entry) => {
            const Icon = entry.icon;
            const active = tab === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(entry.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{entry.label}</span>
              </button>
            );
          })}
        </div>

        {/* Inbox Tab */}
        {tab === "inbox" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFilterUnread(false)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    !filterUnread
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setFilterUnread(true)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    filterUnread
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Chưa đọc
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadInbox()}
                  disabled={loadingList || busyAction}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>Làm mới</span>
                </button>
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  disabled={busyAction || counts.unreadCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCheck size={14} aria-hidden="true" />
                  <span>Đánh dấu đã đọc tất cả</span>
                </button>
                <button
                  type="button"
                  onClick={handleDeleteAllRead}
                  disabled={busyAction}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Xoá tất cả đã đọc</span>
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                {error}
              </div>
            )}

            {feedback && (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
              >
                {feedback}
              </div>
            )}

            {loadingList ? (
              <div className="space-y-3" aria-busy="true">
                <div className="h-24 rounded-2xl border border-slate-200 bg-white animate-pulse" />
                <div className="h-24 rounded-2xl border border-slate-200 bg-white animate-pulse" />
                <div className="h-24 rounded-2xl border border-slate-200 bg-white animate-pulse" />
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                <Bell
                  size={32}
                  className="mx-auto text-slate-300 mb-3"
                  aria-hidden="true"
                />
                <p className="text-base font-semibold text-slate-700">
                  {filterUnread
                    ? "Không có thông báo chưa đọc"
                    : "Hộp thư thông báo đang trống"}
                </p>
                <p className="text-sm text-slate-500 mt-1">
                  Các cập nhật mới từ hệ thống sẽ tự động hiển thị tại đây.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {items.map((item) => {
                  const meta = priorityMeta(item.priority);
                  const unread = !item.readAt;
                  return (
                    <article
                      key={item.id}
                      className={`rounded-2xl border bg-white p-4 sm:p-5 shadow-sm transition-colors border-l-4 ${
                        meta.accentBorder
                      } ${
                        unread
                          ? "border-emerald-200 bg-emerald-50/20"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${meta.pillClass}`}
                            >
                              {meta.label}
                            </span>
                            {unread && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                Chưa đọc
                              </span>
                            )}
                            <span
                              className="text-xs text-slate-400"
                              title={formatDateTime(item.createdAt)}
                            >
                              {timeAgo(item.createdAt)}
                            </span>
                          </div>
                          <h3 className="text-base font-bold text-slate-900">
                            {item.title}
                          </h3>
                          <p className="text-sm text-slate-600 whitespace-pre-wrap">
                            {item.message}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {unread && (
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(item)}
                              disabled={busyAction}
                              className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                            >
                              <Check size={13} aria-hidden="true" />
                              <span>Đánh dấu đã đọc</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteOne(item)}
                            disabled={busyAction}
                            aria-label={`Xoá ${item.title}`}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            <span>Xoá</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                {nextCursor && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => void loadMore()}
                      disabled={loadingMore}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      {loadingMore ? "Đang tải thêm…" : "Tải thêm thông báo"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Urgent Tab */}
        {tab === "urgent" && <UrgentAlertForm />}

        {/* Broadcast Tab (super_admin only) */}
        {tab === "broadcast" && isSuperAdmin && <BroadcastForm />}
      </div>
    </main>
  );
}
