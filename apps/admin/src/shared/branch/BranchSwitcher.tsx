import { Building2, ChevronDown } from "lucide-react";
import { ALL_BRANCHES, useBranch } from "./BranchContext";

export default function BranchSwitcher() {
  const branchCtx = useBranch();
  if (!branchCtx) return null;

  const {
    branches,
    selectedBranchId,
    setSelectedBranchId,
    activeBranch,
    isStaff,
  } = branchCtx;

  if (isStaff) {
    const label = activeBranch?.name || branches[0]?.name || "Chi nhánh trực quầy";
    return (
      <div
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium"
        title="Chi nhánh được phân công"
      >
        <Building2 size={14} className="text-amber-600 shrink-0" aria-hidden="true" />
        <span className="truncate max-w-[160px]">{label}</span>
      </div>
    );
  }

  if (branches.length === 0) return null;

  return (
    <div className="relative inline-flex items-center">
      <Building2
        size={14}
        className="pointer-events-none absolute left-2.5 text-emerald-600"
        aria-hidden="true"
      />
      <select
        aria-label="Chọn chi nhánh"
        value={selectedBranchId}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="appearance-none pl-8 pr-7 py-1.5 rounded-xl text-xs font-medium bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 cursor-pointer max-w-[200px] truncate"
      >
        <option value={ALL_BRANCHES}>Tất cả chi nhánh ({branches.length})</option>
        {branches.map((branch) => (
          <option key={branch.centerId} value={branch.centerId}>
            {branch.name}
          </option>
        ))}
      </select>
      <ChevronDown
        size={13}
        className="pointer-events-none absolute right-2 text-slate-500"
        aria-hidden="true"
      />
    </div>
  );
}
