import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { SystemSettings, UserAccount } from '../types/auth';
import {
  PAYMENT_METHOD_LABELS_AR,
  type InstallmentRecord,
  type PaymentMethod,
} from '../types/gym';
import { DEFAULT_FINANCE_SETTINGS, getFinanceSettings } from '../services/financeConfigService';
import {
  cancelPendingInstallment,
  listDebtsWithInstallments,
  recordInstallmentPayment,
  saveInstallmentSchedule,
  type DebtWithInstallmentsItem,
  type InstallmentDraftEntry,
} from '../services/installmentsService';
import { addDaysToDateKey, diffDaysBetweenKeys } from '../services/subscriptionsService';
import type { PrintableReceiptData } from '../utils/financeExport';
import {
  buildWhatsAppUrl,
  formatEGP,
  getCairoTodayKey,
  normalizeSearchText,
  parseLocalizedInt,
  toWesternDigits,
} from '../utils/validation';

interface FinanceDebtsTabProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
  onOpenReceipt: (receipt: PrintableReceiptData) => void;
  onSuccessToast: (message: string) => void;
}

type DebtFilterMode = 'all' | 'overdue' | 'due_soon' | 'scheduled' | 'unscheduled';
type DebtSortMode = 'overdue_first' | 'highest_debt' | 'oldest_age';

