import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export const RECONCILE_RESOLUTIONS = [
  "RESTORE_BOOKING",
  "REFUNDED_DIRECTLY",
  "RESCHEDULED",
] as const;
export type ReconcileResolution = (typeof RECONCILE_RESOLUTIONS)[number];

export class ReconcilePaymentDto {
  @IsString()
  @IsIn(RECONCILE_RESOLUTIONS)
  resolution!: ReconcileResolution;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  refundProofFileId?: string;
}
