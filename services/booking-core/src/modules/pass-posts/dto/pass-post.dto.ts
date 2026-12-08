import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from "class-validator";

export const PASS_STATUSES = [
  "ACTIVE",
  "SOLD",
  "EXPIRED",
  "CANCELLED",
] as const;
export type PassStatus = (typeof PASS_STATUSES)[number];

/** `resalePrice` is a Postgres int4 column. */
export const MAX_RESALE_PRICE = 2147483647;

/**
 * Optional, but `null` is not "absent": unlike @IsOptional(), only an
 * undefined (missing) field skips validation, so `null` fails with 400.
 */
const OptionalNotNull = () =>
  ValidateIf((_object: object, value: unknown) => value !== undefined);

export class CreatePassPostDto {
  @IsUUID("4") bookingId!: string;
  @IsInt() @Min(0) @Max(MAX_RESALE_PRICE) resalePrice!: number;
  @OptionalNotNull() @IsString() @MaxLength(2000) description?: string;
}

/** PATCH body: same price/description rules as CreatePassPostDto, both optional. */
export class UpdatePassPostDto {
  @OptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(MAX_RESALE_PRICE)
  resalePrice?: number;
  @OptionalNotNull() @IsString() @MaxLength(2000) description?: string;
}

export class TransferPassPostDto {
  @IsString() @MinLength(1) @MaxLength(128) receiverUserId!: string;
}

export class PassPostListDto {
  @IsOptional() @IsUUID("4") centerId?: string;
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
  @IsOptional() @IsIn(PASS_STATUSES) status?: PassStatus;
  @IsOptional() @IsIn(["true", "false"]) mine?: "true" | "false";
  @IsOptional() @IsString() @MaxLength(256) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}

export class InterestListDto {
  @IsOptional() @IsString() @MaxLength(256) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}
