import { useCallback, useEffect, useState } from "react";
import RoleGate from "../../../shared/ui/RoleGate.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import { getAllCentersGQL } from "../../centers/api/center_service/graphql/center.api.js";
import { REPORT_REASONS, describeContentError, listAllReviews, listReviewReports, moderateReview } from "../api/content.api.js";
import { BTN_DANGER, BTN_GHOST, BTN_PRIMARY, CARD_CLASS, formatDateTime, INPUT_CLASS, Notice, PAGE_CLASS, Stars } from "../ui/ContentCommon.jsx";

const TABS = { reports: "Báo cáo chờ xử lý", hidden: "Đánh giá đã ẩn" };

function ReviewBody({ review, centerNameById }) {
  if (!review) return <p className="text-sm text-gray-500">Đánh giá không còn tồn tại.</p>;
  const centerLabel = centerNameById?.[review.centerId] || (review.centerId ? String(review.centerId).slice(0, 8) : "N/A");
  return (
    <div className="rounded-lg bg-gray-50 p-3">
      <Stars value={review.stars} />
      <span className="ml-2 text-xs text-gray-500">{formatDateTime(review.createdAt)} · {centerLabel}</span>
      {review.comment && <p className="mt-1 whitespace-pre-wrap break-words">{review.comment}</p>}
    </div>
  );
}

/** Ô lý do + nút hành động; moderation luôn bắt buộc lý do (lưu lịch sử kiểm duyệt). */
function ModerationActions({ reviewId, actions, onDone, onError }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const act = async (status) => {
    setBusy(true);
    try {
      await moderateReview(reviewId, { status, reason });
      onDone(status);
    } catch (err) {
      onError(describeContentError(err, "Không thực hiện được thao tác."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 grid gap-2">
      <label>
        Lý do kiểm duyệt (bắt buộc)
        <textarea className={INPUT_CLASS} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        {actions.map(({ status, label, danger }) => (
          <button key={status + label} type="button" className={danger ? BTN_DANGER : BTN_PRIMARY} disabled={busy || !reason.trim()} onClick={() => act(status)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Content() {
  const [tab, setTab] = useState("reports");
  const [items, setItems] = useState([]);
  const [centerNameById, setCenterNameById] = useState({});
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    getAllCentersGQL()
      .then((centers) => {
        if (!active || !Array.isArray(centers)) return;
        const map = {};
        for (const c of centers) {
          if (c?.centerId && c?.name) map[c.centerId] = c.name;
        }
        setCenterNameById(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fetchPage = useCallback(
    (cursor) =>
      tab === "reports"
        ? listReviewReports({ status: "PENDING", limit: 20, cursor })
        : listAllReviews({ status: "HIDDEN", limit: 20, cursor }),
    [tab],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchPage()
      .then((page) => {
        if (!active) return;
        setItems(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((err) => {
        if (!active) return;
        setItems([]);
        setError(describeContentError(err, "Không tải được danh sách."));
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [fetchPage]);

  const loadMore = async () => {
    try {
      const page = await fetchPage(nextCursor);
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setError(describeContentError(err));
    }
  };

  const done = (id, status) => {
    setItems((prev) => prev.filter((item) => (tab === "reports" ? item.reportId : item.id) !== id));
    setError("");
    setNotice(status === "HIDDEN" ? "Đã ẩn đánh giá." : tab === "reports" ? "Đã bác báo cáo, đánh giá được giữ nguyên." : "Đã khôi phục đánh giá.");
  };

  return (
    <div className={PAGE_CLASS}>
      <h1 className="mb-1 text-2xl font-bold">Kiểm duyệt đánh giá</h1>
      <p className="mb-4 text-sm text-gray-600">Xử lý báo cáo vi phạm từ quản lý trung tâm và người dùng; mọi quyết định đều lưu lý do.</p>

      <div role="tablist" className="mb-4 flex gap-2">
        {Object.entries(TABS).map(([key, label]) => (
          <button key={key} role="tab" type="button" aria-selected={tab === key} className={tab === key ? BTN_PRIMARY : BTN_GHOST} onClick={() => { setTab(key); setNotice(""); }}>
            {label}
          </button>
        ))}
      </div>

      <Notice kind="error">{error}</Notice>
      <Notice kind="ok">{notice}</Notice>
      {loading && <p>Đang tải…</p>}
      {!loading && !error && items.length === 0 && <p className="text-gray-600">Không có mục nào cần xử lý.</p>}

      {tab === "reports" &&
        items.map((report) => (
          <article key={report.reportId} className={CARD_CLASS}>
            <p className="mb-2 text-sm">
              <strong>{REPORT_REASONS[report.reason] || report.reason}</strong>
              {report.details ? ` — ${report.details}` : ""}
              <span className="text-gray-500"> · {formatDateTime(report.createdAt)}</span>
            </p>
            <ReviewBody review={report.review} centerNameById={centerNameById} />
            <ModerationActions
              reviewId={report.reviewId}
              onError={setError}
              onDone={(status) => done(report.reportId, status)}
              actions={[
                { status: "HIDDEN", label: "Ẩn đánh giá", danger: true },
                { status: "PUBLISHED", label: "Bác báo cáo" },
              ]}
            />
          </article>
        ))}

      {tab === "hidden" &&
        items.map((review) => (
          <article key={review.id} className={CARD_CLASS}>
            <ReviewBody review={review} centerNameById={centerNameById} />
            <ModerationActions
              reviewId={review.id}
              onError={setError}
              onDone={(status) => done(review.id, status)}
              actions={[{ status: "PUBLISHED", label: "Khôi phục" }]}
            />
          </article>
        ))}

      {nextCursor && <button type="button" className={BTN_GHOST} onClick={loadMore}>Xem thêm</button>}
    </div>
  );
}

export default function ReviewModeration() {
  return (
    <RoleGate roles={[ROLES.SUPER_ADMIN]}>
      <Content />
    </RoleGate>
  );
}
