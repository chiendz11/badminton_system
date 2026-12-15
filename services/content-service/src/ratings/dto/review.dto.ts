import { Transform } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    IsUUID,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';

import {
    REPORT_REASONS,
    REPORT_STATUSES,
    REVIEW_STATUSES,
    type ReportReason,
    type ReportStatus,
    type ReviewStatus,
} from '../review.types';

const trim = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value;

export class CreateReviewDto {
    @IsUUID()
    bookingId!: string;

    @IsInt()
    @Min(1)
    @Max(5)
    stars!: number;

    @Transform(trim)
    @IsString()
    @MaxLength(2000)
    comment!: string;
}

export class ReportReviewDto {
    @IsIn(REPORT_REASONS as readonly string[])
    reason!: ReportReason;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(1000)
    details?: string;
}

export class ModerateReviewDto {
    @IsIn(REVIEW_STATUSES as readonly string[])
    status!: ReviewStatus;

    @Transform(trim)
    @IsString()
    @MinLength(1)
    @MaxLength(1000)
    reason!: string;
}

export class ReplyReviewDto {
    @Transform(trim)
    @IsString()
    @MinLength(2)
    @MaxLength(1000)
    reply!: string;
}

export class PageQuery {
    @IsOptional() @IsString() @MaxLength(512) cursor?: string;
    @IsOptional() @IsString() @MaxLength(6) limit?: string;
}

export class AdminListReviewsQuery extends PageQuery {
    @IsOptional() @IsIn(REVIEW_STATUSES as readonly string[]) status?: ReviewStatus;
    @IsOptional() @IsUUID() centerId?: string;
}

export class ListReportsQuery extends PageQuery {
    @IsOptional() @IsIn(REPORT_STATUSES as readonly string[]) status?: ReportStatus;
}
