import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsUUID,
} from "class-validator";
import { ASSET_TYPES, type AssetType } from "../metadata/file-asset.schema";

const Trim = () =>
  Transform(({ value }) => (typeof value === "string" ? value.trim() : value));

export class UploadFileBodyDto {
  @Trim()
  @IsIn(ASSET_TYPES)
  type!: AssetType;

  @IsOptional()
  @Trim()
  @IsUUID()
  centerId?: string;
}

export class BulkFilesRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  fileIds!: string[];
}
