import request from 'supertest';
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

const draft = (over: Record<string, unknown> = {}) => ({
    title: 'Giải giao lưu CLB',
    summary: 'Tóm tắt',
    body: 'Nội dung chi tiết',
    centerId: CENTER_A,
    ...over,
});
const asAdmin = () => bearer('super_admin', ADMIN);
const asManagerA = () => bearer('center_manager', MANAGER_A);
const asManagerB = () => bearer('center_manager', MANAGER_B);

async function propose(status?: 'DRAFT' | 'PENDING_REVIEW', over = {}) {
    const res = await request(ctx.server)
        .post('/content/news')
            .set('Idempotency-Key', idem())
        .set('Authorization', asManagerA())
        .send(draft({ ...(status ? { status } : {}), ...over }))
        .expect(201);
    return res.body as { id: string; status: string };
}
async function publishAs(id: string, status: string, reason?: string) {
    return request(ctx.server)
        .put(`/content/news/${id}/publication`)
        .set('Authorization', asAdmin())
        .set('Idempotency-Key', idem())
        .send({ status, ...(reason ? { reason } : {}) });
}

describe('GET /content/news — hiển thị theo vai trò', () => {
    it('công khai chỉ thấy PUBLISHED, mới nhất trước, phân trang cursor', async () => {
        for (const title of ['A', 'B', 'C']) {
            const created = await request(ctx.server)
                .post('/content/news')
                .set('Idempotency-Key', idem())
                .set('Authorization', asAdmin())
                .send({ title, summary: 's', body: 'b' })
                .expect(201);
            await publishAs(created.body.id, 'PUBLISHED').then((r) => expect(r.status).toBe(200));
            await new Promise((r) => setTimeout(r, 5));
        }
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 'Nháp', summary: 's', body: 'b' })
            .expect(201);

        const first = await request(ctx.server).get('/content/news?limit=2').expect(200);
        expect(first.body.items.map((n: { title: string }) => n.title)).toEqual(['C', 'B']);
        expect(first.body.nextCursor).toEqual(expect.any(String));

        const second = await request(ctx.server)
            .get(`/content/news?limit=2&cursor=${first.body.nextCursor}`)
            .expect(200);
        expect(second.body.items.map((n: { title: string }) => n.title)).toEqual(['A']);
        expect(second.body.nextCursor).toBeNull();
    });

    it('bài nháp/chờ duyệt không lộ cho ẩn danh, user và manager khác', async () => {
        const { id } = await propose('PENDING_REVIEW');
        const anon = await request(ctx.server).get('/content/news').expect(200);
        expect(anon.body.items).toHaveLength(0);
        await request(ctx.server).get(`/content/news/${id}`).expect(404);
        await request(ctx.server)
            .get(`/content/news/${id}`)
            .set('Authorization', bearer('user', 'u1'))
            .expect(404);
        await request(ctx.server)
            .get(`/content/news/${id}`)
            .set('Authorization', asManagerB())
            .expect(404);
        // chính tác giả và super_admin xem được
        await request(ctx.server).get(`/content/news/${id}`).set('Authorization', asManagerA()).expect(200);
        await request(ctx.server).get(`/content/news/${id}`).set('Authorization', asAdmin()).expect(200);
    });

    it('center_manager thấy bài của mình; lọc centerId do mình quản lý thấy cả bài của sân', async () => {
        const mine = await propose('DRAFT');
        const byAdmin = await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 'Nháp của admin cho sân A', summary: 's', body: 'b', centerId: CENTER_A })
            .expect(201);

        const noCenter = await request(ctx.server).get('/content/news').set('Authorization', asManagerA()).expect(200);
        expect(noCenter.body.items.map((n: { id: string }) => n.id)).toEqual([mine.id]);

        const withCenter = await request(ctx.server)
            .get(`/content/news?centerId=${CENTER_A}`)
            .set('Authorization', asManagerA())
            .expect(200);
        expect(withCenter.body.items.map((n: { id: string }) => n.id).sort()).toEqual(
            [mine.id, byAdmin.body.id].sort(),
        );

        // manager sân B lọc centerId=A: không có quyền => không thấy gì
        const other = await request(ctx.server)
            .get(`/content/news?centerId=${CENTER_A}`)
            .set('Authorization', asManagerB())
            .expect(200);
        expect(other.body.items).toHaveLength(0);
    });

    it('mine=true cần đăng nhập; super_admin lọc theo status', async () => {
        await request(ctx.server).get('/content/news?mine=true').expect(401);
        await propose('PENDING_REVIEW');
        await propose('DRAFT');
        const queue = await request(ctx.server)
            .get('/content/news?status=PENDING_REVIEW')
            .set('Authorization', asAdmin())
            .expect(200);
        expect(queue.body.items).toHaveLength(1);
        expect(queue.body.items[0].status).toBe('PENDING_REVIEW');
        // ẩn danh lọc status=DRAFT vẫn không thấy gì
        const anon = await request(ctx.server).get('/content/news?status=DRAFT').expect(200);
        expect(anon.body.items).toHaveLength(0);
    });

    it('từ chối limit/cursor/centerId không hợp lệ', async () => {
        await request(ctx.server).get('/content/news?limit=0').expect(400);
        await request(ctx.server).get('/content/news?limit=101').expect(400);
        await request(ctx.server).get('/content/news?cursor=@@@').expect(400);
        await request(ctx.server).get('/content/news?centerId=507f1f77bcf86cd799439011').expect(400);
        await request(ctx.server).get('/content/news/not-an-id').expect(400);
    });
});

