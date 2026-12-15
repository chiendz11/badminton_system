import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import type { Actor } from '@badminton/auth-contracts';

import {
    BOOKING_CORE_CLIENT,
    type BookingCoreClient,
    type UserBooking,
} from '../clients/booking-core.client';
import { newId } from '../common/ids';
import { decodeCursor, parseLimit, toPage, type Page } from '../common/pagination';
import { buildEvent, clip, type ContentEvent } from '../events/content-events';
import { OutboxService } from '../events/outbox.service';
import type {
    AdminListReviewsQuery,
    CreateReviewDto,
    ListReportsQuery,
    ModerateReviewDto,
    PageQuery,
    ReplyReviewDto,
    ReportReviewDto,
} from './dto/review.dto';
import { buildReportFilter, buildReviewFilter } from './review.filters';
import {
    DuplicateRecordError,
    REVIEW_REPOSITORY,
    type ReviewRepository,
} from './review.repository';
import type { ReportRecord, ReviewRecord } from './review.types';

type EventOf<T extends ContentEvent['type']> = Extract<ContentEvent, { type: T }>;

export interface ReviewResponse {
    id: string;
    bookingId: string;
    centerId: string;
    userId: string;
    stars: number;
    comment: string;
    status: ReviewRecord['status'];
    managerReply?: string;
    repliedBy?: string;
    repliedAt?: string;
    createdAt: string;
}

export interface ReportResponse {
    reportId: string;
    reviewId: string;
    reporterUserId: string;
    reason: string;
    details?: string;
    status: ReportRecord['status'];
    createdAt: string;
}

export const toReviewResponse = (r: ReviewRecord): ReviewResponse => ({
    id: r.id,
    bookingId: r.bookingId,
    centerId: r.centerId,
    userId: r.userId,
    stars: r.stars,
    comment: r.comment,
    status: r.status,
    ...(r.managerReply ? { managerReply: r.managerReply } : {}),
    ...(r.repliedBy ? { repliedBy: r.repliedBy } : {}),
    ...(r.repliedAt ? { repliedAt: r.repliedAt.toISOString() } : {}),
    createdAt: r.createdAt.toISOString(),
});

/**
 * Quy tắc Alobo tối ưu: mở quyền đánh giá khi khách đã check-in / hoàn thành buổi chơi,
 * hoặc đơn đã thanh toán (PAID) và đã qua giờ kết thúc ca chơi (endsAt <= now).
 */
export function isBookingEligibleForReview(booking: UserBooking, now = new Date()): boolean {
    if (booking.status === 'CHECKED_IN' || booking.status === 'COMPLETED') {
        return true;
    }
    if (booking.status === 'CONFIRMED' && booking.paymentStatus === 'PAID' && booking.endsAt) {
        const endMs = Date.parse(booking.endsAt);
        return Number.isFinite(endMs) && now.getTime() >= endMs;
    }
    return false;
}

export const toReportResponse = (r: ReportRecord): ReportResponse => ({
    reportId: r.id,
    reviewId: r.reviewId,
    reporterUserId: r.reporterUserId,
    reason: r.reason,
    ...(r.details ? { details: r.details } : {}),
    status: r.status,
    createdAt: r.createdAt.toISOString(),
});

@Injectable()
export class RatingsService {
    constructor(
        @Inject(REVIEW_REPOSITORY) private readonly repository: ReviewRepository,
        @Inject(BOOKING_CORE_CLIENT) private readonly booking: BookingCoreClient,
        @Inject(OutboxService) private readonly outbox: OutboxService,
    ) { }

    // ---------- công khai ----------

    async listForCenter(
        centerId: string,
        query: PageQuery,
    ): Promise<Page<ReviewResponse> & { averageRating: number | null; reviewCount: number }> {
        const limit = parseLimit(query.limit);
        const filter = buildReviewFilter({
            centerId,
            status: 'PUBLISHED',
            cursor: decodeCursor(query.cursor),
        });
        const [rows, stats] = await Promise.all([
            this.repository.listReviews(filter, limit + 1),
            this.repository.stats(centerId),
        ]);
        const page = toPage(rows, limit, (row) => row.createdAt);
        return {
            items: page.items.map(toReviewResponse),
            nextCursor: page.nextCursor,
            averageRating: stats.count > 0 ? Math.round(stats.average * 100) / 100 : null,
            reviewCount: stats.count,
        };
    }

    // ---------- người dùng ----------

