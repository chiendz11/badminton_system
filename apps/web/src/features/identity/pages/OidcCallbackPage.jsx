import { useContext, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import http from "../../../shared/api/http.js";
import { completeOidcCallback } from "../../../shared/auth/oidc.js";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";

export default function OidcCallbackPage() {
  const navigate = useNavigate();
  const { updateSession, clearSession, logout } = useContext(SessionContext) || {};
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { user, returnTo } = await completeOidcCallback();
        if (!user?.access_token) {
          throw new Error("Không nhận được token xác thực từ Keycloak.");
        }
        const { data } = await http.get("/api/auth/me", {
          skipAuth: true,
          skipRefresh: true,
          headers: { Authorization: `Bearer ${user.access_token}` },
        });
        if (!active) return;
        const profile = data?.profile;
        if (!profile || profile.role !== "user") {
          clearSession?.();
          setError(
            "Tài khoản quản trị/nhân viên vui lòng đăng nhập tại cổng Quản trị.",
          );
          return;
        }
        const expiresIn = Math.max(
          1,
          (user.expires_at ?? Math.floor(Date.now() / 1000) + 900) -
            Math.floor(Date.now() / 1000),
        );
        updateSession?.({
          accessToken: user.access_token,
          expiresIn,
          profile,
        });
        navigate(returnTo || "/centers", { replace: true });
      } catch (err) {
        if (!active) return;
        setError(
          err?.response?.data?.message ||
            err?.message ||
            "Không thể hoàn tất đăng nhập. Vui lòng thử lại.",
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [clearSession, navigate, updateSession]);

  return (
    <main className="grid min-h-dvh place-items-center bg-emerald-50 px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-emerald-100 bg-white p-8 text-center shadow-lg">
        <p className="text-lg font-extrabold text-emerald-800">
          ĐẶT SÂN <span className="text-emerald-600">247</span>
        </p>
        {error ? (
          <div className="mt-5 space-y-4">
            <h1 className="text-xl font-bold text-slate-900">
              Đăng nhập chưa hoàn tất
            </h1>
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => logout?.()}
                className="min-h-11 w-full rounded-xl bg-[#0c8040] px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                Đăng xuất & thử tài khoản khác
              </button>
              <Link
                to="/centers"
                className="text-sm font-semibold text-emerald-700 hover:underline"
              >
                Quay lại trang chủ
              </Link>
            </div>
          </div>
        ) : (
          <p role="status" className="mt-5 text-sm font-medium text-slate-600">
            Đang hoàn tất đăng nhập an toàn…
          </p>
        )}
      </section>
    </main>
  );
}
