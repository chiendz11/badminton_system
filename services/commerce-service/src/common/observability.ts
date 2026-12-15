import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export interface CommerceMetrics {
  registry: Registry;
  middleware: (req: Request, res: Response, next: NextFunction) => void;
}

export function createObservability(): CommerceMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const requestsTotal = new Counter({
    name: "commerce_service_http_requests_total",
    help: "Total HTTP requests in commerce-service",
    labelNames: ["method", "route", "status"] as const,
    registers: [registry],
  });

  const requestDuration = new Histogram({
    name: "commerce_service_http_duration_seconds",
    help: "HTTP request duration seconds in commerce-service",
    labelNames: ["method", "route"] as const,
    registers: [registry],
  });

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get("x-request-id")?.trim();
    const requestId =
      incoming && /^[A-Za-z0-9_-]{1,128}$/.test(incoming)
        ? incoming
        : randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);

    const end = requestDuration.startTimer({ method: req.method, route: req.path });
    res.on("finish", () => {
      const route = req.route?.path ? String(req.route.path) : req.path;
      requestsTotal.inc({
        method: req.method,
        route,
        status: String(res.statusCode),
      });
      end({ method: req.method, route });
    });
    next();
  };

  return { registry, middleware };
}
