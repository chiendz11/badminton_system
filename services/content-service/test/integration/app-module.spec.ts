import 'reflect-metadata';
import { describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { EventsModule } from '../../src/events/events.module';
import { HealthController } from '../../src/health/health.controller';
import { NewsModule } from '../../src/news/news.module';
import { RatingsModule } from '../../src/ratings/ratings.module';

describe('Content Service AppModule', () => {
    it('ghép đủ module nghiệp vụ, outbox/events và health controller', () => {
        const controllers = Reflect.getMetadata('controllers', AppModule) ?? [];
        expect(controllers).toContain(HealthController);

        const imports: unknown[] = Reflect.getMetadata('imports', AppModule) ?? [];
        for (const module of [EventsModule, RatingsModule, NewsModule]) {
            expect(imports, `thiếu ${module.name}`).toContain(module);
        }
    });

    it('mỗi module nghiệp vụ có controller và provider riêng', () => {
        expect((Reflect.getMetadata('controllers', NewsModule) ?? []).length).toBe(1);
        expect((Reflect.getMetadata('controllers', RatingsModule) ?? []).length).toBe(1);
        expect((Reflect.getMetadata('providers', NewsModule) ?? []).length).toBeGreaterThan(0);
        expect((Reflect.getMetadata('providers', RatingsModule) ?? []).length).toBeGreaterThan(0);
    });

    it('EventsModule là global để service nghiệp vụ dùng OutboxService mà không import lại', () => {
        expect(Reflect.getMetadata('__module:global__', EventsModule)).toBe(true);
    });
});
