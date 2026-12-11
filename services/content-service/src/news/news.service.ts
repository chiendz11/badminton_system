import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
    UnauthorizedException,
} from '@nestjs/common';
import type { Actor } from '@badminton/auth-contracts';

import {
    BOOKING_CORE_CLIENT,
    type BookingCoreClient,
} from '../clients/booking-core.client';
import { DuplicateRecordError } from '../common/duplicate-record.error';
import { newId } from '../common/ids';
import {
    decodeCursor,
    parseLimit,
    toPage,
    type Page,
} from '../common/pagination';
import {
    buildEvent,
    clip,
    type ContentEvent,
} from '../events/content-events';
import { OutboxService } from '../events/outbox.service';
import type { CreateNewsDto } from './dto/create-news.dto';
import type { ListNewsQuery } from './dto/list-news.query';
import type { PublishNewsDto } from './dto/publish-news.dto';
import type { UpdateNewsDto } from './dto/update-news.dto';
import { buildNewsFilter, type NewsViewer } from './news.filters';
import { NEWS_REPOSITORY, type NewsRepository } from './news.repository';
import {
    EDITABLE_BY_MANAGER,
    PUBLICATION_TRANSITIONS,
    type NewsRecord,
} from './news.types';

export interface NewsResponse {
    id: string;
    title: string;
    summary: string;
    body: string;
    imageFileId?: string;
    sourceUrl?: string;
    category?: string;
    status: NewsRecord['status'];
    centerId?: string;
    authorUserId: string;
    publicationReason?: string;
    createdAt: string;
    updatedAt: string;
    publishedAt?: string;
}

export function toNewsResponse(record: NewsRecord): NewsResponse {
    const out: NewsResponse = {
        id: record.id,
        title: record.title,
        summary: record.summary,
        body: record.body,
        status: record.status,
        authorUserId: record.authorUserId,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    };
    if (record.imageFileId) out.imageFileId = record.imageFileId;
    if (record.sourceUrl) out.sourceUrl = record.sourceUrl;
    if (record.category) out.category = record.category;
    if (record.centerId) out.centerId = record.centerId;
    if (record.publicationReason) out.publicationReason = record.publicationReason;
    if (record.publishedAt) out.publishedAt = record.publishedAt.toISOString();
    return out;
}

const hasKey = <T extends object>(object: T, key: keyof T) =>
    Object.prototype.hasOwnProperty.call(object, key) && object[key] !== undefined;

@Injectable()
export class NewsService {
    constructor(
        @Inject(NEWS_REPOSITORY) private readonly repository: NewsRepository,
        @Inject(BOOKING_CORE_CLIENT) private readonly booking: BookingCoreClient,
        @Inject(OutboxService) private readonly outbox: OutboxService,
    ) { }

    // ---------- đọc ----------

    async list(
        actor: Actor | undefined,
        query: ListNewsQuery,
    ): Promise<Page<NewsResponse>> {
        const limit = parseLimit(query.limit);
        const cursor = decodeCursor(query.cursor);
        const mine = query.mine === 'true';
        if (mine && !actor) {
            throw new UnauthorizedException('Cần đăng nhập để xem bài của bạn');
        }

        const viewer = await this.viewerFor(actor, query.centerId);
        const filter = buildNewsFilter({
            viewer,
            status: query.status,
            category: query.category,
            centerId: query.centerId,
            mine,
            cursor,
        });
        const rows = await this.repository.list(filter, limit + 1);
        const page = toPage(rows, limit, (row) => row.sortAt);
        return { items: page.items.map(toNewsResponse), nextCursor: page.nextCursor };
    }

    async findOne(actor: Actor | undefined, id: string): Promise<NewsResponse> {
        const record = await this.repository.findById(id);
        if (!record || !(await this.canView(actor, record))) {
            // Không phân biệt "không tồn tại" và "không được xem" để khỏi lộ bài nháp.
            throw new NotFoundException('Tin tức không tồn tại');
        }
        return toNewsResponse(record);
    }

    // ---------- ghi ----------

