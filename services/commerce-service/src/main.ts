import "dotenv/config";
import {
  createCachedIdentityLookup,
  createM2mTokenClient,
  createRedisIdentityCache,
  createUserJwtVerifier,
  M2M_AUDIENCES,
  M2M_SCOPES,
  readIdentityAccount,
} from "@badminton/auth-contracts";
import { PrismaClient } from "../generated/client";
import { createCommerceApp } from "./app";
import { configuration } from "./config/environment";

const config = configuration();
const prisma = new PrismaClient({
  datasources: { db: { url: config.databaseUrl } },
});

const getIdentityToken = config.m2m
  ? createM2mTokenClient(
      config.m2m,
      M2M_AUDIENCES.identity,
      M2M_SCOPES.identityUsersRead,
    )
  : undefined;

const httpLookup = (userId: string) =>
  readIdentityAccount(userId, config.identityUrl, getIdentityToken);

const identityCache = config.redisUrl
  ? createRedisIdentityCache(config.redisUrl)
  : undefined;

const lookup = identityCache
  ? createCachedIdentityLookup(identityCache, httpLookup, {
      ttlSeconds: config.identityCacheTtlSeconds,
    })
  : httpLookup;

const verify = createUserJwtVerifier({
  url: config.identityJwksUrl,
  issuer: config.issuer,
  audience: config.audience,
});

const app = createCommerceApp({
  prisma,
  verify,
  lookup,
  metricsToken: config.metricsToken,
});

const server = app.listen(config.port, () => {
  console.log(`[commerce-service] listening on port ${config.port}`);
});

async function shutdown() {
  server.close();
  await identityCache?.close?.();
  await prisma.$disconnect();
}

process.on("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});
process.on("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
