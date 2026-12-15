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
});
