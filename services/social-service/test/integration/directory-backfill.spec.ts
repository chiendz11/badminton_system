import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { MeiliSearch } from "meilisearch";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module";
import { configureHttp } from "../../src/bootstrap/http";
import { Telemetry } from "../../src/common/observability/telemetry";
import { DirectorySyncService } from "../../src/directory/directory-sync.service";
import { EVENT_PUBLISHER, EVENT_SUBSCRIBER } from "../../src/events/event-bus";
import { FakeBus } from "../support/fake-bus";
import { startFakeIdentityDirectory } from "../support/fake-identity-directory";
import { installTestIdentity, userToken } from "../support/identity";

const API = "/api/v1";
const MEILI_KEY = "integration-meili-master-key-0002";
const INDEX = "users_backfill_it";
const ENV_KEYS = [
  "MEILI_URL",
  "MEILI_MASTER_KEY",
  "MEILI_USERS_INDEX",
  "MEILI_TIMEOUT_MS",
  "IDENTITY_INTERNAL_URL",
  "IDENTITY_TOKEN_URL",
  "M2M_CLIENT_ID",
  "M2M_CLIENT_SECRET",
  "DIRECTORY_SYNC_INTERVAL_MS",
];

let mongo: StartedMongoDBContainer;
let meili: StartedTestContainer;
let identity: Awaited<ReturnType<typeof startFakeIdentityDirectory>>;
let app: INestApplication;
let base: string;
let meiliClient: MeiliSearch;

/** Sorted ids make the keyset paging order predictable; none of these users ever calls /directory/me. */
const ids = Array.from({ length: 7 }, () => randomUUID()).sort();
const [searcher, hoa, khanh, locked, noName, manager, extra] = ids;
const outsider = randomUUID(); // indexed via /directory/me, unknown to Identity

const sync = () => app.get(DirectorySyncService);
const search = (q: string, who = searcher) =>
  request(base)
    .get(`${API}/users/search`)
    .query({ q, limit: 20 })
    .set({ Authorization: "Bearer " + userToken(who, { name: "Người Tìm" }) });
const foundIds = async (q: string) => {
  const res = await search(q);
  expect(res.status).toBe(200);
  return res.body.items.map((item: { userId: string }) => item.userId) as string[];
};
const documentCount = async () => (await meiliClient.index(INDEX).getDocuments({ limit: 1 })).total;

