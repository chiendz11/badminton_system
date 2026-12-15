import axiosInstance from "../../../shared/api/http.js";

export type ProductCategory =
  | "DRINK"
  | "SHUTTLECOCK"
  | "RACKET_RENTAL"
  | "STRINGING"
  | "OTHER";

export type PaymentMethod = "CASH" | "EXTERNAL_REFERENCE";
export type ShiftStatus = "OPEN" | "CLOSED";
export type CashVoucherType = "IN" | "OUT";
export type CashVoucherScope = "SHIFT" | "OPERATING";

export interface CommerceProduct {
  id: string;
  name: string;
  barcode?: string;
  price: number;
  currency: "VND";
  unitSell: string;
  unitImportQuantity: number;
  category?: ProductCategory;
  lowStockThreshold?: number;
  active: boolean;
}

export interface InventoryBalanceItem {
  productId: string;
  centerId: string;
  quantity: number;
  updatedAt: string;
  productName?: string;
  unitSell?: string;
  price?: number;
  lowStockThreshold?: number;
  active?: boolean;
  category?: ProductCategory;
}

export interface StockMovementItem {
  id: string;
  productId: string;
  productName?: string;
  centerId: string;
  receiptId: string | null;
  saleId: string | null;
  movementType: "RECEIPT" | "SALE" | "ADJUSTMENT";
  quantityChange: number;
  balanceAfter: number;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

export interface CommerceSaleItem {
  productId: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface CommerceSale {
  id: string;
  centerId: string;
  invoiceId: string;
  invoiceNumber?: string;
  totalAmount: number;
  currency: "VND";
  status: "COMPLETED";
  createdAt: string;
  bookingId?: string | null;
  shiftId?: string | null;
  paymentMethod?: PaymentMethod;
  courtCashAmount?: number;
  createdBy?: string;
  note?: string | null;
  items: CommerceSaleItem[];
}

export interface CommerceShift {
  id: string;
  centerId: string;
  staffId: string;
  staffName: string;
  status: ShiftStatus;
  openingCash: number;
  cashSales: number;
  courtCashIn: number;
  manualCashIn: number;
  manualCashOut: number;
  expectedCash: number;
  actualCash: number | null;
  discrepancy: number | null;
  note: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface CashVoucherItem {
  id: string;
  centerId: string;
  shiftId: string | null;
  type: CashVoucherType;
  scope: CashVoucherScope;
  amount: number;
  category: string;
  note: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface BranchProfitSummary {
  centerId: string;
  posSalesRevenue: number;
  posCashSales: number;
  posExternalSales: number;
  saleCount: number;
  stockReceiptsCost: number;
  shiftCashIn: number;
  shiftCashOut: number;
  operatingCashIn: number;
  operatingCashOut: number;
  netOperatingProfit: number;
}

export interface ProfitReportResponse {
  fromDate: string;
  toDate: string;
  currency: "VND";
  totals: Omit<BranchProfitSummary, "centerId">;
  branches: BranchProfitSummary[];
}

function makeKey(prefix = "commerce"): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${raw}`.slice(0, 120);
}

export async function listProducts(params?: {
  active?: boolean;
  search?: string;
  limit?: number;
  cursor?: string;
}): Promise<{ items: CommerceProduct[]; nextCursor: string | null }> {
  const { data } = await axiosInstance.get<{
    items: CommerceProduct[];
    nextCursor: string | null;
  }>("/api/commerce/products", { params: { limit: 100, ...params } });
  return data;
}

export async function createProduct(
  payload: Omit<CommerceProduct, "id" | "currency"> & { currency?: "VND" },
  idempotencyKey = makeKey("prod"),
): Promise<CommerceProduct> {
  const { data } = await axiosInstance.post<CommerceProduct>(
    "/api/commerce/products",
    { currency: "VND", ...payload },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function updateProduct(
  productId: string,
  payload: Partial<Omit<CommerceProduct, "id" | "currency">>,
  idempotencyKey = makeKey("prod-upd"),
): Promise<CommerceProduct> {
  const { data } = await axiosInstance.patch<CommerceProduct>(
    `/api/commerce/products/${encodeURIComponent(productId)}`,
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function listInventory(
  centerId: string,
  limit = 100,
): Promise<{ items: InventoryBalanceItem[]; nextCursor: string | null }> {
  const { data } = await axiosInstance.get<{
    items: InventoryBalanceItem[];
    nextCursor: string | null;
  }>("/api/commerce/inventory", { params: { centerId, limit } });
  return data;
}

export async function receiveStock(
  payload: {
    centerId: string;
    supplier?: string;
    items: Array<{
      productId: string;
      quantityImport: number;
      unitImportQuantity: number;
      importPrice: number;
    }>;
  },
  idempotencyKey = makeKey("receipt"),
) {
  const { data } = await axiosInstance.post(
    "/api/commerce/stock-receipts",
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function adjustStock(
  payload: {
    centerId: string;
    productId: string;
    deltaQuantity: number;
    reason: string;
  },
  idempotencyKey = makeKey("adjust"),
): Promise<StockMovementItem> {
  const { data } = await axiosInstance.post<StockMovementItem>(
    "/api/commerce/stock-adjustments",
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function listStockMovements(
  centerId: string,
  limit = 50,
): Promise<{ items: StockMovementItem[]; nextCursor: string | null }> {
  const { data } = await axiosInstance.get<{
    items: StockMovementItem[];
    nextCursor: string | null;
  }>("/api/commerce/stock-movements", { params: { centerId, limit } });
  return data;
}

export async function createSale(
  payload: {
    centerId: string;
    items: Array<{ productId: string; quantity: number }>;
    paymentMethod: PaymentMethod;
    bookingId?: string;
    shiftId?: string;
    note?: string;
    courtCashAmount?: number;
  },
  idempotencyKey = makeKey("sale"),
): Promise<CommerceSale> {
  const { data } = await axiosInstance.post<CommerceSale>(
    "/api/commerce/sales",
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function listSales(params: {
  centerId: string;
  shiftId?: string;
  bookingId?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}): Promise<{ items: CommerceSale[]; nextCursor: string | null }> {
  const { data } = await axiosInstance.get<{
    items: CommerceSale[];
    nextCursor: string | null;
  }>("/api/commerce/sales", { params: { limit: 50, ...params } });
  return data;
}

export async function getCurrentShift(
  centerId: string,
): Promise<{ shift: CommerceShift | null }> {
  const { data } = await axiosInstance.get<{ shift: CommerceShift | null }>(
    "/api/commerce/shifts/current",
    { params: { centerId } },
  );
  return data;
}

export async function listShifts(params?: {
  centerId?: string;
  centerIds?: string;
  status?: ShiftStatus;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}): Promise<{ items: CommerceShift[]; nextCursor: string | null }> {
  const { data } = await axiosInstance.get<{
    items: CommerceShift[];
    nextCursor: string | null;
  }>("/api/commerce/shifts", { params: { limit: 50, ...params } });
  return data;
}

export async function openShift(
  payload: { centerId: string; openingCash: number; note?: string },
  idempotencyKey = makeKey("shift-open"),
): Promise<CommerceShift> {
  const { data } = await axiosInstance.post<CommerceShift>(
    "/api/commerce/shifts/open",
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function closeShift(
  shiftId: string,
  payload: { actualCash: number; note?: string },
  idempotencyKey = makeKey("shift-close"),
): Promise<CommerceShift> {
  const { data } = await axiosInstance.post<CommerceShift>(
    `/api/commerce/shifts/${encodeURIComponent(shiftId)}/close`,
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function listCashVouchers(params?: {
  centerId?: string;
  centerIds?: string;
  shiftId?: string;
  scope?: CashVoucherScope;
  type?: CashVoucherType;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}): Promise<{ items: CashVoucherItem[]; nextCursor: string | null }> {
  const { data } = await axiosInstance.get<{
    items: CashVoucherItem[];
    nextCursor: string | null;
  }>("/api/commerce/cash-vouchers", { params: { limit: 50, ...params } });
  return data;
}

export async function createCashVoucher(
  payload: {
    centerId: string;
    shiftId?: string;
    type: CashVoucherType;
    scope: CashVoucherScope;
    amount: number;
    category: string;
    note?: string;
  },
  idempotencyKey = makeKey("voucher"),
): Promise<CashVoucherItem> {
  const { data } = await axiosInstance.post<CashVoucherItem>(
    "/api/commerce/cash-vouchers",
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function getProfitReport(params: {
  centerId?: string;
  centerIds?: string;
  fromDate: string;
  toDate: string;
}): Promise<ProfitReportResponse> {
  const { data } = await axiosInstance.get<ProfitReportResponse>(
    "/api/commerce/reports/profit",
    { params },
  );
  return data;
}

export function buildCsvContent(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escape = (val: string | number | null | undefined) => {
    const str = val === null || val === undefined ? "" : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };
  return (
    "\uFEFF" +
    [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\r\n")
  );
}
