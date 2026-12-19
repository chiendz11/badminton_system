import express, { Router } from "express";
import { authorize } from "../middleware/authorize.middleware";
import { forward, proxyRoutes, type ProxyRoute, type Upstream } from "./upstream-proxy";

const requireActor = authorize(["user", "staff", "center_manager", "super_admin"]);

/** Public /api/storage/* → Storage /api/v1/* (contracts/storage/openapi.json x-gateway-path). */
const routes: readonly ProxyRoute[] = [
  {
    method: "POST",
    path: "/files/presign",
    upstream: () => "/api/v1/files/presign",
    auth: "required",
  },
  {
    method: "POST",
    path: "/files/:fileId/complete",
    upstream: (p) => `/api/v1/files/${p.fileId}/complete`,
    auth: "required",
  },
  {
    method: "POST",
    path: "/files/bulk-urls",
    upstream: () => "/api/v1/files/bulk-urls",
    auth: "required",
  },
  {
    method: "GET",
    path: "/files/:fileId",
    upstream: (p) => `/api/v1/files/${p.fileId}`,
    auth: "required",
  },
  {
    method: "DELETE",
    path: "/files/:fileId",
    upstream: (p) => `/api/v1/files/${p.fileId}`,
    auth: "required",
  },
];

export function storageRoutes(upstream: Upstream) {
  const router = Router();
  router.post(
    "/files",
    requireActor,
    express.raw({ type: "multipart/form-data", limit: "12mb" }),
    async (req, res) => {
      const isMultipart = Buffer.isBuffer(req.body);
      const body = isMultipart
        ? req.body
        : req.body !== undefined
          ? JSON.stringify(req.body)
          : undefined;
      await forward(upstream, req, res, "/api/v1/files", {
        forwardAuthorization: true,
        body,
        contentType: isMultipart ? req.get("content-type") : "application/json",
      });
    },
  );
  return proxyRoutes(router, upstream, routes);
}
