import { Inject, Injectable } from '@nestjs/common';

import type { ContentEvent } from './content-events';
import { OUTBOX_REPOSITORY, OutboxRepository } from './outbox.repository';

/**
 * Ghi event vào outbox sau khi thay đổi nghiệp vụ đã lưu.
 * Mongo không đảm bảo giao dịch đa collection khi chạy standalone, nên enqueue
 * lỗi chỉ được ghi log (không làm fail request đã commit).
 */
@Injectable()
export class OutboxService {
    constructor(
        @Inject(OUTBOX_REPOSITORY) private readonly repository: OutboxRepository,
    ) { }

    async enqueue(...events: ContentEvent[]): Promise<void> {
        for (const event of events) {
            try {
                await this.repository.insert(event);
            } catch (error) {
                console.error(
                    JSON.stringify({
                        level: 'error',
                        service: 'content-service',
                        event: 'outbox_enqueue_failed',
                        type: event.type,
                        eventId: event.id,
                        name: (error as Error)?.name,
                    }),
                );
            }
        }
    }

    pendingCount(): Promise<number> {
        return this.repository.countPending();
    }
}
