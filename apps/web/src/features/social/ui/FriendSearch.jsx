import React, { useEffect, useRef, useState } from "react";
import { apiErrorMessage, apiErrorStatus } from "../../../shared/api/errors.js";
import {
  acceptFriendship,
  declineFriendship,
  removeFriendship,
  requestFriendship,
  searchUsers,
} from "../api/social.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

export const SEARCH_DEBOUNCE_MS = 300;
export const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;

const SEARCH_DOWN_MESSAGE = "Tìm kiếm đang tạm thời gián đoạn, vui lòng thử lại sau.";

/** 409 FRIENDSHIP_EXISTS tells us the relationship we did not know about yet. */
function statusFromConflict(error) {
  const details = error?.response?.data?.details;
  if (error?.response?.data?.code !== "FRIENDSHIP_EXISTS" || !details) return null;
  if (details.status === "ACCEPTED") return { friendStatus: "FRIENDS", friendshipId: details.friendshipId };
  // Our own pending request is answered 201, so a pending conflict is theirs.
  if (details.status === "PENDING") return { friendStatus: "INCOMING", friendshipId: details.friendshipId };
  return null;
}

/**
 * "Tìm bạn bè": debounced search by display name with one action per result,
 * chosen by friendStatus: Kết bạn / Đã gửi lời mời (bấm để huỷ) /
 * Chấp nhận + Từ chối / Nhắn tin. onRequested/onAccepted/onRemoved keep the
 * friends panel in step.
 */
