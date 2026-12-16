import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Clock,
  Edit3,
  Info,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Tag,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  FINANCE_CONFIG_LIMITS,
  type FinanceSettings,
  type ManagedExpenseCategory,
  type ManagedIncomeCategory,
} from '../types/gym';
import {
  DEFAULT_FINANCE_SETTINGS,
  getFinanceSettings,
  listExpenseCategories,
  listIncomeCategories,
  saveExpenseCategory,
  saveFinanceSettings,
  saveIncomeCategory,
  seedDefaultExpenseCategories,
  seedDefaultIncomeCategories,
  toggleExpenseCategoryArchive,
  toggleIncomeCategoryArchive,
} from '../services/financeConfigService';
import {
  formatEGP,
  getCairoTodayKey,
  normalizeSearchText,
  parseLocalizedInt,
  toWesternDigits,
} from '../utils/validation';

interface FinanceCategoriesSettingsTabProps {
  currentUser: UserAccount;
  onSuccessToast: (message: string) => void;
}

interface ConfirmArchiveState {
  kind: 'income' | 'expense';
  id: string;
  name: string;
  nextActive: boolean;
  incomeItem?: ManagedIncomeCategory;
  expenseItem?: ManagedExpenseCategory;
}

export const FinanceCategoriesSettingsTab: React.FC<FinanceCategoriesSettingsTabProps> = ({
  currentUser,
  onSuccessToast,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const currentYear = getCairoTodayKey().slice(0, 4);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);

  // Settings state
  const [settings, setSettings] = useState<FinanceSettings>({
    ...DEFAULT_FINANCE_SETTINGS,
    updatedAt: null,
    updatedBy: '',
  });
  const [limitInput, setLimitInput] = useState(String(DEFAULT_FINANCE_SETTINGS.staffExpenseLimitEgp));
  const [prefixInput, setPrefixInput] = useState(DEFAULT_FINANCE_SETTINGS.receiptPrefix);
  const [openingInput, setOpeningInput] = useState(String(DEFAULT_FINANCE_SETTINGS.defaultOpeningBalanceEgp));
  const [requireRefInput, setRequireRefInput] = useState(
    DEFAULT_FINANCE_SETTINGS.requireReferenceForNonCash
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsPendingSync, setSettingsPendingSync] = useState(false);

  // Income Categories state
  const [incomeCategories, setIncomeCategories] = useState<ManagedIncomeCategory[]>([]);
  const [showArchivedIncome, setShowArchivedIncome] = useState(false);
  const [incomeSearch, setIncomeSearch] = useState('');
  const [seedingIncome, setSeedingIncome] = useState(false);
  const [editingIncome, setEditingIncome] = useState<ManagedIncomeCategory | null>(null);
  const [incomeModalOpen, setIncomeModalOpen] = useState(false);

  // Expense Categories state
  const [expenseCategories, setExpenseCategories] = useState<ManagedExpenseCategory[]>([]);
  const [showArchivedExpense, setShowArchivedExpense] = useState(false);
  const [onlyRecurringFilter, setOnlyRecurringFilter] = useState(false);
  const [expenseSearch, setExpenseSearch] = useState('');
  const [seedingExpense, setSeedingExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ManagedExpenseCategory | null>(null);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);

  // Confirmation modal for archive/restore
  const [confirmArchive, setConfirmArchive] = useState<ConfirmArchiveState | null>(null);
  const [archivingBusy, setArchivingBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [finSettings, incRes, expRes] = await Promise.all([
        getFinanceSettings(),
        listIncomeCategories(currentUser, { includeArchived: isAdmin && showArchivedIncome }),
        listExpenseCategories(currentUser, { includeArchived: isAdmin && showArchivedExpense }),
      ]);
      setSettings(finSettings);
      setLimitInput(String(finSettings.staffExpenseLimitEgp));
      setPrefixInput(finSettings.receiptPrefix);
      setOpeningInput(String(finSettings.defaultOpeningBalanceEgp));
      setRequireRefInput(finSettings.requireReferenceForNonCash);
      setIncomeCategories(incRes.items);
      setExpenseCategories(expRes.items);
      setFromCache(incRes.fromCache || expRes.fromCache);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الإعدادات والفئات المالية.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isAdmin, showArchivedIncome, showArchivedExpense]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || savingSettings) return;
    setError(null);

    const parsedLimit = parseLocalizedInt(limitInput);
    const parsedOpening = parseLocalizedInt(openingInput);
    const cleanPrefix = toWesternDigits(prefixInput).trim().toUpperCase();

    if (
      !Number.isInteger(parsedLimit) ||
      parsedLimit < 0 ||
      parsedLimit > FINANCE_CONFIG_LIMITS.maxStaffExpenseLimitEgp
    ) {
      setError(
        `حد المصروفات للموظف يجب أن يكون عدداً صحيحاً بين 0 و ${FINANCE_CONFIG_LIMITS.maxStaffExpenseLimitEgp} ج.م.`
      );
      return;
    }
    if (
      !Number.isInteger(parsedOpening) ||
      parsedOpening < 0 ||
      parsedOpening > FINANCE_CONFIG_LIMITS.maxOpeningBalanceEgp
    ) {
      setError('الرصيد الافتتاحي الافتراضي للخزينة يجب أن يكون عدداً صحيحاً غير سالب.');
      return;
    }
    if (!FINANCE_CONFIG_LIMITS.receiptPrefixRegex.test(cleanPrefix)) {
      setError('بادئة رقم الإيصال يجب أن تكون من 2 إلى 12 حرفاً إنجليزياً كبيراً أو أرقام (مثل LSG).');
      return;
    }

    setSavingSettings(true);
    try {
      const { settings: saved, queuedOffline } = await saveFinanceSettings(currentUser, {
        staffExpenseLimitEgp: parsedLimit,
        receiptPrefix: cleanPrefix,
        requireReferenceForNonCash: requireRefInput,
        defaultOpeningBalanceEgp: parsedOpening,
      });
      setSettings(saved);
      setPrefixInput(saved.receiptPrefix);
      setLimitInput(String(saved.staffExpenseLimitEgp));
      setOpeningInput(String(saved.defaultOpeningBalanceEgp));
      setSettingsPendingSync(queuedOffline);
      onSuccessToast(
        queuedOffline
          ? 'تم حفظ الإعدادات المالية محلياً وسيتم مزامنتها تلقائياً عند عودة الاتصال.'
          : 'تم حفظ الإعدادات المالية وتسجيل التعديل في سجل التدقيق.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات المالية.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSeedIncome = async () => {
    if (!isAdmin || seedingIncome) return;
    setSeedingIncome(true);
    setError(null);
    try {
      const { count, queuedOffline } = await seedDefaultIncomeCategories(currentUser);
      onSuccessToast(
        queuedOffline
          ? `تمت تهيئة ${count} فئات إيرادات محلياً (بانتظار المزامنة).`
          : `تمت تهيئة ${count} فئات افتراضية للإيرادات بنجاح.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تهيئة فئات الإيرادات الافتراضية.');
    } finally {
      setSeedingIncome(false);
    }
  };

  const handleSeedExpense = async () => {
    if (!isAdmin || seedingExpense) return;
    setSeedingExpense(true);
    setError(null);
    try {
      const { count, queuedOffline } = await seedDefaultExpenseCategories(currentUser);
      onSuccessToast(
        queuedOffline
          ? `تمت تهيئة ${count} فئات مصروفات محلياً (بانتظار المزامنة).`
          : `تمت تهيئة ${count} فئات مصروفات افتراضية شاملة المصروفات الشهرية المتكررة.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تهيئة فئات المصروفات الافتراضية.');
    } finally {
      setSeedingExpense(false);
    }
  };

  const handleExecuteArchive = async () => {
    if (!isAdmin || !confirmArchive || archivingBusy) return;
    setArchivingBusy(true);
    setError(null);
    try {
      if (confirmArchive.kind === 'income' && confirmArchive.incomeItem) {
        const { queuedOffline } = await toggleIncomeCategoryArchive(
          currentUser,
          confirmArchive.incomeItem,
          confirmArchive.nextActive
        );
        onSuccessToast(
          `${confirmArchive.nextActive ? 'تمت استعادة' : 'تمت أرشفة'} فئة الإيرادات «${confirmArchive.name}»${queuedOffline ? ' (بانتظار المزامنة)' : ''}.`
        );
      } else if (confirmArchive.kind === 'expense' && confirmArchive.expenseItem) {
        const { queuedOffline } = await toggleExpenseCategoryArchive(
          currentUser,
          confirmArchive.expenseItem,
          confirmArchive.nextActive
        );
        onSuccessToast(
          `${confirmArchive.nextActive ? 'تمت استعادة' : 'تمت أرشفة'} فئة المصروفات «${confirmArchive.name}»${queuedOffline ? ' (بانتظار المزامنة)' : ''}.`
        );
      }
      setConfirmArchive(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الفئة.');
    } finally {
      setArchivingBusy(false);
    }
  };

  const filteredIncome = useMemo(() => {
    const q = normalizeSearchText(incomeSearch);
    if (!q) return incomeCategories;
    return incomeCategories.filter(
      (c) =>
        c.nameLower.includes(q) ||
        c.code.toLowerCase().includes(q) ||
        normalizeSearchText(c.description || '').includes(q)
    );
  }, [incomeCategories, incomeSearch]);

  const filteredExpense = useMemo(() => {
    const q = normalizeSearchText(expenseSearch);
    return expenseCategories.filter((c) => {
      if (onlyRecurringFilter && !c.isRecurring) return false;
      if (!q) return true;
      return (
        c.nameLower.includes(q) ||
        c.code.toLowerCase().includes(q) ||
        normalizeSearchText(c.defaultVendor || '').includes(q) ||
        normalizeSearchText(c.description || '').includes(q)
      );
    });
  }, [expenseCategories, expenseSearch, onlyRecurringFilter]);

  const recurringSummary = useMemo(() => {
    const activeRecurring = expenseCategories.filter((c) => c.active && c.isRecurring);
    const totalMonthlyEgp = activeRecurring.reduce((sum, c) => sum + c.recurringAmountEgp, 0);
    return { count: activeRecurring.length, totalMonthlyEgp };
  }, [expenseCategories]);

  const previewPrefix =
    FINANCE_CONFIG_LIMITS.receiptPrefixRegex.test(prefixInput.trim().toUpperCase())
      ? prefixInput.trim().toUpperCase()
      : settings.receiptPrefix;

  if (loading && incomeCategories.length === 0 && expenseCategories.length === 0) {
    return (
      <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-sm text-zinc-400">
        <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
        جاري تحميل الإعدادات المالية والفئات...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Error / Offline Cache Banner */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="rounded-lg border border-red-400/30 px-3 py-1 text-xs font-bold text-red-200 hover:bg-red-500/20"
          >
            إعادة التحميل
          </button>
        </div>
      )}

      {fromCache && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-bold text-amber-300">
          <Clock className="h-4 w-4 shrink-0" />
          <span>يتم العرض من الذاكرة المحلية المؤقتة (وضع أوفلاين) — سيتم التزامن تلقائياً عند توفر الاتصال.</span>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SECTION 1: FINANCE POLICY & SETTINGS                                 */}
      {/* ==================================================================== */}
      <section className="rounded-2xl border border-[#C9A84C]/25 bg-[#0D0D0D] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <Settings2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-white sm:text-lg">
                إعدادات وسياسات النظام المالي
              </h2>
              <p className="text-xs text-zinc-400">
                العملة: جنيه مصري صحيح (EGP) · التوقيت: القاهرة (Africa/Cairo) · صلاحية التعديل للمدير فقط
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {settingsPendingSync && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-xs font-bold text-amber-300">
                <Clock className="h-3.5 w-3.5" />
                بانتظار المزامنة
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
          </div>
        </div>

        {isAdmin ? (
          <form onSubmit={handleSaveSettings} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* Staff Expense Limit */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  حد المصروف المباشر للموظف (ج.م صحيح)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={limitInput}
                  onChange={(e) => setLimitInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm font-bold text-white outline-none focus:border-[#C9A84C]"
                  placeholder="500"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  المصروفات الأقل أو المساوية تُعتمد فوراً؛ الأعلى تدخل حالة «بانتظار موافقة الإدارة».
                </p>
              </div>

              {/* Receipt Prefix */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  بادئة ترقيم الإيصالات السنوي
                </label>
                <input
                  type="text"
                  dir="ltr"
                  maxLength={12}
                  value={prefixInput}
                  onChange={(e) => setPrefixInput(e.target.value.toUpperCase())}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 font-mono text-sm font-bold text-[#C9A84C] outline-none focus:border-[#C9A84C]"
                  placeholder="LSG"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  أونلاين:{' '}
                  <span className="font-mono text-zinc-300" dir="ltr">
                    {previewPrefix}-{currentYear}-00001
                  </span>
                </p>
              </div>

              {/* Default Opening Balance */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  الرصيد الافتتاحي الافتراضي للخزينة (ج.م)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={openingInput}
                  onChange={(e) => setOpeningInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm font-bold text-white outline-none focus:border-[#C9A84C]"
                  placeholder="0"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  يُستخدم لأول تقفيل خزينة فقط، ثم يُرحَّل تلقائياً من التقفيل السابق.
                </p>
              </div>
            </div>

            {/* Toggle + Offline Receipt Info */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-black/60 p-3.5">
                <input
                  type="checkbox"
                  checked={requireRefInput}
                  onChange={(e) => setRequireRefInput(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#C9A84C]"
                />
                <div>
                  <p className="text-sm font-bold text-white">
                    إلزام الرقم المرجعي لغير الكاش
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    يتطلب إدخال رقم العملية المرجعي عند الدفع عبر فودافون كاش أو إنستا باي أو البطاقة البنكية.
                  </p>
                </div>
              </label>

              <div className="flex items-start gap-2.5 rounded-xl border border-[#C9A84C]/20 bg-[#C9A84C]/5 p-3.5 text-xs text-zinc-300">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A84C]" />
                <div className="space-y-1">
                  <p className="font-bold text-[#C9A84C]">آلية الترقيم المتسلسل بدون تكرار (أونلاين وأوفلاين)</p>
                  <p className="leading-relaxed text-zinc-400">
                    عند الاتصال يُحجز الرقم بعملية ذرية (Transaction) على العداد السنوي بدون فجوات.
                    وعند انقطاع الإنترنت يُخصص رقم مؤقت ببادئة فريدة لكل جهاز{' '}
                    <span className="font-mono text-zinc-200" dir="ltr">
                      {previewPrefix}-{currentYear}-OFF-XXXX-001
                    </span>{' '}
                    لضمان عدم تضارب الإيصالات بين أجهزة الاستقبال.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-black text-black transition hover:bg-[#d8b95c] disabled:opacity-50"
              >
                {savingSettings ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                حفظ الإعدادات المالية
              </button>
            </div>
          </form>
        ) : (
          /* Read-only policy summary for Staff */
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
              <p className="text-xs text-zinc-400">حد تسجيل المصروف المباشر لك</p>
              <p className="mt-1 text-lg font-black text-[#C9A84C]">
                {formatEGP(settings.staffExpenseLimitEgp)}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                أي مصروف أعلى من هذا الحد يُرسل تلقائياً لموافقة المدير.
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
              <p className="text-xs text-zinc-400">الرقم المرجعي لغير الكاش</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-extrabold text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                {settings.requireReferenceForNonCash ? 'إلزامي لفودافون كاش وإنستا باي والكارت' : 'اختياري'}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
              <p className="text-xs text-zinc-400">تنسيق رقم الإيصال</p>
              <p className="mt-1 font-mono text-sm font-bold text-white" dir="ltr">
                {settings.receiptPrefix}-{currentYear}-00001
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                ترقيم تلقائي تسلسلي لا يمكن تعديله يدوياً.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* ==================================================================== */}
      {/* SECTION 2: NON-SUBSCRIPTION INCOME CATEGORIES                        */}
      {/* ==================================================================== */}
      <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
        <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-white">
                فئات الإيرادات غير الاشتراكات ({filteredIncome.length})
              </h2>
              <p className="text-xs text-zinc-400">
                مشروبات، مكملات، داي يوز، رسوم تسجيل وغيرها — تُسجل كدفعات موحدة في سجل المدفوعات
              </p>
            </div>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {incomeCategories.length === 0 && (
                <button
                  type="button"
                  onClick={() => void handleSeedIncome()}
                  disabled={seedingIncome}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  {seedingIncome ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  تهيئة 8 فئات افتراضية
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditingIncome(null);
                  setIncomeModalOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 text-xs font-black text-black hover:bg-[#d8b95c]"
              >
                <Plus className="h-4 w-4" />
                فئة إيراد جديدة
              </button>
            </div>
          )}
        </div>

        {/* Search & Archive filter */}
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={incomeSearch}
              onChange={(e) => setIncomeSearch(e.target.value)}
              placeholder="بحث في فئات الإيرادات..."
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
          </div>
          {isAdmin && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-zinc-300">
              <input
                type="checkbox"
                checked={showArchivedIncome}
                onChange={(e) => setShowArchivedIncome(e.target.checked)}
                className="h-4 w-4 accent-[#C9A84C]"
              />
              عرض الفئات المؤرشفة
            </label>
          )}
        </div>

        {filteredIncome.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-white/15 bg-black/40 p-8 text-center">
            <Receipt className="mx-auto h-8 w-8 text-zinc-600" />
            <p className="mt-2 text-sm font-bold text-zinc-300">
              {incomeCategories.length === 0
                ? 'لم تتم إضافة فئات إيرادات إضافية بعد.'
                : 'لا توجد فئات مطابقة لبحثك.'}
            </p>
            {isAdmin && incomeCategories.length === 0 && (
              <p className="mt-1 text-xs text-zinc-500">
                اضغط على «تهيئة 8 فئات افتراضية» لإضافة الفئات الشائعة فوراً أو أضف فئتك المخصصة.
              </p>
            )}
          </div>
        ) : (
          <>
            {/* Cards < lg */}
            <div className="mt-4 grid grid-cols-1 gap-3 lg:hidden">
              {filteredIncome.map((cat) => (
                <div
                  key={cat.id}
                  className={`rounded-xl border p-3.5 ${
                    cat.active
                      ? 'border-white/10 bg-black/60'
                      : 'border-zinc-800 bg-black/30 opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">{cat.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-500" dir="ltr">
                        {cat.code}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {cat.pendingSync && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          <Clock className="h-3 w-3" />
                          معلق
                        </span>
                      )}
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          cat.active
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-zinc-700/40 text-zinc-400'
                        }`}
                      >
                        {cat.active ? 'نشطة' : 'مؤرشفة'}
                      </span>
                    </div>
                  </div>
                  {cat.description && (
                    <p className="mt-2 text-xs text-zinc-400">{cat.description}</p>
                  )}
                  <div className="mt-3 flex items-center justify-between text-xs">
                    <span className="text-zinc-500">السعر الافتراضي</span>
                    <span className="font-extrabold text-[#C9A84C]">
                      {cat.defaultAmountEgp > 0 ? formatEGP(cat.defaultAmountEgp) : 'مبلغ متغير'}
                    </span>
                  </div>
                  {isAdmin && (
                    <div className="mt-3 flex gap-2 border-t border-white/10 pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingIncome(cat);
                          setIncomeModalOpen(true);
                        }}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmArchive({
                            kind: 'income',
                            id: cat.id,
                            name: cat.name,
                            nextActive: !cat.active,
                            incomeItem: cat,
                          })
                        }
                        className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${
                          cat.active
                            ? 'border-red-500/35 bg-red-500/10 text-red-300'
                            : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        {cat.active ? (
                          <>
                            <Archive className="h-3.5 w-3.5" />
                            أرشفة
                          </>
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            استعادة
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Table lg+ */}
            <div className="mt-4 hidden overflow-x-auto rounded-xl border border-white/10 bg-black/40 lg:block">
              <table className="w-full text-right text-sm">
                <thead className="border-b border-white/10 bg-black/70 text-xs text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">اسم الفئة</th>
                    <th className="px-4 py-3">الكود</th>
                    <th className="px-4 py-3">السعر الافتراضي</th>
                    <th className="px-4 py-3">الترتيب</th>
                    <th className="px-4 py-3">الحالة</th>
                    {isAdmin && <th className="px-4 py-3">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredIncome.map((cat) => (
                    <tr key={cat.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <p className="font-bold text-white">{cat.name}</p>
                        {cat.description && (
                          <p className="max-w-md truncate text-xs text-zinc-500">
                            {cat.description}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-400" dir="ltr">
                        {cat.code}
                      </td>
                      <td className="px-4 py-3 text-xs font-extrabold text-[#C9A84C]">
                        {cat.defaultAmountEgp > 0 ? formatEGP(cat.defaultAmountEgp) : 'مبلغ متغير'}
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-400">{cat.sortOrder}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                              cat.active
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-zinc-700/40 text-zinc-400'
                            }`}
                          >
                            {cat.active ? 'نشطة' : 'مؤرشفة'}
                          </span>
                          {cat.pendingSync && (
                            <span title="بانتظار المزامنة" className="text-amber-400">
                              <Clock className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingIncome(cat);
                                setIncomeModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black px-2.5 py-1.5 text-xs font-bold text-zinc-200 hover:border-[#C9A84C]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmArchive({
                                  kind: 'income',
                                  id: cat.id,
                                  name: cat.name,
                                  nextActive: !cat.active,
                                  incomeItem: cat,
                                })
                              }
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                                cat.active
                                  ? 'border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                              }`}
                            >
                              {cat.active ? (
                                <>
                                  <Archive className="h-3.5 w-3.5" />
                                  أرشفة
                                </>
                              ) : (
                                <>
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  استعادة
                                </>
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
          </>
        )}
      </section>

      {/* ==================================================================== */}
      {/* SECTION 3: EXPENSE CATEGORIES & RECURRING MONTHLY EXPENSES           */}
      {/* ==================================================================== */}
      <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
        <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#A52A2A]/25 text-red-300">
              <TrendingDown className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-white">
                فئات المصروفات والالتزامات الشهرية المتكررة ({filteredExpense.length})
              </h2>
              <p className="text-xs text-zinc-400">
                المصروفات المتكررة (إيجار، كهرباء، مياه، إنترنت) تُولِّد بنوداً مستحقة تلقائياً عند فتح الشهر الجديد
              </p>
            </div>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {expenseCategories.length === 0 && (
                <button
                  type="button"
                  onClick={() => void handleSeedExpense()}
                  disabled={seedingExpense}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3.5 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 disabled:opacity-50"
                >
                  {seedingExpense ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  تهيئة 10 فئات افتراضية
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditingExpense(null);
                  setExpenseModalOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 text-xs font-black text-black hover:bg-[#d8b95c]"
              >
                <Plus className="h-4 w-4" />
                فئة مصروف جديدة
              </button>
            </div>
          )}
        </div>

        {/* Recurring Monthly Commitment Summary (Admin sees amounts; Staff sees count only) */}
        {isAdmin && recurringSummary.count > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C9A84C]/25 bg-[#C9A84C]/5 px-4 py-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-[#C9A84C]">
              <Repeat className="h-4 w-4 shrink-0" />
              <span>
                إجمالي المصروفات الشهرية المتكررة النشطة ({recurringSummary.count} بنود)
              </span>
            </div>
            <span className="text-sm font-black text-white">
              {formatEGP(recurringSummary.totalMonthlyEgp)} / شهرياً
            </span>
          </div>
        )}

        {/* Search & Filters */}
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={expenseSearch}
              onChange={(e) => setExpenseSearch(e.target.value)}
              placeholder="بحث في فئات المصروفات أو المورد..."
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-xs text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-zinc-300">
              <input
                type="checkbox"
                checked={onlyRecurringFilter}
                onChange={(e) => setOnlyRecurringFilter(e.target.checked)}
                className="h-4 w-4 accent-[#C9A84C]"
              />
              المتكررة شهرياً فقط
            </label>
            {isAdmin && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-zinc-300">
                <input
                  type="checkbox"
                  checked={showArchivedExpense}
                  onChange={(e) => setShowArchivedExpense(e.target.checked)}
                  className="h-4 w-4 accent-[#C9A84C]"
                />
                عرض المؤرشفة
              </label>
            )}
          </div>
        </div>

        {filteredExpense.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-white/15 bg-black/40 p-8 text-center">
            <Tag className="mx-auto h-8 w-8 text-zinc-600" />
            <p className="mt-2 text-sm font-bold text-zinc-300">
              {expenseCategories.length === 0
                ? 'لم تتم إضافة فئات مصروفات بعد.'
                : 'لا توجد فئات مصروفات مطابقة للتصفية.'}
            </p>
            {isAdmin && expenseCategories.length === 0 && (
              <p className="mt-1 text-xs text-zinc-500">
                اضغط على «تهيئة 10 فئات افتراضية» لإعداد الإيجار والكهرباء والمياه والإنترنت والصيانة وغيرها فوراً.
              </p>
            )}
          </div>
        ) : (
          <>
            {/* Cards < lg */}
            <div className="mt-4 grid grid-cols-1 gap-3 lg:hidden">
              {filteredExpense.map((cat) => (
                <div
                  key={cat.id}
                  className={`rounded-xl border p-3.5 ${
                    cat.active
                      ? 'border-white/10 bg-black/60'
                      : 'border-zinc-800 bg-black/30 opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">{cat.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-500" dir="ltr">
                        {cat.code}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {cat.isRecurring && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#C9A84C]/15 px-2 py-0.5 text-[10px] font-bold text-[#C9A84C]">
                          <Repeat className="h-3 w-3" />
                          شهري
                        </span>
                      )}
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          cat.active
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-zinc-700/40 text-zinc-400'
                        }`}
                      >
                        {cat.active ? 'نشطة' : 'مؤرشفة'}
                      </span>
                    </div>
                  </div>

                  {cat.description && (
                    <p className="mt-2 text-xs text-zinc-400">{cat.description}</p>
                  )}

                  {cat.isRecurring && (
                    <div className="mt-2.5 rounded-lg border border-[#C9A84C]/20 bg-[#C9A84C]/5 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-400">استحقاق يوم {cat.recurringDayOfMonth} شهرياً</span>
                        {isAdmin && (
                          <span className="font-extrabold text-[#C9A84C]">
                            {formatEGP(cat.recurringAmountEgp)}
                          </span>
                        )}
                      </div>
                      {cat.defaultVendor && (
                        <p className="mt-1 text-[11px] text-zinc-400">المورد: {cat.defaultVendor}</p>
                      )}
                    </div>
                  )}

                  {isAdmin && (
                    <div className="mt-3 flex gap-2 border-t border-white/10 pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingExpense(cat);
                          setExpenseModalOpen(true);
                        }}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmArchive({
                            kind: 'expense',
                            id: cat.id,
                            name: cat.name,
                            nextActive: !cat.active,
                            expenseItem: cat,
                          })
                        }
                        className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${
                          cat.active
                            ? 'border-red-500/35 bg-red-500/10 text-red-300'
                            : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        {cat.active ? (
                          <>
                            <Archive className="h-3.5 w-3.5" />
                            أرشفة
                          </>
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            استعادة
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Table lg+ */}
            <div className="mt-4 hidden overflow-x-auto rounded-xl border border-white/10 bg-black/40 lg:block">
              <table className="w-full text-right text-sm">
                <thead className="border-b border-white/10 bg-black/70 text-xs text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">اسم الفئة</th>
                    <th className="px-4 py-3">النوع / التكرار الشهري</th>
                    <th className="px-4 py-3">المورد الافتراضي</th>
                    <th className="px-4 py-3">الحالة</th>
                    {isAdmin && <th className="px-4 py-3">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredExpense.map((cat) => (
                    <tr key={cat.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <p className="font-bold text-white">{cat.name}</p>
                        {cat.description && (
                          <p className="max-w-sm truncate text-xs text-zinc-500">
                            {cat.description}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {cat.isRecurring ? (
                          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#C9A84C]/30 bg-[#C9A84C]/10 px-2.5 py-1 font-bold text-[#C9A84C]">
                            <Repeat className="h-3.5 w-3.5" />
                            <span>
                              شهري يوم {cat.recurringDayOfMonth}
                              {isAdmin ? ` · ${formatEGP(cat.recurringAmountEgp)}` : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-zinc-500">مصروف عادي</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-300">
                        {cat.defaultVendor || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                              cat.active
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-zinc-700/40 text-zinc-400'
                            }`}
                          >
                            {cat.active ? 'نشطة' : 'مؤرشفة'}
                          </span>
                          {cat.pendingSync && (
                            <span title="بانتظار المزامنة" className="text-amber-400">
                              <Clock className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingExpense(cat);
                                setExpenseModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black px-2.5 py-1.5 text-xs font-bold text-zinc-200 hover:border-[#C9A84C]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmArchive({
                                  kind: 'expense',
                                  id: cat.id,
                                  name: cat.name,
                                  nextActive: !cat.active,
                                  expenseItem: cat,
                                })
                              }
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                                cat.active
                                  ? 'border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                              }`}
                            >
                              {cat.active ? (
                                <>
                                  <Archive className="h-3.5 w-3.5" />
                                  أرشفة
                                </>
                              ) : (
                                <>
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  استعادة
                                </>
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
          </>
        )}
      </section>

      {/* ==================================================================== */}
      {/* MODALS (ADMIN ONLY)                                                  */}
      {/* ==================================================================== */}
      {isAdmin && incomeModalOpen && (
        <IncomeCategoryModal
          admin={currentUser}
          initial={editingIncome}
          onClose={() => setIncomeModalOpen(false)}
          onSaved={(msg) => {
            setIncomeModalOpen(false);
            onSuccessToast(msg);
            void loadAll();
          }}
        />
      )}

      {isAdmin && expenseModalOpen && (
        <ExpenseCategoryModal
          admin={currentUser}
          initial={editingExpense}
          onClose={() => setExpenseModalOpen(false)}
          onSaved={(msg) => {
            setExpenseModalOpen(false);
            onSuccessToast(msg);
            void loadAll();
          }}
        />
      )}

      {isAdmin && confirmArchive && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !archivingBusy) setConfirmArchive(null);
          }}
        >
          <div className="mx-auto my-8 w-full max-w-md rounded-2xl border border-white/15 bg-[#0D0D0D] p-5 shadow-2xl">
            <h3 className="text-base font-black text-white">
              {confirmArchive.nextActive ? 'تأكيد استعادة الفئة' : 'تأكيد أرشفة الفئة'}
            </h3>
            <p className="mt-2 text-sm text-zinc-300">
              {confirmArchive.nextActive
                ? `هل تريد إعادة تفعيل فئة «${confirmArchive.name}» لتظهر مجدداً في نماذج التسجيل؟`
                : `هل تريد أرشفة فئة «${confirmArchive.name}»؟ لن تُحذف أي سجلات مالية سابقة مرتبطة بها، وستختفي فقط من الإدخالات الجديدة.`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={archivingBusy}
                onClick={() => setConfirmArchive(null)}
                className="min-h-[42px] rounded-xl border border-white/15 bg-black px-4 text-xs font-bold text-zinc-300 hover:text-white disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={archivingBusy}
                onClick={() => void handleExecuteArchive()}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-xs font-black disabled:opacity-50 ${
                  confirmArchive.nextActive
                    ? 'bg-emerald-500 text-black hover:bg-emerald-400'
                    : 'bg-[#A52A2A] text-white hover:bg-red-700'
                }`}
              >
                {archivingBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {confirmArchive.nextActive ? 'تأكيد الاستعادة' : 'تأكيد الأرشفة'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// Modal: Add / Edit Income Category
// ============================================================================

interface IncomeCategoryModalProps {
  admin: UserAccount;
  initial: ManagedIncomeCategory | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const IncomeCategoryModal: React.FC<IncomeCategoryModalProps> = ({
  admin,
  initial,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [defaultAmount, setDefaultAmount] = useState(String(initial?.defaultAmountEgp ?? 0));
  const [sortOrder, setSortOrder] = useState(String(initial?.sortOrder ?? 10));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
    setErr(null);

    const parsedAmount = parseLocalizedInt(defaultAmount || '0');
    const parsedOrder = parseLocalizedInt(sortOrder || '10');
    if (!Number.isInteger(parsedAmount) || parsedAmount < 0) {
      setErr('السعر الافتراضي يجب أن يكون عدداً صحيحاً غير سالب بالجنيه المصري.');
      return;
    }
    if (!Number.isInteger(parsedOrder) || parsedOrder < 0 || parsedOrder > 500) {
      setErr('ترتيب العرض يجب أن يكون عدداً صحيحاً بين 0 و 500.');
      return;
    }

    setSaving(true);
    try {
      const { queuedOffline } = await saveIncomeCategory(admin, {
        id: initial?.id,
        name,
        code: code.trim() || undefined,
        description,
        defaultAmountEgp: parsedAmount,
        sortOrder: parsedOrder,
      });
      onSaved(
        `${initial ? 'تم تحديث' : 'تمت إضافة'} فئة الإيراد «${name.trim()}»${queuedOffline ? ' (بانتظار المزامنة)' : ''}.`
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'تعذر حفظ فئة الإيراد.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto my-4 w-full max-w-lg rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h3 className="text-base font-black text-white">
            {initial ? 'تعديل فئة إيراد' : 'إضافة فئة إيراد جديدة'}
          </h3>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="إغلاق"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {err && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold text-red-300">
              {err}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">اسم الفئة *</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: مشروبات ومياه / داي يوز / مكملات"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                السعر الافتراضي (ج.م صحيح — 0 = متغير)
              </label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={defaultAmount}
                onChange={(e) => setDefaultAmount(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm font-bold text-white outline-none focus:border-[#C9A84C]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">ترتيب العرض</label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              كود إنجليزي مختصر (اختياري)
            </label>
            <input
              type="text"
              dir="ltr"
              maxLength={40}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="drinks / supplements / day_pass"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 font-mono text-xs text-zinc-200 outline-none focus:border-[#C9A84C]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">وصف مختصر</label>
            <textarea
              rows={2}
              maxLength={250}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="توضيح اختياري لموظفي الاستقبال..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#C9A84C]"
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
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {initial ? 'حفظ التعديلات' : 'إضافة الفئة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// Modal: Add / Edit Expense Category (+ Recurring Monthly Config)
// ============================================================================

interface ExpenseCategoryModalProps {
  admin: UserAccount;
  initial: ManagedExpenseCategory | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const ExpenseCategoryModal: React.FC<ExpenseCategoryModalProps> = ({
  admin,
  initial,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [isRecurring, setIsRecurring] = useState(initial?.isRecurring ?? false);
  const [recurringAmount, setRecurringAmount] = useState(
    String(initial?.recurringAmountEgp ?? 0)
  );
  const [recurringDay, setRecurringDay] = useState(String(initial?.recurringDayOfMonth ?? 1));
  const [defaultVendor, setDefaultVendor] = useState(initial?.defaultVendor ?? '');
  const [sortOrder, setSortOrder] = useState(String(initial?.sortOrder ?? 10));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
    setErr(null);

    const parsedAmount = isRecurring ? parseLocalizedInt(recurringAmount || '0') : 0;
    const parsedDay = parseLocalizedInt(recurringDay || '1');
    const parsedOrder = parseLocalizedInt(sortOrder || '10');

    if (isRecurring && (!Number.isInteger(parsedAmount) || parsedAmount <= 0)) {
      setErr('يرجى إدخال قيمة شهرية صحيحة (> 0 ج.م) للمصروف المتكرر.');
      return;
    }
    if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 28) {
      setErr('يوم الاستحقاق الشهري يجب أن يكون بين 1 و 28.');
      return;
    }
    if (!Number.isInteger(parsedOrder) || parsedOrder < 0 || parsedOrder > 500) {
      setErr('ترتيب العرض يجب أن يكون عدداً صحيحاً بين 0 و 500.');
      return;
    }

    setSaving(true);
    try {
      const { queuedOffline } = await saveExpenseCategory(admin, {
        id: initial?.id,
        name,
        code: code.trim() || undefined,
        description,
        isRecurring,
        recurringAmountEgp: parsedAmount,
        recurringDayOfMonth: parsedDay,
        defaultVendor,
        sortOrder: parsedOrder,
      });
      onSaved(
        `${initial ? 'تم تحديث' : 'تمت إضافة'} فئة المصروف «${name.trim()}»${queuedOffline ? ' (بانتظار المزامنة)' : ''}.`
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'تعذر حفظ فئة المصروف.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto my-4 w-full max-w-lg rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h3 className="text-base font-black text-white">
            {initial ? 'تعديل فئة مصروف' : 'إضافة فئة مصروف جديدة'}
          </h3>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="إغلاق"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {err && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold text-red-300">
              {err}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">اسم فئة المصروف *</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: إيجار المكان / كهرباء / صيانة / نظافة"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#C9A84C]/25 bg-[#C9A84C]/5 p-3.5">
            <input
              type="checkbox"
              checked={isRecurring}
              onChange={(e) => setIsRecurring(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[#C9A84C]"
            />
            <div>
              <p className="text-sm font-bold text-[#C9A84C]">مصروف شهري متكرر</p>
              <p className="mt-0.5 text-xs text-zinc-400">
                يُنشئ بنداً مستحقاً تلقائياً كل شهر عند فتح صفحة المصروفات من قِبل المدير (يمكن تعديله أو تأكيد صرفه لاحقاً).
              </p>
            </div>
          </label>

          {isRecurring && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-black/50 p-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  القيمة الشهرية (ج.م صحيح) *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  required
                  value={recurringAmount}
                  onChange={(e) => setRecurringAmount(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm font-bold text-[#C9A84C] outline-none focus:border-[#C9A84C]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  يوم الاستحقاق (1 إلى 28) *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  required
                  value={recurringDay}
                  onChange={(e) => setRecurringDay(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المورد / الجهة الافتراضية
              </label>
              <input
                type="text"
                maxLength={100}
                value={defaultVendor}
                onChange={(e) => setDefaultVendor(e.target.value)}
                placeholder="مثال: مالك العقار / شركة الكهرباء"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-xs text-white outline-none focus:border-[#C9A84C]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">ترتيب العرض</label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white outline-none focus:border-[#C9A84C]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              كود إنجليزي مختصر (اختياري)
            </label>
            <input
              type="text"
              dir="ltr"
              maxLength={40}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="rent / electricity / maintenance"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 font-mono text-xs text-zinc-200 outline-none focus:border-[#C9A84C]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">وصف مختصر</label>
            <textarea
              rows={2}
              maxLength={250}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="ملاحظات اختيارية حول هذا البند..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#C9A84C]"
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
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {initial ? 'حفظ التعديلات' : 'إضافة الفئة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
