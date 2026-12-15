import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class CreatePartnerApplicationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  applicantName!: string;

  @IsEmail()
  @MaxLength(254)
  applicantEmail!: string;

  @IsString()
  @Matches(/^\+?[0-9 ()-]{8,20}$/, {
    message: "Số điện thoại đối tác không hợp lệ",
  })
  applicantPhone!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(150)
  centerName!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(300)
  address!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  totalCourts!: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  documentFileIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  requestedPlanCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CreateBranchApplicationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  centerName!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(300)
  address!: string;

  @IsString()
  @Matches(/^\+?[0-9 ()-]{8,20}$/, {
    message: "Số điện thoại chi nhánh không hợp lệ",
  })
  applicantPhone!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  totalCourts!: number;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  applicantName?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  applicantEmail?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  documentFileIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  requestedPlanCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class PartnerApplicationListDto {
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
  @IsIn(["PENDING_REVIEW", "APPROVED", "REJECTED"])
  status?: "PENDING_REVIEW" | "APPROVED" | "REJECTED";

  @IsOptional()
  @IsIn(["NEW_PARTNER", "ADD_BRANCH"])
  type?: "NEW_PARTNER" | "ADD_BRANCH";

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ApprovePartnerApplicationDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  planCode?: string;

  @IsOptional()
  @IsIn(["TRIAL", "PENDING_PAYMENT"])
  initialStatus?: "TRIAL" | "PENDING_PAYMENT";

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  trialDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reviewNote?: string;
}

export class RejectPartnerApplicationDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reviewNote!: string;
}