    async create(
        actor: Actor,
        dto: CreateNewsDto,
        key: string,
        correlationId: string,
    ): Promise<NewsResponse> {
        // Retry cùng Idempotency-Key của cùng tác giả => trả lại bài đã tạo, không tạo trùng, không phát lại event.
        const replay = await this.repository.findByAuthorAndKey(actor.userId, key);
        if (replay) return toNewsResponse(replay);

        const status = dto.status ?? 'DRAFT';

        if (actor.role === 'center_manager') {
            if (!dto.centerId) {
                throw new BadRequestException('center_manager phải chỉ định centerId');
            }
            await this.assertManages(actor, dto.centerId);
        } else if (dto.centerId) {
            await this.assertCenterExists(dto.centerId);
        }

        const now = new Date();
        const record: NewsRecord = {
            id: newId(),
            title: dto.title,
            summary: dto.summary,
            body: dto.body,
            imageFileId: dto.imageFileId,
            sourceUrl: dto.sourceUrl,
            category: dto.category || undefined,
            centerId: dto.centerId,
            status,
            idempotencyKey: key,
            authorUserId: actor.userId,
            authorRole: actor.role === 'center_manager' ? 'center_manager' : 'super_admin',
            createdAt: now,
            updatedAt: now,
            sortAt: now,
        };

        let saved: NewsRecord;
        try {
            saved = await this.repository.insert(record);
        } catch (error) {
            if (!(error instanceof DuplicateRecordError)) throw error;
            const raced = await this.repository.findByAuthorAndKey(actor.userId, key);
            if (!raced) throw error;
            return toNewsResponse(raced);
        }

        if (status === 'PENDING_REVIEW') {
            await this.outbox.enqueue(this.submittedEvent(saved, correlationId));
        }
        return toNewsResponse(saved);
    }

    async update(
        actor: Actor,
        id: string,
        dto: UpdateNewsDto,
        correlationId: string,
    ): Promise<NewsResponse> {
        const current = await this.repository.findById(id);
        if (!current) throw new NotFoundException('Tin tức không tồn tại');

        if (actor.role === 'center_manager') {
            if (current.authorUserId !== actor.userId) {
                throw new ForbiddenException('Bạn chỉ được sửa bài do mình tạo');
            }
            if (!EDITABLE_BY_MANAGER.includes(current.status)) {
                throw new ConflictException(
                    'Không thể sửa bài đã xuất bản hoặc đã lưu trữ',
                );
            }
            if (current.centerId) await this.assertManages(actor, current.centerId);
        } else if (dto.status !== undefined) {
            throw new BadRequestException(
                'super_admin đổi trạng thái qua PUT /content/news/{id}/publication',
            );
        }

        const patch: Partial<NewsRecord> = { updatedAt: new Date() };
        for (const key of [
            'title',
            'summary',
            'body',
            'imageFileId',
            'sourceUrl',
            'category',
        ] as const) {
            if (hasKey(dto, key)) (patch as Record<string, unknown>)[key] = dto[key];
        }
        const resubmitting =
            dto.status === 'PENDING_REVIEW' && current.status !== 'PENDING_REVIEW';
        if (dto.status) {
            patch.status = dto.status;
            if (resubmitting || dto.status === 'DRAFT') patch.publicationReason = undefined;
        }

        const allowedFrom =
            actor.role === 'center_manager' ? EDITABLE_BY_MANAGER : undefined;
        const saved = await this.repository.update(id, patch, allowedFrom);
        if (!saved) {
            throw new ConflictException('Bài viết vừa được thay đổi, vui lòng tải lại');
        }
        if (resubmitting) {
            await this.outbox.enqueue(this.submittedEvent(saved, correlationId));
        }
        return toNewsResponse(saved);
    }

