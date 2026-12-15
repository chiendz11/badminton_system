import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { newId } from '../../common/ids';
import { REPORT_REASONS, REPORT_STATUSES } from '../review.types';

@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'review_reports', versionKey: false })
export class ReviewReport {
    @Prop({ type: String, default: newId })
    _id!: string;

    @Prop({ type: String, required: true })
    reviewId!: string;

    @Prop({ type: String, required: true })
    centerId!: string;

    @Prop({ type: String, required: true })
    reporterUserId!: string;

    @Prop({ type: String, enum: ['user', 'center_manager'], required: true })
    reporterRole!: string;

    @Prop({ type: String, enum: REPORT_REASONS, required: true })
    reason!: string;

    @Prop({ type: String, maxlength: 1000 })
    details?: string;

    @Prop({ type: String, enum: REPORT_STATUSES, default: 'PENDING' })
    status!: string;

    @Prop({ type: String, required: true })
    idempotencyKey!: string;

    @Prop({ type: Date })
    resolvedAt?: Date;

    createdAt!: Date;
}

export const ReviewReportSchema = SchemaFactory.createForClass(ReviewReport);

// Mỗi người chỉ báo cáo một đánh giá một lần.
ReviewReportSchema.index({ reviewId: 1, reporterUserId: 1 }, { unique: true });
ReviewReportSchema.index({ status: 1, createdAt: -1, _id: -1 });
