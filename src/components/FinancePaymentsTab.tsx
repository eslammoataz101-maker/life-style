import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  Filter,
  Info,
  Loader2,
  Lock,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { SystemSettings, UserAccount } from '../types/auth';
import {
  PAYMENT_KIND_LABELS_AR,
  PAYMENT_METHOD_LABELS_AR,
  type ManagedIncomeCategory,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type PaymentKind,
  type PaymentMethod,
  type PaymentRecord,
} from '../types/gym';
import { listUsersPaginated } from '../services/authService';
import {
  DEFAULT_FINANCE_SETTINGS,
  getFinanceSettings,
  listIncomeCategories,
} from '../services/financeConfigService';
import {
  listMemberSubscriptionsReadOnly,
  listMembersPaginated,
  searchMembersGlobal,
} from '../services/membersService';
import {
  listPaymentsPaginated,
  recordUnifiedPayment,
  searchPaymentsGlobal,
  type PaymentKindFilter,
  type PaymentMethodFilter,
  type PaymentStatusFilter,
} from '../services/subscriptionsService';
import type { PrintableReceiptData } from '../utils/financeExport';
import {
  formatEGP,
  getCairoTodayKey,
  parseLocalizedInt,
  toWesternDigits,
} from '../utils/validation';

interface FinancePaymentsTabProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
  externalOpenModalToken?: number;
  refreshToken?: number;
  onOpenReceipt: (receipt: PrintableReceiptData) => void;
  onRequestVoidPayment: (payment: PaymentRecord) => void;
  onSuccessToast: (message: string) => void;
}

