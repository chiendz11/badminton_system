import http from "../../../shared/api/http.js";
import { newIdempotencyKey } from "../../../shared/api/errors.js";

export type SocialSessionHostType = "CENTER" | "PLAYER";
export type SocialSessionPaymentMode = "PREPAID_QR" | "PAY_AT_COURT";
export type SocialSessionStatus =
  | "OPEN"
  | "FULL"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";
export type SocialParticipantGender = "MALE" | "FEMALE";
export type SocialParticipantStatus =
  | "PENDING_PAYMENT"
  | "CONFIRMED"
  | "CHECKED_IN"
  | "CANCELLED"
  | "NO_SHOW";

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
  gender: SocialParticipantGender;
  spotsCount: number;
  totalFee: number;
  status: SocialParticipantStatus;
  paymentStatus: "UNPAID" | "PAID";
  paymentExpiresAt: string | null;
  paymentConfirmedAt: string | null;
  checkedInAt: string | null;
  cancelledAt: string | null;
  lateCancel: boolean;
  note: string | null;
  createdAt: string;
  reputation: UserReputationSummary;
}

export interface SocialSessionItem {
  id: string;
  hostType: SocialSessionHostType;
  hostUserId: string;
  hostDisplayName: string;
  hostReputation: UserReputationSummary;
  centerId: string;
  centerName: string;
  centerAddress: string;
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
  freeCancelBeforeHours: number;
  status: SocialSessionStatus;
  participantCount: number;
  myParticipant: {
    id: string;
    status: SocialParticipantStatus;
    paymentStatus: "UNPAID" | "PAID";
    spotsCount: number;
    totalFee: number;
    paymentExpiresAt: string | null;
  } | null;
  createdAt: string;
}

export interface SocialSessionDetail extends SocialSessionItem {
  description: string | null;
  courtBlockIds: string[];
  bookingId: string | null;
  canManage: boolean;
  paymentQr: {
    bankCode: string | null;
    accountNumber: string | null;
    accountName: string | null;
    imageUrl: string | null;
  } | null;
  participants: SocialSessionParticipantItem[];
}

export async function listSocialSessions(params?: {
  area?: string;
  date?: string;
  skillLevel?: string;
  mine?: "host" | "joined";
  hasAvailableSpots?: "true" | "false";
}): Promise<SocialSessionItem[]> {
  const { data } = await http.get<{ items?: SocialSessionItem[] }>(
    "/api/booking/social-sessions",
    {
      params,
      ...(params?.mine ? {} : { skipAuth: true }),
    } as Record<string, unknown>,
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function getSocialSessionDetail(
  sessionId: string,
): Promise<SocialSessionDetail> {
  const { data } = await http.get<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}`,
  );
  return data;
}

export async function createPlayerSocialSession(payload: {
  bookingId: string;
  title: string;
  description?: string;
  skillLevel?: "ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
  maxPlayers: number;
  feeMale: number;
  feeFemale: number;
  paymentMode: SocialSessionPaymentMode;
  freeCancelBeforeHours?: number;
  hostQrBankCode?: string;
  hostQrAccountNumber?: string;
  hostQrAccountName?: string;
  hostQrImageUrl?: string;
}): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    "/api/booking/social-sessions",
    { hostType: "PLAYER", ...payload },
  );
  return data;
}

export async function joinSocialSession(
  sessionId: string,
  payload: {
    gender: SocialParticipantGender;
    spotsCount: number;
    phone?: string;
    note?: string;
  },
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/join`,
    payload,
  );
  return data;
}

export async function cancelSocialParticipation(
  sessionId: string,
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/cancel-participation`,
  );
  return data;
}

export async function confirmSocialParticipantPayment(
  sessionId: string,
  participantId: string,
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/confirm-payment`,
  );
  return data;
}

export async function checkInSocialParticipant(
  sessionId: string,
  participantId: string,
  markPaid?: boolean,
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/check-in`,
    { markPaid },
  );
  return data;
}

export async function markSocialParticipantNoShow(
  sessionId: string,
  participantId: string,
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/no-show`,
  );
  return data;
}

export async function completeSocialSession(
  sessionId: string,
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/complete`,
  );
  return data;
}

export async function cancelSocialSession(
  sessionId: string,
): Promise<SocialSessionDetail> {
  const { data } = await http.post<SocialSessionDetail>(
    `/api/booking/social-sessions/${encodeURIComponent(sessionId)}/cancel`,
  );
  return data;
}

export async function openSocialSessionGroupChat(
  sessionId: string,
): Promise<{ id: string }> {
  const { data } = await http.post<{ id: string }>(
    "/api/social/conversations",
    { type: "SOCIAL_SESSION", sessionId },
    { headers: { "Idempotency-Key": newIdempotencyKey() } },
  );
  return data;
}
