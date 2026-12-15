import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { DuplicateRecordError, isMongoDuplicate } from '../common/duplicate-record.error';
import type { MongoFilter } from './review.filters';
import { Review } from './schemas/review.schema';
import { ReviewReport } from './schemas/review-report.schema';
import type {
    ModerationEntry,
    ReportRecord,
    ReportStatus,
    ReviewRecord,
    ReviewStatus,
} from './review.types';

export const REVIEW_REPOSITORY = Symbol('REVIEW_REPOSITORY');

export { DuplicateRecordError };

export interface ReviewRepository {
    insertReview(record: ReviewRecord): Promise<ReviewRecord>;
    findReview(id: string): Promise<ReviewRecord | null>;
    /** Mỗi booking chỉ có tối đa một đánh giá (unique theo bookingId). */
    findReviewByBookingId(bookingId: string): Promise<ReviewRecord | null>;
    findReviewsByIds(ids: string[]): Promise<ReviewRecord[]>;
    listReviews(filter: MongoFilter, limit: number): Promise<ReviewRecord[]>;
    /** Thống kê trên các đánh giá PUBLISHED của một trung tâm. */
    stats(centerId: string): Promise<{ count: number; average: number }>;
    /** Đổi trạng thái nguyên tử (chỉ khi đang ở `from`) và ghi lịch sử kiểm duyệt. */
    moderate(
        id: string,
        from: ReviewStatus,
        to: ReviewStatus,
        entry: ModerationEntry,
    ): Promise<ReviewRecord | null>;
    setReply(
        id: string,
        reply: { managerReply: string; repliedBy: string; repliedAt: Date },
    ): Promise<ReviewRecord | null>;

    insertReport(record: ReportRecord): Promise<ReportRecord>;
    findReport(reviewId: string, reporterUserId: string): Promise<ReportRecord | null>;
    listReports(filter: MongoFilter, limit: number): Promise<ReportRecord[]>;
    /** Chuyển các báo cáo PENDING của review sang `status`; trả về các báo cáo đã xử lý. */
    resolvePendingReports(
        reviewId: string,
        status: Exclude<ReportStatus, 'PENDING'>,
        at: Date,
    ): Promise<ReportRecord[]>;
}

const toRecord = <T>(doc: any): T => {
    const { _id, ...rest } = doc;
    return { id: _id, ...rest } as T;
};

const isDuplicate = isMongoDuplicate;

@Injectable()
export class MongooseReviewRepository implements ReviewRepository {
    constructor(
        @InjectModel(Review.name) private readonly reviews: Model<Review>,
        @InjectModel(ReviewReport.name) private readonly reports: Model<ReviewReport>,
    ) { }

    async insertReview(record: ReviewRecord): Promise<ReviewRecord> {
        const { id, ...rest } = record;
        try {
            const doc = await this.reviews.create({ _id: id, ...rest });
            return toRecord<ReviewRecord>(doc.toObject());
        } catch (error) {
            if (isDuplicate(error)) throw new DuplicateRecordError();
            throw error;
        }
    }

    async findReview(id: string) {
        const doc = await this.reviews.findById(id).lean();
        return doc ? toRecord<ReviewRecord>(doc) : null;
    }

    async findReviewByBookingId(bookingId: string) {
        const doc = await this.reviews.findOne({ bookingId }).lean();
        return doc ? toRecord<ReviewRecord>(doc) : null;
    }

    async findReviewsByIds(ids: string[]) {
        if (!ids.length) return [];
        const docs = await this.reviews.find({ _id: { $in: ids } }).lean();
        return docs.map((doc) => toRecord<ReviewRecord>(doc));
    }

    async listReviews(filter: MongoFilter, limit: number) {
        const docs = await this.reviews
            .find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit)
            .lean();
        return docs.map((doc) => toRecord<ReviewRecord>(doc));
    }

    async stats(centerId: string) {
        const [row] = await this.reviews.aggregate<{ count: number; average: number }>([
            { $match: { centerId, status: 'PUBLISHED' } },
            { $group: { _id: null, count: { $sum: 1 }, average: { $avg: '$stars' } } },
        ]);
        return { count: row?.count ?? 0, average: row?.average ?? 0 };
    }

    async moderate(id: string, from: ReviewStatus, to: ReviewStatus, entry: ModerationEntry) {
        const doc = await this.reviews
            .findOneAndUpdate(
                { _id: id, status: from },
                { $set: { status: to }, $push: { moderationHistory: entry } },
                { new: true },
            )
            .lean();
        return doc ? toRecord<ReviewRecord>(doc) : null;
    }

    async setReply(
        id: string,
        reply: { managerReply: string; repliedBy: string; repliedAt: Date },
    ) {
        const doc = await this.reviews
            .findByIdAndUpdate(
                id,
                {
                    $set: {
                        managerReply: reply.managerReply,
                        repliedBy: reply.repliedBy,
                        repliedAt: reply.repliedAt,
                    },
                },
                { new: true },
            )
            .lean();
        return doc ? toRecord<ReviewRecord>(doc) : null;
    }

    async insertReport(record: ReportRecord): Promise<ReportRecord> {
        const { id, ...rest } = record;
        try {
            const doc = await this.reports.create({ _id: id, ...rest });
            return toRecord<ReportRecord>(doc.toObject());
        } catch (error) {
            if (isDuplicate(error)) throw new DuplicateRecordError();
            throw error;
        }
    }

    async findReport(reviewId: string, reporterUserId: string) {
        const doc = await this.reports.findOne({ reviewId, reporterUserId }).lean();
        return doc ? toRecord<ReportRecord>(doc) : null;
    }

    async listReports(filter: MongoFilter, limit: number) {
        const docs = await this.reports
            .find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit)
            .lean();
        return docs.map((doc) => toRecord<ReportRecord>(doc));
    }

    async resolvePendingReports(
        reviewId: string,
        status: Exclude<ReportStatus, 'PENDING'>,
        at: Date,
    ) {
        const pending = await this.reports
            .find({ reviewId, status: 'PENDING' })
            .sort({ createdAt: 1 })
            .lean();
        if (!pending.length) return [];
        await this.reports.updateMany(
            { _id: { $in: pending.map((r) => r._id) }, status: 'PENDING' },
            { $set: { status, resolvedAt: at } },
        );
        return pending.map((doc) =>
            toRecord<ReportRecord>({ ...doc, status, resolvedAt: at }),
        );
    }
}
