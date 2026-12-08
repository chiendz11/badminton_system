import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DIRECTORY_SYNC_INTERVAL_MS,
  directorySyncIntervalMs,
  validateEnvironment,
} from "../../src/common/config/environment";
import { Telemetry } from "../../src/common/observability/telemetry";
import { emptySnapshotStats, planSnapshotWrite } from "../../src/directory/directory-snapshot";
import { DirectorySyncService } from "../../src/directory/directory-sync.service";
import { reindexDirectory } from "../../src/directory/reindex";
import type { UserDirectory } from "../../src/directory/user-directory";
import {
  createUserDirectorySource,
  DirectorySourceError,
  IdentityUserDirectorySource,
  type DirectorySourcePage,
  type DirectorySourceUser,
  type UserDirectorySource,
} from "../../src/directory/user-directory-source";

const credentials = {
  tokenUrl: "http://identity.test/oauth/token",
  clientId: "social-service",
  clientSecret: "s".repeat(40),
};
const U = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n: number, over: Partial<DirectorySourceUser> = {}): DirectorySourceUser => ({
  userId: U(n),
  displayName: `User ${n}`,
  role: "user",
  isActive: true,
  ...over,
});

/** Fake Identity: /oauth/token plus a scripted sequence of /internal/identity/users answers. */
function identityTransport(pages: (() => Response)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/oauth/token")) {
      const scope = new URLSearchParams(String(init?.body)).get("scope");
      return Response.json({ access_token: "svc-" + calls.length, token_type: "Bearer", expires_in: 300, scope });
    }
    const next = pages.shift();
    if (!next) throw new Error("unexpected call " + String(url));
    return next();
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

async function collect(source: UserDirectorySource) {
  const pages: DirectorySourcePage[] = [];
  for await (const page of source.pages()) pages.push(page);
  return pages;
}

