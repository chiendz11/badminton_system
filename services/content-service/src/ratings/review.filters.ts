import { cursorFilter, type Cursor } from '../common/pagination';
import type { ReportStatus, ReviewStatus } from './review.types';

export type MongoFilter = Record<string, unknown>;

const all = (clauses: MongoFilter[]): MongoFilter =>
    clauses.length === 0 ? {} : clauses.length === 1 ? clauses[0] : { $and: clauses };

export function buildReviewFilter(query: {
    centerId?: string;
    status?: ReviewStatus;
    cursor?: Cursor;
}): MongoFilter {
    const clauses: MongoFilter[] = [];
    if (query.centerId) clauses.push({ centerId: query.centerId });
    if (query.status) clauses.push({ status: query.status });
    const cursor = cursorFilter('createdAt', query.cursor);
    if (Object.keys(cursor).length) clauses.push(cursor);
    return all(clauses);
}

export function buildReportFilter(query: {
    status?: ReportStatus;
    cursor?: Cursor;
}): MongoFilter {
    const clauses: MongoFilter[] = [];
    if (query.status) clauses.push({ status: query.status });
    const cursor = cursorFilter('createdAt', query.cursor);
    if (Object.keys(cursor).length) clauses.push(cursor);
    return all(clauses);
}
