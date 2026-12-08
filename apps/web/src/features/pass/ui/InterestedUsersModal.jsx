import React, { useCallback, useEffect, useState } from "react";
import { listInterests } from "../api/passPosts.js";
import { apiErrorMessage } from "../../../shared/api/errors.js";
import { shortId } from "./passFormat.js";

const DEFAULT_AVATAR =
  "https://res.cloudinary.com/dm4uxmmtg/image/upload/v1762859721/badminton_app/avatars/default_user_avatar.png";

export default function InterestedUsersModal({ post, onClose, onSelect }) {
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  const load = useCallback(
    async (cursor) => {
      setLoading(true);
      setError("");
      try {
        const page = await listInterests(post.id, { cursor });
        setItems((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (err) {
        setError(apiErrorMessage(err, "Không tải được danh sách người quan tâm."));
      } finally {
        setLoading(false);
      }
    },
    [post.id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const visible = items.filter((item) =>
    (item.displayName || "").toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="fixed inset-0 bg-black/60 z-[1100] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="interest-title">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[85vh]">
        <div className="bg-blue-600 p-4 text-white flex justify-between items-center flex-shrink-0">
          <div>
            <h3 id="interest-title" className="font-bold text-lg">Danh sách quan tâm</h3>
            <p className="text-xs text-blue-100">Chọn người để chuyển nhượng sân</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="hover:bg-blue-500 p-2 rounded-full">
            <i className="fas fa-times" aria-hidden="true"></i>
          </button>
        </div>

        <div className="p-4 border-b border-gray-100 bg-gray-50">
          <input
            type="search"
            className="w-full border border-gray-200 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white"
            placeholder="Tìm theo tên..."
            aria-label="Tìm người quan tâm theo tên"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="overflow-y-auto flex-grow p-4 space-y-3">
          {error && (
            <div role="alert" className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg p-3">
              {error}{" "}
              <button type="button" className="underline font-semibold" onClick={() => load()}>
                Thử lại
              </button>
            </div>
          )}
          {!loading && !error && visible.length === 0 && (
            <div className="text-center text-gray-400 py-8">
              <i className="fas fa-users-slash text-4xl mb-2" aria-hidden="true"></i>
              <p>Chưa có ai quan tâm.</p>
            </div>
          )}
          {visible.map((item) => (
            <button
              type="button"
              key={item.userId}
              onClick={() => onSelect(item)}
              className="w-full flex items-center gap-3 p-3 bg-white border border-gray-100 rounded-xl hover:shadow-md hover:border-blue-200 text-left transition-all"
            >
              <img src={DEFAULT_AVATAR} className="w-11 h-11 rounded-full bg-gray-200 object-cover" alt="" />
              <span className="flex-grow min-w-0">
                <span className="block font-bold text-gray-800 truncate">
                  {item.displayName || `Người dùng ${shortId(item.userId)}`}
                </span>
                <span className="block text-xs text-gray-500">
                  Quan tâm lúc {new Date(item.createdAt).toLocaleString("vi-VN")}
                </span>
              </span>
              <i className="fas fa-chevron-right text-gray-300" aria-hidden="true"></i>
            </button>
          ))}
          {loading && <p className="text-center text-gray-500 text-sm py-2">Đang tải...</p>}
          {!loading && nextCursor && (
            <button type="button" onClick={() => load(nextCursor)} className="w-full py-2 text-sm font-semibold text-blue-700 hover:underline">
              Xem thêm
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
