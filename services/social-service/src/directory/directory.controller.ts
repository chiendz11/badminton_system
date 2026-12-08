import { Controller, Get, HttpCode, Inject, Put, Query, UseGuards } from "@nestjs/common";
import { Transform, Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from "class-validator";
import { AuthGuard } from "../common/auth/auth.guard";
import { CurrentActor } from "../common/auth/current-actor.decorator";
import type { VerifiedActor } from "../common/auth/verify-actor";
import { DirectoryService } from "./directory.service";

/** Control characters (C0/C1, incl. NUL) are dropped before the length and content checks. */
export const normalizeSearchQuery = (value: unknown) =>
  typeof value === "string" ? value.replace(/\p{Cc}/gu, "").trim() : value;

/** At least two letters or digits anywhere: a query of only punctuation would match the whole directory. */
export const SEARCHABLE_QUERY = /[\p{L}\p{N}][^]*[\p{L}\p{N}]/u;

export class UserSearchQueryDto {
  @Transform(({ value }) => normalizeSearchQuery(value))
  @IsString()
  @Length(2, 100)
  @Matches(SEARCHABLE_QUERY, { message: "q phải có ít nhất 2 chữ cái hoặc chữ số" })
  q!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}

@Controller()
@UseGuards(AuthGuard)
export class DirectoryController {
  constructor(@Inject(DirectoryService) private readonly directory: DirectoryService) {}

  /** Idempotent: indexes the caller's own displayName from the verified token. */
  @Put("directory/me")
  @HttpCode(204)
  async upsertMe(@CurrentActor() actor: VerifiedActor): Promise<void> {
    await this.directory.upsertSelf(actor);
  }

  @Get("users/search")
  search(@CurrentActor() actor: VerifiedActor, @Query() query: UserSearchQueryDto) {
    return this.directory.search(actor.userId, query.q, query.limit ?? 10);
  }
}
