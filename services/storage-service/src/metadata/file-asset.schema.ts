import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import type { HydratedDocument } from "mongoose";

export const FILE_ASSET_MODEL = "FileAsset";

export const ASSET_TYPES = [
  "AVATAR",
  "CENTER_LOGO",
  "COURT_IMAGE",
  "PRODUCT_IMAGE",
  "PAYMENT_PROOF",
  "INVOICE",
  "OTHER",
] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const ASSET_STATUSES = ["PENDING", "READY", "FAILED"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

@Schema({ collection: "file_assets", timestamps: true })
export class FileAsset {
  @Prop({ type: String, required: true })
  _id!: string;

  @Prop({ type: String, required: true, index: true })
  uploaderUserId!: string;

  @Prop({ type: String, required: false })
  centerId?: string;

  @Prop({ type: String, enum: ASSET_TYPES, required: true })
  type!: AssetType;

  @Prop({ type: String, required: true })
  mimeType!: string;

  @Prop({ type: Number, required: true })
  sizeBytes!: number;

  @Prop({ type: String, enum: ASSET_STATUSES, required: true, index: true })
  status!: AssetStatus;

  @Prop({ type: String, required: true })
  provider!: string;

  @Prop({ type: String, required: true })
  objectKey!: string;

  @Prop({ type: Boolean, required: true })
  isPublic!: boolean;

  @Prop({ type: String, required: false })
  publicUrl?: string;

  @Prop({ type: String, required: true })
  idempotencyKey!: string;

  @Prop({ type: String, required: true })
  requestHash!: string;

  @Prop({ type: Date, required: false })
  deletedAt?: Date;

  @Prop({ type: Date, required: false, index: true })
  deletePendingAt?: Date;

  @Prop({ type: String, required: false })
  errorReason?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type FileAssetDoc = HydratedDocument<FileAsset>;

export const FileAssetSchema = SchemaFactory.createForClass(FileAsset);

FileAssetSchema.index(
  { uploaderUserId: 1, idempotencyKey: 1 },
  { unique: true },
);
FileAssetSchema.index({ status: 1, createdAt: 1 });
