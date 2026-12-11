import { cursorFilter, type Cursor } from '../common/pagination';
import type { NewsStatus } from './news.types';

export type NewsViewer =
    | { kind: 'public' }
    | { kind: 'manager'; userId: string; managedCenterId?: string }
    | { kind: 'admin'; userId: string };

export interface NewsListQuery {
    viewer: NewsViewer;
    status?: NewsStatus;
    category?: string;
    centerId?: string;
    mine?: boolean;
    cursor?: Cursor;
}

export type MongoFilter = Record<string, unknown>;

/**
 * Nguồn sự thật duy nhất cho quy tắc hiển thị tin:
 *  - ẩn danh/user: chỉ PUBLISHED
 *  - center_manager: PUBLISHED + bài do mình viết (+ mọi bài của sân mình quản lý khi lọc centerId đã xác minh)
 *  - super_admin: tất cả
 */
export function buildNewsFilter(query: NewsListQuery): MongoFilter {
    const clauses: MongoFilter[] = [];
    const { viewer } = query;

    if (viewer.kind === 'public') {
        clauses.push({ status: 'PUBLISHED' });
    } else if (viewer.kind === 'manager') {
        const visible: MongoFilter[] = [
            { status: 'PUBLISHED' },
            { authorUserId: viewer.userId },
        ];
        if (viewer.managedCenterId) visible.push({ centerId: viewer.managedCenterId });
        clauses.push({ $or: visible });
    }

    if (query.mine && viewer.kind !== 'public') {
        clauses.push({ authorUserId: viewer.userId });
    }
    if (query.status) clauses.push({ status: query.status });
    if (query.category) clauses.push({ category: query.category });
    if (query.centerId) clauses.push({ centerId: query.centerId });

    const cursor = cursorFilter('sortAt', query.cursor);
    if (Object.keys(cursor).length) clauses.push(cursor);

    if (clauses.length === 0) return {};
    return clauses.length === 1 ? clauses[0] : { $and: clauses };
}
