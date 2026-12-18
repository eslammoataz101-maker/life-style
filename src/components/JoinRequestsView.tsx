import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flag,
  MessageCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  flagStaleJoinRequestsForRetention,
  getJoinRequestsStatusCounts,
  interpolateJoinReplyTemplate,
  listAssignableStaffForLeads,
  listJoinRequestsPaginated,
  markJoinRequestConverted,
  searchJoinRequestsGlobal,
  updateJoinRequestAsStaff,
  type JoinRequestStatusCounts,
  type JoinRequestStatusFilter,
} from '../services/joinRequestsService';
import { MemberModal, type MemberModalPrefill } from './MemberModal';
import { resolveSystemSettings, type SystemSettings, type UserAccount } from '../types/auth';
import {
  JOIN_REQUEST_AGE_GROUP_LABELS_AR,
  JOIN_REQUEST_GENDER_LABELS_AR,
  JOIN_REQUEST_GOAL_LABELS_AR,
  JOIN_REQUEST_STATUS_LABELS_AR,
  JOIN_REQUEST_TIME_LABELS_AR,
  JOIN_REQUEST_VALIDATION_LIMITS,
  type JoinRequestRecord,
  type JoinRequestStatus,
} from '../types/gym';
import {
  buildWhatsAppUrl,
  formatCairoDateTime,
  toWesternDigits,
} from '../utils/validation';

interface JoinRequestsViewProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
  onDataChanged?: () => void;
}

const STATUS_TABS: { id: JoinRequestStatusFilter; label: string }[] = [
  { id: 'all', label: 'الكل' },
  { id: 'new', label: 'جديد' },
  { id: 'contacted', label: 'تم التواصل' },
  { id: 'converted', label: 'تم التحويل' },
  { id: 'rejected', label: 'مرفوض' },
  { id: 'archived', label: 'مؤرشف' },
  { id: 'flagged', label: 'مقترح للأرشفة' },
];

const STATUS_BADGE_CLASSES: Record<JoinRequestStatus, string> = {
  new: 'border-[#C9A84C]/60 bg-[#C9A84C]/15 text-[#C9A84C]',
  contacted: 'border-sky-700/60 bg-sky-950/40 text-sky-300',
  converted: 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300',
  rejected: 'border-[#A52A2A]/70 bg-[#A52A2A]/20 text-red-300',
  archived: 'border-zinc-700 bg-zinc-900 text-zinc-400',
};

