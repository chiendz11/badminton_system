import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from "class-validator";

export class CreateSocialSessionDto {
  @IsIn(["CENTER", "PLAYER"])
  hostType!: "CENTER" | "PLAYER";

  @ValidateIf((d: CreateSocialSessionDto) => d.hostType === "PLAYER")
  @IsUUID("4")
  bookingId?: string;

  @ValidateIf((d: CreateSocialSessionDto) => d.hostType === "CENTER")
  @IsUUID("4")
  centerId?: string;

  @ValidateIf((d: CreateSocialSessionDto) => d.hostType === "CENTER")
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID("4", { each: true })
  courtIds?: string[];

  @ValidateIf((d: CreateSocialSessionDto) => d.hostType === "CENTER")
  @IsString()
  @MinLength(10)
  @MaxLength(10)
  date?: string;

  @ValidateIf((d: CreateSocialSessionDto) => d.hostType === "CENTER")
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1440)
  startMinute?: number;

  @ValidateIf((d: CreateSocialSessionDto) => d.hostType === "CENTER")
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(1440)
  endMinute?: number;

  @IsString()
  @MinLength(3)
  @MaxLength(140)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(["ALL", "BEGINNER", "INTERMEDIATE", "ADVANCED"])
  skillLevel?: "ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED";

  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(40)
  maxPlayers!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5_000_000)
  feeMale!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5_000_000)
  feeFemale!: number;

  @IsIn(["PREPAID_QR", "PAY_AT_COURT"])
  paymentMode!: "PREPAID_QR" | "PAY_AT_COURT";

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(48)
  freeCancelBeforeHours?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  hostQrBankCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  hostQrAccountNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  hostQrAccountName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  hostQrImageUrl?: string;
}

export class ListSocialSessionsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  area?: string;

  @IsOptional()
  @IsUUID("4")
  centerId?: string;

  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(10)
  date?: string;

  @IsOptional()
  @IsIn(["ALL", "BEGINNER", "INTERMEDIATE", "ADVANCED"])
  skillLevel?: "ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED";

  @IsOptional()
  @IsIn(["OPEN", "FULL", "IN_PROGRESS", "COMPLETED", "CANCELLED"])
  status?: "OPEN" | "FULL" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";

  @IsOptional()
  @IsIn(["host", "joined"])
  mine?: "host" | "joined";

  @IsOptional()
  @IsIn(["true", "false"])
  hasAvailableSpots?: "true" | "false";
}

export class JoinSocialSessionDto {
  @IsIn(["MALE", "FEMALE"])
  gender!: "MALE" | "FEMALE";

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4)
  spotsCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class CheckInParticipantDto {
  @IsOptional()
  @IsBoolean()
  markPaid?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
