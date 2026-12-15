import { ForbiddenException } from "@nestjs/common";
import type { Actor } from "@badminton/auth-contracts";
import { assertCenterStaffOrManager } from "../../src/common/auth/center-access";
import { CentersService } from "../../src/modules/centers/centers.service";
import { Clock, Telemetry } from "../../src/common/observability/telemetry";
import { BookingTransactions } from "../../src/infrastructure/database/booking-transactions.service";
import { OutboxService } from "../../src/infrastructure/outbox/outbox.service";
import { IdentityClientService } from "../../src/modules/internal/identity-client.service";

const branchA = "ba0d0000-0000-4000-8000-000000000071";
const branchB = "ba0d0000-0000-4000-8000-000000000072";
const managerId = "ba0d0000-0000-4000-8000-000000000073";

describe("staff and multi-branch access in booking-core", () => {
  test("assertCenterStaffOrManager enforces exact single-branch scope for staff", () => {
    const staffA: Actor = {
      userId: "ba0d0000-0000-4000-8000-000000000074",
      role: "staff",
      name: "Staff A",
      authVersion: 0,
      centerId: branchA,
    };
    const centerA = { id: branchA, managerId, managerAuthVersion: 0 };
    const centerB = { id: branchB, managerId, managerAuthVersion: 0 };

    expect(() => assertCenterStaffOrManager(staffA, centerA)).not.toThrow();
    expect(() => assertCenterStaffOrManager(staffA, centerB)).toThrow(
      ForbiddenException,
    );
    expect(() =>
      assertCenterStaffOrManager({ ...staffA, centerId: null }, centerA),
    ).toThrow(ForbiddenException);
    expect(() =>
      assertCenterStaffOrManager(
        { userId: managerId, role: "center_manager", name: "Owner", authVersion: 0 },
        centerB,
      ),
    ).not.toThrow();
  });

  test("CentersService.listCenters(managed=true) scopes staff strictly to their assigned centerId", async () => {
    const findMany = jest.fn(async () => []);
    const count = jest.fn(async () => 0);
    const prisma = { center: { findMany, count } } as any;
    const service = new CentersService(
      prisma,
      {} as BookingTransactions,
      new Clock(),
      new Telemetry(),
      {} as OutboxService,
      {} as IdentityClientService,
    );

    const staffActor: Actor = {
      userId: "ba0d0000-0000-4000-8000-000000000075",
      role: "staff",
      name: "Staff A",
      authVersion: 0,
      centerId: branchA,
    };
    await service.listCenters({ managed: "true", page: 1, limit: 20 } as any, staffActor);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: branchA } }),
    );
  });
});
