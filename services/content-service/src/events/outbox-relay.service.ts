import {
    Inject,
    Injectable,
    OnModuleDestroy,
    OnModuleInit,
    Optional,
} from '@nestjs/common';

import { MetricsService } from '../health/metrics.service';
import {
    EVENT_PUBLISHER,
    EventPublisher,
    RabbitEventPublisher,
} from './amqp.publisher';
import { OUTBOX_REPOSITORY, OutboxRepository } from './outbox.repository';

const LEASE_MS = 30_000;
const POLL_MS = 2_000;

@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
    private timer?: NodeJS.Timeout;
    private running?: Promise<number>;
    private stopping = false;
    private publisher?: EventPublisher;

    constructor(
        @Inject(OUTBOX_REPOSITORY) private readonly repository: OutboxRepository,
        @Optional() @Inject(EVENT_PUBLISHER) publisher?: EventPublisher,
        @Optional() @Inject(MetricsService) private readonly metrics?: MetricsService,
    ) {
        this.publisher = publisher;
    }

    onModuleInit() {
        const url = process.env.RABBITMQ_URL;
        if (!this.publisher && url) {
            this.publisher = new RabbitEventPublisher(
                url,
                process.env.RABBITMQ_EXCHANGE || 'badminton.events',
            );
        }
        if (!this.publisher) {
            console.warn(
                JSON.stringify({
                    level: 'warn',
                    service: 'content-service',
                    event: 'outbox_relay_disabled',
                    reason: 'RABBITMQ_URL chưa cấu hình; event giữ lại trong outbox',
                }),
            );
            return;
        }
        if (process.env.NODE_ENV === 'test') return;
        this.timer = setInterval(() => void this.tick(), POLL_MS);
        this.timer.unref();
    }

    async onModuleDestroy() {
        this.stopping = true;
        if (this.timer) clearInterval(this.timer);
        await this.running?.catch(() => 0);
        await this.publisher?.close();
    }

    private tick() {
        if (this.running || this.stopping) return;
        this.running = this.drainOnce().finally(() => {
            this.running = undefined;
        });
        return this.running.catch(() => 0);
    }

    /** Gửi tối đa `max` event; trả về số event đã được RabbitMQ xác nhận. */
    async drainOnce(max = 50): Promise<number> {
        const publisher = this.publisher;
        if (!publisher) return 0;
        let sent = 0;
        for (let i = 0; i < max && !this.stopping; i++) {
            const row = await this.repository.claimNext(new Date(), LEASE_MS);
            if (!row) break;
            try {
                await publisher.publish(row.event);
                await this.repository.markPublished(row.id, new Date());
                this.metrics?.eventsPublished.inc({ type: row.type });
                sent++;
            } catch (error) {
                await this.repository.markFailed(
                    row.id,
                    (error as Error)?.message ?? 'publish failed',
                );
                console.warn(
                    JSON.stringify({
                        level: 'warn',
                        service: 'content-service',
                        event: 'outbox_publish_retry',
                        eventId: row.id,
                        type: row.type,
                        attempts: row.attempts,
                    }),
                );
                break; // giữ thứ tự: dừng lượt này, thử lại ở lượt sau
            }
        }
        return sent;
    }
}
