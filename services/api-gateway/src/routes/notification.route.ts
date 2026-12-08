import { Router } from "express";
import { proxyRoutes, type ProxyRoute, type Upstream } from "./upstream-proxy";

/** Public /api/notifications* → Notification /api/v1/notifications* (contracts/notification/openapi.json x-gateway-path). */
const routes: readonly ProxyRoute[] = [
  { method: "GET", path: "/notifications", upstream: () => "/api/v1/notifications", auth: "required" },
  // DELETE /notifications?read=true: the query string is forwarded as-is and validated by the service.
  { method: "DELETE", path: "/notifications", upstream: () => "/api/v1/notifications", auth: "required" },
  {
    method: "GET",
    path: "/notifications/unread-count",
    upstream: () => "/api/v1/notifications/unread-count",
    auth: "required",
  },
  {
    method: "PUT",
    path: "/notifications/read-all",
    upstream: () => "/api/v1/notifications/read-all",
    auth: "required",
  },
  {
    method: "PUT",
    path: "/notifications/:notificationId/read",
    upstream: (p) => `/api/v1/notifications/${p.notificationId}/read`,
    auth: "required",
  },
  {
    method: "DELETE",
    path: "/notifications/:notificationId",
    upstream: (p) => `/api/v1/notifications/${p.notificationId}`,
    auth: "required",
  },
  {
    method: "POST",
    path: "/notifications/broadcast",
    upstream: () => "/api/v1/notifications/broadcast",
    auth: "required",
  },
  {
    method: "POST",
    path: "/notifications/urgent",
    upstream: () => "/api/v1/notifications/urgent",
    auth: "required",
  },
];

export function notificationRoutes(upstream: Upstream) {
  return proxyRoutes(Router(), upstream, routes);
}
