import { Type } from "class-transformer";
import {
  IsBoolean,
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
} from "class-validator";

export class ListSubscriptionPlansDto {
  @IsOptional()
  @IsIn(["true", "false"])
  includeInactive?: "true" | "false";
}

export class CreateSubscriptionPlanDto {
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9_-]+$/)
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsIn(["TRIAL", "MONTHLY", "QUARTERLY", "YEARLY"])
  billingCycle!: "TRIAL" | "MONTHLY" | "QUARTERLY" | "YEARLY";

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceVnd!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  maxCourts?: number | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateSubscriptionPlanDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  priceVnd?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  maxCourts?: number | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListSubscriptionsDto {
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
  @IsIn(["TRIAL", "PENDING_PAYMENT", "ACTIVE", "PAST_DUE", "SUSPENDED"])
  status?: "TRIAL" | "PENDING_PAYMENT" | "ACTIVE" | "PAST_DUE" | "SUSPENDED";
}

export class SubscriptionCheckoutDto {
  @IsOptional()
  @IsUUID("4")
  planId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  planCode?: string;
}
