import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module";
import { configureHttp } from "../../src/bootstrap-http";
import { ACTOR_VERIFIER } from "../../src/common/auth/auth.guard";
import { STORAGE_CONFIG } from "../../src/config";
import { loadStorageConfig } from "../../src/config";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
const OTHER_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x03, 0x04]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");

describe("storage-service HTTP + MongoDB integration", () => {
  let mongo: StartedMongoDBContainer;
  let app: INestApplication;

  beforeAll(async () => {
    mongo = await new MongoDBContainer("mongo:8").start();
    const uri = `${mongo.getConnectionString()}/storage_it?directConnection=true`;
    const config = loadStorageConfig({
      MONGODB_URI: uri,
      STORAGE_PROVIDER: "memory",
      METRICS_TOKEN: "test-metrics-secret",
      RECONCILE_INTERVAL_MS: "60000",
    });

    const verifier = async (token: string) => {
      if (token === "user-1") return { userId: "user-1", role: "user" as const, name: "User 1", authVersion: 0 };
      if (token === "user-2") return { userId: "user-2", role: "user" as const, name: "User 2", authVersion: 0 };
      if (token === "mgr-1") {
        return { userId: "mgr-1", role: "center_manager" as const, name: "Manager 1", authVersion: 0 };
      }
      if (token === "sa-1") return { userId: "sa-1", role: "super_admin" as const, name: "Super Admin", authVersion: 0 };
      throw new Error("invalid token");
    };

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STORAGE_CONFIG)
      .useValue(config)
      .overrideProvider(ACTOR_VERIFIER)
      .useValue(verifier)
      .compile();

    app = mod.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  it("enforces auth, magic bytes, idempotency, ACL, bulk-urls, delete, and health/metrics", async () => {
    const server = app.getHttpServer();

    await request(server).post("/api/v1/files").expect(401);

    await request(server)
      .post("/api/v1/files")
      .set("Authorization", "Bearer user-1")
      .set("Idempotency-Key", "logo-denied-001")
      .field("type", "CENTER_LOGO")
      .attach("file", PNG, { filename: "logo.png", contentType: "image/png" })
      .expect(403);

    await request(server)
      .post("/api/v1/files")
      .set("Authorization", "Bearer user-1")
      .set("Idempotency-Key", "spoof-bad-001")
      .field("type", "AVATAR")
      .attach("file", Buffer.from("<html>evil</html>"), {
        filename: "evil.png",
        contentType: "image/png",
      })
      .expect(400);

    const created = await request(server)
      .post("/api/v1/files")
      .set("Authorization", "Bearer user-1")
      .set("Idempotency-Key", "avatar-ok-0001")
      .field("type", "AVATAR")
      .attach("file", PNG, { filename: "avatar.png", contentType: "image/png" })
      .expect(201);
    expect(created.body).toMatchObject({
      uploaderUserId: "user-1",
      type: "AVATAR",
      mimeType: "image/png",
      status: "READY",
    });
    expect(created.body.url).toMatch(/^https:\/\//);

    // Idempotent replay + conflict on different payload
    const replay = await request(server)
      .post("/api/v1/files")
      .set("Authorization", "Bearer user-1")
      .set("Idempotency-Key", "avatar-ok-0001")
      .field("type", "AVATAR")
      .attach("file", PNG, { filename: "avatar.png", contentType: "image/png" })
      .expect(201);
    expect(replay.body.id).toBe(created.body.id);

    await request(server)
      .post("/api/v1/files")
      .set("Authorization", "Bearer user-1")
      .set("Idempotency-Key", "avatar-ok-0001")
      .field("type", "AVATAR")
      .attach("file", OTHER_PNG, { filename: "other.png", contentType: "image/png" })
      .expect(409);

    // Private INVOICE uploaded by center_manager
    const invoice = await request(server)
      .post("/api/v1/files")
      .set("Authorization", "Bearer mgr-1")
      .set("Idempotency-Key", "invoice-ok-001")
      .field("type", "INVOICE")
      .attach("file", PDF, { filename: "inv.pdf", contentType: "application/pdf" })
      .expect(201);

    // Public avatar readable by user-2; private invoice denied to user-2
    await request(server)
      .get(`/api/v1/files/${created.body.id}`)
      .set("Authorization", "Bearer user-2")
      .expect(200);
    await request(server)
      .get(`/api/v1/files/${invoice.body.id}`)
      .set("Authorization", "Bearer user-2")
      .expect(403);
    await request(server)
      .post("/api/v1/files/bulk-urls")
      .set("Authorization", "Bearer user-2")
      .send({ fileIds: [created.body.id, invoice.body.id] })
      .expect(403);

    const adminBulk = await request(server)
      .post("/api/v1/files/bulk-urls")
      .set("Authorization", "Bearer sa-1")
      .send({ fileIds: [created.body.id, invoice.body.id] })
      .expect(200);
    expect(adminBulk.body.items).toHaveLength(2);

    // Delete ACL + soft delete
    await request(server)
      .delete(`/api/v1/files/${created.body.id}`)
      .set("Authorization", "Bearer user-2")
      .expect(403);
    await request(server)
      .delete(`/api/v1/files/${created.body.id}`)
      .set("Authorization", "Bearer user-1")
      .expect(204);
    await request(server)
      .get(`/api/v1/files/${created.body.id}`)
      .set("Authorization", "Bearer user-1")
      .expect(404);

    // Ops endpoints
    await request(server).get("/health/live").expect(200, { status: "live" });
    await request(server).get("/health/ready").expect(200, { status: "ready" });
    await request(server).get("/metrics").expect(401);
    await request(server)
      .get("/metrics")
      .set("Authorization", "Bearer test-metrics-secret")
      .expect(200);
  });
});
