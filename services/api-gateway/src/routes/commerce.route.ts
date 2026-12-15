import { Router } from "express";
import { proxyRoutes, type ProxyRoute, type Upstream } from "./upstream-proxy";

/**
 * Public /api/commerce/* -> Commerce Service /api/v1/*
 * (contracts/commerce/openapi.json & contracts/gateway/openapi.json).
 */
const routes: readonly ProxyRoute[] = [
  { method: "GET", path: "/products", upstream: () => "/api/v1/products", auth: "required" },
  { method: "POST", path: "/products", upstream: () => "/api/v1/products", auth: "required" },
  {
    method: "PATCH",
    path: "/products/:productId",
    upstream: (p) => `/api/v1/products/${p.productId}`,
    auth: "required",
  },
  { method: "GET", path: "/inventory", upstream: () => "/api/v1/inventory", auth: "required" },
  {
    method: "POST",
    path: "/stock-receipts",
    upstream: () => "/api/v1/stock-receipts",
    auth: "required",
  },
  {
    method: "POST",
    path: "/stock-adjustments",
    upstream: () => "/api/v1/stock-adjustments",
    auth: "required",
  },
  {
    method: "GET",
    path: "/stock-movements",
    upstream: () => "/api/v1/stock-movements",
    auth: "required",
  },
  { method: "GET", path: "/sales", upstream: () => "/api/v1/sales", auth: "required" },
  { method: "POST", path: "/sales", upstream: () => "/api/v1/sales", auth: "required" },
  {
    method: "GET",
    path: "/sales/:saleId",
    upstream: (p) => `/api/v1/sales/${p.saleId}`,
    auth: "required",
  },
  {
    method: "GET",
    path: "/invoices/:invoiceId",
    upstream: (p) => `/api/v1/invoices/${p.invoiceId}`,
    auth: "required",
  },
  // Static paths before parameterized :shiftId paths
  {
    method: "GET",
    path: "/shifts/current",
    upstream: () => "/api/v1/shifts/current",
    auth: "required",
  },
  { method: "POST", path: "/shifts/open", upstream: () => "/api/v1/shifts/open", auth: "required" },
  { method: "GET", path: "/shifts", upstream: () => "/api/v1/shifts", auth: "required" },
  {
    method: "POST",
    path: "/shifts/:shiftId/close",
    upstream: (p) => `/api/v1/shifts/${p.shiftId}/close`,
    auth: "required",
  },
  {
    method: "GET",
    path: "/cash-vouchers",
    upstream: () => "/api/v1/cash-vouchers",
    auth: "required",
  },
  {
    method: "POST",
    path: "/cash-vouchers",
    upstream: () => "/api/v1/cash-vouchers",
    auth: "required",
  },
  {
    method: "GET",
    path: "/reports/sales",
    upstream: () => "/api/v1/reports/sales",
    auth: "required",
  },
  {
    method: "GET",
    path: "/reports/profit",
    upstream: () => "/api/v1/reports/profit",
    auth: "required",
  },
  {
    method: "GET",
    path: "/partner-contracts",
    upstream: () => "/api/v1/partner-contracts",
    auth: "required",
  },
  {
    method: "POST",
    path: "/partner-contracts",
    upstream: () => "/api/v1/partner-contracts",
    auth: "required",
  },
  {
    method: "GET",
    path: "/partner-contracts/:contractId",
    upstream: (p) => `/api/v1/partner-contracts/${p.contractId}`,
    auth: "required",
  },
  {
    method: "PATCH",
    path: "/partner-contracts/:contractId/status",
    upstream: (p) => `/api/v1/partner-contracts/${p.contractId}/status`,
    auth: "required",
  },
];

export function commerceRoutes(upstream: Upstream) {
  return proxyRoutes(Router(), upstream, routes);
}
