import {
    BadRequestException,
    createParamDecorator,
    ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

/** Header `Idempotency-Key` bắt buộc theo contract (8–128 ký tự A-Za-z0-9_-). */
export const IdempotencyKey = createParamDecorator(
    (_data: unknown, context: ExecutionContext): string => {
        const request = context.switchToHttp().getRequest<Request>();
        const value = request.header('idempotency-key');
        if (!value || !KEY_RE.test(value)) {
            throw new BadRequestException(
                'Header Idempotency-Key là bắt buộc (8–128 ký tự: chữ, số, _ hoặc -)',
            );
        }
        return value;
    },
);
