import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

export const CENTER_PAYMENT_MODES = ["VIETQR_MANUAL", "PAYOS_AUTO"] as const;
export type CenterPaymentModeDtoValue = (typeof CENTER_PAYMENT_MODES)[number];

export class UpsertCenterPaymentConfigDto {
  @IsString()
  @IsIn(CENTER_PAYMENT_MODES)
  mode: CenterPaymentModeDtoValue = "VIETQR_MANUAL";

  @IsString()
  @Matches(/^[0-9]{4,12}$/, {
    message: "Mã ngân hàng VietQR (BIN) phải gồm 4–12 chữ số",
  })
  bankBin!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9]{4,32}$/, {
    message: "Số tài khoản phải gồm 4–32 ký tự chữ/số",
  })
  bankAccountNo!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  bankAccountName!: string;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  payosClientId?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  payosApiKey?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  payosChecksumKey?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(72)
  currentPassword?: string;
}
