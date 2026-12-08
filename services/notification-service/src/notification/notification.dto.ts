import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export class ListNotificationsQuery {
  @IsOptional()
  @Transform(({ value }) => (value === "true" ? true : value === "false" ? false : value))
  @IsBoolean()
  unread?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** DELETE /notifications only clears read notifications: `read=true` is required so nothing else is wiped by accident. */
export class DeleteNotificationsQuery {
  @Transform(({ value }) => (value === "true" ? true : value === "false" ? false : value))
  @Equals(true, { message: "Chỉ hỗ trợ xoá các thông báo đã đọc: cần tham số read=true" })
  read!: true;
}

/** Strings are trimmed before validation so a title of spaces is empty (400) and limits apply to the visible text. */
const Trim = () => Transform(({ value }) => (typeof value === "string" ? value.trim() : value));
/** UUIDs are compared as stored (lower case); "A1B2…" would otherwise pass @IsUUID and then never match. */
const LowerCase = () =>
  Transform(({ value }) =>
    typeof value === "string"
      ? value.toLowerCase()
      : Array.isArray(value)
        ? value.map((item) => (typeof item === "string" ? item.toLowerCase() : item))
        : value,
  );

const PRIORITIES = ["NORMAL", "HIGH", "URGENT"] as const;
const AUDIENCES = ["ALL", "MANAGERS", "PLAYERS"] as const;
const ACTIONS = ["NOTICE_ONLY", "REFUND_PENDING", "RELOCATE"] as const;

export class BroadcastNotificationRequest {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsIn(AUDIENCES)
  targetAudience?: (typeof AUDIENCES)[number];

  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: (typeof PRIORITIES)[number];
}

export class UrgentNotificationRequest {
  @LowerCase()
  @IsUUID()
  centerId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "date phải có dạng YYYY-MM-DD" })
  date!: string;

  @IsOptional()
  @LowerCase()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  courtIds?: string[];

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsIn(ACTIONS)
  actionRequired?: (typeof ACTIONS)[number];
}
