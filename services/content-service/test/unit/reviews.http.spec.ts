import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    ADMIN,
    CENTER_A,
    CENTER_B,
    MANAGER_A,
    MANAGER_B,
    bearer,
    createTestApp,
    idem,
} from '../helpers/test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
let ctx: Ctx;
beforeEach(async () => {
    ctx = await createTestApp();
});
afterEach(async () => {
    await ctx.app.close();
});

const asUser = (id = 'u1') => bearer('user', id);
const asAdmin = () => bearer('super_admin', ADMIN);

/** Tạo một booking hợp lệ thuộc `user` tại `center` trong "Booking Core" giả. */
function seedBooking(
    user: string,
    center = CENTER_A,
    status = 'COMPLETED',
    extra: Partial<{ paymentStatus: string; endsAt: string }> = {},
) {
    const id = randomUUID();
    ctx.booking.addBooking({
        id,
        centerId: center,
        userId: user,
        status,
        paymentStatus: extra.paymentStatus ?? 'PAID',
        endsAt: extra.endsAt ?? new Date(Date.now() - 60_000).toISOString(),
    });
    return id;
}
function postRaw(user: string, body: object, key = idem(), center = CENTER_A) {
    return request(ctx.server)
        .post(`/content/centers/${center}/reviews`)
        .set('Authorization', asUser(user))
        .set('Idempotency-Key', key)
        .send(body);
}
/** Gửi đánh giá cho một booking hợp lệ vừa được tạo (trừ khi `over.bookingId` được chỉ định). */
function postReview(user = 'u1', over: Record<string, unknown> = {}, key = idem(), center = CENTER_A) {
    const bookingId = (over.bookingId as string) ?? seedBooking(user, center);
    return postRaw(user, { bookingId, stars: 5, comment: 'Sân đẹp', ...over }, key, center);
}
function report(reviewId: string, auth: string, body: object = { reason: 'SPAM' }, key = idem()) {
    return request(ctx.server)
        .post(`/content/reviews/${reviewId}/report`)
        .set('Authorization', auth)
        .set('Idempotency-Key', key)
        .send(body);
}
function moderate(reviewId: string, body: object, key = idem(), auth = asAdmin()) {
    return request(ctx.server)
        .put(`/content/reviews/${reviewId}/moderation`)
        .set('Authorization', auth)
        .set('Idempotency-Key', key)
        .send(body);
}

