import {
  configuredM2m,
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  type M2mCredentials,
} from "@badminton/auth-contracts";
import type { PassPostStatus } from "../persistence/schemas";
import { PASS_POST_STATUSES } from "../persistence/schemas";
import { isUuid } from "../events/envelope";

export const BOOKING_CORE_AUDIENCE = M2M_AUDIENCES.booking;
export const PASS_POSTS_READ_SCOPE = M2M_SCOPES.bookingPassPostsRead;

export interface PassPostView {
  id: string;
  bookingId: string;
  sellerUserId: string;
  status: PassPostStatus;
  expiresAt: string;
}

export interface SocialSessionChatView {
  id: string;
  title: string;
  hostUserId: string;
  status: string;
  memberUserIds: string[];
}

/** Thrown whenever Core's answer cannot be trusted; callers must fail closed. */
export class BookingCoreUnavailable extends Error {
  constructor(reason: string) {
    super("booking-core unavailable: " + reason);
  }
}

export const PASS_POSTS_CLIENT = Symbol("PASS_POSTS_CLIENT");
export interface PassPostsClient {
  /** Returns null only when Core positively answers 404. */
  getPassPost(postId: string): Promise<PassPostView | null>;
  getSocialSession?(sessionId: string): Promise<SocialSessionChatView | null>;
}

function parsePassPost(value: unknown, postId: string): PassPostView {
  const post = value as Record<string, unknown> | null;
  if (
    !post ||
    typeof post !== "object" ||
    post.id !== postId ||
    !isUuid(post.bookingId) ||
    typeof post.sellerUserId !== "string" ||
    post.sellerUserId.length < 1 ||
    post.sellerUserId.length > 128 ||
    !PASS_POST_STATUSES.includes(post.status as PassPostStatus) ||
    typeof post.expiresAt !== "string"
  )
    throw new BookingCoreUnavailable("unexpected pass post shape");
  return {
    id: post.id,
    bookingId: post.bookingId,
    sellerUserId: post.sellerUserId,
    status: post.status as PassPostStatus,
    expiresAt: post.expiresAt,
  };
}

function parseSocialSession(value: unknown, sessionId: string): SocialSessionChatView {
  const row = value as Record<string, unknown> | null;
  if (
    !row ||
    typeof row !== "object" ||
    row.id !== sessionId ||
    typeof row.title !== "string" ||
    typeof row.hostUserId !== "string" ||
    typeof row.status !== "string" ||
    !Array.isArray(row.memberUserIds) ||
    !row.memberUserIds.every((id) => typeof id === "string" && id.length >= 1 && id.length <= 128)
  ) {
    throw new BookingCoreUnavailable("unexpected social session shape");
  }
  return {
    id: row.id,
    title: row.title,
    hostUserId: row.hostUserId,
    status: row.status,
    memberUserIds: row.memberUserIds as string[],
  };
}

/** HTTP client for GET /internal/booking/pass-posts/{postId} with a client-credentials token. */
export class HttpPassPostsClient implements PassPostsClient {
  private readonly credentials?: M2mCredentials;
  private token?: () => Promise<string>;
  private readonly baseUrl?: string;

  constructor(
    env: NodeJS.ProcessEnv = process.env,
    private readonly transport: typeof fetch = fetch,
  ) {
    this.credentials = configuredM2m(env);
    if (this.credentials) this.token = this.newTokenSource(this.credentials);
    this.baseUrl = env.BOOKING_CORE_INTERNAL_URL?.replace(/\/+$/, "");
  }

  /** Shared package client: caches and coalesces tokens, and pins audience/scope to the M2M allowlist. */
  private newTokenSource(credentials: M2mCredentials) {
    return createM2mTokenClient(credentials, BOOKING_CORE_AUDIENCE, PASS_POSTS_READ_SCOPE, this.transport);
  }

  async getPassPost(postId: string): Promise<PassPostView | null> {
    if (!isUuid(postId)) return null;
    if (!this.baseUrl || !this.token) throw new BookingCoreUnavailable("not configured");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        const token = await this.token();
        response = await this.transport(`${this.baseUrl}/internal/booking/pass-posts/${postId}`, {
          headers: { Authorization: "Bearer " + token, Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
      } catch (error) {
        throw new BookingCoreUnavailable((error as Error).message);
      }
      if (response.status === 401 && attempt === 0) {
        // Cached service token may have been rotated or revoked: drop the cache by
        // starting a fresh token source, then retry once.
        this.token = this.newTokenSource(this.credentials!);
        continue;
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new BookingCoreUnavailable("status " + response.status);
      try {
        return parsePassPost(await response.json(), postId);
      } catch (error) {
        if (error instanceof BookingCoreUnavailable) throw error;
        throw new BookingCoreUnavailable("invalid JSON");
      }
    }
    throw new BookingCoreUnavailable("unauthorized");
  }

  async getSocialSession(sessionId: string): Promise<SocialSessionChatView | null> {
    if (!isUuid(sessionId)) return null;
    if (!this.baseUrl || !this.token) throw new BookingCoreUnavailable("not configured");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        const token = await this.token();
        response = await this.transport(`${this.baseUrl}/internal/booking/social-sessions/${sessionId}`, {
          headers: { Authorization: "Bearer " + token, Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
      } catch (error) {
        throw new BookingCoreUnavailable((error as Error).message);
      }
      if (response.status === 401 && attempt === 0) {
        this.token = this.newTokenSource(this.credentials!);
        continue;
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new BookingCoreUnavailable("status " + response.status);
      try {
        return parseSocialSession(await response.json(), sessionId);
      } catch (error) {
        if (error instanceof BookingCoreUnavailable) throw error;
        throw new BookingCoreUnavailable("invalid JSON");
      }
    }
    throw new BookingCoreUnavailable("unauthorized");
  }
}
