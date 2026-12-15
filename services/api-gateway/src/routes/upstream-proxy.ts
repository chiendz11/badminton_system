import type { Request, RequestHandler, Response, Router } from "express";
import { authorize } from "../middleware/authorize.middleware";
import { GatewayError } from "../middleware/http-errors";

export interface Upstream {
  /** Human readable name used in gateway error messages. */
  name: string;
  /** Validated HTTP origin, without path. */
  origin: string;
  timeout: number;
  transport: typeof fetch;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ProxyRoute {
  method: Method;
  /** Express path relative to the router mount point, e.g. "/conversations/:conversationId/read". */
  path: string;
  /** Upstream path built only from validated params, never from the raw request URL. */
  upstream: (params: Record<string, string>) => string;
  /** "required": gateway must have verified a user token. "optional": forwarded when present. "none": never forwarded. */
  auth: "required" | "optional" | "none";
}

/** Id segments the providers accept (UUIDs, opaque ids). Rejecting anything else blocks "..", "%2F" and similar. */
const SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;
const PASSED_RESPONSE_HEADERS = ["content-type", "cache-control", "retry-after"];
const requireActor = authorize(["user", "staff", "center_manager", "super_admin"]);

function queryString(req: Request) {
  const index = req.originalUrl.indexOf("?");
  return index === -1 ? "" : req.originalUrl.slice(index);
}

/** Forwards one request to a provider and relays its status/body; 3xx → 502, network → 502, timeout → 504. */
export async function forward(
  upstream: Upstream,
  req: Request,
  res: Response,
  path: string,
  options: { forwardAuthorization: boolean; body?: string | Buffer; contentType?: string },
) {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Request-Id": req.requestId,
  };
  if (options.forwardAuthorization && req.headers.authorization)
    headers.Authorization = req.headers.authorization;
  const idempotencyKey = req.get("idempotency-key");
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  if (options.body !== undefined) {
    headers["Content-Type"] = options.contentType || "application/json";
  }

  let response: globalThis.Response;
  try {
    response = await upstream.transport(upstream.origin + path + queryString(req), {
      method: req.method,
      headers,
      // Buffer is a Uint8Array at runtime; lib.dom's BodyInit typing does not accept Node's Buffer generic.
      body: options.body as BodyInit | undefined,
      signal: AbortSignal.timeout(upstream.timeout),
      redirect: "manual",
    });
  } catch (error) {
    const timedOut =
      error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
    throw new GatewayError(
      timedOut ? 504 : 502,
      timedOut
        ? `${upstream.name} phản hồi quá thời gian`
        : `${upstream.name} không sẵn sàng`,
    );
  }
  if (response.status >= 300 && response.status < 400)
    throw new GatewayError(502, `${upstream.name} trả về redirect`);

  let payload: Buffer;
  try {
    payload = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new GatewayError(502, `${upstream.name} trả dữ liệu không hợp lệ`);
  }
  res.status(response.status);
  for (const name of PASSED_RESPONSE_HEADERS) {
    const value = response.headers.get(name);
    if (value) res.set(name, value);
  }
  if (response.status === 204 || response.status === 304 || !payload.length)
    return void res.end();
  res.send(payload);
}

function jsonBody(req: Request) {
  if (req.method === "GET" || req.body === undefined) return undefined;
  return JSON.stringify(req.body);
}

/** Builds handlers for an explicit allowlist of provider routes. Anything not listed falls through to 404. */
export function proxyRoutes(
  router: Router,
  upstream: Upstream,
  routes: readonly ProxyRoute[],
): Router {
  for (const route of routes) {
    const handler: RequestHandler = async (req, res, next) => {
      const params = req.params as Record<string, string>;
      if (Object.values(params).some((value) => !SEGMENT.test(value))) return next();
      await forward(upstream, req, res, route.upstream(params), {
        forwardAuthorization: route.auth !== "none",
        body: jsonBody(req),
      });
    };
    const chain = route.auth === "required" ? [requireActor, handler] : [handler];
    const path = router.route(route.path);
    if (route.method === "GET") path.get(chain);
    else if (route.method === "POST") path.post(chain);
    else if (route.method === "PUT") path.put(chain);
    else if (route.method === "PATCH") path.patch(chain);
    else path.delete(chain);
  }
  return router;
}
