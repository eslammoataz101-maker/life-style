import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  Settings2,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { SystemSettings, UserAccount } from '../types/auth';
import { hasPermission } from '../config/permissions';
import {
  PAYMENT_METHOD_LABELS_AR,
  type PaymentMethod,
  type PaymentRecord,
} from '../types/gym';
import {
  loadMonthEndChecklistAdminOnly,
  loadProfitLossReport,
  type MonthEndChecklistStatus,
  type ProfitLossReportData,
} from '../services/financeService';
import { rebuildAllSummariesAdminOnly } from '../services/backupService';
import {
  addDaysToDateKey,
  voidPayment,
} from '../services/subscriptionsService';
import {
  exportProfitLossToExcel,
  exportProfitLossToPdf,
  type PrintableReceiptData,
} from '../utils/financeExport';
import {
  formatEGP,
  getCairoTodayKey,
} from '../utils/validation';
import {
  FinanceVoidModal,
} from './FinanceModals';
import { ReceiptModal } from './ReceiptModal';
import { FinanceCategoriesSettingsTab } from './FinanceCategoriesSettingsTab';
import { FinancePaymentsTab } from './FinancePaymentsTab';
import { FinanceDebtsTab } from './FinanceDebtsTab';
import { FinanceExpensesTab } from './FinanceExpensesTab';
import { FinanceCashClosingTab } from './FinanceCashClosingTab';
import { FinancePayrollTab } from './FinancePayrollTab';

type FinanceSubTab =
  | 'pnl'
  | 'income'
  | 'expenses'
  | 'payroll'
  | 'debts'
  | 'closing'
  | 'categories';
type DatePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

interface FinanceViewProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
}

interface PendingVoidTarget {
  type: 'payment';
  title: string;
  subtitle: string;
  amountLabel?: string;
  payment?: PaymentRecord;
}

