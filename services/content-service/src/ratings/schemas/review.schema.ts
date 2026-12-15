import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';

import { newId } from '../../common/ids';
import { REVIEW_STATUSES } from '../review.types';

@Schema({ timestamps: true, collection: 'reviews', versionKey: false })
export class Review {
    @Prop({ type: String, default: newId })
    _id!: string;

    @Prop({ type: String, required: true })
    bookingId!: string;

    /** UUID khớp Center.id của booking-core. */
    @Prop({ type: String, required: true })
    centerId!: string;

    @Prop({ type: String, required: true })
    userId!: string;

    @Prop({ type: Number, required: true, min: 1, max: 5 })
    stars!: number;

    @Prop({ type: String, default: '', maxlength: 2000 })
    comment!: string;

    @Prop({ type: String, enum: REVIEW_STATUSES, default: 'PUBLISHED' })
    status!: string;

    @Prop({ type: String })
    managerReply?: string;

    @Prop({ type: String })
    repliedBy?: string;

    @Prop({ type: Date })
    repliedAt?: Date;

    @Prop({ type: String, required: true })
    idempotencyKey!: string;

    @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
    moderationHistory!: unknown[];

    createdAt!: Date;
    updatedAt!: Date;
}

export const ReviewSchema = SchemaFactory.createForClass(Review);

// Chống đánh giá trùng: mỗi booking (đã được Booking Core xác minh) chỉ một đánh giá.
ReviewSchema.index({ bookingId: 1 }, { unique: true });
ReviewSchema.index({ userId: 1, centerId: 1 });
ReviewSchema.index({ centerId: 1, status: 1, createdAt: -1, _id: -1 });
ReviewSchema.index({ status: 1, createdAt: -1, _id: -1 });
