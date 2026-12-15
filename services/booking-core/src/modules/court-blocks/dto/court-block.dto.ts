import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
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

export const COURT_BLOCK_TYPES = ["MAINTENANCE", "INTERNAL_EVENT"] as const;
export type CourtBlockTypeDtoValue = (typeof COURT_BLOCK_TYPES)[number];

export class CreateCourtBlockDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID("4", { each: true })
  courtIds!: string[];

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsInt()
  @Min(0)
  @Max(1380)
  startMinute!: number;

  @IsInt()
  @Min(60)
  @Max(1440)
  endMinute!: number;

  @IsString()
  @IsIn(COURT_BLOCK_TYPES)
  type!: CourtBlockTypeDtoValue;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ListCourtBlocksDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}
