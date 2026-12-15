import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Actor, IdentityAccount, VerifyUserJwt } from "@badminton/auth-contracts";
import { PrismaClient } from "../../generated/client";
import { createCommerceApp } from "../../src/app";

const center1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const center2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const verify: VerifyUserJwt = async (token) => {
  if (token === "manager-1") {
    return { userId: "manager-1", role: "center_manager", name: "Chủ sân Hùng", authVersion: 1 } as Actor;
  }
  if (token === "staff-1") {
    return { userId: "staff-1", role: "staff", name: "Lễ tân Lan", authVersion: 1 } as Actor;
  }
  if (token === "admin-1") {
    return { userId: "admin-1", role: "super_admin", name: "Super Admin", authVersion: 1 } as Actor;
  }
  throw new Error("Invalid token");
};

const lookup = async (userId: string): Promise<IdentityAccount> => {
  if (userId === "manager-1") {
    return {
      userId,
      role: "center_manager",
      isActive: true,
      isVerified: true,
      authVersion: 1,
      managedCenterIds: [center1, center2],
    };
  }
  if (userId === "staff-1") {
    return {
      userId,
      role: "staff",
      isActive: true,
      isVerified: true,
      authVersion: 1,
      staffCenterId: center1,
    };
  }
  return {
    userId,
    role: "super_admin",
    isActive: true,
    isVerified: true,
    authVersion: 1,
  };
};

