import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LEGACY_OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

export const newId = (): string => randomUUID();

export function isUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_RE.test(value);
}

/** Tài nguyên mới luôn dùng UUID; ObjectId 24-hex chỉ còn ở dữ liệu cũ chưa migrate. */
export function isLegacyObjectId(value: unknown): value is string {
    return typeof value === 'string' && LEGACY_OBJECT_ID_RE.test(value);
}

export function requireUuid(value: unknown, label: string): string {
    if (!isUuid(value)) {
        throw new BadRequestException(`${label} phải là UUID hợp lệ`);
    }
    return value.toLowerCase();
}
