import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { exportOtlpSpan, startTraceContext } from "@badminton/observability";
import { Telemetry } from "./telemetry";
export function createRequestTelemetryMiddleware(telemetry: Telemetry) {
  return (
    req: Request & { requestId: string; actor?: { userId: string } },
    res: Response,
    next: () => void,
  ) => {
    const requested = req.headers["x-request-id"];
    const requestId =
      typeof requested === "string" && /^[a-zA-Z0-9_-]{8,64}$/.test(requested)
        ? requested
        : randomUUID();
    const trace = startTraceContext(req.headers["traceparent"]);
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("traceparent", trace.traceparent);
    const began = process.hrtime.bigint();
    const startTimeNs = BigInt(Date.now()) * 1_000_000n;
    res.on("finish", () => {
      const route =
        typeof req.route?.path === "string" ? req.route.path : "<unmatched>";
      if (route === "/metrics") return;
      const elapsedNs = process.hrtime.bigint() - began;
      const elapsed = Number(elapsedNs) / 1e9;
      const endTimeNs = startTimeNs + (elapsedNs > 0n ? elapsedNs : 0n);
      const labels = {
        method: [
          "GET",
          "POST",
          "PUT",
          "PATCH",
          "DELETE",
          "OPTIONS",
          "HEAD",
        ].includes(req.method)
          ? req.method
          : "OTHER",
        route,
        status: String(res.statusCode),
      };
      telemetry.metrics.requests.inc(labels);
      telemetry.metrics.duration.observe(labels, elapsed);
      telemetry.logger.info(
        {
          requestId,
          traceId: trace.traceId,
          spanId: trace.spanId,
          actorId: req.actor?.userId,
          method: labels.method,
          route,
          status: res.statusCode,
          durationMs: Math.round(elapsed * 1000),
        },
        "http.request",
      );
      exportOtlpSpan({
        serviceName: "booking-core",
        name: `${labels.method} ${route}`,
        traceContext: trace,
        startTimeNs,
        endTimeNs,
        httpMethod: labels.method,
        httpRoute: route,
        httpStatusCode: res.statusCode,
        requestId,
      });
    });
    telemetry.context.run({ requestId }, next);
  };
}
