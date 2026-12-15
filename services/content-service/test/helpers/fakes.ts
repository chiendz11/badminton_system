import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import sift from 'sift';

import type { BookingCoreClient, CenterOwnership, UserBooking } from '../../src/clients/booking-core.client';
import { DuplicateRecordError } from '../../src/common/duplicate-record.error';
import type { ContentEvent } from '../../src/events/content-events';
import type { OutboxRepository, OutboxRow } from '../../src/events/outbox.repository';
import type { MongoFilter } from '../../src/news/news.filters';
import type { NewsRepository } from '../../src/news/news.repository';
import type { NewsRecord, NewsStatus } from '../../src/news/news.types';
import type { ReviewRepository } from '../../src/ratings/review.repository';
import type {
    ModerationEntry,
    ReportRecord,
    ReportStatus,
    ReviewRecord,
    ReviewStatus,
} from '../../src/ratings/review.types';

/** Sắp xếp giảm dần theo (field, id) — cùng thứ tự với repository Mongoose. */
function byDesc<T extends { id: string }>(field: keyof T) {
    return (a: T, b: T) => {
        const delta = (b[field] as unknown as Date).getTime() - (a[field] as unknown as Date).getTime();
        return delta !== 0 ? delta : b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
    };
}

/** Áp patch kiểu Mongo: giá trị undefined nghĩa là $unset. */
function applyPatch<T extends object>(target: T, patch: Partial<T>): T {
    const next = { ...target } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete next[key];
        else next[key] = value;
    }
    return next as T;
}

export class FakeNewsRepository implements NewsRepository {
    rows = new Map<string, NewsRecord>();

    async insert(record: NewsRecord) {
        if (record.idempotencyKey) {
            for (const r of this.rows.values()) {
                if (r.authorUserId === record.authorUserId && r.idempotencyKey === record.idempotencyKey) {
                    throw new DuplicateRecordError();
                }
            }
        }
        this.rows.set(record.id, { ...record });
        return { ...record };
    }
    async findByAuthorAndKey(authorUserId: string, key: string) {
        const row = [...this.rows.values()].find(
            (r) => r.authorUserId === authorUserId && r.idempotencyKey === key,
        );
        return row ? { ...row } : null;
    }
    async findById(id: string) {
        const row = this.rows.get(id);
        return row ? { ...row } : null;
    }
    async list(filter: MongoFilter, limit: number) {
        return [...this.rows.values()]
            .filter(sift(filter as never))
            .sort(byDesc<NewsRecord>('sortAt'))
            .slice(0, limit)
            .map((row) => ({ ...row }));
    }
    async update(id: string, patch: Partial<NewsRecord>, from?: readonly NewsStatus[]) {
        const row = this.rows.get(id);
        if (!row || (from && !from.includes(row.status))) return null;
        const { id: _ignored, ...fields } = patch;
        const next = applyPatch(row, fields);
        this.rows.set(id, next);
        return { ...next };
    }
    async delete(id: string) {
        return this.rows.delete(id);
    }
}

export class FakeReviewRepository implements ReviewRepository {
    reviews = new Map<string, ReviewRecord>();
    reports = new Map<string, ReportRecord>();

