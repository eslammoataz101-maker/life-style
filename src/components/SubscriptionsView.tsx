import React, { useCallback, useEffect, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowUpCircle,
  Ban,
  Calendar,
  CloudOff,
  CreditCard,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Ticket,
  X,
  XCircle,
} from 'lucide-react';
import { getMemberById } from '../services/membersService';
import { getOperationsSummary } from '../services/sportsService';
import { hasPermission } from '../config/permissions';
import {
  diffDaysBetweenKeys,
  listPaymentsPaginated,
  listSubscriptionsPaginated,
  searchPaymentsGlobal,
  searchSubscriptionsGlobal,
  type PaymentMethodFilter,
  type PaymentStatusFilter,
  type SubscriptionStatusFilter,
} from '../services/subscriptionsService';
import type { SystemSettings, UserAccount } from '../types/auth';
import {
  PAYMENT_METHOD_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type OperationsSummary,
  type PaymentRecord,
} from '../types/gym';
import type { PrintableReceiptData } from '../utils/financeExport';
import {
  formatEGP,
  getCairoTodayKey,
  translateFirebaseAuthError,
} from '../utils/validation';
import { getSubscriptionStatusColor } from './MemberProfileView';
import { ReceiptModal } from './ReceiptModal';
import {
  CancelSubscriptionModal,
  FreezeActionModal,
  PartialPaymentModal,
  VoidPaymentModal,
} from './SubscriptionActionModals';
import { SubscriptionModal } from './SubscriptionModal';

interface SubscriptionsViewProps {
  currentUser: UserAccount;
  settings?: SystemSettings | null;
  onDataChanged?: () => void;
}

const SUB_STATUS_TABS: { value: SubscriptionStatusFilter; label: string }[] = [
  { value: 'all', label: 'الكل' },
  { value: 'active', label: 'نشط' },
  { value: 'expiring', label: 'قارب الانتهاء' },
  { value: 'expired', label: 'منتهي' },
  { value: 'frozen', label: 'مجمّد' },
  { value: 'with_debt', label: 'عليه متبقي' },
  { value: 'cancelled', label: 'ملغي' },
];

