import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import 'reflect-metadata';

import { HealthController } from '../../src/health/health.controller';
import { NewsController } from '../../src/news/news.controller';
import { RatingsController } from '../../src/ratings/ratings.controller';

const dir = resolve(__dirname, '../../../../contracts/content');
const api = JSON.parse(readFileSync(resolve(dir, 'openapi.json'), 'utf8'));
const examples = JSON.parse(readFileSync(resolve(dir, 'openapi.examples.json'), 'utf8'));

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
// Nest RequestMethod enum: GET=0 POST=1 PUT=2 DELETE=3 PATCH=4
const NEST_METHOD = ['get', 'post', 'put', 'delete', 'patch'];

/** Liệt kê "METHOD /đường/dẫn/{}" thật sự do controller đăng ký. */
function nestRoutes(): Set<string> {
    const out = new Set<string>();
    for (const controller of [NewsController, RatingsController, HealthController]) {
        const prefix: string = Reflect.getMetadata('path', controller) ?? '';
        for (const name of Object.getOwnPropertyNames(controller.prototype)) {
            const handler = controller.prototype[name];
            const sub = Reflect.getMetadata('path', handler);
            const method = Reflect.getMetadata('method', handler);
            if (sub === undefined || method === undefined) continue;
            const full = `/${[prefix, sub].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '');
            out.add(`${NEST_METHOD[method]} ${full.replace(/:[A-Za-z]+/g, '{}')}`);
        }
    }
    return out;
}

function openapiRoutes(): Set<string> {
    const base = new URL(api.servers[0].url).pathname.replace(/\/$/, ''); // /content
    const out = new Set<string>();
    for (const [path, item] of Object.entries<Record<string, any>>(api.paths)) {
        for (const method of METHODS) {
            const op = item[method];
            if (!op) continue;
            const origin = op.servers?.[0]?.url;
            const prefix = origin ? new URL(origin).pathname.replace(/\/$/, '') : base;
            out.add(`${method} ${prefix}${path}`.replace(/\{[A-Za-z]+\}/g, '{}'));
        }
    }
    return out;
}

describe('contracts/content/openapi.json ↔ content-service', () => {
    it('mọi operation đều implemented và không còn mô tả "PROPOSED"', () => {
        expect(api['x-implementation-status']).toBe('implemented');
        for (const [path, item] of Object.entries<Record<string, any>>(api.paths)) {
            for (const method of METHODS) {
                const op = item[method];
                if (!op) continue;
                expect(op['x-implementation-status'], `${method} ${path}`).toBe('implemented');
                expect(op.description ?? '', `${method} ${path}`).not.toMatch(/PROPOSED/i);
            }
        }
    });

    it('OpenAPI và controller Nest khai báo đúng cùng một tập route', () => {
        const spec = openapiRoutes();
        const code = nestRoutes();
        // /health (cũ) chỉ phục vụ healthcheck docker-compose, không thuộc contract.
        code.delete('get /health');
        expect([...code].filter((r) => !spec.has(r)), 'có trong code, thiếu trong OpenAPI').toEqual([]);
        expect([...spec].filter((r) => !code.has(r)), 'có trong OpenAPI, thiếu trong code').toEqual([]);
    });

    it('trạng thái tin và PublishRequest khớp máy trạng thái trong code', async () => {
        const { NEWS_STATUSES, PUBLICATION_TRANSITIONS } = await import('../../src/news/news.types');
        expect(api.components.schemas.News.properties.status.enum).toEqual([...NEWS_STATUSES]);
        expect(api.components.schemas.PublishRequest.properties.status.enum).toEqual(
            Object.keys(PUBLICATION_TRANSITIONS),
        );
    });

    it('mọi thao tác ghi (POST/PUT/PATCH) bắt buộc Idempotency-Key theo hợp đồng nhóm', () => {
        const required = new Set(
            Object.entries<Record<string, any>>(api.components.parameters)
                .filter(([, p]) => p.name === 'Idempotency-Key' && p.required === true)
                .map(([name]) => `#/components/parameters/${name}`),
        );
        for (const [path, item] of Object.entries<Record<string, any>>(api.paths)) {
            for (const method of ['post', 'put', 'patch']) {
                const op = item[method];
                if (!op) continue;
                const refs = (op.parameters ?? []).map((p: { $ref?: string }) => p.$ref);
                expect(refs.some((ref: string) => required.has(ref)), `${method.toUpperCase()} ${path}`).toBe(true);
            }
        }
    });

    it('ReviewPage và NewsCreate khớp quyết định hợp đồng (averageRating/reviewCount, chỉ DRAFT|PENDING_REVIEW)', () => {
        const page = api.components.schemas.ReviewPage;
        expect(page.required).toEqual(['items', 'nextCursor', 'averageRating', 'reviewCount']);
        expect(page.properties.averageRating.type).toEqual(['number', 'null']);
        expect(api.components.schemas.NewsCreate.properties.status.enum).toEqual(['DRAFT', 'PENDING_REVIEW']);
        expect(api.components.schemas.NewsPatch.properties.status.enum).toEqual(['DRAFT', 'PENDING_REVIEW']);
        expect(api.components.schemas.NewsPatch).toHaveProperty('minProperties', 1);
    });

    it('ví dụ valid/invalid đúng với schema (kể cả REJECTED bắt buộc reason)', () => {
        const ajv = new Ajv2020({ strict: false, allErrors: true });
        addFormats(ajv);
        const schemas = api.components.schemas;
        for (const { schema, value } of examples.valid) {
            const validate = ajv.compile(inline(schemas[schema], schemas));
            expect(validate(value), `valid ${schema}: ${ajv.errorsText(validate.errors)}`).toBe(true);
        }
        for (const { schema, value } of examples.invalid) {
            const validate = ajv.compile(inline(schemas[schema], schemas));
            expect(validate(value), `invalid ${schema} lại hợp lệ`).toBe(false);
        }
    });
});

/** Thay $ref nội bộ bằng định nghĩa để ajv biên dịch từng schema độc lập. */
function inline(node: any, schemas: Record<string, any>): any {
    if (Array.isArray(node)) return node.map((n) => inline(n, schemas));
    if (node && typeof node === 'object') {
        if (typeof node.$ref === 'string' && node.$ref.startsWith('#/components/schemas/')) {
            return inline(schemas[node.$ref.split('/').pop()!], schemas);
        }
        return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, inline(v, schemas)]));
    }
    return node;
}
