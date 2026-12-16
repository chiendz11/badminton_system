import http from "../../../shared/api/http.js";
import { newIdempotencyKey } from "../../../shared/api/errors.js";

export async function getProfile() {
  const { data } = await http.get("/api/identity/me");
  return data.profile;
}

export async function updateProfile(patch) {
  const { data } = await http.patch("/api/identity/me", patch);
  return data.profile;
}

export async function uploadAvatar(file) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("type", "AVATAR");

  const { data } = await http.post("/api/storage/files", formData, {
    headers: {
      "Idempotency-Key": newIdempotencyKey(),
    },
  });
  const fileId = data?.fileId || data?.id;
  const url = data?.url || null;
  if (!fileId || !url) {
    throw new Error("Không nhận được đường dẫn ảnh đại diện từ hệ thống lưu trữ");
  }
  return { fileId, url };
}
