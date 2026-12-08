import React, { useState } from "react";
import { apiErrorMessage, apiErrorStatus } from "../../../shared/api/errors.js";
import ConfirmDialog from "./ConfirmDialog.jsx";

const peerOf = (friendship, me) =>
  friendship.requesterUserId === me ? friendship.targetUserId : friendship.requesterUserId;

const TAB_LABELS = { incoming: "Lời mời đến", sent: "Đã gửi", friends: "Bạn bè" };

export const STALE_FRIENDSHIP_MESSAGE = "Quan hệ này đã thay đổi, đã tải lại danh sách.";
const STALE_CODES = new Set([
  "FRIENDSHIP_NOT_FOUND",
  "FRIENDSHIP_STATE_CHANGED",
  "FRIENDSHIP_NOT_PENDING",
  "FRIENDSHIP_NOT_REMOVABLE",
  "FRIENDSHIP_REQUIRED",
]);

/** The row was answered, withdrawn or ended from the other side since the list was loaded. */
const isStale = (error) => apiErrorStatus(error) === 404 || STALE_CODES.has(error?.response?.data?.code);

/**
 * Friends area of /messages: incoming requests (Chấp nhận / Từ chối), sent
 * requests (Huỷ lời mời) and friends (Nhắn tin / Huỷ kết bạn, confirmed in-app).
 * Handlers return promises and throw on failure; the error is shown on the row.
 */
