import http from "./http.js";

export function createIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export const commerceApi = {
  // Products & Inventory
  listProducts: (params = {}) => http.get("/api/v1/products", { params }),
  createProduct: (payload) => http.post("/api/v1/products", payload),
  listInventory: (params = {}) => http.get("/api/v1/inventory", { params }),
  createStockReceipt: (payload, idempotencyKey = createIdempotencyKey()) =>
    http.post("/api/v1/stock-receipts", payload, {
      headers: { "Idempotency-Key": idempotencyKey },
    }),

  // POS Sales, Invoices & Reports
  listSales: (params = {}) => http.get("/api/v1/sales", { params }),
  createSale: (payload, idempotencyKey = createIdempotencyKey()) =>
    http.post("/api/v1/sales", payload, {
      headers: { "Idempotency-Key": idempotencyKey },
    }),
  getInvoice: (invoiceId) => http.get(`/api/v1/invoices/${invoiceId}`),
  getSalesReport: (params = {}) =>
    http.get("/api/v1/reports/sales", { params }),

  // B2B SaaS Partner Contracts
  listContracts: (params = {}) =>
    http.get("/api/v1/partner-contracts", { params }),
  createContract: (payload) =>
    http.post("/api/v1/partner-contracts", payload),
  updateContractStatus: (contractId, status) =>
    http.patch(`/api/v1/partner-contracts/${contractId}/status`, { status }),
};