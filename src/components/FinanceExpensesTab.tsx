import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  FileImage,
  Filter,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
  TrendingDown,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  EXPENSE_CATEGORY_LABELS_AR,
  FINANCE_VALIDATION_LIMITS,
  PAYMENT_METHOD_LABELS_AR,
  type ExpenseCategory,
  type ExpenseRecord,
  type FinanceSettings,
  type ManagedExpenseCategory,
  type PaymentMethod,
} from '../types/gym';
import {
  DEFAULT_FINANCE_SETTINGS,
  getFinanceSettings,
  listExpenseCategories,
} from '../services/financeConfigService';
import {
  approvePendingExpense,
  ensureRecurringExpensesForMonth,
  listManagedExpenses,
  listPendingExpenses,
  recordManagedExpense,
  resolveExpenseCategoryLabel,
  voidOrRejectExpense,
  type RecurringGenerationResult,
} from '../services/expensesService';
import { listUsersPaginated } from '../services/authService';
import {
  compressInvoicePhotoToDataUrl,
  formatCairoDateTime,
  formatEGP,
  getCairoTodayKey,
  parseLocalizedInt,
  toWesternDigits,
} from '../utils/validation';

interface FinanceExpensesTabProps {
  currentUser: UserAccount;
  openCreateModalToken?: number;
  onSuccessToast: (message: string) => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'vodafone_cash', 'instapay', 'card'];

const STATUS_LABELS_AR: Record<ExpenseRecord['status'], string> = {
  completed: 'معتمد ومصروف',
  pending: 'بانتظار اعتماد المدير',
  voided: 'ملغي / مرفوض',
};

function getCurrentCairoMonthKey(): string {
  return getCairoTodayKey().slice(0, 7);
}

