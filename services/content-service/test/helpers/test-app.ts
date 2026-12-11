import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { keys, signUser } from '../../../../packages/auth-contracts/test/keys';

import { BOOKING_CORE_CLIENT } from '../../src/clients/booking-core.client';
import { RequestContextMiddleware } from '../../src/common/http/request-context.middleware';
import { configureApp } from '../../src/configure-app';
import { OUTBOX_REPOSITORY } from '../../src/events/outbox.repository';
import { OutboxService } from '../../src/events/outbox.service';
import { MetricsService } from '../../src/health/metrics.service';
import { NewsController } from '../../src/news/news.controller';
import { NEWS_REPOSITORY } from '../../src/news/news.repository';
import { NewsService } from '../../src/news/news.service';
import { RatingsController } from '../../src/ratings/ratings.controller';
import { RatingsService } from '../../src/ratings/ratings.service';
import { REVIEW_REPOSITORY } from '../../src/ratings/review.repository';
import {
    FakeBookingClient,
    FakeNewsRepository,
    FakeOutboxRepository,
    FakeReviewRepository,
} from './fakes';

export const CENTER_A = '11111111-1111-4111-8111-111111111111';
export const CENTER_B = '22222222-2222-4222-8222-222222222222';
export const MANAGER_A = 'manager-a';
export const MANAGER_B = 'manager-b';
export const ADMIN = 'admin-1';

export function token(role: 'user' | 'center_manager' | 'super_admin', userId: string) {
    return signUser(
        { role, name: `Tên ${userId}`, authVersion: 0 },
        { subject: userId, expiresIn: 900 },
    );
}
export const bearer = (role: 'user' | 'center_manager' | 'super_admin', userId: string) =>
    `Bearer ${token(role, userId)}`;

export const idem = () => `key-${randomUUID()}`;

export async function createTestApp() {
    process.env.IDENTITY_TEST_JWKS = JSON.stringify(keys.jwks);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const news = new FakeNewsRepository();
    const reviews = new FakeReviewRepository();
    const outbox = new FakeOutboxRepository();
    const booking = new FakeBookingClient();
    booking.centers.set(CENTER_A, MANAGER_A);
    booking.centers.set(CENTER_B, MANAGER_B);

    @Module({
        controllers: [NewsController, RatingsController],
        providers: [
            MetricsService,
            NewsService,
            RatingsService,
            OutboxService,
            { provide: NEWS_REPOSITORY, useValue: news },
            { provide: REVIEW_REPOSITORY, useValue: reviews },
            { provide: OUTBOX_REPOSITORY, useValue: outbox },
            { provide: BOOKING_CORE_CLIENT, useValue: booking },
        ],
    })
    class TestModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
            consumer.apply(RequestContextMiddleware).forRoutes('*');
        }
    }

    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();
    return { app, server: app.getHttpServer(), news, reviews, outbox, booking };
}
