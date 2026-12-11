import type { Actor } from "@badminton/auth-contracts";
import { ForbiddenException } from "@nestjs/common";
export function assertCenterManager(
  actor: Actor,
  center: { managerId: string; managerAuthVersion?: number },
) {
  if (
    actor.role !== "super_admin" &&
    !(
      actor.role === "center_manager" &&
      center.managerId === actor.userId &&
      (center.managerAuthVersion ?? 0) === (actor.authVersion ?? 0)
    )
  )
    throw new ForbiddenException("Bạn không quản lý trung tâm này");
}

export function assertCenterStaffOrManager(
  actor: Actor,
  center: { id: string; managerId: string; managerAuthVersion?: number },
) {
  if (actor.role === "staff") {
    if (!actor.centerId || actor.centerId !== center.id) {
      throw new ForbiddenException("Bạn không thuộc cụm sân này");
    }
    return;
  }
  assertCenterManager(actor, center);
}