export const FinanceExpensesTab: React.FC<FinanceExpensesTabProps> = ({
  currentUser,
  openCreateModalToken = 0,
  onSuccessToast,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentCairoMonthKey());

  // Settings & Managed Categories
  const [finSettings, setFinSettings] = useState<FinanceSettings>({
    ...DEFAULT_FINANCE_SETTINGS,
    updatedAt: null,
    updatedBy: '',
  });
  const [categories, setCategories] = useState<ManagedExpenseCategory[]>([]);
  const [recorders, setRecorders] = useState<{ uid: string; name: string }[]>([]);

  // Ledger state
  const [items, setItems] = useState<ExpenseRecord[]>([]);
  const [pendingQueue, setPendingQueue] = useState<ExpenseRecord[]>([]);
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [hasPendingWrites, setHasPendingWrites] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Recurring monthly auto-generation state (Admin-only)
  const [recurringChecking, setRecurringChecking] = useState(false);
  const [recurringBanner, setRecurringBanner] = useState<RecurringGenerationResult | null>(null);
  const checkedMonthsRef = useRef<Set<string>>(new Set());

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | PaymentMethod>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'pending' | 'voided'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [recordedByFilter, setRecordedByFilter] = useState<string>('all');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<{
    title: string;
    subtitle: string;
    url: string;
  } | null>(null);
  const [approveTarget, setApproveTarget] = useState<ExpenseRecord | null>(null);
  const [approving, setApproving] = useState(false);
  const [voidTarget, setVoidTarget] = useState<ExpenseRecord | null>(null);

  // Open create modal when triggered externally from FinanceView header
  const lastTokenRef = useRef(openCreateModalToken);
  useEffect(() => {
    if (openCreateModalToken > 0 && openCreateModalToken !== lastTokenRef.current) {
      lastTokenRef.current = openCreateModalToken;
      setCreateOpen(true);
    }
  }, [openCreateModalToken]);

  // Load settings, managed categories, and recorders (Admin)
  useEffect(() => {
    let active = true;
    const loadMeta = async () => {
      try {
        const [settingsRes, catsRes] = await Promise.all([
          getFinanceSettings(),
          listExpenseCategories(currentUser, { includeArchived: false }),
        ]);
        if (!active) return;
        setFinSettings(settingsRes);
        setCategories(catsRes.items);

        if (isAdmin) {
          const usersRes = await listUsersPaginated(currentUser, { pageSize: 100 });
          if (!active) return;
          const staffAndAdmins = usersRes.items
            .filter((u) => u.role === 'admin' || u.role === 'staff')
            .map((u) => ({ uid: u.uid, name: u.fullName || u.username }));
          setRecorders(staffAndAdmins);
        }
      } catch {
        // Non-blocking fallback
      }
    };
    void loadMeta();
    return () => {
      active = false;
    };
  }, [currentUser, isAdmin]);

  // Fetch expenses ledger + pending queue (Admin)
  const fetchExpenses = useCallback(
    async (append = false) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const [listRes, pendingRes] = await Promise.all([
          listManagedExpenses(currentUser, {
            category: categoryFilter,
            method: methodFilter,
            status: statusFilter,
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined,
            recordedBy: isAdmin ? recordedByFilter : undefined,
            search,
            pageSize: 25,
            cursor: append ? cursor : null,
          }),
          isAdmin && !append ? listPendingExpenses(currentUser) : Promise.resolve(null),
        ]);

        setItems((prev) => (append ? [...prev, ...listRes.items] : listRes.items));
        setCursor(listRes.lastDoc);
        setHasMore(listRes.hasMore);
        setFromCache(listRes.fromCache);
        setHasPendingWrites(listRes.hasPendingWrites);
        if (pendingRes) {
          setPendingQueue(pendingRes.items);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تحميل سجل المصروفات.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      currentUser,
      isAdmin,
      categoryFilter,
      methodFilter,
      statusFilter,
      dateFrom,
      dateTo,
      recordedByFilter,
      search,
      cursor,
    ]
  );

  // Trigger fetch on filter changes
  useEffect(() => {
    void fetchExpenses(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter, methodFilter, statusFilter, dateFrom, dateTo, recordedByFilter]);

  // Auto-generate recurring monthly due entries when Admin opens a month
  const runRecurringCheck = useCallback(
    async (monthKey: string, manual = false) => {
      if (!isAdmin) return;
      if (!manual && checkedMonthsRef.current.has(monthKey)) return;
      checkedMonthsRef.current.add(monthKey);
      setRecurringChecking(true);
      try {
        const res = await ensureRecurringExpensesForMonth(currentUser, monthKey);
        if (res.generatedCount > 0) {
          setRecurringBanner(res);
          onSuccessToast(
            `تم توليد ${res.generatedCount} مصروف شهري متكرر مستحق لشهر ${monthKey} وبانتظار الاعتماد.`
          );
          await fetchExpenses(false);
        } else if (manual) {
          if (res.totalRecurringTemplates === 0) {
            onSuccessToast('لا توجد فئات مصروفات متكررة مفعّلة. يمكنك تفعيلها من «الإعدادات والفئات».');
          } else {
            onSuccessToast(`جميع المصروفات المتكررة لشهر ${monthKey} مولّدة بالفعل.`);
          }
        }
      } catch (err) {
        if (manual) {
          setError(err instanceof Error ? err.message : 'تعذر فحص المصروفات المتكررة.');
        }
      } finally {
        setRecurringChecking(false);
      }
    },
    [isAdmin, currentUser, onSuccessToast, fetchExpenses]
  );

  useEffect(() => {
    if (isAdmin && selectedMonth) {
      void runRecurringCheck(selectedMonth, false);
    }
  }, [isAdmin, selectedMonth, runRecurringCheck]);

  // Build category filter options merging managed categories + legacy fallback
  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((c) => map.set(c.code, c.name));
    (Object.keys(EXPENSE_CATEGORY_LABELS_AR) as ExpenseCategory[]).forEach((code) => {
      if (!map.has(code)) map.set(code, EXPENSE_CATEGORY_LABELS_AR[code]);
    });
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [categories]);

  // Compute summary metrics strictly scoped to the viewer's visible records
  const metrics = useMemo(() => {
    let completedTotalEgp = 0;
    let completedCount = 0;
    let cashCompletedEgp = 0;
    let digitalCompletedEgp = 0;
    let ownPendingCount = 0;
    let ownPendingEgp = 0;

    for (const item of items) {
      if (item.status === 'completed') {
        completedTotalEgp += item.amountEgp;
        completedCount += 1;
        if (item.method === 'cash') cashCompletedEgp += item.amountEgp;
        else digitalCompletedEgp += item.amountEgp;
      } else if (item.status === 'pending') {
        ownPendingCount += 1;
        ownPendingEgp += item.amountEgp;
      }
    }

    const adminPendingTotalEgp = pendingQueue.reduce((s, e) => s + e.amountEgp, 0);

    return {
      completedTotalEgp,
      completedCount,
      cashCompletedEgp,
      digitalCompletedEgp,
      pendingCount: isAdmin ? pendingQueue.length : ownPendingCount,
      pendingTotalEgp: isAdmin ? adminPendingTotalEgp : ownPendingEgp,
    };
  }, [items, pendingQueue, isAdmin]);

  const handleConfirmApprove = async () => {
    if (!approveTarget || approving) return;
    setApproving(true);
    setError(null);
    try {
      const { queuedOffline } = await approvePendingExpense(currentUser, approveTarget);
      onSuccessToast(
        queuedOffline
          ? `تم اعتماد المصروف «${approveTarget.title}» محلياً وبانتظار المزامنة.`
          : `تم اعتماد وصرف «${approveTarget.title}» (${formatEGP(approveTarget.amountEgp)}) وتحديث الملخصات.`
      );
      setApproveTarget(null);
      await fetchExpenses(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر اعتماد المصروف.');
    } finally {
      setApproving(false);
    }
  };

  const handleConfirmVoid = async (reason: string) => {
    if (!voidTarget) return;
    const { queuedOffline } = await voidOrRejectExpense(currentUser, voidTarget, reason);
    const wasPending = voidTarget.status === 'pending';
    onSuccessToast(
      queuedOffline
        ? `تم ${wasPending ? 'رفض' : 'عكس'} المصروف محلياً وبانتظار المزامنة.`
        : wasPending
          ? `تم رفض وإلغاء الطلب المعلق «${voidTarget.title}» وتسجيل السبب في سجل المراجعة.`
          : `تم عكس المصروف «${voidTarget.title}» (${formatEGP(voidTarget.amountEgp)}) وتحديث الملخصات.`
    );
    setVoidTarget(null);
    await fetchExpenses(false);
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setMethodFilter('all');
    setStatusFilter('all');
    setDateFrom('');
    setDateTo('');
    setRecordedByFilter('all');
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    categoryFilter !== 'all' ||
    methodFilter !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    recordedByFilter !== 'all';

  return (
    <div className="space-y-5">
      {/* Top Action & Month Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-extrabold text-white">
            {isAdmin ? 'سجل المصروفات التشغيلية والموافقات' : 'مصروفات ورديتي'}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            {isAdmin
              ? 'إدارة المصروفات المعتمدة، فواتير التشغيل، المصروفات الشهرية المتكررة، وطلبات اعتماد الموظفين.'
              : `يمكنك تسجيل المصروفات المباشرة حتى ${formatEGP(finSettings.staffExpenseLimitEgp)}؛ أي مبلغ أعلى يُرسل تلقائياً لاعتماد المدير.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-black px-2.5 py-1.5">
              <CalendarClock className="h-4 w-4 text-[#C9A84C]" />
              <label htmlFor="exp-recurring-month" className="sr-only">
                شهر المصروفات المتكررة
              </label>
              <input
                id="exp-recurring-month"
                type="month"
                value={selectedMonth}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) setSelectedMonth(val);
                }}
                dir="ltr"
                className="bg-transparent text-xs font-bold text-white tabular-nums focus:outline-none"
              />
              <button
                type="button"
                disabled={recurringChecking}
                onClick={() => void runRecurringCheck(selectedMonth, true)}
                title="فحص وتوليد المصروفات المتكررة لهذا الشهر"
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2 text-[11px] font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 disabled:opacity-50 whitespace-nowrap"
              >
                {recurringChecking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Repeat className="h-3.5 w-3.5" />
                )}
                فحص المتكررة
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void fetchExpenses(false)}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:bg-white/5 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            تسجيل مصروف
          </button>
        </div>
      </div>

      {/* Offline / Pending Sync Notice */}
      {(fromCache || hasPendingWrites) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>
            {hasPendingWrites
              ? 'توجد مصروفات مسجلة محلياً بانتظار المزامنة فور عودة الاتصال بالإنترنت.'
              : 'يتم عرض البيانات من الذاكرة المحلية المؤقتة لحين استقرار الاتصال.'}
          </span>
          <span className="font-bold">بانتظار المزامنة</span>
        </div>
      )}

      {/* Auto-Generated Recurring Expenses Notice (Admin) */}
      {isAdmin && recurringBanner && recurringBanner.generatedCount > 0 && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 p-4 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <Repeat className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A84C]" />
            <div>
              <p className="font-extrabold text-white">
                تم توليد {recurringBanner.generatedCount} مصروف شهري متكرر مستحق لشهر{' '}
                <span dir="ltr" className="tabular-nums">
                  {recurringBanner.monthKey}
                </span>
              </p>
              <p className="mt-0.5 text-zinc-300">
                البنود: {recurringBanner.generatedNames.join(' · ')} — أضيفت في قائمة الانتظار
                أدناه لمراجعتها واعتمادها عند السداد.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setRecurringBanner(null)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="إغلاق الإشعار"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded-lg p-1 text-red-300 hover:bg-white/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Strip (Strictly Scoped by Role) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
          <p className="text-xs font-bold text-zinc-400">
            {isAdmin ? 'المصروفات المعتمدة (نتائج العرض)' : 'إجمالي مصروفاتي المعتمدة'}
          </p>
          <p className="mt-1.5 text-2xl font-black text-red-400 tabular-nums">
            {formatEGP(metrics.completedTotalEgp)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 tabular-nums">
            عدد العمليات المعتمدة: {metrics.completedCount}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
          <p className="text-xs font-bold text-zinc-400">
            {isAdmin ? 'بانتظار الاعتماد (موظفون + متكررة)' : 'طلباتي بانتظار اعتماد المدير'}
          </p>
          <p
            className={`mt-1.5 text-2xl font-black tabular-nums ${
              metrics.pendingCount > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {formatEGP(metrics.pendingTotalEgp)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 tabular-nums">
            {metrics.pendingCount > 0
              ? `${metrics.pendingCount} طلب بانتظار المراجعة`
              : 'لا توجد طلبات معلقة'}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
          {isAdmin ? (
            <>
              <p className="text-xs font-bold text-zinc-400">توزيع الصرف (كاش مقابل رقمي)</p>
              <p className="mt-1.5 text-lg font-black text-white tabular-nums">
                كاش: {formatEGP(metrics.cashCompletedEgp)}
              </p>
              <p className="mt-1 text-xs text-zinc-400 tabular-nums">
                رقمي/بطاقة: {formatEGP(metrics.digitalCompletedEgp)}
              </p>
            </>
          ) : (
            <>
              <p className="text-xs font-bold text-zinc-400">حد الصرف المباشر للموظف</p>
              <p className="mt-1.5 text-2xl font-black text-[#C9A84C] tabular-nums">
                {formatEGP(finSettings.staffExpenseLimitEgp)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                المبالغ الأعلى تتطلب اعتماد المدير قبل خصمها
              </p>
            </>
          )}
        </div>
      </div>

      {/* Admin-Only Pending Approvals & Recurring Monthly Due Queue */}
      {isAdmin && pendingQueue.length > 0 && (
        <section className="rounded-2xl border border-amber-500/35 bg-[#0D0D0D] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h3 className="text-sm font-extrabold text-amber-300">
                قائمة انتظار الاعتماد والاستحقاقات الشهرية ({pendingQueue.length})
              </h3>
              <p className="text-xs text-zinc-400">
                لا تُحتسب هذه المبالغ ضمن المصروفات أو تقارير الأرباح حتى يتم اعتمادها.
              </p>
            </div>
            <span className="text-sm font-black text-amber-300 tabular-nums">
              الإجمالي المعلق: {formatEGP(metrics.pendingTotalEgp)}
            </span>
          </div>

          <div className="mt-3 divide-y divide-white/10">
            {pendingQueue.map((exp) => (
              <div
                key={exp.id}
                className="flex flex-col gap-3 py-3 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-extrabold text-white">{exp.title}</p>
                    <span className="text-xs font-bold text-amber-300">
                      {exp.isRecurringGenerated ? '· استحقاق شهري متكرر' : '· طلب موظف فوق الحد'}
                    </span>
                    {exp.pendingSync && (
                      <span className="text-xs font-bold text-amber-400">· بانتظار المزامنة</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                    <span>{resolveExpenseCategoryLabel(exp)}</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="tabular-nums">
                      {exp.expenseDate}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{PAYMENT_METHOD_LABELS_AR[exp.method]}</span>
                    {exp.vendorName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>المورّد: {exp.vendorName}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>بواسطة: {exp.createdByName}</span>
                  </div>
                  {exp.notes && <p className="text-xs text-zinc-500">{exp.notes}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="text-base font-black text-amber-300 tabular-nums">
                    {formatEGP(exp.amountEgp)}
                  </span>

                  {exp.receiptPhotoUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoPreview({
                          title: exp.title,
                          subtitle: `${resolveExpenseCategoryLabel(exp)} · ${exp.expenseDate} · ${formatEGP(exp.amountEgp)}`,
                          url: exp.receiptPhotoUrl!,
                        })
                      }
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-white/15 bg-black px-2.5 text-xs font-bold text-zinc-200 hover:bg-white/5 whitespace-nowrap"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#C9A84C]" />
                      الفاتورة
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setApproveTarget(exp)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-black hover:bg-emerald-400 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    اعتماد وصرف
                  </button>

                  <button
                    type="button"
                    onClick={() => setVoidTarget(exp)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-xs font-bold text-red-300 hover:bg-red-500/20 whitespace-nowrap"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    رفض
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search & Filters Bar */}
      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void fetchExpenses(false);
            }}
            className="relative flex-1"
          >
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث ببيان المصروف، اسم المورّد، رقم الفاتورة..."
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-16 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
            <button
              type="submit"
              className="absolute left-1.5 top-1/2 -translate-y-1/2 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-white/20"
            >
              بحث
            </button>
          </form>

          {/* Status Segmented Control */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-black p-1">
            {(
              [
                { id: 'all', label: 'الكل' },
                { id: 'completed', label: 'معتمد' },
                { id: 'pending', label: 'معلق' },
                { id: 'voided', label: 'ملغي' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-colors whitespace-nowrap ${
                  statusFilter === opt.id
                    ? 'bg-[#C9A84C] text-black'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold whitespace-nowrap ${
              showAdvancedFilters || hasActiveFilters
                ? 'border-[#C9A84C]/50 bg-[#C9A84C]/10 text-[#C9A84C]'
                : 'border-white/15 bg-black text-zinc-300 hover:bg-white/5'
            }`}
          >
            <Filter className="h-4 w-4" />
            تصفية متقدمة
          </button>
        </div>

        {showAdvancedFilters && (
          <div className="grid grid-cols-1 gap-3 border-t border-white/10 pt-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-zinc-400">فئة المصروف</label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
              >
                <option value="all">كل الفئات</option>
                {categoryOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-zinc-400">طريقة الصرف</label>
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value as 'all' | PaymentMethod)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
              >
                <option value="all">كل الطرق</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-zinc-400">من تاريخ</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                dir="ltr"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-zinc-400">إلى تاريخ</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                dir="ltr"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            {isAdmin && (
              <div>
                <label className="mb-1 block text-[11px] font-bold text-zinc-400">سُجّل بواسطة</label>
                <select
                  value={recordedByFilter}
                  onChange={(e) => setRecordedByFilter(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="all">كل الموظفين والمديرين</option>
                  {recorders.map((r) => (
                    <option key={r.uid} value={r.uid}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {hasActiveFilters && (
              <div className="flex items-end sm:col-span-2 lg:col-span-5">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-xs font-bold text-[#C9A84C] hover:underline"
                >
                  مسح جميع الفلاتر
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Ledger Content */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-sm text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
          جاري تحميل سجل المصروفات...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] px-4 py-14 text-center">
          <TrendingDown className="mx-auto h-10 w-10 text-zinc-600" />
          <p className="mt-2 text-sm font-extrabold text-white">لا توجد مصروفات مطابقة</p>
          <p className="mt-1 text-xs text-zinc-400">
            {hasActiveFilters
              ? 'جرّب تعديل خيارات البحث أو التصفية لعرض نتائج أخرى.'
              : 'سجّل أول مصروف تشغيلي لتبدأ متابعة النفقات والفواتير.'}
          </p>
          <button
            type="button"
            onClick={() => (hasActiveFilters ? resetFilters() : setCreateOpen(true))}
            className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c]"
          >
            {hasActiveFilters ? 'عرض الكل' : 'تسجيل أول مصروف'}
          </button>
        </div>
      ) : (
        <>
          {/* Mobile & Tablet Cards (< lg) */}
          <div className="grid grid-cols-1 gap-3 lg:hidden">
            {items.map((exp) => {
              const isVoided = exp.status === 'voided';
              const isPending = exp.status === 'pending';
              const catLabel = resolveExpenseCategoryLabel(exp);
              return (
                <div
                  key={exp.id}
                  className={`rounded-2xl border p-4 ${
                    isVoided
                      ? 'border-white/5 bg-[#0A0A0A] opacity-70'
                      : isPending
                        ? 'border-amber-500/35 bg-[#0D0D0D]'
                        : 'border-white/10 bg-[#0D0D0D]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-extrabold ${
                          isVoided ? 'text-zinc-500 line-through' : 'text-white'
                        }`}
                      >
                        {exp.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                        <span>{catLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span dir="ltr" className="tabular-nums">
                          {exp.expenseDate}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{PAYMENT_METHOD_LABELS_AR[exp.method]}</span>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <p
                        className={`text-base font-black tabular-nums ${
                          isVoided
                            ? 'text-zinc-500 line-through'
                            : isPending
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }`}
                      >
                        {formatEGP(exp.amountEgp)}
                      </p>
                      <p
                        className={`text-[11px] font-bold ${
                          isVoided
                            ? 'text-red-400'
                            : isPending
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {STATUS_LABELS_AR[exp.status]}
                      </p>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
                    {exp.vendorName && <span>المورّد: {exp.vendorName}</span>}
                    {exp.invoiceRef && (
                      <span dir="ltr" className="tabular-nums">
                        فاتورة: {exp.invoiceRef}
                      </span>
                    )}
                    <span>بواسطة: {exp.createdByName}</span>
                    {exp.isRecurringGenerated && (
                      <span className="text-[#C9A84C]">· متكرر ({exp.recurringMonthKey})</span>
                    )}
                    {exp.lockedByClosingId && (
                      <span className="inline-flex items-center gap-1 text-zinc-300">
                        <Lock className="h-3 w-3" />
                        مقفل بتقفيل خزينة
                      </span>
                    )}
                    {exp.pendingSync && (
                      <span className="font-bold text-amber-400">· بانتظار المزامنة</span>
                    )}
                  </div>

                  {exp.notes && <p className="mt-1.5 text-xs text-zinc-500">{exp.notes}</p>}
                  {isVoided && exp.voidReason && (
                    <p className="mt-1.5 text-xs text-red-300">سبب الإلغاء: {exp.voidReason}</p>
                  )}

                  {(exp.receiptPhotoUrl || (isAdmin && !isVoided)) && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                      {exp.receiptPhotoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setPhotoPreview({
                              title: exp.title,
                              subtitle: `${catLabel} · ${exp.expenseDate} · ${formatEGP(exp.amountEgp)}`,
                              url: exp.receiptPhotoUrl!,
                            })
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:bg-white/5"
                        >
                          <FileImage className="h-3.5 w-3.5 text-[#C9A84C]" />
                          عرض صورة الفاتورة
                        </button>
                      )}

                      {isAdmin && isPending && (
                        <button
                          type="button"
                          onClick={() => setApproveTarget(exp)}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-black hover:bg-emerald-400"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          اعتماد وصرف
                        </button>
                      )}

                      {isAdmin && !isVoided && (
                        <button
                          type="button"
                          onClick={() => setVoidTarget(exp)}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-xs font-bold text-red-300 hover:bg-red-500/20"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          {isPending ? 'رفض' : 'عكس'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Table (lg+) */}
          <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-[#0D0D0D] lg:block">
            <table className="w-full text-right text-sm">
              <thead className="border-b border-white/10 bg-black/50 text-xs text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-bold">التاريخ</th>
                  <th className="px-4 py-3 font-bold">البيان والفئة</th>
                  <th className="px-4 py-3 font-bold">المورّد / الفاتورة</th>
                  <th className="px-4 py-3 font-bold">طريقة الصرف</th>
                  <th className="px-4 py-3 font-bold">المبلغ</th>
                  <th className="px-4 py-3 font-bold">الحالة</th>
                  <th className="px-4 py-3 font-bold">بواسطة</th>
                  <th className="px-4 py-3 font-bold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {items.map((exp) => {
                  const isVoided = exp.status === 'voided';
                  const isPending = exp.status === 'pending';
                  const catLabel = resolveExpenseCategoryLabel(exp);
                  return (
                    <tr
                      key={exp.id}
                      className={`hover:bg-white/[0.02] ${isVoided ? 'opacity-65' : ''}`}
                    >
                      <td className="px-4 py-3 text-xs text-zinc-300 tabular-nums whitespace-nowrap">
                        <span dir="ltr">{exp.expenseDate}</span>
                        {exp.createdAt && (
                          <p className="mt-0.5 text-[11px] text-zinc-500">
                            {formatCairoDateTime(exp.createdAt)}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <p
                          className={`text-xs font-extrabold ${
                            isVoided ? 'text-zinc-500 line-through' : 'text-white'
                          }`}
                        >
                          {exp.title}
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          {catLabel}
                          {exp.isRecurringGenerated && (
                            <span className="text-[#C9A84C]"> · متكرر ({exp.recurringMonthKey})</span>
                          )}
                          {exp.lockedByClosingId && (
                            <span className="text-zinc-300"> · مقفل بالخزينة</span>
                          )}
                          {exp.pendingSync && (
                            <span className="font-bold text-amber-400"> · بانتظار المزامنة</span>
                          )}
                        </p>
                        {exp.notes && (
                          <p className="mt-0.5 max-w-xs truncate text-[11px] text-zinc-500">
                            {exp.notes}
                          </p>
                        )}
                        {isVoided && exp.voidReason && (
                          <p className="mt-0.5 max-w-xs truncate text-[11px] text-red-300">
                            سبب الإلغاء: {exp.voidReason}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3 text-xs text-zinc-300">
                        <p>{exp.vendorName || '—'}</p>
                        {exp.invoiceRef && (
                          <p className="text-[11px] text-zinc-500 tabular-nums" dir="ltr">
                            {exp.invoiceRef}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3 text-xs text-zinc-300 whitespace-nowrap">
                        {PAYMENT_METHOD_LABELS_AR[exp.method]}
                      </td>

                      <td
                        className={`px-4 py-3 text-sm font-black tabular-nums whitespace-nowrap ${
                          isVoided
                            ? 'text-zinc-500 line-through'
                            : isPending
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }`}
                      >
                        {formatEGP(exp.amountEgp)}
                      </td>

                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            isVoided
                              ? 'text-red-400'
                              : isPending
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                          }`}
                        >
                          {STATUS_LABELS_AR[exp.status]}
                        </span>
                      </td>

                      <td className="px-4 py-3 text-xs text-zinc-400 whitespace-nowrap">
                        {exp.createdByName}
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {exp.receiptPhotoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoPreview({
                                  title: exp.title,
                                  subtitle: `${catLabel} · ${exp.expenseDate} · ${formatEGP(exp.amountEgp)}`,
                                  url: exp.receiptPhotoUrl!,
                                })
                              }
                              title="عرض صورة الفاتورة"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-black px-2.5 text-xs font-bold text-zinc-200 hover:bg-white/10"
                            >
                              <Eye className="h-3.5 w-3.5 text-[#C9A84C]" />
                              فاتورة
                            </button>
                          )}

                          {isAdmin && isPending && (
                            <button
                              type="button"
                              onClick={() => setApproveTarget(exp)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-500 px-2.5 text-xs font-extrabold text-black hover:bg-emerald-400"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              اعتماد
                            </button>
                          )}

                          {isAdmin && !isVoided && (
                            <button
                              type="button"
                              onClick={() => setVoidTarget(exp)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              {isPending ? 'رفض' : 'عكس'}
                            </button>
                          )}

                          {!exp.receiptPhotoUrl && (!isAdmin || isVoided) && (
                            <span className="text-xs text-zinc-600">—</span>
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
            <div className="flex justify-center pt-1">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void fetchExpenses(true)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-[#0D0D0D] px-5 text-xs font-bold text-white hover:bg-white/5 disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="h-4 w-4 animate-spin text-[#C9A84C]" />}
                تحميل المزيد من المصروفات
              </button>
            </div>
          )}
        </>
      )}

      {/* Record Expense Modal */}
      {createOpen && (
        <RecordManagedExpenseModal
          actor={currentUser}
          categories={categories}
          staffExpenseLimitEgp={finSettings.staffExpenseLimitEgp}
          onClose={() => setCreateOpen(false)}
          onSuccess={(msg) => {
            setCreateOpen(false);
            onSuccessToast(msg);
            void fetchExpenses(false);
          }}
        />
      )}

      {/* Admin Approve Pending Expense Confirmation Modal */}
      {approveTarget && isAdmin && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-6 backdrop-blur-sm sm:pt-12"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-emerald-500/35 bg-[#0E0E0E] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-white">تأكيد اعتماد وصرف المصروف</h3>
                <p className="mt-1 text-xs text-zinc-400">
                  سيتم اعتماد المصروف وإدراجه فوراً في تقارير المصروفات والخزينة.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !approving && setApproveTarget(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-white/10 bg-black/60 p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">البيان</span>
                <span className="font-bold text-white">{approveTarget.title}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">الفئة</span>
                <span className="text-zinc-200">{resolveExpenseCategoryLabel(approveTarget)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">طريقة الصرف</span>
                <span className="text-zinc-200">
                  {PAYMENT_METHOD_LABELS_AR[approveTarget.method]}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">المبلغ</span>
                <span className="text-base font-black text-emerald-400 tabular-nums">
                  {formatEGP(approveTarget.amountEgp)}
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={approving}
                onClick={() => setApproveTarget(null)}
                className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
              >
                تراجع
              </button>
              <button
                type="button"
                disabled={approving}
                onClick={() => void handleConfirmApprove()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-500 px-5 text-xs font-extrabold text-black hover:bg-emerald-400 disabled:opacity-50"
              >
                {approving && <Loader2 className="h-4 w-4 animate-spin" />}
                تأكيد الاعتماد والصرف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Void / Reject Modal */}
      {voidTarget && isAdmin && (
        <ExpenseVoidModal
          expense={voidTarget}
          onClose={() => setVoidTarget(null)}
          onConfirm={handleConfirmVoid}
        />
      )}

      {/* Invoice Photo Lightbox Modal */}
      {photoPreview && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/85 p-4 pt-6 backdrop-blur-sm sm:pt-10"
          role="dialog"
          aria-modal="true"
          onClick={() => setPhotoPreview(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0E0E0E] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-extrabold text-white">
                  صورة الفاتورة — {photoPreview.title}
                </h3>
                <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">{photoPreview.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoPreview(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 overflow-hidden rounded-xl border border-white/10 bg-black">
              <img
                src={photoPreview.url}
                alt={`فاتورة ${photoPreview.title}`}
                referrerPolicy="no-referrer"
                className="mx-auto max-h-[70vh] w-auto object-contain"
              />
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => setPhotoPreview(null)}
                className="min-h-[40px] rounded-xl bg-white/10 px-4 text-xs font-bold text-white hover:bg-white/20"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// Sub-Modal: Record Managed Expense (Admin & Staff with Invoice Photo + Limit)
// ============================================================================

interface RecordManagedExpenseModalProps {
  actor: UserAccount;
  categories: ManagedExpenseCategory[];
  staffExpenseLimitEgp: number;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const RecordManagedExpenseModal: React.FC<RecordManagedExpenseModalProps> = ({
  actor,
  categories,
  staffExpenseLimitEgp,
  onClose,
  onSuccess,
}) => {
  const isStaff = actor.role === 'staff';
  const fallbackOptions = useMemo(() => {
    if (categories.length > 0) {
      return categories.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        defaultVendor: c.defaultVendor,
      }));
    }
    return (Object.keys(EXPENSE_CATEGORY_LABELS_AR) as ExpenseCategory[]).map((code) => ({
      id: '',
      code,
      name: EXPENSE_CATEGORY_LABELS_AR[code],
      defaultVendor: '',
    }));
  }, [categories]);

  const [selectedCode, setSelectedCode] = useState<string>(() => fallbackOptions[0]?.code || 'other');
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [expenseDate, setExpenseDate] = useState(() => getCairoTodayKey());
  const [vendorName, setVendorName] = useState(() => fallbackOptions[0]?.defaultVendor || '');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [notes, setNotes] = useState('');
  const [receiptPhotoUrl, setReceiptPhotoUrl] = useState('');
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const selectedCat = useMemo(
    () => fallbackOptions.find((o) => o.code === selectedCode) ?? fallbackOptions[0],
    [fallbackOptions, selectedCode]
  );

  const parsedAmount = useMemo(() => parseLocalizedInt(amountInput), [amountInput]);
  const willRequireApproval =
    isStaff && parsedAmount !== null && parsedAmount > staffExpenseLimitEgp;

  const handleCategoryChange = (nextCode: string) => {
    setSelectedCode(nextCode);
    const nextCat = fallbackOptions.find((o) => o.code === nextCode);
    if (nextCat?.defaultVendor && !vendorName.trim()) {
      setVendorName(nextCat.defaultVendor);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    setCompressingPhoto(true);
    try {
      const dataUrl = await compressInvoicePhotoToDataUrl(file);
      setReceiptPhotoUrl(dataUrl);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر ضغط صورة الفاتورة.');
    } finally {
      setCompressingPhoto(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    setFormError(null);

    const amountVal = parseLocalizedInt(amountInput);
    if (amountVal === null || amountVal <= 0) {
      setFormError('يرجى إدخال مبلغ صحيح أكبر من صفر (عدد صحيح بالجنيه المصري بدون كسور).');
      return;
    }

    busyRef.current = true;
    setSubmitting(true);
    try {
      const { pendingApproval, queuedOffline } = await recordManagedExpense(actor, {
        title,
        categoryCode: selectedCat?.code || 'other',
        categoryId: selectedCat?.id || '',
        categoryName: selectedCat?.name || 'مصروفات أخرى',
        vendorName,
        invoiceRef,
        amountEgp: amountVal,
        method,
        expenseDate,
        notes,
        receiptPhotoUrl,
      });

      if (pendingApproval) {
        onSuccess(
          queuedOffline
            ? `تم حفظ طلب المصروف (${formatEGP(amountVal)}) محلياً وبانتظار المزامنة واعتماد المدير.`
            : `تم إرسال المصروف (${formatEGP(amountVal)}) لاعتماد المدير لأنه يتجاوز حد الصرف المباشر (${formatEGP(staffExpenseLimitEgp)}).`
        );
      } else {
        onSuccess(
          queuedOffline
            ? `تم تسجيل المصروف (${formatEGP(amountVal)}) محلياً وبانتظار المزامنة.`
            : `تم تسجيل واعتماد المصروف (${formatEGP(amountVal)}) وتحديث الملخصات بنجاح.`
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر تسجيل المصروف.');
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 pt-5 pb-8 backdrop-blur-sm sm:p-5 sm:pt-10"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#C9A84C]/30 bg-[#0E0E0E] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-black text-white">تسجيل مصروف تشغيلي جديد</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              القيد غير قابل للتعديل أو الحذف بعد الحفظ (يُصحَّح بالعكس فقط عبر المدير).
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {formError && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs font-bold text-red-200">
              {formError}
            </div>
          )}

          {willRequireApproval && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>
                المبلغ المدخل يتجاوز حد الصرف المباشر للموظف (
                <strong className="tabular-nums">{formatEGP(staffExpenseLimitEgp)}</strong>). سيتم
                حفظه بحالة <strong>بانتظار اعتماد المدير</strong> ولن يُخصم من الخزينة إلا بعد
                موافقته.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">
                فئة المصروف <span className="text-red-400">*</span>
              </label>
              <select
                value={selectedCode}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {fallbackOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">
                التاريخ <span className="text-red-400">*</span>
              </label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                dir="ltr"
                className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-zinc-300">
              بيان / وصف المصروف <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              required
              minLength={FINANCE_VALIDATION_LIMITS.titleMin}
              maxLength={FINANCE_VALIDATION_LIMITS.titleMax}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: فاتورة كهرباء شهر ديسمبر أو صيانة مشاية رقم 3"
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">
                المبلغ (ج.م صحيح) <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(toWesternDigits(e.target.value).replace(/[^0-9]/g, ''))}
                placeholder="مثال: 450"
                dir="ltr"
                className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-sm font-extrabold text-[#C9A84C] tabular-nums placeholder-zinc-600 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">
                طريقة الصرف <span className="text-red-400">*</span>
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">المورّد / الجهة</label>
              <input
                type="text"
                maxLength={FINANCE_VALIDATION_LIMITS.customerOrVendorMax}
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="مثال: شركة الكهرباء / فني الصيانة"
                className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-zinc-300">رقم الفاتورة / المرجع</label>
              <input
                type="text"
                maxLength={FINANCE_VALIDATION_LIMITS.invoiceRefMax}
                value={invoiceRef}
                onChange={(e) => setInvoiceRef(e.target.value)}
                placeholder="اختياري"
                dir="ltr"
                className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white tabular-nums placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-zinc-300">ملاحظات إضافية</label>
            <textarea
              rows={2}
              maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="أي تفاصيل إضافية تخص الفاتورة..."
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          {/* Optional Compressed Invoice Photo Upload */}
          <div className="rounded-xl border border-white/10 bg-black/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-zinc-200">صورة الفاتورة (اختياري)</p>
                <p className="text-[11px] text-zinc-500">
                  تُضغط تلقائياً لحجم خفيف بدون الحاجة لتخزين خارجي.
                </p>
              </div>
              <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20">
                {compressingPhoto ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                {receiptPhotoUrl ? 'تغيير الصورة' : 'إرفاق صورة'}
                <input
                  type="file"
                  accept="image/*"
                  disabled={compressingPhoto || submitting}
                  onChange={handlePhotoSelect}
                  className="hidden"
                />
              </label>
            </div>

            {receiptPhotoUrl && (
              <div className="mt-3 flex items-center gap-3">
                <img
                  src={receiptPhotoUrl}
                  alt="معاينة الفاتورة"
                  referrerPolicy="no-referrer"
                  className="h-16 w-16 rounded-lg border border-white/15 object-cover"
                />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-bold text-emerald-400">تم تجهيز صورة الفاتورة</p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    الحجم المضغوط: {Math.round(receiptPhotoUrl.length / 1024)} كيلوبايت
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReceiptPhotoUrl('')}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  إزالة
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-white/10 pt-3">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || compressingPhoto}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-5 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {willRequireApproval ? 'إرسال لاعتماد المدير' : 'حفظ المصروف'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// Sub-Modal: Admin Void / Reject Expense (Mandatory Reason)
// ============================================================================

interface ExpenseVoidModalProps {
  expense: ExpenseRecord;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

const ExpenseVoidModal: React.FC<ExpenseVoidModalProps> = ({ expense, onClose, onConfirm }) => {
  const isPending = expense.status === 'pending';
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = reason.trim();
    if (clean.length < FINANCE_VALIDATION_LIMITS.voidReasonMin) {
      setErr('يرجى كتابة سبب واضح (3 أحرف على الأقل).');
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await onConfirm(clean);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'تعذر تنفيذ الإلغاء.');
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-6 backdrop-blur-sm sm:pt-12"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl border border-red-500/35 bg-[#0E0E0E] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-red-300">
              {isPending ? 'رفض وإلغاء طلب مصروف معلق' : 'عكس مصروف معتمد'}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              {expense.title} · <span className="tabular-nums">{formatEGP(expense.amountEgp)}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {expense.lockedByClosingId && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              تنبيه: هذا المصروف مدرج ضمن تقفيل خزينة مقفل. بصفتك مدير النظام يمكنك عكسه مع توثيق
              السبب في سجل المراجعة.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {err && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-2.5 text-xs font-bold text-red-200">
              {err}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-bold text-zinc-300">
              سبب {isPending ? 'الرفض' : 'العكس / الإلغاء'} <span className="text-red-400">*</span>
            </label>
            <textarea
              required
              rows={3}
              minLength={FINANCE_VALIDATION_LIMITS.voidReasonMin}
              maxLength={FINANCE_VALIDATION_LIMITS.voidReasonMax}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: تكرار قيد أو مبلغ خاطئ أو فاتورة غير معتمدة..."
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-red-400 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
            >
              تراجع
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              تأكيد {isPending ? 'الرفض' : 'العكس'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
