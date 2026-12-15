import {
    Controller,
    Get,
    Headers,
    Inject,
    NotFoundException,
    Optional,
    Res,
    ServiceUnavailableException,
    UnauthorizedException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Response } from 'express';
import type { Connection } from 'mongoose';
import { timingSafeEqual } from 'node:crypto';

import { OutboxService } from '../events/outbox.service';
import { MetricsService } from './metrics.service';

const PING_TIMEOUT_MS = 2000;

@Controller()
export class HealthController {
    constructor(
        @InjectConnection() private readonly connection: Connection,
        @Inject(MetricsService) private readonly metrics: MetricsService,
        @Optional() @Inject(OutboxService) private readonly outbox?: OutboxService,
    ) { }

    /** Probe nhẹ: tiến trình còn sống, không đụng DB. */
    @Get('health/live')
    live() {
        return { status: 'live' };
    }

    /** Giữ nguyên dạng trả về cũ của endpoint này (không thuộc contract). */
    @Get('health')
    legacy() {
        return { status: 'ok', service: 'content-service' };
    }

    /** Probe thật: ping MongoDB, 503 khi mất kết nối. */
    @Get('health/ready')
    async ready() {
        if (!(await this.databaseReachable())) {
            throw new ServiceUnavailableException('Database unavailable');
        }
        return { status: 'ready' };
    }

    @Get('metrics')
    async scrape(
        @Headers('authorization') authorization: string | undefined,
        @Res() res: Response,
    ) {
        const token = process.env.METRICS_TOKEN;
        if (!token) throw new NotFoundException();
        const expected = Buffer.from(`Bearer ${token}`);
        const actual = Buffer.from(authorization ?? '');
        if (
            expected.length !== actual.length ||
            !timingSafeEqual(expected, actual)
        ) {
            throw new UnauthorizedException('Cần monitoring token');
        }
        this.metrics.databaseUp.set((await this.databaseReachable()) ? 1 : 0);
        try {
            this.metrics.outboxPending.set((await this.outbox?.pendingCount()) ?? 0);
        } catch {
            // metric phụ: không làm hỏng scrape
        }
        res
            .type(this.metrics.registry.contentType)
            .send(await this.metrics.registry.metrics());
    }

    private async databaseReachable(): Promise<boolean> {
        if (this.connection.readyState !== 1 || !this.connection.db) return false;
        try {
            await Promise.race([
                this.connection.db.admin().ping(),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('ping timeout')), PING_TIMEOUT_MS).unref(),
                ),
            ]);
            return true;
        } catch {
            return false;
        }
    }
}
