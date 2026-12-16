import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import http from "../api/http.js";
import { logoutSession, refreshSession } from "../api/auth.js";
import {
  getStoredOidcUser,
  loadOidcConfig,
  refreshOidcSession,
  startOidcLogin,
  startOidcLogout,
} from "../auth/oidc.js";
import { ROLES } from "../constants/roles.js";
import { setNotificationSessionUpdater } from "../notifications/notificationStream.js";

export const SessionContext = createContext(null);
export const isAdminRole = (role) =>
  [ROLES.SUPER_ADMIN, ROLES.CENTER_MANAGER, ROLES.STAFF].includes(role);

function normalizeSession(session) {
  if (
    !session?.accessToken ||
    typeof session.accessToken !== "string" ||
    typeof session.profile?.userId !== "string" ||
    !session.profile.userId ||
    !isAdminRole(session.profile.role) ||
    !Number.isFinite(session.expiresIn) ||
    session.expiresIn <= 0
  ) {
    throw new Error(
      "Tài khoản không có quyền quản trị hoặc phiên không hợp lệ.",
    );
  }
  return {
    ...session,
    profile: {
      ...session.profile,
      _id: session.profile.userId,
      mustChangePassword: Boolean(session.profile.mustChangePassword),
      staffCenterId: session.profile.staffCenterId ?? null,
    },
    expiresAt: Date.now() + session.expiresIn * 1000,
  };
}

