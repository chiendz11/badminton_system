import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { SelectionDto } from "../../reservations/dto/reservation.dto";

export const COUNTER_CHANNELS = ["PHONE_BOOKING", "WALK_IN"] as const;
export type CounterChannel = (typeof COUNTER_CHANNELS)[number];

export class CounterBookingDto {
  @IsUUID("4")
  centerId!: string;

  @IsString()
  @IsIn(COUNTER_CHANNELS)
  channel!: CounterChannel;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => SelectionDto)
  selections!: SelectionDto[];

  @IsString()
  @MinLength(1)
  @MaxLength(150)
  customerName!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(20)
  customerPhone!: string;

  @IsOptional()
  @IsBoolean()
  payNow?: boolean;

  @IsOptional()
  @IsBoolean()
  trustedCustomerPayLater?: boolean;
}

export class ManualPaymentProofDto {
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  billImageFileId!: string;
}

export class ReasonRequiredDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class CheckInBookingDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class RescheduleBookingDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => SelectionDto)
  selections!: SelectionDto[];

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