describe("IdentityUserDirectorySource", () => {
  it("requests a directory-read token for badminton-identity-api and follows nextCursor to the end", async () => {
    const { fn, calls } = identityTransport([
      () => Response.json({ items: [user(1)], nextCursor: "c1" }),
      () => Response.json({ items: [user(2, { displayName: null, isActive: false, role: "center_manager" })], nextCursor: "c2" }),
      () => Response.json({ items: [], nextCursor: null }),
    ]);
    const source = new IdentityUserDirectorySource("http://identity:8084/", credentials, fn, { pageSize: 1 });
    const pages = await collect(source);
    expect(pages.map((p) => p.items.map((u) => u.userId))).toEqual([[U(1)], [U(2)], []]);
    expect(pages[1].items[0]).toEqual({ userId: U(2), displayName: null, role: "center_manager", isActive: false });
    for (const page of pages) expect(page.fetchedAt).toBeInstanceOf(Date);
    const token = new URLSearchParams(String(calls[0].init?.body));
    expect(token.get("audience")).toBe("badminton-identity-api");
    expect(token.get("scope")).toBe("identity:users:directory-read");
    const listed = calls.filter((c) => !c.url.endsWith("/oauth/token")).map((c) => new URL(c.url));
    expect(listed.map((u) => u.pathname)).toEqual(Array(3).fill("/internal/identity/users"));
    expect(listed.map((u) => u.searchParams.get("cursor"))).toEqual([null, "c1", "c2"]);
    expect(listed[0].searchParams.get("limit")).toBe("1");
    // No role/isActive filter: inactive users must come back so the index can hide them.
    expect(listed[0].searchParams.has("isActive")).toBe(false);
    expect(calls.filter((c) => c.url.endsWith("/oauth/token"))).toHaveLength(1);
  });

  it("stops with an error when Identity hands back a cursor it already gave", async () => {
    const { fn } = identityTransport([
      () => Response.json({ items: [user(1)], nextCursor: "c1" }),
      () => Response.json({ items: [user(2)], nextCursor: "c2" }),
      () => Response.json({ items: [user(3)], nextCursor: "c1" }),
    ]);
    const source = new IdentityUserDirectorySource("http://identity:8084", credentials, fn);
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const page of source.pages()) seen.push(...page.items.map((u) => u.userId));
      })(),
    ).rejects.toThrow(/cursor repeated/);
    expect(seen).toEqual([U(1), U(2), U(3)]);
  });

  it("caps the number of pages", async () => {
    const { fn } = identityTransport(Array.from({ length: 5 }, (_, i) => () => Response.json({ items: [], nextCursor: "c" + i })));
    const source = new IdentityUserDirectorySource("http://identity:8084", credentials, fn, { maxPages: 3 });
    await expect(collect(source)).rejects.toThrow(/more than 3 pages/);
  });

  it("retries once with a fresh token on 401, then fails closed", async () => {
    const ok = identityTransport([() => new Response(null, { status: 401 }), () => Response.json({ items: [], nextCursor: null })]);
    await expect(new IdentityUserDirectorySource("http://identity:8084", credentials, ok.fn).listUsers()).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(ok.calls.filter((c) => c.url.endsWith("/oauth/token"))).toHaveLength(2);
    const denied = identityTransport([() => new Response(null, { status: 401 }), () => new Response(null, { status: 401 })]);
    await expect(new IdentityUserDirectorySource("http://identity:8084", credentials, denied.fn).listUsers()).rejects.toThrow(
      /status 401/,
    );
  });

  it.each([
    ["5xx", () => new Response(null, { status: 503 })],
    ["non-JSON", () => new Response("<html>", { status: 200 })],
    ["missing items", () => Response.json({ nextCursor: null })],
    ["bad role", () => Response.json({ items: [{ ...user(1), role: "root" }], nextCursor: null })],
    ["bad isActive", () => Response.json({ items: [{ ...user(1), isActive: "yes" }], nextCursor: null })],
    ["empty cursor", () => Response.json({ items: [], nextCursor: "" })],
  ])("rejects %s answers as DirectorySourceError", async (_name, answer) => {
    const { fn } = identityTransport([answer]);
    await expect(new IdentityUserDirectorySource("http://identity:8084", credentials, fn).listUsers()).rejects.toBeInstanceOf(
      DirectorySourceError,
    );
  });

  it("is only created with IDENTITY_INTERNAL_URL and M2M credentials", () => {
    const m2m = {
      IDENTITY_TOKEN_URL: credentials.tokenUrl,
      M2M_CLIENT_ID: credentials.clientId,
      M2M_CLIENT_SECRET: credentials.clientSecret,
    };
    expect(createUserDirectorySource({})).toBeUndefined();
    expect(createUserDirectorySource(m2m)).toBeUndefined();
    expect(createUserDirectorySource({ IDENTITY_INTERNAL_URL: "http://identity:8084" })).toBeUndefined();
    expect(createUserDirectorySource({ ...m2m, IDENTITY_INTERNAL_URL: "http://identity:8084" })).toBeInstanceOf(
      IdentityUserDirectorySource,
    );
  });
});

describe("planSnapshotWrite", () => {
  const fetchedAt = new Date("2026-12-08T10:00:00.000Z");
  const doc = (over: Record<string, unknown> = {}) => ({
    id: U(1),
    displayName: "Old Name",
    role: "user" as const,
    isActive: true,
    identityVersion: 7,
    updatedAt: "2026-12-08T09:00:00.000Z",
    ...over,
  });

  it("creates active named users and nothing else", () => {
    expect(planSnapshotWrite(undefined, user(1, { displayName: "  An  " }), fetchedAt)).toEqual({
      outcome: "created",
      write: { id: U(1), displayName: "An", role: "user", isActive: true, updatedAt: fetchedAt.toISOString() },
    });
    expect(planSnapshotWrite(undefined, user(1, { isActive: false }), fetchedAt).outcome).toBe("skipped_inactive");
    expect(planSnapshotWrite(undefined, user(1, { displayName: " " }), fetchedAt).outcome).toBe("skipped_no_name");
    expect(planSnapshotWrite(undefined, user(1, { userId: "bad id!" }), fetchedAt).outcome).toBe("invalid_id");
  });

  it("lets Identity win over an older document but never writes identityVersion", () => {
    const plan = planSnapshotWrite(doc(), user(1, { displayName: "New Name", isActive: false }), fetchedAt);
    expect(plan.outcome).toBe("updated");
    expect(plan.write).toEqual({
      id: U(1),
      displayName: "New Name",
      role: "user",
      isActive: false,
      updatedAt: fetchedAt.toISOString(),
    });
    expect(plan.write).not.toHaveProperty("identityVersion");
  });

  it("keeps the indexed name when Identity has none, and reports identical rows as unchanged", () => {
    expect(planSnapshotWrite(doc(), user(1, { displayName: null }), fetchedAt).outcome).toBe("unchanged");
    expect(planSnapshotWrite(doc(), user(1, { displayName: "Old Name" }), fetchedAt).outcome).toBe("unchanged");
    expect(planSnapshotWrite(doc(), user(1, { displayName: null, role: "center_manager" }), fetchedAt).write).toMatchObject({
      displayName: "Old Name",
      role: "center_manager",
    });
  });

  it("never overwrites a document written after the page was read", () => {
    const fresher = doc({ displayName: "Renamed Live", updatedAt: "2026-12-08T10:00:00.001Z" });
    expect(planSnapshotWrite(fresher, user(1, { displayName: "Stale Name" }), fetchedAt)).toEqual({ outcome: "skipped_newer" });
  });
});

