import { Transform } from 'class-transformer';
import {
    IsIn,
    IsOptional,
    IsString,
    IsUrl,
    IsUUID,
    MaxLength,
    MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value;

export class UpdateNewsDto {
    @IsOptional()
    @Transform(trim)
    @IsString()
    @MinLength(1)
    @MaxLength(250)
    title?: string;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(2000)
    summary?: string;

    @IsOptional()
    @IsString()
    @MaxLength(20000)
    body?: string;

    @IsOptional()
    @IsUUID()
    imageFileId?: string;

    @IsOptional()
    @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
    @MaxLength(2048)
    sourceUrl?: string;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(100)
    category?: string;

    /** Chỉ center_manager: gửi duyệt (PENDING_REVIEW) hoặc đưa về nháp (DRAFT). */
    @IsOptional()
    @IsIn(['DRAFT', 'PENDING_REVIEW'])
    status?: 'DRAFT' | 'PENDING_REVIEW';
}
