import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export class StockReceiptItemDto {
  @IsUUID()
  productId: string;

  @IsInt()
  @Min(1)
  quantityImport: number;

  @IsInt()
  @Min(1)
  unitImportQuantity: number;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  importPrice: number;
}

export class CreateStockReceiptDto {
  @IsUUID()
  centerId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => StockReceiptItemDto)
  items: StockReceiptItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  supplier?: string;
}