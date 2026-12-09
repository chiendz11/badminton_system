
import {
    Module,
    Controller,
    Get,
    ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, MongooseModule } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

import { RatingsModule } from './ratings/ratings.module';
import { NewsModule } from './news/news.module';

@Controller('health')
class HealthController {
    constructor(@InjectConnection() private readonly connection: Connection) {}

    @Get()
    getHealth() {
        return {
            status: 'ok',
            service: 'content-service',
        };
    }

    @Get('live')
    getLive() {
        return {
            status: 'live',
            service: 'content-service',
        };
    }

    @Get('ready')
    async getReady() {
        try {
            if (this.connection.readyState !== 1 || !this.connection.db) {
                throw new Error('MongoDB not connected');
            }
            await this.connection.db.admin().ping();
            return {
                status: 'ready',
                service: 'content-service',
            };
        } catch {
            throw new ServiceUnavailableException({
                status: 'not_ready',
                service: 'content-service',
            });
        }
    }
}

@Module({
    imports: [
        MongooseModule.forRoot(
            process.env.MONGODB_URI ??
            'mongodb://127.0.0.1:27017/badminton_content',
            {
                serverSelectionTimeoutMS: 5000,
            },
        ),
        RatingsModule,
        NewsModule,
    ],
    controllers: [HealthController],
})
export class AppModule { }