describe('POST /content/centers/:centerId/reviews', () => {
    it('đánh giá booking của chính mình; manager sân được báo (review-created)', async () => {
        const res = await postReview('u1', { stars: 2 });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ centerId: CENTER_A, userId: 'u1', stars: 2, status: 'PUBLISHED' });
        expect(ctx.outbox.events).toHaveLength(1);
        expect(ctx.outbox.events[0]).toMatchObject({
            type: 'content.review-created.v1',
            aggregateId: res.body.id,
            payload: { reviewId: res.body.id, centerId: CENTER_A, managerId: MANAGER_A, authorUserId: 'u1', score: 2 },
        });
    });

    it('chuyển tiếp đúng token của người dùng tới Booking Core để nó tự kiểm quyền sở hữu', async () => {
        const auth = asUser('u1');
        const bookingId = seedBooking('u1');
        await request(ctx.server)
            .post(`/content/centers/${CENTER_A}/reviews`)
            .set('Authorization', auth)
            .set('Idempotency-Key', idem())
            .send({ bookingId, stars: 4, comment: 'ok' })
            .expect(201);
        expect(`Bearer ${ctx.booking.lastBearer}`).toBe(auth);
    });

    describe('xác minh booking cụ thể (không tin dữ liệu client gửi)', () => {
        it('booking của NGƯỜI KHÁC => 403, không lưu gì, không lộ booking đó có tồn tại', async () => {
            const victimBooking = seedBooking('victim');
            const res = await postReview('attacker', { bookingId: victimBooking });
            expect(res.status).toBe(403);
            expect(JSON.stringify(res.body)).not.toContain(victimBooking);
            expect(ctx.reviews.reviews.size).toBe(0);
            expect(ctx.outbox.events).toHaveLength(0);
        });

        it('booking ở TRUNG TÂM KHÁC => 403', async () => {
            const bookingAtB = seedBooking('u1', CENTER_B);
            expect((await postReview('u1', { bookingId: bookingAtB }, idem(), CENTER_A)).status).toBe(403);
            expect(ctx.reviews.reviews.size).toBe(0);
        });

        it('booking đã HỦY, NO_SHOW, chưa thanh toán, hoặc chưa hết giờ chơi => 403', async () => {
            const cancelled = seedBooking('u1', CENTER_A, 'CANCELLED');
            const noShow = seedBooking('u1', CENTER_A, 'NO_SHOW');
            const unpaid = seedBooking('u1', CENTER_A, 'CONFIRMED', { paymentStatus: 'UNPAID' });
            const future = seedBooking('u1', CENTER_A, 'CONFIRMED', {
                paymentStatus: 'PAID',
                endsAt: new Date(Date.now() + 3_600_000).toISOString(),
            });
            expect((await postReview('u1', { bookingId: cancelled })).status).toBe(403);
            expect((await postReview('u1', { bookingId: noShow })).status).toBe(403);
            expect((await postReview('u1', { bookingId: unpaid })).status).toBe(403);
            expect((await postReview('u1', { bookingId: future })).status).toBe(403);
        });

        it('cho phép CHECKED_IN, COMPLETED, và CONFIRMED + PAID sau giờ kết thúc ca chơi', async () => {
            const checkedIn = seedBooking('u1', CENTER_A, 'CHECKED_IN');
            const confirmedPast = seedBooking('u1', CENTER_A, 'CONFIRMED', {
                paymentStatus: 'PAID',
                endsAt: new Date(Date.now() - 10_000).toISOString(),
            });
            expect((await postReview('u1', { bookingId: checkedIn })).status).toBe(201);
            expect((await postReview('u1', { bookingId: confirmedPast })).status).toBe(201);
        });

        it('booking không tồn tại => 403 (cùng thông báo với booking của người khác)', async () => {
            const missing = await postReview('u1', { bookingId: randomUUID() });
            const foreign = await postReview('u1', { bookingId: seedBooking('someone-else') });
            expect(missing.status).toBe(403);
            expect(missing.body.message).toBe(foreign.body.message);
        });

        it('có booking khác hợp lệ tại sân KHÔNG đủ để đánh giá booking khác (bookingId giả)', async () => {
            seedBooking('u1'); // u1 có một booking hợp lệ tại sân A
            expect((await postReview('u1', { bookingId: randomUUID() })).status).toBe(403);
        });
    });

    it('chống trùng theo bookingId: khác key => 409; cùng key + cùng người => trả lại bản gốc, không phát event thứ 2', async () => {
        const bookingId = seedBooking('u1');
        const key = idem();
        const first = await postReview('u1', { bookingId }, key);
        expect(first.status).toBe(201);
        const replay = await postReview('u1', { bookingId, stars: 1 }, key);
        expect(replay.status).toBe(201);
        expect(replay.body.id).toBe(first.body.id);
        expect(replay.body.stars).toBe(5); // giữ bản gốc
        expect((await postReview('u1', { bookingId })).status).toBe(409);
        expect(ctx.reviews.reviews.size).toBe(1);
        expect(ctx.outbox.events).toHaveLength(1);
    });

    it('hai booking khác nhau của cùng một người tại cùng sân là hai đánh giá riêng', async () => {
        expect((await postReview('u1')).status).toBe(201);
        expect((await postReview('u1')).status).toBe(201);
        expect(ctx.reviews.reviews.size).toBe(2);
    });

    it('404 khi trung tâm không tồn tại', async () => {
        const missing = '44444444-4444-4444-8444-444444444444';
        expect((await postReview('u1', {}, idem(), missing)).status).toBe(404);
    });

    it('sân do nền tảng quản lý (không có manager) vẫn đánh giá được nhưng không phát event', async () => {
        const platform = '55555555-5555-4555-8555-555555555555';
        ctx.booking.centers.set(platform, null);
        expect((await postReview('u1', {}, idem(), platform)).status).toBe(201);
        expect(ctx.outbox.events).toHaveLength(0);
    });

    it('xác thực đầu vào và quyền', async () => {
        const valid = seedBooking('u1');
        for (const bad of [
            { bookingId: valid, stars: 0, comment: 'x' },
            { bookingId: valid, stars: 6, comment: 'x' },
            { bookingId: valid, stars: 3.5, comment: 'x' },
            { bookingId: 'not-uuid', stars: 5, comment: 'x' },
            { bookingId: valid, stars: 5, comment: 'x'.repeat(2001) },
            { stars: 5, comment: 'thiếu bookingId' },
            { bookingId: valid, stars: 5, comment: 'x', userId: 'attacker' },
        ]) {
            expect((await postRaw('u1', bad)).status).toBe(400);
        }
        const url = `/content/centers/${CENTER_A}/reviews`;
        const body = { bookingId: valid, stars: 5, comment: 'x' };
        await request(ctx.server).post(url).set('Authorization', asUser()).send(body).expect(400); // thiếu Idempotency-Key
        await request(ctx.server).post(url).set('Idempotency-Key', idem()).send(body).expect(401);
        await request(ctx.server)
            .post(url)
            .set('Authorization', bearer('center_manager', MANAGER_A))
            .set('Idempotency-Key', idem())
            .send(body)
            .expect(403);
        await request(ctx.server)
            .post('/content/centers/507f1f77bcf86cd799439011/reviews')
            .set('Authorization', asUser())
            .set('Idempotency-Key', idem())
            .send(body)
            .expect(400);
    });

    it('booking-core không sẵn sàng => 503, không lưu gì (không cho qua khi không xác minh được)', async () => {
        const bookingId = seedBooking('u1');
        ctx.booking.down = true;
        expect((await postReview('u1', { bookingId })).status).toBe(503);
        expect(ctx.reviews.reviews.size).toBe(0);
    });
});

