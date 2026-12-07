import { execFileSync } from "node:child_process";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import "reflect-metadata";
import request from "supertest";
import { keys, signUser } from "../../../../packages/auth-contracts/test/keys";
import { AppModule } from "../../src/app.module";
import { configureCommerceApp } from "../../src/bootstrap";
import { PrismaService } from "../../src/infrastructure/database/prisma.service";

const CENTER_ID = "11111111-1111-4111-8111-111111111111";

function signToken(userId: string, role: string): string {
  return signUser(
    { authVersion: 0, role, name: userId },
    {
      subject: userId,
      issuer: "badminton-identity",
      audience: "badminton-system",
      expiresIn: "1h",
    },
  );
}

describe("commerce-service PostgreSQL integration", () => {
  let app: INestApplication;
  let db: PrismaService;
  let container: StartedPostgreSqlContainer | undefined;

  beforeAll(async () => {
    process.env.IDENTITY_TEST_JWKS = JSON.stringify(keys.jwks);
    process.env.METRICS_TOKEN = "integration-metrics";
    delete process.env.SKIP_DB_CONNECT;

    if (process.env.DATABASE_URL) {
      const database = new URL(process.env.DATABASE_URL).pathname.slice(1);
      if (database !== "ci" && !database.endsWith("_test")) {
        throw new Error(
          "Refusing destructive integration tests against a non-test database",
        );
      }
    } else {
      container = await new PostgreSqlContainer("postgres:16-alpine")
        .withDatabase("commerce_test")
        .start();
      process.env.DATABASE_URL = container.getConnectionUri();
    }

    execFileSync("pnpm", ["prisma:migrate:deploy"], {
      cwd: process.cwd(),
      env: process.env,
      stdio: "pipe",
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureCommerceApp(app);
    await app.init();
    db = app.get(PrismaService);
  });

  beforeEach(async () => {
    await db.$executeRawUnsafe(`
      TRUNCATE TABLE
        "outbox_events",
        "idempotency_records",
        "stock_movements",
        "invoices",
        "sale_items",
        "sales",
        "stock_receipt_items",
        "stock_receipts",
        "inventory_balances",
        "partner_contracts",
        "products"
      RESTART IDENTITY CASCADE;
    `);
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it("persists partner contract, stock import, atomic POS sale, invoice, and outbox in PostgreSQL", async () => {
    const server = app.getHttpServer();
    const adminJwt = signToken("admin-1", "super_admin");
    const managerJwt = signToken("manager-1", "center_manager");

    await request(server)
      .post("/api/v1/partner-contracts")
      .set("Authorization", `Bearer ${adminJwt}`)
      .set("Idempotency-Key", "pg-contract-001")
      .send({
        centerId: CENTER_ID,
        managerId: "manager-1",
        packageType: "YEARLY_1",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        monthlyFee: 4500000,
      })
      .expect(201);

    const productRes = await request(server)
      .post("/api/v1/products")
      .set("Authorization", `Bearer ${managerJwt}`)
      .set("Idempotency-Key", "pg-product-001")
      .send({
        name: "Nước khoáng Lavie 500ml",
        price: 10000,
        currency: "VND",
        unitSell: "chai",
        unitImportQuantity: 24,
        active: true,
      })
      .expect(201);

    const productId = productRes.body.id;

    await request(server)
      .post("/api/v1/stock-receipts")
      .set("Authorization", `Bearer ${managerJwt}`)
      .set("Idempotency-Key", "pg-receipt-001")
      .send({
        centerId: CENTER_ID,
        items: [
          {
            productId,
            quantityImport: 1,
            unitImportQuantity: 24,
            importPrice: 120000,
          },
        ],
      })
      .expect(201);

    const saleRes = await request(server)
      .post("/api/v1/sales")
      .set("Authorization", `Bearer ${managerJwt}`)
      .set("Idempotency-Key", "pg-sale-001")
      .send({
        centerId: CENTER_ID,
        paymentMethod: "CASH",
        items: [{ productId, quantity: 4 }],
      })
      .expect(201);

    expect(saleRes.body.totalAmount).toBe(40000);

    const balance = await db.inventoryBalance.findUniqueOrThrow({
      where: {
        centerId_productId: { centerId: CENTER_ID, productId },
      },
    });
    expect(balance.quantity).toBe(20);

    const outboxCount = await db.outboxEvent.count();
    expect(outboxCount).toBe(2);
  });
});