import {
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
    UnauthorizedException,
} from '@nestjs/common';
import {
    configuredM2m,
    createM2mTokenClient,
    M2M_AUDIENCES,
    M2M_SCOPES,
} from '@badminton/auth-contracts';

export const BOOKING_CORE_CLIENT = Symbol('BOOKING_CORE_CLIENT');

export interface CenterOwnership {
    centerId: string;
    /** null khi trung tâm do nền tảng quản lý (chưa gán manager hợp lệ). */
    managerId: string | null;
    isManager?: boolean;
}

/** Một booking như Booking Core trả cho chủ booking (GET /api/v1/bookings/:id). */
export interface UserBooking {
    id: string;
    centerId: string;
    userId: string;
    status: string;
    paymentStatus?: string;
    startsAt?: string;
    endsAt?: string;
}

/** Cổng giao tiếp với Booking Core; test thay bằng bản giả. */
export interface BookingCoreClient {
    /** 404 => NotFoundException; lỗi hạ tầng => ServiceUnavailableException. */
    ownership(centerId: string, managerId?: string): Promise<CenterOwnership>;
    /**
     * Lấy đúng một booking **bằng chính token của người dùng** nên Booking Core tự bảo đảm
     * chỉ chủ booking đọc được. Trả null nếu không tồn tại hoặc không thuộc người dùng.
     */
    userBooking(bookingId: string, bearerToken: string): Promise<UserBooking | null>;
}

const SCOPES = M2M_SCOPES.bookingOwnershipRead;
const TIMEOUT_MS = 3000;

@Injectable()
export class HttpBookingCoreClient implements BookingCoreClient {
    private readonly baseUrl = (
        process.env.BOOKING_CORE_URL || 'http://localhost:3000'
    ).replace(/\/+$/, '');
    private token?: () => Promise<string>;

    private getToken(): Promise<string> {
        if (!this.token) {
            const credentials = configuredM2m(process.env);
            if (!credentials) {
                throw new ServiceUnavailableException(
                    'Chưa cấu hình service credential để xác minh với Booking Core',
                );
            }
            this.token = createM2mTokenClient(
                credentials,
                M2M_AUDIENCES.booking,
                SCOPES,
            );
        }
        return this.token();
    }

    private async get<T>(path: string, query: Record<string, string>): Promise<T> {
        let response: Response;
        try {
            const url = new URL(`/internal/booking/${path}`, this.baseUrl);
            for (const [key, value] of Object.entries(query)) {
                url.searchParams.set(key, value);
            }
            response = await fetch(url, {
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${await this.getToken()}`,
                },
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            if (error instanceof ServiceUnavailableException) throw error;
            throw new ServiceUnavailableException('Booking Core không sẵn sàng');
        }
        if (response.status === 404) {
            throw new NotFoundException('Không tìm thấy trung tâm');
        }
        if (!response.ok) {
            throw new ServiceUnavailableException('Không thể xác minh với Booking Core');
        }
        return (await response.json()) as T;
    }

    ownership(centerId: string, managerId?: string): Promise<CenterOwnership> {
        return this.get<CenterOwnership>(
            `centers/${centerId}/ownership`,
            managerId ? { managerId } : {},
        );
    }

    async userBooking(bookingId: string, bearerToken: string): Promise<UserBooking | null> {
        let response: Response;
        try {
            response = await fetch(new URL(`/api/v1/bookings/${encodeURIComponent(bookingId)}`, this.baseUrl), {
                headers: { Accept: 'application/json', Authorization: `Bearer ${bearerToken}` },
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch {
            throw new ServiceUnavailableException('Booking Core không sẵn sàng');
        }
        // 403: booking của người khác; 404: không tồn tại => cùng một kết quả để không lộ thông tin.
        if (response.status === 404 || response.status === 403) return null;
        if (response.status === 401) throw new UnauthorizedException('Phiên đăng nhập không còn hợp lệ');
        if (!response.ok) throw new ServiceUnavailableException('Không thể xác minh với Booking Core');
        const body = (await response.json()) as Partial<UserBooking>;
        if (
            typeof body.id !== 'string' ||
            typeof body.centerId !== 'string' ||
            typeof body.userId !== 'string' ||
            typeof body.status !== 'string'
        ) {
            throw new ServiceUnavailableException('Booking Core trả dữ liệu không hợp lệ');
        }
        return {
            id: body.id,
            centerId: body.centerId,
            userId: body.userId,
            status: body.status,
            ...(typeof body.paymentStatus === 'string' ? { paymentStatus: body.paymentStatus } : {}),
            ...(typeof body.startsAt === 'string' ? { startsAt: body.startsAt } : {}),
            ...(typeof body.endsAt === 'string' ? { endsAt: body.endsAt } : {}),
        };
    }
}