export const FinancePaymentsTab: React.FC<FinancePaymentsTabProps> = ({
  currentUser,
  externalOpenModalToken = 0,
  refreshToken = 0,
  onOpenReceipt,
  onRequestVoidPayment,
  onSuccessToast,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const todayKey = getCairoTodayKey();

  // Ledger State
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchText, setSearchText] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [methodFilter, setMethodFilter] = useState<PaymentMethodFilter>('all');
  const [kindFilter, setKindFilter] = useState<PaymentKindFilter>('all');
  const [statusFilter, setStatusFilter] = useState<PaymentStatusFilter>('all');
  // Staff sees strictly their own recorded payments so they never view other staff's shift totals
  const [recordedByFilter, setRecordedByFilter] = useState<string>(isAdmin ? 'all' : currentUser.uid);
  const [subscriptionFilter, setSubscriptionFilter] = useState('');

  // Admin staff list for "recorded by" filter
  const [recorders, setRecorders] = useState<{ uid: string; name: string }[]>([]);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (externalOpenModalToken > 0) {
      setModalOpen(true);
    }
  }, [externalOpenModalToken]);

  // Load recorders list (Admin only)
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    Promise.all([
      listUsersPaginated(currentUser, { roleFilter: 'admin', pageSize: 30 }).catch(() => ({ items: [] })),
      listUsersPaginated(currentUser, { roleFilter: 'staff', pageSize: 50 }).catch(() => ({ items: [] })),
    ]).then(([adminsRes, staffRes]) => {
      if (cancelled) return;
      const map = new Map<string, string>();
      [...adminsRes.items, ...staffRes.items].forEach((u) => {
        map.set(u.uid, u.fullName || u.username);
      });
      setRecorders(
        Array.from(map.entries())
          .map(([uid, name]) => ({ uid, name }))
          .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
      );
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const fetchPayments = useCallback(
    async (append = false) => {
      setLoading(true);
      setError(null);
      try {
        const effectiveRecorder = isAdmin ? recordedByFilter : currentUser.uid;
        const filterOpts = {
          statusFilter,
          methodFilter,
          kindFilter,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          recordedByFilter: effectiveRecorder,
          subscriptionIdFilter: subscriptionFilter.trim() || undefined,
        };

        if (searchText.trim()) {
          const results = await searchPaymentsGlobal(currentUser, searchText, filterOpts);
          setPayments(results);
          setCursor(null);
          setHasMore(false);
          setFromCache(false);
        } else {
          const res = await listPaymentsPaginated(currentUser, {
            ...filterOpts,
            pageSize: 25,
            cursor: append ? cursor : null,
          });
          setPayments((prev) => (append ? [...prev, ...res.items] : res.items));
          setCursor(res.lastDoc);
          setHasMore(res.hasMore);
          setFromCache(res.fromCache);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تحميل سجل المدفوعات.');
      } finally {
        setLoading(false);
      }
    },
    [
      currentUser,
      isAdmin,
      searchText,
      dateFrom,
      dateTo,
      methodFilter,
      kindFilter,
      statusFilter,
      recordedByFilter,
      subscriptionFilter,
      cursor,
    ]
  );

  // Trigger fresh load when filter values or refreshToken change (not cursor)
  useEffect(() => {
    void fetchPayments(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    dateFrom,
    dateTo,
    methodFilter,
    kindFilter,
    statusFilter,
    recordedByFilter,
    subscriptionFilter,
    refreshToken,
  ]);

  const resetFilters = () => {
    setSearchText('');
    setDateFrom('');
    setDateTo('');
    setMethodFilter('all');
    setKindFilter('all');
    setStatusFilter('all');
    setRecordedByFilter(isAdmin ? 'all' : currentUser.uid);
    setSubscriptionFilter('');
  };

  // Filtered view summary (for Staff: strictly own recorded entries only)
  const summaryStats = useMemo(() => {
    let validNetEgp = 0;
    let cashEgp = 0;
    let digitalEgp = 0;
    let voidedCount = 0;
    let pendingSyncCount = 0;

    payments.forEach((p) => {
      if (p.pendingSync) pendingSyncCount += 1;
      if (p.status === 'voided') {
        voidedCount += 1;
        return;
      }
      if (p.kind === 'reversal' || p.amountEgp < 0) return;
      validNetEgp += p.amountEgp;
      if (p.method === 'cash') cashEgp += p.amountEgp;
      else digitalEgp += p.amountEgp;
    });

    return {
      count: payments.length,
      validNetEgp,
      cashEgp,
      digitalEgp,
      voidedCount,
      pendingSyncCount,
    };
  }, [payments]);

  const buildReceiptFromPayment = (p: PaymentRecord): PrintableReceiptData => {
    const kind: PaymentKind = p.kind ?? (p.subscriptionId ? 'subscription' : 'other');
    const title =
      kind === 'reversal'
        ? 'قيد عكسي لإيصال ملغي'
        : kind === 'other'
          ? p.categoryName || 'إيراد إضافي'
          : 'دفعة اشتراك نادي';
    return {
      receiptNumber: p.receiptNumber,
      title,
      categoryName: p.categoryName || PAYMENT_KIND_LABELS_AR[kind],
      customerName: p.memberName || 'عميل نقدي',
      dateKey: p.paymentDate,
      amountEgp: p.amountEgp,
      method: p.method,
      referenceNumber: p.referenceNumber || undefined,
      kind,
      status: p.status,
      voidReason: p.voidReason,
      cashierName: p.recordedByName || undefined,
      notes: p.notes,
    };
  };

  return (
    <div className="space-y-4">
      {/* Append-only policy & Action header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#C9A84C]/25 bg-[#0D0D0D] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-black text-white">
            {isAdmin ? 'سجل المدفوعات والإيصالات الموحّد' : 'مدفوعاتي وإيصالات ورديتي'}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            مصدر واحد لجميع إيرادات النادي (الاشتراكات + الإيرادات الإضافية) · سجل غير قابل للتعديل أو الحذف
            {isAdmin ? ' · التصحيح = عكس الدفعة بسبب + دفعة جديدة' : ' · يعرض عملياتك المسجلة فقط'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 py-2 text-xs font-black text-black transition hover:bg-[#d8b95c] sm:flex-none sm:text-sm"
          >
            <Plus className="h-4 w-4" />
            تسجيل دفعة / إيراد
          </button>
          <button
            type="button"
            onClick={() => void fetchPayments(false)}
            disabled={loading}
            aria-label="تحديث المدفوعات"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/15 bg-black text-zinc-300 hover:border-[#C9A84C] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Offline / Pending Sync Banner */}
      {(fromCache || summaryStats.pendingSyncCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-bold text-amber-300">
          <Clock className="h-4 w-4 shrink-0" />
          <span>
            {summaryStats.pendingSyncCount > 0
              ? `يوجد ${summaryStats.pendingSyncCount} عملية مسجلة محلياً بانتظار المزامنة التلقائية مع السيرفر.`
              : 'يتم العرض حالياً من الذاكرة المحلية المؤقتة (أوفلاين).'}
          </span>
        </div>
      )}

      {/* KPI Strip (Admin sees filtered totals; Staff sees strictly their own shift totals) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#C9A84C]/25 bg-[#0D0D0D] p-3.5">
          <p className="text-[11px] font-bold text-zinc-400">
            {isAdmin ? 'صافي الساري (المعروض)' : 'إجمالي تحصيلي الساري'}
          </p>
          <p className="mt-1 text-lg font-black text-[#C9A84C] sm:text-xl">
            {formatEGP(summaryStats.validNetEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">{summaryStats.count} عملية معروضة</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-3.5">
          <p className="text-[11px] font-bold text-zinc-400">تحصيل نقدي (كاش)</p>
          <p className="mt-1 text-lg font-black text-emerald-400 sm:text-xl">
            {formatEGP(summaryStats.cashEgp)}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-3.5">
          <p className="text-[11px] font-bold text-zinc-400">تحصيل إلكتروني (محافظ/كارت)</p>
          <p className="mt-1 text-lg font-black text-white sm:text-xl">
            {formatEGP(summaryStats.digitalEgp)}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-3.5">
          <p className="text-[11px] font-bold text-zinc-400">عمليات ملغاة / معكوسة</p>
          <p className="mt-1 text-lg font-black text-red-400 sm:text-xl">
            {summaryStats.voidedCount}
          </p>
        </div>
      </div>

      {/* Filters Panel */}
      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-300">
            <Filter className="h-4 w-4 text-[#C9A84C]" />
            <span>البحث والتصفية</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDateFrom(todayKey);
                setDateTo(todayKey);
              }}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                dateFrom === todayKey && dateTo === todayKey
                  ? 'border-[#C9A84C] bg-[#C9A84C]/20 text-[#C9A84C]'
                  : 'border-white/10 bg-black text-zinc-400 hover:text-white'
              }`}
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => {
                setDateFrom(`${todayKey.slice(0, 7)}-01`);
                setDateTo(todayKey);
              }}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                dateFrom === `${todayKey.slice(0, 7)}-01` && dateTo === todayKey
                  ? 'border-[#C9A84C] bg-[#C9A84C]/20 text-[#C9A84C]'
                  : 'border-white/10 bg-black text-zinc-400 hover:text-white'
              }`}
            >
              هذا الشهر
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-black px-2.5 py-1 text-[11px] font-bold text-zinc-400 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              إعادة ضبط
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {/* Search Input */}
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void fetchPayments(false);
              }}
              placeholder="بحث بالعضو، رقم الإيصال، الرقم المرجعي، الفئة..."
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-20 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
            <button
              type="button"
              onClick={() => void fetchPayments(false)}
              className="absolute left-1.5 top-1/2 -translate-y-1/2 rounded-lg bg-[#C9A84C]/20 px-2.5 py-1.5 text-[11px] font-bold text-[#C9A84C] hover:bg-[#C9A84C]/30"
            >
              بحث
            </button>
          </div>

          {/* Date From */}
          <div>
            <input
              type="date"
              aria-label="من تاريخ"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          {/* Date To */}
          <div>
            <input
              type="date"
              aria-label="إلى تاريخ"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          {/* Kind Filter */}
          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as PaymentKindFilter)}
            className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
          >
            <option value="all">كل أنواع الإيرادات</option>
            <option value="subscription">دفعات اشتراكات</option>
            <option value="other">إيرادات غير اشتراكات</option>
            <option value="reversal">قيود عكسية (استرداد)</option>
          </select>

          {/* Method Filter */}
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as PaymentMethodFilter)}
            className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
          >
            <option value="all">كل طرق الدفع</option>
            <option value="cash">نقدي (كاش)</option>
            <option value="vodafone_cash">فودافون كاش</option>
            <option value="instapay">إنستا باي</option>
            <option value="card">بطاقة بنكية</option>
          </select>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as PaymentStatusFilter)}
            className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
          >
            <option value="all">كل الحالات</option>
            <option value="completed">سارية / مكتملة</option>
            <option value="voided">ملغاة (Void)</option>
          </select>

          {/* Recorded By (Admin sees selector; Staff locked to own UID) */}
          {isAdmin ? (
            <select
              value={recordedByFilter}
              onChange={(e) => setRecordedByFilter(e.target.value)}
              className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
            >
              <option value="all">كل المسؤولين (المحصّلين)</option>
              {recorders.map((r) => (
                <option key={r.uid} value={r.uid}>
                  {r.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/10 bg-black/50 px-3 text-xs text-zinc-400">
              <UserCheck className="h-3.5 w-3.5 text-[#C9A84C]" />
              <span className="truncate">المحصّل: {currentUser.fullName}</span>
            </div>
          )}
        </div>

        {subscriptionFilter && (
          <div className="flex items-center justify-between rounded-xl border border-[#C9A84C]/30 bg-[#C9A84C]/10 px-3 py-2 text-xs text-[#C9A84C]">
            <span>
              تصفية حسب اشتراك محدد:{' '}
              <span className="font-mono font-bold" dir="ltr">
                {subscriptionFilter}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSubscriptionFilter('')}
              className="rounded-md bg-black/50 px-2 py-0.5 text-[11px] font-bold text-white"
            >
              إلغاء التصفية
            </button>
          </div>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchPayments(false)}
            className="rounded-lg border border-red-400/30 px-2.5 py-1 text-xs font-bold text-red-200"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Results List */}
      {loading && payments.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-sm text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
          جاري تحميل المدفوعات...
        </div>
      ) : payments.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-center">
          <Receipt className="mx-auto h-10 w-10 text-zinc-600" />
          <p className="mt-2 text-sm font-bold text-zinc-300">لا توجد مدفوعات مطابقة للتصفية الحالية.</p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-4 inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 text-xs font-black text-black"
          >
            <Plus className="h-4 w-4" />
            تسجيل أول دفعة الآن
          </button>
        </div>
      ) : (
        <>
          {/* Mobile Cards < lg */}
          <div className="grid grid-cols-1 gap-3 lg:hidden">
            {payments.map((p) => {
              const kind: PaymentKind = p.kind ?? (p.subscriptionId ? 'subscription' : 'other');
              const isReversal = kind === 'reversal' || p.amountEgp < 0;
              const isVoided = p.status === 'voided';
              return (
                <div
                  key={p.id}
                  className={`rounded-2xl border p-4 ${
                    isReversal
                      ? 'border-red-500/25 bg-red-950/10'
                      : isVoided
                        ? 'border-zinc-800 bg-[#0D0D0D]/70 opacity-80'
                        : 'border-white/10 bg-[#0D0D0D]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">
                        {p.memberName || 'عميل نقدي'}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-400" dir="ltr">
                        {p.receiptNumber} · {p.paymentDate}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {p.pendingSync && (
                        <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          <Clock className="h-3 w-3" />
                          معلق
                        </span>
                      )}
                      {p.lockedByClosingId && (
                        <span
                          title="مقفل بتقفيل خزينة"
                          className="inline-flex items-center rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300"
                        >
                          <Lock className="h-3 w-3" />
                        </span>
                      )}
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          isReversal
                            ? 'bg-red-500/20 text-red-300'
                            : isVoided
                              ? 'bg-red-500/15 text-red-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {isReversal ? 'قيد عكسي' : isVoided ? 'ملغاة' : 'سارية'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded-md border border-white/10 bg-black px-2 py-0.5 font-bold text-zinc-300">
                      {p.categoryName || PAYMENT_KIND_LABELS_AR[kind]}
                    </span>
                    <span className="rounded-md border border-white/10 bg-black px-2 py-0.5 text-zinc-400">
                      {PAYMENT_METHOD_LABELS_AR[p.method]}
                    </span>
                    {p.referenceNumber && (
                      <span
                        className="rounded-md border border-[#C9A84C]/25 bg-[#C9A84C]/10 px-2 py-0.5 font-mono text-[#C9A84C]"
                        dir="ltr"
                      >
                        #{p.referenceNumber}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-[11px] text-zinc-500">
                      {p.recordedByName ? `المسؤول: ${p.recordedByName}` : ''}
                    </span>
                    <span
                      className={`text-base font-black ${
                        isReversal
                          ? 'text-red-400'
                          : isVoided
                            ? 'text-zinc-500 line-through'
                            : 'text-[#C9A84C]'
                      }`}
                    >
                      {formatEGP(p.amountEgp)}
                    </span>
                  </div>

                  {p.notes && <p className="mt-2 text-xs text-zinc-400">{p.notes}</p>}
                  {isVoided && p.voidReason && (
                    <p className="mt-1.5 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300">
                      سبب الإلغاء: {p.voidReason}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                    <button
                      type="button"
                      onClick={() => onOpenReceipt(buildReceiptFromPayment(p))}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C]"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      إيصال / واتساب
                    </button>
                    {p.subscriptionId && !subscriptionFilter && (
                      <button
                        type="button"
                        onClick={() => setSubscriptionFilter(p.subscriptionId)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-300"
                      >
                        دفعات الاشتراك
                      </button>
                    )}
                    {isAdmin && p.status === 'completed' && !isReversal && (
                      <button
                        type="button"
                        onClick={() => onRequestVoidPayment(p)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-xs font-bold text-red-300"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        عكس
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table lg+ */}
          <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-[#0D0D0D] lg:block">
            <table className="w-full text-right text-sm">
              <thead className="border-b border-white/10 bg-black/60 text-xs text-zinc-400">
                <tr>
                  <th className="px-4 py-3">رقم الإيصال</th>
                  <th className="px-4 py-3">العضو / العميل</th>
                  <th className="px-4 py-3">النوع / الفئة</th>
                  <th className="px-4 py-3">الطريقة والمرجع</th>
                  <th className="px-4 py-3">التاريخ / المسؤول</th>
                  <th className="px-4 py-3">المبلغ</th>
                  <th className="px-4 py-3">الحالة</th>
                  <th className="px-4 py-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {payments.map((p) => {
                  const kind: PaymentKind = p.kind ?? (p.subscriptionId ? 'subscription' : 'other');
                  const isReversal = kind === 'reversal' || p.amountEgp < 0;
                  const isVoided = p.status === 'voided';
                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-white/[0.02] ${isReversal ? 'bg-red-950/10' : ''}`}
                    >
                      <td className="px-4 py-3 font-mono text-xs text-zinc-200" dir="ltr">
                        <div className="flex items-center justify-end gap-1.5">
                          {p.pendingSync && (
                            <span title="بانتظار المزامنة" className="text-amber-400">
                              <Clock className="h-3.5 w-3.5" />
                            </span>
                          )}
                          {p.lockedByClosingId && (
                            <span title="مقفل بتقفيل خزينة" className="text-zinc-400">
                              <Lock className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <span>{p.receiptNumber}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-bold text-white">{p.memberName || 'عميل نقدي'}</p>
                        {p.notes && (
                          <p className="max-w-xs truncate text-xs text-zinc-500">{p.notes}</p>
                        )}
                        {isVoided && p.voidReason && (
                          <p className="max-w-xs truncate text-[11px] text-red-400">
                            سبب الإلغاء: {p.voidReason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-bold text-zinc-200">
                          {p.categoryName || PAYMENT_KIND_LABELS_AR[kind]}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {PAYMENT_KIND_LABELS_AR[kind]}
                          {p.subscriptionId && !subscriptionFilter && (
                            <button
                              type="button"
                              onClick={() => setSubscriptionFilter(p.subscriptionId)}
                              className="mr-1.5 text-[#C9A84C] hover:underline"
                            >
                              (تصفية الاشتراك)
                            </button>
                          )}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="text-zinc-200">{PAYMENT_METHOD_LABELS_AR[p.method]}</p>
                        {p.referenceNumber && (
                          <p className="font-mono text-[11px] text-[#C9A84C]" dir="ltr">
                            Ref: {p.referenceNumber}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-mono text-zinc-300" dir="ltr">
                          {p.paymentDate}
                        </p>
                        {p.recordedByName && (
                          <p className="text-[11px] text-zinc-500">{p.recordedByName}</p>
                        )}
                      </td>
                      <td
                        className={`px-4 py-3 font-black ${
                          isReversal
                            ? 'text-red-400'
                            : isVoided
                              ? 'text-zinc-500 line-through'
                              : 'text-[#C9A84C]'
                        }`}
                      >
                        {formatEGP(p.amountEgp)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-lg px-2 py-0.5 text-xs font-bold ${
                            isReversal
                              ? 'bg-red-500/20 text-red-300'
                              : isVoided
                                ? 'bg-red-500/15 text-red-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          {isReversal ? 'قيد عكسي' : isVoided ? 'ملغاة' : 'سارية'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenReceipt(buildReceiptFromPayment(p))}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2.5 py-1.5 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            إيصال
                          </button>
                          {isAdmin && p.status === 'completed' && !isReversal && (
                            <button
                              type="button"
                              onClick={() => onRequestVoidPayment(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              عكس
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {hasMore && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loading}
                onClick={() => void fetchPayments(true)}
                className="min-h-[44px] rounded-xl border border-white/15 bg-[#0D0D0D] px-6 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] disabled:opacity-50"
              >
                {loading ? 'جاري التحميل...' : 'عرض المزيد'}
              </button>
            </div>
          )}
        </>
      )}

      {/* Unified Add Payment Modal */}
      {modalOpen && (
        <RecordPaymentModal
          actor={currentUser}
          onClose={() => setModalOpen(false)}
          onRecorded={(payment, memberPhone, queuedOffline) => {
            setModalOpen(false);
            onSuccessToast(
              queuedOffline
                ? `تم تسجيل الدفعة (${payment.receiptNumber}) محلياً بانتظار المزامنة.`
                : `تم تسجيل الدفعة وإصدار الإيصال المتسلسل (${payment.receiptNumber}) بنجاح.`
            );
            void fetchPayments(false);
            onOpenReceipt({
              ...buildReceiptFromPayment(payment),
              customerPhone: memberPhone || undefined,
            });
          }}
        />
      )}
    </div>
  );
};

// ============================================================================
// Modal: Unified Record Payment (Subscription / Member OR Non-Subscription Income)
// ============================================================================

interface RecordPaymentModalProps {
  actor: UserAccount;
  onClose: () => void;
  onRecorded: (payment: PaymentRecord, memberPhone: string, queuedOffline: boolean) => void;
}

const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({
  actor,
  onClose,
  onRecorded,
}) => {
  const [kind, setKind] = useState<'subscription' | 'other'>('subscription');
  const [requireRefForNonCash, setRequireRefForNonCash] = useState<boolean>(
    DEFAULT_FINANCE_SETTINGS.requireReferenceForNonCash
  );

  // Member & Subscription Picker
  const [memberSearch, setMemberSearch] = useState('');
  const [memberOptions, setMemberOptions] = useState<MemberProfile[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [selectedMember, setSelectedMember] = useState<MemberProfile | null>(null);
  const [memberSubs, setMemberSubs] = useState<MemberSubscriptionRecord[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [selectedSubId, setSelectedSubId] = useState('');

  // Non-subscription Income Categories
  const [incomeCategories, setIncomeCategories] = useState<ManagedIncomeCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [walkInCustomerName, setWalkInCustomerName] = useState('');

  // Common Payment Fields
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => getCairoTodayKey());
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose, saving]);

  // Load initial settings, active income categories, and recent members
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getFinanceSettings().catch(() => null),
      listIncomeCategories(actor, { includeArchived: false }).catch(() => ({ items: [] })),
      listMembersPaginated(actor, { pageSize: 15 }).catch(() => ({ items: [] })),
    ]).then(([finCfg, catsRes, membersRes]) => {
      if (cancelled) return;
      if (finCfg) setRequireRefForNonCash(finCfg.requireReferenceForNonCash);
      setIncomeCategories(catsRes.items);
      if (catsRes.items.length > 0) {
        setSelectedCategoryId(catsRes.items[0].id);
      }
      setMemberOptions(membersRes.items);
    });
    return () => {
      cancelled = true;
    };
  }, [actor]);

  // Search members when query changes
  useEffect(() => {
    const q = memberSearch.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingMembers(true);
      try {
        const found = await searchMembersGlobal(actor, q);
        if (!cancelled) setMemberOptions(found);
      } catch {
        // ignore search error
      } finally {
        if (!cancelled) setSearchingMembers(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [actor, memberSearch]);

  // Load member's subscriptions when member selected
  useEffect(() => {
    if (!selectedMember) {
      setMemberSubs([]);
      setSelectedSubId('');
      return;
    }
    let cancelled = false;
    setLoadingSubs(true);
    listMemberSubscriptionsReadOnly(actor, selectedMember.id)
      .then((subs) => {
        if (cancelled) return;
        const valid = subs.filter((s) => s.status !== 'cancelled');
        setMemberSubs(valid);
        const withDebt = valid.find((s) => s.remainingAmountEgp > 0);
        if (withDebt) {
          setSelectedSubId(withDebt.id);
          if (!amountInput) setAmountInput(String(Math.round(withDebt.remainingAmountEgp)));
        } else {
          setSelectedSubId('');
        }
      })
      .catch(() => {
        if (!cancelled) setMemberSubs([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor, selectedMember?.id]);

  const selectedSub = useMemo(
    () => memberSubs.find((s) => s.id === selectedSubId) ?? null,
    [memberSubs, selectedSubId]
  );

  const selectedCategory = useMemo(
    () => incomeCategories.find((c) => c.id === selectedCategoryId) ?? null,
    [incomeCategories, selectedCategoryId]
  );

  // Auto-fill default amount when picking an income category
  const handleSelectCategory = (catId: string) => {
    setSelectedCategoryId(catId);
    const cat = incomeCategories.find((c) => c.id === catId);
    if (cat && cat.defaultAmountEgp > 0) {
      setAmountInput(String(cat.defaultAmountEgp));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);

    const parsedAmount = parseLocalizedInt(amountInput);
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setError('يرجى إدخال مبلغ صحيح أكبر من صفر بالجنيه المصري (بدون كسور).');
      return;
    }

    if (kind === 'subscription' && !selectedMember) {
      setError('يرجى اختيار العضو أولاً.');
      return;
    }
    if (kind === 'other' && !selectedCategory) {
      setError('يرجى اختيار فئة الإيراد غير الاشتراك (أو إضافتها أولاً من تبويب الإعدادات والفئات).');
      return;
    }

    const cleanRef = toWesternDigits(referenceNumber).trim();
    if (method !== 'cash' && requireRefForNonCash && cleanRef.length < 2) {
      setError(`الرقم المرجعي إلزامي عند الدفع عبر ${PAYMENT_METHOD_LABELS_AR[method]}.`);
      return;
    }

    setSaving(true);
    try {
      const res = await recordUnifiedPayment(actor, {
        kind,
        member: selectedMember,
        customerName: walkInCustomerName,
        subscription: kind === 'subscription' ? selectedSub : null,
        incomeCategory: kind === 'other' ? selectedCategory : null,
        amountEgp: parsedAmount,
        method,
        referenceNumber: cleanRef,
        paymentDate,
        notes,
      });
      onRecorded(res.payment, selectedMember?.phone || '', res.queuedOffline);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدفعة.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-payment-title"
    >
      <div className="mx-auto my-4 w-full max-w-xl rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <h3 id="record-payment-title" className="text-base font-black text-white">
                تسجيل دفعة / إيراد جديد
              </h3>
              <p className="text-[11px] text-zinc-400">
                يُصدر إيصالاً متسلسلاً تلقائياً ويحدّث الملخصات وسجل التدقيق في نفس العملية
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="إغلاق"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold text-red-300">
              {error}
            </div>
          )}

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-black p-1">
            <button
              type="button"
              onClick={() => {
                setKind('subscription');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg px-3 text-xs font-black transition ${
                kind === 'subscription'
                  ? 'bg-[#C9A84C] text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              دفعة عضو / اشتراك
            </button>
            <button
              type="button"
              onClick={() => {
                setKind('other');
                setError(null);
                if (selectedCategory && selectedCategory.defaultAmountEgp > 0 && !amountInput) {
                  setAmountInput(String(selectedCategory.defaultAmountEgp));
                }
              }}
              className={`min-h-[40px] rounded-lg px-3 text-xs font-black transition ${
                kind === 'other'
                  ? 'bg-[#C9A84C] text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              إيراد غير اشتراك
            </button>
          </div>

          {/* Non-Subscription Category Selector */}
          {kind === 'other' && (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                فئة الإيراد *
              </label>
              {incomeCategories.length === 0 ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>
                    لا توجد فئات إيرادات مفعلة بعد. يمكن لمدير النظام تهيئة الفئات الافتراضية من تبويب{' '}
                    <strong>الإعدادات والفئات</strong>.
                  </span>
                </div>
              ) : (
                <select
                  required
                  value={selectedCategoryId}
                  onChange={(e) => handleSelectCategory(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
                >
                  {incomeCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.defaultAmountEgp > 0 ? ` (${formatEGP(c.defaultAmountEgp)})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Member Picker (required for subscription, optional for other income) */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-zinc-300">
              {kind === 'subscription' ? 'العضو *' : 'ربط بعضو (اختياري)'}
            </label>

            {selectedMember ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-white">
                    {selectedMember.fullName}
                  </p>
                  <p className="text-[11px] text-zinc-300" dir="ltr">
                    {selectedMember.phone}
                    {selectedMember.totalDebtEgp > 0
                      ? ` · مديونية: ${formatEGP(selectedMember.totalDebtEgp)}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMember(null)}
                  className="rounded-lg border border-white/15 bg-black px-2.5 py-1 text-xs font-bold text-zinc-300 hover:text-white"
                >
                  تغيير
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو رقم الهاتف..."
                    className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-xs text-white outline-none focus:border-[#C9A84C]"
                  />
                  {searchingMembers && (
                    <Loader2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#C9A84C]" />
                  )}
                </div>

                {memberOptions.length > 0 && (
                  <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-black/70 p-1.5">
                    {memberOptions.slice(0, 10).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedMember(m);
                          setMemberSearch('');
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-right text-xs transition hover:bg-white/10"
                      >
                        <span className="truncate font-bold text-white">{m.fullName}</span>
                        <span className="shrink-0 font-mono text-[11px] text-zinc-400" dir="ltr">
                          {m.phone}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {kind === 'other' && (
                  <input
                    type="text"
                    maxLength={100}
                    value={walkInCustomerName}
                    onChange={(e) => setWalkInCustomerName(e.target.value)}
                    placeholder="أو اكتب اسم عميل نقدي (اختياري — الافتراضي: عميل نقدي)"
                    className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-xs text-white outline-none focus:border-[#C9A84C]"
                  />
                )}
              </div>
            )}
          </div>

          {/* Optional Subscription Selector (when kind === 'subscription' and member selected) */}
          {kind === 'subscription' && selectedMember && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-bold text-zinc-300">
                  ربط باشتراك (اختياري)
                </label>
                {selectedSub && selectedSub.remainingAmountEgp > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmountInput(String(Math.round(selectedSub.remainingAmountEgp)))}
                    className="text-[11px] font-bold text-[#C9A84C] hover:underline"
                  >
                    تعبئة المتبقي ({formatEGP(selectedSub.remainingAmountEgp)})
                  </button>
                )}
              </div>

              {loadingSubs ? (
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C9A84C]" />
                  جاري تحميل اشتراكات العضو...
                </div>
              ) : (
                <select
                  value={selectedSubId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedSubId(nextId);
                    const sub = memberSubs.find((s) => s.id === nextId);
                    if (sub && sub.remainingAmountEgp > 0) {
                      setAmountInput(String(Math.round(sub.remainingAmountEgp)));
                    }
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-xs text-white outline-none focus:border-[#C9A84C]"
                >
                  <option value="">بدون ربط باشتراك محدد (دفعة عامة للعضو)</option>
                  {memberSubs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.planName} ({s.startDate})
                      {s.remainingAmountEgp > 0
                        ? ` — متبقي ${formatEGP(s.remainingAmountEgp)}`
                        : ' — مسدّد بالكامل'}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Amount & Date */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المبلغ (ج.م صحيح) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="مثال: 500"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-base font-black text-[#C9A84C] outline-none focus:border-[#C9A84C]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">تاريخ الدفع *</label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
              />
            </div>
          </div>

          {/* Payment Method */}
          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">طريقة الدفع *</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['cash', 'vodafone_cash', 'instapay', 'card'] as PaymentMethod[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[42px] rounded-xl border px-2.5 text-xs font-bold transition ${
                    method === m
                      ? 'border-[#C9A84C] bg-[#C9A84C]/20 text-[#C9A84C]'
                      : 'border-white/10 bg-black text-zinc-400 hover:text-white'
                  }`}
                >
                  {PAYMENT_METHOD_LABELS_AR[m]}
                </button>
              ))}
            </div>
          </div>

          {/* Reference Number (Required for non-cash) */}
          {method !== 'cash' && (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                الرقم المرجعي للعملية ({PAYMENT_METHOD_LABELS_AR[method]}){' '}
                {requireRefForNonCash ? '*' : '(اختياري)'}
              </label>
              <input
                type="text"
                dir="ltr"
                required={requireRefForNonCash}
                minLength={requireRefForNonCash ? 2 : 0}
                maxLength={80}
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="مثال: VF-982341 / IPN-441209"
                className="min-h-[44px] w-full rounded-xl border border-[#C9A84C]/40 bg-black px-3.5 font-mono text-sm text-white outline-none focus:border-[#C9A84C]"
              />
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">ملاحظات</label>
            <textarea
              rows={2}
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات اختيارية تظهر على الإيصال..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-white/10 bg-black/50 p-3 text-[11px] text-zinc-400">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A84C]" />
            <span>
              المدفوعات للإضافة فقط (Append-Only) ولا يمكن تعديلها أو حذفها بعد الحفظ. في حالة الخطأ يقوم المدير بعمل عكس (Void) ثم تسجيل دفعة جديدة.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-white/10 pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 bg-black px-4 text-xs font-bold text-zinc-300"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || (kind === 'other' && incomeCategories.length === 0)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#C9A84C] px-5 text-xs font-black text-black hover:bg-[#d8b95c] disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              حفظ وإصدار الإيصال
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
