import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class PublishNewsDto {
    @IsIn(['PUBLISHED', 'REJECTED', 'ARCHIVED'])
    status!: 'PUBLISHED' | 'REJECTED' | 'ARCHIVED';

    /** Bắt buộc khi REJECTED; tối đa 1000 ký tự (event sẽ cắt còn 500 theo schema). */
    @IsOptional()
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @IsString()
    @MinLength(1)
    @MaxLength(1000)
    reason?: string;
}
