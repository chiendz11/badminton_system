import { useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import http from "../../../shared/api/http.js";
import { completeOidcCallback } from "../../../shared/auth/oidc.js";
import { ROLES } from "../../../shared/constants/roles.js";
import { isAdminRole, SessionContext } from "../../../shared/session/SessionContext.jsx";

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
        if (!profile || !isAdminRole(profile.role)) {
          clearSession?.();
          setError("Tài khoản người chơi không có quyền truy cập cổng Quản trị.");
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
        const fallback = profile.mustChangePassword
          ? "/change-password"
          : profile.role === ROLES.STAFF
            ? "/center-status"
            : "/dashboard";
        navigate(returnTo || fallback, { replace: true });
      } catch (err) {
        if (!active) return;
        setError(
          err?.response?.data?.message ||
            err?.message ||
            "Không thể hoàn tất đăng nhập quản trị.",
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [clearSession, navigate, updateSession]);

  return (
    <main className="min-h-screen bg-emerald-50 flex items-center justify-center p-6">
      <section className="w-full max-w-md bg-white rounded-2xl shadow-xl p-8 border border-emerald-100 text-center">
        <p className="text-emerald-700 font-bold tracking-widest mb-2">
          ĐẶT SÂN 247 · ADMIN
        </p>
        {error ? (
          <div className="space-y-4 mt-4">
            <h1 className="text-xl font-bold text-gray-900">
              Không thể truy cập cổng Quản trị
            </h1>
            <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg p-3">
              {error}
            </p>
            <button
              type="button"
              onClick={() => logout?.()}
              className="w-full bg-emerald-600 text-white rounded-lg py-2.5 font-semibold hover:bg-emerald-700"
            >
              Đăng xuất & thử tài khoản khác
            </button>
          </div>
        ) : (
          <p role="status" className="text-gray-600 mt-4">
            Đang xác thực phiên quản trị…
          </p>
        )}
      </section>
    </main>
  );
}
