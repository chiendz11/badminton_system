import type { Actor } from "@badminton/auth-contracts";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  canDeleteAsset,
  canReadAsset,
  canUploadAsset,
} from "../../src/authorization/file-policy";
import { loadStorageConfig } from "../../src/config";
import { Telemetry } from "../../src/common/telemetry";
import { FilesService } from "../../src/files/files.service";
import { CloudinaryStorageProvider } from "../../src/providers/cloudinary/cloudinary-storage.provider";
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
    expect(canUploadAsset(regularUser, "CENTER_LOGO")).toBe(false);
    expect(canUploadAsset(regularUser, "INVOICE")).toBe(false);
    expect(canUploadAsset(manager, "CENTER_LOGO")).toBe(true);
    expect(canUploadAsset(manager, "INVOICE")).toBe(true);

    const invoice = { uploaderUserId: manager.userId, type: "INVOICE" as const, isPublic: false };
    expect(canReadAsset(regularUser, invoice)).toBe(false);
    expect(canReadAsset(manager, invoice)).toBe(true);
    expect(canReadAsset(superAdmin, invoice)).toBe(true);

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
    expect(() => loadStorageConfig({ STORAGE_PROVIDER: "cloudinary" })).toThrow("CLOUDINARY");
    expect(loadStorageConfig({ STORAGE_PROVIDER: "memory" }).provider).toBe("memory");
    expect(
      loadStorageConfig({ STORAGE_PROVIDER: "s3", S3_BUCKET: "badminton-media" }).s3.bucket,
    ).toBe("badminton-media");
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

  it("CloudinaryStorageProvider signs requests and handles public vs authenticated uploads", async () => {
    const transport = vi.fn<typeof fetch>(async () =>
      Response.json({ secure_url: "https://res.cloudinary.com/demo/image/upload/avatar.png" }),
    );
    const provider = new CloudinaryStorageProvider(
      { cloudName: "demo", apiKey: "k1", apiSecret: "secret-1" },
      transport,
    );

    const res = await provider.upload({
      objectKey: "avatar/u1/f1.png",
      buffer: PNG,
      mimeType: "image/png",
      resourceType: "image",
      isPublic: true,
    });
    expect(res.publicUrl).toBe("https://res.cloudinary.com/demo/image/upload/avatar.png");
    const [, init] = transport.mock.calls[0] as [string, RequestInit];
    const form = init.body as FormData;
    const timestamp = String(form.get("timestamp"));
    const expectedSig = createHash("sha1")
      .update(`public_id=avatar/u1/f1.png&timestamp=${timestamp}&type=uploadsecret-1`)
      .digest("hex");
    expect(form.get("signature")).toBe(expectedSig);

    const priv = await provider.upload({
      objectKey: "invoice/m1/f2.pdf",
      buffer: PDF,
      mimeType: "application/pdf",
      resourceType: "raw",
      isPublic: false,
    });
    expect(priv.publicUrl).toBeUndefined();
    expect(transport.mock.calls[1][0]).toContain("/raw/upload");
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
});