    async create(
        actor: Actor,
        centerId: string,
        dto: CreateReviewDto,
        key: string,
        correlationId: string,
        bearerToken: string,
    ): Promise<ReviewResponse> {
        // 404 nếu trung tâm không tồn tại; 503 nếu Booking Core không trả lời.
        const ownership = await this.booking.ownership(centerId);

        // Xác minh đúng booking client gửi: của người dùng này, đúng trung tâm,
        // đã CHECKED_IN / COMPLETED, hoặc đã PAID & qua giờ kết thúc ca chơi.
        const bookingId = dto.bookingId.toLowerCase();
        const booking = await this.booking.userBooking(bookingId, bearerToken);
        if (
            !booking ||
            booking.userId !== actor.userId ||
            booking.centerId !== centerId ||
            !isBookingEligibleForReview(booking)
        ) {
            throw new ForbiddenException(
                'Booking chưa đủ điều kiện đánh giá (cần đơn của bạn tại đúng trung tâm đã check-in/hoàn thành, hoặc đã thanh toán và kết thúc ca chơi)',
            );
        }

        const existing = await this.repository.findReviewByBookingId(bookingId);
        if (existing) return this.replayOrConflict(existing, actor.userId, key);

        const now = new Date();
        let saved: ReviewRecord;
        try {
            saved = await this.repository.insertReview({
                id: newId(),
                bookingId,
                centerId,
                userId: actor.userId,
                stars: dto.stars,
                comment: dto.comment,
                status: 'PUBLISHED',
                idempotencyKey: key,
                moderationHistory: [],
                createdAt: now,
                updatedAt: now,
            });
        } catch (error) {
            if (!(error instanceof DuplicateRecordError)) throw error;
            const raced = await this.repository.findReviewByBookingId(bookingId);
            if (!raced) throw error;
            return this.replayOrConflict(raced, actor.userId, key);
        }

        if (ownership.managerId) {
            await this.outbox.enqueue(
                buildEvent<EventOf<'content.review-created.v1'>>(
                    'content.review-created.v1',
                    saved.id,
                    {
                        reviewId: saved.id,
                        centerId,
                        managerId: ownership.managerId,
                        authorUserId: saved.userId,
                        score: saved.stars,
                    },
                    correlationId,
                ),
            );
        }
        return toReviewResponse(saved);
    }

    async report(
        actor: Actor,
        reviewId: string,
        dto: ReportReviewDto,
        key: string,
        correlationId: string,
    ): Promise<ReportResponse> {
        const review = await this.repository.findReview(reviewId);
        if (!review) throw new NotFoundException('Đánh giá không tồn tại');
        if (review.userId === actor.userId) {
            throw new BadRequestException('Bạn không thể báo cáo đánh giá của chính mình');
        }

        if (actor.role === 'center_manager') {
            const ownership = await this.booking.ownership(review.centerId, actor.userId);
            if (ownership.isManager !== true) {
                throw new ForbiddenException('Bạn không quản lý trung tâm của đánh giá này');
            }
        }

        const previous = await this.repository.findReport(reviewId, actor.userId);
        if (previous) return this.replayOrConflictReport(previous, key);

        if (review.status !== 'PUBLISHED') {
            throw new ConflictException('Đánh giá này đã được ẩn');
        }

        let saved: ReportRecord;
        try {
            saved = await this.repository.insertReport({
                id: newId(),
                reviewId,
                centerId: review.centerId,
                reporterUserId: actor.userId,
                reporterRole: actor.role === 'center_manager' ? 'center_manager' : 'user',
                reason: dto.reason,
                details: dto.details || undefined,
                status: 'PENDING',
                idempotencyKey: key,
                createdAt: new Date(),
            });
        } catch (error) {
            if (!(error instanceof DuplicateRecordError)) throw error;
            const raced = await this.repository.findReport(reviewId, actor.userId);
            if (!raced) throw error;
            return this.replayOrConflictReport(raced, key);
        }

        await this.outbox.enqueue(
            buildEvent<EventOf<'content.review-reported.v1'>>(
                'content.review-reported.v1',
                saved.id,
                {
                    reviewId,
                    centerId: review.centerId,
                    reporterUserId: actor.userId,
                    reason: clip(
                        dto.details ? `${dto.reason}: ${dto.details}` : dto.reason,
                        500,
                    ),
                },
                correlationId,
            ),
        );
        return toReportResponse(saved);
    }

    // ---------- super_admin ----------

