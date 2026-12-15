import http from "../../../shared/api/http.js";
import { newIdempotencyKey } from "../../../shared/api/errors.js";

// Gateway paths from contracts/social/openapi.json (x-gateway-path):
// /api/social/<path> → Social service /api/v1/<path>.

/** @param {{cursor?: string, limit?: number}} [options] */
export async function listConversations({ cursor, limit = 20 } = {}) {
  const params = { limit };
  if (cursor) params.cursor = cursor;
  const { data } = await http.get("/api/social/conversations", { params });
  return { items: data?.items ?? [], nextCursor: data?.nextCursor ?? null };
}

export async function openPassConversation(postId, idempotencyKey = newIdempotencyKey()) {
  const { data } = await http.post(
    "/api/social/conversations",
    { type: "PASS_BOOKING", postId },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function openSocialSessionConversation(sessionId, idempotencyKey = newIdempotencyKey()) {
  const { data } = await http.post(
    "/api/social/conversations",
    { type: "SOCIAL_SESSION", sessionId },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function openPrivateConversation(peerUserId, idempotencyKey = newIdempotencyKey()) {
  const { data } = await http.post(
    "/api/social/conversations",
    { type: "PRIVATE", peerUserId },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

// Messages come newest first; pass nextCursor to load older ones.
/** @param {string} conversationId @param {{cursor?: string, limit?: number}} [options] */
export async function listMessages(conversationId, { cursor, limit = 30 } = {}) {
  const params = { limit };
  if (cursor) params.cursor = cursor;
  const { data } = await http.get(
    `/api/social/conversations/${encodeURIComponent(conversationId)}/messages`,
    { params },
  );
  return { items: data?.items ?? [], nextCursor: data?.nextCursor ?? null };
}

/** @param {{cursor?: string, limit?: number}} [options] */
export async function listFriendships({ cursor, limit = 50 } = {}) {
  const params = { limit };
  if (cursor) params.cursor = cursor;
  const { data } = await http.get("/api/social/friendships", { params });
  return { items: data?.items ?? [], nextCursor: data?.nextCursor ?? null };
}

export async function acceptFriendship(friendshipId) {
  const { data } = await http.put(
    `/api/social/friendships/${encodeURIComponent(friendshipId)}/accept`,
  );
  return data;
}

// Target declines a pending request; the request is deleted, so either side can ask again later.
export async function declineFriendship(friendshipId, idempotencyKey = newIdempotencyKey()) {
  await http.put(
    `/api/social/friendships/${encodeURIComponent(friendshipId)}/decline`,
    undefined,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
}

// Requester cancels a pending request, or either side unfriends (the private chat becomes read-only).
export async function removeFriendship(friendshipId, idempotencyKey = newIdempotencyKey()) {
  await http.delete(`/api/social/friendships/${encodeURIComponent(friendshipId)}`, {
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

/** @returns {Promise<{unreadCount: number, conversationsWithUnread: number}>} */
export async function getUnreadCount() {
  const { data } = await http.get("/api/social/conversations/unread-count");
  return {
    unreadCount: Number.isInteger(data?.unreadCount) ? data.unreadCount : 0,
    conversationsWithUnread: Number.isInteger(data?.conversationsWithUnread) ? data.conversationsWithUnread : 0,
  };
}

export async function requestFriendship(targetUserId, idempotencyKey = newIdempotencyKey()) {
  const { data } = await http.post(
    "/api/social/friendships",
    { targetUserId },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

// Puts the signed-in user into the friend-search index. Social reads id/name
// from the access token, so there is no body. Background call: a 401 here must
// not trigger the session refresh/logout interceptor.
export async function syncDirectoryEntry() {
  await http.put("/api/social/directory/me", undefined, { skipRefresh: true });
}

/**
 * Friend search by display name. Each item carries friendStatus
 * NONE | FRIENDS | REQUESTED | INCOMING (+ friendshipId unless NONE).
 * @param {string} q at least 2 characters after trim
 * @param {{limit?: number, signal?: AbortSignal}} [options]
 */
export async function searchUsers(q, { limit = 10, signal } = {}) {
  const { data } = await http.get("/api/social/users/search", {
    params: { q: q.trim(), limit },
    signal,
  });
  return { items: data?.items ?? [] };
}