describe('POST/PATCH /content/news — quyền center_manager', () => {
    it('manager tạo DRAFT cho sân mình (không phát event) và PENDING_REVIEW (phát news-submitted)', async () => {
        await propose('DRAFT');
        expect(ctx.outbox.events).toHaveLength(0);

        const pending = await propose('PENDING_REVIEW');
        expect(ctx.outbox.events).toHaveLength(1);
        expect(ctx.outbox.events[0]).toMatchObject({
            type: 'content.news-submitted.v1',
            aggregateId: pending.id,
            payload: { newsId: pending.id, centerId: CENTER_A, authorUserId: MANAGER_A },
        });
    });

    it('chặn: sân không thuộc quyền, thiếu centerId, status PUBLISHED, role user, ẩn danh', async () => {
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send(draft({ centerId: CENTER_B }))
            .expect(403);
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send(draft({ centerId: undefined }))
            .expect(400);
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send(draft({ status: 'PUBLISHED' }))
            .expect(400);
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', bearer('user', 'u1'))
            .send(draft())
            .expect(403);
        await request(ctx.server).post('/content/news').send(draft()).expect(401);
        expect(ctx.outbox.events).toHaveLength(0);
    });

    it('centerId không tồn tại => 400; booking-core lỗi => 503 (không cho qua)', async () => {
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send(draft({ centerId: '33333333-3333-4333-8333-333333333333' }))
            .expect(400);
        ctx.booking.down = true;
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send(draft())
            .expect(503);
    });

    it('super_admin không publish trực tiếp khi tạo; muốn đăng phải qua PUT publication', async () => {
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 'Tin hệ thống', summary: 's', body: 'b', status: 'PUBLISHED' })
            .expect(400);

        const created = await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 'Tin hệ thống', summary: 's', body: 'b' })
            .expect(201);
        expect(created.body.status).toBe('DRAFT');
        expect((await request(ctx.server).get('/content/news')).body.items).toHaveLength(0);

        expect((await publishAs(created.body.id, 'PUBLISHED')).status).toBe(200);
        const pub = await request(ctx.server).get('/content/news').expect(200);
        expect(pub.body.items).toHaveLength(1);
        expect(pub.body.items[0].publishedAt).toBeTruthy();
        expect(ctx.outbox.events).toHaveLength(0); // bài do admin viết: không có manager để báo
    });

    it('Idempotency-Key bắt buộc cho POST và PATCH (thiếu/sai định dạng => 400)', async () => {
        const body = draft();
        await request(ctx.server).post('/content/news').set('Authorization', asManagerA()).send(body).expect(400);
        await request(ctx.server)
            .post('/content/news')
            .set('Authorization', asManagerA())
            .set('Idempotency-Key', 'short')
            .send(body)
            .expect(400);
        const { id } = await propose('DRAFT');
        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Authorization', asManagerA())
            .send({ title: 'x' })
            .expect(400);
    });

    it('retry cùng Idempotency-Key trả lại đúng bài đã tạo: không tạo trùng, không phát lại event', async () => {
        const key = idem();
        const send = () =>
            request(ctx.server)
                .post('/content/news')
                .set('Authorization', asManagerA())
                .set('Idempotency-Key', key)
                .send(draft({ status: 'PENDING_REVIEW' }));
        const first = await send();
        const retry = await send();
        expect(first.status).toBe(201);
        expect(retry.status).toBe(201);
        expect(retry.body.id).toBe(first.body.id);
        expect(ctx.news.rows.size).toBe(1);
        expect(ctx.outbox.events).toHaveLength(1);
        // cùng key nhưng người khác => là bài khác, không bị lộ/ghi đè bài của manager A
        const other = await request(ctx.server)
            .post('/content/news')
            .set('Authorization', asAdmin())
            .set('Idempotency-Key', key)
            .send({ title: 'Của admin', summary: 's', body: 'b' })
            .expect(201);
        expect(other.body.id).not.toBe(first.body.id);
    });

    it('super_admin được tạo ở PENDING_REVIEW (hợp đồng cho phép cả hai trạng thái ban đầu)', async () => {
        const res = await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 't', summary: 's', body: 'b', status: 'PENDING_REVIEW' })
            .expect(201);
        expect(res.body.status).toBe('PENDING_REVIEW');
    });

    it('manager gửi duyệt từ DRAFT qua PATCH (1 event), sửa tiếp khi đang chờ không phát lại', async () => {
        const { id } = await propose('DRAFT');
        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send({ status: 'PENDING_REVIEW' })
            .expect(200);
        expect(ctx.outbox.events.map((e) => e.type)).toEqual(['content.news-submitted.v1']);

        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send({ title: 'Tiêu đề mới', status: 'PENDING_REVIEW' })
            .expect(200);
        expect(ctx.outbox.events).toHaveLength(1);
    });

    it('manager không sửa bài của người khác hay bài đã xuất bản; admin không đổi status qua PATCH', async () => {
        const { id } = await propose('PENDING_REVIEW');
        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerB())
            .send({ title: 'x' })
            .expect(403);
        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ status: 'DRAFT' })
            .expect(400);
        await publishAs(id, 'PUBLISHED').then((r) => expect(r.status).toBe(200));
        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send({ title: 'Sửa sau khi đã đăng' })
            .expect(409);
        await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 'Admin sửa được' })
            .expect(200);
    });

    it('bài bị từ chối được manager sửa và gửi duyệt lại', async () => {
        const { id } = await propose('PENDING_REVIEW');
        await publishAs(id, 'REJECTED', 'Thiếu thông tin').then((r) => expect(r.status).toBe(200));
        const resubmit = await request(ctx.server)
            .patch(`/content/news/${id}`)
            .set('Idempotency-Key', idem())
            .set('Authorization', asManagerA())
            .send({ body: 'Đã bổ sung', status: 'PENDING_REVIEW' })
            .expect(200);
        expect(resubmit.body.status).toBe('PENDING_REVIEW');
        expect(resubmit.body.publicationReason).toBeUndefined();
        expect(ctx.outbox.events.map((e) => e.type)).toEqual([
            'content.news-submitted.v1',
            'content.news-publication-changed.v1',
            'content.news-submitted.v1',
        ]);
    });
});

