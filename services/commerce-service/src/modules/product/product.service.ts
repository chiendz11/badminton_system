import type { Actor } from "@badminton/auth-contracts";
import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma, type Product } from "../../../generated/client";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import type { CreateProductDto, ListProductsQueryDto } from "./product.dto";

export interface ProductResponse {
  id: string;
  name: string;
  barcode?: string;
  price: number;
  currency: "VND";
  unitSell: string;
  unitImportQuantity: number;
  active: boolean;
}

function toProductResponse(p: Product): ProductResponse {
  return {
    id: p.id,
    name: p.name,
    ...(p.barcode ? { barcode: p.barcode } : {}),
    price: p.price,
    currency: "VND",
    unitSell: p.unitSell,
    unitImportQuantity: p.unitImportQuantity,
    active: p.active,
  };
}

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async list(query: ListProductsQueryDto): Promise<{
    items: ProductResponse[];
    nextCursor: string | null;
  }> {
    const limit = query.limit ?? 20;
    const rows = await this.prisma.product.findMany({
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: sliced.map(toProductResponse),
      nextCursor: hasMore ? sliced[sliced.length - 1].id : null,
    };
  }

  async create(
    actor: Actor,
    rawIdempotencyKey: string | undefined,
    dto: CreateProductDto,
  ): Promise<ProductResponse> {
    const idempotencyKey = this.idempotency.validateKey(rawIdempotencyKey);
    const requestHash = this.idempotency.hashPayload(dto);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const replay = await this.idempotency.findReplay<ProductResponse>(tx, {
          actorId: actor.userId,
          operation: "CREATE_PRODUCT",
          idempotencyKey,
          requestHash,
        });
        if (replay) return replay.body;

        const created = await tx.product.create({
          data: {
            name: dto.name.trim(),
            barcode: dto.barcode?.trim() || null,
            price: dto.price,
            currency: "VND",
            unitSell: dto.unitSell.trim(),
            unitImportQuantity: dto.unitImportQuantity,
            active: dto.active,
          },
        });

        const response = toProductResponse(created);
        await this.idempotency.saveResult(tx, {
          actorId: actor.userId,
          operation: "CREATE_PRODUCT",
          idempotencyKey,
          requestHash,
          responseStatus: 201,
          responseBody: response,
        });
        return response;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException({
          code: "CONFLICT",
          message: "Mã vạch sản phẩm đã tồn tại",
        });
      }
      throw error;
    }
  }
}