export const JoinRequestsView: React.FC<JoinRequestsViewProps> = ({
  currentUser,
  settings,
  onDataChanged,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const resolvedSettings = useMemo(() => resolveSystemSettings(settings), [settings]);

  // List & filter states
  const [statusFilter, setStatusFilter] = useState<JoinRequestStatusFilter>('new');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [items, setItems] = useState<JoinRequestRecord[]>([]);
  const [counts, setCounts] = useState<JoinRequestStatusCounts>({
    all: 0,
    new: 0,
    contacted: 0,
    converted: 0,
    rejected: 0,
    archived: 0,
    flagged: 0,
  });
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Staff assignment choices
  const [staffOptions, setStaffOptions] = useState<
    Pick<UserAccount, 'uid' | 'fullName' | 'role'>[]
  >([]);

  // Selected request detail states
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRequest = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId]
  );

  const [editStatus, setEditStatus] = useState<Exclude<JoinRequestStatus, 'converted'>>('new');
  const [editAssignedUid, setEditAssignedUid] = useState('');
  const [editStaffNotes, setEditStaffNotes] = useState('');
  const [editStatusReason, setEditStatusReason] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [copiedPhone, setCopiedPhone] = useState(false);

  const [saving, setSaving] = useState(false);
  const [convertingRequest, setConvertingRequest] = useState<JoinRequestRecord | null>(null);
  const [topNotice, setTopNotice] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    try {
      const nextCounts = await getJoinRequestsStatusCounts(currentUser);
      setCounts(nextCounts);
    } catch {
      // Keep previous counts cleanly when offline
    }
  }, [currentUser]);

  const loadInitialList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (activeSearchQuery.trim()) {
        const searchResults = await searchJoinRequestsGlobal(
          currentUser,
          activeSearchQuery,
          statusFilter
        );
        setItems(searchResults);
        setCursor(null);
        setHasMore(false);
        setFromCache(false);
      } else {
        const res = await listJoinRequestsPaginated(currentUser, {
          statusFilter,
          pageSize: 20,
          cursor: null,
        });
        setItems(res.items);
        setCursor(res.lastDoc);
        setHasMore(res.hasMore);
        setFromCache(res.fromCache);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'تعذر تحميل طلبات الانضمام حالياً.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [activeSearchQuery, currentUser, statusFilter]);

  useEffect(() => {
    void loadCounts();
    void loadInitialList();
  }, [loadCounts, loadInitialList]);

  const retentionSweepRanRef = useRef(false);
  useEffect(() => {
    if (!isAdmin || retentionSweepRanRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    retentionSweepRanRef.current = true;

    const days = resolvedSettings.joinFormRetentionDays;
    void flagStaleJoinRequestsForRetention(currentUser, days)
      .then((res) => {
        if (res.flaggedCount > 0) {
          setTopNotice(
            `تنبيه الاحتفاظ (${days} يوماً): تم تمييز ${res.flaggedCount} طلب أقدم من ${res.cutoffDateKey} للمراجعة والأرشفة الإدارية (لا يتم حذف الطلبات بصمت).`
          );
          void loadCounts();
          void loadInitialList();
        }
      })
      .catch(() => {
        // Non-blocking background check; never interrupts reception workflow
      });
  }, [isAdmin, currentUser, resolvedSettings.joinFormRetentionDays, loadCounts, loadInitialList]);

  useEffect(() => {
    let mounted = true;
    void listAssignableStaffForLeads(currentUser)
      .then((list) => {
        if (mounted) setStaffOptions(list);
      })
      .catch(() => {
        if (mounted) {
          setStaffOptions([
            {
              uid: currentUser.uid,
              fullName: currentUser.fullName,
              role: currentUser.role,
            },
          ]);
        }
      });
    return () => {
      mounted = false;
    };
  }, [currentUser]);

  // Sync detail form fields whenever selectedRequest changes
  useEffect(() => {
    if (!selectedRequest) return;
    const safeEditStatus: Exclude<JoinRequestStatus, 'converted'> =
      selectedRequest.status === 'converted' ? 'contacted' : selectedRequest.status;
    setEditStatus(safeEditStatus);
    setEditAssignedUid(selectedRequest.assignedStaffUid || '');
    setEditStaffNotes(selectedRequest.staffNotes || '');
    setEditStatusReason(selectedRequest.statusReason || '');
    setWaMessage(
      interpolateJoinReplyTemplate(
        resolvedSettings.whatsappTemplateJoinReply,
        selectedRequest,
        resolvedSettings.gymName
      )
    );
    setSaveError(null);
    setSaveMessage(null);
    setCopiedPhone(false);
  }, [selectedRequest, resolvedSettings.gymName, resolvedSettings.whatsappTemplateJoinReply]);

  const handleLoadMore = async () => {
    if (!cursor || loadingMore || activeSearchQuery.trim()) return;
    setLoadingMore(true);
    try {
      const res = await listJoinRequestsPaginated(currentUser, {
        statusFilter,
        pageSize: 20,
        cursor,
      });
      setItems((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        return [...prev, ...res.items.filter((i) => !existingIds.has(i.id))];
      });
      setCursor(res.lastDoc);
      setHasMore(res.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل المزيد من الطلبات.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSelectedId(null);
    setActiveSearchQuery(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveSearchQuery('');
    setSelectedId(null);
  };

  const handleCopyPhone = async (phoneValue: string) => {
    try {
      await navigator.clipboard.writeText(phoneValue);
      setCopiedPhone(true);
      window.setTimeout(() => setCopiedPhone(false), 1800);
    } catch {
      // Ignore clipboard failures cleanly
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest || saving) return;

    setSaveError(null);
    setSaveMessage(null);

    const matchedStaff = staffOptions.find((s) => s.uid === editAssignedUid);
    const assignedStaffName =
      matchedStaff?.fullName ||
      (editAssignedUid === currentUser.uid ? currentUser.fullName : selectedRequest.assignedStaffName);

    setSaving(true);
    try {
      const res = await updateJoinRequestAsStaff(currentUser, selectedRequest, {
        status: editStatus,
        assignedStaffUid: editAssignedUid,
        assignedStaffName: editAssignedUid ? assignedStaffName : '',
        staffNotes: editStaffNotes,
        statusReason: editStatusReason,
      });

      setSaveMessage(
        res.queuedOffline
          ? 'تم حفظ التعديلات محلياً وستتم مزامنتها فور عودة الاتصال.'
          : 'تم تحديث بيانات طلب الانضمام بنجاح.'
      );
      await Promise.all([loadCounts(), loadInitialList()]);
      onDataChanged?.();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    } finally {
      setSaving(false);
    }
  };

  const isReadOnlyRecord =
    selectedRequest?.status === 'archived' || selectedRequest?.status === 'converted';

  const conversionPrefill = useMemo<MemberModalPrefill | null>(() => {
    if (!convertingRequest) return null;
    const notesParts = [
      convertingRequest.notes ? `ملاحظات المتقدم: ${convertingRequest.notes}` : '',
      `الوقت المفضل من طلب الانضمام: ${JOIN_REQUEST_TIME_LABELS_AR[convertingRequest.preferredTime]}`,
      convertingRequest.birthYear > 0
        ? `سنة الميلاد المسجلة: ${convertingRequest.birthYear}`
        : convertingRequest.ageGroup
          ? `الفئة العمرية: ${JOIN_REQUEST_AGE_GROUP_LABELS_AR[convertingRequest.ageGroup]}`
          : '',
    ].filter(Boolean);

    return {
      fullName: convertingRequest.fullName,
      phone: convertingRequest.phone,
      gender: convertingRequest.gender || 'unspecified',
      goal: JOIN_REQUEST_GOAL_LABELS_AR[convertingRequest.goal],
      sportIds: convertingRequest.preferredSportIds,
      coachNotes: notesParts.join(' · '),
      suggestedUsername: `lsg${convertingRequest.phone.slice(-6)}`,
      bannerSubtitle: `سيتم إنشاء العضوية لـ «${convertingRequest.fullName}» وربط طلب الانضمام تلقائياً مع توثيق العملية في سجل التدقيق.`,
    };
  }, [convertingRequest]);

  const handleConversionSaved = async (
    targetReq: JoinRequestRecord,
    queuedOffline: boolean,
    memberId?: string
  ) => {
    if (!memberId) {
      setSaveError('تم إنشاء العضو ولكن لم يُعد معرّف العضو لربطه بالطلب.');
      return;
    }
    setSaveError(null);
    setTopNotice(null);
    setSaving(true);
    try {
      const linkRes = await markJoinRequestConverted(currentUser, targetReq, memberId);
      const msg =
        queuedOffline || linkRes.queuedOffline
          ? `تم إنشاء العضو لـ «${targetReq.fullName}» (${memberId}) وحفظ ربط الطلب للمزامنة عند عودة الاتصال.`
          : `تم تحويل طلب «${targetReq.fullName}» إلى عضو رسمي بنجاح وربطه بمعرّف العضو (${memberId}).`;
      setSaveMessage(msg);
      setTopNotice(msg);
      await Promise.all([loadCounts(), loadInitialList()]);
      onDataChanged?.();
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? `تم إنشاء العضو (${memberId}) ولكن تعذر تحديث حالة الطلب: ${err.message}`
          : `تم إنشاء العضو (${memberId}) ولكن تعذر تحديث حالة الطلب.`
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C9A84C]">
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>إدارة المتقدمين الجدد</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">طلبات الانضمام</h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            مراجعة طلبات الراغبين في الانضمام، الرد الفوري عبر واتساب، وتعيين موظف المتابعة.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadCounts();
            void loadInitialList();
          }}
          disabled={loading}
          className="self-start sm:self-auto min-h-[42px] px-4 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs sm:text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-white disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 text-[#C9A84C] ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث القائمة</span>
        </button>
      </div>

      {/* Status Filter Tabs with Counts */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="تصفية طلبات الانضمام">
        {STATUS_TABS.map((tab) => {
          const active = statusFilter === tab.id;
          const count = counts[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setStatusFilter(tab.id);
                setSelectedId(null);
              }}
              className={`min-h-[40px] px-3.5 rounded-lg border text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#C9A84C] bg-[#C9A84C] text-black font-bold'
                  : 'border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  active ? 'bg-black/20 text-black' : 'bg-zinc-900 text-zinc-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Global Search Bar */}
      <form onSubmit={handleSearchSubmit} className="flex flex-col min-[420px]:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="بحث بالاسم أو رقم الموبايل أو النشاط الرياضي..."
            aria-label="بحث في طلبات الانضمام"
            className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-10 pl-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="submit"
            className="flex-1 min-[420px]:flex-none min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] transition-colors cursor-pointer"
          >
            بحث
          </button>
          {(activeSearchQuery || searchInput) && (
            <button
              type="button"
              onClick={handleClearSearch}
              className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs font-semibold text-zinc-300 hover:border-zinc-600 cursor-pointer"
            >
              مسح
            </button>
          )}
        </div>
      </form>

      {fromCache && (
        <div className="rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 py-2.5 text-xs text-zinc-400">
          يتم عرض البيانات المخزّنة محلياً. سيتم التحديث تلقائياً عند الاتصال بالإنترنت.
        </div>
      )}

      {topNotice && (
        <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-emerald-200">
          <div className="flex items-start gap-2.5 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{topNotice}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {statusFilter !== 'converted' && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('converted');
                  setSelectedId(null);
                }}
                className="min-h-[34px] px-3 rounded-lg border border-emerald-600/60 bg-emerald-900/40 text-xs font-bold text-emerald-100 hover:bg-emerald-800/50 cursor-pointer"
              >
                عرض المحوّلين
              </button>
            )}
            <button
              type="button"
              onClick={() => setTopNotice(null)}
              aria-label="إغلاق التنبيه"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-emerald-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Split Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left / List Column */}
        <div className="lg:col-span-5 space-y-3 min-w-0">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-24 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse"
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
              <UserPlus className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-bold text-zinc-200">
                {activeSearchQuery
                  ? 'لا توجد نتائج مطابقة للبحث'
                  : 'لا توجد طلبات انضمام في هذا التصنيف حالياً'}
              </p>
              <p className="text-xs text-zinc-500">
                {activeSearchQuery
                  ? 'جرّب البحث باسم آخر أو برقم الموبايل.'
                  : 'ستظهر الطلبات الجديدة هنا فور إرسالها من صفحة الانضمام العامة.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map((item) => {
                const isSelected = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-right rounded-xl border p-4 transition-colors space-y-2.5 cursor-pointer ${
                      isSelected
                        ? 'border-[#C9A84C] bg-[#C9A84C]/10'
                        : 'border-zinc-900 bg-[#0b0b0d] hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-bold text-white truncate flex items-center gap-1.5">
                          <span>{item.fullName}</span>
                          {item.pendingSync && (
                            <span className="text-[10px] text-[#C9A84C]">(قيد المزامنة)</span>
                          )}
                        </p>
                        <p dir="ltr" className="text-xs font-mono-num text-zinc-400 text-right">
                          {item.phone}
                        </p>
                      </div>

                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                          STATUS_BADGE_CLASSES[item.status]
                        }`}
                      >
                        {JOIN_REQUEST_STATUS_LABELS_AR[item.status]}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="truncate">{JOIN_REQUEST_GOAL_LABELS_AR[item.goal]}</span>
                      <span className="inline-flex items-center gap-1 font-mono-num shrink-0">
                        <Clock className="w-3 h-3 text-zinc-500" />
                        <span>{item.submittedDate}</span>
                      </span>
                    </div>

                    {(item.assignedStaffName || item.flaggedForDeletion) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-zinc-800/70 text-[11px]">
                        {item.assignedStaffName ? (
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            <UserCheck className="w-3.5 h-3.5 text-[#C9A84C]" />
                            <span>المسؤول: {item.assignedStaffName}</span>
                          </span>
                        ) : (
                          <span className="text-zinc-500">غير معيّن لموظف</span>
                        )}

                        {item.flaggedForDeletion && (
                          <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                            <Flag className="w-3 h-3" />
                            <span>مقترح للأرشفة</span>
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}

              {hasMore && !activeSearchQuery && (
                <button
                  type="button"
                  onClick={() => void handleLoadMore()}
                  disabled={loadingMore}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs sm:text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] disabled:opacity-50 cursor-pointer"
                >
                  {loadingMore ? 'جارٍ تحميل المزيد...' : 'عرض المزيد من الطلبات'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right / Detail Column */}
        <div className="lg:col-span-7 min-w-0">
          {!selectedRequest ? (
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 sm:p-12 text-center space-y-2">
              <UserPlus className="w-9 h-9 text-zinc-700 mx-auto" />
              <p className="text-sm font-bold text-zinc-300">اختر طلباً لعرض كافة التفاصيل</p>
              <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                من هنا يمكنك مراجعة بيانات المتقدم، الرد عليه برسالة واتساب مخصصة، تعيين موظف متابعة، أو تحديث حالة الطلب.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-4 sm:p-6 space-y-5 lg:sticky lg:top-20">
              {/* Top Bar */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-zinc-900">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg sm:text-xl font-extrabold text-white break-words">
                      {selectedRequest.fullName}
                    </h2>
                    <span
                      className={`rounded-md border px-2.5 py-0.5 text-xs font-bold ${
                        STATUS_BADGE_CLASSES[selectedRequest.status]
                      }`}
                    >
                      {JOIN_REQUEST_STATUS_LABELS_AR[selectedRequest.status]}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    تاريخ الإرسال: {formatCairoDateTime(selectedRequest.createdAt)}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {!isReadOnlyRecord && (
                    <button
                      type="button"
                      onClick={() => setConvertingRequest(selectedRequest)}
                      disabled={saving}
                      className="min-h-[42px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-xs sm:text-sm hover:bg-[#d8ba63] disabled:opacity-50 inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4 shrink-0" />
                      <span>تحويل إلى عضو</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    aria-label="إغلاق التفاصيل"
                    className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Retention Flag Alert if present */}
              {selectedRequest.flaggedForDeletion && (
                <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-3.5 flex flex-wrap items-start justify-between gap-3 text-xs text-amber-200 leading-relaxed">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Flag className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">تنبيه فترة الاحتفاظ</p>
                      <p>
                        {selectedRequest.flaggedReason ||
                          'تجاوز هذا الطلب مدة الاحتفاظ المحددة في الإعدادات ويمكن لمدير النظام أرشفته مع توثيق السبب.'}
                      </p>
                    </div>
                  </div>
                  {isAdmin && !isReadOnlyRecord && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditStatus('archived');
                        if (!editStatusReason.trim()) {
                          setEditStatusReason(
                            selectedRequest.flaggedReason ||
                              `انتهاء مدة الاحتفاظ (${resolvedSettings.joinFormRetentionDays} يوماً)`
                          );
                        }
                      }}
                      className="min-h-[34px] px-3 rounded-lg border border-amber-500/50 bg-black/50 text-xs font-bold text-amber-200 hover:border-amber-300 shrink-0 cursor-pointer"
                    >
                      تجهيز للأرشفة الآن
                    </button>
                  )}
                </div>
              )}

              {/* All Lead Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                <div className="rounded-lg border border-zinc-800/80 bg-black/60 p-3 space-y-1.5">
                  <span className="text-[11px] text-zinc-500 block">رقم الموبايل</span>
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={`tel:${toWesternDigits(selectedRequest.phone)}`}
                      dir="ltr"
                      className="font-mono-num font-bold text-[#C9A84C] hover:underline inline-flex items-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>{selectedRequest.phone}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyPhone(selectedRequest.phone)}
                      className="min-h-[32px] px-2 rounded border border-zinc-800 text-[11px] text-zinc-300 hover:border-[#C9A84C] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedPhone ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-zinc-800/80 bg-black/60 p-3 space-y-1">
                  <span className="text-[11px] text-zinc-500 block">الهدف الرياضي</span>
                  <p className="font-semibold text-white">
                    {JOIN_REQUEST_GOAL_LABELS_AR[selectedRequest.goal]}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-800/80 bg-black/60 p-3 space-y-1">
                  <span className="text-[11px] text-zinc-500 block">الوقت المفضل للتمرين</span>
                  <p className="font-semibold text-white">
                    {JOIN_REQUEST_TIME_LABELS_AR[selectedRequest.preferredTime]}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-800/80 bg-black/60 p-3 space-y-1">
                  <span className="text-[11px] text-zinc-500 block">العمر / سنة الميلاد / النوع</span>
                  <p className="text-zinc-200">
                    {[
                      selectedRequest.ageGroup
                        ? JOIN_REQUEST_AGE_GROUP_LABELS_AR[selectedRequest.ageGroup]
                        : '',
                      selectedRequest.birthYear > 0
                        ? `مواليد ${selectedRequest.birthYear}`
                        : '',
                      selectedRequest.gender
                        ? JOIN_REQUEST_GENDER_LABELS_AR[selectedRequest.gender]
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'غير محدد'}
                  </p>
                </div>

                <div className="sm:col-span-2 rounded-lg border border-zinc-800/80 bg-black/60 p-3 space-y-1.5">
                  <span className="text-[11px] text-zinc-500 block">الأنشطة الرياضية المختارة</span>
                  {selectedRequest.preferredSportNames.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedRequest.preferredSportNames.map((sportName) => (
                        <span
                          key={sportName}
                          className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200"
                        >
                          {sportName}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-zinc-400">لم يحدد أنشطة بعينها</p>
                  )}
                </div>

                <div className="sm:col-span-2 rounded-lg border border-zinc-800/80 bg-black/60 p-3 space-y-1">
                  <span className="text-[11px] text-zinc-500 block">ملاحظات المتقدم</span>
                  <p className="text-zinc-200 whitespace-pre-wrap leading-relaxed">
                    {selectedRequest.notes || 'لا توجد ملاحظات إضافية.'}
                  </p>
                </div>

                <div className="sm:col-span-2 rounded-lg border border-zinc-800/80 bg-black/60 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>
                    موافقة التواصل وحفظ البيانات: <strong className="text-emerald-400">موثّقة</strong>
                  </span>
                  <span>
                    وقت التوثيق: {formatCairoDateTime(selectedRequest.consentTimestamp)}
                  </span>
                </div>
              </div>

              {/* Quick WhatsApp Reply with Editable Arabic Template */}
              <div className="rounded-xl border border-emerald-800/40 bg-emerald-950/15 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="lead-wa-template"
                    className="text-xs font-bold text-emerald-300 flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>رد سريع عبر واتساب (رسالة قابلة للتعديل)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setWaMessage(
                        interpolateJoinReplyTemplate(
                          resolvedSettings.whatsappTemplateJoinReply,
                          selectedRequest,
                          resolvedSettings.gymName
                        )
                      )
                    }
                    className="text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>استعادة القالب</span>
                  </button>
                </div>

                <textarea
                  id="lead-wa-template"
                  rows={3}
                  value={waMessage}
                  onChange={(e) => setWaMessage(e.target.value)}
                  className="w-full rounded-lg border border-emerald-900/50 bg-black/80 px-3 py-2 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none resize-none"
                />

                <div className="flex justify-end">
                  <a
                    href={buildWhatsAppUrl(selectedRequest.phone, waMessage)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] px-4 rounded-lg bg-emerald-600 text-white font-bold text-xs sm:text-sm hover:bg-emerald-500 transition-colors inline-flex items-center gap-2"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>فتح محادثة واتساب الآن</span>
                  </a>
                </div>
              </div>

              {/* Staff Assignment & Status Update Form */}
              <form onSubmit={handleSaveDetails} className="space-y-4 pt-2 border-t border-zinc-900">
                <h3 className="text-sm font-bold text-white">متابعة الطلب والتعيين</h3>

                {saveError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 flex items-start gap-2 text-xs text-red-200"
                  >
                    <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                    <span>{saveError}</span>
                  </div>
                )}

                {saveMessage && (
                  <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3 flex items-start gap-2 text-xs text-emerald-200">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{saveMessage}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <label htmlFor="lead-status" className="block text-xs font-semibold text-zinc-300">
                      حالة الطلب
                    </label>
                    <select
                      id="lead-status"
                      disabled={isReadOnlyRecord || saving}
                      value={editStatus}
                      onChange={(e) =>
                        setEditStatus(e.target.value as Exclude<JoinRequestStatus, 'converted'>)
                      }
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                    >
                      <option value="new">جديد</option>
                      <option value="contacted">تم التواصل</option>
                      <option value="rejected">مرفوض / معتذر</option>
                      {isAdmin && <option value="archived">أرشفة الطلب (للإدارة فقط)</option>}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="lead-staff" className="block text-xs font-semibold text-zinc-300">
                        تعيين موظف متابعة
                      </label>
                      {!isReadOnlyRecord && editAssignedUid !== currentUser.uid && (
                        <button
                          type="button"
                          onClick={() => setEditAssignedUid(currentUser.uid)}
                          className="text-[11px] font-semibold text-[#C9A84C] hover:underline cursor-pointer"
                        >
                          تعيين لي
                        </button>
                      )}
                    </div>
                    <select
                      id="lead-staff"
                      disabled={isReadOnlyRecord || saving}
                      value={editAssignedUid}
                      onChange={(e) => setEditAssignedUid(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                    >
                      <option value="">غير معيّن</option>
                      {staffOptions.map((st) => (
                        <option key={st.uid} value={st.uid}>
                          {st.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(editStatus === 'rejected' || editStatus === 'archived' || editStatusReason) && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="lead-status-reason"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      {editStatus === 'archived'
                        ? 'سبب الأرشفة (إلزامي 3 أحرف على الأقل)'
                        : editStatus === 'rejected'
                          ? 'سبب الرفض أو الاعتذار (إلزامي 3 أحرف على الأقل)'
                          : 'ملاحظة تغيير الحالة'}
                    </label>
                    <input
                      id="lead-status-reason"
                      type="text"
                      disabled={isReadOnlyRecord || saving}
                      maxLength={JOIN_REQUEST_VALIDATION_LIMITS.maxStatusReasonLength}
                      value={editStatusReason}
                      onChange={(e) => setEditStatusReason(e.target.value)}
                      placeholder="اكتب السبب بوضوح للتوثيق في سجل التدقيق..."
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="lead-staff-notes"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      ملاحظات فريق الاستقبال الداخلية
                    </label>
                    <span className="text-[11px] font-mono-num text-zinc-500">
                      {editStaffNotes.length}/{JOIN_REQUEST_VALIDATION_LIMITS.maxStaffNotesLength}
                    </span>
                  </div>
                  <textarea
                    id="lead-staff-notes"
                    rows={2}
                    disabled={isReadOnlyRecord || saving}
                    maxLength={JOIN_REQUEST_VALIDATION_LIMITS.maxStaffNotesLength}
                    value={editStaffNotes}
                    onChange={(e) => setEditStaffNotes(e.target.value)}
                    placeholder="سجّل تفاصيل المكالمة أو الموعد المقترح لزيارة النادي..."
                    className="w-full rounded-lg border border-zinc-800 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none disabled:opacity-60"
                  />
                </div>

                {isReadOnlyRecord ? (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 flex items-center gap-2 text-xs text-zinc-400">
                    <Archive className="w-4 h-4 text-zinc-500 shrink-0" />
                    <span>
                      {selectedRequest.status === 'converted'
                        ? `تم تحويل هذا الطلب إلى عضو بالفعل${
                            selectedRequest.convertedMemberId
                              ? ` (معرّف العضو: ${selectedRequest.convertedMemberId})`
                              : ''
                          }.`
                        : `تمت أرشفة هذا الطلب${
                            selectedRequest.statusReason
                              ? ` · السبب: ${selectedRequest.statusReason}`
                              : ''
                          }. الحذف النهائي معطّل لحفظ السجلات.`}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setConvertingRequest(selectedRequest)}
                      disabled={saving}
                      className="w-full sm:w-auto min-h-[46px] px-5 rounded-lg border border-[#C9A84C]/60 bg-[#C9A84C]/10 text-[#C9A84C] font-bold text-sm hover:bg-[#C9A84C]/20 disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4 shrink-0" />
                      <span>تحويل إلى عضو</span>
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full sm:w-auto min-h-[46px] px-6 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Save className="w-4 h-4 shrink-0" />
                      <span>{saving ? 'جارٍ الحفظ...' : 'حفظ التحديثات'}</span>
                    </button>
                  </div>
                )}
              </form>
            </div>
          )}
        </div>
      </div>

      {/* One-Click Convert to Member Modal */}
      {convertingRequest && conversionPrefill && (
        <MemberModal
          actorProfile={currentUser}
          editingMember={null}
          prefillData={conversionPrefill}
          onClose={() => setConvertingRequest(null)}
          onSaved={(queuedOffline, memberId) => {
            const targetReq = convertingRequest;
            setConvertingRequest(null);
            void handleConversionSaved(targetReq, queuedOffline, memberId);
          }}
        />
      )}
    </div>
  );
};