describe('GET /content/centers/:centerId/reviews', () => {
    it('công khai, chỉ PUBLISHED, có averageRating/reviewCount, phân trang cursor', async () => {
        for (const [user, stars] of [['u1', 5], ['u2', 4], ['u3', 2]] as const) {
            await postReview(user, { stars });
            await new Promise((r) => setTimeout(r, 5));
        }
        const u3 = [...ctx.reviews.reviews.values()].find((r) => r.userId === 'u3')!;
        await moderate(u3.id, { status: 'HIDDEN', reason: 'Vi phạm' }).then((r) => expect(r.status).toBe(200));

        const page1 = await request(ctx.server).get(`/content/centers/${CENTER_A}/reviews?limit=1`).expect(200);
        expect(page1.body.items).toHaveLength(1);
        expect(page1.body).toMatchObject({ reviewCount: 2, averageRating: 4.5 });
        expect(page1.body).not.toHaveProperty('averageStars');
        const page2 = await request(ctx.server)
            .get(`/content/centers/${CENTER_A}/reviews?limit=1&cursor=${page1.body.nextCursor}`)
            .expect(200);
        expect(page2.body.items).toHaveLength(1);
        expect(page2.body.nextCursor).toBeNull();
        const users = [...page1.body.items, ...page2.body.items].map((r: { userId: string }) => r.userId);
        expect(users.sort()).toEqual(['u1', 'u2']);
        expect(users).not.toContain('u3');
    });

    it('chưa có đánh giá: averageRating = null (không phải 0), reviewCount = 0', async () => {
        const res = await request(ctx.server).get(`/content/centers/${CENTER_B}/reviews`).expect(200);
        expect(res.body).toMatchObject({ items: [], nextCursor: null, averageRating: null, reviewCount: 0 });
    });

    it('từ chối centerId không phải UUID', async () => {
        await request(ctx.server).get('/content/centers/abc/reviews').expect(400);
    });
});

describe('POST /content/reviews/:id/report', () => {
    async function seed() {
        return (await postReview('u1')).body.id as string;
    }

    it('user khác báo cáo được, phát review-reported cho super_admin', async () => {
        const id = await seed();
        const res = await report(id, asUser('u2'), { reason: 'OFFENSIVE', details: 'Lời lẽ xúc phạm' });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ reviewId: id, reporterUserId: 'u2', reason: 'OFFENSIVE', status: 'PENDING' });
        expect(ctx.outbox.events.at(-1)).toMatchObject({
            type: 'content.review-reported.v1',
            payload: { reviewId: id, centerId: CENTER_A, reporterUserId: 'u2', reason: 'OFFENSIVE: Lời lẽ xúc phạm' },
        });
    });

    it('center_manager chỉ báo cáo được đánh giá thuộc sân mình', async () => {
        const id = await seed();
        expect((await report(id, bearer('center_manager', MANAGER_B))).status).toBe(403);
        expect((await report(id, bearer('center_manager', MANAGER_A))).status).toBe(201);
    });

    it('không tự báo cáo, không báo cáo trùng (key khác => 409, cùng key => replay), không báo cáo review đã ẩn', async () => {
        const id = await seed();
        expect((await report(id, asUser('u1'))).status).toBe(400);
        const key = idem();
        const first = await report(id, asUser('u2'), { reason: 'SPAM' }, key);
        expect(first.status).toBe(201);
        const replay = await report(id, asUser('u2'), { reason: 'SPAM' }, key);
        expect(replay.body.reportId).toBe(first.body.reportId);
        expect((await report(id, asUser('u2'))).status).toBe(409);
        expect(ctx.reviews.reports.size).toBe(1);
        expect(ctx.outbox.events.filter((e) => e.type === 'content.review-reported.v1')).toHaveLength(1);

        await moderate(id, { status: 'HIDDEN', reason: 'Spam' });
        expect((await report(id, asUser('u3'))).status).toBe(409);
    });

    it('validate đầu vào, quyền và id', async () => {
        const id = await seed();
        expect((await report(id, asUser('u2'), { reason: 'BORING' })).status).toBe(400);
        expect((await report(id, asUser('u2'), {})).status).toBe(400);
        expect((await report(id, asAdmin())).status).toBe(403);
        expect((await report(randomUUID(), asUser('u2'))).status).toBe(404);
        expect((await report('xyz', asUser('u2'))).status).toBe(400);
        await request(ctx.server).post(`/content/reviews/${id}/report`).send({ reason: 'SPAM' }).expect(401);
    });
});