export default function FriendSearch({ onResults, onRequested, onAccepted, onRemoved, onMessage }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [state, setState] = useState("idle"); // idle | loading | done | error
  const [error, setError] = useState("");
  const [busy, setBusy] = useState({});
  const [rowErrors, setRowErrors] = useState({});
  const onResultsRef = useRef(onResults);
  onResultsRef.current = onResults;

  const term = query.trim();
  const searchable = term.length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    if (!searchable) {
      setResults([]);
      setState("idle");
      setError("");
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState("loading");
      searchUsers(term, { signal: controller.signal })
        .then((page) => {
          if (controller.signal.aborted) return;
          setResults(page.items);
          setRowErrors({});
          setState("done");
          onResultsRef.current?.(page.items);
        })
        .catch((err) => {
          if (controller.signal.aborted || err?.code === "ERR_CANCELED") return;
          setResults([]);
          setError(apiErrorStatus(err) === 503 ? SEARCH_DOWN_MESSAGE : apiErrorMessage(err, "Không tìm được người dùng."));
          setState("error");
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, searchable]);

  // Two people with the same name: a short id hint (last 4 characters of the user id, nothing
  // private) tells them apart.
  const nameCounts = new Map();
  for (const item of results) {
    const key = item.displayName.trim().toLocaleLowerCase("vi");
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }
  const isAmbiguous = (item) => nameCounts.get(item.displayName.trim().toLocaleLowerCase("vi")) > 1;

  const patch = (userId, change) =>
    setResults((prev) => prev.map((item) => (item.userId === userId ? { ...item, ...change } : item)));

  const run = async (item, action) => {
    setBusy((prev) => ({ ...prev, [item.userId]: true }));
    setRowErrors((prev) => ({ ...prev, [item.userId]: "" }));
    try {
      await action();
    } finally {
      setBusy((prev) => ({ ...prev, [item.userId]: false }));
    }
  };

  const handleRequest = (item) =>
    run(item, async () => {
      try {
        const friendship = await requestFriendship(item.userId);
        patch(item.userId, { friendStatus: "REQUESTED", friendshipId: friendship.id });
        onRequested?.(friendship);
      } catch (err) {
        const known = statusFromConflict(err);
        if (known) patch(item.userId, known);
        else setRowErrors((prev) => ({ ...prev, [item.userId]: apiErrorMessage(err, "Không gửi được lời mời.") }));
      }
    });

  const handleAccept = (item) =>
    run(item, async () => {
      try {
        const friendship = await acceptFriendship(item.friendshipId);
        patch(item.userId, { friendStatus: "FRIENDS" });
        onAccepted?.(friendship);
      } catch (err) {
        setRowErrors((prev) => ({ ...prev, [item.userId]: apiErrorMessage(err, "Không chấp nhận được lời mời.") }));
      }
    });

  // Decline (INCOMING) and cancel (REQUESTED) both delete the request: the row goes back to "Kết bạn".
  const handleRemove = (item, action, fallback) =>
    run(item, async () => {
      try {
        await action(item.friendshipId);
        patch(item.userId, { friendStatus: "NONE", friendshipId: undefined });
        onRemoved?.(item.friendshipId);
      } catch (err) {
        setRowErrors((prev) => ({ ...prev, [item.userId]: apiErrorMessage(err, fallback) }));
      }
    });

  const handleMessage = (item) =>
    run(item, async () => {
      try {
        await onMessage?.(item.userId);
      } catch (err) {
        setRowErrors((prev) => ({ ...prev, [item.userId]: apiErrorMessage(err, "Không mở được cuộc trò chuyện.") }));
      }
    });

  const action = (item) => {
    const disabled = Boolean(busy[item.userId]);
    switch (item.friendStatus) {
      case "FRIENDS":
        return (
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleMessage(item)}
            className="shrink-0 px-3 py-1 rounded border border-green-600 text-green-700 text-xs font-bold disabled:opacity-60"
          >
            Nhắn tin
          </button>
        );
      case "INCOMING":
        return (
          <span className="shrink-0 flex gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => handleAccept(item)}
              className="px-3 py-1 rounded bg-green-600 text-white text-xs font-bold disabled:opacity-60"
            >
              Chấp nhận
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => handleRemove(item, declineFriendship, "Không từ chối được lời mời.")}
              className="px-3 py-1 rounded border border-gray-300 text-gray-600 text-xs font-bold hover:border-red-400 hover:text-red-600 disabled:opacity-60"
            >
              Từ chối
            </button>
          </span>
        );
      case "REQUESTED":
        return (
          <button
            type="button"
            disabled={disabled}
            title="Bấm để huỷ lời mời"
            onClick={() => handleRemove(item, removeFriendship, "Không huỷ được lời mời.")}
            className="shrink-0 px-3 py-1 rounded bg-gray-100 text-gray-600 text-xs font-bold hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
          >
            {disabled ? "Đang huỷ..." : "Đã gửi lời mời"}
          </button>
        );
      default:
        return (
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleRequest(item)}
            className="shrink-0 px-3 py-1 rounded bg-green-600 text-white text-xs font-bold disabled:opacity-60"
          >
            {disabled ? "Đang gửi..." : "Kết bạn"}
          </button>
        );
    }
  };

  return (
    <section className="px-4 py-3 border-b border-gray-200">
      <label htmlFor="friend-search" className="block text-sm font-bold text-gray-700 mb-2">
        Tìm bạn bè
      </label>
      <div className="relative">
        <AppIcon
          className="search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm"
          aria-hidden="true"
         />
        <input
          id="friend-search"
          type="search"
          value={query}
          maxLength={MAX_QUERY_LENGTH}
          autoComplete="off"
          placeholder="Nhập tên, ví dụ: Nguyễn Văn An"
          onChange={(event) => setQuery(event.target.value)}
          className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
        />
      </div>

      <div aria-live="polite">
        {term.length > 0 && !searchable && (
          <p className="mt-2 mb-0 text-xs text-gray-500">Nhập ít nhất {MIN_QUERY_LENGTH} ký tự để tìm.</p>
        )}
        {state === "loading" && <p className="mt-2 mb-0 text-sm text-gray-500">Đang tìm...</p>}
        {state === "error" && (
          <p role="alert" className="mt-2 mb-0 text-sm text-red-600">
            {error}
          </p>
        )}
        {state === "done" && results.length === 0 && (
          <p className="mt-2 mb-0 text-sm text-gray-500">Không tìm thấy ai tên “{term}”.</p>
        )}
      </div>

      {searchable && results.length > 0 && (
        <ul className="list-none pl-0 mb-0 mt-2 space-y-2" aria-label="Kết quả tìm bạn bè">
          {results.map((item) => (
            <li key={item.userId} className="text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
                  <span className="truncate font-semibold text-gray-800" title={item.displayName}>
                    {item.displayName}
                  </span>
                  {isAmbiguous(item) && (
                    <span className="shrink-0 text-[11px] text-gray-400" title="4 ký tự cuối của mã người dùng, để phân biệt người trùng tên">
                      #{item.userId.slice(-4)}
                    </span>
                  )}
                </span>
                {action(item)}
              </div>
              {rowErrors[item.userId] && (
                <p role="alert" className="mt-1 mb-0 text-xs text-red-600">
                  {rowErrors[item.userId]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
