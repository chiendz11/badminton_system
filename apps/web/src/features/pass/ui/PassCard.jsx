import React from "react";
import {
  discountPercent,
  effectiveStatus,
  formatDate,
  formatVnd,
  slotRanges,
  STATUS_BADGE,
} from "./passFormat.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

/**
 * One pass post. `mode` is "market" (buyer view) or "mine" (seller view).
 * The seller never sees the interest/message buttons on their own post.
 */
export default function PassCard({
  post,
  mode,
  isOwn,
  highlighted = false,
  busy = false,
  onToggleInterest,
  onMessage,
  onShowInterests,
  onEdit,
  onCancel,
}) {
  const snapshot = post.bookingSnapshot || {};
  const status = effectiveStatus(post);
  const badge = STATUS_BADGE[status];
  const percent = discountPercent(snapshot.originalPrice, post.resalePrice);
  const active = status === "ACTIVE";
  const interestCount = post.interestCount ?? 0;

  return (
    <article
      id={`pass-${post.id}`}
      data-testid="pass-card"
      aria-label={`Tin pass ${snapshot.centerName || ""} ngày ${formatDate(snapshot.date)}`}
      className={`bg-white rounded-xl shadow-sm hover:shadow-lg transition-shadow border flex flex-col overflow-hidden ${
        highlighted ? "border-yellow-400 ring-4 ring-yellow-300" : "border-gray-100"
      } ${active ? "" : "opacity-80"}`}
    >
      <div className="bg-gradient-to-r from-green-800 to-emerald-600 text-white p-4 relative">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-bold text-lg leading-tight truncate">
              {snapshot.centerName || "Cơ sở"}
            </h3>
            <p className="text-sm opacity-90 mt-1">
              <AppIcon className="calendar-alt mr-1" aria-hidden="true" />
              {formatDate(snapshot.date)}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1 flex-shrink-0">
            {(mode === "mine" || !active) && badge && (
              <span className={`text-xs font-bold px-2 py-1 rounded ${badge.className}`}>
                {badge.label}
              </span>
            )}
            {percent > 0 && (
              <span className="bg-red-600 text-white text-xs font-bold px-2 py-1 rounded">
                -{percent}%
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="p-4 flex-grow flex flex-col gap-3">
        <ul className="list-none mb-0 text-sm text-gray-700 space-y-1 bg-gray-50 rounded-lg p-3">
          {(snapshot.selections || []).map((selection) => (
            <li key={selection.courtId} className="flex gap-2">
              <AppIcon className="clock text-yellow-600 mt-1" aria-hidden="true" />
              <span>
                <strong>{selection.courtName}</strong>: {slotRanges(selection.slots)}
              </span>
            </li>
          ))}
        </ul>

        {post.description && (
          <p className="text-sm text-gray-600 italic line-clamp-3 break-words">
            “{post.description}”
          </p>
        )}

        <div className="mt-auto border-t border-dashed border-gray-200 pt-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            {snapshot.originalPrice > post.resalePrice && (
              <div className="text-xs text-gray-400 line-through">
                {formatVnd(snapshot.originalPrice)}
              </div>
            )}
            <div className="text-xl font-bold text-red-600">{formatVnd(post.resalePrice)}</div>
            <div className="text-xs text-gray-500">
              <AppIcon className="heart text-red-400 mr-1" aria-hidden="true" />
              {interestCount} người quan tâm
            </div>
          </div>

          {mode === "market" && !isOwn && active && (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onToggleInterest(post)}
                aria-pressed={Boolean(post.viewerInterested)}
                className={`text-sm font-bold px-3 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                  post.viewerInterested
                    ? "bg-gray-500 hover:bg-gray-600 text-white"
                    : "bg-blue-600 hover:bg-blue-700 text-white"
                }`}
              >
                <AppIcon className="heart mr-1" aria-hidden="true" />
                {post.viewerInterested ? "Bỏ quan tâm" : "Quan tâm"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onMessage(post)}
                className="text-sm font-bold px-3 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white disabled:opacity-60"
              >
                <AppIcon className="comments mr-1" aria-hidden="true" />
                Nhắn tin
              </button>
            </div>
          )}

          {mode === "market" && isOwn && (
            <span className="text-xs text-gray-500 italic">Tin của bạn</span>
          )}

          {mode === "mine" && active && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onShowInterests(post)}
                className="text-sm font-bold px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
              >
                Người quan tâm ({interestCount})
              </button>
              {onEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onEdit(post)}
                  className="text-sm font-bold px-3 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                >
                  <AppIcon className="pen mr-1" aria-hidden="true" />
                  Sửa
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => onCancel(post)}
                className="text-sm font-bold px-3 py-2 rounded-lg border border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-60"
              >
                Gỡ tin
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
