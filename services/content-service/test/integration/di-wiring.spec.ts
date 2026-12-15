import { Global, Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

import { BOOKING_CORE_CLIENT } from '../../src/clients/booking-core.client';
import { OutboxRelayService } from '../../src/events/outbox-relay.service';
import { OutboxService } from '../../src/events/outbox.service';
import { EventsModule } from '../../src/events/events.module';
import { HealthController } from '../../src/health/health.controller';
import { NewsController } from '../../src/news/news.controller';
import { NewsModule } from '../../src/news/news.module';
import { NewsService } from '../../src/news/news.service';
import { RatingsController } from '../../src/ratings/ratings.controller';
import { RatingsModule } from '../../src/ratings/ratings.module';
import { RatingsService } from '../../src/ratings/ratings.service';

// Kết nối giả đủ cho MongooseModule.forFeature: không mở socket, không cần MongoDB.
const fakeConnection = {
    readyState: 1,
    models: {},
    model: (name: string) => ({ modelName: name }),
};

@Global()
@Module({
    providers: [{ provide: getConnectionToken(), useValue: fakeConnection }],
    exports: [getConnectionToken()],
})
class FakeMongoCoreModule { }

describe('đồ thị DI của các module thật', () => {
    it('News, Ratings, Events, Health khởi tạo được (không thiếu provider/import)', async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [FakeMongoCoreModule, EventsModule, NewsModule, RatingsModule],
            controllers: [HealthController],
        }).compile();

        expect(moduleRef.get(NewsController)).toBeInstanceOf(NewsController);
        expect(moduleRef.get(RatingsController)).toBeInstanceOf(RatingsController);
        expect(moduleRef.get(HealthController)).toBeInstanceOf(HealthController);
        expect(moduleRef.get(NewsService, { strict: false })).toBeInstanceOf(NewsService);
        expect(moduleRef.get(RatingsService, { strict: false })).toBeInstanceOf(RatingsService);
        expect(moduleRef.get(OutboxService)).toBeInstanceOf(OutboxService);
        expect(moduleRef.get(OutboxRelayService)).toBeInstanceOf(OutboxRelayService);
        expect(moduleRef.get(BOOKING_CORE_CLIENT, { strict: false })).toBeDefined();
        await moduleRef.close();
    });
});
