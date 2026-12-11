import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { BookingClientModule } from '../clients/booking-client.module';
import { RatingsController } from './ratings.controller';
import { RatingsService } from './ratings.service';
import {
    MongooseReviewRepository,
    REVIEW_REPOSITORY,
} from './review.repository';
import { Review, ReviewSchema } from './schemas/review.schema';
import {
    ReviewReport,
    ReviewReportSchema,
} from './schemas/review-report.schema';

@Module({
    imports: [
        BookingClientModule,
        MongooseModule.forFeature([
            { name: Review.name, schema: ReviewSchema },
            { name: ReviewReport.name, schema: ReviewReportSchema },
        ]),
    ],
    controllers: [RatingsController],
    providers: [
        RatingsService,
        { provide: REVIEW_REPOSITORY, useClass: MongooseReviewRepository },
    ],
})
export class RatingsModule { }
