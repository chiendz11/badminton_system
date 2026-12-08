import express, { Router } from "express";
import { forward, proxyRoutes, type ProxyRoute, type Upstream } from "./upstream-proxy";

/**
 * Public /api/booking/<path> → Booking Core /api/v1/<path> for Chợ Pass and payments
 * (contracts/booking/openapi.json x-gateway-path). Core still enforces ownership; the
 * gateway only requires a verified user for non-public operations.
 */
const routes: readonly ProxyRoute[] = [
  { method: "GET", path: "/pass-posts", upstream: () => "/api/v1/pass-posts", auth: "optional" },
  { method: "POST", path: "/pass-posts", upstream: () => "/api/v1/pass-posts", auth: "required" },
  {
    method: "GET",
    path: "/pass-posts/:postId",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}`,
    auth: "optional",
  },
  {
    method: "PATCH",
    path: "/pass-posts/:postId",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}`,
    auth: "required",
  },
  {
    method: "DELETE",
    path: "/pass-posts/:postId",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}`,
    auth: "required",
  },
  {
    method: "PUT",
    path: "/pass-posts/:postId/interest",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}/interest`,
    auth: "required",
  },
  {
    method: "DELETE",
    path: "/pass-posts/:postId/interest",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}/interest`,
    auth: "required",
  },
  {
    method: "GET",
    path: "/pass-posts/:postId/interests",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}/interests`,
    auth: "required",
  },
  {
    method: "POST",
    path: "/pass-posts/:postId/transfer",
    upstream: (p) => `/api/v1/pass-posts/${p.postId}/transfer`,
    auth: "required",
  },
  {
    method: "GET",
    path: "/bookings/:bookingId/pass-eligibility",
    upstream: (p) => `/api/v1/bookings/${p.bookingId}/pass-eligibility`,
    auth: "required",
  },
  {
    method: "POST",
    path: "/payments/checkout",
    upstream: () => "/api/v1/payments/checkout",
    auth: "required",
  },
  {
    method: "GET",
    path: "/payments/:paymentAttemptId",
    upstream: (p) => `/api/v1/payments/${p.paymentAttemptId}`,
    auth: "required",
  },
];

export function passPaymentRoutes(upstream: Upstream) {
  return proxyRoutes(Router(), upstream, routes);
}

export const PAYOS_WEBHOOK_PATH = "/api/booking/payments/payos/webhook";

/**
 * PayOS server-to-server webhook. Mounted before the JSON parser and before authentication:
 * authenticity is the PayOS checksum that Core verifies, so the body is relayed byte for byte
 * and no Authorization header is forwarded.
 */
export function payosWebhookRoute(upstream: Upstream) {
  const router = Router();
  router.post(
    PAYOS_WEBHOOK_PATH,
    express.raw({ type: () => true, limit: "64kb" }),
    async (req, res) => {
      await forward(upstream, req, res, "/api/v1/payments/payos/webhook", {
        forwardAuthorization: false,
        body: Buffer.isBuffer(req.body) && req.body.length ? req.body : undefined,
      });
    },
  );
  return router;
}
