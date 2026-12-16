import { UserManager, WebStorageStateStore } from "oidc-client-ts";

let cachedConfigPromise = null;
let managerInstance = null;
let managerConfigKey = "";

export function resetOidcCacheForTests() {
  cachedConfigPromise = null;
  managerInstance = null;
  managerConfigKey = "";
}

function readEnvFallback() {
  const authority = import.meta.env?.VITE_OIDC_AUTHORITY?.trim() || "";
  const clientId = import.meta.env?.VITE_OIDC_CLIENT_ID?.trim() || "";
  if (authority && clientId) {
    return { authority, clientId };
  }
  return null;
}

export async function loadOidcConfig() {
  if (cachedConfigPromise) return cachedConfigPromise;
  cachedConfigPromise = (async () => {
    const envCfg = readEnvFallback();
    if (envCfg) return envCfg;
    if (
      typeof window === "undefined" ||
      typeof fetch !== "function" ||
      !window.location?.origin?.startsWith("http")
    ) {
      return null;
    }
    try {
      const response = await fetch("/env-config.json", { cache: "no-store" });
      if (!response.ok) return null;
      const contentType = response.headers?.get("content-type") || "";
      if (!contentType.includes("json")) return null;
      const data = await response.json();
      const authority =
        typeof data?.oidcAuthority === "string" ? data.oidcAuthority.trim() : "";
      const clientId =
        typeof data?.oidcClientId === "string" ? data.oidcClientId.trim() : "";
      if (authority && clientId) {
        return { authority, clientId };
      }
    } catch {
      // Ignore unavailable runtime config in local unit tests or standalone mode.
    }
    return null;
  })();
  return cachedConfigPromise;
}

export function getOidcUserManager(config) {
  const key = `${config.authority}|${config.clientId}`;
  if (managerInstance && managerConfigKey === key) {
    return managerInstance;
  }
  const origin = window.location.origin;
  managerConfigKey = key;
  managerInstance = new UserManager({
    authority: config.authority,
    client_id: config.clientId,
    redirect_uri: `${origin}/auth/callback`,
    post_logout_redirect_uri: origin,
    response_type: "code",
    scope: "openid profile email",
    automaticSilentRenew: false,
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  });
  return managerInstance;
}

export async function getStoredOidcUser() {
  const config = await loadOidcConfig();
  if (!config) return null;
  return getOidcUserManager(config).getUser();
}

export async function startOidcLogin({
  kcIdpHint,
  prompt,
  returnTo,
  extraQueryParams = {},
} = {}) {
  const config = await loadOidcConfig();
  if (!config) throw new Error("OIDC chưa được cấu hình");
  const manager = getOidcUserManager(config);
  const params = {
    ...extraQueryParams,
    ...(kcIdpHint ? { kc_idp_hint: kcIdpHint } : {}),
    ...(prompt ? { prompt } : {}),
  };
  await manager.signinRedirect({
    state: returnTo ? { returnTo } : undefined,
    ...(Object.keys(params).length ? { extraQueryParams: params } : {}),
  });
}

export async function completeOidcCallback() {
  const config = await loadOidcConfig();
  if (!config) throw new Error("OIDC chưa được cấu hình");
  const manager = getOidcUserManager(config);
  const user = await manager.signinRedirectCallback();
  const rawReturnTo = user?.state?.returnTo;
  const returnTo =
    typeof rawReturnTo === "string" &&
    rawReturnTo.startsWith("/") &&
    !rawReturnTo.startsWith("//") &&
    !rawReturnTo.startsWith("/auth/callback")
      ? rawReturnTo
      : null;
  return { user, returnTo };
}

export async function refreshOidcSession() {
  const config = await loadOidcConfig();
  if (!config) throw new Error("OIDC chưa được cấu hình");
  const manager = getOidcUserManager(config);
  return manager.signinSilent();
}

export async function startOidcLogout() {
  const config = await loadOidcConfig();
  if (!config) return;
  const manager = getOidcUserManager(config);
  await manager.signoutRedirect();
}
