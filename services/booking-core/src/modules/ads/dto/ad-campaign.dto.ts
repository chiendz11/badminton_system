import { Type } from "class-transformer";
import {
  IsBoolean,
  IsDateString,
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

export class ListActiveAdsDto {
  @IsOptional()
  @IsIn(["HOME_BANNER", "TOURNAMENT_SPOTLIGHT", "CENTER_FEATURED"])
  placement?: "HOME_BANNER" | "TOURNAMENT_SPOTLIGHT" | "CENTER_FEATURED";
}

export class ListAdsDto {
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
  @IsIn(["PENDING", "PAID", "CANCELLED"])
  paymentStatus?: "PENDING" | "PAID" | "CANCELLED";

  @IsOptional()
  @IsIn(["HOME_BANNER", "TOURNAMENT_SPOTLIGHT", "CENTER_FEATURED"])
  placement?: "HOME_BANNER" | "TOURNAMENT_SPOTLIGHT" | "CENTER_FEATURED";
}

export class CreateAdCampaignDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  partnerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  partnerContact?: string;

  @IsOptional()
  @IsUUID("4")
  centerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  contentNewsId?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  summary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  targetUrl?: string;

  @IsOptional()
  @IsIn(["HOME_BANNER", "TOURNAMENT_SPOTLIGHT", "CENTER_FEATURED"])
  placement?: "HOME_BANNER" | "TOURNAMENT_SPOTLIGHT" | "CENTER_FEATURED";

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  endsAt!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500_000_000)
  feeAmount!: number;

  @IsOptional()
  @IsIn(["PENDING", "PAID", "CANCELLED"])
  paymentStatus?: "PENDING" | "PAID" | "CANCELLED";

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateAdCampaignDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  summary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  targetUrl?: string;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500_000_000)
  feeAmount?: number;

  @IsOptional()
  @IsIn(["PENDING", "PAID", "CANCELLED"])
  paymentStatus?: "PENDING" | "PAID" | "CANCELLED";

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
