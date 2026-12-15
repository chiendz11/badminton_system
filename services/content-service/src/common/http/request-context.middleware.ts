import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { randomUUID } from 'node:crypto';

import { MetricsService } from '../../health/metrics.service';
import type { RequestWithId } from './request-with-id';

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Gắn X-Request-Id, ghi log JSON có cấu trúc và đo metrics cho mỗi request.
 * Tuyệt đối không log header Authorization hay body.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
    constructor(private readonly metrics: MetricsService) { }

    use(req: RequestWithId, res: Response, next: NextFunction) {
        const incoming = req.header('x-request-id');
        const requestId =
            incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
        req.requestId = requestId;
        res.setHeader('X-Request-Id', requestId);
        const started = process.hrtime.bigint();

        res.on('finish', () => {
            const seconds = Number(process.hrtime.bigint() - started) / 1e9;
            const route = req.route?.path
                ? `${req.baseUrl ?? ''}${req.route.path}`
                : 'unmatched';
            const status = String(res.statusCode);
            this.metrics.observeRequest(req.method, route, status, seconds);
            if (route !== '/health/live' && route !== '/metrics') {
                console.log(
                    JSON.stringify({
                        level: res.statusCode >= 500 ? 'error' : 'info',
                        service: 'content-service',
                        event: 'http_request',
                        requestId,
                        method: req.method,
                        route,
                        status: res.statusCode,
                        durationMs: Math.round(seconds * 1000),
                    }),
                );
            }
        });
        next();
    }
}
