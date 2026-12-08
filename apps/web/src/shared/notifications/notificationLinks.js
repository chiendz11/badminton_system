// Where a notification leads in the web app. Some deep links carry no urlPath (chat, friendship);
// they are routed here so the page and the header bell agree.
export function notificationPath(notification) {
  const link = notification?.deepLink;
  if (!link) return null;
  if (link.urlPath && link.urlPath.startsWith("/")) return link.urlPath;
  if (link.type === "CONVERSATION") return `/messages/${encodeURIComponent(link.targetId)}`;
  if (link.type === "FRIENDSHIP") return "/messages";
  if (link.type === "PASS_POST") return `/pass-market?postId=${encodeURIComponent(link.targetId)}`;
  return null;
}

function decodePath(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** True when a chat notification points at the conversation the user is looking at right now. */
export function isOpenConversation(notification, pathname) {
  const link = notification?.deepLink;
  if (link?.type !== "CONVERSATION" || typeof link.targetId !== "string" || typeof pathname !== "string") return false;
  const current = decodePath(pathname).replace(/\/+$/, "").toLowerCase();
  return current === `/messages/${link.targetId}`.toLowerCase();
}
