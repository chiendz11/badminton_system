import { Inject, Injectable, OnApplicationBootstrap } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { AppError } from "../common/http/app-error";
import { Telemetry } from "../common/observability/telemetry";
import type { VerifiedActor } from "../common/auth/verify-actor";
import { MODELS, pairKey, type FriendshipDoc } from "../persistence/schemas";
import { DirectoryUnavailableError, USER_DIRECTORY, type DirectoryHit, type UserDirectory } from "./user-directory";

export type FriendStatus = "NONE" | "FRIENDS" | "REQUESTED" | "INCOMING";

export interface UserSearchItem {
  userId: string;
  displayName: string;
  friendStatus: FriendStatus;
  friendshipId?: string;
}

export const directoryUnavailable = () =>
  new AppError(503, "DIRECTORY_UNAVAILABLE", "Tạm thời không tìm được người dùng, vui lòng thử lại sau");

/**
 * Relationship of `actorUserId` to the other side of `friendship` as shown in search results.
 * REJECTED/BLOCKED pairs are hidden (null): there is no action the searcher can take on them.
 */
export function friendStatusOf(
  actorUserId: string,
  friendship: Pick<FriendshipDoc, "id" | "requesterUserId" | "status"> | undefined,
): { friendStatus: FriendStatus; friendshipId?: string } | null {
  if (!friendship) return { friendStatus: "NONE" };
  switch (friendship.status) {
    case "ACCEPTED":
      return { friendStatus: "FRIENDS", friendshipId: friendship.id };
    case "PENDING":
      return {
        friendStatus: friendship.requesterUserId === actorUserId ? "REQUESTED" : "INCOMING",
        friendshipId: friendship.id,
      };
    default:
      return null;
  }
}

@Injectable()
export class DirectoryService implements OnApplicationBootstrap {
  constructor(
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @InjectModel(MODELS.Friendship) private readonly friendships: Model<FriendshipDoc>,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  /** Best effort: Meilisearch being down at startup must not stop the rest of social-service. */
  onApplicationBootstrap() {
    if (!this.directory.enabled) {
      this.telemetry.logger.info("directory.disabled_without_meili_url");
      return;
    }
    void this.directory
      .ensureIndex()
      .catch((err) => this.telemetry.logger.warn({ err }, "directory.ensure_index_failed"));
  }

  /** Indexes the caller from their own verified claims (displayName = JWT `name`). */
  async upsertSelf(actor: VerifiedActor): Promise<void> {
    const displayName = actor.name.trim();
    try {
      await this.directory.upsertSelf({ userId: actor.userId, displayName: displayName || actor.userId, role: actor.role });
    } catch (error) {
      if (error instanceof DirectoryUnavailableError) throw directoryUnavailable();
      throw error;
    }
  }

  async search(actorUserId: string, query: string, limit: number): Promise<{ items: UserSearchItem[] }> {
    let hits: DirectoryHit[];
    try {
      hits = await this.directory.search(query, { excludeUserId: actorUserId, limit });
    } catch (error) {
      if (error instanceof DirectoryUnavailableError) throw directoryUnavailable();
      throw error;
    }
    if (hits.length === 0) return { items: [] };
    const rows = await this.friendships
      .find({ pairKey: { $in: hits.map((hit) => pairKey(actorUserId, hit.userId)) } })
      .lean<FriendshipDoc[]>();
    const byPair = new Map(rows.map((row) => [row.pairKey, row]));
    const items: UserSearchItem[] = [];
    for (const hit of hits) {
      const status = friendStatusOf(actorUserId, byPair.get(pairKey(actorUserId, hit.userId)));
      if (status) items.push({ userId: hit.userId, displayName: hit.displayName, ...status });
    }
    return { items };
  }
}
