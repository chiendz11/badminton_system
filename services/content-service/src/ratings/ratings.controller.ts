import {
    Body,
    Controller,
    Get,
    Headers,
    HttpCode,
    Inject,
    Param,
    Post,
    Put,
    Query,
    UseGuards,
} from '@nestjs/common';
import type { Actor } from '@badminton/auth-contracts';

import { AuthGuard } from '../common/auth/auth.guard';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { Roles, RolesGuard } from '../common/guards/roles.guard';
import { RequestId } from '../common/http/request-id.decorator';
import { IdempotencyKey } from '../common/idempotency';
import { CenterIdPipe, ResourceIdPipe } from '../common/resource-id.pipe';
import {
    AdminListReviewsQuery,
    CreateReviewDto,
    ListReportsQuery,
    ModerateReviewDto,
    PageQuery,
    ReplyReviewDto,
    ReportReviewDto,
} from './dto/review.dto';
import { RatingsService } from './ratings.service';

@Controller('content')
export class RatingsController {
    constructor(@Inject(RatingsService) private readonly ratings: RatingsService) { }

    // Công khai: chỉ đánh giá PUBLISHED + điểm trung bình.
    @Get('centers/:centerId/reviews')
    listForCenter(
        @Param('centerId', CenterIdPipe) centerId: string,
        @Query() query: PageQuery,
    ) {
        return this.ratings.listForCenter(centerId, query);
    }

    // Người dùng đã có booking hợp lệ tại trung tâm; mỗi người một đánh giá/trung tâm.
    @Post('centers/:centerId/reviews')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('user')
    create(
        @Param('centerId', CenterIdPipe) centerId: string,
        @Body() dto: CreateReviewDto,
        @CurrentActor() actor: Actor,
        @IdempotencyKey() key: string,
        @RequestId() requestId: string,
        @Headers('authorization') authorization: string,
    ) {
        // AuthGuard đã xác thực; token được chuyển tiếp để Booking Core xác minh booking của chính người dùng.
        return this.ratings.create(actor, centerId, dto, key, requestId, authorization.slice('Bearer '.length));
    }

    // super_admin: danh sách đánh giá để kiểm duyệt (lọc status/centerId).
    @Get('reviews')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin')
    listAll(@Query() query: AdminListReviewsQuery) {
        return this.ratings.listAll(query);
    }

    // super_admin: hàng đợi báo cáo vi phạm.
    @Get('reviews/reports')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin')
    listReports(@Query() query: ListReportsQuery) {
        return this.ratings.listReports(query);
    }

    @Post('reviews/:reviewId/report')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('user', 'center_manager')
    report(
        @Param('reviewId', ResourceIdPipe) reviewId: string,
        @Body() dto: ReportReviewDto,
        @CurrentActor() actor: Actor,
        @IdempotencyKey() key: string,
        @RequestId() requestId: string,
    ) {
        return this.ratings.report(actor, reviewId, dto, key, requestId);
    }

    @Put('reviews/:reviewId/moderation')
    @HttpCode(200)
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin')
    moderate(
        @Param('reviewId', ResourceIdPipe) reviewId: string,
        @Body() dto: ModerateReviewDto,
        @CurrentActor() actor: Actor,
        @IdempotencyKey() _key: string,
        @RequestId() requestId: string,
    ) {
        return this.ratings.moderate(actor, reviewId, dto, requestId);
    }

    @Put('reviews/:reviewId/reply')
    @HttpCode(200)
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('center_manager', 'super_admin')
    reply(
        @Param('reviewId', ResourceIdPipe) reviewId: string,
        @Body() dto: ReplyReviewDto,
        @CurrentActor() actor: Actor,
        @IdempotencyKey() _key: string,
    ) {
        void _key;
        return this.ratings.reply(actor, reviewId, dto);
    }
}
