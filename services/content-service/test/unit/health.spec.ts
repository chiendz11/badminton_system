import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getConnectionToken } from '@nestjs/mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { configureApp } from '../../src/configure-app';
import { HealthController } from '../../src/health/health.controller';
import { MetricsService } from '../../src/health/metrics.service';

async function build(connection: object) {
    const moduleRef = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [MetricsService, { provide: getConnectionToken(), useValue: connection }],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();
    return app;
}
const healthy = (ping = vi.fn().mockResolvedValue({ ok: 1 })) => ({
    readyState: 1,
    db: { admin: () => ({ ping }) },
});

let app: NestExpressApplication | undefined;
afterEach(async () => {
    await app?.close();
    vi.unstubAllEnvs();
});

describe('health probes', () => {
    it('/health/live nhẹ: 200 kể cả khi DB mất, không ping DB', async () => {
        const ping = vi.fn();
        app = await build({ readyState: 0, db: { admin: () => ({ ping }) } });
        const res = await request(app.getHttpServer()).get('/health/live').expect(200);
        expect(res.body).toEqual({ status: 'live' });
        await request(app.getHttpServer()).get('/health').expect(200);
        expect(ping).not.toHaveBeenCalled();
    });

    it('/health/ready ping MongoDB thật: 200 khi ổn', async () => {
        const ping = vi.fn().mockResolvedValue({ ok: 1 });
        app = await build(healthy(ping));
        const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
        expect(res.body).toEqual({ status: 'ready' });
        expect(ping).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['mất kết nối', { readyState: 0, db: undefined }],
        ['đang kết nối lại', { readyState: 2, db: {} }],
        ['ping lỗi', healthy(vi.fn().mockRejectedValue(new Error('mongodb://secret@host timed out')))],
    ])('/health/ready trả 503 khi %s và không rò thông tin nội bộ', async (_name, connection) => {
        app = await build(connection);
        const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
        expect(JSON.stringify(res.body)).not.toMatch(/mongodb:\/\/|secret/);
    });
});

describe('GET /metrics', () => {
    it('đóng (404) khi chưa cấu hình METRICS_TOKEN', async () => {
        vi.stubEnv('METRICS_TOKEN', '');
        app = await build(healthy());
        await request(app.getHttpServer()).get('/metrics').expect(404);
    });

    it('401 khi sai/thiếu token, 200 khi đúng và có metric khớp luật cảnh báo', async () => {
        vi.stubEnv('METRICS_TOKEN', 'local-test-token');
        app = await build(healthy());
        const server = app.getHttpServer();
        await request(server).get('/metrics').expect(401);
        await request(server).get('/metrics').set('Authorization', 'Bearer wrong-token').expect(401);
        const res = await request(server).get('/metrics').set('Authorization', 'Bearer local-test-token').expect(200);
        expect(res.text).toContain('content_service_database_up{service="content-service"} 1');
        expect(res.text).toContain('content_service_http_requests_total');
        expect(res.text).toContain('content_service_http_duration_seconds');
    });

    it('báo database_up = 0 khi mất DB nhưng vẫn scrape được', async () => {
        vi.stubEnv('METRICS_TOKEN', 'local-test-token');
        app = await build({ readyState: 0, db: undefined });
        const res = await request(app.getHttpServer()).get('/metrics').set('Authorization', 'Bearer local-test-token').expect(200);
        expect(res.text).toContain('content_service_database_up{service="content-service"} 0');
    });
});
