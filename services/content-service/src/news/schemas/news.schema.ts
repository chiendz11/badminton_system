import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { newId } from '../../common/ids';
import { NEWS_STATUSES } from '../news.types';

export type NewsDocument = HydratedDocument<News>;

@Schema({ timestamps: true, collection: 'news', versionKey: false })
export class News {
    // UUID dạng chuỗi (contract: format uuid) thay cho ObjectId.
    @Prop({ type: String, default: newId })
    _id!: string;

    @Prop({ type: String, required: true, trim: true, maxlength: 250 })
    title!: string;

    @Prop({ type: String, required: true, trim: true, maxlength: 2000 })
    summary!: string;

    @Prop({ type: String, default: '', maxlength: 20000 })
    body!: string;

    @Prop({ type: String })
    imageFileId?: string;

    @Prop({ type: String })
    sourceUrl?: string;

    @Prop({ type: String, maxlength: 100 })
    category?: string;

    @Prop({ type: String })
    centerId?: string;

    @Prop({ type: String, enum: NEWS_STATUSES, default: 'DRAFT', index: true })
    status!: string;

    @Prop({ type: String })
    idempotencyKey?: string;

    @Prop({ type: String, required: true })
    authorUserId!: string;

    @Prop({ type: String, enum: ['center_manager', 'super_admin'], required: true })
    authorRole!: string;

    @Prop({ type: Date })
    publishedAt?: Date;

    @Prop({ type: Date, required: true })
    sortAt!: Date;

    @Prop({ type: String })
    publicationReason?: string;

    @Prop({ type: String })
    reviewedBy?: string;

    @Prop({ type: Date })
    reviewedAt?: Date;

    createdAt!: Date;
    updatedAt!: Date;
}

export const NewsSchema = SchemaFactory.createForClass(News);

NewsSchema.index({ status: 1, sortAt: -1, _id: -1 });
NewsSchema.index({ centerId: 1, status: 1, sortAt: -1 });
NewsSchema.index({ authorUserId: 1, sortAt: -1 });
// Cùng tác giả + cùng Idempotency-Key => cùng một bài (retry không tạo trùng).
NewsSchema.index(
    { authorUserId: 1, idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
