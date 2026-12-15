import { useCallback, useContext, useEffect, useState } from "react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { getBookingHistory } from "../../booking/api/booking_service/rest/user.api.js";
import {
  REPORT_REASONS,
  createReview,
  describeContentError,
  listCenterReviews,
  newIdempotencyKey,
  reportReview,
} from "../api/content.api.js";
import "../../../shared/styles/content.css";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isBookingEligibleForReview(item, now = Date.now()) {
  const status = (item?.status || "").toLowerCase();
  if (status === "checked_in" || status === "completed") return true;
  if (status === "confirmed") {
    const paid = item?.paymentStatus === "PAID";
    const endRaw = item?.endsAt || item?.startsAt;
    const endMs = endRaw ? Date.parse(endRaw) : NaN;
    return paid && Number.isFinite(endMs) && now >= endMs;
  }
  return false;
}

const Stars = ({ value }) => (
  <span className="cr-stars" role="img" aria-label={`${value} trên 5 sao`}>
    {"★".repeat(Math.round(value))}
    {"☆".repeat(5 - Math.round(value))}
  </span>
);

function ReportForm({ review, onDone }) {
  const [reason, setReason] = useState("SPAM");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Một khóa cho mỗi form: bấm lại khi mạng chậm sẽ không tạo báo cáo trùng.
  const [key] = useState(newIdempotencyKey);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await reportReview(review.id, { reason, details }, key);
      onDone("Đã gửi báo cáo. Cảm ơn bạn, quản trị viên sẽ xem xét.");
    } catch (err) {
      setError(describeContentError(err, "Không gửi được báo cáo."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cr-form">
      <label>
        Lý do
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          {Object.entries(REPORT_REASONS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        Chi tiết (không bắt buộc)
        <textarea rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      {error && <div className="cr-note err" role="alert">{error}</div>}
      <div>
        <button type="button" className="cr-btn" disabled={busy} onClick={submit}>
          {busy ? "Đang gửi..." : "Gửi báo cáo"}
        </button>{" "}
        <button type="button" className="cr-link" onClick={() => onDone("")}>Hủy</button>
      </div>
    </div>
  );
}

/** Danh sách đánh giá + form đánh giá/báo cáo cho một trung tâm. */
export default function CenterReviews({ centerId }) {
  const { user } = useContext(SessionContext) || {};
  const [data, setData] = useState({ items: [], nextCursor: null, averageRating: null, reviewCount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reporting, setReporting] = useState(null);

  const [bookings, setBookings] = useState(null); // null = chưa tải
  const [bookingId, setBookingId] = useState("");
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [submitKey, setSubmitKey] = useState(newIdempotencyKey);

  const userId = user?.userId || user?._id;
  const canReview = Boolean(userId) && (!user.role || user.role === "user");
  // Chỉ gợi ý các booking đủ điều kiện đánh giá (check-in / hoàn thành / đã trả tiền & kết thúc ca).
  const reviewedBookingIds = new Set(
    data.items.filter((review) => review.userId === userId).map((review) => review.bookingId),
  );
  const reviewable = (bookings || []).filter(
    (item) =>
      isBookingEligibleForReview(item) &&
      !reviewedBookingIds.has(item.bookingId || item._id),
  );
  // Giữ lựa chọn nếu còn hợp lệ, nếu không chọn booking đầu tiên chưa được đánh giá.
  const selectedBookingId = reviewable.some((item) => (item.bookingId || item._id) === bookingId)
    ? bookingId
    : reviewable[0]?.bookingId || reviewable[0]?._id || "";
  const validCenter = UUID_PATTERN.test(centerId || "");

  const load = useCallback(async () => {
    if (!UUID_PATTERN.test(centerId || "")) return;
    setLoading(true);
    setError("");
    try {
      setData(await listCenterReviews(centerId, { limit: 5 }));
    } catch {
      setError("Không tải được đánh giá.");
    } finally {
      setLoading(false);
    }
  }, [centerId]);

  useEffect(() => {
    load();
  }, [load]);

  // Chỉ gợi ý các booking đủ điều kiện tại đúng trung tâm này.
  useEffect(() => {
    if (!canReview || !centerId) return undefined;
    let active = true;
    getBookingHistory(userId, { page: 1, limit: 50, centerId })
      .then((result) => {
        if (!active) return;
        const list = (result?.bookingHistory || []).filter(
          (item) => !item.centerId || item.centerId === centerId,
        );
        setBookings(list);
      })
      .catch(() => active && setBookings([]));
    return () => {
      active = false;
    };
  }, [canReview, centerId, userId]);

  const loadMore = async () => {
    try {
      const next = await listCenterReviews(centerId, { limit: 5, cursor: data.nextCursor });
      setData((prev) => ({ ...next, items: [...prev.items, ...next.items] }));
    } catch {
      setError("Không tải thêm được đánh giá.");
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError("");
    try {
      await createReview(centerId, { bookingId: selectedBookingId, stars: Number(stars), comment }, submitKey);
      setComment("");
      setSubmitKey(newIdempotencyKey());
      setNotice("Cảm ơn bạn đã đánh giá!");
      await load();
    } catch (err) {
      setFormError(describeContentError(err, "Không gửi được đánh giá."));
    } finally {
      setSubmitting(false);
    }
  };

  if (!validCenter) return null;

  return (
    <div className="modal-section" data-testid="center-reviews">
      <h3>Đánh giá từ khách hàng</h3>

      {data.reviewCount > 0 && data.averageRating !== null && (
        <div className="cr-summary">
          <span className="cr-score">{data.averageRating.toFixed(1)}</span>
          <div>
            <Stars value={data.averageRating} />
            <div className="cr-meta">{data.reviewCount} đánh giá</div>
          </div>
        </div>
      )}

      {notice && <div className="cr-note ok" role="status">{notice}</div>}

      {canReview && bookings !== null && (
        bookings.length === 0 ? (
          <div className="cr-note info">
            Bạn cần có lượt đặt sân đã xác nhận tại cơ sở này để viết đánh giá.
          </div>
        ) : reviewable.length === 0 ? (
          <div className="cr-note info">Bạn đã đánh giá tất cả các lượt đặt sân tại trung tâm này.</div>
        ) : (
          <form className="cr-form" onSubmit={submit} aria-label="Viết đánh giá">
            <label>
              Lượt đặt sân
              <select value={selectedBookingId} onChange={(e) => setBookingId(e.target.value)}>
                {reviewable.map((item) => {
                  const id = item.bookingId || item._id;
                  return (
                    <option key={id} value={id}>
                      {item.date || item.bookDate || ""} · Mã {String(id).slice(-6).toUpperCase()}
                    </option>
                  );
                })}
              </select>
            </label>
            <label>
              Số sao
              <select value={stars} onChange={(e) => setStars(e.target.value)}>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>{n} sao</option>
                ))}
              </select>
            </label>
            <label>
              Nhận xét
              <textarea rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
            {formError && <div className="cr-note err" role="alert">{formError}</div>}
            <div>
              <button type="submit" className="cr-btn" disabled={submitting || !selectedBookingId}>
                {submitting ? "Đang gửi..." : "Gửi đánh giá"}
              </button>
            </div>
          </form>
        )
      )}

      {loading && <p>Đang tải đánh giá...</p>}
      {error && <div className="cr-note err" role="alert">{error}</div>}
      {!loading && !error && data.items.length === 0 && <p>Chưa có đánh giá nào.</p>}

      {data.items.map((review) => (
        <div className="cr-item" key={review.id}>
          <Stars value={review.stars} />
          <span className="cr-meta">
            {" "}· {new Date(review.createdAt).toLocaleDateString("vi-VN")}
          </span>
          {review.comment && <p>{review.comment}</p>}
          {review.managerReply && (
            <div className="mt-2 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-900">
              <strong>Phản hồi từ chủ sân:</strong> {review.managerReply}
            </div>
          )}
          {userId && review.userId !== userId && reporting !== review.id && (
            <button type="button" className="cr-link" onClick={() => setReporting(review.id)}>
              Báo cáo
            </button>
          )}
          {reporting === review.id && (
            <ReportForm
              review={review}
              onDone={(message) => {
                setReporting(null);
                if (message) setNotice(message);
              }}
            />
          )}
        </div>
      ))}

      {data.nextCursor && (
        <button type="button" className="cr-btn" onClick={loadMore}>Xem thêm đánh giá</button>
      )}
    </div>
  );
}
