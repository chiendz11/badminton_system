import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import { NEWS_STATUSES, type NewsStatus } from '../news.types';

export class ListNewsQuery {
    @IsOptional() @IsString() @MaxLength(512) cursor?: string;
    @IsOptional() @IsString() @MaxLength(6) limit?: string;
    @IsOptional() @IsString() @MaxLength(100) category?: string;
    @IsOptional() @IsUUID() centerId?: string;
    @IsOptional() @IsIn(NEWS_STATUSES as readonly string[]) status?: NewsStatus;
    /** true => chỉ bài do chính người gọi tạo (cần đăng nhập). */
    @IsOptional() @IsIn(['true', 'false']) mine?: string;
}
