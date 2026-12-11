import { useCallback, useEffect, useState } from "react";
import RoleGate from "../../../shared/ui/RoleGate.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import { NEWS_STATUS_LABELS, describeContentError, listNews, publishNews, safeExternalUrl } from "../api/content.api.js";
import { BTN_DANGER, BTN_GHOST, BTN_PRIMARY, CARD_CLASS, formatDateTime, INPUT_CLASS, Notice, PAGE_CLASS, StatusBadge } from "../ui/ContentCommon.jsx";

const TABS = ["PENDING_REVIEW", "PUBLISHED", "REJECTED", "ARCHIVED"];

function NewsItem({ news, onChanged, onError }) {
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const act = async (status, why) => {
    setBusy(true);
    try {
      await publishNews(news.id, { status, reason: why });
      onChanged(news.id, status);
    } catch (err) {
      onError(describeContentError(err, "Không thực hiện được thao tác."));
    } finally {
      setBusy(false);
    }
  };

  const link = safeExternalUrl(news.sourceUrl);
  return (
    <article className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold">{news.title}</h3>
        <StatusBadge status={news.status} />
      </div>
      <p className="mt-1 text-sm text-gray-700">{news.summary}</p>
      {news.body && (
        <details className="mt-1">
          <summary className="cursor-pointer text-sm text-emerald-700">Xem nội dung</summary>
          <p className="mt-1 whitespace-pre-wrap text-sm">{news.body}</p>
        </details>
      )}
      <p className="mt-1 text-xs text-gray-500">
        {news.category ? `${news.category} · ` : ""}Sân: {news.centerId || "Toàn hệ thống"} · Tạo: {formatDateTime(news.createdAt)}
      </p>
      {link && <a className="text-sm text-emerald-700 underline" href={link} target="_blank" rel="noopener noreferrer">Nguồn tin</a>}
      {news.publicationReason && <p className="mt-1 text-sm text-gray-700">Lý do: {news.publicationReason}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {news.status === "PENDING_REVIEW" && !rejecting && (
          <>
            <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => act("PUBLISHED")}>Duyệt &amp; đăng</button>
            <button type="button" className={BTN_DANGER} disabled={busy} onClick={() => setRejecting(true)}>Từ chối</button>
          </>
        )}
        {news.status === "PUBLISHED" && (
          <button type="button" className={BTN_GHOST} disabled={busy} onClick={() => act("ARCHIVED")}>Lưu trữ</button>
        )}
        {news.status === "ARCHIVED" && (
          <button type="button" className={BTN_GHOST} disabled={busy} onClick={() => act("PUBLISHED")}>Đăng lại</button>
        )}
      </div>

      {rejecting && (
        <div className="mt-3 grid gap-2">
          <label>
            Lý do từ chối (bắt buộc)
            <textarea className={INPUT_CLASS} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={BTN_DANGER} disabled={busy || !reason.trim()} onClick={() => act("REJECTED", reason)}>
              Xác nhận từ chối
            </button>
            <button type="button" className={BTN_GHOST} onClick={() => setRejecting(false)}>Hủy</button>
          </div>
        </div>
      )}
    </article>
  );
}

function Content() {
  const [tab, setTab] = useState("PENDING_REVIEW");
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (status) => {
    setLoading(true);
    setError("");
    try {
      const page = await listNews({ status, limit: 20 });
      setItems(page.items);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setItems([]);
      setError(describeContentError(err, "Không tải được danh sách tin."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab);
  }, [tab, load]);

  const loadMore = async () => {
    try {
      const page = await listNews({ status: tab, limit: 20, cursor: nextCursor });
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setError(describeContentError(err));
    }
  };

  const changed = (id, status) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setError("");
    setNotice(`Đã chuyển bài sang trạng thái "${NEWS_STATUS_LABELS[status]}".`);
  };

  return (
    <div className={PAGE_CLASS}>
      <h1 className="mb-1 text-2xl font-bold">Duyệt tin tức &amp; sự kiện</h1>
      <p className="mb-4 text-sm text-gray-600">Duyệt, từ chối (kèm lý do) hoặc lưu trữ bài do quản lý trung tâm đề xuất.</p>

      <div role="tablist" className="mb-4 flex flex-wrap gap-2">
        {TABS.map((status) => (
          <button
            key={status}
            role="tab"
            type="button"
            aria-selected={tab === status}
            className={tab === status ? BTN_PRIMARY : BTN_GHOST}
            onClick={() => { setTab(status); setNotice(""); }}
          >
            {NEWS_STATUS_LABELS[status]}
          </button>
        ))}
      </div>

      <Notice kind="error">{error}</Notice>
      <Notice kind="ok">{notice}</Notice>
      {loading && <p>Đang tải…</p>}
      {!loading && !error && items.length === 0 && <p className="text-gray-600">Không có bài nào.</p>}
      {items.map((news) => (
        <NewsItem key={news.id} news={news} onChanged={changed} onError={setError} />
      ))}
      {nextCursor && <button type="button" className={BTN_GHOST} onClick={loadMore}>Xem thêm</button>}
    </div>
  );
}

export default function NewsApprovalQueue() {
  return (
    <RoleGate roles={[ROLES.SUPER_ADMIN]}>
      <Content />
    </RoleGate>
  );
}
