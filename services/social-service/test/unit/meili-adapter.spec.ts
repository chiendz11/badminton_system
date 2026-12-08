import { beforeEach, describe, expect, it, vi } from "vitest";
import { DIRECTORY_SETTINGS, MeiliUserDirectory } from "../../src/directory/meili-user-directory";
import { DirectoryUnavailableError } from "../../src/directory/user-directory";

/** In-memory stand-in for the meilisearch client: documents merge like updateDocuments does. */
const fake = vi.hoisted(() => {
  const state = {
    docs: new Map<string, Record<string, unknown>>(),
    settings: [] as unknown[],
    createIndexStatus: "succeeded" as "succeeded" | "failed",
    down: false,
    searches: [] as unknown[],
    config: undefined as unknown,
  };
  let uid = 0;
  const enqueue = () => ({ taskUid: ++uid });
  const check = () => {
    if (state.down) throw new Error("fetch failed");
  };
  class MeiliSearchApiError extends Error {
    constructor(readonly cause: { code: string }) {
      super(cause.code);
    }
  }
  const index = {
    getDocument: async (id: string) => {
      check();
      const doc = state.docs.get(id);
      if (!doc) throw new MeiliSearchApiError({ code: "document_not_found" });
      return { ...doc };
    },
    updateDocuments: async (docs: Record<string, unknown>[]) => {
      check();
      for (const doc of docs) state.docs.set(doc.id as string, { ...(state.docs.get(doc.id as string) ?? {}), ...doc });
      return enqueue();
    },
    updateSettings: async (settings: unknown) => {
      check();
      state.settings.push(settings);
      return enqueue();
    },
    search: async (q: string, params: unknown) => {
      check();
      state.searches.push({ q, params });
      return { hits: [...state.docs.values()].filter((d) => d.isActive === true && d.displayName) };
    },
  };
  class MeiliSearch {
    constructor(config: unknown) {
      state.config = config;
    }
    index() {
      return index;
    }
    async createIndex() {
      check();
      return enqueue();
    }
    async waitForTask(taskUid: number) {
      return taskUid === 1 && state.createIndexStatus === "failed"
        ? { uid: taskUid, status: "failed", error: { code: "index_already_exists" } }
        : { uid: taskUid, status: "succeeded" };
    }
  }
  return { state, MeiliSearch, MeiliSearchApiError };
});

vi.mock("meilisearch", () => ({ MeiliSearch: fake.MeiliSearch, MeiliSearchApiError: fake.MeiliSearchApiError }));


const directory = () => new MeiliUserDirectory({ url: "http://meili:7700", apiKey: "k".repeat(20), timeoutMs: 500 });

beforeEach(() => {
  fake.state.docs.clear();
  fake.state.settings.length = 0;
  fake.state.searches.length = 0;
  fake.state.down = false;
});

describe("MeiliUserDirectory", () => {
  it("creates the index once, tolerates index_already_exists and applies the settings", async () => {
    fake.state.createIndexStatus = "failed";
    const dir = directory();
    await dir.ensureIndex();
    await dir.ensureIndex();
    expect(fake.state.settings).toEqual([
      { searchableAttributes: ["displayName"], filterableAttributes: ["isActive", "id"], displayedAttributes: [...DIRECTORY_SETTINGS.displayedAttributes] },
    ]);
    expect(fake.state.config).toMatchObject({ host: "http://meili:7700", timeout: 500 });
  });

  it("creates an active entry from claims, without email or phone", async () => {
    await directory().upsertSelf({ userId: "u1", displayName: "Nguyễn Văn An", role: "user" });
    const doc = fake.state.docs.get("u1")!;
    expect(Object.keys(doc).sort()).toEqual(["displayName", "id", "isActive", "role", "updatedAt"]);
    expect(doc).toMatchObject({ displayName: "Nguyễn Văn An", isActive: true, role: "user" });
  });

  it("never re-activates a user Identity locked; only the name follows the token", async () => {
    const dir = directory();
    await dir.applyIdentityUpdate({ userId: "u2", role: "user", isActive: false, version: 4 });
    await dir.upsertSelf({ userId: "u2", displayName: "Bị khóa", role: "super_admin" });
    expect(fake.state.docs.get("u2")).toMatchObject({ isActive: false, role: "user", displayName: "Bị khóa", identityVersion: 4 });
  });

  it("ignores identity updates that are not newer than the applied version", async () => {
    const dir = directory();
    await dir.applyIdentityUpdate({ userId: "u3", role: "user", isActive: false, version: 5 });
    await dir.applyIdentityUpdate({ userId: "u3", role: "user", isActive: true, version: 5 });
    await dir.applyIdentityUpdate({ userId: "u3", role: "user", isActive: true, version: 4 });
    expect(fake.state.docs.get("u3")).toMatchObject({ isActive: false, identityVersion: 5 });
    await dir.applyIdentityUpdate({ userId: "u3", role: "center_manager", isActive: true, version: 6 });
    expect(fake.state.docs.get("u3")).toMatchObject({ isActive: true, role: "center_manager", identityVersion: 6 });
  });

  it("filters inactive users in Meilisearch and drops the caller from the page", async () => {
    const dir = directory();
    for (const id of ["me", "a", "b"]) await dir.upsertSelf({ userId: id, displayName: id, role: "user" });
    const hits = await dir.search("ab", { excludeUserId: "me", limit: 1 });
    expect(hits).toEqual([{ userId: "a", displayName: "a" }]);
    expect(fake.state.searches.at(-1)).toEqual({
      q: "ab",
      params: { filter: "isActive = true", limit: 2, attributesToRetrieve: ["id", "displayName"] },
    });
  });

  it("skips ids Meilisearch cannot store and wraps transport failures", async () => {
    const dir = directory();
    await dir.upsertSelf({ userId: "bad id!", displayName: "x", role: "user" });
    expect(fake.state.docs.size).toBe(0);
    fake.state.down = true;
    await expect(dir.search("ab", { excludeUserId: "me", limit: 5 })).rejects.toBeInstanceOf(DirectoryUnavailableError);
    await expect(dir.upsertSelf({ userId: "u9", displayName: "x", role: "user" })).rejects.toBeInstanceOf(
      DirectoryUnavailableError,
    );
  });
});
