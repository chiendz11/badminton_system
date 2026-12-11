import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';

@Schema({ collection: 'content_outbox', versionKey: false })
export class OutboxEvent {
    @Prop({ type: String })
    _id!: string;

    @Prop({ type: String, required: true })
    type!: string;

    @Prop({ type: MongooseSchema.Types.Mixed, required: true })
    event!: unknown;

    @Prop({ type: Date, required: true })
    createdAt!: Date;

    @Prop({ type: Date, default: null })
    publishedAt?: Date | null;

    @Prop({ type: Date, default: null })
    lockedUntil?: Date | null;

    @Prop({ type: Number, default: 0 })
    attempts!: number;

    @Prop({ type: String })
    lastError?: string;
}

export const OutboxEventSchema = SchemaFactory.createForClass(OutboxEvent);
OutboxEventSchema.index({ publishedAt: 1, lockedUntil: 1, createdAt: 1 });
