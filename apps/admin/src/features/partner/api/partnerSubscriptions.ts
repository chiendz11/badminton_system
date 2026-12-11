import axiosInstance from "../../../shared/api/http.js";

export type PartnerApplicationStatus = "PENDING_REVIEW" | "APPROVED" | "REJECTED";
export type PartnerApplicationType = "NEW_PARTNER" | "ADD_BRANCH";
export type SubscriptionBillingCycle = "TRIAL" | "MONTHLY" | "QUARTERLY" | "YEARLY";
export type CenterSubscriptionStatus =
  | "TRIAL"
  | "PENDING_PAYMENT"
  | "ACTIVE"
  | "PAST_DUE"
  | "SUSPENDED";

export interface PartnerApplicationItem {
  id: string;
  type: PartnerApplicationType;
  status: PartnerApplicationStatus;
  applicantUserId: string | null;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  centerName: string;
  address: string;
  totalCourts: number;
  documentFileIds: string[];
  requestedPlanCode: string | null;
  notes: string;
  createdCenterId: string | null;
  provisionedUserId: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface SubscriptionPlanItem {
  id: string;
  code: string;
  name: string;
  description: string;
  billingCycle: SubscriptionBillingCycle;
  priceVnd: number;
  durationDays: number;
  maxCourts: number | null;
  isActive: boolean;
}

export interface SubscriptionInvoiceItem {
  id: string;
  subscriptionId: string;
  centerId: string;
  planId: string;
  amount: number;
  currency: string;
  status: "PENDING" | "PAID" | "EXPIRED" | "FAILED";
  providerOrderCode: number;
  checkoutUrl: string | null;
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
  plan?: SubscriptionPlanItem;
}

export interface CenterSubscriptionItem {
  id: string;
  centerId: string;
  planId: string;
  status: CenterSubscriptionStatus;
  startsAt: string;
  endsAt: string;
  graceEndsAt: string;
  autoHiddenAt: string | null;
  plan: SubscriptionPlanItem;
  center?: {
    id: string;
    name: string;
    address: string;
    phone: string;
    managerId: string;
    isActive: boolean;
  };
  invoices?: SubscriptionInvoiceItem[];
}

export interface ApprovePartnerResult {
  application: PartnerApplicationItem;
  center: { id: string; name: string; isActive: boolean };
  subscription: CenterSubscriptionItem;
  credentials: {
    userId: string;
    email: string;
    temporaryPassword: string | null;
    mustChangePassword: boolean;
  } | null;
}

export async function listPartnerApplications(params?: {
  status?: PartnerApplicationStatus;
  type?: PartnerApplicationType;
  search?: string;
}): Promise<{ items: PartnerApplicationItem[]; total: number }> {
  const { data } = await axiosInstance.get<{
    items: PartnerApplicationItem[];
    total: number;
  }>("/api/booking/partner-applications", {
    params: {
      ...(params?.status ? { status: params.status } : {}),
      ...(params?.type ? { type: params.type } : {}),
      ...(params?.search ? { search: params.search } : {}),
      limit: 100,
    },
  });
  return data;
}

export async function listMyBranchApplications(): Promise<PartnerApplicationItem[]> {
  const { data } = await axiosInstance.get<{ items: PartnerApplicationItem[] }>(
    "/api/booking/partner-applications/mine",
  );
  return data.items ?? [];
}

export async function submitBranchApplication(input: {
  centerName: string;
  address: string;
  applicantPhone: string;
  totalCourts: number;
  requestedPlanCode?: string;
  notes?: string;
}): Promise<PartnerApplicationItem> {
  const { data } = await axiosInstance.post<PartnerApplicationItem>(
    "/api/booking/partner-applications/branch",
    input,
  );
  return data;
}

export async function approvePartnerApplication(
  id: string,
  payload: {
    planCode?: string;
    initialStatus?: "TRIAL" | "PENDING_PAYMENT";
    trialDays?: number;
    reviewNote?: string;
  },
): Promise<ApprovePartnerResult> {
  const { data } = await axiosInstance.post<ApprovePartnerResult>(
    `/api/booking/partner-applications/${id}/approve`,
    payload,
  );
  return data;
}

export async function rejectPartnerApplication(
  id: string,
  reviewNote: string,
): Promise<PartnerApplicationItem> {
  const { data } = await axiosInstance.post<PartnerApplicationItem>(
    `/api/booking/partner-applications/${id}/reject`,
    { reviewNote },
  );
  return data;
}

export async function listSubscriptionPlans(
  includeInactive = false,
): Promise<SubscriptionPlanItem[]> {
  const { data } = await axiosInstance.get<{ items: SubscriptionPlanItem[] }>(
    "/api/booking/subscription-plans",
    {
      params: includeInactive ? { includeInactive: "true" } : undefined,
    },
  );
  return data.items ?? [];
}

export async function createSubscriptionPlan(input: {
  code: string;
  name: string;
  description?: string;
  billingCycle: SubscriptionBillingCycle;
  priceVnd: number;
  durationDays: number;
  maxCourts?: number | null;
  isActive?: boolean;
}): Promise<SubscriptionPlanItem> {
  const { data } = await axiosInstance.post<SubscriptionPlanItem>(
    "/api/booking/subscription-plans",
    input,
  );
  return data;
}

export async function updateSubscriptionPlan(
  id: string,
  patch: Partial<{
    name: string;
    description: string;
    priceVnd: number;
    durationDays: number;
    maxCourts: number | null;
    isActive: boolean;
  }>,
): Promise<SubscriptionPlanItem> {
  const { data } = await axiosInstance.patch<SubscriptionPlanItem>(
    `/api/booking/subscription-plans/${id}`,
    patch,
  );
  return data;
}

export async function listAllCenterSubscriptions(status?: CenterSubscriptionStatus): Promise<{
  items: CenterSubscriptionItem[];
  total: number;
}> {
  const { data } = await axiosInstance.get<{
    items: CenterSubscriptionItem[];
    total: number;
  }>("/api/booking/subscriptions", {
    params: { ...(status ? { status } : {}), limit: 100 },
  });
  return data;
}

export async function getCenterSubscription(centerId: string): Promise<{
  center: { id: string; name: string; isActive: boolean };
  subscription: CenterSubscriptionItem | null;
  invoices: SubscriptionInvoiceItem[];
  publishReadiness: { ok: boolean; reasons: string[] };
}> {
  const { data } = await axiosInstance.get(
    `/api/booking/centers/${centerId}/subscription`,
  );
  return data;
}

export async function checkoutCenterSubscription(
  centerId: string,
  input: { planId?: string; planCode?: string },
): Promise<{
  invoice: SubscriptionInvoiceItem;
  checkoutUrl: string | null;
  expiresAt: string;
}> {
  const key =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `sub-${crypto.randomUUID()}`
      : `sub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const { data } = await axiosInstance.post(
    `/api/booking/centers/${centerId}/subscription/checkout`,
    input,
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

export async function publishCenter(centerId: string): Promise<{
  id: string;
  name: string;
  isActive: boolean;
  published: boolean;
}> {
  const { data } = await axiosInstance.post(
    `/api/booking/centers/${centerId}/publish`,
    {},
  );
  return data;
}
