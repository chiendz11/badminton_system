import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Header from "../../../shared/ui/Header.jsx";
import Footer from "../../../shared/ui/Footer.jsx";
import LoginRequired, { useLoginPrompt } from "../../../shared/ui/LoginRequired.jsx";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { apiErrorMessage, apiErrorStatus, newIdempotencyKey } from "../../../shared/api/errors.js";
import ModalConfirmation from "../../booking/ui/ModalConfirmation.jsx";
import { getAllCentersGQL } from "../../centers/api/center_service/grahql/center.api.js";
import { openPassConversation } from "../../social/api/social.js";
import {
  addInterest,
  cancelPassPost,
  getPassPost,
  listPassPosts,
  removeInterest,
  transferPassPost,
} from "../api/passPosts.js";
import PassCard from "../ui/PassCard.jsx";
import InterestedUsersModal from "../ui/InterestedUsersModal.jsx";
import CreatePassModal from "../ui/CreatePassModal.jsx";
import TransferConfirmModal from "../ui/TransferConfirmModal.jsx";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

const TABS = ["market", "mine"];

export default function PassMarket() {
  const navigate = useNavigate();
  const promptLogin = useLoginPrompt();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, loading: sessionLoading } = useContext(SessionContext) || {};
  const userId = user?.userId;

  const tab = TABS.includes(searchParams.get("tab")) ? searchParams.get("tab") : "market";
  const focusPostId = searchParams.get("postId");

  const [filterDate, setFilterDate] = useState("");
  const [filterCenter, setFilterCenter] = useState("");
  const [centers, setCenters] = useState([]);

  const [posts, setPosts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState("");
  const [focusedPost, setFocusedPost] = useState(null);

  const [busyPostId, setBusyPostId] = useState(null);
  const [notice, setNotice] = useState(null);

  // Seller management
  const [interestsFor, setInterestsFor] = useState(null);
  const [candidate, setCandidate] = useState(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState("");
  const transferKey = useRef(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [editTarget, setEditTarget] = useState(null);

  const requestSeq = useRef(0);

  useEffect(() => {
    let active = true;
    getAllCentersGQL()
      .then((data) => {
        if (active && Array.isArray(data)) setCenters(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fetchPage = useCallback(
    async (cursor) => {
      const seq = ++requestSeq.current;
      if (cursor) setLoadingMore(true);
      else {
        setLoading(true);
        setListError("");
      }
      try {
        const page = await listPassPosts({
          mine: tab === "mine",
          date: filterDate || undefined,
          centerId: filterCenter || undefined,
          cursor,
        });
        if (seq !== requestSeq.current) return;
        setPosts((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (error) {
        if (seq !== requestSeq.current) return;
        if (cursor) setNotice({ type: "error", text: apiErrorMessage(error) });
        else {
          setPosts([]);
          setNextCursor(null);
          setListError(apiErrorMessage(error, "Không tải được danh sách tin pass."));
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [tab, filterDate, filterCenter],
  );

  const needsLogin = tab === "mine" && !userId;

  // Wait for the session so viewerInterested reflects the signed-in user.
  useEffect(() => {
    if (sessionLoading || needsLogin) return;
    void fetchPage();
  }, [fetchPage, sessionLoading, needsLogin, userId]);

  // Deep link from a notification or the booking history: /pass-market?postId=...
  useEffect(() => {
    if (!focusPostId || sessionLoading) {
      setFocusedPost(null);
      return undefined;
    }
    let active = true;
    getPassPost(focusPostId)
      .then((post) => {
        if (!active) return;
        setFocusedPost(post);
        setTimeout(() => {
          document.getElementById(`pass-${post.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 0);
      })
      .catch((error) => {
        if (!active) return;
        setFocusedPost(null);
        // 400 = malformed id (the validator answers in English), 404 = gone.
        const status = apiErrorStatus(error);
        setNotice({
          type: "error",
          text:
            status === 400 || status === 404
              ? "Không tìm thấy tin pass."
              : apiErrorMessage(error, "Không tải được tin pass."),
        });
      });
    return () => {
      active = false;
    };
  }, [focusPostId, sessionLoading, userId]);

  const updatePost = useCallback((postId, patch) => {
    const apply = (post) =>
      post.id === postId ? { ...post, ...(typeof patch === "function" ? patch(post) : patch) } : post;
    setPosts((prev) => prev.map(apply));
    setFocusedPost((prev) => (prev ? apply(prev) : prev));
  }, []);

  const switchTab = (next) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    params.delete("postId");
    setSearchParams(params);
    setNotice(null);
  };

  const handleToggleInterest = async (post) => {
    if (!userId) return promptLogin();
    setBusyPostId(post.id);
    setNotice(null);
    try {
      if (post.viewerInterested) {
        await removeInterest(post.id);
        updatePost(post.id, (p) => ({
          viewerInterested: false,
          interestCount: Math.max(0, (p.interestCount ?? 1) - 1),
        }));
      } else {
        await addInterest(post.id);
        updatePost(post.id, (p) => ({
          viewerInterested: true,
          interestCount: (p.interestCount ?? 0) + 1,
        }));
      }
    } catch (error) {
      setNotice({ type: "error", text: apiErrorMessage(error) });
    } finally {
      setBusyPostId(null);
    }
  };

  const handleMessage = async (post) => {
    if (!userId) return promptLogin();
    setBusyPostId(post.id);
    setNotice(null);
    try {
      const conversation = await openPassConversation(post.id);
      navigate(`/messages/${conversation.id}`);
    } catch (error) {
      setNotice({ type: "error", text: apiErrorMessage(error, "Không mở được cuộc trò chuyện.") });
      setBusyPostId(null);
    }
  };

  const handleCancelAction = async (action) => {
    const target = cancelTarget;
    setCancelTarget(null);
    if (action !== "confirm" || !target) return;
    setBusyPostId(target.id);
    try {
      await cancelPassPost(target.id);
      updatePost(target.id, { status: "CANCELLED" });
      setNotice({ type: "success", text: "Đã gỡ tin pass." });
    } catch (error) {
      setNotice({ type: "error", text: apiErrorMessage(error) });
    } finally {
      setBusyPostId(null);
    }
  };

  const selectCandidate = (item) => {
    transferKey.current = newIdempotencyKey();
    setTransferError("");
    setCandidate(item);
  };

  const handleTransfer = async () => {
    if (!interestsFor || !candidate) return;
    setTransferBusy(true);
    setTransferError("");
    try {
      await transferPassPost(interestsFor.id, candidate.userId, transferKey.current);
      updatePost(interestsFor.id, { status: "SOLD" });
      setNotice({
        type: "success",
        text: `Đã chuyển sân thành công cho ${candidate.displayName || "người dùng"}.`,
      });
      setCandidate(null);
      setInterestsFor(null);
    } catch (error) {
      setTransferError(apiErrorMessage(error, "Chuyển sân thất bại, vui lòng thử lại."));
    } finally {
      setTransferBusy(false);
    }
  };

  const listed = focusedPost ? posts.filter((p) => p.id !== focusedPost.id) : posts;

  const renderCard = (post, highlighted = false) => {
    const isOwn = Boolean(userId) && post.sellerUserId === userId;
    return (
    <PassCard
      key={post.id}
      post={post}
      mode={highlighted && isOwn ? "mine" : tab}
      isOwn={isOwn}
      highlighted={highlighted}
      busy={busyPostId === post.id}
      onToggleInterest={handleToggleInterest}
      onMessage={handleMessage}
      onShowInterests={(p) => setInterestsFor(p)}
      onEdit={(p) => setEditTarget(p)}
      onCancel={(p) => setCancelTarget(p)}
    />
    );
  };

  return (
    <div className="flex flex-col min-h-screen bg-gray-50">
      <Header />

      <section className="relative bg-green-900 text-white pt-28 pb-14">
        <div className="container mx-auto px-4 text-center">
          <h1 className="text-3xl md:text-4xl font-bold mb-3">Chợ Pass Sân</h1>
          <p className="text-base md:text-lg text-gray-200 mb-5">
            Tìm sân giá tốt hoặc nhượng lại sân khi bận đột xuất
          </p>
          <button
            type="button"
            onClick={() => (userId ? navigate("/my-bookings?tab=history") : promptLogin())}
            className="bg-yellow-500 hover:bg-yellow-400 text-gray-900 font-bold py-3 px-6 rounded-full shadow-lg"
          >
            <AppIcon className="plus-circle mr-2" aria-hidden="true" />
            Đăng tin Pass từ lịch đặt của tôi
          </button>
        </div>
      </section>

      <div className="container mx-auto px-4 -mt-8 relative z-20">
        <div className="bg-white rounded-xl shadow-xl overflow-hidden border border-gray-100">
          <div className="flex border-b border-gray-200" role="tablist">
            {[
              ["market", "store", "Chợ Pass Sân"],
              ["mine", "user-tag", "Tin của tôi"],
            ].map(([key, icon, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => switchTab(key)}
                className={`flex-1 py-3 md:py-4 font-bold text-base md:text-lg flex items-center justify-center gap-2 ${
                  tab === key
                    ? "bg-white text-green-700 border-b-4 border-green-600"
                    : "bg-gray-50 text-gray-500 hover:bg-gray-100"
                }`}
              >
                <AppIcon className={`${icon}`} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          <div className="p-4 md:p-6 flex flex-col md:flex-row gap-4 md:items-end">
            <label className="flex-1 w-full">
              <span className="block text-xs font-bold text-gray-500 uppercase mb-1">Ngày chơi</span>
              <input
                type="date"
                className="w-full border border-gray-300 rounded-lg p-2.5"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
              />
            </label>
            <label className="flex-1 w-full">
              <span className="block text-xs font-bold text-gray-500 uppercase mb-1">Cơ sở</span>
              <select
                className="w-full border border-gray-300 rounded-lg p-2.5 bg-white"
                value={filterCenter}
                onChange={(e) => setFilterCenter(e.target.value)}
              >
                <option value="">Tất cả cơ sở</option>
                {centers.map((center) => (
                  <option key={center.centerId} value={center.centerId}>
                    {center.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                setFilterDate("");
                setFilterCenter("");
              }}
              className="text-gray-500 hover:text-red-500 px-4 py-2.5 rounded-lg border border-gray-200 text-sm"
            >
              <AppIcon className="eraser mr-1" aria-hidden="true" /> Xóa lọc
            </button>
          </div>
        </div>
      </div>

      <main className="container mx-auto px-4 py-8 flex-grow">
        {notice && (
          <div
            role={notice.type === "error" ? "alert" : "status"}
            className={`mb-6 rounded-lg p-3 text-sm flex justify-between gap-3 ${
              notice.type === "error"
                ? "bg-red-50 text-red-700 border border-red-100"
                : "bg-green-50 text-green-800 border border-green-100"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" aria-label="Đóng thông báo" onClick={() => setNotice(null)}>
              <AppIcon className="times" aria-hidden="true" />
            </button>
          </div>
        )}

        {focusedPost && (
          <section className="mb-8">
            <h2 className="text-lg font-bold text-gray-800 mb-3">Tin pass</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {renderCard(focusedPost, true)}
            </div>
          </section>
        )}

        {needsLogin ? (
          <LoginRequired message="Đăng nhập để xem và quản lý tin pass của bạn." />
        ) : (
          <>
            <h2 className="text-xl md:text-2xl font-bold text-gray-800 mb-6 flex items-center">
              <span className={`w-2 h-8 rounded mr-3 ${tab === "market" ? "bg-green-600" : "bg-blue-600"}`}></span>
              {tab === "market" ? "Tin đang rao" : "Danh sách tin của bạn"}
            </h2>

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy="true">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-64 bg-gray-200 rounded-xl animate-pulse"></div>
                ))}
              </div>
            ) : listError ? (
              <div role="alert" className="text-center py-16 bg-white rounded-xl border border-red-100">
                <p className="text-red-600 mb-4">{listError}</p>
                <button
                  type="button"
                  onClick={() => fetchPage()}
                  className="bg-green-600 hover:bg-green-700 text-white font-bold px-5 py-2 rounded-lg"
                >
                  Thử lại
                </button>
              </div>
            ) : listed.length === 0 ? (
              <div className="text-center py-20 bg-white rounded-xl border-2 border-dashed border-gray-200">
                <AppIcon className="inbox text-5xl text-gray-300 mb-4" aria-hidden="true" />
                <h3 className="text-lg font-bold text-gray-500">
                  {tab === "market" ? "Chưa có tin đăng nào phù hợp!" : "Bạn chưa đăng tin nào!"}
                </h3>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {listed.map((post) => renderCard(post))}
                </div>
                {nextCursor && (
                  <div className="text-center mt-8">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => fetchPage(nextCursor)}
                      className="px-6 py-2.5 rounded-full border border-green-600 text-green-700 font-semibold hover:bg-green-50 disabled:opacity-60"
                    >
                      {loadingMore ? "Đang tải..." : "Xem thêm"}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      <Footer />

      {interestsFor && !candidate && (
        <InterestedUsersModal
          post={interestsFor}
          onClose={() => setInterestsFor(null)}
          onSelect={selectCandidate}
        />
      )}

      {interestsFor && candidate && (
        <TransferConfirmModal
          candidate={candidate}
          busy={transferBusy}
          error={transferError}
          onCancel={() => setCandidate(null)}
          onConfirm={handleTransfer}
        />
      )}

      {editTarget && (
        <CreatePassModal
          post={editTarget}
          onClose={() => setEditTarget(null)}
          onUpdated={(updated) => {
            setEditTarget(null);
            updatePost(updated.id, updated);
            setNotice({ type: "success", text: "Đã cập nhật tin pass." });
          }}
        />
      )}

      {cancelTarget && (
        <ModalConfirmation
          title="Gỡ tin pass"
          message="Gỡ tin khỏi Chợ Pass? Những người đã quan tâm sẽ không thể nhắn tin tiếp về tin này."
          onAction={handleCancelAction}
        />
      )}
    </div>
  );
}