describe('PUT /content/news/:id/publication — chỉ super_admin', () => {
    it('duyệt: PUBLISHED, hiện công khai và báo tác giả', async () => {
        const { id } = await propose('PENDING_REVIEW');
        const res = await publishAs(id, 'PUBLISHED');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id, status: 'PUBLISHED' });
        const pub = await request(ctx.server).get('/content/news').expect(200);
        expect(pub.body.items.map((n: { id: string }) => n.id)).toEqual([id]);
        expect(ctx.outbox.events.at(-1)).toMatchObject({
            type: 'content.news-publication-changed.v1',
            payload: { newsId: id, authorUserId: MANAGER_A, status: 'PUBLISHED' },
        });
    });

    it('từ chối bắt buộc có lý do và đưa lý do vào event', async () => {
        const { id } = await propose('PENDING_REVIEW');
        expect((await publishAs(id, 'REJECTED')).status).toBe(400);
        const res = await publishAs(id, 'REJECTED', 'Nội dung chưa phù hợp');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ status: 'REJECTED', publicationReason: 'Nội dung chưa phù hợp' });
        expect(ctx.outbox.events.at(-1)).toMatchObject({
            payload: { status: 'REJECTED', reason: 'Nội dung chưa phù hợp' },
        });
        const anon = await request(ctx.server).get('/content/news').expect(200);
        expect(anon.body.items).toHaveLength(0);
    });

    it('lưu trữ bài đã đăng thì biến mất khỏi danh sách công khai', async () => {
        const { id } = await propose('PENDING_REVIEW');
        await publishAs(id, 'PUBLISHED');
        const res = await publishAs(id, 'ARCHIVED', 'Hết hạn');
        expect(res.body.status).toBe('ARCHIVED');
        const anon = await request(ctx.server).get('/content/news').expect(200);
        expect(anon.body.items).toHaveLength(0);
    });

    it('idempotent: lặp lại cùng trạng thái không phát thêm event; chuyển sai luồng => 409', async () => {
        const { id } = await propose('PENDING_REVIEW');
        await publishAs(id, 'PUBLISHED');
        const events = ctx.outbox.events.length;
        const again = await publishAs(id, 'PUBLISHED');
        expect(again.status).toBe(200);
        expect(ctx.outbox.events).toHaveLength(events);

        const bad = await publishAs(id, 'REJECTED', 'x'); // PUBLISHED -> REJECTED không hợp lệ
        expect(bad.status).toBe(409);
    });

    it('bài do admin tạo không phát event publication (không có manager để báo)', async () => {
        const created = await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 't', summary: 's', body: 'b' })
            .expect(201);
        expect((await publishAs(created.body.id, 'PUBLISHED')).status).toBe(200);
        expect(ctx.outbox.events).toHaveLength(0);
    });

    it('chặn manager/user/ẩn danh, thiếu Idempotency-Key, status lạ, id không tồn tại', async () => {
        const { id } = await propose('PENDING_REVIEW');
        const put = (auth?: string, key: string | undefined = idem(), body: object = { status: 'PUBLISHED' }) => {
            const r = request(ctx.server).put(`/content/news/${id}/publication`);
            if (auth) r.set('Authorization', auth);
            if (key) r.set('Idempotency-Key', key);
            return r.send(body);
        };
        expect((await put(asManagerA())).status).toBe(403);
        expect((await put(bearer('user', 'u1'))).status).toBe(403);
        expect((await put()).status).toBe(401);
        expect((await put(asAdmin(), '')).status).toBe(400);
        expect((await put(asAdmin(), 'short')).status).toBe(400);
        expect((await put(asAdmin(), undefined, { status: 'DRAFT' })).status).toBe(400);
        await request(ctx.server)
            .put('/content/news/33333333-3333-4333-8333-333333333333/publication')
            .set('Authorization', asAdmin())
            .set('Idempotency-Key', idem())
            .send({ status: 'PUBLISHED' })
            .expect(404);
    });
});

