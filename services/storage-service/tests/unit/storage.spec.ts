import type { Actor } from "@badminton/auth-contracts";
import { describe, expect, it, vi } from "vitest";
import {
  canDeleteAsset,
  canReadAsset,
  canUploadAsset,
} from "../../src/authorization/file-policy";
import { loadStorageConfig } from "../../src/config";
import { Telemetry } from "../../src/common/telemetry";
import { FilesService } from "../../src/files/files.service";
import { S3StorageProvider } from "../../src/providers/s3/s3-storage.provider";
import {
  detectMagicBytes,
  validateUploadedFile,
} from "../../src/uploads/magic-bytes";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");

const regularUser: Actor = { userId: "user-1", role: "user", name: "User 1", authVersion: 0 };
const otherUser: Actor = { userId: "user-2", role: "user", name: "User 2", authVersion: 0 };
const manager: Actor = { userId: "mgr-1", role: "center_manager", name: "Manager 1", authVersion: 0 };
const superAdmin: Actor = { userId: "sa-1", role: "super_admin", name: "Super Admin", authVersion: 0 };

describe("magic bytes & upload validation", () => {
  it("detects valid PNG, JPEG, and PDF signatures", () => {
    expect(detectMagicBytes(PNG)?.mimeType).toBe("image/png");
    expect(detectMagicBytes(JPEG)?.mimeType).toBe("image/jpeg");
    expect(detectMagicBytes(PDF)?.mimeType).toBe("application/pdf");
    expect(detectMagicBytes(Buffer.from("<script>alert(1)</script>"))).toBeNull();
  });

  it("rejects spoofed MIME types, PDF for AVATAR, empty, and oversized files", () => {
    expect(() =>
      validateUploadedFile(
        { buffer: Buffer.from("<html>xss</html>"), mimetype: "image/png" },
        "AVATAR",
        1024 * 1024,
      ),
    ).toThrow();
    expect(() =>
      validateUploadedFile(
        { buffer: PNG, mimetype: "image/jpeg" },
        "AVATAR",
        1024 * 1024,
      ),
    ).toThrow("MIME type khai báo không khớp");
    expect(() =>
      validateUploadedFile(
        { buffer: PDF, mimetype: "application/pdf" },
        "AVATAR",
        1024 * 1024,
      ),
    ).toThrow("chỉ chấp nhận hình ảnh");
    expect(() =>
      validateUploadedFile({ buffer: PNG, mimetype: "image/png" }, "AVATAR", 4),
    ).toThrow("vượt quá giới hạn");
    expect(
      validateUploadedFile({ buffer: PDF, mimetype: "application/pdf" }, "INVOICE", 1024).mimeType,
    ).toBe("application/pdf");
  });
});

describe("authorization policies", () => {
  it("restricts operational uploads to center_manager/super_admin and keeps INVOICE private", () => {
    expect(canUploadAsset(regularUser, "AVATAR")).toBe(true);
    expect(canUploadAsset(regularUser, "OTHER")).toBe(true);
    expect(canUploadAsset(regularUser, "CENTER_LOGO")).toBe(false);
    expect(canUploadAsset(regularUser, "INVOICE")).toBe(false);
    expect(canUploadAsset(manager, "CENTER_LOGO")).toBe(true);
    expect(canUploadAsset(manager, "INVOICE")).toBe(true);

    const invoice = { uploaderUserId: manager.userId, type: "INVOICE" as const, isPublic: false };
    expect(canReadAsset(regularUser, invoice)).toBe(false);
    expect(canReadAsset(manager, invoice)).toBe(true);
    expect(canReadAsset(superAdmin, invoice)).toBe(true);

    const paymentProof = { uploaderUserId: regularUser.userId, type: "PAYMENT_PROOF" as const, isPublic: false };
    expect(canUploadAsset(regularUser, "PAYMENT_PROOF")).toBe(true);
    expect(canReadAsset(regularUser, paymentProof)).toBe(true);
    expect(canReadAsset(otherUser, paymentProof)).toBe(false);
    expect(canReadAsset(manager, paymentProof)).toBe(true);
    expect(canReadAsset(superAdmin, paymentProof)).toBe(true);
    expect(() =>
      validateUploadedFile({ buffer: PDF, mimetype: "application/pdf" }, "PAYMENT_PROOF", 1024 * 1024),
    ).toThrow("chỉ chấp nhận hình ảnh");

    const avatar = { uploaderUserId: regularUser.userId, type: "AVATAR" as const, isPublic: true };
    expect(canReadAsset(otherUser, avatar)).toBe(true);
    expect(canDeleteAsset(otherUser, avatar)).toBe(false);
    expect(canDeleteAsset(regularUser, avatar)).toBe(true);
    expect(canDeleteAsset(superAdmin, avatar)).toBe(true);
  });
});

