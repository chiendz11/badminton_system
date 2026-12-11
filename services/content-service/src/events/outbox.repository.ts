import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import type { ContentEvent } from './content-events';
import { OutboxEvent } from './outbox.schema';

export const OUTBOX_REPOSITORY = Symbol('OUTBOX_REPOSITORY');

export interface OutboxRow {
    id: string;
    type: string;
    event: ContentEvent;
    createdAt: Date;
    attempts: number;
}

export interface OutboxRepository {
    insert(event: ContentEvent): Promise<void>;
    /** Nhận 1 event chưa gửi và "khóa" trong leaseMs để replica khác không gửi trùng. */
    claimNext(now: Date, leaseMs: number): Promise<OutboxRow | null>;
    markPublished(id: string, at: Date): Promise<void>;
    markFailed(id: string, error: string): Promise<void>;
    countPending(): Promise<number>;
}

@Injectable()
export class MongooseOutboxRepository implements OutboxRepository {
    constructor(
        @InjectModel(OutboxEvent.name)
        private readonly model: Model<OutboxEvent>,
    ) { }

    async insert(event: ContentEvent): Promise<void> {
        await this.model.create({
            _id: event.id,
            type: event.type,
            event,
            createdAt: new Date(event.createdAt),
            attempts: 0,
        });
    }

    async claimNext(now: Date, leaseMs: number): Promise<OutboxRow | null> {
        const row = await this.model
            .findOneAndUpdate(
                {
                    publishedAt: null,
                    $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
                },
                {
                    $set: { lockedUntil: new Date(now.getTime() + leaseMs) },
                    $inc: { attempts: 1 },
                },
                { sort: { createdAt: 1 }, new: true },
            )
            .lean();
        return row
            ? {
                id: row._id,
                type: row.type,
                event: row.event as ContentEvent,
                createdAt: row.createdAt,
                attempts: row.attempts,
            }
            : null;
    }

    async markPublished(id: string, at: Date): Promise<void> {
        await this.model.updateOne(
            { _id: id },
            { $set: { publishedAt: at, lockedUntil: null } },
        );
    }

    async markFailed(id: string, error: string): Promise<void> {
        await this.model.updateOne(
            { _id: id },
            { $set: { lastError: error.slice(0, 300), lockedUntil: null } },
        );
    }

    countPending(): Promise<number> {
        return this.model.countDocuments({ publishedAt: null });
    }
}