describe('DELETE /content/news/:id', () => {
    it('chỉ super_admin xóa được', async () => {
        const { id } = await propose('DRAFT');
        await request(ctx.server).delete(`/content/news/${id}`).set('Authorization', asManagerA()).expect(403);
        await request(ctx.server).delete(`/content/news/${id}`).set('Authorization', asAdmin()).expect(200);
        await request(ctx.server).delete(`/content/news/${id}`).set('Authorization', asAdmin()).expect(404);
    });
});

describe('hardening HTTP', () => {
    it('có helmet, không lộ x-powered-by, echo X-Request-Id hợp lệ và tự sinh khi thiếu/sai', async () => {
        const res = await request(ctx.server).get('/content/news').set('X-Request-Id', 'req-123').expect(200);
        expect(res.headers['x-powered-by']).toBeUndefined();
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['x-request-id']).toBe('req-123');
        const generated = await request(ctx.server).get('/content/news').set('X-Request-Id', 'bad id!').expect(200);
        expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('giới hạn JSON body 64kb => 413, không rò thông tin nội bộ', async () => {
        const res = await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 't', summary: 's', body: 'x'.repeat(70_000) });
        expect(res.status).toBe(413);
        expect(JSON.stringify(res.body)).not.toMatch(/stack|node_modules/);
    });

    it('từ chối trường lạ và dữ liệu sai kiểu (ValidationPipe)', async () => {
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 't', summary: 's', body: 'b', isAdmin: true })
            .expect(400);
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .send({ title: 't', summary: 's', body: 'b', sourceUrl: 'javascript:alert(1)' })
            .expect(400);
        await request(ctx.server)
            .post('/content/news')
            .set('Idempotency-Key', idem())
            .set('Authorization', asAdmin())
            .set('Content-Type', 'application/json')
            .send('{bad json')
            .expect(400);
    });
});