    async insertReview(record: ReviewRecord) {
        for (const r of this.reviews.values()) {
            if (r.bookingId === record.bookingId) throw new DuplicateRecordError();
        }
        this.reviews.set(record.id, { ...record });
        return { ...record };
    }
    async findReview(id: string) {
        const row = this.reviews.get(id);
        return row ? { ...row } : null;
    }
    async findReviewByBookingId(bookingId: string) {
        const row = [...this.reviews.values()].find((r) => r.bookingId === bookingId);
        return row ? { ...row } : null;
    }
    async findReviewsByIds(ids: string[]) {
        return ids.flatMap((id) => (this.reviews.has(id) ? [{ ...this.reviews.get(id)! }] : []));
    }
    async listReviews(filter: MongoFilter, limit: number) {
        return [...this.reviews.values()]
            .filter(sift(filter as never))
            .sort(byDesc<ReviewRecord>('createdAt'))
            .slice(0, limit)
            .map((row) => ({ ...row }));
    }
    async stats(centerId: string) {
        const rows = [...this.reviews.values()].filter(
            (r) => r.centerId === centerId && r.status === 'PUBLISHED',
        );
        const total = rows.reduce((sum, r) => sum + r.stars, 0);
        return { count: rows.length, average: rows.length ? total / rows.length : 0 };
    }
    async moderate(id: string, from: ReviewStatus, to: ReviewStatus, entry: ModerationEntry) {
        const row = this.reviews.get(id);
        if (!row || row.status !== from) return null;
        const next = { ...row, status: to, moderationHistory: [...row.moderationHistory, entry] };
        this.reviews.set(id, next);
        return { ...next };
    }
    async setReply(
        id: string,
        reply: { managerReply: string; repliedBy: string; repliedAt: Date },
    ) {
        const row = this.reviews.get(id);
        if (!row) return null;
        const next = {
            ...row,
            managerReply: reply.managerReply,
            repliedBy: reply.repliedBy,
            repliedAt: reply.repliedAt,
            updatedAt: reply.repliedAt,
        };
        this.reviews.set(id, next);
        return { ...next };
    }
    async insertReport(record: ReportRecord) {
        for (const r of this.reports.values()) {
            if (r.reviewId === record.reviewId && r.reporterUserId === record.reporterUserId) {
                throw new DuplicateRecordError();
            }
        }
        this.reports.set(record.id, { ...record });
        return { ...record };
    }
    async findReport(reviewId: string, reporterUserId: string) {
        const row = [...this.reports.values()].find(
            (r) => r.reviewId === reviewId && r.reporterUserId === reporterUserId,
        );
        return row ? { ...row } : null;
    }
    async listReports(filter: MongoFilter, limit: number) {
        return [...this.reports.values()]
            .filter(sift(filter as never))
            .sort(byDesc<ReportRecord>('createdAt'))
            .slice(0, limit)
            .map((row) => ({ ...row }));
    }
    async resolvePendingReports(
        reviewId: string,
        status: Exclude<ReportStatus, 'PENDING'>,
        at: Date,
    ) {
        const done: ReportRecord[] = [];
        for (const r of [...this.reports.values()].sort(
            (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
        )) {
            if (r.reviewId === reviewId && r.status === 'PENDING') {
                const next = { ...r, status, resolvedAt: at };
                this.reports.set(r.id, next);
                done.push({ ...next });
            }
        }
        return done;
    }
}

export class FakeOutboxRepository implements OutboxRepository {
    rows: Array<OutboxRow & { publishedAt?: Date; lockedUntil?: Date; lastError?: string }> = [];

    async insert(event: ContentEvent) {
        this.rows.push({
            id: event.id,
            type: event.type,
            event,
            createdAt: new Date(event.createdAt),
            attempts: 0,
        });
    }
    async claimNext(now: Date, leaseMs: number) {
        const row = this.rows.find(
            (r) => !r.publishedAt && (!r.lockedUntil || r.lockedUntil < now),
        );
        if (!row) return null;
        row.lockedUntil = new Date(now.getTime() + leaseMs);
        row.attempts += 1;
        return { ...row };
    }
    async markPublished(id: string, at: Date) {
        const row = this.rows.find((r) => r.id === id)!;
        row.publishedAt = at;
        row.lockedUntil = undefined;
    }
    async markFailed(id: string, error: string) {
        const row = this.rows.find((r) => r.id === id)!;
        row.lastError = error;
        row.lockedUntil = undefined;
    }
    async countPending() {
        return this.rows.filter((r) => !r.publishedAt).length;
    }
    get events(): ContentEvent[] {
        return this.rows.map((r) => r.event);
    }
}

export class FakeBookingClient implements BookingCoreClient {
    /** centerId -> managerId (null = nền tảng quản lý) */
    centers = new Map<string, string | null>();
    /** bookingId -> booking như Booking Core giữ */
    bookings = new Map<string, UserBooking>();
    /** Token đã được chuyển tiếp tới Booking Core ở lần gọi userBooking gần nhất. */
    lastBearer?: string;
    userBookingCalls = 0;
    down = false;

    addBooking(booking: UserBooking) {
        this.bookings.set(booking.id, booking);
    }

    async ownership(centerId: string, managerId?: string): Promise<CenterOwnership> {
        if (this.down) throw new ServiceUnavailableException('Booking Core không sẵn sàng');
        if (!this.centers.has(centerId)) throw new NotFoundException('Không tìm thấy trung tâm');
        const owner = this.centers.get(centerId)!;
        return {
            centerId,
            managerId: owner,
            ...(managerId !== undefined ? { isManager: owner !== null && owner === managerId } : {}),
        };
    }
    /** Mô phỏng Booking Core: chỉ chủ booking (theo `sub` của JWT) đọc được booking của mình. */
    async userBooking(bookingId: string, bearerToken: string) {
        if (this.down) throw new ServiceUnavailableException('Booking Core không sẵn sàng');
        this.userBookingCalls += 1;
        this.lastBearer = bearerToken;
        const caller = JSON.parse(Buffer.from(bearerToken.split('.')[1], 'base64url').toString()).sub;
        const booking = this.bookings.get(bookingId);
        return booking && booking.userId === caller ? { ...booking } : null;
    }
}
