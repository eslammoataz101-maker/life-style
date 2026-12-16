import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  Banknote,
  CalendarDays,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  MessageCircle,
  Plus,
  Power,
  RefreshCw,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  getCoachProfileById,
  listCoachCompensationsMapAdminOnly,
  listCoachesPaginated,
  listUnlinkedCoachAccounts,
  searchCoachesGlobal,
  toggleCoachProfileActive,
  type CoachStatusFilter,
} from '../services/coachesService';
import { getOperationsSummary, listSportsForSelection } from '../services/sportsService';
import type { UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  COACH_SALARY_UNIT_AR,
  WEEKDAY_OPTIONS,
  type CoachCompensation,
  type CoachProfile,
  type OperationsSummary,
  type SportActivity,
} from '../types/gym';
import { buildWhatsAppUrl, formatEGP } from '../utils/validation';
import { CoachDetailView } from './CoachDetailView';
import { CoachModal } from './CoachModal';

interface CoachesViewProps {
  currentUser: UserAccount;
  onDataChanged?: () => void;
}

function summarizeWorkingDays(days: number[]): string {
  if (!days || days.length === 0) return 'غير محدد';
  if (days.length === 7) return 'يومياً (7 أيام)';
  const labelMap = new Map(WEEKDAY_OPTIONS.map((o) => [o.day, o.shortAr]));
  return days.map((d) => labelMap.get(d) ?? '').filter(Boolean).join(' · ');
}