export const SubscriptionsView: React.FC<SubscriptionsViewProps> = ({
  currentUser,
  settings = null,
  onDataChanged,
}) => {
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const isCoach = currentUser.role === 'coach';
  const todayKey = getCairoTodayKey();

  const [section, setSection] = useState<'subscriptions' | 'payments'>('subscriptions');
  const [receiptPreview, setReceiptPreview] = useState<PrintableReceiptData | null>(null);

  // Operations summary
  const [summary, setSummary] = useState<OperationsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(isAdminOrStaff);

  // Subscriptions state
  const [subFilter, setSubFilter] = useState<SubscriptionStatusFilter>('all');
  const [subSearch, setSubSearch] = useState('');
  const [subDebounced, setSubDebounced] = useState('');
  const [subscriptions, setSubscriptions] = useState<MemberSubscriptionRecord[]>([]);
  const [subCursor, setSubCursor] = useState<DocumentSnapshot | null>(null);
  const [subHasMore, setSubHasMore] = useState(false);
  const [subLoading, setSubLoading] = useState(true);
  const [subLoadingMore, setSubLoadingMore] = useState(false);
  const [subSearching, setSubSearching] = useState(false);

  // Payments state
  const [payStatusFilter, setPayStatusFilter] = useState<PaymentStatusFilter>('all');
  const [payMethodFilter, setPayMethodFilter] = useState<PaymentMethodFilter>('all');
  const [paySearch, setPaySearch] = useState('');
  const [payDebounced, setPayDebounced] = useState('');
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [payCursor, setPayCursor] = useState<DocumentSnapshot | null>(null);
  const [payHasMore, setPayHasMore] = useState(false);
  const [payLoading, setPayLoading] = useState(false);
  const [payLoadingMore, setPayLoadingMore] = useState(false);
  const [paySearching, setPaySearching] = useState(false);

  const [hasPendingSync, setHasPendingSync] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Active Modals
  const [subModalConfig, setSubModalConfig] = useState<{
    mode: 'new' | 'renewal' | 'upgrade';
    member?: MemberProfile | null;
    previousSub?: MemberSubscriptionRecord | null;
  } | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [freezeTarget, setFreezeTarget] = useState<MemberSubscriptionRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MemberSubscriptionRecord | null>(null);
  const [partialPayTarget, setPartialPayTarget] = useState<MemberSubscriptionRecord | null>(null);
  const [voidPayTarget, setVoidPayTarget] = useState<PaymentRecord | null>(null);

  // Debounce searches
  useEffect(() => {
    const t = window.setTimeout(() => setSubDebounced(subSearch.trim()), 350);
    return () => window.clearTimeout(t);
  }, [subSearch]);

  useEffect(() => {
    const t = window.setTimeout(() => setPayDebounced(paySearch.trim()), 350);
    return () => window.clearTimeout(t);
  }, [paySearch]);

  const loadSummary = useCallback(async () => {
    if (!isAdminOrStaff) return;
    setLoadingSummary(true);
    try {
      const data = await getOperationsSummary();
      setSummary(data);
    } catch {
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [isAdminOrStaff]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadSubscriptions = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (reset) {
        setSubLoading(true);
        setError(null);
      } else {
        setSubLoadingMore(true);
      }
      try {
        const res = await listSubscriptionsPaginated(currentUser, {
          statusFilter: subFilter,
          pageSize: 20,
          cursor: reset ? null : nextCursor,
        });
        setSubscriptions((prev) => (reset ? res.items : [...prev, ...res.items]));
        setSubCursor(res.lastDoc);
        setSubHasMore(res.hasMore);
        setHasPendingSync(res.hasPendingWrites);
      } catch (err) {
        setError(translateFirebaseAuthError(err).message);
      } finally {
        setSubLoading(false);
        setSubLoadingMore(false);
      }
    },
    [currentUser, subFilter]
  );

  useEffect(() => {
    if (section !== 'subscriptions') return;
    let cancelled = false;
    if (!subDebounced) {
      setSubSearching(false);
      void loadSubscriptions(true);
      return;
    }

    setSubSearching(true);
    setSubLoading(true);
    setError(null);
    setSubHasMore(false);
    setSubCursor(null);

    void searchSubscriptionsGlobal(currentUser, subDebounced, subFilter)
      .then((results) => {
        if (!cancelled) {
          setSubscriptions(results);
          setHasPendingSync(results.some((s) => s.pendingSync));
        }
      })
      .catch((err) => {
        if (!cancelled) setError(translateFirebaseAuthError(err).message);
      })
      .finally(() => {
        if (!cancelled) setSubLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [section, subDebounced, subFilter, currentUser, loadSubscriptions]);

  const loadPayments = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (isCoach) return;
      if (reset) {
        setPayLoading(true);
        setError(null);
      } else {
        setPayLoadingMore(true);
      }
      try {
        const res = await listPaymentsPaginated(currentUser, {
          statusFilter: payStatusFilter,
          methodFilter: payMethodFilter,
          pageSize: 20,
          cursor: reset ? null : nextCursor,
        });
        setPayments((prev) => (reset ? res.items : [...prev, ...res.items]));
        setPayCursor(res.lastDoc);
        setPayHasMore(res.hasMore);
        setHasPendingSync(res.hasPendingWrites);
      } catch (err) {
        setError(translateFirebaseAuthError(err).message);
      } finally {
        setPayLoading(false);
        setPayLoadingMore(false);
      }
    },
    [currentUser, isCoach, payStatusFilter, payMethodFilter]
  );

  useEffect(() => {
    if (section !== 'payments' || isCoach) return;
    let cancelled = false;
    if (!payDebounced) {
      setPaySearching(false);
      void loadPayments(true);
      return;
    }

    setPaySearching(true);
    setPayLoading(true);
    setError(null);
    setPayHasMore(false);
    setPayCursor(null);

    void searchPaymentsGlobal(currentUser, payDebounced, {
      statusFilter: payStatusFilter,
      methodFilter: payMethodFilter,
    })
      .then((results) => {
        if (!cancelled) {
          setPayments(results);
          setHasPendingSync(results.some((p) => p.pendingSync));
        }
      })
      .catch((err) => {
        if (!cancelled) setError(translateFirebaseAuthError(err).message);
      })
      .finally(() => {
        if (!cancelled) setPayLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [section, isCoach, payDebounced, payStatusFilter, payMethodFilter, currentUser, loadPayments]);

  const handleRefresh = useCallback(
    (preserveNotice = false) => {
      if (!preserveNotice) setNotice(null);
      void loadSummary();
      if (section === 'subscriptions') {
        if (subDebounced) {
          setSubSearch('');
          setSubDebounced('');
        } else {
          void loadSubscriptions(true);
        }
      } else if (!isCoach) {
        if (payDebounced) {
          setPaySearch('');
          setPayDebounced('');
        } else {
          void loadPayments(true);
        }
      }
    },
    [section, isCoach, subDebounced, payDebounced, loadSummary, loadSubscriptions, loadPayments]
  );

  const openRenewOrUpgrade = async (
    sub: MemberSubscriptionRecord,
    mode: 'renewal' | 'upgrade'
  ) => {
    setActionLoadingId(sub.id);
    setError(null);
    try {
      const member = await getMemberById(sub.memberId);
      if (!member) {
        setError('تعذر العثور على ملف العضو المرتبط بهذا الاشتراك.');
        return;
      }
      setSubModalConfig({ mode, member, previousSub: sub });
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            الاشتراكات والمدفوعات
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            {isAdminOrStaff
              ? 'تسجيل الاشتراكات، التجديد، الترقية، التجميد، تحصيل الدفعات الجزئية، وإدارة إيصالات الدفع.'
              : isCoach
                ? 'متابعة حالة اشتراكات متدربيك المعيّنين وتواريخ الانتهاء والحصص المتبقية.'
                : 'سجل اشتراكاتك الحالية والسابقة وإيصالات المدفوعات المسجلة.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleRefresh(false)}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white hover:border-zinc-700 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${
                (section === 'subscriptions' ? subLoading : payLoading) ? 'animate-spin' : ''
              }`}
            />
            <span>تحديث</span>
          </button>

          {isAdminOrStaff && (
            <button
              type="button"
              onClick={() => setSubModalConfig({ mode: 'new' })}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] inline-flex items-center gap-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>اشتراك جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip (Admin & Staff — 1 read via summary/operations) */}
      {isAdminOrStaff && (
        <section className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[
            {
              label: 'الاشتراكات النشطة',
              value: summary?.activeSubscriptions ?? 0,
              accent: 'text-emerald-400',
            },
            {
              label: 'قاربت على الانتهاء',
              value: summary?.expiringMembers ?? 0,
              accent: 'text-[#C9A84C]',
            },
            {
              label: 'المجمّدة حالياً',
              value: summary?.frozenMembers ?? 0,
              accent: 'text-sky-400',
            },
            {
              label: 'الاشتراكات المنتهية',
              value: summary?.expiredMembers ?? 0,
              accent: 'text-[#e05252]',
            },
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

      {/* Primary Section Switcher: Subscriptions vs Payments Ledger */}
      {!isCoach && (
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900 max-w-full">
          <button
            type="button"
            onClick={() => setSection('subscriptions')}
            className={`min-h-[40px] px-4 rounded-md text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              section === 'subscriptions'
                ? 'bg-[#C9A84C] text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Ticket className="w-4 h-4" />
            <span>الاشتراكات</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('payments')}
            className={`min-h-[40px] px-4 rounded-md text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              section === 'payments'
                ? 'bg-[#C9A84C] text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>سجل المدفوعات</span>
          </button>
        </div>
      )}

      {/* Pending Sync / Notice Banner */}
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

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span className="break-words min-w-0">{error}</span>
        </div>
      )}

      {/* ====================================================================
       * SECTION A: SUBSCRIPTIONS
       * ================================================================== */}
      {section === 'subscriptions' ? (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900 overflow-x-auto max-w-full">
              {SUB_STATUS_TABS.filter((t) => !(isCoach && t.value === 'with_debt')).map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setSubFilter(tab.value)}
                  className={`min-h-[38px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    subFilter === tab.value
                      ? 'bg-[#C9A84C] text-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-80">
              <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
                placeholder="بحث باسم العضو أو الباقة أو النشاط..."
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-10 pl-9 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
              {subSearch && (
                <button
                  type="button"
                  onClick={() => setSubSearch('')}
                  aria-label="مسح البحث"
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
            {subLoading ? (
              <div className="divide-y divide-zinc-900">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="p-4 flex items-center justify-between gap-4 animate-pulse">
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-44 rounded bg-zinc-900" />
                      <div className="h-3 w-56 rounded bg-zinc-900" />
                    </div>
                    <div className="h-4 w-20 rounded bg-zinc-900" />
                  </div>
                ))}
              </div>
            ) : subscriptions.length === 0 ? (
              <div className="p-8 sm:p-12 text-center space-y-3">
                <Ticket className="w-10 h-10 text-zinc-700 mx-auto" />
                <h3 className="text-base font-bold text-white">لا توجد اشتراكات مطابقة</h3>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
                  {isAdminOrStaff && subFilter === 'all' && !subDebounced
                    ? 'ابدأ بتسجيل أول اشتراك لأحد الأعضاء وربطه بالباقة والدفعة المالية.'
                    : 'جرّب تغيير حالة التصفية أو عبارة البحث.'}
                </p>
                {isAdminOrStaff && subFilter === 'all' && !subDebounced && (
                  <button
                    type="button"
                    onClick={() => setSubModalConfig({ mode: 'new' })}
                    className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer mt-2"
                  >
                    <Plus className="w-4 h-4" />
                    <span>تسجيل أول اشتراك</span>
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
                        <th className="py-3.5 px-5">العضو والباقة</th>
                        <th className="py-3.5 px-4">المدة / الحصص</th>
                        {!isCoach && <th className="py-3.5 px-4">المالي (ج.م)</th>}
                        <th className="py-3.5 px-4">الحالة</th>
                        {isAdminOrStaff && <th className="py-3.5 px-5 text-left">إجراءات</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-900/90 text-sm">
                      {subscriptions.map((sub) => {
                        const daysLeft = diffDaysBetweenKeys(todayKey, sub.endDate);
                        const sessionsLeft = Math.max(0, sub.totalSessions - sub.usedSessions);
                        const isFrozen = sub.status === 'frozen';
                        const isCancelled = sub.status === 'cancelled';

                        return (
                          <tr key={sub.id} className="hover:bg-zinc-900/40 transition-colors">
                            <td className="py-3.5 px-5 max-w-xs">
                              <p className="font-bold text-white truncate">{sub.memberName}</p>
                              <p className="text-xs text-[#C9A84C] truncate">{sub.planName}</p>
                              <p className="text-[11px] text-zinc-500 truncate">
                                {sub.sportNames.join(' · ')}
                              </p>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap text-xs tabular-nums">
                              <p className="text-zinc-200 font-mono-num">
                                {sub.startDate} ← {sub.endDate}
                              </p>
                              <p className="text-[11px] text-zinc-400">
                                {sub.type === 'sessions'
                                  ? `متبقي ${sessionsLeft} من ${sub.totalSessions} حصة`
                                  : daysLeft >= 0
                                    ? `متبقي ${daysLeft} يوم`
                                    : `منتهي منذ ${Math.abs(daysLeft)} يوم`}
                              </p>
                            </td>

                            {!isCoach && (
                              <td className="py-3.5 px-4 whitespace-nowrap text-xs tabular-nums">
                                <p className="font-bold text-white">
                                  الصافي: {formatEGP(sub.finalPriceEgp)}
                                </p>
                                <p className="text-emerald-400">
                                  المدفوع: {formatEGP(sub.paidAmountEgp)}
                                </p>
                                {sub.remainingAmountEgp > 0 && !isCancelled && (
                                  <p className="text-[#e05252] font-bold">
                                    متبقي: {formatEGP(sub.remainingAmountEgp)}
                                  </p>
                                )}
                              </td>
                            )}

                            <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                              <p className={`font-bold ${getSubscriptionStatusColor(sub.status)}`}>
                                {SUBSCRIPTION_STATUS_LABELS_AR[sub.status]}
                              </p>
                              {isFrozen && sub.frozenAt && (
                                <p className="text-[11px] text-sky-400 tabular-nums">
                                  منذ {sub.frozenAt}
                                </p>
                              )}
                              {isCancelled && sub.cancelReason && (
                                <p className="text-[11px] text-zinc-500 max-w-[160px] truncate">
                                  {sub.cancelReason}
                                </p>
                              )}
                            </td>

                            {isAdminOrStaff && (
                              <td className="py-3.5 px-5">
                                <div className="flex items-center justify-end gap-1">
                                  {sub.remainingAmountEgp > 0 && !isCancelled && (
                                    <button
                                      type="button"
                                      onClick={() => setPartialPayTarget(sub)}
                                      title="تحصيل دفعة متبقية"
                                      aria-label={`سداد متبقي ${sub.memberName}`}
                                      className="min-h-[36px] px-2.5 rounded-lg bg-emerald-950/60 border border-emerald-800/70 text-emerald-300 hover:bg-emerald-900/60 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <CreditCard className="w-3.5 h-3.5" />
                                      <span>سداد</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    disabled={actionLoadingId === sub.id}
                                    onClick={() => void openRenewOrUpgrade(sub, 'renewal')}
                                    title="تجديد الاشتراك"
                                    aria-label={`تجديد ${sub.memberName}`}
                                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-300 hover:text-[#C9A84C] hover:bg-zinc-800 cursor-pointer"
                                  >
                                    <RotateCcw className="w-4 h-4" />
                                  </button>

                                  {!isCancelled && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={actionLoadingId === sub.id}
                                        onClick={() => void openRenewOrUpgrade(sub, 'upgrade')}
                                        title="ترقية الباقة"
                                        aria-label={`ترقية ${sub.memberName}`}
                                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-300 hover:text-[#C9A84C] hover:bg-zinc-800 cursor-pointer"
                                      >
                                        <ArrowUpCircle className="w-4 h-4" />
                                      </button>

                                      {(isFrozen ||
                                        ((sub.status === 'active' || sub.status === 'expiring') &&
                                          sub.allowedFreezeDays > sub.usedFreezeDays)) && (
                                        <button
                                          type="button"
                                          onClick={() => setFreezeTarget(sub)}
                                          title={isFrozen ? 'فك التجميد' : 'تجميد الاشتراك'}
                                          aria-label={isFrozen ? `فك تجميد ${sub.memberName}` : `تجميد ${sub.memberName}`}
                                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-sky-400 hover:bg-sky-950/60 cursor-pointer"
                                        >
                                          {isFrozen ? (
                                            <PlayCircle className="w-4 h-4" />
                                          ) : (
                                            <PauseCircle className="w-4 h-4" />
                                          )}
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() => setCancelTarget(sub)}
                                        title="إلغاء الاشتراك"
                                        aria-label={`إلغاء اشتراك ${sub.memberName}`}
                                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-[#e05252] hover:bg-[#A52A2A]/15 cursor-pointer"
                                      >
                                        <XCircle className="w-4 h-4" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Cards below lg (< 1024px) */}
                <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-3 sm:p-3">
                  {subscriptions.map((sub) => {
                    const daysLeft = diffDaysBetweenKeys(todayKey, sub.endDate);
                    const sessionsLeft = Math.max(0, sub.totalSessions - sub.usedSessions);
                    const isFrozen = sub.status === 'frozen';
                    const isCancelled = sub.status === 'cancelled';

                    return (
                      <article
                        key={sub.id}
                        className="p-3.5 sm:p-4 sm:rounded-lg sm:border sm:border-zinc-900 bg-[#0b0b0d] space-y-3 min-w-0 flex flex-col justify-between"
                      >
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="font-bold text-white text-sm truncate">
                                {sub.memberName}
                              </h3>
                              <p className="text-xs font-semibold text-[#C9A84C] truncate">
                                {sub.planName}
                              </p>
                            </div>
                            <span
                              className={`text-xs font-bold shrink-0 ${getSubscriptionStatusColor(
                                sub.status
                              )}`}
                            >
                              {SUBSCRIPTION_STATUS_LABELS_AR[sub.status]}
                            </span>
                          </div>

                          <div className="text-xs text-zinc-300 space-y-1 tabular-nums">
                            <p className="flex items-center gap-1.5 text-zinc-400 font-mono-num">
                              <Calendar className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                              <span>
                                {sub.startDate} ← {sub.endDate}
                              </span>
                            </p>
                            <p>
                              {sub.type === 'sessions'
                                ? `الحصص المتبقية: ${sessionsLeft} من ${sub.totalSessions}`
                                : daysLeft >= 0
                                  ? `المتبقي: ${daysLeft} يوم`
                                  : `منتهي منذ ${Math.abs(daysLeft)} يوم`}
                            </p>
                            {!isCoach && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                                <span>الصافي: {formatEGP(sub.finalPriceEgp)}</span>
                                <span className="text-emerald-400">
                                  مدفوع: {formatEGP(sub.paidAmountEgp)}
                                </span>
                                {sub.remainingAmountEgp > 0 && !isCancelled && (
                                  <span className="text-[#e05252] font-bold">
                                    متبقي: {formatEGP(sub.remainingAmountEgp)}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {isAdminOrStaff && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-900/80">
                            {sub.remainingAmountEgp > 0 && !isCancelled && (
                              <button
                                type="button"
                                onClick={() => setPartialPayTarget(sub)}
                                className="flex-1 min-w-[74px] min-h-[38px] px-2 rounded-lg bg-emerald-950/60 border border-emerald-800/70 text-xs font-bold text-emerald-300 cursor-pointer"
                              >
                                سداد
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={actionLoadingId === sub.id}
                              onClick={() => void openRenewOrUpgrade(sub, 'renewal')}
                              className="flex-1 min-w-[70px] min-h-[38px] px-2 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                            >
                              تجديد
                            </button>
                            {!isCancelled && (
                              <>
                                <button
                                  type="button"
                                  disabled={actionLoadingId === sub.id}
                                  onClick={() => void openRenewOrUpgrade(sub, 'upgrade')}
                                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                                >
                                  ترقية
                                </button>
                                {(isFrozen ||
                                  ((sub.status === 'active' || sub.status === 'expiring') &&
                                    sub.allowedFreezeDays > sub.usedFreezeDays)) && (
                                  <button
                                    type="button"
                                    onClick={() => setFreezeTarget(sub)}
                                    className="min-h-[38px] px-2.5 rounded-lg border border-sky-800/70 text-xs font-semibold text-sky-300 cursor-pointer"
                                  >
                                    {isFrozen ? 'فك تجميد' : 'تجميد'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setCancelTarget(sub)}
                                  className="min-h-[38px] px-2.5 rounded-lg border border-[#A52A2A]/60 text-xs font-semibold text-[#e05252] cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>

                {subHasMore && !subSearching && (
                  <div className="p-4 border-t border-zinc-900 text-center">
                    <button
                      type="button"
                      disabled={subLoadingMore}
                      onClick={() => void loadSubscriptions(false, subCursor)}
                      className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 cursor-pointer"
                    >
                      {subLoadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* ====================================================================
         * SECTION B: APPEND-ONLY PAYMENTS LEDGER
         * ================================================================== */
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900">
                {(
                  [
                    { value: 'all', label: 'الكل' },
                    { value: 'completed', label: 'مكتملة' },
                    { value: 'voided', label: 'مبطَلة' },
                  ] as { value: PaymentStatusFilter; label: string }[]
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setPayStatusFilter(tab.value)}
                    className={`min-h-[38px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      payStatusFilter === tab.value
                        ? 'bg-[#C9A84C] text-black'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="تصفية حسب طريقة الدفع"
                value={payMethodFilter}
                onChange={(e) => setPayMethodFilter(e.target.value as PaymentMethodFilter)}
                className="min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none cursor-pointer"
              >
                <option value="all">كل طرق الدفع</option>
                <option value="cash">نقدي (كاش)</option>
                <option value="vodafone_cash">فودافون كاش</option>
                <option value="instapay">إنستا باي</option>
                <option value="card">بطاقة بنكية</option>
              </select>
            </div>

            <div className="relative w-full lg:w-80">
              <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={paySearch}
                onChange={(e) => setPaySearch(e.target.value)}
                placeholder="بحث برقم الإيصال أو اسم العضو..."
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-10 pl-9 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
              {paySearch && (
                <button
                  type="button"
                  onClick={() => setPaySearch('')}
                  aria-label="مسح البحث"
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
            {payLoading ? (
              <div className="divide-y divide-zinc-900">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="p-4 flex items-center justify-between gap-4 animate-pulse">
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-44 rounded bg-zinc-900" />
                      <div className="h-3 w-52 rounded bg-zinc-900" />
                    </div>
                    <div className="h-4 w-20 rounded bg-zinc-900" />
                  </div>
                ))}
              </div>
            ) : payments.length === 0 ? (
              <div className="p-8 sm:p-12 text-center space-y-3">
                <Receipt className="w-10 h-10 text-zinc-700 mx-auto" />
                <h3 className="text-base font-bold text-white">لا توجد مدفوعات مسجلة</h3>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
                  تُسجَّل الإيصالات هنا تلقائياً عند إنشاء اشتراك أو تحصيل دفعة متبقية، ولا تُحذف نهائياً.
                </p>
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-900 text-xs font-semibold text-zinc-400">
                        <th className="py-3.5 px-5">رقم الإيصال</th>
                        <th className="py-3.5 px-4">العضو والبيان</th>
                        <th className="py-3.5 px-4">طريقة الدفع</th>
                        <th className="py-3.5 px-4">التاريخ</th>
                        <th className="py-3.5 px-4">المبلغ</th>
                        <th className="py-3.5 px-4">الحالة</th>
                        <th className="py-3.5 px-5 text-left">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-900/90 text-sm">
                      {payments.map((p) => (
                        <tr key={p.id} className="hover:bg-zinc-900/40 transition-colors">
                          <td className="py-3.5 px-5 font-mono-num text-xs text-[#C9A84C] whitespace-nowrap">
                            {p.receiptNumber}
                          </td>
                          <td className="py-3.5 px-4 max-w-xs">
                            <p className="font-bold text-white truncate">{p.memberName}</p>
                            <p className="text-xs text-zinc-400 truncate">{p.notes || '—'}</p>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-zinc-300 whitespace-nowrap">
                            {PAYMENT_METHOD_LABELS_AR[p.method]}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-zinc-400 font-mono-num whitespace-nowrap">
                            {p.paymentDate}
                          </td>
                          <td
                            className={`py-3.5 px-4 font-extrabold tabular-nums whitespace-nowrap ${
                              p.status === 'voided'
                                ? 'text-zinc-500 line-through'
                                : 'text-[#C9A84C]'
                            }`}
                          >
                            {formatEGP(p.amountEgp)}
                          </td>
                          <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                            {p.status === 'completed' ? (
                              <span className="text-emerald-400 font-semibold">مكتملة</span>
                            ) : (
                              <div>
                                <span className="text-[#e05252] font-semibold">مبطَلة</span>
                                <p className="text-[11px] text-zinc-500 max-w-[160px] truncate">
                                  {p.voidReason}
                                </p>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-5 text-left">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setReceiptPreview({
                                    receiptNumber: p.receiptNumber,
                                    title: 'دفعة اشتراك نادي',
                                    customerName: p.memberName,
                                    dateKey: p.paymentDate,
                                    amountEgp: p.amountEgp,
                                    method: p.method,
                                    status: p.status,
                                    voidReason: p.voidReason,
                                    notes: p.notes,
                                  })
                                }
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#C9A84C]/45 text-xs font-semibold text-[#C9A84C] hover:bg-[#C9A84C]/15 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>إيصال</span>
                              </button>
                              {hasPermission(currentUser, 'payments.void') && p.status === 'completed' && p.kind !== 'reversal' && (
                                <button
                                  type="button"
                                  onClick={() => setVoidPayTarget(p)}
                                  className="min-h-[36px] px-3 rounded-lg border border-[#A52A2A]/60 text-xs font-semibold text-[#e05252] hover:bg-[#A52A2A]/15 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>إبطال</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Cards below lg */}
                <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-3 sm:p-3">
                  {payments.map((p) => (
                    <article
                      key={p.id}
                      className="p-3.5 sm:p-4 sm:rounded-lg sm:border sm:border-zinc-900 bg-[#0b0b0d] space-y-2.5 min-w-0 flex flex-col justify-between"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-white text-sm truncate">{p.memberName}</p>
                            <p className="text-[11px] font-mono-num text-[#C9A84C]">
                              {p.receiptNumber}
                            </p>
                          </div>
                          <p
                            className={`text-base font-extrabold tabular-nums shrink-0 ${
                              p.status === 'voided'
                                ? 'text-zinc-500 line-through'
                                : 'text-[#C9A84C]'
                            }`}
                          >
                            {formatEGP(p.amountEgp)}
                          </p>
                        </div>

                        {p.notes && (
                          <p className="text-xs text-zinc-400 line-clamp-2">{p.notes}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-400 tabular-nums">
                          <span>{PAYMENT_METHOD_LABELS_AR[p.method]}</span>
                          <span>·</span>
                          <span className="font-mono-num">{p.paymentDate}</span>
                          <span>·</span>
                          <span
                            className={
                              p.status === 'completed'
                                ? 'text-emerald-400 font-semibold'
                                : 'text-[#e05252] font-semibold'
                            }
                          >
                            {p.status === 'completed' ? 'مكتملة' : 'مبطَلة'}
                          </span>
                        </div>

                        {p.status === 'voided' && p.voidReason && (
                          <p className="text-[11px] text-[#e05252]">السبب: {p.voidReason}</p>
                        )}
                      </div>

                      <div className="pt-2 border-t border-zinc-900/80 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setReceiptPreview({
                              receiptNumber: p.receiptNumber,
                              title: 'دفعة اشتراك نادي',
                              customerName: p.memberName,
                              dateKey: p.paymentDate,
                              amountEgp: p.amountEgp,
                              method: p.method,
                              status: p.status,
                              voidReason: p.voidReason,
                              notes: p.notes,
                            })
                          }
                          className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#C9A84C]/45 text-xs font-semibold text-[#C9A84C] hover:bg-[#C9A84C]/15 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>طباعة إيصال</span>
                        </button>
                        {hasPermission(currentUser, 'payments.void') && p.status === 'completed' && p.kind !== 'reversal' && (
                          <button
                            type="button"
                            onClick={() => setVoidPayTarget(p)}
                            className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#A52A2A]/60 text-xs font-semibold text-[#e05252] hover:bg-[#A52A2A]/15 cursor-pointer"
                          >
                            إبطال (Void)
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>

                {payHasMore && !paySearching && (
                  <div className="p-4 border-t border-zinc-900 text-center">
                    <button
                      type="button"
                      disabled={payLoadingMore}
                      onClick={() => void loadPayments(false, payCursor)}
                      className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 cursor-pointer"
                    >
                      {payLoadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Subscribe / Renew / Upgrade Modal */}
      {subModalConfig && isAdminOrStaff && (
        <SubscriptionModal
          actorProfile={currentUser}
          mode={subModalConfig.mode}
          initialMember={subModalConfig.member}
          previousSubscription={subModalConfig.previousSub}
          onClose={() => setSubModalConfig(null)}
          onSaved={({ queuedOffline, receiptNumber }) => {
            setNotice(
              queuedOffline
                ? 'تم حفظ الاشتراك محلياً بانتظار المزامنة.'
                : receiptNumber
                  ? `تم تسجيل الاشتراك وإصدار الإيصال رقم (${receiptNumber}) بنجاح.`
                  : 'تم تسجيل الاشتراك بنجاح.'
            );
            handleRefresh(true);
            onDataChanged?.();
          }}
        />
      )}

      {/* Freeze / Unfreeze Modal */}
      {freezeTarget && isAdminOrStaff && (
        <FreezeActionModal
          actorProfile={currentUser}
          subscription={freezeTarget}
          onClose={() => setFreezeTarget(null)}
          onDone={(msg, queuedOffline) => {
            setNotice(queuedOffline ? 'تم حفظ التعديل محلياً بانتظار المزامنة.' : msg);
            handleRefresh(true);
            onDataChanged?.();
          }}
        />
      )}

      {/* Cancel Subscription Modal */}
      {cancelTarget && isAdminOrStaff && (
        <CancelSubscriptionModal
          actorProfile={currentUser}
          subscription={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onDone={(msg, queuedOffline) => {
            setNotice(queuedOffline ? 'تم حفظ الإلغاء محلياً بانتظار المزامنة.' : msg);
            handleRefresh(true);
            onDataChanged?.();
          }}
        />
      )}

      {/* Partial Payment Modal */}
      {partialPayTarget && isAdminOrStaff && (
        <PartialPaymentModal
          actorProfile={currentUser}
          subscription={partialPayTarget}
          onClose={() => setPartialPayTarget(null)}
          onDone={(msg, queuedOffline) => {
            setNotice(queuedOffline ? 'تم حفظ الدفعة محلياً بانتظار المزامنة.' : msg);
            handleRefresh(true);
            onDataChanged?.();
          }}
        />
      )}

      {/* Void Payment Modal (payments.void permission) */}
      {voidPayTarget && hasPermission(currentUser, 'payments.void') && (
        <VoidPaymentModal
          actorProfile={currentUser}
          payment={voidPayTarget}
          onClose={() => setVoidPayTarget(null)}
          onDone={(msg, queuedOffline) => {
            setNotice(queuedOffline ? 'تم حفظ الإبطال محلياً بانتظار المزامنة.' : msg);
            handleRefresh(true);
            onDataChanged?.();
          }}
        />
      )}

      {/* Arabic RTL Receipt Preview & Print Modal */}
      <ReceiptModal
        receipt={receiptPreview}
        settings={settings}
        onClose={() => setReceiptPreview(null)}
      />
    </div>
  );
};
