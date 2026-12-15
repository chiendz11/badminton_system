export const REVIEW_STATUSES = ['PUBLISHED', 'HIDDEN'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REPORT_REASONS = ['SPAM', 'OFFENSIVE', 'FALSE_INFORMATION', 'OTHER'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ['PENDING', 'RESOLVED', 'REJECTED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export interface ModerationEntry {
    by: string;
    from: ReviewStatus;
    to: ReviewStatus;
    reason: string;
    at: Date;
}

export interface ReviewRecord {
    id: string;
    bookingId: string;
    centerId: string;
    userId: string;
    stars: number;
    comment: string;
    status: ReviewStatus;
    managerReply?: string;
    repliedBy?: string;
    repliedAt?: Date;
    idempotencyKey: string;
    moderationHistory: ModerationEntry[];
    createdAt: Date;
    updatedAt: Date;
}

export interface ReportRecord {
    id: string;
    reviewId: string;
    centerId: string;
    reporterUserId: string;
    reporterRole: 'user' | 'center_manager';
    reason: ReportReason;
    details?: string;
    status: ReportStatus;
    idempotencyKey: string;
    createdAt: Date;
    resolvedAt?: Date;
}
