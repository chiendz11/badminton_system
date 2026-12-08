import {
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class CheckoutDto {
  @IsUUID("4") bookingId!: string;
}

/** Contract VerifiedPaymentEvent; only accepted from trusted M2M callers. */
export class VerifiedPaymentEventDto {
  @IsString() @MinLength(1) @MaxLength(256) providerEventId!: string;
  @IsString() @Matches(/^[1-9]\d{0,15}$/) providerOrderCode!: string;
  @IsUUID("4") paymentAttemptId!: string;
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER) amount!: number;
  @IsIn(["VND"]) currency!: "VND";
  @IsIn(["SUCCEEDED", "FAILED"]) result!: "SUCCEEDED" | "FAILED";
  @IsISO8601({ strict: true }) occurredAt!: string;
}
