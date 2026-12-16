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

export const SessionContext = createContext(null);

function normalizeProfile(profile) {
  if (!profile) return null;

  const avatarUrl = profile.avatarUrl || profile.avatar_url || null;
  return {
    ...profile,
    avatarFileId: profile.avatarFileId ?? null,
    avatarUrl,
    avatar_url: avatarUrl,
    _id: profile._id || profile.userId,
    userId: profile.userId || profile._id,
  };
}

function readStoredProfile() {
  try {
    const stored = localStorage.getItem("badminton_user");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && (parsed.userId || parsed._id)) {
        return normalizeProfile(parsed);
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function SessionProvider({ children, session }) {
  const hostProvided = useRef(
    session !== undefined || window.__BADMINTON_SESSION__ !== undefined,
  );
  const initialSession =
    session !== undefined ? session : window.__BADMINTON_SESSION__;

  const [profile, setProfile] = useState(() => {
    if (initialSession?.profile) {
      return normalizeProfile(initialSession.profile);
    }
    return hostProvided.current ? null : readStoredProfile();
  });
  const [expiresAt, setExpiresAt] = useState(() =>
    Number.isFinite(initialSession?.expiresIn) && initialSession.expiresIn > 0
      ? Date.now() + initialSession.expiresIn * 1000
      : null,
  );
  const [loading, setLoading] = useState(!hostProvided.current);
  const [oidcEnabled, setOidcEnabled] = useState(Boolean(session?.oidcEnabled));
  const oidcEnabledRef = useRef(Boolean(session?.oidcEnabled));

  const clearSession = useCallback(() => {
    setProfile(null);
    setExpiresAt(null);
    try {
      localStorage.removeItem("badminton_user");
    } catch {
      // ignore
    }
    window.__BADMINTON_SESSION__ = null;
  }, []);

  const setUser = useCallback(
    (user) => {
      if (user) {
        const normalized = normalizeProfile(user);
        setProfile(normalized);
        try {
          localStorage.setItem("badminton_user", JSON.stringify(normalized));
        } catch {
          // ignore
        }
        if (!window.__BADMINTON_SESSION__) {
          window.__BADMINTON_SESSION__ = {
            accessToken: user.accessToken || "mock-jwt-token-for-dev",
            profile: normalized,
          };
        } else {
          window.__BADMINTON_SESSION__.profile = normalized;
          if (user.accessToken) {
            window.__BADMINTON_SESSION__.accessToken = user.accessToken;
          }
        }
      } else {
        clearSession();
      }
    },
    [clearSession],
  );

  const updateSession = useCallback(
    (nextSession) => {
      window.__BADMINTON_SESSION__ = nextSession;
      if (nextSession?.profile) {
        setUser({
          ...nextSession.profile,
          accessToken: nextSession.accessToken,
        });
        setExpiresAt(
          Number.isFinite(nextSession.expiresIn) && nextSession.expiresIn > 0
            ? Date.now() + nextSession.expiresIn * 1000
            : null,
        );
      } else {
        clearSession();
      }
    },
    [clearSession, setUser],
  );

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

  const login = useCallback(
    (userData) => {
      const defaultUser = {
        userId: "user-1",
        name: "Nguyễn Văn A",
        email: "nguyenvana@gmail.com",
        phone: "0912345678",
        role: "user",
        avatar_url: "/images/user_avatar.png",
      };
      const finalUser = userData
        ? { ...defaultUser, ...userData }
        : defaultUser;
      setUser(finalUser);
      return finalUser;
    },
    [setUser],
  );

  const loginWithOidc = useCallback(async (options) => {
    await startOidcLogin(options);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    if (oidcEnabledRef.current) {
      void startOidcLogout().catch(() => {});
      return;
    }
    void logoutSession().catch(() => {});
  }, [clearSession]);

  useEffect(() => {
    if (hostProvided.current) return;
    let active = true;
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
          if (data?.profile?.role !== "user") {
            clearSession();
            return;
          }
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
  }, [clearSession, updateSession]);

  useEffect(() => {
    if (!expiresAt) return;
    const refreshDelay = expiresAt - Date.now() - 30_000;
    if (refreshDelay <= 0) return;
    const timer = setTimeout(() => {
      void refreshActiveSession()
        .then(updateSession)
        .catch(() => {});
    }, refreshDelay);
    return () => clearTimeout(timer);
  }, [expiresAt, refreshActiveSession, updateSession]);

  useEffect(() => {
    const interceptor = http.interceptors.response.use(
      undefined,
      async (error) => {
        const originalConfig = error?.config;
        const activeToken = window.__BADMINTON_SESSION__?.accessToken;
        if (
          error?.response?.status === 401 &&
          originalConfig &&
          !originalConfig._retried &&
          !originalConfig.skipAuth &&
          !originalConfig.skipRefresh &&
          activeToken &&
          originalConfig.headers?.Authorization === `Bearer ${activeToken}`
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
  }, [clearSession, refreshActiveSession, updateSession]);

  const value = useMemo(
    () => ({
      user: profile,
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
      profile,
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
