import type { Actor } from "@badminton/auth-contracts";
import type { AssetType } from "../metadata/file-asset.schema";

const PUBLIC_ASSET_TYPES: ReadonlySet<AssetType> = new Set([
  "AVATAR",
  "CENTER_LOGO",
  "COURT_IMAGE",
  "PRODUCT_IMAGE",
]);

const MANAGER_OR_ADMIN_UPLOAD_TYPES: ReadonlySet<AssetType> = new Set([
  "CENTER_LOGO",
  "COURT_IMAGE",
  "PRODUCT_IMAGE",
  "INVOICE",
]);

export function isPublicAssetType(type: AssetType): boolean {
  return PUBLIC_ASSET_TYPES.has(type);
}

export function canUploadAsset(actor: Actor, type: AssetType): boolean {
  if (actor.role === "super_admin") return true;
  if (MANAGER_OR_ADMIN_UPLOAD_TYPES.has(type)) {
    return actor.role === "center_manager";
  }
  return true;
}

export function canReadAsset(
  actor: Actor,
  asset: { uploaderUserId: string; type: AssetType; isPublic: boolean },
): boolean {
  if (actor.role === "super_admin") return true;
  if (asset.type === "INVOICE") {
    return asset.uploaderUserId === actor.userId;
  }
  if (!asset.isPublic) {
    return (
      asset.uploaderUserId === actor.userId ||
      actor.role === "center_manager" ||
      actor.role === "staff"
    );
  }
  return true;
}

export function canDeleteAsset(
  actor: Actor,
  asset: { uploaderUserId: string },
): boolean {
  return actor.role === "super_admin" || asset.uploaderUserId === actor.userId;
}