describe("config & providers", () => {
  it("validates required env per provider", () => {
    expect(() => loadStorageConfig({ STORAGE_PROVIDER: "s3" })).toThrow("S3_BUCKET");
    expect(() => loadStorageConfig({ STORAGE_PROVIDER: "cloudinary" })).toThrow(
      "STORAGE_PROVIDER không hợp lệ",
    );
    expect(loadStorageConfig({ STORAGE_PROVIDER: "memory" }).provider).toBe("memory");
    const localS3 = loadStorageConfig({
      STORAGE_PROVIDER: "s3",
      S3_BUCKET: "badminton-media-local",
      S3_ENDPOINT: "http://localstack.localstack.svc.cluster.local:4566",
      S3_PRESIGN_ENDPOINT: "https://s3.badminton.local",
      S3_FORCE_PATH_STYLE: "true",
    });
    expect(localS3.s3.bucket).toBe("badminton-media-local");
    expect(localS3.s3.endpoint).toBe("http://localstack.localstack.svc.cluster.local:4566");
    expect(localS3.s3.presignEndpoint).toBe("https://s3.badminton.local");
    expect(localS3.s3.forcePathStyle).toBe(true);
  });

  it("S3StorageProvider uses presignEndpoint for signed URLs when configured", async () => {
    const presign = vi.fn(async (client: { config: { endpoint?: () => Promise<{ hostname: string }> } }) => {
      const ep = await client.config.endpoint?.();
      return `https://${ep?.hostname}/signed`;
    });
    const provider = new S3StorageProvider(
      {
        bucket: "badminton-media-local",
        region: "ap-southeast-1",
        endpoint: "http://localstack.localstack.svc.cluster.local:4566",
        presignEndpoint: "https://s3.badminton.local",
        forcePathStyle: true,
        presignTtlSeconds: 300,
      },
      undefined,
      presign as never,
    );
    const url = await provider.resolveUrl("invoice/m1/f2.pdf", {
      mimeType: "application/pdf",
      isPublic: false,
    });
    expect(url).toBe("https://s3.badminton.local/signed");
  });

  it("S3StorageProvider uploads, resolves public vs presigned URLs, deletes, and checks readiness", async () => {
    const send = vi.fn(async () => ({}));
    const presign = vi.fn(async () => "https://s3.presigned.test/private-object");
    const provider = new S3StorageProvider(
      {
        bucket: "badminton-media",
        region: "ap-southeast-1",
        forcePathStyle: false,
        publicBaseUrl: "https://cdn.badminton.vn",
        presignTtlSeconds: 300,
      },
      { send } as never,
      presign as never,
    );

    const pub = await provider.upload({
      objectKey: "avatar/u1/f1.png",
      buffer: PNG,
      mimeType: "image/png",
      resourceType: "image",
      isPublic: true,
    });
    expect(pub.publicUrl).toBe("https://cdn.badminton.vn/avatar/u1/f1.png");
    expect(
      await provider.resolveUrl("invoice/m1/f2.pdf", {
        mimeType: "application/pdf",
        isPublic: false,
      }),
    ).toBe("https://s3.presigned.test/private-object");
    expect(presign).toHaveBeenCalledTimes(1);

    await provider.delete("avatar/u1/f1.png");
    expect(await provider.isReady()).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe("FilesService state transitions & reconciliation", () => {
  it("marks FAILED and cleans orphan provider object when provider upload fails", async () => {
    const docs = new Map<string, Record<string, unknown>>();
    const model = {
      findOne: vi.fn((q: Record<string, unknown>) => ({
        lean: () => ({
          exec: async () =>
            Array.from(docs.values()).find(
              (d) =>
                d.uploaderUserId === q.uploaderUserId &&
                d.idempotencyKey === q.idempotencyKey,
            ) ?? null,
        }),
      })),
      create: vi.fn(async (doc: Record<string, unknown>) => {
        docs.set(String(doc._id), { ...doc });
        return doc;
      }),
      updateOne: vi.fn(async (q: Record<string, unknown>, u: { $set: Record<string, unknown> }) => {
        const cur = docs.get(String(q._id));
        if (cur) docs.set(String(q._id), { ...cur, ...u.$set });
      }),
    };
    const provider = {
      name: "s3",
      upload: vi.fn(async () => {
        throw new Error("S3 503");
      }),
      resolveUrl: vi.fn(),
      delete: vi.fn(async () => undefined),
      isReady: vi.fn(async () => true),
    };
    const svc = new FilesService(
      model as never,
      provider,
      loadStorageConfig({ STORAGE_PROVIDER: "memory" }),
      new Telemetry(),
    );

    await expect(
      svc.upload(regularUser, "idem-key-1234", { type: "AVATAR" }, { buffer: PNG, mimetype: "image/png" }),
    ).rejects.toThrow("Không thể tải tệp lên kho lưu trữ");

    expect(provider.delete).toHaveBeenCalledTimes(1);
    const saved = Array.from(docs.values())[0];
    expect(saved.status).toBe("FAILED");
  });

  it("publicUrls resolves only READY and isPublic assets while excluding private INVOICE files", async () => {
    const publicId = "11111111-1111-4111-8111-111111111111";
    const privateId = "22222222-2222-4222-8222-222222222222";
    const stored = [
      {
        _id: publicId,
        uploaderUserId: "mgr-1",
        type: "COURT_IMAGE",
        mimeType: "image/jpeg",
        sizeBytes: 1200,
        status: "READY",
        provider: "s3",
        objectKey: "court-image/mgr-1/a.jpg",
        isPublic: true,
        publicUrl: "https://s3.badminton.local/court-image/mgr-1/a.jpg",
      },
      {
        _id: privateId,
        uploaderUserId: "user-1",
        type: "INVOICE",
        mimeType: "image/png",
        sizeBytes: 800,
        status: "READY",
        provider: "s3",
        objectKey: "invoice/user-1/bill.png",
        isPublic: false,
      },
    ];
    const findMock = vi.fn((query: Record<string, unknown>) => ({
      lean: () => ({
        exec: async () =>
          stored.filter((doc) => {
            const ids = (query._id as { $in: string[] }).$in;
            if (!ids.includes(doc._id)) return false;
            if (query.isPublic !== undefined && doc.isPublic !== query.isPublic) return false;
            return doc.status === query.status;
          }),
      }),
    }));
    const provider = {
      name: "s3",
      upload: vi.fn(),
      resolveUrl: vi.fn(async (_key: string, opts: { publicUrl?: string }) => opts.publicUrl),
      delete: vi.fn(),
      isReady: vi.fn(async () => true),
    };
    const svc = new FilesService(
      { find: findMock } as never,
      provider,
      loadStorageConfig({ STORAGE_PROVIDER: "memory" }),
      new Telemetry(),
    );

    const res = await svc.publicUrls([publicId, privateId]);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].id).toBe(publicId);
    expect(res.items[0].url).toBe("https://s3.badminton.local/court-image/mgr-1/a.jpg");
  });

  it("supports direct-to-S3 presignUpload and completeUpload with magic-byte validation", async () => {
    const docs = new Map<string, Record<string, unknown>>();
    const model = {
      findOne: vi.fn((q: Record<string, unknown>) => ({
        lean: () => ({
          exec: async () =>
            Array.from(docs.values()).find((d) =>
              q._id
                ? d._id === q._id
                : d.uploaderUserId === q.uploaderUserId &&
                  d.idempotencyKey === q.idempotencyKey,
            ) ?? null,
        }),
      })),
      create: vi.fn(async (doc: Record<string, unknown>) => {
        docs.set(String(doc._id), { ...doc });
        return doc;
      }),
      findOneAndUpdate: vi.fn((q: Record<string, unknown>, u: { $set: Record<string, unknown> }) => ({
        lean: () => ({
          exec: async () => {
            const cur = docs.get(String(q._id));
            if (!cur) return null;
            const next = { ...cur, ...u.$set };
            docs.set(String(q._id), next);
            return next;
          },
        }),
      })),
      updateOne: vi.fn(async (q: Record<string, unknown>, u: { $set: Record<string, unknown> }) => {
        const cur = docs.get(String(q._id));
        if (cur) docs.set(String(q._id), { ...cur, ...u.$set });
      }),
    };
    const provider = {
      name: "s3",
      upload: vi.fn(),
      createPresignedUpload: vi.fn(async () => ({
        uploadUrl: "https://s3.badminton.local/signed-put",
        headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" },
        expiresInSeconds: 300,
      })),
      inspectObject: vi.fn(async () => ({
        exists: true,
        contentLength: PNG.length,
        headBytes: PNG,
      })),
      resolveUrl: vi.fn(async () => "https://s3.badminton.local/signed-get"),
      delete: vi.fn(async () => undefined),
      isReady: vi.fn(async () => true),
    };
    const svc = new FilesService(
      model as never,
      provider,
      loadStorageConfig({ STORAGE_PROVIDER: "memory" }),
      new Telemetry(),
    );

    const presign = await svc.presignUpload(regularUser, "presign-key-1234", {
      type: "PAYMENT_PROOF",
      mimeType: "image/png",
      sizeBytes: PNG.length,
    });
    expect(presign.method).toBe("PUT");
    expect(presign.uploadUrl).toBe("https://s3.badminton.local/signed-put");
    expect(docs.get(presign.fileId)?.objectKey).toMatch(/^payment_proof\/user-1\/.+\.png$/);

    const completed = await svc.completeUpload(regularUser, presign.fileId);
    expect(completed.status).toBe("READY");
    expect(completed.type).toBe("PAYMENT_PROOF");
    expect(completed.url).toBe("https://s3.badminton.local/signed-get");

    // Negative: spoofed HTML claiming image/png -> deleted and marked FAILED
    const spoofPresign = await svc.presignUpload(regularUser, "presign-spoof-1234", {
      type: "PAYMENT_PROOF",
      mimeType: "image/png",
      sizeBytes: 32,
    });
    provider.inspectObject.mockResolvedValueOnce({
      exists: true,
      contentLength: 32,
      headBytes: Buffer.from("<html>not a png</html>"),
    });
    await expect(svc.completeUpload(regularUser, spoofPresign.fileId)).rejects.toThrow(
      "Định dạng tệp không hợp lệ",
    );
    expect(provider.delete).toHaveBeenCalledTimes(1);
    expect(docs.get(spoofPresign.fileId)?.status).toBe("FAILED");
  });
});
