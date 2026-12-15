import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Actor, IdentityAccount, VerifyUserJwt } from "@badminton/auth-contracts";
import {
  assertCenterAccess,
  resolveAuthorizedCenters,
  type AuthenticatedActor,
} from "../../src/common/auth";
import { createCommerceApp } from "../../src/app";

const centerA = "11111111-1111-4111-8111-111111111111";
const centerB = "22222222-2222-4222-8222-222222222222";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "user-1",
    role: "staff",
    name: "Nhân viên A",
    staffCenterId: centerA,
    managedCenterIds: [],
    ...overrides,
  };
}

describe("Commerce RBAC & multi-branch scoping", () => {
  it("chặn staff truy cập chi nhánh khác và chặn staff xem báo cáo / tạo chi phí vận hành", () => {
    const staff = makeActor({ role: "staff", staffCenterId: centerA });

    expect(() =>
      assertCenterAccess(staff, centerA, ["staff", "center_manager"]),
    ).not.toThrow();
    expect(() =>
      assertCenterAccess(staff, centerB, ["staff", "center_manager"]),
    ).toThrow(/chi nhánh/);
    expect(() =>
      assertCenterAccess(staff, centerA, ["center_manager", "super_admin"]),
    ).toThrow(/Vai trò/);
  });

  it("chỉ cho phép center_manager thao tác trên các chi nhánh thuộc managedCenterIds", () => {
    const manager = makeActor({
      role: "center_manager",
      staffCenterId: null,
      managedCenterIds: [centerA],
    });

    expect(
      resolveAuthorizedCenters(manager, {}, ["center_manager", "super_admin"]),
    ).toEqual([centerA]);
    expect(
      resolveAuthorizedCenters(manager, { centerIds: centerA }, ["center_manager"]),
    ).toEqual([centerA]);
    expect(() =>
      resolveAuthorizedCenters(manager, { centerIds: `${centerA},${centerB}` }, ["center_manager"]),
    ).toThrow(/ngoài phạm vi/);
  });

  it("trả health/live, bảo vệ /metrics và từ chối user thường / thiếu Idempotency-Key", async () => {
    const fakePrisma = {
      $queryRaw: vi.fn(async () => [{ "?column?": 1 }]),
    } as any;
    const verify: VerifyUserJwt = async (token) => {
      if (token === "staff-token") {
        return { userId: "staff-1", role: "staff", name: "Staff", authVersion: 1 } as Actor;
      }
      if (token === "customer-token") {
        return { userId: "cust-1", role: "user", name: "Customer", authVersion: 1 } as Actor;
      }
      throw new Error("bad token");
    };
    const lookup = async (userId: string): Promise<IdentityAccount> => ({
      userId,
      role: userId === "staff-1" ? "staff" : "user",
      isActive: true,
      isVerified: true,
      authVersion: 1,
      staffCenterId: userId === "staff-1" ? centerA : null,
      managedCenterIds: [],
    });

    const app = createCommerceApp({
      prisma: fakePrisma,
      verify,
      lookup,
      metricsToken: "secret-metrics",
    });

    await request(app).get("/api/v1/health/live").expect(200, { status: "live" });
    await request(app).get("/api/v1/health/ready").expect(200, { status: "ready" });
    await request(app).get("/metrics").expect(401);
    await request(app)
      .get("/metrics")
      .set("Authorization", "Bearer secret-metrics")
      .expect(200);

    // Customer cannot access commerce endpoints
    await request(app)
      .get("/api/v1/products")
      .set("Authorization", "Bearer customer-token")
      .expect(403);

    // Staff cannot create product, cannot create OPERATING voucher, cannot view profit report
    await request(app)
      .post("/api/v1/products")
      .set("Authorization", "Bearer staff-token")
      .set("Idempotency-Key", "idem-prod-0001")
      .send({
        name: "Nước suối",
        price: 10000,
        currency: "VND",
        unitSell: "Chai",
        unitImportQuantity: 24,
        active: true,
      })
      .expect(403);

    await request(app)
      .post("/api/v1/cash-vouchers")
      .set("Authorization", "Bearer staff-token")
      .set("Idempotency-Key", "idem-voucher-0001")
      .send({
        centerId: centerA,
        type: "OUT",
        scope: "OPERATING",
        amount: 50000,
        category: "Tiền điện",
      })
      .expect(403);

    await request(app)
      .get(`/api/v1/reports/profit?centerId=${centerA}&fromDate=2026-12-01&toDate=2026-12-31`)
      .set("Authorization", "Bearer staff-token")
      .expect(403);

    // Missing Idempotency-Key rejected with 400
    await request(app)
      .post("/api/v1/shifts/open")
      .set("Authorization", "Bearer staff-token")
      .send({ centerId: centerA, openingCash: 300000 })
      .expect(400);
  });
});
