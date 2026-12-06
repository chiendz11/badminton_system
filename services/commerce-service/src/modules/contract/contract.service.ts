import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PartnerContract, Prisma } from "../../../generated/client";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import type {
  CreatePartnerContractDto,
  ListPartnerContractsQueryDto,
  UpdatePartnerContractStatusDto,
} from "./contract.dto";

export interface PartnerContractResponse {
  id: string;
  centerId: string;
  managerId: string;
  packageType: "MONTHLY_3" | "MONTHLY_6" | "YEARLY_1";
  startDate: string;
  endDate: string;
  monthlyFee: number;
  status: "ACTIVE" | "EXPIRED" | "SUSPENDED";
  createdAt: string;
}

function toContractResponse(c: PartnerContract): PartnerContractResponse {
  return {
    id: c.id,
    centerId: c.centerId,
    managerId: c.managerId,
    packageType: c.packageType,
    startDate: c.startDate,
    endDate: c.endDate,
    monthlyFee: c.monthlyFee,
    status: c.status,
    createdAt: c.createdAt.toISOString(),
  };
}

@Injectable()
export class ContractService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async list(
    actor: Actor,
    query: ListPartnerContractsQueryDto,
  ): Promise<{ items: PartnerContractResponse[]; nextCursor: string | null }> {
    const limit = query.limit ?? 20;
    const where: Prisma.PartnerContractWhereInput = {
      ...(query.centerId ? { centerId: query.centerId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(actor.role === "center_manager" ? { managerId: actor.userId } : {}),
    };

    const rows = await this.prisma.partnerContract.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;

    return {
      items: sliced.map(toContractResponse),
      nextCursor: hasMore ? sliced[sliced.length - 1].id : null,
    };
  }

  async getOne(
    actor: Actor,
    contractId: string,
  ): Promise<PartnerContractResponse> {
    const contract = await this.prisma.partnerContract.findUnique({
      where: { id: contractId },
    });

    if (!contract) {
      throw new NotFoundException({
        code: "NOT_FOUND",
        message: "Không tìm thấy hợp đồng đối tác",
      });
    }

    if (
      actor.role !== "super_admin" &&
      !(actor.role === "center_manager" && contract.managerId === actor.userId)
    ) {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "Bạn không có quyền xem hợp đồng này",
      });
    }

    return toContractResponse(contract);
  }

  async create(
    actor: Actor,
    rawIdempotencyKey: string | undefined,
    requestId: string | undefined,
    dto: CreatePartnerContractDto,
  ): Promise<PartnerContractResponse> {
    const idempotencyKey = this.idempotency.validateKey(rawIdempotencyKey);
    if (dto.startDate > dto.endDate) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "startDate không được lớn hơn endDate",
      });
    }

    const requestHash = this.idempotency.hashPayload(dto);

    return this.prisma.$transaction(async (tx) => {
      const replay = await this.idempotency.findReplay<PartnerContractResponse>(
        tx,
        {
          actorId: actor.userId,
          operation: "CREATE_PARTNER_CONTRACT",
          idempotencyKey,
          requestHash,
        },
      );
      if (replay) return replay.body;

      const created = await tx.partnerContract.create({
        data: {
          centerId: dto.centerId,
          managerId: dto.managerId,
          packageType: dto.packageType,
          startDate: dto.startDate,
          endDate: dto.endDate,
          monthlyFee: dto.monthlyFee,
          status: "ACTIVE",
        },
      });

      const response = toContractResponse(created);

      await tx.outboxEvent.create({
        data: {
          type: "contract.status-changed.v1",
          aggregateId: created.id,
          correlationId: requestId || null,
          payload: JSON.parse(
            JSON.stringify({
              contractId: created.id,
              centerId: created.centerId,
              managerId: created.managerId,
              previousStatus: null,
              status: created.status,
              reason: "Contract created",
            }),
          ) as Prisma.InputJsonValue,
        },
      });

      await this.idempotency.saveResult(tx, {
        actorId: actor.userId,
        operation: "CREATE_PARTNER_CONTRACT",
        idempotencyKey,
        requestHash,
        responseStatus: 201,
        responseBody: response,
      });

      return response;
    });
  }

  async updateStatus(
    actor: Actor,
    contractId: string,
    rawIdempotencyKey: string | undefined,
    requestId: string | undefined,
    dto: UpdatePartnerContractStatusDto,
  ): Promise<PartnerContractResponse> {
    const idempotencyKey = this.idempotency.validateKey(rawIdempotencyKey);
    const requestHash = this.idempotency.hashPayload({ contractId, ...dto });

    return this.prisma.$transaction(async (tx) => {
      const replay = await this.idempotency.findReplay<PartnerContractResponse>(
        tx,
        {
          actorId: actor.userId,
          operation: "UPDATE_PARTNER_CONTRACT_STATUS",
          idempotencyKey,
          requestHash,
        },
      );
      if (replay) return replay.body;

      const existing = await tx.partnerContract.findUnique({
        where: { id: contractId },
      });
      if (!existing) {
        throw new NotFoundException({
          code: "NOT_FOUND",
          message: "Không tìm thấy hợp đồng đối tác",
        });
      }

      const updated = await tx.partnerContract.update({
        where: { id: contractId },
        data: {
          status: dto.status,
          statusNote: dto.reason.trim(),
        },
      });

      const response = toContractResponse(updated);

      await tx.outboxEvent.create({
        data: {
          type: "contract.status-changed.v1",
          aggregateId: updated.id,
          correlationId: requestId || null,
          payload: JSON.parse(
            JSON.stringify({
              contractId: updated.id,
              centerId: updated.centerId,
              managerId: updated.managerId,
              previousStatus: existing.status,
              status: updated.status,
              reason: dto.reason.trim(),
            }),
          ) as Prisma.InputJsonValue,
        },
      });

      await this.idempotency.saveResult(tx, {
        actorId: actor.userId,
        operation: "UPDATE_PARTNER_CONTRACT_STATUS",
        idempotencyKey,
        requestHash,
        responseStatus: 200,
        responseBody: response,
      });

      return response;
    });
  }
}