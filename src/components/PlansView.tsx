import React, { useCallback, useEffect, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  Archive,
  Calendar,
  CloudOff,
  Edit3,
  Hash,
  PauseCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Ticket,
  X,
} from 'lucide-react';
import {
  listPlansPaginated,
  searchPlansGlobal,
  togglePlanActive,
  type PlanStatusFilter,
  type PlanTypeFilter,
} from '../services/plansService';
import {
  getOperationsSummary,
  listSportsForSelection,
} from '../services/sportsService';
import type { UserAccount } from '../types/auth';
import {
  PLAN_TYPE_LABELS_AR,
  type OperationsSummary,
  type SportActivity,
  type SubscriptionPlan,
} from '../types/gym';
import {
  formatCairoDate,
  formatEGP,
  translateFirebaseAuthError,
} from '../utils/validation';
import { PlanModal } from './PlanModal';

interface PlansViewProps {
  currentUser: UserAccount;
}

function formatPlanDurationOrSessions(plan: SubscriptionPlan): string {
  if (plan.type === 'duration') {
    return `${plan.durationDays} يوم`;
  }
  return plan.durationDays > 0
    ? `${plan.sessionCount} حصة · صلاحية ${plan.durationDays} يوم`
    : `${plan.sessionCount} حصة · صلاحية مفتوحة`;
}

