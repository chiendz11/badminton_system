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

export class CreateNewsDto {
    @Transform(trim)
    @IsString()
    @MinLength(1)
    @MaxLength(250)
    title!: string;

    @Transform(trim)
    @IsString()
    @MaxLength(2000)
    summary!: string;

    // 20.000 ký tự ≈ ≤60 KB UTF-8, vừa giới hạn JSON body 64 KB của service.
    @IsString()
    @MaxLength(20000)
    body!: string;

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

    /** Bắt buộc với center_manager; UUID khớp Center.id của booking-core. */
    @IsOptional()
    @IsUUID()
    centerId?: string;

    /** Trạng thái ban đầu. Xuất bản chỉ qua PUT /news/{id}/publication (super_admin). */
    @IsOptional()
    @IsIn(['DRAFT', 'PENDING_REVIEW'])
    status?: 'DRAFT' | 'PENDING_REVIEW';
}
