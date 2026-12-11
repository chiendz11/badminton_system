import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

import { isLegacyObjectId, isUuid } from './ids';

/** Chấp nhận UUID (chuẩn mới) hoặc ObjectId 24-hex (dữ liệu cũ) cho path param. */
@Injectable()
export class ResourceIdPipe implements PipeTransform<string, string> {
    transform(value: string): string {
        if (isUuid(value) || isLegacyObjectId(value)) {
            return String(value).toLowerCase();
        }
        throw new BadRequestException('ID không hợp lệ');
    }
}

/** Chỉ UUID — dùng cho centerId để khớp Center.id của booking-core. */
@Injectable()
export class CenterIdPipe implements PipeTransform<string, string> {
    transform(value: string): string {
        if (!isUuid(value)) {
            throw new BadRequestException('centerId phải là UUID hợp lệ');
        }
        return value.toLowerCase();
    }
}
