import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { BookingClientModule } from '../clients/booking-client.module';
import { NewsController } from './news.controller';
import { MongooseNewsRepository, NEWS_REPOSITORY } from './news.repository';
import { NewsService } from './news.service';
import { News, NewsSchema } from './schemas/news.schema';

@Module({
    imports: [
        BookingClientModule,
        MongooseModule.forFeature([{ name: News.name, schema: NewsSchema }]),
    ],
    controllers: [NewsController],
    providers: [
        NewsService,
        { provide: NEWS_REPOSITORY, useClass: MongooseNewsRepository },
    ],
})
export class NewsModule { }