export const FinanceDebtsTab: React.FC<FinanceDebtsTabProps> = ({
  currentUser,
  settings,
  onOpenReceipt,
  onSuccessToast,
}) => {
  const todayKey = getCairoTodayKey();
  const gymName = settings?.gymName || 'لايف ستايل جيم';

  const [items, setItems] = useState<DebtWithInstallmentsItem[]>([]);
  const [totalDebtEgp, setTotalDebtEgp] = useState(0);
  const [totalOverdueEgp, setTotalOverdueEgp] = useState(0);
  const [overdueMembersCount, setOverdueMembersCount] = useState(0);
  const [scheduledCount, setScheduledCount] = useState(0);
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters & UI state
  const [searchText, setSearchText] = useState('');
  const [filterMode, setFilterMode] = useState<DebtFilterMode>('all');
  const [sortMode, setSortMode] = useState<DebtSortMode>('overdue_first');
  const [expandedSubIds, setExpandedSubIds] = useState<Record<string, boolean>>({});

  // Modals
  const [scheduleTarget, setScheduleTarget] = useState<DebtWithInstallmentsItem | null>(null);
  const [payTarget, setPayTarget] = useState<{
    debt: DebtWithInstallmentsItem;
    installment: InstallmentRecord | null;
  } | null>(null);
  const [cancelInstTarget, setCancelInstTarget] = useState<InstallmentRecord | null>(null);
  const [cancellingInst, setCancellingInst] = useState(false);

  const loadDebts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listDebtsWithInstallments(currentUser);
      setItems(res.items);
      setTotalDebtEgp(res.totalDebtEgp);
      setTotalOverdueEgp(res.totalOverdueEgp);
      setOverdueMembersCount(res.overdueMembersCount);
      setScheduledCount(res.scheduledCount);
      setFromCache(res.fromCache);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل قائمة المديونيات والأقساط.');
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadDebts();
  }, [loadDebts]);

  const filteredItems = useMemo(() => {
    const q = normalizeSearchText(searchText);
    const soonThresholdKey = addDaysToDateKey(todayKey, 7);

    const list = items.filter((item) => {
      if (filterMode === 'overdue' && item.overdueInstallmentsCount === 0) return false;
      if (filterMode === 'due_soon') {
        if (!item.nextDueDate || item.nextDueDate > soonThresholdKey) return false;
      }
      if (filterMode === 'scheduled' && !item.hasSchedule) return false;
      if (filterMode === 'unscheduled' && item.hasSchedule) return false;

      if (q) {
        const hay = normalizeSearchText(
          `${item.subscription.memberName} ${item.memberPhone} ${item.subscription.planName} ${item.memberCoachName}`
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'highest_debt') {
        return b.subscription.remainingAmountEgp - a.subscription.remainingAmountEgp;
      }
      if (sortMode === 'oldest_age') {
        return b.debtAgeDays - a.debtAgeDays;
      }
      return (
        b.daysOverdue - a.daysOverdue ||
        b.subscription.remainingAmountEgp - a.subscription.remainingAmountEgp
      );
    });
  }, [items, searchText, filterMode, sortMode, todayKey]);

  const buildReminderUrl = (
    item: DebtWithInstallmentsItem,
    specificInstallment?: InstallmentRecord
  ): string | null => {
    if (!item.memberPhone) return null;
    const sub = item.subscription;
    let msg: string;
    if (specificInstallment) {
      const rem = Math.max(0, specificInstallment.amountEgp - specificInstallment.paidAmountEgp);
      const isLate = specificInstallment.dueDate < todayKey;
      const lateDays = isLate ? diffDaysBetweenKeys(specificInstallment.dueDate, todayKey) : 0;
      msg = `مرحباً ${sub.memberName}،\nتذكير ودي من ${gymName} بخصوص القسط رقم ${specificInstallment.installmentNumber} على باقة "${sub.planName}":\n• قيمة القسط: ${formatEGP(rem)}\n• تاريخ الاستحقاق: ${specificInstallment.dueDate}${isLate ? ` (متأخر ${lateDays} يوم)` : ''}\n• إجمالي المتبقي على الاشتراك: ${formatEGP(sub.remainingAmountEgp)}\nنشكرك على تعاونك ونتمنى لك تمريناً موفقاً!`;
    } else if (item.overdueInstallmentsCount > 0) {
      msg = `مرحباً ${sub.memberName}،\nتذكير ودي من ${gymName} بوجود قسط مستحق متأخر منذ ${item.daysOverdue} يوم على باقة "${sub.planName}" بقيمة ${formatEGP(item.overdueAmountEgp)} (إجمالي المتبقي ${formatEGP(sub.remainingAmountEgp)}).\nيمكنك السداد في الاستقبال أو عبر فودافون كاش / إنستا باي. شكراً لك!`;
    } else {
      msg = `مرحباً ${sub.memberName}،\nتذكير ودي من ${gymName} بوجود رصيد متبقي على باقة "${sub.planName}" بقيمة ${formatEGP(sub.remainingAmountEgp)}.\nنتمنى لك تمريناً موفقاً!`;
    }
    return buildWhatsAppUrl(item.memberPhone, msg);
  };

  const handleConfirmCancelInstallment = async () => {
    if (!cancelInstTarget || cancellingInst) return;
    setCancellingInst(true);
    try {
      const { queuedOffline } = await cancelPendingInstallment(currentUser, cancelInstTarget);
      onSuccessToast(
        queuedOffline
          ? 'تم إلغاء القسط محلياً بانتظار المزامنة.'
          : `تم إلغاء القسط رقم ${cancelInstTarget.installmentNumber} بنجاح.`
      );
      setCancelInstTarget(null);
      await loadDebts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إلغاء القسط.');
    } finally {
      setCancellingInst(false);
    }
  };

  const toggleExpand = (subId: string) => {
    setExpandedSubIds((prev) => ({ ...prev, [subId]: !prev[subId] }));
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4">
          <p className="text-[11px] font-bold text-zinc-400">إجمالي المديونيات المستحقة</p>
          <p className="mt-1 text-xl font-black text-[#C9A84C] sm:text-2xl">
            {formatEGP(totalDebtEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">{items.length} اشتراك عليه متبقي</p>
        </div>

        <div
          className={`rounded-2xl border p-4 ${
            totalOverdueEgp > 0
              ? 'border-red-500/40 bg-red-950/20'
              : 'border-white/10 bg-[#0D0D0D]'
          }`}
        >
          <p className="text-[11px] font-bold text-zinc-400">أقساط متأخرة عن الموعد</p>
          <p
            className={`mt-1 text-xl font-black sm:text-2xl ${
              totalOverdueEgp > 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {formatEGP(totalOverdueEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            {overdueMembersCount > 0
              ? `${overdueMembersCount} عضو لديهم قسط متأخر`
              : 'لا توجد أقساط متأخرة'}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
          <p className="text-[11px] font-bold text-zinc-400">مديونيات مجدولة بأقساط</p>
          <p className="mt-1 text-xl font-black text-white sm:text-2xl">{scheduledCount}</p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            بدون جدولة: {Math.max(0, items.length - scheduledCount)}
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
          <p className="text-[11px] font-bold text-zinc-400">تحديث القائمة</p>
          <button
            type="button"
            onClick={() => void loadDebts()}
            disabled={loading}
            className="mt-2 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث المديونيات
          </button>
        </div>
      </div>

      {fromCache && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-bold text-amber-300">
          <Clock className="h-4 w-4 shrink-0" />
          <span>يتم العرض من الذاكرة المؤقتة (أوفلاين) — سيتم تحديث المديونيات تلقائياً عند الاتصال.</span>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDebts()}
            className="rounded-lg border border-red-400/30 px-2.5 py-1 text-xs font-bold text-red-200"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Search, Filter Pills & Sort */}
      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="ابحث باسم العضو، الهاتف، الباقة..."
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as DebtSortMode)}
            className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white outline-none focus:border-[#C9A84C]"
          >
            <option value="overdue_first">الترتيب: المتأخرون أولاً</option>
            <option value="highest_debt">الترتيب: الأعلى مديونية</option>
            <option value="oldest_age">الترتيب: الأقدم عمراً</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: `الكل (${items.length})` },
              { id: 'overdue', label: `متأخر (${overdueMembersCount})` },
              { id: 'due_soon', label: 'مستحق خلال 7 أيام' },
              { id: 'scheduled', label: `مجدول بأقساط (${scheduledCount})` },
              { id: 'unscheduled', label: 'بدون جدول أقساط' },
            ] as { id: DebtFilterMode; label: string }[]
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-bold transition ${
                filterMode === f.id
                  ? f.id === 'overdue'
                    ? 'border-red-500 bg-red-500/20 text-red-200'
                    : 'border-[#C9A84C] bg-[#C9A84C]/20 text-[#C9A84C]'
                  : 'border-white/10 bg-black text-zinc-400 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Debt List */}
      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-sm text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
          جاري تحميل المديونيات وجداول الأقساط...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500/70" />
          <p className="mt-2 text-sm font-bold text-zinc-300">
            {items.length === 0
              ? 'ممتاز! لا توجد أي مديونيات مستحقة على الاشتراكات حالياً.'
              : 'لا توجد مديونيات مطابقة للبحث أو التصفية الحالية.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const sub = item.subscription;
            const isOverdue = item.overdueInstallmentsCount > 0;
            const isExpanded = Boolean(expandedSubIds[sub.id]) || isOverdue;
            const waUrl = buildReminderUrl(item);

            return (
              <div
                key={sub.id}
                className={`rounded-2xl border p-4 transition ${
                  isOverdue
                    ? 'border-red-500/45 bg-gradient-to-l from-red-950/20 via-[#0D0D0D] to-[#0D0D0D]'
                    : 'border-white/10 bg-[#0D0D0D]'
                }`}
              >
                {/* Header Row */}
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-base font-black text-white">
                        {sub.memberName}
                      </h3>
                      {isOverdue ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-2.5 py-0.5 text-xs font-extrabold text-red-300">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          متأخر {item.daysOverdue} يوم ({formatEGP(item.overdueAmountEgp)})
                        </span>
                      ) : item.hasSchedule && item.nextDueDate ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[#C9A84C]/15 px-2.5 py-0.5 text-xs font-bold text-[#C9A84C]">
                          <CalendarClock className="h-3.5 w-3.5" />
                          القسط القادم: <span dir="ltr">{item.nextDueDate}</span>
                        </span>
                      ) : (
                        <span className="rounded-lg bg-zinc-800 px-2.5 py-0.5 text-xs font-bold text-zinc-300">
                          عمر المديونية: {item.debtAgeDays} يوم (بدون جدولة)
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                      <span className="font-bold text-zinc-200">{sub.planName}</span>
                      {item.memberPhone && (
                        <span className="font-mono" dir="ltr">
                          {item.memberPhone}
                        </span>
                      )}
                      <span>
                        بداية الاشتراك: <span dir="ltr">{sub.startDate}</span>
                      </span>
                      <span>
                        المدفوع: {formatEGP(sub.paidAmountEgp)} من {formatEGP(sub.finalPriceEgp)}
                      </span>
                    </div>
                  </div>

                  {/* Remaining Amount + Primary Actions */}
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between lg:justify-end">
                    <div className="rounded-xl border border-white/10 bg-black/70 px-3.5 py-2 text-center sm:text-left">
                      <p className="text-[10px] font-bold text-zinc-500">المتبقي على الاشتراك</p>
                      <p className="text-lg font-black text-[#C9A84C]">
                        {formatEGP(sub.remainingAmountEgp)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPayTarget({ debt: item, installment: null })}
                        className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 text-xs font-black text-black hover:bg-[#d8b95c]"
                      >
                        <CreditCard className="h-4 w-4" />
                        سداد مباشر
                      </button>

                      <button
                        type="button"
                        onClick={() => setScheduleTarget(item)}
                        className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20"
                      >
                        <CalendarClock className="h-4 w-4" />
                        {item.hasSchedule ? 'تعديل الأقساط' : 'جدولة أقساط'}
                      </button>

                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <MessageCircle className="h-4 w-4" />
                          تذكير واتساب
                        </a>
                      )}

                      {item.installments.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(sub.id)}
                          aria-label="عرض أو إخفاء الأقساط"
                          className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-300 hover:text-white"
                        >
                          <span>الأقساط ({item.installments.length})</span>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Installments Schedule Panel (Cards <lg, Table lg+) */}
                {item.installments.length > 0 && isExpanded && (
                  <div className="mt-4 border-t border-white/10 pt-3.5">
                    <p className="mb-2.5 text-xs font-extrabold text-zinc-300">
                      جدول الأقساط ({item.installments.length})
                    </p>

                    {/* Mobile Cards < lg */}
                    <div className="grid grid-cols-1 gap-2.5 lg:hidden">
                      {item.installments.map((inst) => {
                        const instRem = Math.max(0, inst.amountEgp - inst.paidAmountEgp);
                        const instOverdue =
                          (inst.status === 'pending' || inst.status === 'partial') &&
                          inst.dueDate < todayKey;
                        const instLateDays = instOverdue
                          ? diffDaysBetweenKeys(inst.dueDate, todayKey)
                          : 0;
                        const instWa = buildReminderUrl(item, inst);

                        return (
                          <div
                            key={inst.id}
                            className={`rounded-xl border p-3 text-xs ${
                              instOverdue
                                ? 'border-red-500/45 bg-red-950/25'
                                : inst.status === 'paid'
                                  ? 'border-emerald-500/25 bg-emerald-950/10 opacity-80'
                                  : 'border-white/10 bg-black/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-extrabold text-white">
                                قسط #{inst.installmentNumber} ·{' '}
                                <span className="font-mono" dir="ltr">
                                  {inst.dueDate}
                                </span>
                              </span>
                              <span
                                className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                  inst.status === 'paid'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : instOverdue
                                      ? 'bg-red-500/20 text-red-300'
                                      : inst.status === 'partial'
                                        ? 'bg-amber-500/20 text-amber-300'
                                        : 'bg-zinc-800 text-zinc-300'
                                }`}
                              >
                                {inst.status === 'paid'
                                  ? 'مسدّد'
                                  : instOverdue
                                    ? `متأخر ${instLateDays} يوم`
                                    : inst.status === 'partial'
                                      ? 'سداد جزئي'
                                      : 'مستحق'}
                              </span>
                            </div>

                            <div className="mt-2 flex items-center justify-between">
                              <span className="text-zinc-400">
                                القيمة: {formatEGP(inst.amountEgp)}
                                {inst.paidAmountEgp > 0 && inst.status !== 'paid'
                                  ? ` (مدفوع ${formatEGP(inst.paidAmountEgp)})`
                                  : ''}
                              </span>
                              <span className="font-black text-[#C9A84C]">
                                {inst.status === 'paid' ? '✓ مكتمل' : formatEGP(instRem)}
                              </span>
                            </div>

                            {inst.status !== 'paid' && (
                              <div className="mt-2.5 flex flex-wrap gap-2 border-t border-white/10 pt-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPayTarget({ debt: item, installment: inst })
                                  }
                                  className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg bg-[#C9A84C] px-3 font-black text-black"
                                >
                                  <CreditCard className="h-3.5 w-3.5" />
                                  تحصيل القسط
                                </button>
                                {instWa && (
                                  <a
                                    href={instWa}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 font-bold text-emerald-300"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    واتساب
                                  </a>
                                )}
                                {inst.status === 'pending' && inst.paidAmountEgp === 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setCancelInstTarget(inst)}
                                    aria-label="إلغاء القسط"
                                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-red-300"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table lg+ */}
                    <div className="hidden overflow-x-auto rounded-xl border border-white/10 bg-black/50 lg:block">
                      <table className="w-full text-right text-xs">
                        <thead className="border-b border-white/10 bg-black/80 text-zinc-400">
                          <tr>
                            <th className="px-3 py-2.5">القسط</th>
                            <th className="px-3 py-2.5">تاريخ الاستحقاق</th>
                            <th className="px-3 py-2.5">القيمة</th>
                            <th className="px-3 py-2.5">المدفوع</th>
                            <th className="px-3 py-2.5">المتبقي</th>
                            <th className="px-3 py-2.5">الحالة</th>
                            <th className="px-3 py-2.5">إجراءات</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {item.installments.map((inst) => {
                            const instRem = Math.max(0, inst.amountEgp - inst.paidAmountEgp);
                            const instOverdue =
                              (inst.status === 'pending' || inst.status === 'partial') &&
                              inst.dueDate < todayKey;
                            const instLateDays = instOverdue
                              ? diffDaysBetweenKeys(inst.dueDate, todayKey)
                              : 0;
                            const instWa = buildReminderUrl(item, inst);

                            return (
                              <tr
                                key={inst.id}
                                className={
                                  instOverdue
                                    ? 'bg-red-950/20 hover:bg-red-950/30'
                                    : 'hover:bg-white/[0.02]'
                                }
                              >
                                <td className="px-3 py-2.5 font-extrabold text-white">
                                  #{inst.installmentNumber}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-zinc-200" dir="ltr">
                                  {inst.dueDate}
                                </td>
                                <td className="px-3 py-2.5 font-bold text-zinc-200">
                                  {formatEGP(inst.amountEgp)}
                                </td>
                                <td className="px-3 py-2.5 text-emerald-400">
                                  {formatEGP(inst.paidAmountEgp)}
                                </td>
                                <td className="px-3 py-2.5 font-black text-[#C9A84C]">
                                  {inst.status === 'paid' ? '0 ج.م' : formatEGP(instRem)}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                      inst.status === 'paid'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : instOverdue
                                          ? 'bg-red-500/20 text-red-300'
                                          : inst.status === 'partial'
                                            ? 'bg-amber-500/20 text-amber-300'
                                            : 'bg-zinc-800 text-zinc-300'
                                    }`}
                                  >
                                    {inst.status === 'paid'
                                      ? 'مسدّد'
                                      : instOverdue
                                        ? `متأخر ${instLateDays} يوم`
                                        : inst.status === 'partial'
                                          ? 'جزئي'
                                          : 'مستحق'}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5">
                                  {inst.status === 'paid' ? (
                                    <span className="text-emerald-400">مكتمل ✓</span>
                                  ) : (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPayTarget({ debt: item, installment: inst })
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg bg-[#C9A84C] px-2.5 py-1.5 text-[11px] font-black text-black hover:bg-[#d8b95c]"
                                      >
                                        <CreditCard className="h-3.5 w-3.5" />
                                        تحصيل
                                      </button>
                                      {instWa && (
                                        <a
                                          href={instWa}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/20"
                                        >
                                          <MessageCircle className="h-3.5 w-3.5" />
                                          تذكير
                                        </a>
                                      )}
                                      {inst.status === 'pending' && inst.paidAmountEgp === 0 && (
                                        <button
                                          type="button"
                                          onClick={() => setCancelInstTarget(inst)}
                                          title="إلغاء القسط"
                                          className="inline-flex items-center rounded-lg border border-red-500/35 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal 1: Build / Edit Installment Schedule */}
      {scheduleTarget && (
        <InstallmentScheduleModal
          actor={currentUser}
          debt={scheduleTarget}
          onClose={() => setScheduleTarget(null)}
          onSaved={(msg) => {
            setScheduleTarget(null);
            onSuccessToast(msg);
            void loadDebts();
          }}
        />
      )}

      {/* Modal 2: Record Debt / Installment Payment */}
      {payTarget && (
        <PayInstallmentModal
          actor={currentUser}
          debt={payTarget.debt}
          installment={payTarget.installment}
          onClose={() => setPayTarget(null)}
          onPaid={(receipt, msg) => {
            setPayTarget(null);
            onSuccessToast(msg);
            void loadDebts();
            onOpenReceipt(receipt);
          }}
        />
      )}

      {/* Modal 3: Confirm Cancel Pending Installment */}
      {cancelInstTarget && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !cancellingInst) setCancelInstTarget(null);
          }}
        >
          <div className="mx-auto my-8 w-full max-w-md rounded-2xl border border-red-500/30 bg-[#0D0D0D] p-5 shadow-2xl">
            <h3 className="text-base font-black text-white">تأكيد إلغاء القسط</h3>
            <p className="mt-2 text-sm text-zinc-300">
              هل تريد إلغاء القسط رقم <strong>#{cancelInstTarget.installmentNumber}</strong> المستحق
              بتاريخ <strong dir="ltr">{cancelInstTarget.dueDate}</strong> بقيمة{' '}
              <strong>{formatEGP(cancelInstTarget.amountEgp)}</strong>؟ (لن يؤثر ذلك على أصل المديونية
              المتبقية على الاشتراك).
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={cancellingInst}
                onClick={() => setCancelInstTarget(null)}
                className="min-h-[42px] rounded-xl border border-white/15 bg-black px-4 text-xs font-bold text-zinc-300"
              >
                تراجع
              </button>
              <button
                type="button"
                disabled={cancellingInst}
                onClick={() => void handleConfirmCancelInstallment()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#A52A2A] px-4 text-xs font-black text-white hover:bg-red-700 disabled:opacity-50"
              >
                {cancellingInst && <Loader2 className="h-4 w-4 animate-spin" />}
                تأكيد إلغاء القسط
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// Modal: Create / Replace Installment Schedule
// ============================================================================

interface InstallmentScheduleModalProps {
  actor: UserAccount;
  debt: DebtWithInstallmentsItem;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const InstallmentScheduleModal: React.FC<InstallmentScheduleModalProps> = ({
  actor,
  debt,
  onClose,
  onSaved,
}) => {
  const remainingTarget = Math.round(debt.subscription.remainingAmountEgp);
  const [countInput, setCountInput] = useState('2');
  const [intervalDays, setIntervalDays] = useState('30');
  const [firstDueDate, setFirstDueDate] = useState(() =>
    addDaysToDateKey(getCairoTodayKey(), 7)
  );
  const [rows, setRows] = useState<{ dueDate: string; amountStr: string; notes: string }[]>(() => {
    const half = Math.floor(remainingTarget / 2);
    const second = remainingTarget - half;
    const today = getCairoTodayKey();
    if (remainingTarget <= 1) {
      return [{ dueDate: addDaysToDateKey(today, 7), amountStr: String(remainingTarget), notes: '' }];
    }
    return [
      { dueDate: addDaysToDateKey(today, 7), amountStr: String(half), notes: '' },
      { dueDate: addDaysToDateKey(today, 37), amountStr: String(second), notes: '' },
    ];
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose, saving]);

  const handleAutoSplit = () => {
    const n = Math.min(24, Math.max(1, parseLocalizedInt(countInput) || 2));
    const step = Math.min(90, Math.max(1, parseLocalizedInt(intervalDays) || 30));
    const start = firstDueDate || getCairoTodayKey();

    const base = Math.floor(remainingTarget / n);
    let rem = remainingTarget - base * n;
    const nextRows: { dueDate: string; amountStr: string; notes: string }[] = [];
    for (let i = 0; i < n; i++) {
      const amt = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
      if (amt <= 0) continue;
      nextRows.push({
        dueDate: addDaysToDateKey(start, i * step),
        amountStr: String(amt),
        notes: '',
      });
    }
    setRows(nextRows);
    setError(null);
  };

  const totalScheduled = useMemo(
    () =>
      rows.reduce((sum, r) => {
        const val = parseLocalizedInt(r.amountStr);
        return sum + (Number.isInteger(val) && val > 0 ? val : 0);
      }, 0),
    [rows]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);

    const entries: InstallmentDraftEntry[] = [];
    for (let i = 0; i < rows.length; i++) {
      const amt = parseLocalizedInt(rows[i].amountStr);
      if (!Number.isInteger(amt) || amt <= 0) {
        setError(`يرجى إدخال مبلغ صحيح موجب للقسط رقم ${i + 1}.`);
        return;
      }
      if (!rows[i].dueDate) {
        setError(`يرجى تحديد تاريخ استحقاق القسط رقم ${i + 1}.`);
        return;
      }
      entries.push({
        dueDate: rows[i].dueDate,
        amountEgp: amt,
        notes: rows[i].notes,
      });
    }

    if (totalScheduled > remainingTarget) {
      setError(
        `مجموع الأقساط (${formatEGP(totalScheduled)}) يتجاوز المتبقي على الاشتراك (${formatEGP(remainingTarget)}).`
      );
      return;
    }

    setSaving(true);
    try {
      const { createdCount, queuedOffline } = await saveInstallmentSchedule(actor, {
        subscription: debt.subscription,
        memberPhone: debt.memberPhone,
        existingInstallments: debt.installments,
        entries,
      });
      onSaved(
        queuedOffline
          ? `تم حفظ جدول من ${createdCount} قسط محلياً بانتظار المزامنة.`
          : `تم اعتماد جدول الأقساط (${createdCount} قسط) لـ ${debt.subscription.memberName} بنجاح.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ جدول الأقساط.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto my-4 w-full max-w-xl rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h3 className="text-base font-black text-white">جدولة أقساط المديونية</h3>
            <p className="text-xs text-zinc-400">
              {debt.subscription.memberName} · {debt.subscription.planName} · المتبقي:{' '}
              <strong className="text-[#C9A84C]">{formatEGP(remainingTarget)}</strong>
            </p>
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

          {/* Auto-split generator */}
          <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
            <p className="mb-2.5 text-xs font-bold text-[#C9A84C]">تقسيم تلقائي سريع</p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">عدد الأقساط</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={countInput}
                  onChange={(e) => setCountInput(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-black px-2.5 text-xs font-bold text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">الفاصل (أيام)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={intervalDays}
                  onChange={(e) => setIntervalDays(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-black px-2.5 text-xs font-bold text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">أول قسط</label>
                <input
                  type="date"
                  value={firstDueDate}
                  onChange={(e) => setFirstDueDate(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-black px-2 text-[11px] text-white"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleAutoSplit}
                  className="min-h-[38px] w-full rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/15 px-3 text-xs font-black text-[#C9A84C] hover:bg-[#C9A84C]/25"
                >
                  توليد الجدول
                </button>
              </div>
            </div>
          </div>

          {/* Editable Rows */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-300">تفاصيل الأقساط ({rows.length})</span>
              <button
                type="button"
                onClick={() =>
                  setRows((prev) => [
                    ...prev,
                    {
                      dueDate: addDaysToDateKey(
                        prev[prev.length - 1]?.dueDate || getCairoTodayKey(),
                        30
                      ),
                      amountStr: String(Math.max(1, remainingTarget - totalScheduled)),
                      notes: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-bold text-[#C9A84C] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                إضافة قسط
              </button>
            </div>

            {rows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-black/50 p-3 sm:grid-cols-12 sm:items-center"
              >
                <div className="text-xs font-extrabold text-zinc-400 sm:col-span-2">
                  قسط #{idx + 1}
                </div>
                <div className="sm:col-span-4">
                  <input
                    type="date"
                    required
                    value={row.dueDate}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, dueDate: e.target.value } : r))
                      )
                    }
                    className="min-h-[40px] w-full rounded-lg border border-white/15 bg-black px-2.5 text-xs text-white"
                  />
                </div>
                <div className="sm:col-span-4">
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    required
                    value={row.amountStr}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, amountStr: e.target.value } : r))
                      )
                    }
                    placeholder="المبلغ ج.م"
                    className="min-h-[40px] w-full rounded-lg border border-white/15 bg-black px-2.5 text-xs font-extrabold text-[#C9A84C]"
                  />
                </div>
                <div className="flex justify-end sm:col-span-2">
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-red-300"
                      aria-label="حذف السطر"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Sum Indicator */}
          <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/70 px-3.5 py-2.5 text-xs">
            <span className="text-zinc-400">إجمالي الأقساط المجدولة:</span>
            <span
              className={`font-black ${
                totalScheduled > remainingTarget
                  ? 'text-red-400'
                  : totalScheduled === remainingTarget
                    ? 'text-emerald-400'
                    : 'text-[#C9A84C]'
              }`}
            >
              {formatEGP(totalScheduled)} / {formatEGP(remainingTarget)}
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
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-5 text-xs font-black text-black hover:bg-[#d8b95c] disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              حفظ جدول الأقساط
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// Modal: Record Installment or Direct Debt Payment (with Ref# + Instant Receipt)
// ============================================================================

interface PayInstallmentModalProps {
  actor: UserAccount;
  debt: DebtWithInstallmentsItem;
  installment: InstallmentRecord | null;
  onClose: () => void;
  onPaid: (receipt: PrintableReceiptData, message: string) => void;
}

const PayInstallmentModal: React.FC<PayInstallmentModalProps> = ({
  actor,
  debt,
  installment,
  onClose,
  onPaid,
}) => {
  const maxRemaining = Math.round(debt.subscription.remainingAmountEgp);
  const suggestedAmount = installment
    ? Math.min(maxRemaining, Math.max(1, installment.amountEgp - installment.paidAmountEgp))
    : maxRemaining;

  const [amountInput, setAmountInput] = useState(String(suggestedAmount));
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => getCairoTodayKey());
  const [notes, setNotes] = useState('');
  const [requireRefForNonCash, setRequireRefForNonCash] = useState<boolean>(
    DEFAULT_FINANCE_SETTINGS.requireReferenceForNonCash
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getFinanceSettings()
      .then((s) => setRequireRefForNonCash(s.requireReferenceForNonCash))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose, saving]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);

    const parsedAmount = parseLocalizedInt(amountInput);
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setError('يرجى إدخال مبلغ صحيح موجب بالجنيه المصري (بدون كسور).');
      return;
    }
    if (parsedAmount > maxRemaining) {
      setError(`المبلغ يتجاوز المتبقي على الاشتراك (${formatEGP(maxRemaining)}).`);
      return;
    }
    const cleanRef = toWesternDigits(referenceNumber).trim();
    if (method !== 'cash' && requireRefForNonCash && cleanRef.length < 2) {
      setError(`الرقم المرجعي إلزامي عند الدفع بـ ${PAYMENT_METHOD_LABELS_AR[method]}.`);
      return;
    }

    setSaving(true);
    try {
      const res = await recordInstallmentPayment(actor, {
        subscription: debt.subscription,
        installment,
        amountEgp: parsedAmount,
        method,
        referenceNumber: cleanRef,
        paymentDate,
        notes,
      });

      onPaid(
        {
          receiptNumber: res.receiptNumber,
          title: installment
            ? `سداد قسط #${installment.installmentNumber}`
            : 'سداد متبقي اشتراك',
          categoryName: debt.subscription.planName,
          customerName: debt.subscription.memberName,
          customerPhone: debt.memberPhone || undefined,
          dateKey: paymentDate,
          amountEgp: parsedAmount,
          remainingDebtEgp: res.remainingDebtEgp,
          method,
          referenceNumber: method === 'cash' ? undefined : cleanRef || undefined,
          kind: 'subscription',
          status: 'completed',
          cashierName: actor.fullName || actor.username,
          notes: res.payment.notes,
        },
        res.queuedOffline
          ? `تم تسجيل السداد (${res.receiptNumber}) محلياً بانتظار المزامنة.`
          : `تم تحصيل ${formatEGP(parsedAmount)} وإصدار الإيصال (${res.receiptNumber}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل السداد.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto my-4 w-full max-w-lg rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h3 className="text-base font-black text-white">
              {installment ? `تحصيل القسط #${installment.installmentNumber}` : 'تحصيل سداد مديونية'}
            </h3>
            <p className="text-xs text-zinc-400">
              {debt.subscription.memberName} · {debt.subscription.planName}
            </p>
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

          <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-white/10 bg-black/60 p-3 text-xs">
            <div>
              <span className="text-zinc-500">المتبقي الكلي على الاشتراك</span>
              <p className="mt-0.5 text-sm font-black text-[#C9A84C]">{formatEGP(maxRemaining)}</p>
            </div>
            {installment && (
              <div>
                <span className="text-zinc-500">استحقاق هذا القسط</span>
                <p className="mt-0.5 font-mono text-sm font-bold text-white" dir="ltr">
                  {installment.dueDate}
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المبلغ المحصّل (ج.م صحيح) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-base font-black text-[#C9A84C] outline-none focus:border-[#C9A84C]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">تاريخ التحصيل *</label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">طريقة الدفع *</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['cash', 'vodafone_cash', 'instapay', 'card'] as PaymentMethod[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[40px] rounded-xl border px-2 text-xs font-bold transition ${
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

          {method !== 'cash' && (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                الرقم المرجعي {requireRefForNonCash ? '*' : '(اختياري)'}
              </label>
              <input
                type="text"
                dir="ltr"
                required={requireRefForNonCash}
                minLength={requireRefForNonCash ? 2 : 0}
                maxLength={80}
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="مثال: VF-442109"
                className="min-h-[44px] w-full rounded-xl border border-[#C9A84C]/40 bg-black px-3.5 font-mono text-sm text-white outline-none focus:border-[#C9A84C]"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">ملاحظات</label>
            <textarea
              rows={2}
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات اختيارية..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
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
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-5 text-xs font-black text-black hover:bg-[#d8b95c] disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              تأكيد التحصيل وإصدار الإيصال
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
