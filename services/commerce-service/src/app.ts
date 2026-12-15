import { timingSafeEqual } from "node:crypto";
import express from "express";
import helmet from "helmet";
import type { IdentityAccount, VerifyUserJwt } from "@badminton/auth-contracts";
import type { PrismaClient } from "../generated/client";
import { createAuthenticateMiddleware } from "./common/auth";
import { AppError, errorHandler } from "./common/errors";
import { createObservability } from "./common/observability";
import { cashbookRouter } from "./modules/cashbook/cashbook.router";
import { inventoryRouter } from "./modules/inventory/inventory.router";
import { invoiceRouter } from "./modules/invoice/invoice.router";
import { partnerContractRouter } from "./modules/partner-contract/partner-contract.router";
import { productRouter } from "./modules/product/product.router";
import { reportingRouter } from "./modules/reporting/reporting.router";
import { saleRouter } from "./modules/sale/sale.router";
import { shiftRouter } from "./modules/shift/shift.router";
import { stockRouter } from "./modules/stock/stock.router";

export interface CommerceAppDeps {
  prisma: PrismaClient;
  verify: VerifyUserJwt;
  lookup: (userId: string) => Promise<IdentityAccount>;
  readyCheck?: () => Promise<void>;
  metricsToken?: string;
}

export function createCommerceApp(deps: CommerceAppDeps) {
  const app = express();
  const observability = createObservability();

  app.disable("x-powered-by");
  app.use(observability.middleware, helmet());
  app.use(express.json({ limit: "256kb" }));

  const handleLive = (_req: express.Request, res: express.Response) => {
    res.json({ status: "live" });
  };
  const handleReady = async (
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    try {
      if (deps.readyCheck) {
        await deps.readyCheck();
      } else {
        await deps.prisma.$queryRaw`SELECT 1`;
      }
      res.json({ status: "ready" });
    } catch {
      next(new AppError(503, "Cơ sở dữ liệu chưa sẵn sàng", "DB_NOT_READY"));
    }
  };

  app.get("/health/live", handleLive);
  app.get("/health/ready", handleReady);

  const v1 = express.Router();
  v1.get("/health/live", handleLive);
  v1.get("/health/ready", handleReady);

  app.get("/metrics", async (req, res, next) => {
    const token = deps.metricsToken || "";
    const expected = Buffer.from("Bearer " + token);
    const actual = Buffer.from(req.get("authorization") || "");
    if (
      !token ||
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    ) {
      return next(new AppError(401, "Cần monitoring token", "UNAUTHORIZED"));
    }
    res
      .type(observability.registry.contentType)
      .send(await observability.registry.metrics());
  });

  // Protected business routes
  v1.use(createAuthenticateMiddleware(deps.verify, deps.lookup));
  v1.use(productRouter(deps.prisma));
  v1.use(inventoryRouter(deps.prisma));
  v1.use(stockRouter(deps.prisma));
  v1.use(saleRouter(deps.prisma));
  v1.use(invoiceRouter(deps.prisma));
  v1.use(shiftRouter(deps.prisma));
  v1.use(cashbookRouter(deps.prisma));
  v1.use(reportingRouter(deps.prisma));
  v1.use(partnerContractRouter(deps.prisma));

  app.use("/api/v1", v1);
  app.use((_req, _res, next) => {
    next(new AppError(404, "Route không tồn tại trên commerce-service", "NOT_FOUND"));
  });
  app.use(errorHandler());

  return app;
}
