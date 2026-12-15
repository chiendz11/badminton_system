import axiosInstance from "../../../shared/api/http.js";

export type SocialSessionHostType = "CENTER" | "PLAYER";
export type SocialSessionPaymentMode = "PREPAID_QR" | "PAY_AT_COURT";
export type SocialSessionStatus =
  | "OPEN"
  | "FULL"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";

export interface UserReputationSummary {
  userId: string;
  completedCount: number;
  checkedInCount: number;
  noShowCount: number;
  lateCancelCount: number;
  hostedCompletedCount: number;
}

export interface SocialSessionParticipantItem {
  id: string;
  sessionId: string;
  userId: string;
  displayName: string;
  phone: string | null;
  gender: "MALE" | "FEMALE";
  spotsCount: number;
  totalFee: number;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CHECKED_IN" | "CANCELLED" | "NO_SHOW";
  paymentStatus: "UNPAID" | "PAID";
  paymentExpiresAt: string | null;
  checkedInAt: string | null;
  lateCancel: boolean;
  reputation: UserReputationSummary;
}

export interface AdminSocialSessionItem {
  id: string;
  hostType: SocialSessionHostType;
  hostUserId: string;
  hostDisplayName: string;
  centerId: string;
  centerName: string;
  courtNames: string[];
  startsAt: string;
  endsAt: string;
  title: string;
  skillLevel: string;
  maxPlayers: number;
  reservedSpots: number;
  availableSpots: number;
  feeMale: number;
  feeFemale: number;
  paymentMode: SocialSessionPaymentMode;
  status: SocialSessionStatus;
  participantCount: number;
}

export interface AdminSocialSessionDetail extends AdminSocialSessionItem {
  description: string | null;
  canManage: boolean;
  participants: SocialSessionParticipantItem[];
}

export interface CenterCourtOption {
  courtId: string;
  name: string;
  isActive: boolean;
}

const CENTER_COURTS_QUERY = `
  query GetCenterCourts($centerId: ID!) {
    center(centerId: $centerId) {
      centerId
      name
      courts {
        courtId
        name
        isActive
      }
    }
  }
`;

export async function fetchCenterCourtsForSocial(
  centerId: string,
): Promise<CenterCourtOption[]> {
  const { data } = await axiosInstance.post<{
    data?: { center?: { courts?: CenterCourtOption[] } };
  }>("/graphql", {
    query: CENTER_COURTS_QUERY,
    variables: { centerId },
  });
  return (data?.data?.center?.courts ?? []).filter((c) => c.isActive !== false);
}

export async function listCenterSocialSessions(
  centerId: string,
): Promise<AdminSocialSessionItem[]> {
  const { data } = await axiosInstance.get<{ items?: AdminSocialSessionItem[] }>(
    "/api/booking/social-sessions",
    { params: { centerId } },
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function getAdminSocialSessionDetail(
  sessionId: string,
): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.get<AdminSocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}`,
  );
  return data;
}

export async function createCenterSocialSession(payload: {
  centerId: string;
  courtIds: string[];
  date: string;
  startMinute: number;
  endMinute: number;
  title: string;
  description?: string;
  skillLevel: "ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
  maxPlayers: number;
  feeMale: number;
  feeFemale: number;
  paymentMode: SocialSessionPaymentMode;
}): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.post<AdminSocialSessionDetail>(
    "/api/booking/social-sessions",
    { hostType: "CENTER", ...payload },
  );
  return data;
}

export async function confirmParticipantPayment(
  sessionId: string,
  participantId: string,
): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.post<AdminSocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/confirm-payment`,
  );
  return data;
}

export async function checkInParticipant(
  sessionId: string,
  participantId: string,
  markPaid: boolean,
): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.post<AdminSocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/check-in`,
    { markPaid },
  );
  return data;
}

export async function markParticipantNoShow(
  sessionId: string,
  participantId: string,
): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.post<AdminSocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/no-show`,
  );
  return data;
}

export async function completeAdminSocialSession(
  sessionId: string,
): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.post<AdminSocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/complete`,
  );
  return data;
}

export async function cancelAdminSocialSession(
  sessionId: string,
): Promise<AdminSocialSessionDetail> {
  const { data } = await axiosInstance.post<AdminSocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/cancel`,
  );
  return data;
}
