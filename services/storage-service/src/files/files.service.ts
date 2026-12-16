import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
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
import { validateUploadedFile } from "../uploads/magic-bytes";
import type { UploadFileBodyDto } from "./files.dto";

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
