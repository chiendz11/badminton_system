import axiosInstance from "../../../shared/api/http.js";

export type AdCampaignPlacement =
  | "HOME_BANNER"
  | "TOURNAMENT_SPOTLIGHT"
  | "CENTER_FEATURED";
export type AdCampaignPaymentStatus = "PENDING" | "PAID" | "CANCELLED";
export type DisputeCategory =
  | "QR_NOT_APPROVED"
  | "DOUBLE_BOOKING"
  | "PASS_SCAM"
  | "COURT_QUALITY"
  | "OTHER";
export type DisputeStatus = "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";
export type DisputeActionTaken =
  | "NONE"
  | "WARN_CENTER"
  | "SUSPEND_CENTER"
  | "WARN_USER";

export interface AdCampaignItem {
  id: string;
  partnerName: string;
  partnerContact: string;
  centerId: string | null;
  title: string;
  summary: string;
  imageUrl: string | null;
  targetUrl: string | null;
  placement: AdCampaignPlacement;
  startsAt: string;
  endsAt: string;
  feeAmount: number;
  paymentStatus: AdCampaignPaymentStatus;
  paidAt: string | null;
  isActive: boolean;
  center?: { id: string; name: string } | null;
}

export interface B2bRevenueResponse {
  summary: {
    subscriptionRevenueVnd: number;
    adCampaignRevenueVnd: number;
    totalB2bRevenueVnd: number;
    paidInvoicesCount: number;
    paidCampaignsCount: number;
    activeSubscriptionsCount: number;
  };
  monthlyBreakdown: Array<{
    month: string;
    subscriptionRevenueVnd: number;
    adCampaignRevenueVnd: number;
    totalRevenueVnd: number;
  }>;
  recentTransactions: Array<{
    id: string;
    source: "SUBSCRIPTION" | "AD_CAMPAIGN";
    label: string;
    amount: number;
    occurredAt: string;
  }>;
}

export interface DisputeItem {
  id: string;
  reporterUserId: string;
  reporterName: string;
  centerId: string | null;
  bookingId: string | null;
  category: DisputeCategory;
  description: string;
  status: DisputeStatus;
  actionTaken: DisputeActionTaken;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  center?: { id: string; name: string; isActive: boolean } | null;
}

export async function getB2bRevenue(): Promise<B2bRevenueResponse> {
  const { data } = await axiosInstance.get<B2bRevenueResponse>(
    "/api/booking/revenue/b2b",
  );
  return data;
}

export async function listAdCampaigns(): Promise<{
  items: AdCampaignItem[];
  total: number;
}> {
  const { data } = await axiosInstance.get<{
    items: AdCampaignItem[];
    total: number;
  }>("/api/booking/ad-campaigns", { params: { limit: 100 } });
  return data;
}

export async function createAdCampaign(input: {
  partnerName: string;
  partnerContact?: string;
  contentNewsId?: string;
  title: string;
  summary?: string;
  targetUrl?: string;
  placement: AdCampaignPlacement;
  startsAt: string;
  endsAt: string;
  feeAmount: number;
  paymentStatus?: AdCampaignPaymentStatus;
}): Promise<AdCampaignItem> {
  const { data } = await axiosInstance.post<AdCampaignItem>(
    "/api/booking/ad-campaigns",
    input,
  );
  return data;
}

export async function updateAdCampaign(
  id: string,
  patch: Partial<{
    paymentStatus: AdCampaignPaymentStatus;
    isActive: boolean;
  }>,
): Promise<AdCampaignItem> {
  const { data } = await axiosInstance.patch<AdCampaignItem>(
    `/api/booking/ad-campaigns/${id}`,
    patch,
  );
  return data;
}

export async function listDisputes(
  status?: DisputeStatus,
): Promise<{ items: DisputeItem[]; total: number }> {
  const { data } = await axiosInstance.get<{
    items: DisputeItem[];
    total: number;
  }>("/api/booking/disputes", {
    params: { ...(status ? { status } : {}), limit: 100 },
  });
  return data;
}

export async function resolveDispute(
  id: string,
  payload: {
    status: "UNDER_REVIEW" | "RESOLVED" | "REJECTED";
    actionTaken: DisputeActionTaken;
    resolutionNote: string;
  },
): Promise<DisputeItem> {
  const { data } = await axiosInstance.post<DisputeItem>(
    `/api/booking/disputes/${id}/resolve`,
    payload,
  );
  return data;
}