async function eventually<T>(probe: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (done(value) || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

beforeAll(async () => {
  installTestIdentity();
  identity = await startFakeIdentityDirectory({ maxPageSize: 3 });
  const put = (userId: string, displayName: string | null, isActive = true, role: "user" | "center_manager" = "user") =>
    identity.users.set(userId, { userId, displayName, role, isActive });
  put(searcher, "Người Tìm");
  put(hoa, "Phạm Thị Hoa");
  put(khanh, "Lê Quốc Khánh");
  put(locked, "Võ Bị Khoá", false);
  put(noName, null);
  put(manager, "Đặng Quản Lý", true, "center_manager");
  put(extra, "Hồ Văn Thêm");

  [mongo, meili] = await Promise.all([
    new MongoDBContainer("mongo:8").start(),
    new GenericContainer("getmeili/meilisearch:v1.10")
      .withEnvironment({ MEILI_MASTER_KEY: MEILI_KEY, MEILI_ENV: "development", MEILI_NO_ANALYTICS: "true" })
      .withExposedPorts(7700)
      .withWaitStrategy(Wait.forHttp("/health", 7700).forStatusCode(200))
      .start(),
  ]);
  process.env.MONGODB_URI = `${mongo.getConnectionString()}/social_directory_backfill_it?directConnection=true`;
  process.env.MEILI_URL = `http://${meili.getHost()}:${meili.getMappedPort(7700)}`;
  process.env.MEILI_MASTER_KEY = MEILI_KEY;
  process.env.MEILI_USERS_INDEX = INDEX;
  process.env.MEILI_TIMEOUT_MS = "1500";
  process.env.IDENTITY_INTERNAL_URL = identity.url;
  process.env.IDENTITY_TOKEN_URL = identity.url + "/oauth/token";
  process.env.M2M_CLIENT_ID = "social-service";
  process.env.M2M_CLIENT_SECRET = "s".repeat(40);
  process.env.DIRECTORY_SYNC_INTERVAL_MS = "0";
  delete process.env.RABBITMQ_URL;
  delete process.env.METRICS_TOKEN;
  delete process.env.BOOKING_CORE_INTERNAL_URL;
  meiliClient = new MeiliSearch({ host: process.env.MEILI_URL, apiKey: MEILI_KEY });

  const bus = new FakeBus();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EVENT_PUBLISHER)
    .useValue(bus)
    .overrideProvider(EVENT_SUBSCRIBER)
    .useValue(bus)
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  configureHttp(app);
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});

afterAll(async () => {
  await app?.close();
  await identity?.close();
  await meili?.stop().catch(() => undefined);
  await mongo?.stop();
  for (const name of ENV_KEYS) delete process.env[name];
});

describe("directory backfill from Identity (Mongo + Meilisearch + fake Identity)", () => {
  it("fills an empty index at startup: users who never called /directory/me become searchable", async () => {
    const hits = await eventually(() => foundIds("Hoa"), (found) => found.includes(hoa));
    expect(hits).toEqual([hoa]);
    await sync().whenIdle();
    expect(await foundIds("Khanh")).toEqual([khanh]);
    expect(await foundIds("Quan Ly")).toEqual([manager]);
    // One token for the identity audience with exactly the directory scope; 7 users at 3 per page.
    expect(identity.state.audiences).toEqual(["badminton-identity-api"]);
    expect(identity.state.tokenScopes).toEqual(["identity:users:directory-read"]);
    expect(identity.state.listings).toBe(3);
    // Inactive and nameless users are not indexed.
    expect(await foundIds("Khoa")).toEqual([]);
    expect(await documentCount()).toBe(5);
  });

  it("running the sync again creates no duplicates and changes nothing", async () => {
    const result = await sync().run("interval");
    expect(result).toMatchObject({
      pages: 3,
      fetched: 7,
      created: 0,
      updated: 0,
      unchanged: 5,
      skipped_inactive: 1,
      skipped_no_name: 1,
      deactivatedMissing: 0,
    });
    expect(await documentCount()).toBe(5);
    expect(await foundIds("Hoa")).toEqual([hoa]);
  });

  it("applies renames and locks, and deactivates documents Identity no longer lists", async () => {
    const put = await request(base)
      .put(`${API}/directory/me`)
      .set({ Authorization: "Bearer " + userToken(outsider, { name: "Ngoài Danh Bạ" }) });
    expect(put.status).toBe(204);
    expect(await foundIds("Danh Ba")).toEqual([outsider]);

    identity.users.set(hoa, { ...identity.users.get(hoa)!, displayName: "Phạm Thị Hoà Mới" });
    identity.users.set(khanh, { ...identity.users.get(khanh)!, isActive: false });
    // Identity drops its name: the index keeps the name it already has.
    identity.users.set(extra, { ...identity.users.get(extra)!, displayName: null });

    // The /directory/me write above happened before this run started, so the outsider is swept.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const result = await sync().run("interval");
    expect(result).toMatchObject({ created: 0, updated: 2, unchanged: 3, deactivatedMissing: 1 });

    const renamed = (await search("Hoa Moi")).body.items;
    expect(renamed).toEqual([{ userId: hoa, displayName: "Phạm Thị Hoà Mới", friendStatus: "NONE" }]);
    expect(await foundIds("Khanh")).toEqual([]);
    expect(await foundIds("Danh Ba")).toEqual([]);
    expect(await foundIds("Them")).toEqual([extra]);
    expect(await documentCount()).toBe(6);
  });

  it("an Identity outage fails the run without taking social down", async () => {
    identity.state.failListing = true;
    await expect(sync().run("interval")).resolves.toBeUndefined();
    const runs = await app.get(Telemetry).metrics.directorySyncRuns.get();
    expect(runs.values.find((v) => v.labels.outcome === "failed")?.value).toBe(1);
    expect(await foundIds("Hoa Moi")).toEqual([hoa]);
    expect((await request(base).get(`${API}/health/ready`)).status).toBe(200);
    identity.state.failListing = false;
  });
});
