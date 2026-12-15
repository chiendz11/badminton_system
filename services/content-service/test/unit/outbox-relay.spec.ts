import { describe, expect, it, vi } from 'vitest';

import { buildEvent, type ContentEvent } from '../../src/events/content-events';
import { OutboxRelayService } from '../../src/events/outbox-relay.service';
import { OutboxService } from '../../src/events/outbox.service';
import { MetricsService } from '../../src/health/metrics.service';
import { FakeOutboxRepository } from '../helpers/fakes';

const submitted = (n: number) =>
    buildEvent<Extract<ContentEvent, { type: 'content.news-submitted.v1' }>>(
        'content.news-submitted.v1',
        crypto.randomUUID(),
        { newsId: `n${n}`, authorUserId: 'm', title: `Bài ${n}` },
        'req-1',
    );

describe('outbox + relay', () => {
    it('gửi theo thứ tự, đánh dấu đã gửi và cập nhật metric', async () => {
        const repo = new FakeOutboxRepository();
        const outbox = new OutboxService(repo);
        const metrics = new MetricsService();
        const published: string[] = [];
        const relay = new OutboxRelayService(repo, { publish: async (e) => void published.push(e.payload && (e.payload as { newsId: string }).newsId), close: async () => { } }, metrics);
        await outbox.enqueue(submitted(1), submitted(2), submitted(3));
        expect(await outbox.pendingCount()).toBe(3);
        expect(await relay.drainOnce()).toBe(3);
        expect(published).toEqual(['n1', 'n2', 'n3']);
        expect(await outbox.pendingCount()).toBe(0);
        expect(await metrics.registry.metrics()).toContain('content_service_events_published_total{type="content.news-submitted.v1"');
    });

    it('lỗi RabbitMQ: dừng lượt, giữ event, thử lại được (không mất, không gửi trùng đã xác nhận)', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const repo = new FakeOutboxRepository();
        const outbox = new OutboxService(repo);
        let fail = true;
        const sent: string[] = [];
        const relay = new OutboxRelayService(repo, {
            publish: async (e) => {
                if (fail) throw new Error('broker down');
                sent.push(e.id);
            },
            close: async () => { },
        });
        await outbox.enqueue(submitted(1), submitted(2));
        expect(await relay.drainOnce()).toBe(0);
        expect(repo.rows[0].lastError).toBe('broker down');
        expect(await outbox.pendingCount()).toBe(2);

        fail = false;
        expect(await relay.drainOnce()).toBe(2);
        expect(sent).toEqual(repo.rows.map((r) => r.id));
        expect(await relay.drainOnce()).toBe(0); // không gửi lại
    });

    it('lease: hai replica không nhận cùng một event', async () => {
        const repo = new FakeOutboxRepository();
        await new OutboxService(repo).enqueue(submitted(1));
        const now = new Date();
        const first = await repo.claimNext(now, 30_000);
        const second = await repo.claimNext(now, 30_000);
        expect(first).not.toBeNull();
        expect(second).toBeNull();
        expect(await repo.claimNext(new Date(now.getTime() + 31_000), 30_000)).not.toBeNull(); // hết lease thì nhận lại
    });

    it('enqueue lỗi chỉ ghi log, không làm hỏng luồng nghiệp vụ', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const repo = new FakeOutboxRepository();
        repo.insert = async () => {
            throw new Error('mongo down');
        };
        await expect(new OutboxService(repo).enqueue(submitted(1))).resolves.toBeUndefined();
    });
});
