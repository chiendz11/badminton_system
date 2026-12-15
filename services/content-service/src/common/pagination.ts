import { BadRequestException } from '@nestjs/common';

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

/** Cursor ổn định theo (sortAt giảm dần, id giảm dần). */
export interface Cursor {
    t: string; // ISO date của sortAt/createdAt
    id: string;
}

export function parseLimit(raw: unknown): number {
    if (raw === undefined || raw === '') return DEFAULT_LIMIT;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
        throw new BadRequestException(
            `limit phải là số nguyên từ 1 đến ${MAX_LIMIT}`,
        );
    }
    return value;
}

export function encodeCursor(cursor: Cursor): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(raw: unknown): Cursor | undefined {
    if (raw === undefined || raw === '') return undefined;
    try {
        if (typeof raw !== 'string' || raw.length > 512) throw new Error();
        const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
        if (
            typeof value?.t !== 'string' ||
            Number.isNaN(Date.parse(value.t)) ||
            typeof value?.id !== 'string' ||
            value.id.length > 64
        ) {
            throw new Error();
        }
        return { t: value.t, id: value.id };
    } catch {
        throw new BadRequestException('cursor không hợp lệ');
    }
}

/** Mongo filter "nhỏ hơn cursor" cho sắp xếp (field desc, _id desc). */
export function cursorFilter(field: string, cursor?: Cursor) {
    if (!cursor) return {};
    const at = new Date(cursor.t);
    return {
        $or: [
            { [field]: { $lt: at } },
            { [field]: at, _id: { $lt: cursor.id } },
        ],
    };
}

export interface Page<T> {
    items: T[];
    nextCursor: string | null;
}

/** `rows` là kết quả đã lấy limit+1 phần tử. */
export function toPage<T extends { id: string }>(
    rows: T[],
    limit: number,
    sortValue: (row: T) => Date,
): Page<T> {
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];
    return {
        items,
        nextCursor:
            hasMore && last
                ? encodeCursor({ t: sortValue(last).toISOString(), id: last.id })
                : null,
    };
}