function fakeDirectory(over: Partial<UserDirectory> = {}) {
  return {
    enabled: true,
    ensureIndex: vi.fn(async () => undefined),
    upsertSelf: vi.fn(),
    applyIdentityUpdate: vi.fn(),
    search: vi.fn(),
    applySnapshot: vi.fn(async (users: DirectorySourceUser[]) => ({ ...emptySnapshotStats(), created: users.length })),
    deactivateMissing: vi.fn(async () => 1),
    countDocuments: vi.fn(async () => 0),
    displayNames: vi.fn(async () => new Map<string, string>()),
    isActiveUser: vi.fn(async () => true),
    ...over,
  } satisfies UserDirectory;
}

const pagesSource = (pages: DirectorySourceUser[][]): UserDirectorySource => ({
  async *pages() {
    for (const items of pages) yield { items, fetchedAt: new Date() };
  },
});

describe("reindexDirectory", () => {
  it("syncs settings, applies each page and sweeps ids Identity did not list", async () => {
    const directory = fakeDirectory();
    const result = await reindexDirectory(directory, pagesSource([[user(1), user(2)], [user(3, { isActive: false })]]), {
      clock: () => 1_000,
    });
    expect(directory.ensureIndex).toHaveBeenCalledTimes(1);
    expect(directory.applySnapshot).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ settingsSynced: true, pages: 2, fetched: 3, created: 3, deactivatedMissing: 1 });
    const [seen, before] = vi.mocked(directory.deactivateMissing).mock.calls[0] as unknown as [Set<string>, Date];
    expect([...seen].sort()).toEqual([U(1), U(2), U(3)]);
    expect(before.getTime()).toBe(1_000);
  });

  it("does not sweep when the listing fails part-way", async () => {
    const directory = fakeDirectory();
    const source: UserDirectorySource = {
      async *pages() {
        yield { items: [user(1)], fetchedAt: new Date() };
        throw new DirectorySourceError("status 503");
      },
    };
    await expect(reindexDirectory(directory, source)).rejects.toThrow(/503/);
    expect(directory.applySnapshot).toHaveBeenCalledTimes(1);
    expect(directory.deactivateMissing).not.toHaveBeenCalled();
  });
});

