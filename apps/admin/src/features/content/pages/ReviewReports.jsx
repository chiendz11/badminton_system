import { useEffect, useState } from "react";
import RoleGate from "../../../shared/ui/RoleGate.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import { getAllCentersGQL } from "../../centers/api/center_service/graphql/center.api.js";
import {
  REPORT_REASONS,
  describeContentError,
  listCenterReviews,
  newIdempotencyKey,
  replyReview,
  reportReview,
} from "../api/content.api.js";
import { BTN_GHOST, BTN_PRIMARY, CARD_CLASS, formatDateTime, INPUT_CLASS, Notice, PAGE_CLASS, Stars } from "../ui/ContentCommon.jsx";

function ReportForm({ review, onDone }) {
  const [reason, setReason] = useState("SPAM");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [key] = useState(newIdempotencyKey); // một khóa/form: bấm lặp không tạo báo cáo trùng

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await reportReview(review.id, { reason, details }, key);
      onDone("Đã gửi báo cáo tới quản trị viên.");
    } catch (err) {
      setError(describeContentError(err, "Không gửi được báo cáo."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 grid gap-2 rounded-lg bg-gray-50 p-3">
      <label>
        Lý do báo cáo
        <select className={INPUT_CLASS} value={reason} onChange={(e) => setReason(e.target.value)}>
          {Object.entries(REPORT_REASONS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        Chi tiết (không bắt buộc)
        <textarea className={INPUT_CLASS} rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      <Notice kind="error">{error}</Notice>
      <div className="flex gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={submit}>
          {busy ? "Đang gửi…" : "Gửi báo cáo"}
        </button>
        <button type="button" className={BTN_GHOST} onClick={() => onDone("")}>Hủy</button>
      </div>
    </div>
  );
}

function ReplyForm({ review, onSaved, onCancel }) {
  const [reply, setReply] = useState(review.managerReply || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [key] = useState(newIdempotencyKey);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const updated = await replyReview(review.id, reply, key);
      onSaved(updated);
    } catch (err) {
      setError(describeContentError(err, "Không gửi được phản hồi."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 grid gap-2 rounded-lg bg-emerald-50/70 p-3">
      <label>
        Nội dung phản hồi công khai
        <textarea
          className={INPUT_CLASS}
          rows={2}
          maxLength={1000}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder="Cảm ơn bạn đã đặt sân và góp ý..."
        />
      </label>
      <Notice kind="error">{error}</Notice>
      <div className="flex gap-2">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={busy || reply.trim().length < 2}
          onClick={submit}
        >
          {busy ? "Đang lưu…" : "Lưu phản hồi"}
        </button>
        <button type="button" className={BTN_GHOST} onClick={onCancel}>
          Hủy
        </button>
      </div>
    </div>
  );
}

function Content() {
  const [centers, setCenters] = useState([]);
  const [centerId, setCenterId] = useState("");
  const [data, setData] = useState({ items: [], nextCursor: null, averageRating: null, reviewCount: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reporting, setReporting] = useState(null);
  const [replying, setReplying] = useState(null);

  useEffect(() => {
    getAllCentersGQL()
      .then((list) => {
        const options = (list || []).map((c) => ({ id: c.centerId || c._id || c.id, name: c.name }));
        setCenters(options);
        if (options.length === 1) setCenterId(options[0].id);
      })
      .catch(() => setError("Không tải được danh sách trung tâm."));
  }, []);

  useEffect(() => {
    if (!centerId) return undefined;
    let active = true;
    setLoading(true);
    setError("");
    listCenterReviews(centerId, { limit: 10 })
      .then((page) => active && setData(page))
      .catch((err) => active && setError(describeContentError(err, "Không tải được đánh giá.")))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [centerId]);

  const loadMore = async () => {
    try {
      const page = await listCenterReviews(centerId, { limit: 10, cursor: data.nextCursor });
      setData((prev) => ({ ...page, items: [...prev.items, ...page.items] }));
    } catch (err) {
      setError(describeContentError(err));
    }
  };

  return (
    <div className={PAGE_CLASS}>
      <h1 className="mb-1 text-2xl font-bold">Báo cáo đánh giá vi phạm</h1>
      <p className="mb-4 text-sm text-gray-600">
        Báo cáo bình luận spam, xúc phạm hoặc sai sự thật tại trung tâm của bạn. Quản trị viên sẽ xem xét và quyết định ẩn.
      </p>
      <Notice kind="error">{error}</Notice>
      <Notice kind="ok">{notice}</Notice>

      <label className="mb-4 block">
        Trung tâm
        <select className={INPUT_CLASS} value={centerId} onChange={(e) => { setCenterId(e.target.value); setReporting(null); }}>
          <option value="">— Chọn trung tâm —</option>
          {centers.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>

      {centerId && !loading && (
        <p className="mb-3 text-sm text-gray-700">
          {data.reviewCount} đánh giá
          {data.averageRating !== null && ` · điểm trung bình ${data.averageRating.toFixed(1)}`}
        </p>
      )}
      {loading && <p>Đang tải…</p>}
      {centerId && !loading && data.items.length === 0 && <p className="text-gray-600">Chưa có đánh giá nào.</p>}

      {data.items.map((review) => (
        <article key={review.id} className={CARD_CLASS}>
          <div className="flex items-center justify-between">
            <Stars value={review.stars} />
            <span className="text-xs text-gray-500">{formatDateTime(review.createdAt)}</span>
          </div>
          {review.comment && <p className="mt-1 whitespace-pre-wrap break-words">{review.comment}</p>}
          {review.managerReply && (
            <div className="mt-2 rounded-lg bg-emerald-50 p-2.5 text-sm text-emerald-900">
              <strong>Phản hồi của bạn:</strong> {review.managerReply}
            </div>
          )}
          {replying === review.id && (
            <ReplyForm
              review={review}
              onSaved={(updated) => {
                setReplying(null);
                setData((prev) => ({
                  ...prev,
                  items: prev.items.map((item) => (item.id === review.id ? updated : item)),
                }));
                setNotice("Đã lưu phản hồi đánh giá.");
              }}
              onCancel={() => setReplying(null)}
            />
          )}
          {reporting === review.id ? (
            <ReportForm
              review={review}
              onDone={(message) => {
                setReporting(null);
                if (message) setNotice(message);
              }}
            />
          ) : (
            <div className="mt-2 flex flex-wrap gap-4">
              <button
                type="button"
                className="text-sm text-emerald-700 underline"
                onClick={() => {
                  setReporting(null);
                  setReplying(review.id);
                }}
              >
                {review.managerReply ? "Sửa phản hồi" : "Phản hồi đánh giá"}
              </button>
              <button
                type="button"
                className="text-sm text-red-700 underline"
                onClick={() => {
                  setReplying(null);
                  setReporting(review.id);
                }}
              >
                Báo cáo vi phạm
              </button>
            </div>
          )}
        </article>
      ))}
      {data.nextCursor && <button type="button" className={BTN_GHOST} onClick={loadMore}>Xem thêm</button>}
    </div>
  );
}

export default function ReviewReports() {
  return (
    <RoleGate roles={[ROLES.CENTER_MANAGER]}>
      <Content />
    </RoleGate>
  );
}
