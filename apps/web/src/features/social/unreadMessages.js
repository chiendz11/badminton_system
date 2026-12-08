// The Header badge ("Tin nhắn") owns the unread total: it fetches
// GET /api/social/conversations/unread-count and polls lightly. The chat page
// holds the only /social socket, so on newMessage/readReceipt it asks the
// Header to refetch through this window event instead of the Header opening a
// second socket. Shared code cannot import features, so Header.jsx repeats the
// event name; test/unit/messages-badge.spec.jsx keeps the two in step.

export const SOCIAL_UNREAD_EVENT = "badminton:social-unread";
const DEBOUNCE_MS = 300;
let timer = null;

/** Coalesces bursts of socket events into one refetch by the Header. */
export function requestUnreadRefresh() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    window.dispatchEvent(new Event(SOCIAL_UNREAD_EVENT));
  }, DEBOUNCE_MS);
}
