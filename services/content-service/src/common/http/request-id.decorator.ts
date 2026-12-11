import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { RequestWithId } from './request-with-id';

import { newId } from '../ids';

export const RequestId = createParamDecorator(
    (_data: unknown, context: ExecutionContext): string =>
        context.switchToHttp().getRequest<RequestWithId>().requestId ?? newId(),
);
