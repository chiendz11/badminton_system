import { Transform } from "class-transformer";
import { IsString, IsUUID } from "class-validator";

export class FriendshipRequestDto {
  /**
   * Identity user ids are UUIDs (Postgres uuid, lower-case). The id is trimmed and lower-cased before
   * validation so "ABC..." and "abc..." are the same person (SELF_FRIENDSHIP, pairKey, duplicates).
   */
  @Transform(({ value }) => (typeof value === "string" ? value.trim().toLowerCase() : value))
  @IsString()
  @IsUUID()
  targetUserId!: string;
}