describe("Commerce PostgreSQL Integration (Flow 9 POS/Inventory + Flow 10 Shift/Cashbook)", () => {
  let prisma: PrismaClient;
  let app: ReturnType<typeof createCommerceApp>;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    app = createCommerceApp({
      prisma,
      verify,
      lookup,
      metricsToken: "test-metrics",
    });
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "outbox_events",
        "idempotency_records",
        "cash_vouchers",
        "invoices",
        "sale_items",
        "stock_movements",
        "sales",
        "shifts",
        "stock_receipts",
        "inventory_balances",
        "products",
        "partner_contracts"
      CASCADE;
    `);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("chạy trọn luồng ACID Flow 9 & Flow 10: nhập kho -> mở ca -> bán POS + gộp tiền sân + cảnh báo tồn thấp -> phiếu thu/chi -> đóng ca khớp két -> lợi nhuận đa chi nhánh", async () => {
    // 1. Tạo sản phẩm
    const prodRes = await request(app)
      .post("/api/v1/products")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "prod-create-0001")
      .send({
        name: "Ống cầu Yonex AS-30",
        price: 250000,
        currency: "VND",
        unitSell: "Ống",
        unitImportQuantity: 10,
        category: "SHUTTLECOCK",
        lowStockThreshold: 8,
        active: true,
      })
      .expect(201);
    const productId = prodRes.body.id;

    // 2. Nhập kho 1 thùng = 10 ống, giá nhập 1.800.000đ
    await request(app)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "receipt-create-0001")
      .send({
        centerId: center1,
        supplier: "Yonex VN",
        items: [
          {
            productId,
            quantityImport: 1,
            unitImportQuantity: 10,
            importPrice: 1800000,
          },
        ],
      })
      .expect(201);

    // Replay same Idempotency-Key must not double stock
    await request(app)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "receipt-create-0001")
      .send({
        centerId: center1,
        supplier: "Yonex VN",
        items: [
          {
            productId,
            quantityImport: 1,
            unitImportQuantity: 10,
            importPrice: 1800000,
          },
        ],
      })
      .expect(201);

    const invAfterReceipt = await request(app)
      .get(`/api/v1/inventory?centerId=${center1}`)
      .set("Authorization", "Bearer staff-1")
      .expect(200);
    expect(invAfterReceipt.body.items[0].quantity).toBe(10);

    // 3. Staff mở ca trực với 500.000đ tiền lẻ đầu két
    const shiftRes = await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "shift-open-0001")
      .send({ centerId: center1, openingCash: 500000, note: "Ca tối" })
      .expect(201);
    const shiftId = shiftRes.body.id;

    // Opening a 2nd open shift on same center must fail 409
    await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "shift-open-0002")
      .send({ centerId: center1, openingCash: 200000 })
      .expect(409);

    // 4. Bán 3 ống cầu (= 750.000đ) + thu gộp 160.000đ tiền sân WALK_IN trả sau bằng CASH
    // Tồn còn 7 <= threshold 8 => phát sinh outbox commerce.low-stock-alert.v1 + commerce.sale-created.v1
    const saleRes = await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "sale-create-0001")
      .send({
        centerId: center1,
        items: [{ productId, quantity: 3 }],
        paymentMethod: "CASH",
        bookingId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        courtCashAmount: 160000,
        note: "Khách vãng lai sân 2",
      })
      .expect(201);

    expect(saleRes.body.totalAmount).toBe(750000);
    expect(saleRes.body.shiftId).toBe(shiftId);
    expect(saleRes.body.courtCashAmount).toBe(160000);

    const invoiceRes = await request(app)
      .get(`/api/v1/invoices/${saleRes.body.invoiceId}`)
      .set("Authorization", "Bearer staff-1")
      .expect(200);
    expect(invoiceRes.body.totalAmount).toBe(750000);

    // Outbox events verification
    const outbox = await prisma.outboxEvent.findMany({ orderBy: { createdAt: "asc" } });
    expect(outbox.map((e) => e.type).sort()).toEqual([
      "commerce.low-stock-alert.v1",
      "commerce.sale-created.v1",
    ]);

    // 5. Bán vượt tồn (cần 20 ống trong khi chỉ còn 7) => rollback toàn bộ 409
    await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "sale-over-0001")
      .send({
        centerId: center1,
        items: [{ productId, quantity: 20 }],
        paymentMethod: "CASH",
      })
      .expect(409);

    const invAfterFail = await request(app)
      .get(`/api/v1/inventory?centerId=${center1}`)
      .set("Authorization", "Bearer staff-1")
      .expect(200);
    expect(invAfterFail.body.items[0].quantity).toBe(7);

    // 6. Staff tạo phiếu chi trong ca: trả 40.000đ mua đá lạnh
    await request(app)
      .post("/api/v1/cash-vouchers")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "voucher-shift-0001")
      .send({
        centerId: center1,
        shiftId,
        type: "OUT",
        scope: "SHIFT",
        amount: 40000,
        category: "Mua đá lạnh",
      })
      .expect(201);

    // 7. Staff đóng ca: kỳ vọng = 500k + 750k + 160k - 40k = 1.370.000đ. Nhập thực tế 1.350.000đ => lệch -20.000đ
    const closeRes = await request(app)
      .post(`/api/v1/shifts/${shiftId}/close`)
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "shift-close-0001")
      .send({ actualCash: 1350000, note: "Thiếu 20k tiền lẻ" })
      .expect(200);
    expect(closeRes.body.expectedCash).toBe(1370000);
    expect(closeRes.body.actualCash).toBe(1350000);
    expect(closeRes.body.discrepancy).toBe(-20000);
    expect(closeRes.body.status).toBe("CLOSED");

    // 8. Manager ghi phiếu chi vận hành mặt bằng chi nhánh 2: 500.000đ
    await request(app)
      .post("/api/v1/cash-vouchers")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "voucher-op-0001")
      .send({
        centerId: center2,
        type: "OUT",
        scope: "OPERATING",
        amount: 500000,
        category: "Sửa bóng đèn",
      })
      .expect(201);

    // 9. Báo cáo lợi nhuận gộp đa chi nhánh
    const today = new Date().toISOString().slice(0, 10);
    const profitRes = await request(app)
      .get(`/api/v1/reports/profit?centerIds=${center1},${center2}&fromDate=${today}&toDate=${today}`)
      .set("Authorization", "Bearer manager-1")
      .expect(200);

    // Tổng POS = 750k, shiftCashIn = 160k, stockReceipts = 1800k, shiftOut = 40k, operatingOut = 500k
    // Net profit = 750 + 160 - 1800 - 40 - 500 = -1430k
    expect(profitRes.body.totals.posSalesRevenue).toBe(750000);
    expect(profitRes.body.totals.stockReceiptsCost).toBe(1800000);
    expect(profitRes.body.totals.shiftCashIn).toBe(160000);
    expect(profitRes.body.totals.shiftCashOut).toBe(40000);
    expect(profitRes.body.totals.operatingCashOut).toBe(500000);
    expect(profitRes.body.totals.netOperatingProfit).toBe(-1430000);
    expect(profitRes.body.branches).toHaveLength(2);
  });

  it("chống race condition khi 2 giao dịch POS bắn song song giành tồn kho cuối", async () => {
    const prodRes = await request(app)
      .post("/api/v1/products")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "race-prod-0001")
      .send({
        name: "Nước Revive",
        price: 15000,
        currency: "VND",
        unitSell: "Chai",
        unitImportQuantity: 1,
        active: true,
      })
      .expect(201);
    const productId = prodRes.body.id;

    await request(app)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "race-receipt-0001")
      .send({
        centerId: center1,
        items: [{ productId, quantityImport: 3, unitImportQuantity: 1, importPrice: 8000 }],
      })
      .expect(201);

    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/v1/sales")
        .set("Authorization", "Bearer staff-1")
        .set("Idempotency-Key", "race-sale-0001")
        .send({ centerId: center1, items: [{ productId, quantity: 3 }], paymentMethod: "CASH" }),
      request(app)
        .post("/api/v1/sales")
        .set("Authorization", "Bearer manager-1")
        .set("Idempotency-Key", "race-sale-0002")
        .send({ centerId: center1, items: [{ productId, quantity: 3 }], paymentMethod: "CASH" }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([201, 409]);

    const inv = await request(app)
      .get(`/api/v1/inventory?centerId=${center1}`)
      .set("Authorization", "Bearer staff-1")
      .expect(200);
    expect(inv.body.items[0].quantity).toBe(0);
  });

  it("trả 409 khi Idempotency-Key bị tái sử dụng với payload khác trên /sales và /shifts/open", async () => {
    await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "idem-dup-shift-1")
      .send({ centerId: center1, openingCash: 300000 })
      .expect(201);

    await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "idem-dup-shift-1")
      .send({ centerId: center1, openingCash: 999999 })
      .expect(409);

    const prod = await request(app)
      .post("/api/v1/products")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "idem-dup-prod-1")
      .send({
        name: "Băng quấn cán",
        price: 25000,
        currency: "VND",
        unitSell: "Cuộn",
        unitImportQuantity: 1,
        active: true,
      })
      .expect(201);

    await request(app)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "idem-dup-rec-1")
      .send({
        centerId: center1,
        items: [{ productId: prod.body.id, quantityImport: 10, unitImportQuantity: 1, importPrice: 12000 }],
      })
      .expect(201);

    await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "idem-dup-sale-1")
      .send({ centerId: center1, items: [{ productId: prod.body.id, quantity: 1 }], paymentMethod: "CASH" })
      .expect(201);

    await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "idem-dup-sale-1")
      .send({ centerId: center1, items: [{ productId: prod.body.id, quantity: 5 }], paymentMethod: "CASH" })
      .expect(409);
  });

  it("cập nhật sản phẩm, điều chỉnh tồn kho, xem thẻ kho và báo cáo doanh thu POS", async () => {
    const prod = await request(app)
      .post("/api/v1/products")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-prod-0001")
      .send({
        name: "Vợt thuê cơ bản",
        price: 50000,
        currency: "VND",
        unitSell: "Lượt",
        unitImportQuantity: 1,
        active: true,
      })
      .expect(201);
    const productId = prod.body.id;

    await request(app)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-rec-0001")
      .send({
        centerId: center1,
        items: [{ productId, quantityImport: 5, unitImportQuantity: 1, importPrice: 0 }],
      })
      .expect(201);

    // Điều chỉnh giảm 2 và kiểm tra chặn giảm âm vượt tồn
    await request(app)
      .post("/api/v1/stock-adjustments")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-adj-bad")
      .send({ centerId: center1, productId, deltaQuantity: -99, reason: "Sai" })
      .expect(409);

    const adj = await request(app)
      .post("/api/v1/stock-adjustments")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-adj-ok")
      .send({ centerId: center1, productId, deltaQuantity: -2, reason: "Hỏng dây" })
      .expect(201);
    expect(adj.body.balanceAfter).toBe(3);

    const movements = await request(app)
      .get(`/api/v1/stock-movements?centerId=${center1}`)
      .set("Authorization", "Bearer staff-1")
      .expect(200);
    expect(movements.body.items.length).toBeGreaterThanOrEqual(2);

    // Bán 1 đơn thành công rồi ngừng bán sản phẩm => đơn sau phải bị 409 PRODUCT_INACTIVE
    await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-sale-1")
      .send({ centerId: center1, items: [{ productId, quantity: 1 }], paymentMethod: "EXTERNAL_REFERENCE" })
      .expect(201);

    await request(app)
      .patch(`/api/v1/products/${productId}`)
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-prod-off")
      .send({ active: false })
      .expect(200);

    await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "upd-sale-2")
      .send({ centerId: center1, items: [{ productId, quantity: 1 }], paymentMethod: "CASH" })
      .expect(409);

    const today = new Date().toISOString().slice(0, 10);
    const salesRep = await request(app)
      .get(`/api/v1/reports/sales?centerId=${center1}&fromDate=${today}&toDate=${today}`)
      .set("Authorization", "Bearer manager-1")
      .expect(200);
    expect(salesRep.body.saleCount).toBe(1);
    expect(salesRep.body.totalAmount).toBe(50000);
  });

  it("chặn ghi phiếu/bán POS vào ca đã CLOSED và ẩn phiếu OPERATING khỏi staff", async () => {
    const open = await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "cls-open-0001")
      .send({ centerId: center1, openingCash: 100000 })
      .expect(201);
    const shiftId = open.body.id;

    await request(app)
      .post("/api/v1/cash-vouchers")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "cls-v-shift-1")
      .send({ centerId: center1, shiftId, type: "IN", scope: "SHIFT", amount: 20000, category: "Phụ thu" })
      .expect(201);

    await request(app)
      .post("/api/v1/cash-vouchers")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "cls-v-op-1")
      .send({ centerId: center1, type: "OUT", scope: "OPERATING", amount: 400000, category: "Tiền điện" })
      .expect(201);

    await request(app)
      .post(`/api/v1/shifts/${shiftId}/close`)
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "cls-close-0001")
      .send({ actualCash: 120000 })
      .expect(200);

    await request(app)
      .post("/api/v1/cash-vouchers")
      .set("Authorization", "Bearer staff-1")
      .set("Idempotency-Key", "cls-v-shift-after")
      .send({ centerId: center1, shiftId, type: "OUT", scope: "SHIFT", amount: 10000, category: "Sau đóng ca" })
      .expect(409);

    const staffVouchers = await request(app)
      .get(`/api/v1/cash-vouchers?centerId=${center1}`)
      .set("Authorization", "Bearer staff-1")
      .expect(200);
    expect(staffVouchers.body.items).toHaveLength(1);
    expect(staffVouchers.body.items[0].scope).toBe("SHIFT");
  });

  it("quản lý vòng đời PartnerContract đúng phân quyền super_admin vs center_manager", async () => {
    const created = await request(app)
      .post("/api/v1/partner-contracts")
      .set("Authorization", "Bearer admin-1")
      .set("Idempotency-Key", "pc-create-0001")
      .send({
        centerId: center1,
        managerId: "manager-1",
        packageType: "MONTHLY_6",
        startDate: "2026-12-01",
        endDate: "2027-06-01",
        monthlyFee: 1500000,
      })
      .expect(201);

    await request(app)
      .post("/api/v1/partner-contracts")
      .set("Authorization", "Bearer manager-1")
      .set("Idempotency-Key", "pc-create-deny")
      .send({
        centerId: center1,
        managerId: "manager-1",
        packageType: "MONTHLY_3",
        startDate: "2026-12-01",
        endDate: "2027-03-01",
        monthlyFee: 1000000,
      })
      .expect(403);

    const listManager = await request(app)
      .get(`/api/v1/partner-contracts?centerId=${center1}`)
      .set("Authorization", "Bearer manager-1")
      .expect(200);
    expect(listManager.body.items).toHaveLength(1);

    const updated = await request(app)
      .patch(`/api/v1/partner-contracts/${created.body.id}/status`)
      .set("Authorization", "Bearer admin-1")
      .set("Idempotency-Key", "pc-status-0001")
      .send({ status: "SUSPENDED", reason: "Quá hạn thanh toán B2B" })
      .expect(200);
    expect(updated.body.status).toBe("SUSPENDED");
  });
});
