import http from "../../../shared/api/http.js";

export interface PublicSubscriptionPlan {
  id: string;
  code: string;
  name: string;
  description: string;
  billingCycle: "TRIAL" | "MONTHLY" | "QUARTERLY" | "YEARLY";
  priceVnd: number;
  durationDays: number;
  maxCourts: number | null;
  isActive: boolean;
}

export interface SubmitPartnerApplicationInput {
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  centerName: string;
  address: string;
  totalCourts: number;
  requestedPlanCode?: string;
  notes?: string;
}

export interface SubmittedPartnerApplication {
  id: string;
  status: string;
  centerName: string;
  requestedPlanCode: string | null;
  createdAt: string;
}

export async function fetchPublicSubscriptionPlans(): Promise<
  PublicSubscriptionPlan[]
> {
  const { data } = await http.get<{ items?: PublicSubscriptionPlan[] }>(
    "/api/booking/subscription-plans",
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function submitPartnerApplication(
  payload: SubmitPartnerApplicationInput,
): Promise<SubmittedPartnerApplication> {
  const { data } = await http.post<SubmittedPartnerApplication>(
    "/api/booking/partner-applications",
    payload,
  );
  return data;
}
