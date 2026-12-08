import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeDirectoryUser {
  userId: string;
  displayName: string | null;
  role: "user" | "center_manager" | "super_admin";
  isActive: boolean;
}

/**
 * Minimal Identity for the directory sync: POST /oauth/token and GET /internal/identity/users with
 * keyset paging on userId like services/identity/src/management.ts (opaque base64url cursor).
 * `maxPageSize` lets a test force several pages with few users.
 */
export async function startFakeIdentityDirectory(options: { maxPageSize?: number } = {}) {
  const users = new Map<string, FakeDirectoryUser>();
  const state = { failListing: false, listings: 0, tokenScopes: [] as string[], audiences: [] as string[] };
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://identity.test");
      if (req.method === "POST" && url.pathname === "/oauth/token") {
        const form = new URLSearchParams(body);
        state.tokenScopes.push(form.get("scope") ?? "");
        state.audiences.push(form.get("audience") ?? "");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ access_token: "dir-token", token_type: "Bearer", expires_in: 300, scope: form.get("scope") }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/internal/identity/users") {
        if (req.headers.authorization !== "Bearer dir-token") {
          res.writeHead(401).end();
          return;
        }
        state.listings += 1;
        if (state.failListing) {
          res.writeHead(503).end();
          return;
        }
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 100), options.maxPageSize ?? 500);
        const cursor = url.searchParams.get("cursor");
        const after = cursor ? Buffer.from(cursor, "base64url").toString() : "";
        const sorted = [...users.values()].sort((a, b) => a.userId.localeCompare(b.userId)).filter((u) => u.userId > after);
        const items = sorted.slice(0, limit);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            items,
            nextCursor: sorted.length > limit ? Buffer.from(items[items.length - 1].userId).toString("base64url") : null,
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, users, state, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