    async moderate(
        actor: Actor,
        reviewId: string,
        dto: ModerateReviewDto,
        correlationId: string,
    ): Promise<ReviewResponse> {
        const review = await this.repository.findReview(reviewId);
        if (!review) throw new NotFoundException('Đánh giá không tồn tại');

        const now = new Date();
        let current = review;
        const changed = review.status !== dto.status;
        if (changed) {
            const updated = await this.repository.moderate(reviewId, review.status, dto.status, {
                by: actor.userId,
                from: review.status,
                to: dto.status,
                reason: dto.reason,
                at: now,
            });
            if (!updated) {
                throw new ConflictException('Đánh giá vừa được thay đổi, vui lòng tải lại');
            }
            current = updated;
        }

        // Ẩn => báo cáo được xử lý (RESOLVED); giữ/khôi phục hiển thị => bác báo cáo (REJECTED).
        const processed = await this.repository.resolvePendingReports(
            reviewId,
            dto.status === 'HIDDEN' ? 'RESOLVED' : 'REJECTED',
            now,
        );

        // PUT idempotent: không đổi gì và không còn báo cáo chờ => không phát event.
        if (changed || processed.length > 0) {
            await this.outbox.enqueue(
                buildEvent<EventOf<'content.review-moderated.v1'>>(
                    'content.review-moderated.v1',
                    reviewId,
                    {
                        reviewId,
                        centerId: current.centerId,
                        ...(processed[0] ? { reporterUserId: processed[0].reporterUserId } : {}),
                        authorUserId: current.userId,
                        status: dto.status,
                        reason: clip(dto.reason, 500),
                    },
                    correlationId,
                ),
            );
        }
        return toReviewResponse(current);
    }

    /** Chủ sân (hoặc super_admin) trả lời công khai một đánh giá của trung tâm mình. */
    async reply(
        actor: Actor,
        reviewId: string,
        dto: ReplyReviewDto,
    ): Promise<ReviewResponse> {
        const review = await this.repository.findReview(reviewId);
        if (!review) throw new NotFoundException('Đánh giá không tồn tại');
        if (actor.role !== 'super_admin') {
            const ownership = await this.booking.ownership(review.centerId, actor.userId);
            if (ownership.isManager !== true) {
                throw new ForbiddenException('Bạn không quản lý trung tâm của đánh giá này');
            }
        }
        const updated = await this.repository.setReply(reviewId, {
            managerReply: dto.reply.trim(),
            repliedBy: actor.userId,
            repliedAt: new Date(),
        });
        if (!updated) throw new NotFoundException('Đánh giá không tồn tại');
        return toReviewResponse(updated);
    }

    async listAll(query: AdminListReviewsQuery): Promise<Page<ReviewResponse>> {
        const limit = parseLimit(query.limit);
        const rows = await this.repository.listReviews(
            buildReviewFilter({
                centerId: query.centerId,
                status: query.status,
                cursor: decodeCursor(query.cursor),
            }),
            limit + 1,
        );
        const page = toPage(rows, limit, (row) => row.createdAt);
        return { items: page.items.map(toReviewResponse), nextCursor: page.nextCursor };
    }

    /** Hàng đợi báo cáo cho super_admin (mặc định chỉ PENDING), kèm bản sao đánh giá bị báo cáo. */
    async listReports(query: ListReportsQuery) {
        const limit = parseLimit(query.limit);
        const rows = await this.repository.listReports(
            buildReportFilter({
                status: query.status ?? 'PENDING',
                cursor: decodeCursor(query.cursor),
            }),
            limit + 1,
        );
        const page = toPage(rows, limit, (row) => row.createdAt);
        const reviews = await this.repository.findReviewsByIds([
            ...new Set(page.items.map((report) => report.reviewId)),
        ]);
        const byId = new Map(reviews.map((review) => [review.id, review]));
        return {
            items: page.items.map((report) => ({
                ...toReportResponse(report),
                review: byId.has(report.reviewId)
                    ? toReviewResponse(byId.get(report.reviewId)!)
                    : null,
            })),
            nextCursor: page.nextCursor,
        };
    }

    // ---------- nội bộ ----------

    private replayOrConflict(existing: ReviewRecord, userId: string, key: string): ReviewResponse {
        if (existing.userId === userId && existing.idempotencyKey === key) {
            return toReviewResponse(existing);
        }
        throw new ConflictException('Booking này đã được đánh giá');
    }

    private replayOrConflictReport(existing: ReportRecord, key: string): ReportResponse {
        if (existing.idempotencyKey === key) return toReportResponse(existing);
        throw new ConflictException('Bạn đã báo cáo đánh giá này rồi');
    }
}
