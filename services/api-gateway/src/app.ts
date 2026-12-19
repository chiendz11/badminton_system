import express from "express";
import {
  createCachedIdentityLookup,
  createRedisIdentityCache,
  readIdentityAccount,
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  createUserJwtVerifier,
  type VerifyUserJwt,
  type IdentityAccount,
} from "@badminton/auth-contracts";
import cors from "cors";
import helmet from "helmet";
import { timingSafeEqual } from "node:crypto";
import { ZodError } from "zod";
import { contentRoutes } from "./routes/content.route";
import { configuration, type GatewayConfig } from "./configs/environment";
import { BookingCoreClient } from "./clients/booking-core.client";
import { authenticate } from "./middleware/authenticate.middleware";
import { GatewayError } from "./middleware/http-errors";
import { createRateLimitMiddleware } from "./middleware/rate-limit.middleware";
import { telemetry } from "./middleware/request-telemetry";
import { aiRoutes } from "./routes/ai.route";
import { bookingRoutes } from "./routes/booking.route";
import { notificationRoutes } from "./routes/notification.route";
import { passPaymentRoutes, payosWebhookRoute } from "./routes/pass-payment.route";
import { socialRoutes } from "./routes/social.route";
import { storageRoutes } from "./routes/storage.route";
import { commerceRoutes } from "./routes/commerce.route";
import type { Upstream } from "./routes/upstream-proxy";
import { BookingAdapter } from "./modules/booking/booking-adapter";
import { CenterAdapter } from "./modules/centers/center-adapter";
import { graphqlMiddleware } from "./graphql.setup";
import {
  identityRoutes,
  identityManagementRoutes,
} from "./routes/identity.route";

export function createApp(
  config: GatewayConfig = configuration(),
  transport: typeof fetch = fetch,
  lookup?: (id: string) => Promise<IdentityAccount>,
  verify: VerifyUserJwt = createUserJwtVerifier({
    url: config.identityJwksUrl, issuer: config.issuer, audience: config.audience, transport,
  }),
) {
  const app = express(),
    core = new BookingCoreClient(config, transport),
    monitor = telemetry();
  const coreUpstream: Upstream = {
    name: "Booking Core",
    origin: config.coreUrl,
    timeout: config.timeout,
    transport,
  };
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy ?? 1);
  app.use(monitor.middleware, helmet());
  app.use(
    cors({
      credentials: true,
      origin: (origin, callback) =>
        callback(
          origin && !config.origins.includes(origin)
            ? new GatewayError(403, "Origin không được phép")
            : null,
          true,
        ),
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Request-Id",
        "Idempotency-Key",
        "x-client-id",
      ],
      exposedHeaders: ["X-Request-Id"],
    }),
  );
  // Public PayOS webhook: raw body, no user token, before the JSON parser and authenticate.
  app.use(payosWebhookRoute(coreUpstream));
  app.use(createRateLimitMiddleware(config.rateLimit, config.redisUrl));
  app.use(express.json({ limit: "256kb" }));
  app.get("/health/live", (_req, res) => res.json({ status: "live" }));
  app.get("/health/ready", async (req, res) => {
    await core.call(req, "/health/ready");
    res.json({ status: "ready" });
  });
  app.get("/metrics", async (req, res) => {
    const expected = Buffer.from("Bearer " + config.metricsToken),
      actual = Buffer.from(req.get("authorization") || "");
    if (
      !config.metricsToken ||
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    )
      throw new GatewayError(401, "Cần monitoring token");
    res
      .type(monitor.registry.contentType)
      .send(await monitor.registry.metrics());
  });

  app.use("/api/auth", identityRoutes(config, transport));

  const getIdentityToken = config.m2m && createM2mTokenClient(
    config.m2m, M2M_AUDIENCES.identity, M2M_SCOPES.identityUsersRead, transport,
  );
  const httpLookup = (id: string) =>
    readIdentityAccount(id, config.identityUrl, getIdentityToken, transport);
  const resolvedLookup =
    lookup ??
    (config.redisUrl
      ? createCachedIdentityLookup(
          createRedisIdentityCache(config.redisUrl),
          httpLookup,
          { ttlSeconds: config.identityCacheTtlSeconds ?? 120 },
        )
      : httpLookup);
  app.use(authenticate(verify, resolvedLookup));
  app.use("/api/identity", identityManagementRoutes(config, transport));

  app.post(
    "/graphql",
    graphqlMiddleware(
      new CenterAdapter(
        core,
        {
          url: config.storageUrl || "http://localhost:3007",
          timeoutMs: Math.min(config.storageTimeout || 5000, 5000),
          transport,
        },
        {
          url: config.identityUrl,
          timeoutMs: 5000,
          transport,
        },
      ),
    ),
  );

  app.use("/api", contentRoutes(config, transport));
  app.use("/api", aiRoutes(config, transport));
  app.use("/api/booking", passPaymentRoutes(coreUpstream));
  app.use(
    "/api/social",
    socialRoutes({
      name: "Social Service",
      origin: config.socialUrl || "http://localhost:3004",
      timeout: config.socialTimeout || 5000,
      transport,
    }),
  );
  app.use(
    "/api",
    notificationRoutes({
      name: "Notification Service",
      origin: config.notificationUrl || "http://localhost:3006",
      timeout: config.notificationTimeout || 5000,
      transport,
    }),
  );
  app.use(
    "/api/storage",
    storageRoutes({
      name: "Storage Service",
      origin: config.storageUrl || "http://localhost:3007",
      timeout: config.storageTimeout || 15000,
      transport,
    }),
  );
  app.use(
    "/api/commerce",
    commerceRoutes({
      name: "Commerce Service",
      origin: config.commerceUrl || "http://localhost:3003",
      timeout: config.commerceTimeout || 5000,
      transport,
    }),
  );
  app.use("/api", bookingRoutes(new BookingAdapter(core)));
  app.use((_req, _res, next) =>
    next(new GatewayError(404, "Route không thuộc Booking Core gateway")),
  );
  app.use(
    (
      error: any,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const status =
        error instanceof GatewayError
          ? error.status
          : error instanceof ZodError || error instanceof SyntaxError
            ? 400
            : error.status === 413
              ? 413
              : 500;
      monitor.logger.error(
        { requestId: req.requestId, status },
        "request_failed",
      );
      res.status(status).json({
        // Body-parser errors carry English parser text ("Unexpected token…");
        // clients get a generic Vietnamese message instead.
        message:
          status === 500
            ? "Lỗi gateway"
            : error instanceof ZodError
              ? "Dữ liệu không hợp lệ"
              : error instanceof GatewayError
                ? error.message
                : status === 413
                  ? "Nội dung yêu cầu quá lớn"
                  : error instanceof SyntaxError
                    ? "Nội dung yêu cầu không phải JSON hợp lệ"
                    : error.message,
        requestId: req.requestId,
      });
    },
  );
  return app;
}
