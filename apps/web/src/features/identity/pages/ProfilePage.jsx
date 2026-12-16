import { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { getProfile, updateProfile, uploadAvatar } from "../api/profile.js";

const ALLOWED_AVATAR_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const DEFAULT_AVATAR_URL = "/default-avatar.svg";

export default function ProfilePage() {
  const {
    user,
    loading: sessionLoading,
    setUser,
  } = useContext(SessionContext) || {};
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const userId = user?.userId;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    getProfile()
      .then((value) => {
        if (active) setProfile(value);
      })
      .catch(() => {
        if (active) setError("Không tải được hồ sơ. Vui lòng thử lại.");
      });
    return () => {
      active = false;
    };
  }, [userId]);

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await updateProfile({
        name: form.get("name").trim(),
        phone: form.get("phone").trim() || null,
      });
      setProfile(next);
      setUser({ ...user, name: next.name, phone: next.phone });
      setMessage("Đã lưu hồ sơ.");
    } catch (failure) {
      setError(
        failure.response?.data?.message ||
          "Không lưu được hồ sơ. Vui lòng thử lại.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleAvatarChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || uploadingAvatar) return;

    if (file.type && !ALLOWED_AVATAR_TYPES.has(file.type)) {
      setError("Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WEBP.");
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError("Kích thước ảnh đại diện tối đa 5MB.");
      return;
    }

    setUploadingAvatar(true);
    setError("");
    setMessage("");
    try {
      const uploaded = await uploadAvatar(file);
      const next = await updateProfile({
        avatarFileId: uploaded.fileId,
        avatarUrl: uploaded.url,
      });
      setProfile(next);
      if (setUser) {
        setUser({
          ...user,
          avatarFileId: next.avatarFileId ?? uploaded.fileId,
          avatarUrl: next.avatarUrl ?? uploaded.url,
          avatar_url: next.avatarUrl ?? uploaded.url,
        });
      }
      setMessage("Đã cập nhật ảnh đại diện.");
    } catch (failure) {
      setError(
        failure.response?.data?.message ||
          failure.message ||
          "Không tải lên được ảnh đại diện. Vui lòng thử lại.",
      );
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveAvatar() {
    if (uploadingAvatar || !profile?.avatarUrl) return;
    setUploadingAvatar(true);
    setError("");
    setMessage("");
    try {
      const next = await updateProfile({
        avatarFileId: null,
        avatarUrl: null,
      });
      setProfile(next);
      if (setUser) {
        setUser({
          ...user,
          avatarFileId: null,
          avatarUrl: null,
          avatar_url: null,
        });
      }
      setMessage("Đã gỡ ảnh đại diện.");
    } catch (failure) {
      setError(
        failure.response?.data?.message ||
          "Không gỡ được ảnh đại diện. Vui lòng thử lại.",
      );
    } finally {
      setUploadingAvatar(false);
    }
  }

  if (sessionLoading) {
    return (
      <main className="bg-slate-50 py-12 px-4">
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-600 shadow-sm">
          <p role="status">Đang kiểm tra phiên đăng nhập…</p>
        </div>
      </main>
    );
  }
  if (!user) {
    return (
      <main className="bg-slate-50 py-12 px-4">
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm space-y-4">
          <p className="text-slate-700 font-medium">Vui lòng đăng nhập để xem hồ sơ.</p>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors"
          >
            Về trang chủ để đăng nhập
          </Link>
        </div>
      </main>
    );
  }
  return (
    <main className="bg-slate-50 py-10 px-4">
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-5 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Hồ sơ cá nhân</h1>
            <p className="mt-1 text-sm text-slate-500">Quản lý thông tin liên hệ hiển thị khi đặt sân và giao lưu.</p>
          </div>
          <Link
            to="/"
            className="text-sm font-medium text-emerald-700 hover:text-emerald-800 hover:underline whitespace-nowrap"
          >
            Trang chủ
          </Link>
        </div>
        {error && (
          <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            {message}
          </p>
        )}
        {!profile && !error && <p role="status" className="text-sm text-slate-500">Đang tải hồ sơ…</p>}
        {profile && (
          <form onSubmit={save} className="grid gap-5">
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <img
                src={profile.avatarUrl || DEFAULT_AVATAR_URL}
                alt={`Ảnh đại diện của ${profile.name}`}
                className="h-20 w-20 rounded-full border-2 border-emerald-600 object-cover bg-white"
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = DEFAULT_AVATAR_URL;
                }}
              />
              <div className="flex-1 min-w-[200px] space-y-2">
                <p className="text-sm font-semibold text-slate-900">Ảnh đại diện</p>
                <p className="text-xs text-slate-500">
                  PNG, JPG hoặc WEBP, dung lượng tối đa 5MB.
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-emerald-600 bg-white px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors">
                    {uploadingAvatar ? "Đang tải ảnh…" : "Đổi ảnh đại diện"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      aria-label="Đổi ảnh đại diện"
                      className="sr-only"
                      disabled={uploadingAvatar}
                      onChange={handleAvatarChange}
                    />
                  </label>
                  {profile.avatarUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveAvatar}
                      disabled={uploadingAvatar}
                      className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Gỡ ảnh
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              Email — <span className="font-semibold text-slate-900">{profile.email}</span>
            </div>
            <label className="grid gap-1.5 text-sm font-medium text-slate-700">
              Họ và tên
              <input
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                name="name"
                required
                maxLength={150}
                defaultValue={profile.name}
                autoComplete="name"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium text-slate-700">
              Số điện thoại
              <input
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                name="phone"
                type="tel"
                maxLength={32}
                defaultValue={profile.phone || ""}
                autoComplete="tel"
              />
            </label>
            <button
              className="mt-1 inline-flex items-center justify-center rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
              disabled={busy}
            >
              {busy ? "Đang lưu…" : "Lưu hồ sơ"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
