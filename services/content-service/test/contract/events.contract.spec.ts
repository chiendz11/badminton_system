import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    ADMIN,
    CENTER_A,
    MANAGER_A,
    bearer,
    createTestApp,
    idem,
} from '../helpers/test-app';

const schema = JSON.parse(
    readFileSync(resolve(__dirname, '../../../../contracts/events/domain-event.schema.json'), 'utf8'),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
let ctx: Ctx;
beforeEach(async () => {
    ctx = await createTestApp();
});
const booking = (user = 'u1') => {
    const id = randomUUID();
    ctx.booking.addBooking({
        id,
        centerId: CENTER_A,
        userId: user,
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        endsAt: new Date(Date.now() - 60_000).toISOString(),
    });
    return id;
};
afterEach(async () => ctx.app.close());

describe('5 event của content-service khớp contracts/events/domain-event.schema.json', () => {
    it('phát đủ 5 loại và mọi envelope/payload đều hợp lệ với schema', async () => {
        const admin = bearer('super_admin', ADMIN);
        const manager = bearer('center_manager', MANAGER_A);

        // UC-07: news-submitted -> news-publication-changed
        const news = await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', manager)
            .send({ title: 'T'.repeat(250), summary: 's', body: 'b', centerId: CENTER_A, status: 'PENDING_REVIEW' })
            .expect(201);
        await request(ctx.server)
            .put(`/content/news/${news.body.id}/publication`)
            .set('Authorization', admin)
            .set('Idempotency-Key', idem())
            .send({ status: 'REJECTED', reason: 'R'.repeat(500) })
            .expect(200);

        // UC-08: review-created -> review-reported -> review-moderated
        const review = await request(ctx.server)
            .post(`/content/centers/${CENTER_A}/reviews`)
            .set('Authorization', bearer('user', 'u1'))
            .set('Idempotency-Key', idem())
            .send({ bookingId: booking(), stars: 1, comment: 'Tệ' })
            .expect(201);
        await request(ctx.server)
            .post(`/content/reviews/${review.body.id}/report`)
            .set('Authorization', manager)
            .set('Idempotency-Key', idem())
            .send({ reason: 'FALSE_INFORMATION', details: 'D'.repeat(1000) })
            .expect(201);
        await request(ctx.server)
            .put(`/content/reviews/${review.body.id}/moderation`)
            .set('Authorization', admin)
            .set('Idempotency-Key', idem())
            .send({ status: 'HIDDEN', reason: 'M'.repeat(500) })
            .expect(200);

        const events = ctx.outbox.events;
        expect(events.map((e) => e.type)).toEqual([
            'content.news-submitted.v1',
            'content.news-publication-changed.v1',
            'content.review-created.v1',
            'content.review-reported.v1',
            'content.review-moderated.v1',
        ]);
        for (const event of events) {
            const ok = validate(event);
            expect(ok, `${event.type}: ${ajv.errorsText(validate.errors)}`).toBe(true);
            expect(event.producer).toBe('content-service');
            expect(event.correlationId.length).toBeGreaterThan(0);
        }
        // payload dài được cắt đúng giới hạn schema thay vì bị từ chối
        expect((events[0].payload as { title: string }).title.length).toBeLessThanOrEqual(200);
        expect((events[1].payload as { reason: string }).reason.length).toBeLessThanOrEqual(500);
    });

    it('correlationId lấy từ X-Request-Id của request gây ra event', async () => {
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', bearer('center_manager', MANAGER_A))
            .set('X-Request-Id', 'trace-abc-123')
            .send({ title: 't', summary: 's', body: 'b', centerId: CENTER_A, status: 'PENDING_REVIEW' })
            .expect(201);
        expect(ctx.outbox.events[0].correlationId).toBe('trace-abc-123');
    });

    it('đối chứng: validator thật sự từ chối event sai (thiếu managerId / id không phải UUID / sai producer)', async () => {
        await request(ctx.server)
            .post(`/content/centers/${CENTER_A}/reviews`)
            .set('Authorization', bearer('user', 'u1'))
            .set('Idempotency-Key', idem())
            .send({ bookingId: booking(), stars: 4, comment: 'ok' })
            .expect(201);
        const good = ctx.outbox.events[0];
        expect(validate(good)).toBe(true);
        const { managerId: _drop, ...rest } = good.payload as Record<string, unknown>;
        expect(validate({ ...good, payload: rest })).toBe(false);
        expect(validate({ ...good, id: 'not-a-uuid' })).toBe(false);
        expect(validate({ ...good, producer: 'someone-else' })).toBe(false);
    });
});
