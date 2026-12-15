import { useCallback, useEffect, useState } from "react";
import RoleGate from "../../../shared/ui/RoleGate.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import { getAllCentersGQL } from "../../centers/api/center_service/graphql/center.api.js";
import { createNews, describeContentError, listNews, newIdempotencyKey, safeExternalUrl, updateNews } from "../api/content.api.js";
import { BTN_GHOST, BTN_PRIMARY, CARD_CLASS, formatDateTime, INPUT_CLASS, Notice, PAGE_CLASS, StatusBadge } from "../ui/ContentCommon.jsx";

const EMPTY = { title: "", summary: "", body: "", category: "", sourceUrl: "" };
const EDITABLE = ["DRAFT", "PENDING_REVIEW", "REJECTED"];

function validate(form, centerId, editing) {
  if (!editing && !centerId) return "Vui lòng chọn trung tâm.";
  if (!form.title.trim()) return "Vui lòng nhập tiêu đề.";
  if (!form.summary.trim()) return "Vui lòng nhập tóm tắt.";
  if (!form.body.trim()) return "Vui lòng nhập nội dung chi tiết.";
  if (form.sourceUrl.trim() && !/^https?:\/\//i.test(form.sourceUrl.trim())) {
    return "Liên kết nguồn phải bắt đầu bằng http:// hoặc https://";
  }
  return "";
}

function Content() {
  const [centers, setCenters] = useState([]);
  const [centerId, setCenterId] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Giữ nguyên khóa khi gửi lại sau lỗi mạng (không tạo trùng); đổi mới sau khi thành công/hủy.
  const [submitKey, setSubmitKey] = useState(newIdempotencyKey);

  const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const page = await listNews({ mine: true, limit: 20 });
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setError("");
    } catch (err) {
      setError(describeContentError(err, "Không tải được danh sách đề xuất."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    getAllCentersGQL()
      .then((list) => {
        const options = (list || []).map((c) => ({ id: c.centerId || c._id || c.id, name: c.name }));
        setCenters(options);
        if (options.length === 1) setCenterId(options[0].id);
      })
      .catch(() => setCenters([]));
  }, [load]);

  const loadMore = async () => {
    try {
      const page = await listNews({ mine: true, limit: 20, cursor: nextCursor });
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      setError(describeContentError(err));
    }
  };

  const reset = () => {
    setForm(EMPTY);
    setEditingId(null);
    setSubmitKey(newIdempotencyKey());
  };

  const startEdit = (news) => {
    setEditingId(news.id);
    setCenterId(news.centerId || "");
    setForm({
      title: news.title || "",
      summary: news.summary || "",
      body: news.body || "",
      category: news.category || "",
      sourceUrl: news.sourceUrl || "",
    });
    setNotice("");
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const submit = async (status) => {
    const problem = validate(form, centerId, Boolean(editingId));
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    const fields = {
      title: form.title.trim(),
      summary: form.summary.trim(),
      body: form.body,
      ...(form.category.trim() ? { category: form.category.trim() } : {}),
      ...(form.sourceUrl.trim() ? { sourceUrl: form.sourceUrl.trim() } : {}),
    };
    try {
      if (editingId) await updateNews(editingId, { ...fields, status }, submitKey);
      else await createNews({ ...fields, centerId, status }, submitKey);
      setSubmitKey(newIdempotencyKey());
      setNotice(status === "PENDING_REVIEW" ? "Đã gửi đề xuất, chờ quản trị viên duyệt." : "Đã lưu bản nháp.");
      reset();
      await load();
    } catch (err) {
      setError(describeContentError(err, "Không lưu được đề xuất."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={PAGE_CLASS}>
      <h1 className="mb-1 text-2xl font-bold">Đề xuất sự kiện / giải đấu</h1>
      <p className="mb-4 text-sm text-gray-600">
        Gửi đề xuất sự kiện cho trung tâm bạn quản lý. Bài chỉ hiển thị công khai sau khi quản trị viên duyệt.
      </p>

      <Notice kind="error">{error}</Notice>
      <Notice kind="ok">{notice}</Notice>

      <section className={CARD_CLASS} aria-label="Biểu mẫu đề xuất">
        <h2 className="mb-3 font-semibold">{editingId ? "Chỉnh sửa đề xuất" : "Đề xuất mới"}</h2>
        <div className="grid gap-3">
          <label>
            Trung tâm
            <select className={INPUT_CLASS} value={centerId} onChange={(e) => setCenterId(e.target.value)} disabled={Boolean(editingId)}>
              <option value="">— Chọn trung tâm —</option>
              {centers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <label>
            Tiêu đề
            <input className={INPUT_CLASS} maxLength={250} value={form.title} onChange={set("title")} />
          </label>
          <label>
            Tóm tắt
            <textarea className={INPUT_CLASS} rows={2} maxLength={2000} value={form.summary} onChange={set("summary")} />
          </label>
          <label>
            Nội dung chi tiết
            <textarea className={INPUT_CLASS} rows={6} maxLength={20000} value={form.body} onChange={set("body")} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Phân loại
              <input className={INPUT_CLASS} maxLength={100} value={form.category} onChange={set("category")} placeholder="Giải đấu, CLB, Khuyến mãi…" />
            </label>
            <label>
              Liên kết nguồn
              <input className={INPUT_CLASS} maxLength={2048} value={form.sourceUrl} onChange={set("sourceUrl")} placeholder="https://" />
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" className={BTN_PRIMARY} disabled={saving} onClick={() => submit("PENDING_REVIEW")}>
              {saving ? "Đang gửi…" : "Gửi duyệt"}
            </button>
            <button type="button" className={BTN_GHOST} disabled={saving} onClick={() => submit("DRAFT")}>
              Lưu nháp
            </button>
            {editingId && (
              <button type="button" className={BTN_GHOST} disabled={saving} onClick={reset}>
                Hủy chỉnh sửa
              </button>
            )}
          </div>
        </div>
      </section>

      <h2 className="mb-2 mt-6 text-lg font-semibold">Đề xuất của tôi</h2>
      {loading && <p>Đang tải…</p>}
      {!loading && items.length === 0 && <p className="text-gray-600">Bạn chưa có đề xuất nào.</p>}
      {items.map((news) => (
        <article key={news.id} className={CARD_CLASS}>
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">{news.title}</h3>
            <StatusBadge status={news.status} />
          </div>
          <p className="mt-1 text-sm text-gray-600">{news.summary}</p>
          <p className="mt-1 text-xs text-gray-500">Cập nhật: {formatDateTime(news.updatedAt || news.createdAt)}</p>
          {news.status === "REJECTED" && news.publicationReason && (
            <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-800">
              Lý do từ chối: {news.publicationReason}
            </p>
          )}
          {safeExternalUrl(news.sourceUrl) && (
            <a className="text-sm text-emerald-700 underline" href={safeExternalUrl(news.sourceUrl)} target="_blank" rel="noopener noreferrer">
              Nguồn tin
            </a>
          )}
          {EDITABLE.includes(news.status) && (
            <div className="mt-2">
              <button type="button" className={BTN_GHOST} onClick={() => startEdit(news)}>
                {news.status === "REJECTED" ? "Sửa & gửi lại" : "Chỉnh sửa"}
              </button>
            </div>
          )}
        </article>
      ))}
      {nextCursor && (
        <button type="button" className={BTN_GHOST} onClick={loadMore}>Xem thêm</button>
      )}
    </div>
  );
}

export default function NewsProposals() {
  return (
    <RoleGate roles={[ROLES.CENTER_MANAGER]}>
      <Content />
    </RoleGate>
  );
}
