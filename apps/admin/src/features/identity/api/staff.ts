import http from "../../../shared/api/http.js";

export interface MyCentersResponse {
  role: "staff" | "center_manager" | "super_admin";
  managedCenterIds: string[];
  staffCenterId: string | null;
}

export interface StaffMember {
  userId: string;
  email: string;
  name: string;
  phone: string | null;
  role: "staff";
  isActive: boolean;
  isVerified: boolean;
  mustChangePassword?: boolean;
  staffCenterId?: string | null;
  version: number;
  authVersion: number;
}

export interface StaffListResponse {
  items: StaffMember[];
  total: number;
}

export interface CreateStaffPayload {
  email: string;
  name: string;
  phone?: string | null;
  password: string;
  centerId: string;
}

export interface UpdateStaffPayload {
  name?: string;
  phone?: string | null;
  isActive?: boolean;
  reason?: string;
}

export async function fetchMyCenters(): Promise<MyCentersResponse> {
  const { data } = await http.get<MyCentersResponse>("/api/identity/centers/mine");
  return data;
}

export async function listStaff(params: {
  centerId?: string;
  isActive?: boolean;
  search?: string;
  offset?: number;
  limit?: number;
} = {}): Promise<StaffListResponse> {
  const query: Record<string, string | number> = {};
  if (params.centerId && params.centerId !== "ALL") query.centerId = params.centerId;
  if (params.isActive !== undefined) query.isActive = String(params.isActive);
  if (params.search?.trim()) query.search = params.search.trim();
  if (params.offset !== undefined) query.offset = params.offset;
  if (params.limit !== undefined) query.limit = params.limit;
  const { data } = await http.get<StaffListResponse>("/api/identity/staff", {
    params: query,
  });
  return data;
}

export async function createStaff(
  payload: CreateStaffPayload,
): Promise<{ staff: StaffMember }> {
  const { data } = await http.post<{ staff: StaffMember }>(
    "/api/identity/staff",
    payload,
  );
  return data;
}

export async function updateStaff(
  userId: string,
  payload: UpdateStaffPayload,
): Promise<{ staff: StaffMember }> {
  const { data } = await http.patch<{ staff: StaffMember }>(
    `/api/identity/staff/${encodeURIComponent(userId)}`,
    payload,
  );
  return data;
}
