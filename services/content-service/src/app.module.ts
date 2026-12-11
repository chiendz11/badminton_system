import {
    MiddlewareConsumer,
    Module,
    NestModule,
} from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { RequestContextMiddleware } from './common/http/request-context.middleware';
import { EventsModule } from './events/events.module';
import { HealthController } from './health/health.controller';
import { NewsModule } from './news/news.module';
import { RatingsModule } from './ratings/ratings.module';

@Module({
    imports: [
        MongooseModule.forRoot(
            process.env.MONGODB_URI ??
            'mongodb://127.0.0.1:27017/badminton_content',
            {
                serverSelectionTimeoutMS: 5000,
            },
        ),
        EventsModule,
        RatingsModule,
        NewsModule,
    ],
    controllers: [HealthController],
})
export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
        consumer.apply(RequestContextMiddleware).forRoutes('*');
    }
}
