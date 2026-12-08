import http from "../../../shared/api/http.js";
import { newIdempotencyKey } from "../../../shared/api/errors.js";

// Gateway paths from contracts/booking/openapi.json (x-gateway-path):
// /api/booking/<path> → Booking Core /api/v1/<path>.
const BASE = "/api/booking/pass-posts";
const post = (postId) => `${BASE}/${encodeURIComponent(postId)}`;

/** @param {{mine?: boolean, centerId?: string, date?: string, status?: string, cursor?: string, limit?: number}} [options] */
export async function listPassPosts({ mine, centerId, date, status, cursor, limit = 12 } = {}) {
  const params = { limit };
  if (mine) params.mine = "true";
  if (centerId) params.centerId = centerId;
  if (date) params.date = date;
  if (status) params.status = status;
  if (cursor) params.cursor = cursor;
  const { data } = await http.get(BASE, { params });
  return { items: data?.items ?? [], nextCursor: data?.nextCursor ?? null };
}

export async function getPassPost(postId) {
  const { data } = await http.get(post(postId));
  return data;
}

export async function createPassPost({ bookingId, resalePrice, description }, idempotencyKey = newIdempotencyKey()) {
  const body = { bookingId, resalePrice };
  if (description) body.description = description;
  const { data } = await http.post(BASE, body, {
    headers: { "Idempotency-Key": idempotencyKey },
  });
  return data;
}

/** Seller edit of an ACTIVE post; send only the fields that change. */
export async function updatePassPost(postId, { resalePrice, description } = {}) {
  const body = {};
  if (resalePrice !== undefined) body.resalePrice = resalePrice;
  if (description !== undefined) body.description = description;
  const { data } = await http.patch(post(postId), body);
  return data;
}

export async function cancelPassPost(postId) {
  await http.delete(post(postId));
}

export async function addInterest(postId) {
  await http.put(`${post(postId)}/interest`);
}

export async function removeInterest(postId) {
  await http.delete(`${post(postId)}/interest`);
}

/** @param {string} postId @param {{cursor?: string, limit?: number}} [options] */
export async function listInterests(postId, { cursor, limit = 50 } = {}) {
  const params = { limit };
  if (cursor) params.cursor = cursor;
  const { data } = await http.get(`${post(postId)}/interests`, { params });
  return { items: data?.items ?? [], nextCursor: data?.nextCursor ?? null };
}

export async function transferPassPost(postId, receiverUserId, idempotencyKey = newIdempotencyKey()) {
  const { data } = await http.post(
    `${post(postId)}/transfer`,
    { receiverUserId },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function getPassEligibility(bookingId) {
  const { data } = await http.get(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/pass-eligibility`,
  );
  return data;
}
