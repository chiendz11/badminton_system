import { useQuery } from "@tanstack/react-query";
import { MessageSquareQuote, Star } from "lucide-react";
import { fetchCenterReviews } from "../api/trust";

export default function CenterReviewsSection({
  centerId,
}: {
  centerId: string;
}) {
  const query = useQuery({
    queryKey: ["public", "center-reviews", centerId],
    enabled: Boolean(centerId),
    queryFn: () => fetchCenterReviews(centerId),
    retry: false,
  });

  if (query.isLoading) {
    return (
      <div className="modal-section">
        <h3>
          <Star size={16} className="inline mr-1.5 text-amber-500" /> Đánh giá đã
          trải nghiệm
        </h3>
        <p className="text-sm text-slate-500">Đang tải đánh giá...</p>
      </div>
    );
  }

  const summary = query.data;
  if (!summary) return null;

  return (
    <div className="modal-section">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="!mb-0 flex items-center gap-2">
          <Star size={16} className="text-amber-500 fill-amber-400" />
          <span>Đánh giá thực tế sau check-in ({summary.totalReviews})</span>
        </h3>
        {summary.totalReviews > 0 && (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
            ★ {summary.averageRating.toFixed(1)} / 5.0
          </span>
        )}
      </div>

      {summary.items.length === 0 ? (
        <p className="text-sm text-slate-500">
          Chưa có đánh giá nào từ người chơi đã check-in tại sân này.
        </p>
      ) : (
        <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
          {summary.items.slice(0, 10).map((rev) => (
            <div
              key={rev.id}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-slate-900">{rev.userName}</strong>
                <span className="text-amber-600 font-semibold text-xs">
                  {"★".repeat(rev.rating)}
                  {"☆".repeat(Math.max(0, 5 - rev.rating))}
                </span>
              </div>
              {rev.comment && (
                <p className="mt-1 text-slate-700 text-xs leading-relaxed">
                  {rev.comment}
                </p>
              )}
              {rev.managerReply && (
                <div className="mt-2 pl-3 border-l-2 border-emerald-500 text-xs text-emerald-900 bg-emerald-50/60 py-1.5 pr-2 rounded-r-lg">
                  <div className="flex items-center gap-1 font-semibold">
                    <MessageSquareQuote size={12} aria-hidden="true" />
                    <span>Phản hồi từ chủ sân:</span>
                  </div>
                  <p className="mt-0.5">{rev.managerReply}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
