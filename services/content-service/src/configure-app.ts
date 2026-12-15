import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

import { AllExceptionsFilter } from './common/http/all-exceptions.filter';

export const DEFAULT_JSON_LIMIT = '64kb';

/** Dùng chung cho main.ts và test để test chạy đúng cấu hình hardening thật. */
export function configureApp(app: NestExpressApplication): void {
    app.disable('x-powered-by');
    app.use(helmet());
    app.useBodyParser('json', {
        limit: process.env.JSON_BODY_LIMIT || DEFAULT_JSON_LIMIT,
    });
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            transform: true,
            forbidNonWhitelisted: true,
        }),
    );
}
