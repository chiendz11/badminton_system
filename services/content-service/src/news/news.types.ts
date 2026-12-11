export const NEWS_STATUSES = [
    'DRAFT',
    'PENDING_REVIEW',
    'PUBLISHED',
    'REJECTED',
    'ARCHIVED',
] as const;
export type NewsStatus = (typeof NEWS_STATUSES)[number];

export interface NewsRecord {
    id: string;
    title: string;
    summary: string;
    body: string;
    imageFileId?: string;
    sourceUrl?: string;
    category?: string;
    centerId?: string;
    status: NewsStatus;
    /** Khóa Idempotency-Key của lần tạo (khử trùng theo tác giả). */
    idempotencyKey?: string;
    authorUserId: string;
    authorRole: 'center_manager' | 'super_admin';
    createdAt: Date;
    updatedAt: Date;
    publishedAt?: Date;
    /** publishedAt nếu đã xuất bản, ngược lại createdAt: khóa sắp xếp/cursor. */
    sortAt: Date;
    publicationReason?: string;
    reviewedBy?: string;
    reviewedAt?: Date;
}

/** Trạng thái chuyển hợp lệ cho PUT /news/:id/publication (đích -> các trạng thái nguồn). */
export const PUBLICATION_TRANSITIONS: Record<
    'PUBLISHED' | 'REJECTED' | 'ARCHIVED',
    readonly NewsStatus[]
> = {
    PUBLISHED: ['DRAFT', 'PENDING_REVIEW', 'ARCHIVED'],
    REJECTED: ['PENDING_REVIEW'],
    ARCHIVED: ['PUBLISHED'],
};

export const EDITABLE_BY_MANAGER: readonly NewsStatus[] = [
    'DRAFT',
    'PENDING_REVIEW',
    'REJECTED',
];