describe("DirectorySyncService", () => {
  const service = (directory: UserDirectory, source: UserDirectorySource | null, intervalMs = 0) => {
    const telemetry = new Telemetry();
    return { telemetry, sync: new DirectorySyncService(directory, source, telemetry, intervalMs) };
  };
  const runs = async (telemetry: Telemetry) =>
    Object.fromEntries(
      (await telemetry.metrics.directorySyncRuns.get()).values.map((v) => [`${v.labels.trigger}:${v.labels.outcome}`, v.value]),
    );

  it("backfills at startup only when the index is empty", async () => {
    const empty = fakeDirectory();
    const a = service(empty, pagesSource([[user(1)]]));
    await expect(a.sync.syncIfEmpty()).resolves.toMatchObject({ created: 1 });
    expect(await runs(a.telemetry)).toEqual({ "startup_empty:succeeded": 1 });
    expect((await a.telemetry.metrics.directorySyncLastSuccess.get()).values[0].value).toBeGreaterThan(0);

    const filled = fakeDirectory({ countDocuments: vi.fn(async () => 5) });
    const b = service(filled, pagesSource([[user(1)]]));
    await expect(b.sync.syncIfEmpty()).resolves.toBeUndefined();
    expect(filled.applySnapshot).not.toHaveBeenCalled();
  });

  it("never rejects: Identity or Meilisearch failures are logged and counted", async () => {
    const broken: UserDirectorySource = {
      async *pages() {
        throw new DirectorySourceError("status 503");
      },
    };
    const a = service(fakeDirectory(), broken);
    await expect(a.sync.run("interval")).resolves.toBeUndefined();
    const meiliDown = fakeDirectory({ countDocuments: vi.fn(async () => Promise.reject(new Error("meili down"))) });
    await expect(service(meiliDown, broken).sync.syncIfEmpty()).resolves.toBeUndefined();
    expect(await runs(a.telemetry)).toEqual({ "interval:failed": 1 });
  });

  it("joins a run already in flight instead of starting a second one", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const directory = fakeDirectory({
      applySnapshot: vi.fn(async () => {
        await gate;
        return emptySnapshotStats();
      }),
    });
    const { sync } = service(directory, pagesSource([[user(1)]]));
    const first = sync.run("interval");
    const second = sync.run("interval");
    expect(second).toBe(first);
    release();
    await first;
    expect(directory.applySnapshot).toHaveBeenCalledTimes(1);
  });

  it("schedules the interval only when enabled, and stops on shutdown", async () => {
    vi.useFakeTimers();
    try {
      const directory = fakeDirectory({ countDocuments: vi.fn(async () => 3) });
      const { sync } = service(directory, pagesSource([[user(1)]]), 60_000);
      sync.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(directory.applySnapshot).toHaveBeenCalledTimes(1);
      await sync.onApplicationShutdown();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(directory.applySnapshot).toHaveBeenCalledTimes(1);

      const off = fakeDirectory({ countDocuments: vi.fn(async () => 3) });
      service(off, pagesSource([[user(1)]]), 0).sync.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(DEFAULT_DIRECTORY_SYNC_INTERVAL_MS * 2);
      expect(off.applySnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing without a source or without Meilisearch", async () => {
    const directory = fakeDirectory();
    service(directory, null).sync.onApplicationBootstrap();
    service({ ...fakeDirectory(), enabled: false }, pagesSource([[user(1)]])).sync.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    expect(directory.countDocuments).not.toHaveBeenCalled();
  });
});

describe("directory sync environment", () => {
  const base = { MONGODB_URI: "mongodb://x/y", SOCKET_ALLOWED_ORIGINS: "http://localhost:5173" };
  it("defaults to six hours, 0 turns it off, nonsense is rejected", () => {
    expect(directorySyncIntervalMs({})).toBe(6 * 60 * 60 * 1000);
    expect(directorySyncIntervalMs({ DIRECTORY_SYNC_INTERVAL_MS: "0" })).toBe(0);
    expect(directorySyncIntervalMs({ DIRECTORY_SYNC_INTERVAL_MS: "900000" })).toBe(900_000);
    for (const bad of ["abc", "5000", "-1", "3000000000"]) {
      expect(directorySyncIntervalMs({ DIRECTORY_SYNC_INTERVAL_MS: bad })).toBeUndefined();
      expect(() => validateEnvironment({ ...base, DIRECTORY_SYNC_INTERVAL_MS: bad })).toThrow(/DIRECTORY_SYNC_INTERVAL_MS/);
    }
  });

  it("validates IDENTITY_INTERNAL_URL and requires it in production", () => {
    expect(() => validateEnvironment({ ...base, IDENTITY_INTERNAL_URL: "http://u:p@identity:8084" })).toThrow(
      /IDENTITY_INTERNAL_URL/,
    );
    expect(() => validateEnvironment({ ...base, IDENTITY_INTERNAL_URL: "http://identity:8084" })).not.toThrow();
    expect(() => validateEnvironment({ ...base, NODE_ENV: "production" })).toThrow(/IDENTITY_INTERNAL_URL is required/);
  });
});
