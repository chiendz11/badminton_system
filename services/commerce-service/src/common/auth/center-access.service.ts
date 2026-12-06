import type { Actor } from "@badminton/auth-contracts";
import { ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "../../infrastructure/database/prisma.service";

@Injectable()
export class CenterAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async assertCenterScope(actor: Actor, centerId: string): Promise<void> {
    if (actor.role === "super_admin") return;
    if (actor.role !== "center_manager") {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "Vai trò không được phép truy cập nghiệp vụ trung tâm",
      });
    }

    const activeContract = await this.prisma.partnerContract.findFirst({
      where: {
        centerId,
        managerId: actor.userId,
        status: "ACTIVE",
      },
    });

    if (!activeContract) {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "Bạn không quản lý trung tâm này hoặc hợp đồng chưa kích hoạt",
      });
    }
  }
}