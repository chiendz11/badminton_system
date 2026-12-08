import { Router } from "express";
import { proxyRoutes, type ProxyRoute, type Upstream } from "./upstream-proxy";

/** Public /api/social/* → Social /api/v1/* (contracts/social/openapi.json x-gateway-path). */
const routes: readonly ProxyRoute[] = [
  { method: "GET", path: "/friendships", upstream: () => "/api/v1/friendships", auth: "required" },
  { method: "POST", path: "/friendships", upstream: () => "/api/v1/friendships", auth: "required" },
  {
    method: "PUT",
    path: "/friendships/:friendshipId/accept",
    upstream: (p) => `/api/v1/friendships/${p.friendshipId}/accept`,
    auth: "required",
  },
  {
    method: "PUT",
    path: "/friendships/:friendshipId/decline",
    upstream: (p) => `/api/v1/friendships/${p.friendshipId}/decline`,
    auth: "required",
  },
  {
    method: "DELETE",
    path: "/friendships/:friendshipId",
    upstream: (p) => `/api/v1/friendships/${p.friendshipId}`,
    auth: "required",
  },
  { method: "PUT", path: "/directory/me", upstream: () => "/api/v1/directory/me", auth: "required" },
  { method: "GET", path: "/users/search", upstream: () => "/api/v1/users/search", auth: "required" },
  { method: "GET", path: "/conversations", upstream: () => "/api/v1/conversations", auth: "required" },
  {
    method: "GET",
    path: "/conversations/unread-count",
    upstream: () => "/api/v1/conversations/unread-count",
    auth: "required",
  },
  { method: "POST", path: "/conversations", upstream: () => "/api/v1/conversations", auth: "required" },
  {
    method: "GET",
    path: "/conversations/:conversationId/messages",
    upstream: (p) => `/api/v1/conversations/${p.conversationId}/messages`,
    auth: "required",
  },
  {
    method: "POST",
    path: "/conversations/:conversationId/messages",
    upstream: (p) => `/api/v1/conversations/${p.conversationId}/messages`,
    auth: "required",
  },
  {
    method: "PUT",
    path: "/conversations/:conversationId/read",
    upstream: (p) => `/api/v1/conversations/${p.conversationId}/read`,
    auth: "required",
  },
];

export function socialRoutes(upstream: Upstream) {
  return proxyRoutes(Router(), upstream, routes);
}