describe('PUT /content/reviews/:id/moderation — chỉ super_admin', () => {
    it('ẩn đánh giá: biến mất khỏi danh sách công khai, báo cáo thành RESOLVED, báo reporter + tác giả', async () => {
        const id = (await postReview('u1')).body.id as string;
        await report(id, asUser('u2'));
        const res = await moderate(id, { status: 'HIDDEN', reason: 'Spam quảng cáo' });
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('HIDDEN');
        expect([...ctx.reviews.reports.values()][0]).toMatchObject({ status: 'RESOLVED' });
        expect([...ctx.reviews.reviews.values()][0].moderationHistory).toHaveLength(1);
        expect(ctx.outbox.events.at(-1)).toMatchObject({
            type: 'content.review-moderated.v1',
            payload: { reviewId: id, reporterUserId: 'u2', authorUserId: 'u1', status: 'HIDDEN', reason: 'Spam quảng cáo' },
        });
        const list = await request(ctx.server).get(`/content/centers/${CENTER_A}/reviews`).expect(200);
        expect(list.body.items).toHaveLength(0);
    });

    it('lý do dài (tới 1000 ký tự theo contract) được nhận và cắt còn 500 trong event', async () => {
        const id = (await postReview('u1')).body.id as string;
        const res = await moderate(id, { status: 'HIDDEN', reason: 'L'.repeat(1000) });
        expect(res.status).toBe(200);
        expect((ctx.outbox.events.at(-1)!.payload as { reason: string }).reason.length).toBeLessThanOrEqual(500);
        expect((await moderate(id, { status: 'PUBLISHED', reason: 'L'.repeat(1001) })).status).toBe(400);
    });

    it('khôi phục đánh giá đã ẩn', async () => {
        const id = (await postReview('u1')).body.id as string;
        await moderate(id, { status: 'HIDDEN', reason: 'Nhầm lẫn' });
        const res = await moderate(id, { status: 'PUBLISHED', reason: 'Đã xác minh hợp lệ' });
        expect(res.body.status).toBe('PUBLISHED');
        const list = await request(ctx.server).get(`/content/centers/${CENTER_A}/reviews`).expect(200);
        expect(list.body.items).toHaveLength(1);
        expect([...ctx.reviews.reviews.values()][0].moderationHistory.map((h) => h.to)).toEqual(['HIDDEN', 'PUBLISHED']);
    });

    it('bác báo cáo: PUBLISHED trên review đang hiển thị => báo cáo REJECTED, review giữ nguyên', async () => {
        const id = (await postReview('u1')).body.id as string;
        await report(id, asUser('u2'));
        const res = await moderate(id, { status: 'PUBLISHED', reason: 'Không vi phạm' });
        expect(res.body.status).toBe('PUBLISHED');
        expect([...ctx.reviews.reports.values()][0].status).toBe('REJECTED');
        expect(ctx.outbox.events.at(-1)).toMatchObject({ payload: { status: 'PUBLISHED', reporterUserId: 'u2' } });
    });

    it('idempotent: lặp lại không đổi gì và không phát thêm event', async () => {
        const id = (await postReview('u1')).body.id as string;
        await moderate(id, { status: 'HIDDEN', reason: 'Spam' });
        const events = ctx.outbox.events.length;
        const again = await moderate(id, { status: 'HIDDEN', reason: 'Spam' });
        expect(again.status).toBe(200);
        expect(ctx.outbox.events).toHaveLength(events);
        expect([...ctx.reviews.reviews.values()][0].moderationHistory).toHaveLength(1);
    });

    it('chặn user/manager/ẩn danh; thiếu lý do, status lạ, thiếu key, id không tồn tại', async () => {
        const id = (await postReview('u1')).body.id as string;
        const body = { status: 'HIDDEN', reason: 'x' };
        expect((await moderate(id, body, idem(), asUser('u2'))).status).toBe(403);
        expect((await moderate(id, body, idem(), bearer('center_manager', MANAGER_A))).status).toBe(403);
        await request(ctx.server).put(`/content/reviews/${id}/moderation`).set('Idempotency-Key', idem()).send(body).expect(401);
        expect((await moderate(id, { status: 'HIDDEN' })).status).toBe(400);
        expect((await moderate(id, { status: 'HIDDEN', reason: '   ' })).status).toBe(400);
        expect((await moderate(id, { status: 'DELETED', reason: 'x' })).status).toBe(400);
        await request(ctx.server)
            .put(`/content/reviews/${id}/moderation`)
            .set('Authorization', asAdmin())
            .send(body)
            .expect(400);
        expect((await moderate(randomUUID(), body)).status).toBe(404);
    });
});

