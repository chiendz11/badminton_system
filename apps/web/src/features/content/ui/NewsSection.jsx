import { useEffect, useState } from "react";
import { listPublishedNews, safeExternalUrl } from "../api/content.api.js";
import "../../../shared/styles/content.css";

const formatDate = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("vi-VN");
};

/** Mục "Tin tức & Sự kiện" ở Trang chủ: chỉ hiện bài đã được super_admin duyệt. */
export default function NewsSection({ limit = 6 }) {
  const [items, setItems] = useState([]);

  useEffect(() => {
    let active = true;
    listPublishedNews({ limit })
      .then((page) => {
        if (active) setItems(Array.isArray(page?.items) ? page.items : []);
      })
      // Lỗi ở mục phụ không được làm hỏng Trang chủ: ẩn mục thay vì báo lỗi.
      .catch(() => active && setItems([]));
    return () => {
      active = false;
    };
  }, [limit]);

  if (items.length === 0) return null;

  return (
    <section className="container my-5" aria-labelledby="news-heading">
      <div className="section-header text-center mb-4">
        <h2 id="news-heading" className="section-title text-center">
          Tin Tức &amp; Sự Kiện
        </h2>
        <p className="section-desc text-center">
          Giải đấu, hoạt động câu lạc bộ và thông báo mới nhất từ các sân
        </p>
      </div>
      <div className="content-news-grid">
        {items.map((news) => {
          const link = safeExternalUrl(news.sourceUrl);
          return (
            <article className="content-news-card" key={news.id}>
              <div className="content-news-meta">
                {news.category && <span className="content-badge">{news.category}</span>}
                <time dateTime={news.publishedAt || news.createdAt}>
                  {formatDate(news.publishedAt || news.createdAt)}
                </time>
              </div>
              <h3>{news.title}</h3>
              {news.summary && <p>{news.summary}</p>}
              {news.body && (
                <details>
                  <summary>Xem chi tiết</summary>
                  <p>{news.body}</p>
                </details>
              )}
              {link && (
                <a href={link} target="_blank" rel="noopener noreferrer">
                  Nguồn tin
                </a>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