    async publish(
        actor: Actor,
        id: string,
        dto: PublishNewsDto,
        correlationId: string,
    ): Promise<NewsResponse> {
        if (dto.status === 'REJECTED' && !dto.reason) {
            throw new BadRequestException('Từ chối bài viết phải kèm lý do');
        }
        const current = await this.repository.findById(id);
        if (!current) throw new NotFoundException('Tin tức không tồn tại');

        // PUT idempotent: lặp lại cùng trạng thái đích thì trả kết quả hiện tại, không phát event.
        if (current.status === dto.status) return toNewsResponse(current);

        const allowedFrom = PUBLICATION_TRANSITIONS[dto.status];
        if (!allowedFrom.includes(current.status)) {
            throw new ConflictException(
                `Không thể chuyển bài từ ${current.status} sang ${dto.status}`,
            );
        }

        const now = new Date();
        const patch: Partial<NewsRecord> = {
            status: dto.status,
            updatedAt: now,
            reviewedBy: actor.userId,
            reviewedAt: now,
            publicationReason: dto.reason,
        };
        if (dto.status === 'PUBLISHED') {
            patch.publishedAt = now;
            patch.sortAt = now;
        }
        const saved = await this.repository.update(id, patch, allowedFrom);
        if (!saved) {
            throw new ConflictException('Trạng thái bài viết vừa thay đổi, vui lòng tải lại');
        }

        if (saved.authorRole === 'center_manager') {
            await this.outbox.enqueue(
                buildEvent<Extract<ContentEvent, { type: 'content.news-publication-changed.v1' }>>(
                    'content.news-publication-changed.v1',
                    saved.id,
                    {
                        newsId: saved.id,
                        authorUserId: saved.authorUserId,
                        status: dto.status,
                        ...(dto.reason ? { reason: clip(dto.reason, 500) } : {}),
                    },
                    correlationId,
                ),
            );
        }
        return toNewsResponse(saved);
    }

    async remove(id: string): Promise<{ id: string; deleted: true }> {
        if (!(await this.repository.delete(id))) {
            throw new NotFoundException('Tin tức không tồn tại');
        }
        return { id, deleted: true };
    }

    // ---------- nội bộ ----------

    private submittedEvent(record: NewsRecord, correlationId: string) {
        return buildEvent<Extract<ContentEvent, { type: 'content.news-submitted.v1' }>>(
            'content.news-submitted.v1',
            record.id,
            {
                newsId: record.id,
                ...(record.centerId ? { centerId: record.centerId } : {}),
                authorUserId: record.authorUserId,
                title: clip(record.title, 200),
            },
            correlationId,
        );
    }

    /** 403 nếu actor không phải manager hợp lệ của sân; 404 nếu sân không tồn tại. */
    private async assertManages(actor: Actor, centerId: string): Promise<void> {
        let ownership;
        try {
            ownership = await this.booking.ownership(centerId, actor.userId);
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw new BadRequestException('Trung tâm không tồn tại');
            }
            throw error;
        }
        if (ownership.isManager !== true) {
            throw new ForbiddenException('Bạn không quản lý trung tâm này');
        }
    }

    private async assertCenterExists(centerId: string): Promise<void> {
        try {
            await this.booking.ownership(centerId);
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw new BadRequestException('Trung tâm không tồn tại');
            }
            throw error;
        }
    }

    private async viewerFor(
        actor: Actor | undefined,
        centerId?: string,
    ): Promise<NewsViewer> {
        if (actor?.role === 'super_admin') return { kind: 'admin', userId: actor.userId };
        if (actor?.role !== 'center_manager') return { kind: 'public' };

        let managedCenterId: string | undefined;
        if (centerId) {
            try {
                const ownership = await this.booking.ownership(centerId, actor.userId);
                if (ownership.isManager === true) managedCenterId = centerId;
            } catch {
                // Không xác minh được => giữ quyền hạn hẹp (chỉ bài công khai + bài của chính mình).
            }
        }
        return { kind: 'manager', userId: actor.userId, managedCenterId };
    }

    private async canView(actor: Actor | undefined, record: NewsRecord): Promise<boolean> {
        if (record.status === 'PUBLISHED') return true;
        if (!actor) return false;
        if (actor.role === 'super_admin') return true;
        if (actor.role !== 'center_manager') return false;
        if (record.authorUserId === actor.userId) return true;
        if (!record.centerId) return false;
        try {
            return (await this.booking.ownership(record.centerId, actor.userId)).isManager === true;
        } catch {
            return false;
        }
    }
}
