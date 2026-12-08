import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type FakePost = { sellerUserId: string; status: string } | "error";

/** Minimal identity /oauth/token + booking-core internal pass post endpoint for the real HTTP client. */
export async function startFakeCore() {
  const posts = new Map<string, FakePost>();
  const seen: { path: string; authorization?: string; body?: string }[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", authorization: req.headers.authorization, body });
      if (req.method === "POST" && req.url === "/oauth/token") {
        const form = new URLSearchParams(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ access_token: "svc-token", token_type: "Bearer", expires_in: 300, scope: form.get("scope") }),
        );
        return;
      }
      const match = /^\/internal\/booking\/pass-posts\/([0-9a-f-]+)$/.exec(req.url ?? "");
      if (req.method === "GET" && match) {
        if (req.headers.authorization !== "Bearer svc-token") {
          res.writeHead(401).end();
          return;
        }
        const post = posts.get(match[1]);
        if (post === "error") {
          res.writeHead(500).end();
          return;
        }
        if (!post) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: match[1],
            bookingId: "d0000000-0000-4000-8000-000000000001",
            sellerUserId: post.sellerUserId,
            status: post.status,
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, posts, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
