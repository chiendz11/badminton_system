import type { Actor } from "@badminton/auth-contracts";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import "reflect-metadata";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import { configureCommerceApp } from "../../src/bootstrap";
import * as verifyActorModule from "../../src/common/auth/verify-actor";
import { PrismaService } from "../../src/infrastructure/database/prisma.service";
import { FakePrismaService } from "../fake-prisma.service";

const TOKENS: Record<string, Actor> = {
  "admin-token": {
    userId: "admin-1",
    role: "super_admin",
    name: "Super Admin",
  },
  "manager-a-token": {
    userId: "manager-a",
    role: "center_manager",
    name: "Manager A",
  },
  "manager-b-token": {
    userId: "manager-b",
    role: "center_manager",
    name: "Manager B",
  },
  "customer-token": {
    userId: "cust-1",
    role: "user",
    name: "Customer One",
  },
};

const CENTER_A = "11111111-1111-4111-8111-111111111111";

describe("commerce-service unit & HTTP invariants", () => {
  let app: INestApplication;
  let fakePrisma: FakePrismaService;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.METRICS_TOKEN = "test-metrics-secret";
    process.env.SKIP_DB_CONNECT = "true";

    jest
      .spyOn(verifyActorModule, "verifyActor")
      .mockImplementation(async (token: string) => {
        const actor = TOKENS[token];
        if (!actor) throw new Error("Invalid token");
        return actor;
      });

    fakePrisma = new FakePrismaService();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(fakePrisma)
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureCommerceApp(app);
    await app.init();
  });

  beforeEach(() => {
    fakePrisma.products = [];
    fakePrisma.inventoryBalances = [];
    fakePrisma.stockReceipts = [];
    fakePrisma.stockMovements = [];
    fakePrisma.sales = [];
    fakePrisma.invoices = [];
    fakePrisma.partnerContracts = [];
    fakePrisma.idempotencyRecords = [];
    fakePrisma.outboxEvents = [];
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it("exposes health probes and protects /metrics", async () => {
    const server = app.getHttpServer();

    await request(server).get("/health/live").expect(200, { status: "live" });
    await request(server).get("/health/ready").expect(200, { status: "ready" });
    await request(server).get("/metrics").expect(401);
    await request(server)
      .get("/metrics")
      .set("Authorization", "Bearer test-metrics-secret")
      .expect(200);
  });

  it("enforces RBAC and center scope via active PartnerContract", async () => {
    const server = app.getHttpServer();

    await request(server)
      .get("/api/v1/products")
      .set("Authorization", "Bearer customer-token")
      .expect(403);

    const contractRes = await request(server)
      .post("/api/v1/partner-contracts")
      .set("Authorization", "Bearer admin-token")
      .set("Idempotency-Key", "contract-create-001")
      .send({
        centerId: CENTER_A,
        managerId: "manager-a",
        packageType: "YEARLY_1",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        monthlyFee: 5000000,
      })
      .expect(201);

    expect(contractRes.body.status).toBe("ACTIVE");
    expect(fakePrisma.outboxEvents).toHaveLength(1);
    expect(fakePrisma.outboxEvents[0].type).toBe("contract.status-changed.v1");

    await request(server)
      .get(`/api/v1/inventory?centerId=${CENTER_A}`)
      .set("Authorization", "Bearer manager-a-token")
      .expect(200);

    await request(server)
      .get(`/api/v1/inventory?centerId=${CENTER_A}`)
      .set("Authorization", "Bearer manager-b-token")
      .expect(403);
  });

  it("executes stock receipt, atomic POS sale, invoice, outbox, and idempotency replay", async () => {
    const server = app.getHttpServer();

    await request(server)
      .post("/api/v1/partner-contracts")
      .set("Authorization", "Bearer admin-token")
      .set("Idempotency-Key", "contract-create-002")
      .send({
        centerId: CENTER_A,
        managerId: "manager-a",
        packageType: "MONTHLY_6",
        startDate: "2026-01-01",
        endDate: "2026-06-30",
        monthlyFee: 3000000,
      })
      .expect(201);

    const prodRes = await request(server)
      .post("/api/v1/products")
      .set("Authorization", "Bearer manager-a-token")
      .set("Idempotency-Key", "prod-create-001")
      .send({
        name: "Ống cầu lông Hải Yến",
        barcode: "893000111222",
        price: 25000,
        currency: "VND",
        unitSell: "quả",
        unitImportQuantity: 12,
        active: true,
      })
      .expect(201);

    const productId = prodRes.body.id;

    await request(server)
      .post("/api/v1/stock-receipts")
      .set("Authorization", "Bearer manager-a-token")
      .set("Idempotency-Key", "receipt-create-001")
      .send({
        centerId: CENTER_A,
        supplier: "Đại lý Thể Thao Hà Nội",
        items: [
          {
            productId,
            quantityImport: 2,
            unitImportQuantity: 12,
            importPrice: 220000,
          },
        ],
      })
      .expect(201);

    const salePayload = {
      centerId: CENTER_A,
      paymentMethod: "CASH",
      items: [{ productId, quantity: 5 }],
    };

    const saleRes = await request(server)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-a-token")
      .set("Idempotency-Key", "sale-create-001")
      .set("X-Request-Id", "req-pos-123")
      .send(salePayload)
      .expect(201);

    expect(saleRes.body.totalAmount).toBe(125000);
    expect(saleRes.body.invoiceId).toBeDefined();

    const replayRes = await request(server)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-a-token")
      .set("Idempotency-Key", "sale-create-001")
      .send(salePayload)
      .expect(201);

    expect(replayRes.body.id).toBe(saleRes.body.id);
    expect(fakePrisma.inventoryBalances[0].quantity).toBe(19);

    await request(server)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-a-token")
      .set("Idempotency-Key", "sale-create-001")
      .send({
        centerId: CENTER_A,
        paymentMethod: "CASH",
        items: [{ productId, quantity: 1 }],
      })
      .expect(409);

    await request(server)
      .post("/api/v1/sales")
      .set("Authorization", "Bearer manager-a-token")
      .set("Idempotency-Key", "sale-create-002")
      .send({
        centerId: CENTER_A,
        paymentMethod: "CASH",
        items: [{ productId, quantity: 20 }],
      })
      .expect(409);

    expect(fakePrisma.inventoryBalances[0].quantity).toBe(19);

    await request(server)
      .get(`/api/v1/invoices/${saleRes.body.invoiceId}`)
      .set("Authorization", "Bearer manager-a-token")
      .expect(200);

    const today = new Date().toISOString().slice(0, 10);
    const reportRes = await request(server)
      .get(
        `/api/v1/reports/sales?centerId=${CENTER_A}&fromDate=${today}&toDate=${today}`,
      )
      .set("Authorization", "Bearer manager-a-token")
      .expect(200);

    expect(reportRes.body.saleCount).toBe(1);
    expect(reportRes.body.totalAmount).toBe(125000);
  });
});