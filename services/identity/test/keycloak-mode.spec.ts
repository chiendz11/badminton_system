import { describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { keys } from "../../../packages/auth-contracts/test/keys";
import { authRouter, type AuthUser, type UserStore } from "../src/auth";
import { configuration } from "../src/config/environment";
import { createApp } from "../src/app";
import type { KeycloakAdminClient } from "../src/keycloak-admin";
import { managementRouter, type ManagementStore } from "../src/management";

const KC_ISSUER = "https://auth.badminton.local/realms/badminton";
const KC_JWKS_URL = `${KC_ISSUER}/protocol/openid-connect/certs`;
const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const GOOGLE_USER_ID = "22222222-2222-4222-8222-222222222222";
const CENTER_ID = "33333333-3333-4333-8333-333333333333";
const STAFF_KC_ID = "44444444-4444-4444-8444-444444444444";

describe("Identity Keycloak IAM mode", () => {
  it("allows production config with IDENTITY_JWKS_URL + KEYCLOAK_* without JWT_PRIVATE_KEY or M2M_CLIENTS_JSON", () => {
    const cfg = configuration({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://identity:pass@postgres:5432/identity",
      IDENTITY_JWKS_URL: KC_JWKS_URL,
      JWT_ISSUER: KC_ISSUER,
      KEYCLOAK_BASE_URL: "http://keycloak:8080",
      KEYCLOAK_REALM: "badminton",
      KEYCLOAK_ADMIN_CLIENT_ID: "identity-provisioner",
      KEYCLOAK_ADMIN_CLIENT_SECRET: "a".repeat(48),
    });

    expect(cfg.legacyLocalAuthEnabled).toBe(false);
    expect(cfg.jwksUrl).toBe(KC_JWKS_URL);
    expect(cfg.keycloak).toEqual({
      baseUrl: "http://keycloak:8080",
      realm: "badminton",
      clientId: "identity-provisioner",
      clientSecret: "a".repeat(48),
    });
  });

  it("supports JIT Google user provisioning, Keycloak staff/status sync, verify-password, and 410 on legacy login", async () => {
    const users = new Map<string, AuthUser>([
      [
        ADMIN_ID,
        {
          id: ADMIN_ID,
          email: "admin@badminton.local",
          passwordHash: null,
          role: "super_admin",
          isActive: true,
          isVerified: true,
          authVersion: 0,
          mustChangePassword: false,
          profile: { name: "Super Admin" },
        },
      ],
    ]);

    const config = configuration({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://identity:pass@localhost:5432/identity",
      JWT_ISSUER: KC_ISSUER,
      KEYCLOAK_BASE_URL: "http://keycloak:8080",
      KEYCLOAK_REALM: "badminton",
      KEYCLOAK_ADMIN_CLIENT_ID: "identity-provisioner",
      KEYCLOAK_ADMIN_CLIENT_SECRET: "b".repeat(48),
      LEGACY_LOCAL_AUTH_ENABLED: "false",
      JWT_PRIVATE_KEY: keys.privateKey
        .export({ type: "pkcs8", format: "pem" })
        .toString(),
      JWT_KEY_ID: keys.kid,
    });

    const kcAdmin: KeycloakAdminClient = {
      createUser: vi.fn(async () => STAFF_KC_ID),
      setRealmRole: vi.fn(async () => {}),
      setUserEnabled: vi.fn(async () => {}),
      logoutUserSessions: vi.fn(async () => {}),
      verifyUserPassword: vi.fn(async (_email, pwd) => pwd === "CorrectPass123!"),
    };

    const ensureUser = vi.fn(async (actor) => {
      const created: AuthUser = {
        id: actor.userId,
        email: actor.email!,
        passwordHash: null,
        role: actor.role,
        isActive: true,
        isVerified: true,
        authVersion: actor.authVersion ?? 0,
        mustChangePassword: false,
        profile: { name: actor.name },
      };
      users.set(actor.userId, created);
      return created;
    });

    const userStore: UserStore = {
      byEmail: async (email) =>
        [...users.values()].find((u) => u.email === email) ?? null,
      byId: async (id) => users.get(id) ?? null,
      createSession: async () => {},
      rotateSession: async () => null,
      revokeSession: async () => {},
    };

    const mgmtStore: ManagementStore = {
      byId: userStore.byId,
      byEmail: userStore.byEmail,
      profile: async (id) => {
        const u = users.get(id);
        if (!u) return null;
        return {
          userId: u.id,
          email: u.email,
          name: u.profile?.name ?? u.email,
          phone: null,
          role: u.role,
          isActive: u.isActive,
          isVerified: u.isVerified,
          version: 1,
          authVersion: u.authVersion,
          mustChangePassword: Boolean(u.mustChangePassword),
        };
      },
      updateProfile: async () => {
        throw new Error("unused");
      },
      list: async () => ({ users: [], total: 0 }),
      directory: async () => [],
      changeUser: async (_actorId, userId, patch) => {
        const u = users.get(userId);
        if (!u) return null;
        if (patch.isActive !== undefined) u.isActive = patch.isActive;
        if (patch.role !== undefined) u.role = patch.role;
        return {
          userId: u.id,
          email: u.email,
          name: u.profile?.name ?? u.email,
          phone: null,
          role: u.role,
          isActive: u.isActive,
          isVerified: u.isVerified,
          version: 2,
          authVersion: u.authVersion,
        };
      },
      assign: async () => true,
      createStaff: async (_actorId, input) => {
        const id = input.id!;
        const staff: AuthUser = {
          id,
          email: input.email,
          passwordHash: input.passwordHash,
          role: "staff",
          isActive: true,
          isVerified: true,
          authVersion: 0,
          mustChangePassword: input.mustChangePassword,
          profile: { name: input.name },
          staffAssignment: { centerId: input.centerId, active: true },
        };
        users.set(id, staff);
        return {
          userId: id,
          email: input.email,
          name: input.name,
          phone: null,
          role: "staff",
          isActive: true,
          isVerified: true,
          version: 1,
          authVersion: 0,
          mustChangePassword: Boolean(input.mustChangePassword),
          staffCenterId: input.centerId,
        };
      },
    };

    const app = createApp(
      async () => {},
      authRouter(userStore, config, undefined, undefined, kcAdmin, ensureUser),
      false,
      undefined,
      managementRouter(mgmtStore, config, undefined, undefined, kcAdmin, ensureUser),
    );

    const googleToken = jwt.sign(
      {
        sub: GOOGLE_USER_ID,
        email: "player.google@gmail.com",
        name: "Google Player",
        realm_access: { roles: ["user"] },
      },
      keys.privateKey,
      {
        algorithm: "RS256",
        keyid: keys.kid,
        issuer: KC_ISSUER,
        audience: ["badminton-system", "account"],
        expiresIn: 600,
      },
    );

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${googleToken}`)
      .expect(200);
    expect(ensureUser).toHaveBeenCalledTimes(1);
    expect(meRes.body.profile).toMatchObject({
      userId: GOOGLE_USER_ID,
      email: "player.google@gmail.com",
      role: "user",
    });

    await request(app)
      .post("/api/auth/login")
      .send({ email: "a@b.com", password: "pw" })
      .expect(410);

    await request(app)
      .post("/api/auth/verify-password")
      .set("Authorization", `Bearer ${googleToken}`)
      .send({ currentPassword: "wrong" })
      .expect(401);

    await request(app)
      .post("/api/auth/verify-password")
      .set("Authorization", `Bearer ${googleToken}`)
      .send({ currentPassword: "CorrectPass123!" })
      .expect(200, { verified: true });

    const adminToken = jwt.sign(
      {
        sub: ADMIN_ID,
        email: "admin@badminton.local",
        realm_access: { roles: ["super_admin"] },
      },
      keys.privateKey,
      {
        algorithm: "RS256",
        keyid: keys.kid,
        issuer: KC_ISSUER,
        audience: "badminton-system",
        expiresIn: 600,
      },
    );

    const staffRes = await request(app)
      .post("/api/v1/staff")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        email: "staff1@badminton.local",
        name: "Staff One",
        password: "TempPassword123!",
        centerId: CENTER_ID,
      })
      .expect(201);
    expect(kcAdmin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "staff1@badminton.local",
        role: "staff",
        mustChangePassword: true,
      }),
    );
    expect(staffRes.body.staff).toMatchObject({
      userId: STAFF_KC_ID,
      mustChangePassword: false,
      staffCenterId: CENTER_ID,
    });

    await request(app)
      .patch(`/api/v1/users/${STAFF_KC_ID}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false, reason: "Nghỉ việc" })
      .expect(200);
    expect(kcAdmin.setUserEnabled).toHaveBeenCalledWith(STAFF_KC_ID, false);
    expect(kcAdmin.logoutUserSessions).toHaveBeenCalledWith(STAFF_KC_ID);
  });
});
