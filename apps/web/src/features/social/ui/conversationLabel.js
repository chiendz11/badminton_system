const shortId = (id) => (typeof id === "string" && id.length > 8 ? `…${id.slice(-6)}` : id || "");

const formatDate = (isoDate) => {
  if (typeof isoDate !== "string") return "";
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
};

export const peerOf = (conversation, me) =>
  (conversation?.memberUserIds || []).find((id) => id !== me) || "";

/** Display name Social returned with the conversation (members[].displayName), if any. */
export const memberName = (conversation, userId) =>
  (conversation?.members || []).find((m) => m.userId === userId)?.displayName || "";

/**
 * Names come from Social (conversation members, friendship display names),
 * then from "Tìm bạn bè" results; the pass post adds seller/buyer role and
 * court/date. A shortened user id is the last resort.
 */
export function conversationLabel(conversation, me, passPost, names = {}) {
  if (!conversation) return { title: "Cuộc trò chuyện", subtitle: "" };
  const peer = peerOf(conversation, me);
  const peerName = memberName(conversation, peer) || names[peer];
  if (conversation.type === "PASS_BOOKING") {
    if (passPost) {
      const role = passPost.sellerUserId === peer ? "Người bán" : "Người mua";
      const snap = passPost.bookingSnapshot || {};
      return {
        title: peerName ? `${role} ${peerName}` : `${role} ${shortId(peer)}`,
        subtitle: `Pass sân · ${snap.centerName || "Cơ sở"} · ${formatDate(snap.date)}`,
      };
    }
    return { title: peerName || `Người dùng ${shortId(peer)}`, subtitle: "Pass sân" };
  }
  if (conversation.type === "SOCIAL_SESSION") {
    const count = (conversation.members || conversation.memberUserIds || []).length;
    return {
      title: conversation.title || `Kèo giao lưu ${shortId(conversation.contextId)}`,
      subtitle: `Nhóm giao lưu · ${count} thành viên`,
    };
  }
  return { title: peerName || `Bạn bè ${shortId(peer)}`, subtitle: "Tin nhắn riêng" };
}

export { shortId };

/**
 * Short relative time for conversation lists: "Vừa xong", "5 phút", "3 giờ",
 * "Hôm qua", then dd/mm (dd/mm/yyyy for another year).
 */
export function relativeTime(iso, now = Date.now()) {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return "Vừa xong";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} phút`;
  const date = new Date(at);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (at >= startOfToday) return `${Math.floor(seconds / 3600)} giờ`;
  if (at >= startOfToday - 86_400_000) return "Hôm qua";
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return date.getFullYear() === today.getFullYear() ? `${dd}/${mm}` : `${dd}/${mm}/${date.getFullYear()}`;
}

/** Display name if known from friend search, otherwise the given fallback prefix + short id. */
export const userLabel = (userId, names = {}, fallback = "Người dùng") =>
  names[userId] || `${fallback} ${shortId(userId)}`;
