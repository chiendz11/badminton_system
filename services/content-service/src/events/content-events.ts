import { newId } from '../common/ids';

export type ContentEventType =
    | 'content.news-submitted.v1'
    | 'content.news-publication-changed.v1'
    | 'content.review-created.v1'
    | 'content.review-reported.v1'
    | 'content.review-moderated.v1';

export interface DomainEvent<T extends ContentEventType = ContentEventType, P = unknown> {
    id: string;
    type: T;
    aggregateId: string;
    createdAt: string;
    schemaVersion: 1;
    producer: 'content-service';
    correlationId: string;
    payload: P;
}

export interface NewsSubmittedPayload {
    newsId: string;
    centerId?: string;
    authorUserId: string;
    title: string;
}
export interface NewsPublicationChangedPayload {
    newsId: string;
    authorUserId: string;
    status: 'PUBLISHED' | 'REJECTED' | 'ARCHIVED';
    reason?: string;
}
export interface ReviewCreatedPayload {
    reviewId: string;
    centerId: string;
    managerId: string;
    authorUserId: string;
    score: number;
}
export interface ReviewReportedPayload {
    reviewId: string;
    centerId: string;
    reporterUserId: string;
    reason: string;
}
export interface ReviewModeratedPayload {
    reviewId: string;
    centerId: string;
    reporterUserId?: string;
    authorUserId: string;
    status: 'PUBLISHED' | 'HIDDEN';
    reason: string;
}

export type ContentEvent =
    | DomainEvent<'content.news-submitted.v1', NewsSubmittedPayload>
    | DomainEvent<'content.news-publication-changed.v1', NewsPublicationChangedPayload>
    | DomainEvent<'content.review-created.v1', ReviewCreatedPayload>
    | DomainEvent<'content.review-reported.v1', ReviewReportedPayload>
    | DomainEvent<'content.review-moderated.v1', ReviewModeratedPayload>;

/** Cắt chuỗi theo giới hạn trong domain-event.schema.json (không để event bị từ chối). */
export function clip(value: string, max: number): string {
    const text = value.trim();
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function buildEvent<E extends ContentEvent>(
    type: E['type'],
    aggregateId: string,
    payload: E['payload'],
    correlationId: string,
): E {
    return {
        id: newId(),
        type,
        aggregateId,
        createdAt: new Date().toISOString(),
        schemaVersion: 1,
        producer: 'content-service',
        correlationId: clip(correlationId || newId(), 128),
        payload,
    } as E;
}