export default function FriendsPanel({
  me,
  friendships,
  loadError = "",
  onReload,
  nameOf,
  onAccept,
  onDecline,
  onCancel,
  onUnfriend,
  onMessage,
}) {
  const incoming = friendships.filter((f) => f.status === "PENDING" && f.targetUserId === me);
  const sent = friendships.filter((f) => f.status === "PENDING" && f.requesterUserId === me);
  const friends = friendships.filter((f) => f.status === "ACCEPTED");
  const lists = { incoming, sent, friends };

  const [chosenTab, setTab] = useState(null);
  const [busy, setBusy] = useState({});
  const [rowErrors, setRowErrors] = useState({});
  const [confirming, setConfirming] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [notice, setNotice] = useState("");

  const reloadAfterStale = () => {
    setNotice(STALE_FRIENDSHIP_MESSAGE);
    void onReload?.();
  };

  // Until the user picks a tab, open the one that needs attention.
  const tab = chosenTab ?? (incoming.length > 0 ? "incoming" : "friends");

  const run = async (friendship, action, fallback) => {
    setTab(tab); // stay on this tab even when the action empties it
    setBusy((prev) => ({ ...prev, [friendship.id]: true }));
    setRowErrors((prev) => ({ ...prev, [friendship.id]: "" }));
    setNotice("");
    try {
      await action(friendship);
    } catch (error) {
      if (isStale(error)) reloadAfterStale();
      else setRowErrors((prev) => ({ ...prev, [friendship.id]: apiErrorMessage(error, fallback) }));
    } finally {
      setBusy((prev) => ({ ...prev, [friendship.id]: false }));
    }
  };

  const confirmUnfriend = async () => {
    if (!confirming) return;
    setConfirmBusy(true);
    setConfirmError("");
    try {
      await onUnfriend(confirming);
      setConfirming(null);
    } catch (error) {
      if (isStale(error)) {
        setConfirming(null);
        reloadAfterStale();
      } else setConfirmError(apiErrorMessage(error, "Không huỷ kết bạn được, vui lòng thử lại."));
    } finally {
      setConfirmBusy(false);
    }
  };

  const button = (label, onClick, friendship, variant = "outline", ariaLabel) => (
    <button
      type="button"
      disabled={Boolean(busy[friendship.id])}
      onClick={onClick}
      aria-label={ariaLabel}
      className={`shrink-0 px-3 py-1 rounded text-xs font-bold disabled:opacity-60 ${
        variant === "primary"
          ? "bg-green-600 text-white"
          : variant === "danger"
            ? "border border-gray-300 text-gray-600 hover:border-red-400 hover:text-red-600"
            : "border border-green-600 text-green-700"
      }`}
    >
      {label}
    </button>
  );

  const actions = (friendship, name) => {
    switch (tab) {
      case "incoming":
        return (
          <>
            {button("Chấp nhận", () => run(friendship, onAccept, "Không chấp nhận được lời mời."), friendship, "primary", `Chấp nhận lời mời của ${name}`)}
            {button("Từ chối", () => run(friendship, onDecline, "Không từ chối được lời mời."), friendship, "danger", `Từ chối lời mời của ${name}`)}
          </>
        );
      case "sent":
        return button("Huỷ lời mời", () => run(friendship, onCancel, "Không huỷ được lời mời."), friendship, "danger", `Huỷ lời mời gửi ${name}`);
      default:
        return (
          <>
            {button("Nhắn tin", () => run(friendship, onMessage, "Không mở được cuộc trò chuyện."), friendship, "outline", `Nhắn tin với ${name}`)}
            {button(
              "Huỷ kết bạn",
              () => {
                setConfirmError("");
                setConfirming(friendship);
              },
              friendship,
              "danger",
              `Huỷ kết bạn với ${name}`,
            )}
          </>
        );
    }
  };

  const rows = lists[tab];
  const empty = {
    incoming: "Không có lời mời nào đang chờ.",
    sent: "Bạn chưa gửi lời mời nào đang chờ.",
    friends: "Chưa có bạn bè. Tìm bạn ở ô phía trên.",
  }[tab];

  return (
    <section className="border-t border-gray-200 mt-2 p-4" aria-label="Bạn bè">
      <div role="tablist" aria-label="Bạn bè và lời mời" className="flex gap-1 mb-3">
        {Object.entries(TAB_LABELS).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-bold ${
              tab === key ? "bg-green-50 text-green-800" : "text-gray-600 hover:bg-gray-50"
            }`}
          >
            {label}{" "}
            <span
              className={`inline-block min-w-[1.25rem] px-1 rounded-full text-[11px] ${
                key === "incoming" && lists[key].length > 0 ? "bg-red-600 text-white" : "bg-gray-200 text-gray-700"
              }`}
            >
              {lists[key].length}
            </span>
          </button>
        ))}
      </div>
      {loadError && (
        <div role="alert" className="mb-3 text-sm text-red-600">
          {loadError}{" "}
          <button type="button" className="underline font-semibold" onClick={() => onReload?.()}>
            Thử lại
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="mb-3 text-xs rounded bg-yellow-50 border border-yellow-200 text-yellow-800 px-2 py-1.5">
          {notice}
        </p>
      )}
      <div role="tabpanel" aria-label={TAB_LABELS[tab]}>
        {rows.length === 0 ? (
          loadError ? null : (
          <p className="text-sm text-gray-500 mb-0">{empty}</p>
          )
        ) : (
          <ul className="list-none pl-0 mb-0 space-y-2">
            {rows.map((friendship) => {
              const name = nameOf(peerOf(friendship, me), friendship);
              return (
                <li key={friendship.id} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold text-gray-800" title={name}>
                      {name}
                    </span>
                    <span className="flex shrink-0 gap-1">{actions(friendship, name)}</span>
                  </div>
                  {rowErrors[friendship.id] && (
                    <p role="alert" className="mt-1 mb-0 text-xs text-red-600">
                      {rowErrors[friendship.id]}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(confirming)}
        title="Huỷ kết bạn?"
        message={
          confirming
            ? `Bạn và ${nameOf(peerOf(confirming, me), confirming)} sẽ không còn là bạn bè. Lịch sử trò chuyện vẫn xem được nhưng không gửi tin mới được nữa.`
            : ""
        }
        confirmLabel="Huỷ kết bạn"
        cancelLabel="Giữ lại"
        busy={confirmBusy}
        error={confirmError}
        onConfirm={confirmUnfriend}
        onCancel={() => setConfirming(null)}
      />
    </section>
  );
}
