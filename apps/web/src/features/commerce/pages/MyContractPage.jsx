import { useContext, useEffect, useState } from "react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { commerceApi } from "../../../shared/api/commerce.js";

export default function MyContractPage() {
  const { user } = useContext(SessionContext) || {};
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const res = await commerceApi.listContracts(
          user?.centerId ? { centerId: user.centerId } : {},
        );
        if (active) {
          setContracts(res.data?.items || res.data || []);
        }
      } catch (err) {
        if (active) {
          setError(
            err?.response?.data?.message ||
              "Không tải được thông tin hợp đồng.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [user?.centerId]);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-4">
      <h1 className="text-2xl font-bold">Hợp đồng B2B SaaS của cơ sở</h1>
      {loading && <p className="text-sm text-gray-500">Đang tải hợp đồng...</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!loading && !error && contracts.length === 0 && (
        <p className="text-sm text-gray-600">
          Chưa có hợp đồng nào được gán cho cơ sở của bạn.
        </p>
      )}
      <div className="grid gap-4">
        {contracts.map((c) => (
          <div
            key={c.id}
            className="border rounded-lg p-4 bg-white shadow-sm space-y-1"
          >
            <div className="flex justify-between items-center">
              <span className="font-semibold">Gói: {c.packageType}</span>
              <span className="px-2.5 py-0.5 rounded text-xs font-semibold bg-emerald-100 text-emerald-800">
                {c.status}
              </span>
            </div>
            <div className="text-sm text-gray-600">Cơ sở: {c.centerId}</div>
            <div className="text-sm text-gray-600">
              Quản lý phụ trách: {c.managerId || "-"}
            </div>
            <div className="text-sm text-gray-600">
              Phí hàng tháng:{" "}
              {Number(c.monthlyFee || 0).toLocaleString("vi-VN")} đ
            </div>
            <div className="text-sm text-gray-600">
              Thời hạn hiệu lực: {c.startDate || "-"} → {c.endDate || "-"}
            </div>
            {c.statusNote && (
              <div className="text-sm text-gray-500">
                Ghi chú: {c.statusNote}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}