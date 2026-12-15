import { describe, it, vi } from "vitest";
import request from "supertest";
import {
  IdentityLookupError,
  type Actor,
  type IdentityAccount,
  type VerifyUserJwt,
} from "@badminton/auth-contracts";
import { createCommerceApp } from "../../src/app";

const centerA = "11111111-1111-4111-8111-111111111111";
const centerB = "22222222-2222-4222-8222-222222222222";
const prodA = "33333333-3333-4333-8333-333333333333";

function setupApp(opts: { readyFails?: boolean } = {}) {
  const prisma = {
    $queryRaw: opts.readyFails
      ? vi.fn(async () => {
          throw new Error("db down");
        })
      : vi.fn(async () => [{ "?column?": 1 }]),
    shift: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
    },
  } as any;

  const verify: VerifyUserJwt = async (token) => {
    if (token === "staff-a") {
      return { userId: "staff-a", role: "staff", name: "Staff A", authVersion: 1 } as Actor;
    }
    if (token === "manager-a") {
      return { userId: "manager-a", role: "center_manager", name: "Manager A", authVersion: 1 } as Actor;
    }
    if (token === "must-change") {
      return { userId: "must-change", role: "staff", name: "New Staff", authVersion: 1 } as Actor;
    }
    if (token === "stale-version") {
      return { userId: "staff-a", role: "staff", name: "Staff A", authVersion: 0 } as Actor;
    }
    if (token === "identity-down") {
      return { userId: "identity-down", role: "staff", name: "Staff X", authVersion: 1 } as Actor;
    }
    throw new Error("invalid jwt");
  };

  const lookup = async (userId: string): Promise<IdentityAccount> => {
    if (userId === "identity-down") {
      throw new IdentityLookupError(503);
    }
    if (userId === "must-change") {
      return {
        userId,
        role: "staff",
        isActive: true,
        isVerified: true,
        authVersion: 1,
        mustChangePassword: true,
        staffCenterId: centerA,
      };
    }
    if (userId === "manager-a") {
      return {
        userId,
        role: "center_manager",
        isActive: true,
        isVerified: true,
        authVersion: 1,
        managedCenterIds: [centerA],
      };
    }
    return {
      userId,
      role: "staff",
      isActive: true,
      isVerified: true,
      authVersion: 1,
      staffCenterId: centerA,
    };
  };

  return createCommerceApp({
    prisma,
    verify,
    lookup,
    metricsToken: "metrics-token",
  });
}

describe("Commerce Validation, Auth Edge Cases & Health Probes", () => {
  it("kiểm tra root /health/live, /health/ready và trả 503 khi DB lỗi", async () => {
    const healthy = setupApp();
    await request(healthy).get("/health/live").expect(200, { status: "live" });
    await request(healthy).get("/health/ready").expect(200, { status: "ready" });

    const degraded = setupApp({ readyFails: true });
    await request(degraded).get("/health/ready").expect(503);
    await request(degraded).get("/api/v1/health/ready").expect(503);
  });

  it("chặn token sai/thiếu (401), phiên authVersion cũ (401), mustChangePassword (403) và identity 503", async () => {
    const app = setupApp();

    await request(app).get("/api/v1/products").expect(401);
    await request(app)
      .get("/api/v1/products")
      .set("Authorization", "Bearer bad-jwt")
      .expect(401);
    await request(app)
      .get("/api/v1/products")
      .set("Authorization", "Bearer stale-version")
      .expect(401);
    await request(app)
      .get("/api/v1/products")
      .set("Authorization", "Bearer must-change")
      .expect(403);
    await request(app)
      .get("/api/v1/products")
      .set("Authorization", "Bearer identity-down")
      .expect(503);
  });

  it("chặn staff trên mọi endpoint quản trị & chi nhánh khác", async () => {
    const app = setupApp();

    await request(app)
      .patch(`/api/v1/products/${prodA}`)
      .set("Authorization", "Bearer staff-a")
      .set("Idempotency-Key", "idem-upd-0001")
      .send({ active: false })
      .expect(403);

    await request(app)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer staff-a")
      .set("Idempotency-Key", "idem-rec-0001")
      .send({
        centerId: centerA,
        items: [{ productId: prodA, quantityImport: 1, unitImportQuantity: 10, importPrice: 10000 }],
      })
      .expect(403);

    await request(app)
      .post("/api/v1/stock-adjustments")
      .set("Authorization", "Bearer staff-a")
      .set("Idempotency-Key", "idem-adj-0001")
      .send({ centerId: centerA, productId: prodA, deltaQuantity: -1, reason: "Hỏng" })
      .expect(403);

    await request(app)
      .get(`/api/v1/cash-vouchers?centerId=${centerA}&scope=OPERATING`)
      .set("Authorization", "Bearer staff-a")
      .expect(403);

    await request(app)
      .get(`/api/v1/reports/sales?centerId=${centerA}&fromDate=2026-12-01&toDate=2026-12-15`)
      .set("Authorization", "Bearer staff-a")
      .expect(403);

    await request(app)
      .get("/api/v1/partner-contracts")
      .set("Authorization", "Bearer staff-a")
      .expect(403);

    await request(app)
      .get(`/api/v1/inventory?centerId=${centerB}`)
      .set("Authorization", "Bearer staff-a")
      .expect(403);

    await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer staff-a")
      .set("Idempotency-Key", "idem-shift-b")
      .send({ centerId: centerB, openingCash: 100000 })
      .expect(403);
  });

  it("từ chối 400 với các payload biên không hợp lệ (Zod boundaries)", async () => {
    const app = setupApp();

    // PATCH /products/:id rỗng
    await request(app)
      .patch(`/api/v1/products/${prodA}`)
      .set("Authorization", "Bearer manager-a")
      .set("Idempotency-Key", "idem-patch-empty")
      .send({})
      .expect(400);

    // Stock adjustment deltaQuantity = 0
    await request(app)
      .post("/api/v1/stock-adjustments")
      .set("Authorization", "Bearer manager-a")
      .set("Idempotency-Key", "idem-adj-zero")
      .send({ centerId: centerA, productId: prodA, deltaQuantity: 0, reason: "Zero" })
      .expect(400);

    // Sale quantity <= 0
    await request(app)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-a")
      .set("Idempotency-Key", "idem-sale-zero")
      .send({ centerId: centerA, items: [{ productId: prodA, quantity: 0 }], paymentMethod: "CASH" })
      .expect(400);

    // OpeningCash âm
    await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer manager-a")
      .set("Idempotency-Key", "idem-open-neg")
      .send({ centerId: centerA, openingCash: -1000 })
      .expect(400);

    // Báo cáo profit fromDate > toDate
    await request(app)
      .get(`/api/v1/reports/profit?centerId=${centerA}&fromDate=2026-12-20&toDate=2026-12-01`)
      .set("Authorization", "Bearer manager-a")
      .expect(400);

    // UUID param không hợp lệ
    await request(app)
      .get("/api/v1/sales/not-a-uuid")
      .set("Authorization", "Bearer manager-a")
      .expect(400);
  });
});
