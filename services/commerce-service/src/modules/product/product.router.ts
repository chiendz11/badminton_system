import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/client";
import { assertRoles, requireActor } from "../../common/auth";
import { badRequest, notFound, parseWithSchema } from "../../common/errors";
import {
  hashPayload,
  readIdempotencyKey,
  runIdempotentTransaction,
} from "../../common/idempotency";

const CategoryEnum = z.enum([
  "DRINK",
  "SHUTTLECOCK",
  "RACKET_RENTAL",
  "STRINGING",
  "OTHER",
]);

const CreateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    barcode: z.string().trim().min(1).max(128).optional(),
    price: z.number().int().min(0).max(1_000_000_000),
    currency: z.literal("VND").default("VND"),
    unitSell: z.string().trim().min(1).max(40),
    unitImportQuantity: z.number().int().min(1).max(100_000),
    category: CategoryEnum.default("OTHER"),
    lowStockThreshold: z.number().int().min(0).max(100_000).default(5),
    active: z.boolean().default(true),
  })
  .strict();

const UpdateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    barcode: z.string().trim().min(1).max(128).nullable().optional(),
    price: z.number().int().min(0).max(1_000_000_000).optional(),
    unitSell: z.string().trim().min(1).max(40).optional(),
    unitImportQuantity: z.number().int().min(1).max(100_000).optional(),
    category: CategoryEnum.optional(),
    lowStockThreshold: z.number().int().min(0).max(100_000).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Cần ít nhất 1 trường để cập nhật");

function serializeProduct(p: {
  id: string;
  name: string;
  barcode: string | null;
  price: number;
  currency: string;
  unitSell: string;
  unitImportQuantity: number;
  category: string;
  lowStockThreshold: number;
  active: boolean;
}) {
  return {
    id: p.id,
    name: p.name,
    ...(p.barcode ? { barcode: p.barcode } : {}),
    price: p.price,
    currency: p.currency,
    unitSell: p.unitSell,
    unitImportQuantity: p.unitImportQuantity,
    category: p.category,
    lowStockThreshold: p.lowStockThreshold,
    active: p.active,
  };
}

export function productRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/products", async (req, res) => {
    const actor = requireActor(req);
    assertRoles(actor, ["staff", "center_manager", "super_admin"]);

    const limitRaw = req.query.limit ? Number(req.query.limit) : 20;
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
      throw badRequest("limit phải nằm trong khoảng 1..100");
    }
    const cursor = typeof req.query.cursor === "string" && req.query.cursor ? req.query.cursor : undefined;
    const activeQuery =
      req.query.active === "true" ? true : req.query.active === "false" ? false : undefined;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const rows = await prisma.product.findMany({
      where: {
        ...(activeQuery !== undefined ? { active: activeQuery } : {}),
        ...(search
          ? { name: { contains: search, mode: "insensitive" } }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    res.json({
      items: pageRows.map(serializeProduct),
      nextCursor,
    });
  });

  router.post("/products", async (req, res) => {
    const actor = requireActor(req);
    assertRoles(actor, ["center_manager", "super_admin"]);
    if (actor.role === "center_manager" && !actor.managedCenterIds.length) {
      throw badRequest("Tài khoản quản lý chưa được gán chi nhánh nào");
    }

    const key = readIdempotencyKey(req);
    const body = parseWithSchema(CreateProductSchema, req.body);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/products",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        const created = await tx.product.create({
          data: {
            id: randomUUID(),
            name: body.name,
            barcode: body.barcode ?? null,
            price: body.price,
            currency: body.currency,
            unitSell: body.unitSell,
            unitImportQuantity: body.unitImportQuantity,
            category: body.category,
            lowStockThreshold: body.lowStockThreshold,
            active: body.active,
          },
        });
        return serializeProduct(created);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  router.patch("/products/:productId", async (req, res) => {
    const actor = requireActor(req);
    assertRoles(actor, ["center_manager", "super_admin"]);
    const productId = req.params.productId;
    if (!z.string().uuid().safeParse(productId).success) {
      throw badRequest("productId không hợp lệ");
    }

    const key = readIdempotencyKey(req);
    const body = parseWithSchema(UpdateProductSchema, req.body);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: `PATCH:/products/${productId}`,
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 200,
      },
      async (tx) => {
        const existing = await tx.product.findUnique({ where: { id: productId } });
        if (!existing) throw notFound("Không tìm thấy sản phẩm");
        const updated = await tx.product.update({
          where: { id: productId },
          data: {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.barcode !== undefined ? { barcode: body.barcode } : {}),
            ...(body.price !== undefined ? { price: body.price } : {}),
            ...(body.unitSell !== undefined ? { unitSell: body.unitSell } : {}),
            ...(body.unitImportQuantity !== undefined
              ? { unitImportQuantity: body.unitImportQuantity }
              : {}),
            ...(body.category !== undefined ? { category: body.category } : {}),
            ...(body.lowStockThreshold !== undefined
              ? { lowStockThreshold: body.lowStockThreshold }
              : {}),
            ...(body.active !== undefined ? { active: body.active } : {}),
          },
        });
        return serializeProduct(updated);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  return router;
}
