import React, { useCallback, useEffect, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  Archive,
  CloudOff,
  Dumbbell,
  Edit3,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  getOperationsSummary,
  listSportsPaginated,
  searchSportsGlobal,
  toggleSportActiveAsAdmin,
  type SportStatusFilter,
} from '../services/sportsService';
import type { UserAccount } from '../types/auth';
import type { OperationsSummary, SportActivity } from '../types/gym';
import { formatCairoDate, translateFirebaseAuthError } from '../utils/validation';
import { SportIcon } from './SportIcon';
import { SportModal } from './SportModal';

interface SportsViewProps {
  currentUser: UserAccount;
}

export const SportsView: React.FC<SportsViewProps> = ({ currentUser }) => {
  const isAdmin = currentUser.role === 'admin';
  const isStaff = currentUser.role === 'staff';
  const isTrainee = currentUser.role === 'trainee';

  const [statusFilter, setStatusFilter] = useState<SportStatusFilter>(
    isTrainee ? 'active' : 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [sports, setSports] = useState<SportActivity[]>([]);
  const [summary, setSummary] = useState<OperationsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(isAdmin || isStaff);

  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [hasPendingSync, setHasPendingSync] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingSport, setEditingSport] = useState<SportActivity | null>(null);
  const [confirmArchiveTarget, setConfirmArchiveTarget] = useState<SportActivity | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  // Debounce global Firestore search to minimize reads
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Close confirmation dialog on Escape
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

  const loadSummary = useCallback(async () => {
    if (!isAdmin && !isStaff) return;
    setLoadingSummary(true);
    try {
      const data = await getOperationsSummary();
      setSummary(data);
    } catch {
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [isAdmin, isStaff]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadSports = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (reset) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await listSportsPaginated(currentUser, {
          statusFilter: isTrainee ? 'active' : statusFilter,
          pageSize: 20,
          cursor: reset ? null : nextCursor,
        });
        setSports((prev) => (reset ? res.items : [...prev, ...res.items]));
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
    [currentUser, isTrainee, statusFilter]
  );

  useEffect(() => {
    let cancelled = false;
    if (!debouncedQuery) {
      setIsSearchingServer(false);
      void loadSports(true);
      return;
    }

    setIsSearchingServer(true);
    setLoading(true);
    setError(null);
    setHasMore(false);
    setCursor(null);

    void searchSportsGlobal(currentUser, debouncedQuery, isTrainee ? 'active' : statusFilter)
      .then((results) => {
        if (!cancelled) {
          setSports(results);
          setHasPendingSync(results.some((s) => s.pendingSync));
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
  }, [debouncedQuery, currentUser, isTrainee, statusFilter, loadSports]);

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
        void loadSports(true);
      }
    },
    [debouncedQuery, loadSports, loadSummary]
  );

  const handleConfirmArchiveToggle = async () => {
    if (!confirmArchiveTarget || !isAdmin) return;
    setArchiveBusy(true);
    setError(null);
    setNotice(null);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const nextActive = !confirmArchiveTarget.active;
      await toggleSportActiveAsAdmin(currentUser, confirmArchiveTarget, nextActive);
      setConfirmArchiveTarget(null);
      if (queuedOffline) {
        setHasPendingSync(true);
        setNotice('تم حفظ التعديل محلياً بانتظار المزامنة فور عودة الاتصال بالإنترنت.');
      }
      await loadSummary();
      if (debouncedQuery) {
        const refreshed = await searchSportsGlobal(currentUser, debouncedQuery, statusFilter);
        setSports(refreshed);
      } else {
        await loadSports(true);
      }
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setArchiveBusy(false);
    }
  };

  const totalCount = summary?.totalSports ?? sports.length;
  const activeCount = summary?.activeSports ?? sports.filter((s) => s.active).length;
  const archivedCount = Math.max(0, totalCount - activeCount);

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">الأنشطة الرياضية</h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            {isAdmin
              ? 'إدارة أنشطة النادي (جيم، ملاكمة، كونغ فو، سباحة، زومبا...)، السعة القصوى، والمدربين الافتراضيين.'
              : 'دليل الأنشطة الرياضية المتاحة في النادي وسعة كل نشاط والمدربين المشرفين عليه.'}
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

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] inline-flex items-center gap-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>نشاط جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Row (Admin & Staff — 1 read via summary/operations) */}
      {(isAdmin || isStaff) && (
        <section className="grid grid-cols-1 min-[340px]:grid-cols-3 gap-3 sm:gap-4">
          {[
            { label: 'إجمالي الأنشطة', value: totalCount, accent: 'text-white' },
            { label: 'الأنشطة النشطة', value: activeCount, accent: 'text-[#C9A84C]' },
            { label: 'الأنشطة المؤرشفة', value: archivedCount, accent: 'text-zinc-400' },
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

      {/* Filter Tabs & Global Search Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {!isTrainee && (
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900 overflow-x-auto max-w-full">
            {(
              [
                { value: 'all', label: 'الكل' },
                { value: 'active', label: 'النشطة' },
                { value: 'archived', label: 'المؤرشفة' },
              ] as { value: SportStatusFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setStatusFilter(tab.value)}
                className={`min-h-[38px] px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث شامل في كل الأنشطة الرياضية..."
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
            نتائج البحث الشامل لـ &ldquo;{debouncedQuery}&rdquo;: {sports.length}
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
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-zinc-900 shrink-0" />
                  <div className="space-y-2">
                    <div className="h-3.5 w-32 rounded bg-zinc-900" />
                    <div className="h-3 w-48 rounded bg-zinc-900" />
                  </div>
                </div>
                <div className="h-3.5 w-16 rounded bg-zinc-900 shrink-0" />
              </div>
            ))}
          </div>
        ) : sports.length === 0 ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <Dumbbell className="w-10 h-10 text-zinc-700 mx-auto" />
            <h3 className="text-base font-bold text-white">لا توجد أنشطة رياضية مطابقة</h3>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
              {isAdmin && !debouncedQuery
                ? 'ابدأ بإضافة الأنشطة المتوفرة في النادي مثل الجيم، الملاكمة، الكونغ فو، السباحة، والزومبا.'
                : 'جرّب تغيير عبارة البحث أو عامل التصفية.'}
            </p>
            {isAdmin && !debouncedQuery && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer mt-2"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة أول نشاط</span>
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
                    <th className="py-3.5 px-5">النشاط الرياضي</th>
                    <th className="py-3.5 px-4">السعة القصوى</th>
                    <th className="py-3.5 px-4">المدربون الافتراضيون</th>
                    <th className="py-3.5 px-4">الحالة</th>
                    <th className="py-3.5 px-4">آخر تحديث</th>
                    {isAdmin && <th className="py-3.5 px-5 text-left">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/90 text-sm">
                  {sports.map((sport) => (
                    <tr key={sport.id} className="hover:bg-zinc-900/40 transition-colors">
                      <td className="py-3.5 px-5 max-w-sm">
                        <div className="flex items-start gap-3">
                          <SportIcon icon={sport.icon} color={sport.color} size="md" />
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-bold text-white truncate">{sport.name}</p>
                            <p className="text-xs text-zinc-400 line-clamp-2">
                              {sport.description || 'بدون وصف إضافي'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-zinc-200 font-semibold tabular-nums whitespace-nowrap">
                        {sport.maxCapacity} متدرب
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-300 max-w-xs">
                        {sport.defaultCoachNames.length > 0 ? (
                          <span className="line-clamp-2">
                            {sport.defaultCoachNames.join(' · ')}
                          </span>
                        ) : (
                          <span className="text-zinc-500">لم يُعيّن مدرب بعد</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <span className={sport.active ? 'text-emerald-400' : 'text-zinc-500'}>
                            {sport.active ? 'نشط' : 'مؤرشف'}
                          </span>
                          {sport.pendingSync && (
                            <>
                              <span className="text-zinc-600" aria-hidden="true">·</span>
                              <span className="text-[#C9A84C]">بانتظار المزامنة</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                        {formatCairoDate(sport.updatedAt)}
                      </td>
                      {isAdmin && (
                        <td className="py-3.5 px-5">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingSport(sport)}
                              title="تعديل النشاط"
                              aria-label={`تعديل ${sport.name}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmArchiveTarget(sport)}
                              title={sport.active ? 'أرشفة النشاط' : 'استعادة النشاط'}
                              aria-label={sport.active ? `أرشفة ${sport.name}` : `استعادة ${sport.name}`}
                              className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                sport.active
                                  ? 'text-zinc-400 hover:text-[#e05252] hover:bg-[#A52A2A]/15'
                                  : 'text-emerald-400 hover:bg-emerald-950/60'
                              }`}
                            >
                              {sport.active ? (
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
              {sports.map((sport) => (
                <article
                  key={sport.id}
                  className="p-3.5 sm:p-4 sm:rounded-lg sm:border sm:border-zinc-900 bg-[#0b0b0d] space-y-3 min-w-0 flex flex-col justify-between"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2.5 min-w-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <SportIcon icon={sport.icon} color={sport.color} size="md" />
                        <div className="min-w-0">
                          <h3 className="font-bold text-white text-sm truncate">{sport.name}</h3>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 tabular-nums">
                            <span>السعة: {sport.maxCapacity}</span>
                            <span aria-hidden="true">·</span>
                            <span className={sport.active ? 'text-emerald-400 font-semibold' : 'text-zinc-500'}>
                              {sport.active ? 'نشط' : 'مؤرشف'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {sport.description && (
                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                        {sport.description}
                      </p>
                    )}

                    <div className="flex items-start gap-1.5 text-xs text-zinc-300">
                      <Users className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                      <span className="min-w-0 break-words">
                        {sport.defaultCoachNames.length > 0
                          ? sport.defaultCoachNames.join(' · ')
                          : 'لم يُعيّن مدرب افتراضي'}
                      </span>
                    </div>

                    {sport.pendingSync && (
                      <p className="text-[11px] font-semibold text-[#C9A84C]">
                        بانتظار المزامنة مع السحابة
                      </p>
                    )}
                  </div>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-900/80">
                      <button
                        type="button"
                        onClick={() => setEditingSport(sport)}
                        className="flex-1 min-w-[80px] min-h-[40px] rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmArchiveTarget(sport)}
                        className={`flex-1 min-w-[80px] min-h-[40px] rounded-lg border text-xs font-semibold cursor-pointer ${
                          sport.active
                            ? 'border-[#A52A2A]/60 text-[#e05252] hover:bg-[#A52A2A]/15'
                            : 'border-emerald-800 text-emerald-400 hover:bg-emerald-950/50'
                        }`}
                      >
                        {sport.active ? 'أرشفة' : 'استعادة'}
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
                  onClick={() => void loadSports(false, cursor)}
                  className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {loadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create / Edit Modal */}
      {(showCreateModal || editingSport) && isAdmin && (
        <SportModal
          adminProfile={currentUser}
          editingSport={editingSport}
          onClose={() => {
            setShowCreateModal(false);
            setEditingSport(null);
          }}
          onSaved={(queuedOffline) => {
            if (queuedOffline) {
              setHasPendingSync(true);
              setNotice('تم حفظ النشاط محلياً بانتظار المزامنة فور عودة الاتصال بالإنترنت.');
            }
            handleRefresh(queuedOffline);
          }}
        />
      )}

      {/* Archive / Restore Confirmation Modal (scrolls from top on short screens) */}
      {confirmArchiveTarget && isAdmin && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-sport-title"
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
                <h3 id="archive-sport-title" className="text-base font-bold text-white">
                  {confirmArchiveTarget.active ? 'تأكيد أرشفة النشاط' : 'تأكيد استعادة النشاط'}
                </h3>
              </div>

              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {confirmArchiveTarget.active
                  ? `هل تريد أرشفة نشاط «${confirmArchiveTarget.name}»؟ سيتم إخفاؤه عن المتدربين والباقات الجديدة مع الحفاظ الكامل على السجلات التاريخية.`
                  : `هل تريد إعادة تفعيل نشاط «${confirmArchiveTarget.name}» وإظهاره مجدداً للمتدربين وفي الباقات؟`}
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
                      ? 'نعم، أرشفة النشاط'
                      : 'نعم، استعادة النشاط'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
