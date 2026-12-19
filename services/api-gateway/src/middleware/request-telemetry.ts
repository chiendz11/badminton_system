import type { RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import {
  createLogger,
  exportOtlpSpan,
  startTraceContext,
} from "@badminton/observability";
import { Counter, Histogram, Registry } from "prom-client";
export function telemetry() {
  const logger = createLogger(undefined, "api-gateway"),
    registry = new Registry(),
    requests = new Counter({
      name: "api_gateway_http_requests_total",
      help: "Completed gateway requests",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    }),
    duration = new Histogram({
      name: "api_gateway_http_duration_seconds",
      help: "Gateway request latency",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    });
  const middleware: RequestHandler = (req, res, next) => {
    const candidate = req.get("x-request-id");
    req.requestId =
      candidate && /^[A-Za-z0-9_-]{8,64}$/.test(candidate)
        ? candidate
        : randomUUID();
    const trace = startTraceContext(req.get("traceparent"));
    res.set("X-Request-Id", req.requestId);
    res.set("traceparent", trace.traceparent);
    const start = performance.now();
    const startTimeNs = BigInt(Date.now()) * 1_000_000n;
    res.on("finish", () => {
      const route = req.route?.path || "unmatched",
        status = String(res.statusCode);
      const durationMs = performance.now() - start;
      const endTimeNs =
        startTimeNs + BigInt(Math.max(0, Math.round(durationMs * 1_000_000)));
      requests.inc({ method: req.method, route, status });
      duration.observe({ method: req.method, route, status }, durationMs / 1000);
      logger.info(
        {
          requestId: req.requestId,
          traceId: trace.traceId,
          spanId: trace.spanId,
          method: req.method,
          route,
          status: res.statusCode,
          durationMs,
        },
        "request_completed",
      );
      if (route !== "/metrics") {
        exportOtlpSpan({
          serviceName: "api-gateway",
          name: `${req.method} ${route}`,
          traceContext: trace,
          startTimeNs,
          endTimeNs,
          httpMethod: req.method,
          httpRoute: String(route),
          httpStatusCode: res.statusCode,
          requestId: req.requestId,
        });
      }
    });
    next();
  };
  return { logger, registry, middleware };
}