export const PlansView: React.FC<PlansViewProps> = ({ currentUser }) => {
  const canManage = currentUser.role === 'admin' || currentUser.role === 'staff';
  const isTrainee = currentUser.role === 'trainee';

  const [statusFilter, setStatusFilter] = useState<PlanStatusFilter>(
    isTrainee ? 'active' : 'all'
  );
  const [typeFilter, setTypeFilter] = useState<PlanTypeFilter>('all');
  const [sportFilter, setSportFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [sportsOptions, setSportsOptions] = useState<SportActivity[]>([]);
  const [summary, setSummary] = useState<OperationsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(canManage);

  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [hasPendingSync, setHasPendingSync] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [confirmArchiveTarget, setConfirmArchiveTarget] = useState<SubscriptionPlan | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  // Debounce global Firestore search to minimize reads
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Close archive confirmation dialog on Escape
  useEffect(() => {
    if (!confirmArchiveTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !archiveBusy) {
        setConfirmArchiveTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmArchiveTarget, archiveBusy]);

  // Load sports list for filter dropdown (1 lightweight query)
  useEffect(() => {
    let mounted = true;
    void listSportsForSelection(currentUser, isTrainee)
      .then((list) => {
        if (mounted) setSportsOptions(list);
      })
      .catch(() => {
        if (mounted) setSportsOptions([]);
      });
    return () => {
      mounted = false;
    };
  }, [currentUser, isTrainee]);

  const loadSummary = useCallback(async () => {
    if (!canManage) return;
    setLoadingSummary(true);
    try {
      const data = await getOperationsSummary();
      setSummary(data);
    } catch {
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [canManage]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadPlans = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (reset) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await listPlansPaginated(currentUser, {
          statusFilter: isTrainee ? 'active' : statusFilter,
          sportId: sportFilter,
          planType: typeFilter,
          pageSize: 20,
          cursor: reset ? null : nextCursor,
        });
        setPlans((prev) => (reset ? res.items : [...prev, ...res.items]));
        setCursor(res.lastDoc);
        setHasMore(res.hasMore);
        setHasPendingSync(res.hasPendingWrites);
      } catch (err) {
        setError(translateFirebaseAuthError(err).message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [currentUser, isTrainee, statusFilter, sportFilter, typeFilter]
  );

  useEffect(() => {
    let cancelled = false;
    if (!debouncedQuery) {
      setIsSearchingServer(false);
      void loadPlans(true);
      return;
    }

    setIsSearchingServer(true);
    setLoading(true);
    setError(null);
    setHasMore(false);
    setCursor(null);

    void searchPlansGlobal(currentUser, debouncedQuery, {
      statusFilter: isTrainee ? 'active' : statusFilter,
      sportId: sportFilter,
      planType: typeFilter,
    })
      .then((results) => {
        if (!cancelled) {
          setPlans(results);
          setHasPendingSync(results.some((p) => p.pendingSync));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(translateFirebaseAuthError(err).message);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, currentUser, isTrainee, statusFilter, sportFilter, typeFilter, loadPlans]);

  const handleRefresh = useCallback(
    (preserveNotice = false) => {
      if (!preserveNotice) {
        setNotice(null);
      }
      void loadSummary();
      if (debouncedQuery) {
        setSearchQuery('');
        setDebouncedQuery('');
      } else {
        void loadPlans(true);
      }
    },
    [debouncedQuery, loadPlans, loadSummary]
  );

  const handleConfirmArchiveToggle = async () => {
    if (!confirmArchiveTarget || !canManage) return;
    setArchiveBusy(true);
    setError(null);
    setNotice(null);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const nextActive = !confirmArchiveTarget.active;
      await togglePlanActive(currentUser, confirmArchiveTarget, nextActive);
      setConfirmArchiveTarget(null);
      if (queuedOffline) {
        setHasPendingSync(true);
        setNotice('تم حفظ التعديل محلياً بانتظار المزامنة فور عودة الاتصال بالإنترنت.');
      }
      await loadSummary();
      if (debouncedQuery) {
        const refreshed = await searchPlansGlobal(currentUser, debouncedQuery, {
          statusFilter,
          sportId: sportFilter,
          planType: typeFilter,
        });
        setPlans(refreshed);
      } else {
        await loadPlans(true);
      }
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setArchiveBusy(false);
    }
  };

  const totalCount = summary?.totalPlans ?? plans.length;
  const activeCount = summary?.activePlans ?? plans.filter((p) => p.active).length;
  const archivedCount = Math.max(0, totalCount - activeCount);
  const hasActiveFilters =
    (!isTrainee && statusFilter !== 'all') ||
    typeFilter !== 'all' ||
    sportFilter !== 'all' ||
    Boolean(debouncedQuery);

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">باقات الاشتراك</h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            {canManage
              ? 'إدارة باقات العضوية بالمدة أو بعدد الحصص، الأسعار بالجنيه المصري، الأنشطة المشمولة، وأيام التجميد.'
              : 'الباقات والأسعار المتاحة في النادي حسب الأنشطة والمدة أو عدد الحصص.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleRefresh(false)}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white hover:border-zinc-700 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] inline-flex items-center gap-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>باقة جديدة</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Row (Admin & Staff — 1 read via summary/operations) */}
      {canManage && (
        <section className="grid grid-cols-1 min-[340px]:grid-cols-3 gap-3 sm:gap-4">
          {[
            { label: 'إجمالي الباقات', value: totalCount, accent: 'text-white' },
            { label: 'الباقات النشطة', value: activeCount, accent: 'text-[#C9A84C]' },
            { label: 'الباقات المؤرشفة', value: archivedCount, accent: 'text-zinc-400' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-1.5"
            >
              <p className="text-xs text-zinc-400">{stat.label}</p>
              {loadingSummary ? (
                <div className="h-7 w-14 rounded bg-zinc-900 animate-pulse" />
              ) : (
                <p className={`text-2xl sm:text-3xl font-extrabold tabular-nums ${stat.accent}`}>
                  {stat.value}
                </p>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Pending Sync Banner (Offline Firestore Queue) */}
      {(hasPendingSync || notice) && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/10 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-[#f3dfb0]"
        >
          <CloudOff className="w-4 h-4 text-[#C9A84C] shrink-0" />
          <span>
            {notice ||
              'توجد تعديلات محفوظة محلياً بانتظار المزامنة التلقائية مع السحابة فور عودة الاتصال.'}
          </span>
        </div>
      )}

      {/* Filters & Global Search Bar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {!isTrainee && (
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900 overflow-x-auto max-w-full">
                {(
                  [
                    { value: 'all', label: 'الكل' },
                    { value: 'active', label: 'النشطة' },
                    { value: 'archived', label: 'المؤرشفة' },
                  ] as { value: PlanStatusFilter; label: string }[]
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setStatusFilter(tab.value)}
                    className={`min-h-[38px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === tab.value
                        ? 'bg-[#C9A84C] text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            <select
              aria-label="تصفية حسب نوع الباقة"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as PlanTypeFilter)}
              className="min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none cursor-pointer"
            >
              <option value="all">كل الأنواع</option>
              <option value="duration">بالمدة (أيام)</option>
              <option value="sessions">بعدد الحصص</option>
            </select>

            <select
              aria-label="تصفية حسب النشاط الرياضي"
              value={sportFilter}
              onChange={(e) => setSportFilter(e.target.value)}
              className="min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none max-w-full sm:max-w-[200px] cursor-pointer"
            >
              <option value="all">كل الأنشطة</option>
              {sportsOptions.map((sport) => (
                <option key={sport.id} value={sport.id}>
                  {sport.name}
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث شامل في كل الباقات..."
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-10 pl-9 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="مسح البحث"
                className="absolute left-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {isSearchingServer && !loading && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <span>
              نتائج البحث الشامل لـ &ldquo;{debouncedQuery}&rdquo;: {plans.length}
            </span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[#C9A84C] hover:underline cursor-pointer"
            >
              عرض القائمة الكاملة
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span className="break-words min-w-0">{error}</span>
        </div>
      )}

      {/* Data Container: Table ONLY at lg+ (1024px+), Cards below lg */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
        {loading ? (
          <div className="divide-y divide-zinc-900">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="p-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="h-4 w-40 rounded bg-zinc-900" />
                  <div className="h-3 w-56 rounded bg-zinc-900" />
                </div>
                <div className="h-5 w-20 rounded bg-zinc-900 shrink-0" />
              </div>
            ))}
          </div>
        ) : plans.length === 0 ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <Ticket className="w-10 h-10 text-zinc-700 mx-auto" />
            <h3 className="text-base font-bold text-white">لا توجد باقات اشتراك مطابقة</h3>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
              {canManage && !hasActiveFilters
                ? 'ابدأ بإنشاء باقات النادي (شهرية، ربع سنوية، سنوية، أو باقات حصص) لربطها باشتراكات الأعضاء.'
                : 'جرّب تعديل عبارة البحث أو عوامل التصفية.'}
            </p>
            {canManage && !hasActiveFilters && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer mt-2"
              >
                <Plus className="w-4 h-4" />
                <span>إنشاء أول باقة</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table ONLY at lg+ (1024px+) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-zinc-900 text-xs font-semibold text-zinc-400">
                    <th className="py-3.5 px-5">الباقة</th>
                    <th className="py-3.5 px-4">الأنشطة المشمولة</th>
                    <th className="py-3.5 px-4">النظام والمدة / الحصص</th>
                    <th className="py-3.5 px-4">السعر</th>
                    <th className="py-3.5 px-4">التجميد</th>
                    <th className="py-3.5 px-4">الحالة</th>
                    {canManage && <th className="py-3.5 px-5 text-left">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/90 text-sm">
                  {plans.map((plan) => (
                    <tr key={plan.id} className="hover:bg-zinc-900/40 transition-colors">
                      <td className="py-3.5 px-5 max-w-xs">
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-bold text-white truncate">{plan.name}</p>
                          <p className="text-xs text-zinc-400 line-clamp-2">
                            {plan.description || `آخر تحديث: ${formatCairoDate(plan.updatedAt)}`}
                          </p>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-300 max-w-[220px]">
                        <span className="line-clamp-2">{plan.sportNames.join(' · ')}</span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="space-y-0.5">
                          <p className="text-xs font-semibold text-zinc-200 tabular-nums">
                            {formatPlanDurationOrSessions(plan)}
                          </p>
                          <p className="text-[11px] text-zinc-500">
                            {PLAN_TYPE_LABELS_AR[plan.type]}
                          </p>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap font-extrabold text-[#C9A84C] tabular-nums">
                        {formatEGP(plan.priceEgp)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-xs text-zinc-300 tabular-nums">
                        {plan.allowedFreezeDays > 0
                          ? `حتى ${plan.allowedFreezeDays} يوم`
                          : 'غير متاح'}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <span className={plan.active ? 'text-emerald-400' : 'text-zinc-500'}>
                            {plan.active ? 'نشطة' : 'مؤرشفة'}
                          </span>
                          {plan.pendingSync && (
                            <>
                              <span className="text-zinc-600" aria-hidden="true">·</span>
                              <span className="text-[#C9A84C]">بانتظار المزامنة</span>
                            </>
                          )}
                        </div>
                      </td>
                      {canManage && (
                        <td className="py-3.5 px-5">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingPlan(plan)}
                              title="تعديل الباقة"
                              aria-label={`تعديل ${plan.name}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmArchiveTarget(plan)}
                              title={plan.active ? 'أرشفة الباقة' : 'استعادة الباقة'}
                              aria-label={plan.active ? `أرشفة ${plan.name}` : `استعادة ${plan.name}`}
                              className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                plan.active
                                  ? 'text-zinc-400 hover:text-[#e05252] hover:bg-[#A52A2A]/15'
                                  : 'text-emerald-400 hover:bg-emerald-950/60'
                              }`}
                            >
                              {plan.active ? (
                                <Archive className="w-4 h-4" />
                              ) : (
                                <RotateCcw className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Cards below lg (< 1024px): 1 col on Fold/Flip/Phones, 2 cols on Tablets */}
            <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-3 sm:p-3">
              {plans.map((plan) => (
                <article
                  key={plan.id}
                  className="p-3.5 sm:p-4 sm:rounded-lg sm:border sm:border-zinc-900 bg-[#0b0b0d] space-y-3 min-w-0 flex flex-col justify-between"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 space-y-0.5">
                        <h3 className="font-bold text-white text-sm truncate">{plan.name}</h3>
                        <p className="text-xs text-zinc-400">
                          <span className={plan.active ? 'text-emerald-400 font-semibold' : 'text-zinc-500'}>
                            {plan.active ? 'نشطة' : 'مؤرشفة'}
                          </span>
                          <span className="mx-1.5 text-zinc-600" aria-hidden="true">·</span>
                          <span>{PLAN_TYPE_LABELS_AR[plan.type]}</span>
                        </p>
                      </div>
                      <p className="text-base sm:text-lg font-extrabold text-[#C9A84C] tabular-nums shrink-0">
                        {formatEGP(plan.priceEgp)}
                      </p>
                    </div>

                    <div className="space-y-1.5 text-xs text-zinc-300">
                      <div className="flex items-center gap-1.5 tabular-nums">
                        {plan.type === 'duration' ? (
                          <Calendar className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                        ) : (
                          <Hash className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                        )}
                        <span>{formatPlanDurationOrSessions(plan)}</span>
                      </div>

                      <div className="flex items-center gap-1.5 tabular-nums text-zinc-400">
                        <PauseCircle className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span>
                          {plan.allowedFreezeDays > 0
                            ? `التجميد المسموح: ${plan.allowedFreezeDays} يوم`
                            : 'التجميد غير متاح'}
                        </span>
                      </div>

                      <p className="text-zinc-300 break-words">
                        <span className="text-zinc-500">الأنشطة: </span>
                        {plan.sportNames.join(' · ')}
                      </p>
                    </div>

                    {plan.description && (
                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                        {plan.description}
                      </p>
                    )}

                    {plan.pendingSync && (
                      <p className="text-[11px] font-semibold text-[#C9A84C]">
                        بانتظار المزامنة مع السحابة
                      </p>
                    )}
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-900/80">
                      <button
                        type="button"
                        onClick={() => setEditingPlan(plan)}
                        className="flex-1 min-w-[80px] min-h-[40px] rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmArchiveTarget(plan)}
                        className={`flex-1 min-w-[80px] min-h-[40px] rounded-lg border text-xs font-semibold cursor-pointer ${
                          plan.active
                            ? 'border-[#A52A2A]/60 text-[#e05252] hover:bg-[#A52A2A]/15'
                            : 'border-emerald-800 text-emerald-400 hover:bg-emerald-950/50'
                        }`}
                      >
                        {plan.active ? 'أرشفة' : 'استعادة'}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>

            {hasMore && !isSearchingServer && (
              <div className="p-4 border-t border-zinc-900 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadPlans(false, cursor)}
                  className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {loadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create / Edit Plan Modal */}
      {(showCreateModal || editingPlan) && canManage && (
        <PlanModal
          actorProfile={currentUser}
          editingPlan={editingPlan}
          onClose={() => {
            setShowCreateModal(false);
            setEditingPlan(null);
          }}
          onSaved={(queuedOffline) => {
            if (queuedOffline) {
              setHasPendingSync(true);
              setNotice('تم حفظ الباقة محلياً بانتظار المزامنة فور عودة الاتصال بالإنترنت.');
            }
            handleRefresh(queuedOffline);
          }}
        />
      )}

      {/* Archive / Restore Confirmation Modal (scrolls from top on short screens) */}
      {confirmArchiveTarget && canManage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-plan-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
            <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-3">
                {confirmArchiveTarget.active ? (
                  <Archive className="w-5 h-5 text-[#e05252] shrink-0" />
                ) : (
                  <RotateCcw className="w-5 h-5 text-emerald-400 shrink-0" />
                )}
                <h3 id="archive-plan-title" className="text-base font-bold text-white">
                  {confirmArchiveTarget.active ? 'تأكيد أرشفة الباقة' : 'تأكيد استعادة الباقة'}
                </h3>
              </div>

              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {confirmArchiveTarget.active
                  ? `هل تريد أرشفة باقة «${confirmArchiveTarget.name}»؟ لن تظهر للاشتراكات الجديدة، وستبقى الاشتراكات القائمة بها كما هي دون أي حذف.`
                  : `هل تريد إعادة تفعيل باقة «${confirmArchiveTarget.name}» وإظهارها للاشتراكات الجديدة؟`}
              </p>

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={archiveBusy}
                  onClick={() => setConfirmArchiveTarget(null)}
                  className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={archiveBusy}
                  onClick={() => void handleConfirmArchiveToggle()}
                  className={`min-h-[44px] px-5 rounded-lg font-bold text-sm transition-colors cursor-pointer disabled:opacity-60 ${
                    confirmArchiveTarget.active
                      ? 'bg-[#A52A2A] text-white hover:bg-[#bd3333]'
                      : 'bg-[#C9A84C] text-black hover:bg-[#d8ba63]'
                  }`}
                >
                  {archiveBusy
                    ? 'جارٍ التنفيذ...'
                    : confirmArchiveTarget.active
                      ? 'نعم، أرشفة الباقة'
                      : 'نعم، استعادة الباقة'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
