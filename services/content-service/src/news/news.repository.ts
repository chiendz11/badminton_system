import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { DuplicateRecordError, isMongoDuplicate } from '../common/duplicate-record.error';
import type { MongoFilter } from './news.filters';
import { News } from './schemas/news.schema';
import type { NewsRecord, NewsStatus } from './news.types';

export const NEWS_REPOSITORY = Symbol('NEWS_REPOSITORY');

export interface NewsRepository {
    insert(record: NewsRecord): Promise<NewsRecord>;
    findById(id: string): Promise<NewsRecord | null>;
    findByAuthorAndKey(authorUserId: string, idempotencyKey: string): Promise<NewsRecord | null>;
    /** Sắp xếp (sortAt desc, id desc); trả tối đa `limit` bản ghi. */
    list(filter: MongoFilter, limit: number): Promise<NewsRecord[]>;
    /**
     * Cập nhật nguyên tử: chỉ áp dụng khi trạng thái hiện tại thuộc `fromStatuses`
     * (nếu có). Trả null nếu không tìm thấy hoặc trạng thái đã đổi.
     */
    update(
        id: string,
        patch: Partial<NewsRecord>,
        fromStatuses?: readonly NewsStatus[],
    ): Promise<NewsRecord | null>;
    delete(id: string): Promise<boolean>;
}

function toRecord(doc: any): NewsRecord {
    const { _id, ...rest } = doc;
    return { id: _id, ...rest } as NewsRecord;
}

function toDocument(patch: Partial<NewsRecord>) {
    const { id, ...rest } = patch;
    return id === undefined ? rest : { _id: id, ...rest };
}

@Injectable()
export class MongooseNewsRepository implements NewsRepository {
    constructor(@InjectModel(News.name) private readonly model: Model<News>) { }

    async insert(record: NewsRecord): Promise<NewsRecord> {
        try {
            const created = await this.model.create(toDocument(record));
            return toRecord(created.toObject());
        } catch (error) {
            if (isMongoDuplicate(error)) throw new DuplicateRecordError();
            throw error;
        }
    }

    async findByAuthorAndKey(authorUserId: string, idempotencyKey: string): Promise<NewsRecord | null> {
        const doc = await this.model.findOne({ authorUserId, idempotencyKey }).lean();
        return doc ? toRecord(doc) : null;
    }

    async findById(id: string): Promise<NewsRecord | null> {
        const doc = await this.model.findById(id).lean();
        return doc ? toRecord(doc) : null;
    }

    async list(filter: MongoFilter, limit: number): Promise<NewsRecord[]> {
        const docs = await this.model
            .find(filter)
            .sort({ sortAt: -1, _id: -1 })
            .limit(limit)
            .lean();
        return docs.map(toRecord);
    }

    async update(
        id: string,
        patch: Partial<NewsRecord>,
        fromStatuses?: readonly NewsStatus[],
    ): Promise<NewsRecord | null> {
        const { id: _ignored, ...fields } = patch;
        const unset: Record<string, ''> = {};
        const set: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(fields)) {
            if (value === undefined) unset[key] = '';
            else set[key] = value;
        }
        const doc = await this.model
            .findOneAndUpdate(
                { _id: id, ...(fromStatuses ? { status: { $in: fromStatuses } } : {}) },
                {
                    ...(Object.keys(set).length ? { $set: set } : {}),
                    ...(Object.keys(unset).length ? { $unset: unset } : {}),
                },
                { new: true, runValidators: true },
            )
            .lean();
        return doc ? toRecord(doc) : null;
    }

    async delete(id: string): Promise<boolean> {
        const result = await this.model.deleteOne({ _id: id });
        return result.deletedCount === 1;
    }
}
