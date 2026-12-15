import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class CreateDisputeDto {
  @IsIn([
    "QR_NOT_APPROVED",
    "DOUBLE_BOOKING",
    "PASS_SCAM",
    "COURT_QUALITY",
    "OTHER",
  ])
  category!:
    | "QR_NOT_APPROVED"
    | "DOUBLE_BOOKING"
    | "PASS_SCAM"
    | "COURT_QUALITY"
    | "OTHER";

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  description!: string;

  @IsOptional()
  @IsUUID("4")
  centerId?: string;

  @IsOptional()
  @IsUUID("4")
  bookingId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  evidenceFileIds?: string[];
}

export class ListDisputesDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @IsIn(["OPEN", "UNDER_REVIEW", "RESOLVED", "REJECTED"])
  status?: "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";

  @IsOptional()
  @IsIn([
    "QR_NOT_APPROVED",
    "DOUBLE_BOOKING",
    "PASS_SCAM",
    "COURT_QUALITY",
    "OTHER",
  ])
  category?:
    | "QR_NOT_APPROVED"
    | "DOUBLE_BOOKING"
    | "PASS_SCAM"
    | "COURT_QUALITY"
    | "OTHER";
}

export class ResolveDisputeDto {
  @IsIn(["UNDER_REVIEW", "RESOLVED", "REJECTED"])
  status!: "UNDER_REVIEW" | "RESOLVED" | "REJECTED";

  @IsIn(["NONE", "WARN_CENTER", "SUSPEND_CENTER", "WARN_USER"])
  actionTaken!: "NONE" | "WARN_CENTER" | "SUSPEND_CENTER" | "WARN_USER";

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  resolutionNote!: string;
}