describe('Hàng đợi kiểm duyệt cho super_admin', () => {
    it('GET /content/reviews/reports trả báo cáo PENDING kèm đánh giá; chỉ super_admin', async () => {
        const id = (await postReview('u1')).body.id as string;
        await report(id, asUser('u2'));
        const res = await request(ctx.server).get('/content/reviews/reports').set('Authorization', asAdmin()).expect(200);
        expect(res.body.items).toHaveLength(1);
        expect(res.body.items[0]).toMatchObject({ reviewId: id, status: 'PENDING', review: { id, userId: 'u1' } });

        await moderate(id, { status: 'HIDDEN', reason: 'Spam' });
        const after = await request(ctx.server).get('/content/reviews/reports').set('Authorization', asAdmin()).expect(200);
        expect(after.body.items).toHaveLength(0);
        const resolved = await request(ctx.server)
            .get('/content/reviews/reports?status=RESOLVED')
            .set('Authorization', asAdmin())
            .expect(200);
        expect(resolved.body.items).toHaveLength(1);

        await request(ctx.server).get('/content/reviews/reports').set('Authorization', asUser()).expect(403);
        await request(ctx.server).get('/content/reviews/reports').expect(401);
    });

    it('GET /content/reviews lọc theo status để khôi phục đánh giá đã ẩn', async () => {
        const id = (await postReview('u1')).body.id as string;
        await postReview('u2');
        await moderate(id, { status: 'HIDDEN', reason: 'Spam' });
        const hidden = await request(ctx.server).get('/content/reviews?status=HIDDEN').set('Authorization', asAdmin()).expect(200);
        expect(hidden.body.items.map((r: { id: string }) => r.id)).toEqual([id]);
        await request(ctx.server).get('/content/reviews').set('Authorization', asUser()).expect(403);
        await request(ctx.server).get('/content/reviews?status=NOPE').set('Authorization', asAdmin()).expect(400);
    });
});

describe('PUT /content/reviews/:reviewId/reply', () => {
    it('chủ sân phản hồi công khai đánh giá của sân mình; chặn manager sân khác và user', async () => {
        const id = (await postReview('u1')).body.id as string;

        await request(ctx.server)
            .put(`/content/reviews/${id}/reply`)
            .set('Authorization', asUser('u2'))
            .set('Idempotency-Key', idem())
            .send({ reply: 'Cảm ơn bạn' })
            .expect(403);

        await request(ctx.server)
            .put(`/content/reviews/${id}/reply`)
            .set('Authorization', bearer('center_manager', MANAGER_B))
            .set('Idempotency-Key', idem())
            .send({ reply: 'Cảm ơn bạn' })
            .expect(403);

        const res = await request(ctx.server)
            .put(`/content/reviews/${id}/reply`)
            .set('Authorization', bearer('center_manager', MANAGER_A))
            .set('Idempotency-Key', idem())
            .send({ reply: 'Cảm ơn bạn đã ủng hộ cụm sân!' })
            .expect(200);

        expect(res.body).toMatchObject({
            id,
            managerReply: 'Cảm ơn bạn đã ủng hộ cụm sân!',
            repliedBy: MANAGER_A,
        });
        expect(res.body.repliedAt).toBeTruthy();
    });
});