export const CoachesView: React.FC<CoachesViewProps> = ({ currentUser, onDataChanged }) => {
  const isAdmin = currentUser.role === 'admin';
  const canAccess = currentUser.role === 'admin' || currentUser.role === 'staff';

  const [coaches, setCoaches] = useState<CoachProfile[]>([]);
  const [compMap, setCompMap] = useState<Record<string, CoachCompensation>>({});
  const [summary, setSummary] = useState<OperationsSummary | null>(null);
  const [sports, setSports] = useState<SportActivity[]>([]);
  const [unlinkedAccounts, setUnlinkedAccounts] = useState<UserAccount[]>([]);

  const [statusFilter, setStatusFilter] = useState<CoachStatusFilter>('all');
  const [sportFilter, setSportFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyCoachId, setBusyCoachId] = useState<string | null>(null);

  // Detail & Modal state
  const [selectedCoach, setSelectedCoach] = useState<CoachProfile | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCoach, setEditingCoach] = useState<CoachProfile | null>(null);
  const [editingComp, setEditingComp] = useState<CoachCompensation | null>(null);
  const [preselectedLinkAccount, setPreselectedLinkAccount] = useState<UserAccount | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadAuxData = useCallback(async () => {
    if (!canAccess) return;
    try {
      const [opsSummary, sportList, unlinked, adminCompMap] = await Promise.all([
        getOperationsSummary(),
        listSportsForSelection(currentUser, false),
        listUnlinkedCoachAccounts(),
        isAdmin ? listCoachCompensationsMapAdminOnly(currentUser) : Promise.resolve({}),
      ]);
      setSummary(opsSummary);
      setSports(sportList);
      setUnlinkedAccounts(unlinked);
      if (isAdmin) {
        setCompMap(adminCompMap);
      }
    } catch {
      // Non-fatal auxiliary metadata load
    }
  }, [canAccess, currentUser, isAdmin]);

  const loadCoaches = useCallback(
    async (reset = true) => {
      if (!canAccess) return;
      if (reset) {
        setLoading(true);
      } else {
        setLoadingMore(true);
      }
      setError(null);

      try {
        if (debouncedQuery) {
          const found = await searchCoachesGlobal(currentUser, debouncedQuery, {
            statusFilter,
            sportId: sportFilter,
          });
          setCoaches(found);
          setCursor(null);
          setHasMore(false);
        } else {
          const res = await listCoachesPaginated(currentUser, {
            statusFilter,
            sportId: sportFilter,
            pageSize: 20,
            cursor: reset ? null : cursor,
          });
          setCoaches((prev) => (reset ? res.items : [...prev, ...res.items]));
          setCursor(res.lastDoc);
          setHasMore(res.hasMore);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تحميل قائمة المدربين.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [canAccess, currentUser, debouncedQuery, statusFilter, sportFilter, cursor]
  );

  useEffect(() => {
    void loadAuxData();
  }, [loadAuxData]);

  useEffect(() => {
    void loadCoaches(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery, statusFilter, sportFilter, currentUser.uid]);

  const refreshAll = useCallback(
    async (keepSelectedId?: string) => {
      await Promise.all([loadCoaches(true), loadAuxData()]);
      if (keepSelectedId) {
        const refreshed = await getCoachProfileById(keepSelectedId).catch(() => null);
        if (refreshed) setSelectedCoach(refreshed);
      }
      onDataChanged?.();
    },
    [loadCoaches, loadAuxData, onDataChanged]
  );

  const handleToggleActive = async (coach: CoachProfile) => {
    setBusyCoachId(coach.id);
    setError(null);
    setFeedback(null);
    try {
      const { queuedOffline } = await toggleCoachProfileActive(
        currentUser,
        coach,
        !coach.active
      );
      setFeedback(
        queuedOffline
          ? 'تم حفظ تغيير الحالة محلياً وسيُزامَن فور عودة الإنترنت.'
          : !coach.active
            ? `تم تفعيل ملف المدرب ${coach.fullName}.`
            : `تم تعطيل ملف المدرب ${coach.fullName}.`
      );
      await refreshAll(selectedCoach?.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة المدرب.');
    } finally {
      setBusyCoachId(null);
    }
  };

  const kpis = useMemo(() => {
    const activeLoaded = coaches.filter((c) => c.active).length;
    const totalAssignedLoaded = coaches.reduce((sum, c) => sum + (c.assignedTraineesCount || 0), 0);
    const fixedPayrollTotal = isAdmin
      ? Object.values(compMap).reduce(
          (sum, c) => (c.salaryType === 'fixed' ? sum + (c.amountEgp || 0) : sum),
          0
        )
      : 0;
    return {
      totalProfiles: summary?.totalCoaches ?? coaches.length,
      activeLoaded,
      totalAssignedLoaded,
      fixedPayrollTotal,
    };
  }, [coaches, summary, isAdmin, compMap]);

  if (!canAccess) {
    return (
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center space-y-2">
        <AlertCircle className="w-8 h-8 text-[#e05252] mx-auto" />
        <h1 className="text-base font-bold text-white">غير مصرح بالوصول</h1>
        <p className="text-xs text-zinc-400">
          إدارة ملفات المدربين متاحة لمدير النظام وموظف الاستقبال فقط.
        </p>
      </div>
    );
  }

  // Detail sub-view
  if (selectedCoach) {
    return (
      <>
        <CoachDetailView
          currentUser={currentUser}
          coach={selectedCoach}
          onBack={() => setSelectedCoach(null)}
          onEdit={(coach, comp) => {
            setEditingCoach(coach);
            setEditingComp(isAdmin ? comp : null);
            setPreselectedLinkAccount(null);
            setModalOpen(true);
          }}
          onCoachUpdated={() => {
            void refreshAll(selectedCoach.id);
          }}
        />
        {modalOpen && (
          <CoachModal
            actorProfile={currentUser}
            editingCoach={editingCoach}
            existingCompensation={isAdmin ? editingComp : null}
            initialLinkCoach={preselectedLinkAccount}
            onClose={() => {
              setModalOpen(false);
              setEditingCoach(null);
              setEditingComp(null);
              setPreselectedLinkAccount(null);
            }}
            onSaved={(queuedOffline, coachId) => {
              setModalOpen(false);
              setEditingCoach(null);
              setEditingComp(null);
              setPreselectedLinkAccount(null);
              setFeedback(
                queuedOffline
                  ? 'تم حفظ البيانات محلياً وستُزامَن فور عودة الإنترنت.'
                  : 'تم حفظ ملف المدرب بنجاح.'
              );
              void refreshAll(coachId || selectedCoach.id);
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C9A84C]">إدارة فريق التدريب</p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">المدربون</h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            إدارة ملفات المدربين، التخصصات الرياضية، أيام وساعات العمل، وعبء التدريب
            {isAdmin ? ' والرواتب والعمولات.' : '.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshAll()}
            aria-label="تحديث القائمة"
            className="min-h-[44px] min-w-[44px] px-3 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span className="hidden min-[380px]:inline">تحديث</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingCoach(null);
              setEditingComp(null);
              setPreselectedLinkAccount(null);
              setModalOpen(true);
            }}
            className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مدرب</span>
          </button>
        </div>
      </div>

      {/* Feedback & Error Alerts */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3.5 text-xs text-emerald-200 flex items-center justify-between gap-2.5">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="إغلاق الإشعار"
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>إجمالي ملفات المدربين</span>
            <UserCheck className="w-4 h-4 text-[#C9A84C]" />
          </div>
          <p className="text-2xl font-extrabold text-white tabular-nums">{kpis.totalProfiles}</p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>المدربون النشطون</span>
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
          </div>
          <p className="text-2xl font-extrabold text-emerald-400 tabular-nums">
            {kpis.activeLoaded}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>إجمالي المتدربين المعيّنين</span>
            <Users className="w-4 h-4 text-[#C9A84C]" />
          </div>
          <p className="text-2xl font-extrabold text-[#C9A84C] tabular-nums">
            {kpis.totalAssignedLoaded}
          </p>
        </div>

        {isAdmin ? (
          <div className="rounded-xl border border-[#C9A84C]/30 bg-[#0b0b0d] p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>إجمالي الرواتب الثابتة</span>
              <Banknote className="w-4 h-4 text-[#C9A84C]" />
            </div>
            <p className="text-xl sm:text-2xl font-extrabold text-white tabular-nums">
              {formatEGP(kpis.fixedPayrollTotal)}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>حسابات بانتظار إعداد ملف</span>
              <CalendarDays className="w-4 h-4 text-zinc-400" />
            </div>
            <p className="text-2xl font-extrabold text-white tabular-nums">
              {unlinkedAccounts.length}
            </p>
          </div>
        )}
      </section>

      {/* Unlinked Coach Accounts Callout */}
      {unlinkedAccounts.length > 0 && (
        <section className="rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/[0.05] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-[#C9A84C]">
                حسابات مدربين جاهزة لإعداد ملف التشغيل ({unlinkedAccounts.length})
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                هذه الحسابات مسجّلة بدور "مدرب" ولكن لم يتم إضافة تخصصاتها ومواعيد عملها بعد.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {unlinkedAccounts.map((acc) => (
              <button
                key={acc.uid}
                type="button"
                onClick={() => {
                  setEditingCoach(null);
                  setEditingComp(null);
                  setPreselectedLinkAccount(acc);
                  setModalOpen(true);
                }}
                className="min-h-[38px] px-3 rounded-lg border border-[#C9A84C]/40 bg-black text-xs font-semibold text-white hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
              >
                <span>إعداد ملف: {acc.fullName}</span>
                <span className="text-zinc-500 tabular-nums" dir="ltr">
                  ({acc.phone})
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Search & Filter Toolbar */}
      <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-3.5 sm:p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          {/* Global Search */}
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="ابحث بالاسم، رقم الهاتف، أو النشاط في كل المدربين..."
              aria-label="بحث في المدربين"
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black pr-10 pl-9 text-sm text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="مسح البحث"
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Status Filter */}
          <div className="md:col-span-3">
            <select
              aria-label="تصفية حسب الحالة"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CoachStatusFilter)}
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            >
              <option value="all">كل الحالات</option>
              <option value="active">نشط فقط</option>
              <option value="inactive">غير نشط فقط</option>
            </select>
          </div>

          {/* Sport Filter */}
          <div className="md:col-span-3">
            <select
              aria-label="تصفية حسب النشاط"
              value={sportFilter}
              onChange={(e) => setSportFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            >
              <option value="all">كل الأنشطة</option>
              {sports.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Loading / Empty / List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse" />
          ))}
        </div>
      ) : coaches.length === 0 ? (
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 sm:p-10 text-center space-y-3">
          <UserCheck className="w-10 h-10 text-zinc-600 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white">
              {debouncedQuery || statusFilter !== 'all' || sportFilter !== 'all'
                ? 'لا توجد نتائج مطابقة للبحث أو التصفية'
                : 'لا توجد ملفات مدربين مضافة بعد'}
            </h2>
            <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
              {debouncedQuery || statusFilter !== 'all' || sportFilter !== 'all'
                ? 'جرّب تعديل كلمة البحث أو إزالة أحد الفلاتر.'
                : 'ابدأ بإضافة ملف مدرب جديد أو ربط حساب مدرب قائم لتحديد تخصصاته ومواعيد عمله.'}
            </p>
          </div>
          {!debouncedQuery && statusFilter === 'all' && sportFilter === 'all' && (
            <button
              type="button"
              onClick={() => {
                setEditingCoach(null);
                setEditingComp(null);
                setPreselectedLinkAccount(null);
                setModalOpen(true);
              }}
              className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة أول مدرب</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile & Tablet Cards (< lg) */}
          <div className="lg:hidden space-y-3">
            {coaches.map((coach) => {
              const comp = isAdmin ? compMap[coach.id] : undefined;
              const isBusy = busyCoachId === coach.id;
              return (
                <article
                  key={coach.id}
                  className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedCoach(coach)}
                      className="flex items-center gap-3 min-w-0 text-right cursor-pointer"
                    >
                      {coach.photoUrl ? (
                        <img
                          src={coach.photoUrl}
                          alt={coach.fullName}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-full object-cover border border-zinc-800 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-sm font-extrabold text-[#C9A84C] shrink-0">
                          {coach.fullName.slice(0, 1)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{coach.fullName}</p>
                        <p className="text-xs text-zinc-400 tabular-nums" dir="ltr">
                          {coach.phone}
                        </p>
                      </div>
                    </button>

                    <span className="inline-flex items-center gap-1.5 text-xs font-bold shrink-0">
                      <span
                        className={`w-2 h-2 rounded-full ${coach.active ? 'bg-emerald-400' : 'bg-[#e05252]'}`}
                      />
                      <span className={coach.active ? 'text-emerald-400' : 'text-[#e05252]'}>
                        {coach.active ? 'نشط' : 'غير نشط'}
                      </span>
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs text-zinc-300">
                    <p className="text-zinc-400">
                      <span className="text-zinc-500">الأنشطة: </span>
                      {coach.sportNames.length > 0 ? coach.sportNames.join(' · ') : 'غير محدد'}
                    </p>
                    <p className="text-zinc-400 inline-flex items-center gap-1.5">
                      <CalendarDays className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                      <span>{summarizeWorkingDays(coach.workingDays)}</span>
                    </p>
                    {coach.workingHours && (
                      <p className="text-zinc-400 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">{coach.workingHours}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-zinc-900 text-xs">
                    <span className="text-zinc-300 tabular-nums">
                      المتدربون المعيّنون:{' '}
                      <strong className="text-[#C9A84C]">{coach.assignedTraineesCount}</strong>
                    </span>

                    {isAdmin && (
                      <span className="text-zinc-300 tabular-nums">
                        {comp
                          ? `${formatEGP(comp.amountEgp)} / ${COACH_SALARY_UNIT_AR[comp.salaryType]}`
                          : 'الراتب غير محدد'}
                      </span>
                    )}
                  </div>

                  {coach.pendingSync && (
                    <p className="text-[11px] text-[#C9A84C]">
                      في انتظار المزامنة مع السحابة...
                    </p>
                  )}

                  <div className="grid grid-cols-2 min-[360px]:grid-cols-4 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCoach(coach)}
                      className="min-h-[40px] px-2.5 rounded-lg bg-[#C9A84C] text-black font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>التفاصيل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCoach(coach);
                        setEditingComp(isAdmin ? compMap[coach.id] ?? null : null);
                        setPreselectedLinkAccount(null);
                        setModalOpen(true);
                      }}
                      className="min-h-[40px] px-2.5 rounded-lg border border-zinc-800 text-zinc-200 hover:border-[#C9A84C] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>تعديل</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleActive(coach)}
                      className="min-h-[40px] px-2.5 rounded-lg border border-zinc-800 text-zinc-300 hover:border-zinc-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{coach.active ? 'تعطيل' : 'تفعيل'}</span>
                    </button>
                    <a
                      href={buildWhatsAppUrl(
                        coach.phone,
                        `مرحباً كابتن ${coach.fullName}، معك إدارة LIFE STYLE GYM.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-2.5 rounded-lg border border-emerald-800/50 text-emerald-400 hover:bg-emerald-950/40 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>واتساب</span>
                    </a>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Desktop Table (lg+) */}
          <div className="hidden lg:block rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="border-b border-zinc-900 text-xs text-zinc-400">
                  <th className="py-3.5 px-4 font-semibold">المدرب</th>
                  <th className="py-3.5 px-4 font-semibold">الأنشطة</th>
                  <th className="py-3.5 px-4 font-semibold">أيام وساعات العمل</th>
                  <th className="py-3.5 px-4 font-semibold">المتدربون</th>
                  {isAdmin && <th className="py-3.5 px-4 font-semibold">الراتب / العمولة</th>}
                  <th className="py-3.5 px-4 font-semibold">الحالة</th>
                  <th className="py-3.5 px-4 font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900">
                {coaches.map((coach) => {
                  const comp = isAdmin ? compMap[coach.id] : undefined;
                  const isBusy = busyCoachId === coach.id;
                  return (
                    <tr key={coach.id} className="hover:bg-zinc-950/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => setSelectedCoach(coach)}
                          className="flex items-center gap-3 text-right cursor-pointer group"
                        >
                          {coach.photoUrl ? (
                            <img
                              src={coach.photoUrl}
                              alt={coach.fullName}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-full object-cover border border-zinc-800 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs font-bold text-[#C9A84C] shrink-0">
                              {coach.fullName.slice(0, 1)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-bold text-white group-hover:text-[#C9A84C] transition-colors">
                              {coach.fullName}
                            </p>
                            <p className="text-xs text-zinc-400 tabular-nums" dir="ltr">
                              {coach.phone}
                            </p>
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-300 max-w-[200px]">
                        <p className="truncate">
                          {coach.sportNames.length > 0 ? coach.sportNames.join(' · ') : '—'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-300 max-w-[240px]">
                        <p className="truncate">{summarizeWorkingDays(coach.workingDays)}</p>
                        {coach.workingHours && (
                          <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                            {coach.workingHours}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-sm font-bold text-[#C9A84C] tabular-nums">
                        {coach.assignedTraineesCount}
                      </td>
                      {isAdmin && (
                        <td className="py-3.5 px-4 text-xs">
                          {comp ? (
                            <div>
                              <p className="font-bold text-white tabular-nums">
                                {formatEGP(comp.amountEgp)}
                              </p>
                              <p className="text-[11px] text-zinc-500">
                                {COACH_SALARY_TYPE_LABELS_AR[comp.salaryType]}
                              </p>
                            </div>
                          ) : (
                            <span className="text-zinc-500">غير محدد</span>
                          )}
                        </td>
                      )}
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <span
                            className={`w-2 h-2 rounded-full ${coach.active ? 'bg-emerald-400' : 'bg-[#e05252]'}`}
                          />
                          <span className={coach.active ? 'text-emerald-400' : 'text-[#e05252]'}>
                            {coach.active ? 'نشط' : 'غير نشط'}
                          </span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedCoach(coach)}
                            title="عرض التفاصيل وعبء العمل"
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#C9A84C] text-black font-bold text-xs hover:bg-[#d8ba63] cursor-pointer"
                          >
                            التفاصيل
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCoach(coach);
                              setEditingComp(isAdmin ? compMap[coach.id] ?? null : null);
                              setPreselectedLinkAccount(null);
                              setModalOpen(true);
                            }}
                            title="تعديل ملف المدرب"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleActive(coach)}
                            title={coach.active ? 'تعطيل المدرب' : 'تفعيل المدرب'}
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white cursor-pointer disabled:opacity-50"
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={buildWhatsAppUrl(
                              coach.phone,
                              `مرحباً كابتن ${coach.fullName}، معك إدارة LIFE STYLE GYM.`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="مراسلة عبر واتساب"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-emerald-800/50 text-emerald-400 hover:bg-emerald-950/40"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {hasMore && !debouncedQuery && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadCoaches(false)}
                className="min-h-[44px] px-6 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 cursor-pointer"
              >
                {loadingMore ? 'جارٍ التحميل...' : 'عرض المزيد من المدربين'}
              </button>
            </div>
          )}
        </>
      )}

      {/* Create / Edit Coach Modal */}
      {modalOpen && (
        <CoachModal
          actorProfile={currentUser}
          editingCoach={editingCoach}
          existingCompensation={isAdmin ? editingComp : null}
          initialLinkCoach={preselectedLinkAccount}
          onClose={() => {
            setModalOpen(false);
            setEditingCoach(null);
            setEditingComp(null);
            setPreselectedLinkAccount(null);
          }}
          onSaved={(queuedOffline) => {
            setModalOpen(false);
            setEditingCoach(null);
            setEditingComp(null);
            setPreselectedLinkAccount(null);
            setFeedback(
              queuedOffline
                ? 'تم حفظ ملف المدرب محلياً وسيُزامَن فور عودة الإنترنت.'
                : 'تم حفظ ملف المدرب بنجاح.'
            );
            void refreshAll();
          }}
        />
      )}
    </div>
  );
};
