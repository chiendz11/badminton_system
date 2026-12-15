import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { SessionContext } from "../session/SessionContext.jsx";
import { ROLES } from "../constants/roles.js";
import http from "../api/http.js";

interface MyCentersResponse {
  role: string;
  staffCenterId: string | null;
  managedCenterIds: string[];
}

const GET_CENTERS_SUMMARY_QUERY = `
  query GetCentersForBranchSwitcher {
    centers {
      centerId
      name
    }
  }
`;

async function fetchMyCentersFromApi(): Promise<MyCentersResponse | null> {
  try {
    const res = await http.get<MyCentersResponse>("/api/identity/centers/mine");
    return res.data ?? null;
  } catch {
    return null;
  }
}

async function fetchAllCenterSummaries(): Promise<
  Array<{ centerId?: unknown; name?: unknown }>
> {
  try {
    const res = await http.post<{
      data?: { centers?: Array<{ centerId?: unknown; name?: unknown }> };
    }>("/graphql", { query: GET_CENTERS_SUMMARY_QUERY });
    const list = res.data?.data?.centers;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export interface BranchOption {
  centerId: string;
  name: string;
}

export interface BranchContextValue {
  branches: BranchOption[];
  selectedBranchId: string;
  setSelectedBranchId: (branchId: string) => void;
  activeBranch: BranchOption | null;
  loading: boolean;
  isStaff: boolean;
}

const STORAGE_KEY = "badminton_admin_selected_branch";
export const ALL_BRANCHES = "ALL";

export const BranchContext = createContext<BranchContextValue | null>(null);

interface AdminProfile {
  userId: string;
  role: string;
  mustChangePassword?: boolean;
  staffCenterId?: string | null;
}

export function BranchProvider({ children }: { children: ReactNode }) {
  const session = useContext(SessionContext) as {
    admin?: AdminProfile | null;
  } | null;
  const admin = session?.admin ?? null;
  const isStaff = admin?.role === ROLES.STAFF;
  const queryEnabled = Boolean(admin && !admin.mustChangePassword);

  const [selectedBranchId, setSelectedBranchState] = useState<string>(() => {
    if (isStaff && admin?.staffCenterId) return admin.staffCenterId;
    try {
      return sessionStorage.getItem(STORAGE_KEY) || ALL_BRANCHES;
    } catch {
      return ALL_BRANCHES;
    }
  });

  const centersQuery = useQuery({
    queryKey: ["admin", "branches", admin?.userId, admin?.role],
    enabled: queryEnabled,
    retry: false,
    queryFn: async (): Promise<BranchOption[]> => {
      const [mine, rawCenters] = await Promise.all([
        fetchMyCentersFromApi(),
        fetchAllCenterSummaries(),
      ]);
      const mapped: BranchOption[] = rawCenters
        .filter(
          (c): c is BranchOption =>
            typeof c?.centerId === "string" && typeof c?.name === "string",
        )
        .map((c) => ({
          centerId: c.centerId,
          name: c.name,
        }));

      if (admin?.role === ROLES.STAFF) {
        const staffId = mine?.staffCenterId ?? admin.staffCenterId ?? null;
        if (!staffId) return [];
        const match = mapped.find((c) => c.centerId === staffId);
        return match ? [match] : [{ centerId: staffId, name: "Cơ sở được phân công" }];
      }

      if (
        admin?.role === ROLES.CENTER_MANAGER &&
        Array.isArray(mine?.managedCenterIds)
      ) {
        const byId = new Map(mapped.map((c) => [c.centerId, c]));
        for (const id of mine.managedCenterIds) {
          if (!byId.has(id)) {
            byId.set(id, { centerId: id, name: `Chi nhánh ${id.slice(0, 6)}` });
          }
        }
        return mine.managedCenterIds.map((id) => byId.get(id)!);
      }

      return mapped;
    },
  });

  const branches = useMemo(() => centersQuery.data ?? [], [centersQuery.data]);

  useEffect(() => {
    if (!admin) return;
    if (isStaff) {
      const staffId = branches[0]?.centerId || admin.staffCenterId || "";
      if (staffId && selectedBranchId !== staffId) {
        setSelectedBranchState(staffId);
      }
      return;
    }
    if (
      selectedBranchId !== ALL_BRANCHES &&
      branches.length > 0 &&
      !branches.some((b) => b.centerId === selectedBranchId)
    ) {
      setSelectedBranchState(ALL_BRANCHES);
    }
  }, [admin, branches, isStaff, selectedBranchId]);

  const setSelectedBranchId = useCallback(
    (nextId: string) => {
      if (isStaff) return;
      setSelectedBranchState(nextId);
      try {
        sessionStorage.setItem(STORAGE_KEY, nextId);
      } catch {
        // ignore storage restrictions
      }
    },
    [isStaff],
  );

  const activeBranch = useMemo(
    () => branches.find((b) => b.centerId === selectedBranchId) ?? null,
    [branches, selectedBranchId],
  );

  const value = useMemo<BranchContextValue>(
    () => ({
      branches,
      selectedBranchId,
      setSelectedBranchId,
      activeBranch,
      loading: centersQuery.isLoading,
      isStaff,
    }),
    [
      branches,
      selectedBranchId,
      setSelectedBranchId,
      activeBranch,
      centersQuery.isLoading,
      isStaff,
    ],
  );

  return (
    <BranchContext.Provider value={value}>{children}</BranchContext.Provider>
  );
}

export function useBranch() {
  return useContext(BranchContext);
}
