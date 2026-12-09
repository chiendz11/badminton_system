import { randomUUID } from "node:crypto";
import type { NextFunction, Response } from "express";
import type { AuthRequest } from "../auth/auth.types";
import type { Telemetry } from "../telemetry";

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function requestContext(telemetry: Telemetry) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const incoming = req.header("x-request-id");
    req.requestId = incoming && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader("X-Request-Id", req.requestId);
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const route = (req.route?.path as string | undefined) ?? "unmatched";
      const labels = {
        method: req.method,
        route: (req.baseUrl ?? "") + route,
        status: String(res.statusCode),
      };
      telemetry.metrics.requests.inc(labels);
      const elapsedSeconds = Number(process.hrtime.bigint() - started) / 1e9;
      telemetry.metrics.httpDurationSeconds.observe(labels, elapsedSeconds);
    });
    next();
  };
}
