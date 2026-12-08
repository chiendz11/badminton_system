import {
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  type M2mCredentials,
} from "@badminton/auth-contracts";
import {
  DependencyUnavailableError,
  type CenterDirectory,
  type CenterOwnership,
} from "./directories";

/**
 * Calls the implemented Booking Core internal endpoints
 * `GET /internal/booking/centers/{centerId}/ownership` and `/customers`
 * (contracts/booking/openapi.json) with an M2M token for badminton-booking-core-api.
 */
export class BookingCoreCenterDirectory implements CenterDirectory {
  readonly configured = true;
  private readonly token: () => Promise<string>;

  constructor(
    private readonly origin: string,
    credentials: M2mCredentials,
    private readonly transport: typeof fetch = fetch,
  ) {
    this.token = createM2mTokenClient(
      credentials,
      M2M_AUDIENCES.booking,
      [M2M_SCOPES.bookingOwnershipRead, M2M_SCOPES.bookingCustomersRead].join(" "),
      transport,
    );
  }

  private async get(path: string, query: Record<string, string>) {
    let token: string;
    try {
      token = await this.token();
    } catch {
      throw new DependencyUnavailableError("Không lấy được service token từ Identity");
    }
    const url = new URL(path, this.origin);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    let response: Response;
    try {
      response = await this.transport(url.href, {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      throw new DependencyUnavailableError("Booking Core không phản hồi");
    }
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new DependencyUnavailableError(`Booking Core trả ${response.status}`);
    }
    return (await response.json()) as Record<string, unknown>;
  }

  async ownership(centerId: string, managerId?: string): Promise<CenterOwnership | null> {
    const body = await this.get(
      `/internal/booking/centers/${encodeURIComponent(centerId)}/ownership`,
      managerId ? { managerId } : {},
    );
    if (!body) return null;
    if (body.centerId !== centerId || typeof body.isActive !== "boolean")
      throw new DependencyUnavailableError("Booking Core trả dữ liệu ownership không hợp lệ");
    return {
      centerId,
      managerId: typeof body.managerId === "string" ? body.managerId : null,
      isActive: body.isActive,
      isManager: typeof body.isManager === "boolean" ? body.isManager : undefined,
    };
  }

  async customersOn(centerId: string, date: string): Promise<string[] | null> {
    const body = await this.get(
      `/internal/booking/centers/${encodeURIComponent(centerId)}/customers`,
      { date },
    );
    if (!body) return null;
    if (!Array.isArray(body.userIds) || body.userIds.some((id) => typeof id !== "string"))
      throw new DependencyUnavailableError("Booking Core trả danh sách khách không hợp lệ");
    return body.userIds as string[];
  }
}
