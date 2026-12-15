#!/usr/bin/env node
/**
 * Automated post-deploy smoke test for Badminton Manager V2 (k3d local / Staging / Production).
 * Verifies SPAs, gateway health, GraphQL centers read, closed ACLs, WebSocket ingress routing,
 * and (optionally) authenticated inbox/storage upload+delete roundtrip.
 */

import { execFileSync } from "node:child_process";

const WEB_ORIGIN = (process.env.WEB_ORIGIN || "https://web.badminton.local").replace(/\/+$/, "");
const ADMIN_ORIGIN = (process.env.ADMIN_ORIGIN || "https://admin.badminton.local").replace(/\/+$/, "");
const API_ORIGIN = (process.env.API_ORIGIN || "https://api.badminton.local").replace(/\/+$/, "");
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 10_000);

if (process.env.SKIP_TLS_VERIFY === "true") {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const results = [];

async function check(name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", ms: Date.now() - start, detail: detail || "ok" });
  } catch (err) {
    results.push({
      name,
      status: "FAIL",
      ms: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

await check("Web SPA serves HTML", async () => {
  const res = await request(`${WEB_ORIGIN}/`);
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const text = await res.text();
  assert(text.toLowerCase().includes("<html"), "response missing <html");
  return "HTTP 200";
});

await check("Admin SPA serves HTML", async () => {
  const res = await request(`${ADMIN_ORIGIN}/`);
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const text = await res.text();
  assert(text.toLowerCase().includes("<html"), "response missing <html");
  return "HTTP 200";
});

await check("Gateway /health/live", async () => {
  const res = await request(`${API_ORIGIN}/health/live`);
  assert(res.status === 200, `expected 200, got ${res.status}`);
  return "HTTP 200";
});

await check("Gateway /health/ready", async () => {
  const res = await request(`${API_ORIGIN}/health/ready`);
  assert(res.status === 200, `expected 200, got ${res.status}`);
  return "HTTP 200";
});

await check("GraphQL centers query", async () => {
  const res = await request(`${API_ORIGIN}/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "{ centers { id name } }" }),
  });
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const body = await res.json();
  assert(!body.errors?.length, `GraphQL errors: ${JSON.stringify(body.errors)}`);
  assert(Array.isArray(body.data?.centers), "data.centers is not an array");
  return `${body.data.centers.length} centers`;
});

await check("Protected endpoints fail closed without JWT", async () => {
  for (const path of [
    "/api/notifications",
    "/api/social/conversations",
    "/api/storage/files/00000000-0000-0000-0000-000000000000",
    "/api/commerce/products",
  ]) {
    const res = await request(`${API_ORIGIN}${path}`);
    assert(res.status === 401, `${path} returned ${res.status}, expected 401`);
  }
  return "401 enforced on notifications/social/storage/commerce";
});

await check("Socket.IO /socket.io routing (social-service)", async () => {
  const res = await request(`${WEB_ORIGIN}/socket.io/?EIO=4&transport=polling`, {
    headers: { Origin: WEB_ORIGIN },
  });
  assert(res.status !== 404 && res.status < 500, `unexpected gateway/backend status ${res.status}`);
  return `HTTP ${res.status}`;
});

await check("Socket.IO /notification-socket routing (notification-service)", async () => {
  const res = await request(`${WEB_ORIGIN}/notification-socket/?EIO=4&transport=polling`, {
    headers: { Origin: WEB_ORIGIN },
  });
  assert(res.status !== 404 && res.status < 500, `unexpected gateway/backend status ${res.status}`);
  return `HTTP ${res.status}`;
});

if (process.env.SMOKE_EMAIL && process.env.SMOKE_PASSWORD) {
  let token = "";
  await check("Auth login & profile access", async () => {
    const res = await request(`${API_ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: process.env.SMOKE_EMAIL,
        password: process.env.SMOKE_PASSWORD,
      }),
    });
    assert(res.status === 200, `login failed with HTTP ${res.status}`);
    const body = await res.json();
    token = body.accessToken || body.token || "";
    assert(token.length > 20, "missing accessToken in login response");
    return "token acquired";
  });

  if (token) {
    await check("Authenticated notification & social unread counts", async () => {
      for (const path of [
        "/api/notifications/unread-count",
        "/api/social/conversations/unread-count",
      ]) {
        const res = await request(`${API_ORIGIN}${path}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert(res.status === 200, `${path} returned HTTP ${res.status}`);
      }
      return "200 OK";
    });

    await check("Authenticated storage upload/read/delete roundtrip", async () => {
      const form = new FormData();
      form.append("type", "AVATAR");
      form.append("file", new Blob([PNG_1X1], { type: "image/png" }), "smoke.png");
      const up = await request(`${API_ORIGIN}/api/storage/files`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `smoke-${Date.now()}`,
        },
        body: form,
      });
      assert(up.status === 201 || up.status === 200, `upload failed HTTP ${up.status}`);
      const uploaded = await up.json();
      assert(uploaded.fileId, "missing fileId");

      const meta = await request(`${API_ORIGIN}/api/storage/files/${uploaded.fileId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert(meta.status === 200, `read metadata failed HTTP ${meta.status}`);

      const del = await request(`${API_ORIGIN}/api/storage/files/${uploaded.fileId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      assert(del.status === 200 || del.status === 204, `delete failed HTTP ${del.status}`);
      return `fileId=${uploaded.fileId}`;
    });
  }
}

console.table(results);
const failed = results.filter((r) => r.status === "FAIL");
if (failed.length > 0) {
  console.error(`\nSmoke test failed (${failed.length}/${results.length} checks failed).`);
  process.exit(1);
}
console.log(`\nSmoke test passed (${results.length}/${results.length} checks).`);

const shouldProposeRelease =
  process.argv.includes("--propose-release") || process.env.PROPOSE_RELEASE === "true";

if (shouldProposeRelease) {
  const repo = process.env.GITHUB_REPOSITORY || "chiendz11/badminton_system";
  const bump = process.env.RELEASE_BUMP || "patch";
  const version = process.env.RELEASE_VERSION || "auto";
  const services = process.env.RELEASE_SERVICES || "all";
  const verifiedOn = process.env.SMOKE_ENV_NAME || "k3d-local";

  let sourceSha = (process.env.RELEASE_SOURCE_SHA || "").trim();
  if (!sourceSha) {
    try {
      sourceSha = execFileSync("git", ["rev-parse", "origin/main"], { encoding: "utf8" }).trim();
    } catch {
      sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    }
  }
  if (!/^[0-9a-f]{40}$/.test(sourceSha)) {
    throw new Error(`Invalid RELEASE_SOURCE_SHA '${sourceSha}' (expected 40-char commit SHA)`);
  }

  let token = (process.env.GITHUB_TOKEN || "").trim();
  if (!token) {
    token = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  }
  if (!token) {
    throw new Error("Missing GITHUB_TOKEN or authenticated gh CLI session for --propose-release");
  }

  const dispatchRes = await request(`https://api.github.com/repos/${repo}/dispatches`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({
      event_type: "propose-production-release",
      client_payload: {
        source_sha: sourceSha,
        version,
        bump,
        services,
        verified_on: verifiedOn,
      },
    }),
  });

  if (dispatchRes.status !== 204) {
    const errText = await dispatchRes.text().catch(() => "");
    throw new Error(`Failed to propose production release (HTTP ${dispatchRes.status}): ${errText}`);
  }

  console.log(`\nProposed production release for ${sourceSha} (bump=${bump}, version=${version}).`);
  console.log(`Leader approval queue: https://github.com/${repo}/actions/workflows/release-production.yml`);
}
