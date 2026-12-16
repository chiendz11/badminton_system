import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import express, { type ErrorRequestHandler, Router } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import {
  M2M_TTL_SECONDS,
  parseScopes,
  scopesFor,
  validClientId,
} from "@badminton/auth-contracts";
import type { IdentityConfig } from "./config/environment";

type Client = {
  secretHash: Buffer;
  allowedScopes: string[];
  allowedAudiences: string[];
};
const digest = (value: string) => createHash("sha256").update(value).digest();
const noClient = digest("unregistered-client");

export function loadM2mClients(env: NodeJS.ProcessEnv, required = true) {
  const raw = env.M2M_CLIENTS_JSON;
  if (!raw) {
    if (required && env.NODE_ENV === "production")
      throw Error("M2M_CLIENTS_JSON is required in production");
    return new Map<string, Client>();
  }
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    throw Error("M2M_CLIENTS_JSON must be valid JSON");
  }
  if (
    !Array.isArray(input) ||
    input.length > 128 ||
    (required && env.NODE_ENV === "production" && !input.length)
  )
    throw Error("M2M_CLIENTS_JSON must contain 1–128 clients in production");
  const clients = new Map<string, Client>();
  const secrets = new Set<string>();
  for (const entry of input) {
    const { clientId, clientSecret, allowedScopes, allowedAudiences } =
      entry ?? {};
    if (
      !validClientId(clientId) ||
      clients.has(clientId) ||
      typeof clientSecret !== "string" ||
      clientSecret.length < 32 ||
      clientSecret.length > 256 ||
      (env.NODE_ENV === "production" && clientSecret.startsWith("local-")) ||
      !Array.isArray(allowedScopes) ||
      !allowedScopes.length ||
      !Array.isArray(allowedAudiences) ||
      !allowedAudiences.length ||
      !allowedAudiences.every(
        (aud) => typeof aud === "string" && scopesFor(aud).length > 0,
      ) ||
      !allowedScopes.every((scope) =>
        allowedAudiences.some((aud) => scopesFor(aud).includes(scope)),
      ) ||
      !allowedAudiences.every((aud) =>
        allowedScopes.some((scope) => scopesFor(aud).includes(scope)),
      )
    )
      throw Error("Invalid M2M client configuration");
    const secretHash = digest(clientSecret);
    const fingerprint = secretHash.toString("hex");
    if (secrets.has(fingerprint))
      throw Error("M2M client secrets must be unique");
    secrets.add(fingerprint);
    clients.set(clientId, { secretHash, allowedScopes, allowedAudiences });
  }
  return clients;
}

function readCredentials(
  authorization: string | undefined,
  body: Record<string, unknown>,
) {
  if (!authorization) return { id: body.client_id, secret: body.client_secret };
  if (body.client_id !== undefined || body.client_secret !== undefined)
    throw Error("Only one client authentication method is accepted");
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
  if (!match || match[1].length > 2048) return {};
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 1) return {};
  const decode = (value: string) =>
    decodeURIComponent(value.replace(/\+/g, " "));
  try {
    return {
      id: decode(decoded.slice(0, separator)),
      secret: decode(decoded.slice(separator + 1)),
    };
  } catch {
    return {};
  }
}

export function oauthRouter(config: IdentityConfig) {
  const router = Router();
  router.post(
    "/oauth/token",
    (_req, res, next) => {
      res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
      next();
    },
    rateLimit({
      windowMs: 60_000,
      limit: 60,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "temporarily_unavailable" },
    }),
    express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 12 }),
    express.json({ limit: "8kb" }),
    (req, res) => {
      const body = req.body;
      if (
        !body ||
        Array.isArray(body) ||
        typeof body !== "object" ||
        typeof body.grant_type !== "string"
      ) {
        res.status(400).json({ error: "invalid_request" });
        return;
      }
      if (body.grant_type !== "client_credentials") {
        res.status(400).json({ error: "unsupported_grant_type" });
        return;
      }
      let credentials;
      try {
        credentials = readCredentials(req.get("authorization"), body);
      } catch {
        res.status(400).json({ error: "invalid_request" });
        return;
      }
      const { id, secret } = credentials;
      const client = validClientId(id) ? config.m2mClients?.get(id) : undefined;
      const signed =
        typeof secret === "string" && secret.length <= 256
          ? digest(secret)
          : noClient;
      if (
        !timingSafeEqual(signed, client?.secretHash ?? noClient) ||
        !client ||
        !validClientId(id)
      ) {
        res
          .set("WWW-Authenticate", 'Basic realm="identity"')
          .status(401)
          .json({ error: "invalid_client" });
        return;
      }
      if (
        typeof body.audience !== "string" ||
        !client.allowedAudiences.includes(body.audience)
      ) {
        res.status(400).json({ error: "invalid_target" });
        return;
      }
      const scopes = parseScopes(body.scope);
      const allowed = scopesFor(body.audience);
      if (
        !scopes.length ||
        scopes.some(
          (scope) =>
            !allowed.includes(scope) || !client.allowedScopes.includes(scope),
        )
      ) {
        res.status(400).json({ error: "invalid_scope" });
        return;
      }
      const scope = scopes.join(" ");
      const accessToken = jwt.sign(
        { token_use: "m2m", scope },
        config.signing.privateKey,
        {
          algorithm: "RS256",
          keyid: config.signing.kid,
          issuer: config.issuer,
          subject: id,
          audience: body.audience,
          expiresIn: M2M_TTL_SECONDS,
          jwtid: randomUUID(),
        },
      );
      res.json({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: M2M_TTL_SECONDS,
        scope,
      });
    },
  );
  const bodyError: ErrorRequestHandler = (error, _req, res, next) => {
    if (
      ![
        "entity.parse.failed",
        "entity.too.large",
        "parameters.too.many",
      ].includes(error.type)
    ) {
      next(error);
      return;
    }
    res
      .status(error.status === 413 ? 413 : 400)
      .json({ error: "invalid_request" });
  };
  router.use(bodyError);
  return router;
}
