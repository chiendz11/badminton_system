import {
    CanActivate,
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';

import { AuthRequest } from './auth.types';
import { verifyActor } from './verify-actor';

/**
 * Endpoint công khai nhưng nhận diện người gọi nếu có Bearer token.
 * Không có token => ẩn danh; token sai/hết hạn => 401 (không âm thầm hạ quyền).
 */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<AuthRequest>();
        const header = request.headers.authorization;
        if (!header) return true;
        if (!header.startsWith('Bearer ')) {
            throw new UnauthorizedException('Token không hợp lệ');
        }
        request.actor = await verifyActor(header.slice(7));
        return true;
    }
}
