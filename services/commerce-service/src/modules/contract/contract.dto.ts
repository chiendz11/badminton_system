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
} from "class-validator";

export class ListPartnerContractsQueryDto {
  @IsOptional()
  @IsUUID()
  centerId?: string;

  @IsOptional()
  @IsIn(["ACTIVE", "EXPIRED", "SUSPENDED"])
  status?: "ACTIVE" | "EXPIRED" | "SUSPENDED";

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreatePartnerContractDto {
  @IsUUID()
  centerId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  managerId: string;

  @IsIn(["MONTHLY_3", "MONTHLY_6", "YEARLY_1"])
  packageType: "MONTHLY_3" | "MONTHLY_6" | "YEARLY_1";

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  monthlyFee: number;
}

export class UpdatePartnerContractStatusDto {
  @IsIn(["ACTIVE", "EXPIRED", "SUSPENDED"])
  status: "ACTIVE" | "EXPIRED" | "SUSPENDED";

  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  reason: string;
}