import { createRedisIdentityCache } from "@badminton/auth-contracts";
import { oauthRouter } from "./oauth";
import "dotenv/config";
import { Prisma, PrismaClient } from "../generated/client";
import { configuration } from "./config/environment";
import { authRouter } from "./auth";
import { registrationRouter } from "./registration";
import { emailVerificationRouter } from "./email-verification";
import { createEmailVerificationStore } from "./email-verification-store";
import { createApp } from "./app";
import {
  mailpitSender,
  mailpitPasswordResetSender,
  mailpitRoleNotice,
} from "./mailpit";
import {
  createSessionStore,
  emailVerificationEligibility,
} from "./session-store";
import { createKeycloakAdminClient } from "./keycloak-admin";
import { managementRouter } from "./management";
import {
  createExternalUserEnsurer,
  createManagementStore,
} from "./management-store";
import { rabbitPublisher, startOutbox } from "./outbox";

const config = configuration();
const identityCache = config.redisUrl
  ? createRedisIdentityCache(config.redisUrl)
  : undefined;
const invalidateAccount = identityCache
  ? (userId: string) => identityCache.invalidate(userId)
  : undefined;
const prisma = new PrismaClient({
  datasources: { db: { url: config.databaseUrl } },
});
const verification = createEmailVerificationStore(prisma);
const sessions = createSessionStore(prisma);
const sendVerificationEmail = config.mailpit && mailpitSender(config.mailpit);
const sendPasswordResetEmail =
  config.mailpit && mailpitPasswordResetSender(config.mailpit);
const keycloakAdmin = config.keycloak
  ? createKeycloakAdminClient(config.keycloak)
  : undefined;
const ensureUser = config.jwksUrl
  ? createExternalUserEnsurer(prisma)
  : undefined;

const authRoutes = authRouter(
  {
    byEmail: (email) =>
      prisma.user.findUnique({
        where: {
          email,
          ...emailVerificationEligibility,
        },
        include: {
          profile: true,
          staffAssignment: { select: { centerId: true, active: true } },
        },
      }),
    byId: (id) =>
      prisma.user.findUnique({
        where: { id },
        include: {
          profile: true,
          staffAssignment: { select: { centerId: true, active: true } },
        },
      }),
    ...sessions,
  },
  config,
  invalidateAccount,
  sendPasswordResetEmail,
  keycloakAdmin,
  ensureUser,
);

if (config.legacyLocalAuthEnabled) {
  authRoutes
    .use(
      registrationRouter(
        async ({ email, name, passwordHash, tokenHash, expiresAt }) => {
          try {
            // Prisma runs this nested write in one transaction.
            return await prisma.user.create({
              data: {
                email,
                passwordHash,
                role: "user",
                isVerified: false,
                profile: { create: { name } },
                verificationTokens: { create: { tokenHash, expiresAt } },
              },
              select: { id: true },
            });
          } catch (error) {
            if (
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === "P2002" &&
              Array.isArray(error.meta?.target) &&
              error.meta.target.includes("email")
            )
              return null;
            throw error;
          }
        },
        sendVerificationEmail,
      ),
    )
    .use(
      emailVerificationRouter(
        verification.verify,
        sendVerificationEmail && {
          reissue: verification.reissue,
          send: sendVerificationEmail,
        },
      ),
    );
}

const app = createApp(
  async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  authRoutes,
  config.trustProxy,
  config.metricsToken,
  managementRouter(
    createManagementStore(prisma, {
      keycloakManaged: Boolean(keycloakAdmin),
    }),
    config,
    config.mailpit && mailpitRoleNotice(config.mailpit),
    invalidateAccount,
    keycloakAdmin,
    ensureUser,
  ),
  config.legacyLocalAuthEnabled ? config.signing.jwks : undefined,
  config.legacyLocalAuthEnabled ? oauthRouter(config) : undefined,
);
const stopOutbox = config.rabbitmqUrl
  ? startOutbox(
      prisma,
      rabbitPublisher(config.rabbitmqUrl, config.rabbitmqExchange),
    )
  : async () => {};
const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(
    JSON.stringify({
      event: "identity_started",
      port: config.port,
      keycloakMode: Boolean(config.jwksUrl || keycloakAdmin),
    }),
  );
});
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const timer = setTimeout(() => process.exit(1), 10000);
  timer.unref();
  server.close(() => {
    void stopOutbox()
      .then(() => identityCache?.close?.())
      .then(() => prisma.$disconnect())
      .then(
        () => process.exit(0),
        () => process.exit(1),
      );
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
