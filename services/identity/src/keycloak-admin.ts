import { randomUUID } from "node:crypto";
import type { Role } from "@badminton/auth-contracts";

export interface KeycloakAdminConfig {
  baseUrl: string;
  realm: string;
  clientId: string;
  clientSecret: string;
}

export interface KeycloakCreateUserInput {
  email: string;
  name: string;
  password: string;
  role: Role;
  mustChangePassword?: boolean;
}

export interface KeycloakAdminClient {
  createUser(input: KeycloakCreateUserInput): Promise<string | null>;
  setRealmRole(userId: string, role: Role): Promise<void>;
  setUserEnabled(userId: string, enabled: boolean): Promise<void>;
  logoutUserSessions(userId: string): Promise<void>;
  verifyUserPassword(email: string, password: string): Promise<boolean>;
}

const MANAGED_ROLES: readonly Role[] = [
  "user",
  "staff",
  "center_manager",
  "super_admin",
];

function splitDisplayName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { firstName: parts[0] || "User", lastName: "" };
  }
  return {
    lastName: parts[0],
    firstName: parts.slice(1).join(" "),
  };
}

export function createKeycloakAdminClient(
  config: KeycloakAdminConfig,
  transport: typeof fetch = fetch,
): KeycloakAdminClient {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const realm = encodeURIComponent(config.realm);
  const tokenEndpoint = `${baseUrl}/realms/${realm}/protocol/openid-connect/token`;
  const adminBase = `${baseUrl}/admin/realms/${realm}`;

  let cachedToken: { value: string; refreshAt: number } | undefined;
  let pendingToken: Promise<string> | undefined;

  async function adminToken(): Promise<string> {
    if (cachedToken && Date.now() < cachedToken.refreshAt) {
      return cachedToken.value;
    }
    pendingToken ??= (async () => {
      const response = await transport(tokenEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: config.clientId,
          client_secret: config.clientSecret,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        throw new Error(`Keycloak admin token failed (${response.status})`);
      }
      const data = (await response.json()) as {
        access_token?: string;
        expires_in?: number;
      };
      if (!data.access_token) {
        throw new Error("Keycloak admin token response missing access_token");
      }
      const expiresMs = Math.max(30, data.expires_in ?? 60) * 1000;
      cachedToken = {
        value: data.access_token,
        refreshAt: Date.now() + Math.max(5000, expiresMs - 15000),
      };
      return cachedToken.value;
    })().finally(() => {
      pendingToken = undefined;
    });
    return pendingToken;
  }

  async function adminFetch(path: string, init: RequestInit = {}) {
    const token = await adminToken();
    const response = await transport(`${adminBase}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(5000),
    });
    return response;
  }

  async function assignSingleManagedRole(userId: string, role: Role) {
    const encodedId = encodeURIComponent(userId);
    const currentRes = await adminFetch(`/users/${encodedId}/role-mappings/realm`);
    if (currentRes.ok) {
      const existingRoles = (await currentRes.json()) as Array<{
        id: string;
        name: string;
      }>;
      const toRemove = existingRoles.filter(
        (r) =>
          (MANAGED_ROLES as readonly string[]).includes(r.name) &&
          r.name !== role,
      );
      if (toRemove.length > 0) {
        const delRes = await adminFetch(`/users/${encodedId}/role-mappings/realm`, {
          method: "DELETE",
          body: JSON.stringify(toRemove),
        });
        if (!delRes.ok) {
          throw new Error(`Keycloak role cleanup failed (${delRes.status})`);
        }
      }
    }

    const roleRes = await adminFetch(`/roles/${encodeURIComponent(role)}`);
    if (!roleRes.ok) {
      throw new Error(`Keycloak realm role '${role}' lookup failed (${roleRes.status})`);
    }
    const roleRep = (await roleRes.json()) as { id: string; name: string };
    const addRes = await adminFetch(`/users/${encodedId}/role-mappings/realm`, {
      method: "POST",
      body: JSON.stringify([{ id: roleRep.id, name: roleRep.name }]),
    });
    if (!addRes.ok) {
      throw new Error(`Keycloak role assignment failed (${addRes.status})`);
    }
  }

  return {
    async createUser(input) {
      const { firstName, lastName } = splitDisplayName(input.name);
      const response = await adminFetch("/users", {
        method: "POST",
        body: JSON.stringify({
          username: input.email,
          email: input.email,
          emailVerified: true,
          enabled: true,
          firstName,
          lastName,
          credentials: [
            {
              type: "password",
              value: input.password,
              temporary: Boolean(input.mustChangePassword),
            },
          ],
          requiredActions: input.mustChangePassword ? ["UPDATE_PASSWORD"] : [],
        }),
      });
      if (response.status === 409) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`Keycloak user creation failed (${response.status})`);
      }
      const location = response.headers.get("location") ?? "";
      const extracted = location.split("/").filter(Boolean).pop();
      if (extracted) {
        await assignSingleManagedRole(extracted, input.role);
        return extracted;
      }
      const lookupRes = await adminFetch(
        `/users?email=${encodeURIComponent(input.email)}&exact=true`,
      );
      if (lookupRes.ok) {
        const list = (await lookupRes.json()) as Array<{ id?: string }>;
        if (list[0]?.id) {
          await assignSingleManagedRole(list[0].id, input.role);
          return list[0].id;
        }
      }
      return randomUUID();
    },

    async setRealmRole(userId, role) {
      await assignSingleManagedRole(userId, role);
    },

    async setUserEnabled(userId, enabled) {
      const response = await adminFetch(
        `/users/${encodeURIComponent(userId)}`,
        {
          method: "PUT",
          body: JSON.stringify({ enabled }),
        },
      );
      if (!response.ok && response.status !== 404) {
        throw new Error(`Keycloak user enable update failed (${response.status})`);
      }
    },

    async logoutUserSessions(userId) {
      const response = await adminFetch(
        `/users/${encodeURIComponent(userId)}/logout`,
        { method: "POST" },
      );
      if (!response.ok && response.status !== 404) {
        throw new Error(`Keycloak logout sessions failed (${response.status})`);
      }
    },

    async verifyUserPassword(email, password) {
      const response = await transport(tokenEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "password",
          client_id: config.clientId,
          client_secret: config.clientSecret,
          username: email,
          password,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) return true;
      if (response.status === 400 || response.status === 401) return false;
      throw new Error(`Keycloak password verification failed (${response.status})`);
    },
  };
}
