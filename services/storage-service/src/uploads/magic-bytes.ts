import { BadRequestException } from "@nestjs/common";
import type { AssetType } from "../metadata/file-asset.schema";

export interface DetectedBinary {
  mimeType: string;
  extension: string;
  resourceType: "image" | "raw";
}

const IMAGE_ONLY_TYPES: ReadonlySet<AssetType> = new Set([
  "AVATAR",
  "CENTER_LOGO",
  "COURT_IMAGE",
  "PRODUCT_IMAGE",
  "PAYMENT_PROOF",
]);

const ALLOWED_MIME_MAP: Readonly<Record<string, DetectedBinary>> = {
  "image/jpeg": { mimeType: "image/jpeg", extension: "jpg", resourceType: "image" },
  "image/png": { mimeType: "image/png", extension: "png", resourceType: "image" },
  "image/gif": { mimeType: "image/gif", extension: "gif", resourceType: "image" },
  "image/webp": { mimeType: "image/webp", extension: "webp", resourceType: "image" },
  "application/pdf": { mimeType: "application/pdf", extension: "pdf", resourceType: "raw" },
};

export function resolveAllowedMime(
  rawMimeType: string,
  assetType: AssetType,
): DetectedBinary {
  const normalized = rawMimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const entry = ALLOWED_MIME_MAP[normalized];
  if (!entry) {
    throw new BadRequestException(
      "Định dạng tệp không hợp lệ (chỉ chấp nhận JPEG, PNG, WebP, GIF hoặc PDF)",
    );
  }
  if (entry.mimeType === "application/pdf" && IMAGE_ONLY_TYPES.has(assetType)) {
    throw new BadRequestException(`Loại tệp ${assetType} chỉ chấp nhận hình ảnh`);
  }
  return entry;
}

export function isImageOnlyAssetType(assetType: AssetType): boolean {
  return IMAGE_ONLY_TYPES.has(assetType);
}

/** Inspects file magic bytes so spoofed MIME types or HTML/script payloads are rejected. */
export function detectMagicBytes(buffer: Buffer): DetectedBinary | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg", resourceType: "image" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: "image/png", extension: "png", resourceType: "image" };
  }

  // GIF: GIF87a or GIF89a
  if (
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).equals(Buffer.from("GIF87a")) ||
      buffer.subarray(0, 6).equals(Buffer.from("GIF89a")))
  ) {
    return { mimeType: "image/gif", extension: "gif", resourceType: "image" };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).equals(Buffer.from("RIFF")) &&
    buffer.subarray(8, 12).equals(Buffer.from("WEBP"))
  ) {
    return { mimeType: "image/webp", extension: "webp", resourceType: "image" };
  }

  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    return { mimeType: "application/pdf", extension: "pdf", resourceType: "raw" };
  }

  return null;
}

export function validateUploadedFile(
  file: { buffer?: Buffer; mimetype?: string; size?: number } | undefined,
  assetType: AssetType,
  maxBytes: number,
): DetectedBinary {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new BadRequestException("Thiếu tệp tải lên hoặc tệp rỗng");
  }
  if (file.buffer.length > maxBytes) {
    throw new BadRequestException(
      `Dung lượng tệp vượt quá giới hạn ${Math.floor(maxBytes / (1024 * 1024))}MB`,
    );
  }
  const detected = detectMagicBytes(file.buffer);
  if (!detected) {
    throw new BadRequestException(
      "Định dạng tệp không hợp lệ (chỉ chấp nhận JPEG, PNG, WebP, GIF hoặc PDF)",
    );
  }
  const declared = file.mimetype?.split(";")[0]?.trim().toLowerCase();
  if (
    declared &&
    declared !== "application/octet-stream" &&
    declared !== detected.mimeType
  ) {
    throw new BadRequestException("MIME type khai báo không khớp với nội dung tệp thực tế");
  }
  if (detected.mimeType === "application/pdf" && IMAGE_ONLY_TYPES.has(assetType)) {
    throw new BadRequestException(`Loại tệp ${assetType} chỉ chấp nhận hình ảnh`);
  }
  return detected;
}