export const FinanceView: React.FC<FinanceViewProps> = ({ currentUser, settings }) => {
  const isAdmin = currentUser.role === 'admin';
  const canSeePnl = isAdmin || hasPermission(currentUser, 'reports.financial');
  const isAuthorized = currentUser.role === 'admin' || currentUser.role === 'staff';

  const [activeTab, setActiveTab] = useState<FinanceSubTab>(canSeePnl ? 'pnl' : 'income');
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Modals & Unified Tab Triggers
  const [openPaymentModalToken, setOpenPaymentModalToken] = useState(0);
  const [paymentsRefreshToken, setPaymentsRefreshToken] = useState(0);
  const [openExpenseModalToken, setOpenExpenseModalToken] = useState(0);
  const [focusClosingToken, setFocusClosingToken] = useState(0);
  const [receiptData, setReceiptData] = useState<PrintableReceiptData | null>(null);
  const [voidTarget, setVoidTarget] = useState<PendingVoidTarget | null>(null);

  // 1. P&L & Month-End State (Admin only)
  const [datePreset, setDatePreset] = useState<DatePreset>('month');
  const [customStart, setCustomStart] = useState(() => `${getCairoTodayKey().slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(() => getCairoTodayKey());
  const [pnlReport, setPnlReport] = useState<ProfitLossReportData | null>(null);
  const [checklist, setChecklist] = useState<MonthEndChecklistStatus | null>(null);
  const [pnlLoading, setPnlLoading] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [confirmRebuildOpen, setConfirmRebuildOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildProgress, setRebuildProgress] = useState<{ label: string; pct: number } | null>(null);

  const showSuccessToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 5000);
  }, []);

  // Compute P&L Date Range
  const pnlRange = useMemo(() => {
    const today = getCairoTodayKey();
    if (datePreset === 'today') return { start: today, end: today };
    if (datePreset === 'week') return { start: addDaysToDateKey(today, -6), end: today };
    if (datePreset === 'month') return { start: `${today.slice(0, 7)}-01`, end: today };
    if (datePreset === 'year') return { start: `${today.slice(0, 4)}-01-01`, end: today };
    return {
      start: customStart <= customEnd ? customStart : customEnd,
      end: customEnd >= customStart ? customEnd : customStart,
    };
  }, [datePreset, customStart, customEnd]);

  // Guard activeTab based on role/permissions
  useEffect(() => {
    if (!canSeePnl && activeTab === 'pnl') {
      setActiveTab('income');
    } else if (!isAdmin && activeTab === 'payroll') {
      setActiveTab('income');
    }
  }, [isAdmin, canSeePnl, activeTab]);

  // Loaders
  const fetchPnL = useCallback(async () => {
    if (!canSeePnl) return;
    setPnlLoading(true);
    setError(null);
    try {
      const monthKey = pnlRange.end.slice(0, 7);
      const [data, checkData] = await Promise.all([
        loadProfitLossReport(currentUser, pnlRange.start, pnlRange.end),
        isAdmin ? loadMonthEndChecklistAdminOnly(currentUser, monthKey) : Promise.resolve(null),
      ]);
      setPnlReport(data);
      setChecklist(checkData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل تقرير الأرباح والخسائر.');
    } finally {
      setPnlLoading(false);
    }
  }, [isAdmin, canSeePnl, currentUser, pnlRange.start, pnlRange.end]);

  const handleRebuildSummaries = async () => {
    if (!isAdmin || rebuilding) return;
    setConfirmRebuildOpen(false);
    setRebuilding(true);
    setError(null);
    setRebuildProgress({ label: 'بدء إعادة بناء الملخصات المالية والحضور...', pct: 5 });
    try {
      const result = await rebuildAllSummariesAdminOnly(currentUser, (label, pct) => {
        setRebuildProgress({ label, pct });
      });
      showSuccessToast(
        `تمت إعادة بناء جميع الملخصات بنجاح: المالية (${result.finance.paymentsScanned} دفعة، ${result.finance.expensesScanned} مصروف) والحضور (${result.attendance.attendanceScanned} سجل حضور، ${result.attendance.dailyDocsUpdated} يوم، ${result.attendance.monthlyDocsUpdated} شهر) مع التوثيق في سجل المراجعة.`
      );
      await fetchPnL();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إعادة بناء الملخصات.');
    } finally {
      setRebuilding(false);
      setTimeout(() => setRebuildProgress(null), 2000);
    }
  };

  // Trigger fetch when activeTab or its key filters change
  useEffect(() => {
    if (!isAuthorized) return;
    if (activeTab === 'pnl' && canSeePnl) {
      void fetchPnL();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isAuthorized,
    canSeePnl,
    activeTab,
    pnlRange.start,
    pnlRange.end,
  ]);

  const refreshActiveTab = useCallback(() => {
    if (activeTab === 'pnl' && canSeePnl) void fetchPnL();
    else if (activeTab === 'income') setPaymentsRefreshToken((t) => t + 1);
  }, [
    activeTab,
    canSeePnl,
    fetchPnL,
  ]);

  const handleConfirmVoid = async (reason: string) => {
    if (!voidTarget) return;
    if (voidTarget.type === 'payment' && voidTarget.payment) {
      const { reversalReceiptNumber } = await voidPayment(currentUser, voidTarget.payment, reason);
      showSuccessToast(
        `تم عكس الدفعة (${voidTarget.payment.receiptNumber}) وإنشاء القيد العكسي (${reversalReceiptNumber}) وتحديث الملخصات.`
      );
      setPaymentsRefreshToken((t) => t + 1);
    }
    refreshActiveTab();
  };

  const handleExportExcel = async () => {
    if (!canSeePnl || !pnlReport) return;
    setExportingExcel(true);
    try {
      await exportProfitLossToExcel(pnlReport, settings?.gymName || 'LIFE STYLE GYM');
      showSuccessToast('تم تنزيل ملف الأرباح والخسائر (Excel) بنجاح.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  if (!isAuthorized) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-red-400" />
        <h2 className="mt-3 text-lg font-extrabold text-white">صلاحية غير متاحة</h2>
        <p className="mt-1 text-sm text-zinc-400">
          قسم الإدارة المالية مخصص لمدير النظام وموظفي الاستقبال فقط.
        </p>
      </div>
    );
  }

  const subTabs: { id: FinanceSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    ...(canSeePnl ? [{ id: 'pnl' as const, label: 'الأرباح والملخص', icon: TrendingUp }] : []),
    { id: 'income', label: 'الإيرادات والإيصالات', icon: Receipt },
    { id: 'expenses', label: 'المصروفات', icon: TrendingDown },
    ...(isAdmin ? [{ id: 'payroll' as const, label: 'الرواتب والسلف', icon: Banknote }] : []),
    { id: 'debts', label: 'المديونيات والأقساط', icon: AlertTriangle },
    { id: 'closing', label: 'تقفيل الخزينة', icon: Calculator },
    { id: 'categories', label: 'الإعدادات والفئات', icon: Settings2 },
  ];

  const gymName = settings?.gymName || 'لايف ستايل جيم';

  return (
    <div className="space-y-5">
      {/* Header & Quick Actions */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#C9A84C]/25 bg-[#0A0A0A] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <Wallet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-black text-white sm:text-xl">
                الإدارة المالية والخزينة
              </h1>
              <p className="text-xs text-zinc-400">
                {isAdmin
                  ? 'الأرباح والخسائر، الإيرادات، المصروفات، رواتب المدربين، المديونيات وتقفيل الخزينة'
                  : 'تسجيل المدفوعات والمصروفات، متابعة المديونيات والأقساط وتقفيل وردية الخزينة'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('income');
              setOpenPaymentModalToken((t) => t + 1);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 py-2 text-xs font-extrabold text-black transition hover:bg-[#d8b95c] sm:text-sm whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            تسجيل دفعة / إيراد
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('expenses');
              setOpenExpenseModalToken((t) => t + 1);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#A52A2A]/60 bg-[#A52A2A]/20 px-3.5 py-2 text-xs font-extrabold text-red-200 transition hover:bg-[#A52A2A]/35 sm:text-sm whitespace-nowrap"
          >
            <TrendingDown className="h-4 w-4" />
            تسجيل مصروف
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('closing');
              setFocusClosingToken((t) => t + 1);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3.5 py-2 text-xs font-bold text-[#C9A84C] transition hover:bg-[#C9A84C]/20 sm:text-sm whitespace-nowrap"
          >
            <Calculator className="h-4 w-4" />
            تقفيل الخزينة
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {toast && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-bold text-emerald-300">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={refreshActiveTab}
            className="shrink-0 rounded-lg border border-red-400/30 px-2.5 py-1 text-xs font-bold text-red-200 hover:bg-red-500/20"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Sub-Tabs Navigation */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                active
                  ? 'border-[#C9A84C] bg-[#C9A84C] text-black shadow-lg shadow-[#C9A84C]/15'
                  : 'border-white/10 bg-[#0D0D0D] text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: PROFIT & LOSS (admin or reports.financial)                    */}
      {/* ==================================================================== */}
      {activeTab === 'pnl' && canSeePnl && (
        <div className="space-y-5">
          {/* Date Filter, Rebuild & Export Controls */}
          <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'today', label: 'اليوم' },
                  { id: 'week', label: 'آخر 7 أيام' },
                  { id: 'month', label: 'هذا الشهر' },
                  { id: 'year', label: 'هذا العام' },
                  { id: 'custom', label: 'فترة مخصصة' },
                ] as { id: DatePreset; label: string }[]
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDatePreset(preset.id)}
                  className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
                    datePreset === preset.id
                      ? 'border-[#C9A84C] bg-[#C9A84C]/20 text-[#C9A84C]'
                      : 'border-white/10 bg-black text-zinc-400 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}

              {datePreset === 'custom' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    dir="ltr"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="min-h-[40px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white tabular-nums"
                  />
                  <span className="text-xs text-zinc-500">إلى</span>
                  <input
                    type="date"
                    dir="ltr"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="min-h-[40px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white tabular-nums"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setConfirmRebuildOpen(true)}
                  disabled={rebuilding}
                  className="inline-flex min-h-[40px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-white/15 bg-black px-3.5 py-2 text-xs font-bold text-zinc-200 transition hover:border-[#C9A84C]/60 hover:text-[#C9A84C] disabled:opacity-50"
                >
                  {rebuilding ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <DatabaseBackup className="h-4 w-4" />
                  )}
                  إعادة بناء الملخصات
                </button>
              )}
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exportingExcel || !pnlReport}
                className="inline-flex min-h-[40px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {exportingExcel ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4" />
                )}
                تصدير Excel
              </button>
              <button
                type="button"
                onClick={() => pnlReport && exportProfitLossToPdf(pnlReport, gymName)}
                disabled={!pnlReport}
                className="inline-flex min-h-[40px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/15 px-3.5 py-2 text-xs font-bold text-[#C9A84C] transition hover:bg-[#C9A84C]/25 disabled:opacity-50"
              >
                <FileText className="h-4 w-4" />
                طباعة / PDF
              </button>
              <button
                type="button"
                onClick={fetchPnL}
                aria-label="تحديث"
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black text-zinc-400 hover:text-white"
              >
                <RefreshCw className={`h-4 w-4 ${pnlLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Admin Rebuild Confirmation & Live Progress */}
          {confirmRebuildOpen && (
            <div className="rounded-2xl border border-[#C9A84C]/50 bg-[#0D0D0D] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-white">
                  تأكيد إعادة بناء ملخصات المالية والحضور من السجلات المصدرية؟
                </p>
                <p className="text-xs text-zinc-400">
                  سيتم فحص جميع المدفوعات والمصروفات والرواتب والاشتراكات وسجلات الحضور وتحديث وثائق الملخص اليومية والشهرية بدقة مع حفظ قيد في سجل المراجعة.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmRebuildOpen(false)}
                  className="min-h-[40px] rounded-xl border border-white/15 bg-black px-3.5 text-xs font-bold text-zinc-300 hover:text-white"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void handleRebuildSummaries()}
                  className="min-h-[40px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c]"
                >
                  تأكيد وإعادة البناء
                </button>
              </div>
            </div>
          )}

          {rebuildProgress && (
            <div className="rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">{rebuildProgress.label}</span>
                <span className="font-extrabold text-[#C9A84C] tabular-nums">{rebuildProgress.pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-zinc-900">
                <div
                  className="h-full rounded-full bg-[#C9A84C] transition-all duration-300"
                  style={{ width: `${rebuildProgress.pct}%` }}
                />
              </div>
            </div>
          )}

          {pnlLoading && !pnlReport ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] py-16 text-sm text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
              جاري إعداد تقرير الأرباح والخسائر...
            </div>
          ) : pnlReport ? (
            <>
              {/* P&L KPI Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl border border-emerald-500/25 bg-[#0D0D0D] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-zinc-400">إجمالي الإيرادات</p>
                    <span
                      className={`text-[11px] font-bold tabular-nums ${
                        pnlReport.comparison.revenueChangePct === null
                          ? 'text-zinc-400'
                          : pnlReport.comparison.revenueChangePct >= 0
                            ? 'text-emerald-400'
                            : 'text-red-400'
                      }`}
                    >
                      {pnlReport.comparison.revenueChangePct === null
                        ? 'جديد مقارنة بالسابق'
                        : `${pnlReport.comparison.revenueChangePct > 0 ? '+' : ''}${pnlReport.comparison.revenueChangePct}%`}
                    </span>
                  </div>
                  <p className="mt-1.5 text-2xl font-black text-emerald-400 tabular-nums">
                    {formatEGP(pnlReport.grossRevenueEgp)}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-400 tabular-nums">
                    اشتراكات {formatEGP(pnlReport.subscriptionRevenueEgp)} · إضافي{' '}
                    {formatEGP(pnlReport.otherIncomeEgp)}
                  </p>
                </div>

                <div className="rounded-2xl border border-red-500/25 bg-[#0D0D0D] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-zinc-400">المصروفات والرواتب</p>
                    <span
                      className={`text-[11px] font-bold tabular-nums ${
                        pnlReport.comparison.outflowChangePct === null
                          ? 'text-zinc-400'
                          : pnlReport.comparison.outflowChangePct <= 0
                            ? 'text-emerald-400'
                            : 'text-red-400'
                      }`}
                    >
                      {pnlReport.comparison.outflowChangePct === null
                        ? '—'
                        : `${pnlReport.comparison.outflowChangePct > 0 ? '+' : ''}${pnlReport.comparison.outflowChangePct}%`}
                    </span>
                  </div>
                  <p className="mt-1.5 text-2xl font-black text-red-400 tabular-nums">
                    {formatEGP(pnlReport.totalOutflowEgp)}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-400 tabular-nums">
                    مصروفات {formatEGP(pnlReport.expensesEgp)} · رواتب{' '}
                    {formatEGP(pnlReport.coachPayoutsEgp)}
                  </p>
                </div>

                <div className="rounded-2xl border border-amber-500/25 bg-[#0D0D0D] p-4">
                  <p className="text-xs font-bold text-zinc-400">متوسط الإيراد لكل عضو نشط</p>
                  <p className="mt-1.5 text-2xl font-black text-amber-300 tabular-nums">
                    {formatEGP(pnlReport.averageRevenuePerMemberEgp)}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-400 tabular-nums">
                    من {pnlReport.activeMembersCount} عضو نشط · مديونيات{' '}
                    {formatEGP(pnlReport.outstandingDebtEgp)}
                  </p>
                </div>

                <div
                  className={`rounded-2xl border p-4 ${
                    pnlReport.netProfitEgp >= 0
                      ? 'border-[#C9A84C]/60 bg-gradient-to-br from-[#C9A84C]/20 via-[#0D0D0D] to-[#0D0D0D]'
                      : 'border-red-500/60 bg-gradient-to-br from-red-900/30 via-[#0D0D0D] to-[#0D0D0D]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#C9A84C]">صافي الربح</p>
                    <span className="text-[11px] font-extrabold text-zinc-200 tabular-nums">
                      هامش {pnlReport.profitMarginPct}%
                    </span>
                  </div>
                  <p
                    className={`mt-1.5 text-2xl font-black tabular-nums ${
                      pnlReport.netProfitEgp >= 0 ? 'text-white' : 'text-red-300'
                    }`}
                  >
                    {formatEGP(pnlReport.netProfitEgp)}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-400 tabular-nums">
                    الفترة السابقة: {formatEGP(pnlReport.comparison.prevNetProfitEgp)}
                    {pnlReport.comparison.netProfitChangePct !== null
                      ? ` (${pnlReport.comparison.netProfitChangePct > 0 ? '+' : ''}${pnlReport.comparison.netProfitChangePct}%)`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Payment Methods + Daily/Monthly Chart */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Payment methods breakdown */}
                <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
                  <h3 className="text-sm font-extrabold text-white">توزيع الإيرادات حسب طريقة الدفع</h3>
                  <div className="mt-4 space-y-3">
                    {(['cash', 'vodafone_cash', 'instapay', 'card'] as PaymentMethod[]).map((m) => {
                      const val = pnlReport.byMethod[m];
                      const pct =
                        pnlReport.grossRevenueEgp > 0
                          ? Math.min(100, Math.round((val / pnlReport.grossRevenueEgp) * 100))
                          : 0;
                      return (
                        <div key={m}>
                          <div className="mb-1 flex items-center justify-between text-xs">
                            <span className="font-bold text-zinc-300">{PAYMENT_METHOD_LABELS_AR[m]}</span>
                            <span className="font-extrabold text-white tabular-nums">
                              {formatEGP(val)}{' '}
                              <span className="text-zinc-500">({pct}%)</span>
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-zinc-900">
                            <div
                              className="h-full rounded-full bg-[#C9A84C]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-xs text-zinc-400 tabular-nums">
                    <span>الخصومات: {formatEGP(pnlReport.discountsEgp)}</span>
                    <span>العمليات الملغاة (Void): {formatEGP(pnlReport.voidedEgp)}</span>
                  </div>
                </div>

                {/* Revenue vs Outflow Bar Chart (Monthly for year/long ranges, Daily otherwise) */}
                <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      {datePreset === 'year' || pnlReport.dailySeries.length > 45
                        ? 'الاتجاه الشهري (إيرادات مقابل مصروفات ورواتب)'
                        : 'حركة الإيرادات مقابل المصروفات والرواتب'}
                    </h3>
                    <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                      <span className="flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm bg-[#C9A84C]" /> إيرادات
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm bg-[#A52A2A]" /> مصروفات ورواتب
                      </span>
                    </div>
                  </div>

                  {(() => {
                    const useMonthly =
                      (datePreset === 'year' || pnlReport.dailySeries.length > 45) &&
                      pnlReport.monthlySeries.length > 0;
                    const points = useMonthly
                      ? pnlReport.monthlySeries.slice(-12).map((m) => ({
                          key: m.monthKey,
                          label: m.monthKey.slice(2),
                          revenueEgp: m.revenueEgp,
                          outflowEgp: m.outflowEgp,
                          netProfitEgp: m.netProfitEgp,
                        }))
                      : pnlReport.dailySeries.slice(-14).map((d) => ({
                          key: d.dateKey,
                          label: d.dateKey.slice(5),
                          revenueEgp: d.revenueEgp,
                          outflowEgp: d.outflowEgp,
                          netProfitEgp: d.netProfitEgp,
                        }));

                    if (points.length === 0) {
                      return (
                        <div className="py-12 text-center text-xs text-zinc-500">
                          لا توجد حركات مالية مسجلة خلال هذه الفترة.
                        </div>
                      );
                    }

                    const maxVal = Math.max(
                      1,
                      ...points.map((p) => Math.max(p.revenueEgp, p.outflowEgp))
                    );

                    return (
                      <div className="mt-4 overflow-x-auto">
                        <div className="flex h-44 min-w-[260px] items-end gap-2 pt-4">
                          {points.map((pt) => {
                            const revH =
                              pt.revenueEgp > 0
                                ? Math.max(4, Math.round((pt.revenueEgp / maxVal) * 100))
                                : 0;
                            const outH =
                              pt.outflowEgp > 0
                                ? Math.max(4, Math.round((pt.outflowEgp / maxVal) * 100))
                                : 0;
                            return (
                              <div
                                key={pt.key}
                                className="flex flex-1 flex-col items-center gap-1.5"
                                title={`${pt.key}\nإيرادات: ${formatEGP(pt.revenueEgp)}\nمصروفات ورواتب: ${formatEGP(pt.outflowEgp)}\nصافي: ${formatEGP(pt.netProfitEgp)}`}
                              >
                                <div className="flex h-32 w-full items-end justify-center gap-1">
                                  {revH > 0 && (
                                    <div
                                      className="w-2.5 rounded-t bg-[#C9A84C] sm:w-3"
                                      style={{ height: `${revH}%` }}
                                    />
                                  )}
                                  {outH > 0 && (
                                    <div
                                      className="w-2.5 rounded-t bg-[#A52A2A] sm:w-3"
                                      style={{ height: `${outH}%` }}
                                    />
                                  )}
                                </div>
                                <span className="text-[10px] text-zinc-500 tabular-nums" dir="ltr">
                                  {pt.label}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Monthly P&L Statement Table + Month-End Closing Checklist */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {/* Monthly P&L Statement */}
                <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 lg:col-span-2">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
                    <h3 className="text-sm font-extrabold text-white">قائمة الدخل الشهرية (P&amp;L)</h3>
                    <span className="text-[11px] text-zinc-400 tabular-nums">
                      {pnlReport.monthlySeries.length} شهر
                    </span>
                  </div>
                  {pnlReport.monthlySeries.length === 0 ? (
                    <p className="mt-4 text-xs text-zinc-500">لا توجد بيانات شهرية في الفترة المختارة.</p>
                  ) : (
                    <>
                      <div className="mt-3 space-y-2 lg:hidden">
                        {pnlReport.monthlySeries.map((m) => (
                          <div key={m.monthKey} className="rounded-xl border border-white/10 bg-black p-3 space-y-1 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-white tabular-nums" dir="ltr">{m.monthKey}</span>
                              <span className={`font-extrabold tabular-nums ${m.netProfitEgp >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                {formatEGP(m.netProfitEgp)}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-3 text-[11px] text-zinc-400 tabular-nums">
                              <span>إيراد: {formatEGP(m.revenueEgp)}</span>
                              <span>مصروفات: {formatEGP(m.expensesEgp)}</span>
                              <span>رواتب: {formatEGP(m.payrollEgp)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-3 hidden lg:block overflow-x-auto">
                        <table className="w-full text-right text-xs">
                          <thead>
                            <tr className="border-b border-white/10 text-zinc-400">
                              <th className="py-2 px-2 font-semibold">الشهر</th>
                              <th className="py-2 px-2 font-semibold">الإيرادات</th>
                              <th className="py-2 px-2 font-semibold">المصروفات</th>
                              <th className="py-2 px-2 font-semibold">الرواتب المنصرفة</th>
                              <th className="py-2 px-2 font-semibold">صافي الربح</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {pnlReport.monthlySeries.map((m) => (
                              <tr key={m.monthKey}>
                                <td className="py-2.5 px-2 font-bold text-white tabular-nums" dir="ltr">{m.monthKey}</td>
                                <td className="py-2.5 px-2 text-emerald-400 font-bold tabular-nums">{formatEGP(m.revenueEgp)}</td>
                                <td className="py-2.5 px-2 text-red-300 tabular-nums">{formatEGP(m.expensesEgp)}</td>
                                <td className="py-2.5 px-2 text-amber-300 tabular-nums">{formatEGP(m.payrollEgp)}</td>
                                <td className={`py-2.5 px-2 font-extrabold tabular-nums ${m.netProfitEgp >= 0 ? 'text-white' : 'text-red-400'}`}>
                                  {formatEGP(m.netProfitEgp)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>

                {/* Month-End Closing Checklist */}
                <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                    <h3 className="text-sm font-extrabold text-white inline-flex items-center gap-2">
                      <ClipboardCheck className="h-4 w-4 text-[#C9A84C]" />
                      <span>قائمة إغلاق الشهر</span>
                    </h3>
                    {checklist && (
                      <span className="text-[11px] text-zinc-400 tabular-nums" dir="ltr">
                        {checklist.monthKey}
                      </span>
                    )}
                  </div>

                  {!isAdmin ? (
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      قائمة إغلاق الشهر وإعادة بناء الملخصات متاحة لمدير النادي فقط.
                    </p>
                  ) : checklist ? (
                    <div className="space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black p-2.5">
                        <div>
                          <p className="font-bold text-white">المصروفات المعلقة</p>
                          <p className="text-[11px] text-zinc-400 tabular-nums">
                            {checklist.pendingExpensesCount === 0
                              ? 'لا توجد مصروفات بانتظار الاعتماد'
                              : `${checklist.pendingExpensesCount} مصروف بحاجة للاعتماد`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('expenses')}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                            checklist.pendingExpensesCount === 0
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                          }`}
                        >
                          {checklist.pendingExpensesCount === 0 ? 'مكتمل' : 'مراجعة'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black p-2.5">
                        <div>
                          <p className="font-bold text-white">مسير الرواتب</p>
                          <p className="text-[11px] text-zinc-400 tabular-nums">
                            {!checklist.payrollRunExists
                              ? 'لم يتم إصدار مسير هذا الشهر'
                              : checklist.draftPayrollItemsCount > 0
                                ? `متبقي ${checklist.draftPayrollItemsCount} مسودة غير مصروفة`
                                : `تم صرف ${checklist.paidPayrollItemsCount} بند بالكامل`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('payroll')}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                            checklist.payrollRunExists && checklist.draftPayrollItemsCount === 0
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                          }`}
                        >
                          {checklist.payrollRunExists && checklist.draftPayrollItemsCount === 0 ? 'مغلق' : 'فتح الرواتب'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black p-2.5">
                        <div>
                          <p className="font-bold text-white">الأقساط المتأخرة</p>
                          <p className="text-[11px] text-zinc-400 tabular-nums">
                            {checklist.overdueInstallmentsCount === 0
                              ? 'لا توجد أقساط متأخرة حتى اليوم'
                              : `${checklist.overdueInstallmentsCount} قسط متأخر السداد`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('debts')}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                            checklist.overdueInstallmentsCount === 0
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-red-500/20 text-red-300 hover:bg-red-500/30'
                          }`}
                        >
                          {checklist.overdueInstallmentsCount === 0 ? 'منتظم' : 'متابعة'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black p-2.5">
                        <div>
                          <p className="font-bold text-white">تقفيل خزينة اليوم</p>
                          <p className="text-[11px] text-zinc-400 tabular-nums">
                            {checklist.todayClosingsCount > 0
                              ? `تم تسجيل ${checklist.todayClosingsCount} تقفيل اليوم`
                              : 'لم يُسجل تقفيل لخزينة اليوم بعد'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('closing')}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                            checklist.todayClosingsCount > 0
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-[#C9A84C]/20 text-[#C9A84C] hover:bg-[#C9A84C]/30'
                          }`}
                        >
                          {checklist.todayClosingsCount > 0 ? 'مقفل' : 'تقفيل'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">جاري فحص حالة الإغلاق...</p>
                  )}
                </div>
              </div>

              {/* Category Breakdowns */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
                  <h3 className="text-sm font-extrabold text-white">المصروفات حسب التصنيف</h3>
                  {pnlReport.expensesByCategory.length === 0 ? (
                    <p className="mt-4 text-xs text-zinc-500">لا توجد مصروفات مسجلة خلال الفترة.</p>
                  ) : (
                    <div className="mt-3 space-y-2.5">
                      {pnlReport.expensesByCategory.map((c) => (
                        <div key={c.key} className="flex items-center justify-between text-xs">
                          <span className="text-zinc-300">
                            {c.labelAr} <span className="text-zinc-500 tabular-nums">({c.count})</span>
                          </span>
                          <span className="font-extrabold text-red-300 tabular-nums">
                            {formatEGP(c.amountEgp)} ({c.pct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
                  <h3 className="text-sm font-extrabold text-white">الإيرادات غير الاشتراكات حسب التصنيف</h3>
                  {pnlReport.otherIncomeByCategory.length === 0 ? (
                    <p className="mt-4 text-xs text-zinc-500">
                      لا توجد إيرادات إضافية مسجلة خلال الفترة.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2.5">
                      {pnlReport.otherIncomeByCategory.map((c) => (
                        <div key={c.key} className="flex items-center justify-between text-xs">
                          <span className="text-zinc-300">
                            {c.labelAr} <span className="text-zinc-500 tabular-nums">({c.count})</span>
                          </span>
                          <span className="font-extrabold text-emerald-300 tabular-nums">
                            {formatEGP(c.amountEgp)} ({c.pct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: UNIFIED PAYMENTS & RECEIPTS (Single Source of Truth /payments) */}
      {/* ==================================================================== */}
      {activeTab === 'income' && (
        <FinancePaymentsTab
          currentUser={currentUser}
          settings={settings}
          externalOpenModalToken={openPaymentModalToken}
          refreshToken={paymentsRefreshToken}
          onOpenReceipt={(r) => setReceiptData(r)}
          onRequestVoidPayment={(p) =>
            setVoidTarget({
              type: 'payment',
              title: 'عكس دفعة مالية وإنشاء قيد عكسي',
              subtitle: `${p.memberName} — ${p.receiptNumber}${p.lockedByClosingId ? ' (مقفلة بتقفيل خزينة)' : ''}`,
              amountLabel: formatEGP(p.amountEgp),
              payment: p,
            })
          }
          onSuccessToast={showSuccessToast}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 3: EXPENSES (Admin Full + Approvals/Recurring; Staff Own + Limit) */}
      {/* ==================================================================== */}
      {activeTab === 'expenses' && (
        <FinanceExpensesTab
          currentUser={currentUser}
          openCreateModalToken={openExpenseModalToken}
          onSuccessToast={showSuccessToast}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 4: COACH & STAFF PAYROLL, ADVANCES & CLASSES (STRICTLY ADMIN)    */}
      {/* ==================================================================== */}
      {activeTab === 'payroll' && isAdmin && (
        <FinancePayrollTab
          currentUser={currentUser}
          settings={settings}
          onSuccessToast={showSuccessToast}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 5: DEBTS & INSTALLMENTS (Admin & Staff)                          */}
      {/* ==================================================================== */}
      {activeTab === 'debts' && (
        <FinanceDebtsTab
          currentUser={currentUser}
          settings={settings}
          onOpenReceipt={(r) => setReceiptData(r)}
          onSuccessToast={showSuccessToast}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 6: DAILY CASH CLOSING (Admin & Staff; Void Admin-Only)           */}
      {/* ==================================================================== */}
      {activeTab === 'closing' && (
        <FinanceCashClosingTab
          currentUser={currentUser}
          focusClosingToken={focusClosingToken}
          onSuccessToast={showSuccessToast}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 7: FINANCE SETTINGS & MANAGED CATEGORIES                         */}
      {/* ==================================================================== */}
      {activeTab === 'categories' && (
        <FinanceCategoriesSettingsTab
          currentUser={currentUser}
          onSuccessToast={showSuccessToast}
        />
      )}

      {/* ==================================================================== */}
      {/* MODALS                                                               */}
      {/* ==================================================================== */}
      <FinanceVoidModal
        open={Boolean(voidTarget)}
        title={voidTarget?.title ?? ''}
        subtitle={voidTarget?.subtitle ?? ''}
        amountLabel={voidTarget?.amountLabel}
        onClose={() => setVoidTarget(null)}
        onConfirm={handleConfirmVoid}
      />

      <ReceiptModal
        receipt={receiptData}
        settings={settings}
        onClose={() => setReceiptData(null)}
      />
    </div>
  );
};
