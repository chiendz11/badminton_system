import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  NotImplementedException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import {
  canDeleteAsset,
  canReadAsset,
  canUploadAsset,
  isPublicAssetType,
} from "../authorization/file-policy";
import { Telemetry } from "../common/telemetry";
import { STORAGE_CONFIG, type StorageConfig } from "../config";
import {
  FILE_ASSET_MODEL,
  type AssetType,
  type FileAsset,
  type FileAssetDoc,
} from "../metadata/file-asset.schema";
import {
  STORAGE_PROVIDER_TOKEN,
  type ObjectStorageProvider,
} from "../providers/storage-provider.interface";
import {
  detectMagicBytes,
  isImageOnlyAssetType,
  resolveAllowedMime,
  validateUploadedFile,
} from "../uploads/magic-bytes";
import type { PresignUploadBodyDto, UploadFileBodyDto } from "./files.dto";

const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_PENDING_MS = 10 * 60_000;

export interface FileMetadataView {
  id: string;
  uploaderUserId: string;
  type: AssetType;
  mimeType: string;
  sizeBytes: number;
  status: "PENDING" | "READY" | "FAILED";
  url?: string;
}

export interface PresignUploadView {
  fileId: string;
  uploadUrl?: string;
  method?: "PUT";
  headers?: Record<string, string>;
  expiresInSeconds?: number;
  alreadyReady?: boolean;
  file?: FileMetadataView;
}

export interface UploadedMulterFile {
  buffer?: Buffer;
  mimetype?: string;
  size?: number;
}

