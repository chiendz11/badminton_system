import {
    ArgumentsHost,
    Catch,
    ExceptionFilter,
    HttpException,
    HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import type { RequestWithId } from './request-with-id';

/** HTTP 500 không bao giờ trả stacktrace, URI Mongo hay chi tiết nội bộ. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
    catch(exception: unknown, host: ArgumentsHost) {
        const http = host.switchToHttp();
        const response = http.getResponse<Response>();
        const request = http.getRequest<RequestWithId>();

        if (exception instanceof HttpException) {
            const status = exception.getStatus();
            const body = exception.getResponse();
            return response
                .status(status)
                .json(
                    typeof body === 'string'
                        ? { statusCode: status, message: body }
                        : body,
                );
        }

        const maybeStatus = (exception as { status?: number })?.status;
        if (maybeStatus === 413 || maybeStatus === 400) {
            // body-parser: payload quá lớn hoặc JSON hỏng
            return response.status(maybeStatus).json({
                statusCode: maybeStatus,
                message:
                    maybeStatus === 413
                        ? 'Nội dung yêu cầu quá lớn'
                        : 'JSON không hợp lệ',
            });
        }

        console.error(
            JSON.stringify({
                level: 'error',
                service: 'content-service',
                event: 'unhandled_exception',
                requestId: request.requestId,
                name: (exception as Error)?.name,
            }),
        );
        return response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
            statusCode: 500,
            message: 'Lỗi hệ thống, vui lòng thử lại sau',
            requestId: request.requestId,
        });
    }
}
