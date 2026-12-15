import http from "../../../shared/api/http.js";

export type AdCampaignPlacement =
  | "HOME_BANNER"
  | "TOURNAMENT_SPOTLIGHT"
  | "CENTER_FEATURED";

export interface ActiveAdCampaign {
  id: string;
  partnerName: string;
  title: string;
  summary: string;
  imageUrl: string | null;
  targetUrl: string | null;
  placement: AdCampaignPlacement;
  startsAt: string;
  endsAt: string;
  center?: { id: string; name: string; address: string } | null;
}

export interface CenterReviewItem {
  id: string;
  bookingId: string;
  centerId: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  managerReply: string | null;
  repliedAt: string | null;
  createdAt: string;
}

export interface CenterReviewsSummary {
  centerId: string;
  averageRating: number;
  totalReviews: number;
  items: CenterReviewItem[];
}

export type DisputeCategory =
  | "QR_NOT_APPROVED"
  | "DOUBLE_BOOKING"
  | "PASS_SCAM"
  | "COURT_QUALITY"
  | "OTHER";

export async function fetchActiveAdCampaigns(
  placement?: AdCampaignPlacement,
): Promise<ActiveAdCampaign[]> {
  const { data } = await http.get<{ items?: ActiveAdCampaign[] }>(
    "/api/booking/ad-campaigns/active",
    {
      params: placement ? { placement } : undefined,
      skipAuth: true,
    } as Record<string, unknown>,
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function fetchCenterReviews(
  centerId: string,
): Promise<CenterReviewsSummary> {
  const { data } = await http.get<CenterReviewsSummary>(
    `/api/booking/centers/${centerId}/reviews`,
    { skipAuth: true } as Record<string, unknown>,
  );
  return data;
}

export async function submitBookingReview(
  centerId: string,
  bookingId: string,
  payload: { rating: number; comment?: string },
): Promise<CenterReviewItem> {
  const key =
    globalThis.crypto?.randomUUID?.() ??
    `web-rev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const { data } = await http.post<CenterReviewItem>(
    `/api/content/centers/${encodeURIComponent(centerId)}/reviews`,
    {
      bookingId,
      stars: payload.rating,
      comment: payload.comment?.trim() || "",
    },
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

export async function submitDispute(payload: {
  category: DisputeCategory;
  description: string;
  bookingId?: string;
  centerId?: string;
}): Promise<{ id: string; status: string }> {
  const { data } = await http.post<{ id: string; status: string }>(
    "/api/booking/disputes",
    payload,
  );
  return data;
}
