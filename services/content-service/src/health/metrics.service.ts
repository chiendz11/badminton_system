import { Injectable } from '@nestjs/common';
import {
    Counter,
    Gauge,
    Histogram,
    Registry,
    collectDefaultMetrics,
} from 'prom-client';

/** Tên metric khớp luật cảnh báo monitoring/chart/rules/content-service.yml. */
@Injectable()
export class MetricsService {
    readonly registry = new Registry();
    private readonly requests: Counter<string>;
    private readonly duration: Histogram<string>;
    readonly databaseUp: Gauge<string>;
    readonly outboxPending: Gauge<string>;
    readonly eventsPublished: Counter<string>;

    constructor() {
        this.registry.setDefaultLabels({ service: 'content-service' });
        collectDefaultMetrics({ register: this.registry });
        this.requests = new Counter({
            name: 'content_service_http_requests_total',
            help: 'Completed HTTP requests',
            labelNames: ['method', 'route', 'status'],
            registers: [this.registry],
        });
        this.duration = new Histogram({
            name: 'content_service_http_duration_seconds',
            help: 'HTTP request duration',
            labelNames: ['method', 'route', 'status'],
            buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
            registers: [this.registry],
        });
        this.databaseUp = new Gauge({
            name: 'content_service_database_up',
            help: 'MongoDB reachable during the latest scrape',
            registers: [this.registry],
        });
        this.outboxPending = new Gauge({
            name: 'content_service_outbox_pending',
            help: 'Domain events waiting for RabbitMQ publication',
            registers: [this.registry],
        });
        this.eventsPublished = new Counter({
            name: 'content_service_events_published_total',
            help: 'Domain events confirmed by RabbitMQ',
            labelNames: ['type'],
            registers: [this.registry],
        });
    }

    observeRequest(
        method: string,
        route: string,
        status: string,
        seconds: number,
    ) {
        this.requests.inc({ method, route, status });
        this.duration.observe({ method, route, status }, seconds);
    }
}