@Injectable()
export class FilesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectModel(FILE_ASSET_MODEL) private readonly assets: Model<FileAssetDoc>,
    @Inject(STORAGE_PROVIDER_TOKEN) private readonly provider: ObjectStorageProvider,
    @Inject(STORAGE_CONFIG) private readonly config: StorageConfig,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      void this.reconcilePending().catch((err) => {
        this.telemetry.logger.warn({ err: String(err) }, "storage.reconcile.failed");
      });
    }, this.config.reconcileIntervalMs);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private assertIdempotencyKey(raw: string | undefined): string {
    const key = raw?.trim();
    if (!key || !IDEMPOTENCY_PATTERN.test(key)) {
      throw new BadRequestException("Thiếu hoặc sai định dạng header Idempotency-Key");
    }
    return key;
  }

  private assertUuid(value: string, label: string): string {
    const normalized = value.trim().toLowerCase();
    if (!UUID_PATTERN.test(normalized)) {
      throw new BadRequestException(`${label} không đúng định dạng UUID`);
    }
    return normalized;
  }

  private hashRequest(
    type: AssetType,
    centerId: string | undefined,
    buffer: Buffer,
  ): string {
    const fileDigest = createHash("sha256").update(buffer).digest("hex");
    return createHash("sha256")
      .update(
        JSON.stringify({
          type,
          centerId: centerId?.toLowerCase() ?? null,
          fileDigest,
          sizeBytes: buffer.length,
        }),
      )
      .digest("hex");
  }

  private async toView(asset: FileAsset): Promise<FileMetadataView> {
    let url: string | undefined;
    if (asset.status === "READY") {
      url = await this.provider.resolveUrl(asset.objectKey, {
        mimeType: asset.mimeType,
        isPublic: asset.isPublic,
        publicUrl: asset.publicUrl,
      });
    }
    return {
      id: asset._id,
      uploaderUserId: asset.uploaderUserId,
      type: asset.type,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      status: asset.status,
      ...(url ? { url } : {}),
    };
  }

  async upload(
    actor: Actor,
    rawIdempotencyKey: string | undefined,
    dto: UploadFileBodyDto,
    file: UploadedMulterFile | undefined,
  ): Promise<FileMetadataView> {
    const idempotencyKey = this.assertIdempotencyKey(rawIdempotencyKey);
    if (!canUploadAsset(actor, dto.type)) {
      throw new ForbiddenException("Bạn không có quyền tải lên loại tài nguyên này");
    }

    const detected = validateUploadedFile(file, dto.type, this.config.maxFileSizeBytes);
    const buffer = file!.buffer!;
    const requestHash = this.hashRequest(dto.type, dto.centerId, buffer);

    const existing = await this.assets
      .findOne({ uploaderUserId: actor.userId, idempotencyKey })
      .lean<FileAsset>()
      .exec();
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException(
          "Idempotency-Key đã được sử dụng cho nội dung tải lên khác",
        );
      }
      if (existing.deletedAt || existing.deletePendingAt) {
        throw new ConflictException("Tệp gắn với Idempotency-Key này đã bị xóa");
      }
      if (existing.status === "READY") {
        return this.toView(existing);
      }
      if (existing.status === "PENDING") {
        throw new ConflictException("Yêu cầu tải lên với Idempotency-Key này đang xử lý");
      }
      throw new ServiceUnavailableException(
        "Lần tải lên trước thất bại, vui lòng thử lại với Idempotency-Key mới",
      );
    }

    const fileId = randomUUID();
    const isPublic = isPublicAssetType(dto.type);
    const objectKey = `${dto.type.toLowerCase()}/${actor.userId}/${fileId}.${detected.extension}`;

    try {
      await this.assets.create({
        _id: fileId,
        uploaderUserId: actor.userId,
        centerId: dto.centerId?.toLowerCase(),
        type: dto.type,
        mimeType: detected.mimeType,
        sizeBytes: buffer.length,
        status: "PENDING",
        provider: this.provider.name,
        objectKey,
        isPublic,
        idempotencyKey,
        requestHash,
      });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) {
        throw new ConflictException("Yêu cầu tải lên trùng Idempotency-Key đang được xử lý");
      }
      throw error;
    }

    try {
      const uploaded = await this.provider.upload({
        objectKey,
        buffer,
        mimeType: detected.mimeType,
        resourceType: detected.resourceType,
        isPublic,
      });
      const updated = await this.assets
        .findOneAndUpdate(
          { _id: fileId, status: "PENDING" },
          {
            $set: {
              status: "READY",
              ...(uploaded.publicUrl ? { publicUrl: uploaded.publicUrl } : {}),
            },
          },
          { new: true },
        )
        .lean<FileAsset>()
        .exec();

      this.telemetry.metrics.uploadsTotal.inc({
        provider: this.provider.name,
        type: dto.type,
        outcome: "ready",
      });
      return this.toView(
        updated ?? {
          _id: fileId,
          uploaderUserId: actor.userId,
          type: dto.type,
          mimeType: detected.mimeType,
          sizeBytes: buffer.length,
          status: "READY",
          provider: this.provider.name,
          objectKey,
          isPublic,
          publicUrl: uploaded.publicUrl,
          idempotencyKey,
          requestHash,
        },
      );
    } catch (error) {
      await this.assets
        .updateOne(
          { _id: fileId, status: "PENDING" },
          { $set: { status: "FAILED", errorReason: String(error).slice(0, 500) } },
        )
        .catch(() => undefined);
      await this.provider
        .delete(objectKey, { mimeType: detected.mimeType, isPublic })
        .catch(() => undefined);
      this.telemetry.metrics.uploadsTotal.inc({
        provider: this.provider.name,
        type: dto.type,
        outcome: "failed",
      });
      this.telemetry.logger.warn(
        { fileId, provider: this.provider.name, err: String(error) },
        "storage.upload.provider_failed",
      );
      throw new ServiceUnavailableException(
        "Không thể tải tệp lên kho lưu trữ, vui lòng thử lại",
      );
    }
  }

  async presignUpload(
    actor: Actor,
    rawIdempotencyKey: string | undefined,
    dto: PresignUploadBodyDto,
  ): Promise<PresignUploadView> {
    const idempotencyKey = this.assertIdempotencyKey(rawIdempotencyKey);
    if (!canUploadAsset(actor, dto.type)) {
      throw new ForbiddenException("Bạn không có quyền tải lên loại tài nguyên này");
    }
    if (dto.sizeBytes > this.config.maxFileSizeBytes) {
      throw new BadRequestException(
        `Dung lượng tệp vượt quá giới hạn ${Math.floor(this.config.maxFileSizeBytes / (1024 * 1024))}MB`,
      );
    }
    const allowed = resolveAllowedMime(dto.mimeType, dto.type);
    if (!this.provider.createPresignedUpload) {
      throw new NotImplementedException(
        "Nhà cung cấp lưu trữ hiện tại không hỗ trợ Presigned PUT trực tiếp",
      );
    }

    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          presign: true,
          type: dto.type,
          centerId: dto.centerId?.toLowerCase() ?? null,
          mimeType: allowed.mimeType,
          sizeBytes: dto.sizeBytes,
        }),
      )
      .digest("hex");

    const existing = await this.assets
      .findOne({ uploaderUserId: actor.userId, idempotencyKey })
      .lean<FileAsset>()
      .exec();
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException(
          "Idempotency-Key đã được sử dụng cho nội dung tải lên khác",
        );
      }
      if (existing.deletedAt || existing.deletePendingAt) {
        throw new ConflictException("Tệp gắn với Idempotency-Key này đã bị xóa");
      }
      if (existing.status === "READY") {
        return {
          fileId: existing._id,
          alreadyReady: true,
          file: await this.toView(existing),
        };
      }
      if (existing.status === "PENDING") {
        const signed = await this.provider.createPresignedUpload({
          objectKey: existing.objectKey,
          mimeType: existing.mimeType,
          isPublic: existing.isPublic,
        });
        return {
          fileId: existing._id,
          uploadUrl: signed.uploadUrl,
          method: "PUT",
          headers: signed.headers,
          expiresInSeconds: signed.expiresInSeconds,
        };
      }
      throw new ServiceUnavailableException(
        "Lần tải lên trước thất bại, vui lòng thử lại với Idempotency-Key mới",
      );
    }

    const fileId = randomUUID();
    const isPublic = isPublicAssetType(dto.type);
    const objectKey = `${dto.type.toLowerCase()}/${actor.userId}/${fileId}.${allowed.extension}`;

    try {
      await this.assets.create({
        _id: fileId,
        uploaderUserId: actor.userId,
        centerId: dto.centerId?.toLowerCase(),
        type: dto.type,
        mimeType: allowed.mimeType,
        sizeBytes: dto.sizeBytes,
        status: "PENDING",
        provider: this.provider.name,
        objectKey,
        isPublic,
        idempotencyKey,
        requestHash,
      });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) {
        throw new ConflictException("Yêu cầu tải lên trùng Idempotency-Key đang được xử lý");
      }
      throw error;
    }

    const signed = await this.provider.createPresignedUpload({
      objectKey,
      mimeType: allowed.mimeType,
      isPublic,
    });
    return {
      fileId,
      uploadUrl: signed.uploadUrl,
      method: "PUT",
      headers: signed.headers,
      expiresInSeconds: signed.expiresInSeconds,
    };
  }

  async completeUpload(actor: Actor, rawFileId: string): Promise<FileMetadataView> {
    const fileId = this.assertUuid(rawFileId, "fileId");
    const asset = await this.assets
      .findOne({ _id: fileId, deletedAt: { $exists: false } })
      .lean<FileAsset>()
      .exec();
    if (!asset) {
      throw new NotFoundException("Không tìm thấy tệp");
    }
    if (actor.role !== "super_admin" && asset.uploaderUserId !== actor.userId) {
      throw new ForbiddenException("Bạn không có quyền xác nhận tệp này");
    }
    if (asset.status === "READY") {
      return this.toView(asset);
    }
    if (asset.status !== "PENDING") {
      throw new ConflictException("Phiên tải lên này đã kết thúc hoặc thất bại");
    }
    if (!this.provider.inspectObject) {
      throw new NotImplementedException(
        "Nhà cung cấp lưu trữ hiện tại không hỗ trợ xác minh tệp trực tiếp",
      );
    }

    const inspected = await this.provider.inspectObject(asset.objectKey);
    if (!inspected.exists) {
      throw new BadRequestException(
        "Chưa tìm thấy tệp trên kho lưu trữ S3, vui lòng tải tệp lên trước khi xác nhận",
      );
    }

    const failAndCleanup = async (reason: string): Promise<never> => {
      await this.provider
        .delete(asset.objectKey, { mimeType: asset.mimeType, isPublic: asset.isPublic })
        .catch(() => undefined);
      await this.assets
        .updateOne(
          { _id: fileId, status: "PENDING" },
          { $set: { status: "FAILED", errorReason: reason.slice(0, 500) } },
        )
        .catch(() => undefined);
      this.telemetry.metrics.uploadsTotal.inc({
        provider: this.provider.name,
        type: asset.type,
        outcome: "failed",
      });
      throw new BadRequestException(reason);
    };

    const actualSize = inspected.contentLength ?? 0;
    if (actualSize <= 0 || actualSize > this.config.maxFileSizeBytes) {
      return failAndCleanup(
        `Dung lượng tệp không hợp lệ hoặc vượt quá giới hạn ${Math.floor(this.config.maxFileSizeBytes / (1024 * 1024))}MB`,
      );
    }

    const detected = inspected.headBytes ? detectMagicBytes(inspected.headBytes) : null;
    if (!detected) {
      return failAndCleanup(
        "Định dạng tệp không hợp lệ (chỉ chấp nhận JPEG, PNG, WebP, GIF hoặc PDF)",
      );
    }
    if (detected.mimeType === "application/pdf" && isImageOnlyAssetType(asset.type)) {
      return failAndCleanup(`Loại tệp ${asset.type} chỉ chấp nhận hình ảnh`);
    }
    if (detected.mimeType !== asset.mimeType) {
      return failAndCleanup("MIME type khai báo không khớp với nội dung tệp thực tế");
    }

    const publicUrl =
      asset.isPublic && this.config.s3.publicBaseUrl
        ? `${this.config.s3.publicBaseUrl}/${asset.objectKey}`
        : undefined;
    const updated = await this.assets
      .findOneAndUpdate(
        { _id: fileId, status: "PENDING" },
        {
          $set: {
            status: "READY",
            sizeBytes: actualSize,
            ...(publicUrl ? { publicUrl } : {}),
          },
        },
        { new: true },
      )
      .lean<FileAsset>()
      .exec();

    this.telemetry.metrics.uploadsTotal.inc({
      provider: this.provider.name,
      type: asset.type,
      outcome: "ready",
    });
    return this.toView(
      updated ?? {
        ...asset,
        status: "READY",
        sizeBytes: actualSize,
        ...(publicUrl ? { publicUrl } : {}),
      },
    );
  }

  async getById(actor: Actor, rawFileId: string): Promise<FileMetadataView> {
    const fileId = this.assertUuid(rawFileId, "fileId");
    const asset = await this.assets
      .findOne({ _id: fileId, deletedAt: { $exists: false } })
      .lean<FileAsset>()
      .exec();
    if (!asset || asset.deletePendingAt) {
      throw new NotFoundException("Không tìm thấy tệp");
    }
    if (!canReadAsset(actor, asset)) {
      throw new ForbiddenException("Bạn không có quyền truy cập tệp này");
    }
    return this.toView(asset);
  }

  async bulkUrls(
    actor: Actor,
    fileIds: string[],
  ): Promise<{ items: FileMetadataView[]; nextCursor: null }> {
    return this.resolveBulk(fileIds, {}, (asset) => {
      if (!canReadAsset(actor, asset)) {
        throw new ForbiddenException("Bạn không có quyền truy cập một hoặc nhiều tệp được yêu cầu");
      }
    });
  }

  /** Resolves only READY public assets (e.g., center logos/court photos) without user auth. */
  async publicUrls(
    fileIds: string[],
  ): Promise<{ items: FileMetadataView[]; nextCursor: null }> {
    return this.resolveBulk(fileIds, { isPublic: true });
  }

  private async resolveBulk(
    fileIds: string[],
    extraFilter: Record<string, unknown>,
    authorize?: (asset: FileAsset) => void,
  ): Promise<{ items: FileMetadataView[]; nextCursor: null }> {
    const normalizedIds = fileIds.map((id) => id.toLowerCase());
    const found = await this.assets
      .find({
        _id: { $in: normalizedIds },
        status: "READY",
        deletedAt: { $exists: false },
        deletePendingAt: { $exists: false },
        ...extraFilter,
      })
      .lean<FileAsset[]>()
      .exec();

    const byId = new Map(found.map((asset) => [asset._id, asset]));
    const items: FileMetadataView[] = [];
    for (const id of normalizedIds) {
      const asset = byId.get(id);
      if (!asset) continue;
      if (authorize) authorize(asset);
      items.push(await this.toView(asset));
    }
    return { items, nextCursor: null };
  }

  async remove(actor: Actor, rawFileId: string): Promise<void> {
    const fileId = this.assertUuid(rawFileId, "fileId");
    const asset = await this.assets
      .findOne({ _id: fileId, deletedAt: { $exists: false } })
      .lean<FileAsset>()
      .exec();
    if (!asset) {
      throw new NotFoundException("Không tìm thấy tệp");
    }
    if (!canDeleteAsset(actor, asset)) {
      throw new ForbiddenException("Bạn không có quyền xóa tệp này");
    }

    await this.assets.updateOne(
      { _id: fileId },
      { $set: { deletePendingAt: new Date() } },
    );
    try {
      await this.provider.delete(asset.objectKey, {
        mimeType: asset.mimeType,
        isPublic: asset.isPublic,
      });
      await this.assets.updateOne(
        { _id: fileId },
        { $set: { deletedAt: new Date() } },
      );
    } catch (error) {
      this.telemetry.logger.warn(
        { fileId, provider: this.provider.name, err: String(error) },
        "storage.delete.provider_failed",
      );
      throw new ServiceUnavailableException(
        "Không thể xóa tệp khỏi kho lưu trữ, đã đưa vào hàng đợi đối soát",
      );
    }
  }

  /** Reconciles orphaned PENDING uploads (>10m) and failed provider deletions. */
  async reconcilePending(now = new Date()): Promise<number> {
    let cleaned = 0;
    const staleBefore = new Date(now.getTime() - STALE_PENDING_MS);
    const staleUploads = await this.assets
      .find({ status: "PENDING", createdAt: { $lte: staleBefore } })
      .limit(50)
      .lean<FileAsset[]>()
      .exec();
    for (const asset of staleUploads) {
      await this.provider
        .delete(asset.objectKey, { mimeType: asset.mimeType, isPublic: asset.isPublic })
        .catch(() => undefined);
      await this.assets.updateOne(
        { _id: asset._id, status: "PENDING" },
        { $set: { status: "FAILED", errorReason: "Reconciled stale PENDING upload" } },
      );
      cleaned++;
    }

    const pendingDeletes = await this.assets
      .find({ deletePendingAt: { $exists: true }, deletedAt: { $exists: false } })
      .limit(50)
      .lean<FileAsset[]>()
      .exec();
    for (const asset of pendingDeletes) {
      try {
        await this.provider.delete(asset.objectKey, {
          mimeType: asset.mimeType,
          isPublic: asset.isPublic,
        });
        await this.assets.updateOne(
          { _id: asset._id },
          { $set: { deletedAt: new Date() } },
        );
        cleaned++;
      } catch {
        // Retry on next reconcile cycle.
      }
    }
    return cleaned;
  }
}