export function SessionProvider({ children, session }) {
  const hostProvided = useRef(
    session !== undefined || window.__BADMINTON_SESSION__ !== undefined,
  );
  const initialSession = useRef(
    session !== undefined ? session : window.__BADMINTON_SESSION__,
  );
  const [current, setCurrent] = useState(() => {
    const sess = initialSession.current;
    if (sess?.profile && isAdminRole(sess.profile.role)) {
      try {
        return normalizeSession(sess);
      } catch {
        // ignore
      }
    }
    return null;
  });
  const [loading, setLoading] = useState(
    !hostProvided.current ||
      Boolean(initialSession.current?.accessToken && !current),
  );
  const [oidcEnabled, setOidcEnabled] = useState(Boolean(session?.oidcEnabled));
  const oidcEnabledRef = useRef(Boolean(session?.oidcEnabled));

  const clearSession = useCallback(() => {
    window.__BADMINTON_SESSION__ = null;
    setCurrent(null);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    if (oidcEnabledRef.current) {
      void startOidcLogout().catch(() => {});
      return;
    }
    void logoutSession().catch(() => {});
  }, [clearSession]);

  const updateSession = useCallback((nextSession) => {
    const normalized = normalizeSession(nextSession);
    window.__BADMINTON_SESSION__ = normalized;
    setCurrent(normalized);
  }, []);

  const refreshActiveSession = useCallback(async () => {
    if (!oidcEnabledRef.current) {
      return refreshSession();
    }
    const oidcUser = await refreshOidcSession();
    if (!oidcUser?.access_token) {
      throw new Error("Không thể gia hạn phiên OIDC");
    }
    const { data } = await http.get("/api/auth/me", {
      skipAuth: true,
      skipRefresh: true,
      headers: { Authorization: `Bearer ${oidcUser.access_token}` },
    });
    const expiresIn = Math.max(
      1,
      (oidcUser.expires_at ?? Math.floor(Date.now() / 1000) + 900) -
        Math.floor(Date.now() / 1000),
    );
    return {
      accessToken: oidcUser.access_token,
      expiresIn,
      profile: data.profile,
    };
  }, []);

  useEffect(() => {
    setNotificationSessionUpdater(updateSession);
    return () => setNotificationSessionUpdater(null);
  }, [updateSession]);

  const setUser = useCallback(
    (userData) => {
      if (!userData) {
        clearSession();
        return;
      }
      updateSession({
        accessToken: userData.accessToken || "mock-admin-token",
        expiresIn: 900,
        profile: {
          userId: userData.userId || userData._id || "admin-1",
          name: userData.name || "Quản trị viên",
          email: userData.email || "admin@example.com",
          role: userData.role || "super_admin",
        },
      });
    },
    [clearSession, updateSession],
  );

  const login = useCallback(
    (adminData) => {
      const defaultAdmin = {
        userId: "admin-1",
        name: "Quản trị viên (Admin)",
        email: "admin@badminton.vn",
        role: "super_admin",
      };
      const finalAdmin = adminData
        ? { ...defaultAdmin, ...adminData }
        : defaultAdmin;
      setUser(finalAdmin);
      return finalAdmin;
    },
    [setUser],
  );

  const loginWithOidc = useCallback(async (options) => {
    await startOidcLogin(options);
  }, []);

  useEffect(() => {
    let active = true;
    const sess = initialSession.current;
    if (!sess?.accessToken) {
      if (hostProvided.current) {
        window.__BADMINTON_SESSION__ = null;
        setLoading(false);
        return;
      }
      (async () => {
        try {
          const oidcConfig = await loadOidcConfig();
          if (!active) return;
          if (oidcConfig) {
            oidcEnabledRef.current = true;
            setOidcEnabled(true);
            let oidcUser = await getStoredOidcUser();
            if (oidcUser?.expired && oidcUser.refresh_token) {
              oidcUser = await refreshOidcSession().catch(() => null);
            }
            if (!oidcUser?.access_token || oidcUser.expired) {
              if (active) clearSession();
              return;
            }
            const { data } = await http.get("/api/auth/me", {
              skipAuth: true,
              skipRefresh: true,
              headers: { Authorization: `Bearer ${oidcUser.access_token}` },
            });
            if (!active) return;
            const expiresIn = Math.max(
              1,
              (oidcUser.expires_at ?? Math.floor(Date.now() / 1000) + 900) -
                Math.floor(Date.now() / 1000),
            );
            updateSession({
              accessToken: oidcUser.access_token,
              expiresIn,
              profile: data.profile,
            });
            return;
          }
          const refreshed = await refreshSession();
          if (active) updateSession(refreshed);
        } catch {
          if (active) clearSession();
        } finally {
          if (active) setLoading(false);
        }
      })();
      return () => {
        active = false;
      };
    }
    http
      .get("/api/auth/me", {
        skipAuth: true,
        skipRefresh: true,
        headers: { Authorization: `Bearer ${sess.accessToken}` },
      })
      .then(({ data }) => {
        if (!active) return;
        const payload = JSON.parse(
          atob(
            sess.accessToken
              .split(".")[1]
              .replace(/-/g, "+")
              .replace(/_/g, "/"),
          ),
        );
        updateSession({
          ...sess,
          profile: data.profile,
          expiresIn: payload.exp - Date.now() / 1000,
        });
      })
      .catch(() => {
        if (active) clearSession();
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [clearSession, updateSession]);

  useEffect(() => {
    if (!current) return;
    const remaining = Math.max(0, current.expiresAt - Date.now());
    const expiryTimer = setTimeout(clearSession, remaining);
    const timers = [expiryTimer];
    if (remaining > 30_000) {
      timers.push(
        setTimeout(() => {
          void refreshActiveSession()
            .then(updateSession)
            .catch(() => {});
        }, remaining - 30_000),
      );
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [clearSession, current, refreshActiveSession, updateSession]);

  useEffect(() => {
    const interceptor = http.interceptors.response.use(
      undefined,
      async (error) => {
        const originalConfig = error?.config;
        if (
          error.response?.status === 401 &&
          originalConfig &&
          !originalConfig._retried &&
          !originalConfig.skipAuth &&
          !originalConfig.skipRefresh &&
          current &&
          originalConfig.headers?.Authorization ===
            `Bearer ${current.accessToken}` &&
          window.__BADMINTON_SESSION__?.accessToken === current.accessToken
        ) {
          try {
            const refreshed = await refreshActiveSession();
            updateSession(refreshed);
            const headers = {
              ...originalConfig.headers,
              Authorization: `Bearer ${refreshed.accessToken}`,
            };
            return http({ ...originalConfig, headers, _retried: true });
          } catch {
            clearSession();
          }
        }
        return Promise.reject(error);
      },
    );
    return () => http.interceptors.response.eject(interceptor);
  }, [clearSession, current, refreshActiveSession, updateSession]);

  const value = useMemo(
    () => ({
      admin: current?.profile ?? null,
      setAdmin: setUser,
      user: current?.profile ?? null,
      setUser,
      updateSession,
      clearSession,
      login,
      loginWithOidc,
      oidcEnabled,
      logout,
      loading,
    }),
    [
      current,
      setUser,
      updateSession,
      clearSession,
      login,
      loginWithOidc,
      oidcEnabled,
      logout,
      loading,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}
