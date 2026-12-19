import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Banknote,
  BarChart3,
  CalendarDays,
  Clock,
  CreditCard,
  Download,
  Dumbbell,
  FileSpreadsheet,
  Flame,
  MessageCircle,
  Printer,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../config/permissions';
import {
  loadReportsDashboard,
  resolveReportDateRange,
  type ReportRangePreset,
  type ReportsDashboardData,
} from '../services/reportsService';
import { formatTime12Ar } from '../services/scheduleService';
import { resolveSystemSettings, type UserAccount } from '../types/auth';
import { WEEKDAY_LABEL_MAP } from '../types/gym';
import { exportReportsToExcel, exportReportsToPdf } from '../utils/reportExport';
import { buildWhatsAppUrl, formatEGP, getCairoTodayKey } from '../utils/validation';
import { JoinRequestsReportCard } from './JoinRequestsReportCard';
import { RewardBudgetReportCard } from './RewardBudgetReportCard';

interface ReportsViewProps {
  currentUser: UserAccount;
}

type ActionListTab = 'expiring' | 'debts' | 'at_risk';

const PRESET_LABELS: { key: ReportRangePreset; label: string }[] = [
  { key: 'today', label: 'اليوم' },
  { key: 'week', label: 'آخر 7 أيام' },
  { key: 'month', label: 'هذا الشهر' },
  { key: 'year', label: 'هذا العام' },
  { key: 'custom', label: 'فترة مخصصة' },
];

function formatHourAr(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 ص';
  if (h < 12) return `${h} ص`;
  if (h === 12) return '12 م';
  return `${h - 12} م`;
}

function interpolateWhatsappTemplate(
  template: string,
  vars: Record<string, string | number>
): string {
  return template.replace(/\{(name|gym_name|end_date|amount|days)\}/g, (_, key: string) =>
    String(vars[key] ?? '')
  );
}

export const ReportsView: React.FC<ReportsViewProps> = ({ currentUser }) => {
  const { settings } = useAuth();
  const isAdmin = currentUser.role === 'admin';
  const canSeeFinancial = isAdmin || hasPermission(currentUser, 'reports.financial');
  const canAccess = currentUser.role === 'admin' || currentUser.role === 'staff';
  const resolvedSettings = useMemo(() => resolveSystemSettings(settings), [settings]);
  const gymName = resolvedSettings.gymName || 'LIFE STYLE GYM';

  const todayKey = getCairoTodayKey();
  const [preset, setPreset] = useState<ReportRangePreset>('month');
  const [customStart, setCustomStart] = useState<string>(`${todayKey.slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState<string>(todayKey);

  const [data, setData] = useState<ReportsDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [actionTab, setActionTab] = useState<ActionListTab>('expiring');

  const fetchReport = useCallback(async () => {
    if (!canAccess) return;
    setLoading(true);
    setError(null);
    try {
      const { startDate, endDate } = resolveReportDateRange(preset, customStart, customEnd);
      const result = await loadReportsDashboard(currentUser, startDate, endDate);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات التقارير.');
    } finally {
      setLoading(false);
    }
  }, [canAccess, currentUser, preset, customStart, customEnd]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport]);

  const handleExportExcel = async () => {
    if (!data) return;
    setExportingExcel(true);
    setError(null);
    try {
      await exportReportsToExcel(data, gymName, canSeeFinancial);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = () => {
    if (!data) return;
    setError(null);
    try {
      exportReportsToPdf(data, gymName, canSeeFinancial);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تجهيز ملف PDF للطباعة.');
    }
  };

  if (!canAccess) {
    return (
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center space-y-2">
        <AlertCircle className="w-8 h-8 text-[#e05252] mx-auto" />
        <h1 className="text-base font-bold text-white">غير مصرح بالوصول</h1>
        <p className="text-xs text-zinc-400">
          قسم التقارير متاح لمدير النظام وموظف الاستقبال فقط.
        </p>
      </div>
    );
  }

  const fin = canSeeFinancial ? data?.adminFinancial ?? null : null;
  const staffShift = !canSeeFinancial ? data?.staffShiftSummary ?? null : null;

  const paymentMethods = fin
    ? [
        { label: 'نقدي (كاش)', value: fin.periodCashEgp, color: '#C9A84C' },
        { label: 'فودافون كاش', value: fin.periodVodafoneCashEgp, color: '#A52A2A' },
        { label: 'إنستا باي', value: fin.periodInstapayEgp, color: '#10B981' },
        { label: 'بطاقة بنكية', value: fin.periodCardEgp, color: '#0EA5E9' },
      ]
    : [];

  const totalPaymentsBreakdown = paymentMethods.reduce((s, p) => s + Math.max(0, p.value), 0);
  const useMonthlyChart = Boolean(
    fin && (preset === 'year' || fin.dailySeries.length > 45) && fin.monthlySeries.length > 0
  );
  const chartSeries = fin
    ? useMonthlyChart
      ? fin.monthlySeries.slice(-12)
      : fin.dailySeries.slice(-14)
    : [];
  const maxDailyRevenue = Math.max(
    1,
    ...chartSeries.map((d) =>
      Math.max(0, d.revenueEgp ?? 0, (d.expensesEgp ?? 0) + (d.coachPayoutsEgp ?? 0))
    )
  );
  const maxSportCount = data
    ? Math.max(1, ...data.subscriptionsBySport.map((s) => s.totalCount))
    : 1;
  const maxPeakSeats = data
    ? Math.max(1, ...data.peakHourBuckets.map((b) => Math.max(b.bookedSeats, b.classesCount)))
    : 1;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C9A84C]">
            {canSeeFinancial ? 'تقارير تشغيلية ومالية شاملة' : 'تقارير تشغيلية (توقيت القاهرة)'}
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">التقارير والإحصائيات</h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            متابعة أداء الاشتراكات والأنشطة وأعباء المدربين وقوائم المتابعة
            {canSeeFinancial ? ' مع ملخص الإيرادات والمدفوعات والتصدير إلى Excel وPDF.' : ' مع التصدير إلى Excel وPDF.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchReport()}
            disabled={loading}
            aria-label="تحديث التقارير"
            className="min-h-[42px] px-3 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          <button
            type="button"
            disabled={loading || !data || exportingExcel}
            onClick={() => void handleExportExcel()}
            className="min-h-[42px] px-3.5 rounded-lg border border-emerald-700/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{exportingExcel ? 'جارٍ التصدير...' : 'تصدير Excel'}</span>
          </button>

          <button
            type="button"
            disabled={loading || !data}
            onClick={handleExportPdf}
            className="min-h-[42px] px-3.5 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة / PDF</span>
          </button>
        </div>
      </div>

      {/* Date Range Controls */}
      <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_LABELS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setPreset(item.key)}
                className={`min-h-[38px] px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                  preset === item.key
                    ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                    : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {data && (
            <p className="text-xs text-zinc-400 tabular-nums">
              الفترة: <strong className="text-white">{data.startDate}</strong> —{' '}
              <strong className="text-white">{data.endDate}</strong>
            </p>
          )}
        </div>

        {preset === 'custom' && (
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-zinc-900">
            <div className="space-y-1">
              <label htmlFor="rep-start" className="block text-[11px] font-semibold text-zinc-400">
                من تاريخ
              </label>
              <input
                id="rep-start"
                type="date"
                dir="ltr"
                value={customStart}
                max={todayKey}
                onChange={(e) => setCustomStart(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="rep-end" className="block text-[11px] font-semibold text-zinc-400">
                إلى تاريخ
              </label>
              <input
                id="rep-end"
                type="date"
                dir="ltr"
                value={customEnd}
                max={todayKey}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading || !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="h-64 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse" />
            <div className="h-64 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse" />
          </div>
        </div>
      ) : (
        <>
          {/* 1. Operational KPI Strip (Admin & Staff) */}
          <section className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>الأعضاء النشطون</span>
                <Users className="w-4 h-4 text-[#C9A84C]" />
              </div>
              <p className="text-2xl font-extrabold text-white tabular-nums">
                {data.memberStatusCounts.active + data.memberStatusCounts.expiring}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                إجمالي الأعضاء: {data.memberStatusCounts.total} · قاربوا الانتهاء: {data.memberStatusCounts.expiring}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>اشتراكات الفترة</span>
                <CreditCard className="w-4 h-4 text-[#C9A84C]" />
              </div>
              <p className="text-2xl font-extrabold text-[#C9A84C] tabular-nums">
                {data.periodTotals.newSubscriptions + data.periodTotals.renewals}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                جديد: {data.periodTotals.newSubscriptions} · تجديد: {data.periodTotals.renewals} · تجميد: {data.periodTotals.freezes}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>حجوزات الحصص وأعضاء جدد</span>
                <CalendarDays className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-2xl font-extrabold text-white tabular-nums">
                {data.periodTotals.classBookings}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                أعضاء جدد بالفترة: {data.periodTotals.newMembers} · حصص نشطة: {data.classOccupancies.length}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>المديونيات القائمة</span>
                <AlertTriangle className="w-4 h-4 text-[#e05252]" />
              </div>
              <p className="text-xl sm:text-2xl font-extrabold text-[#e05252] tabular-nums">
                {formatEGP(data.memberStatusCounts.totalDebtAmountEgp)}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                على {data.memberStatusCounts.totalDebtMembersCount} عضو · معرضون للانقطاع: {data.atRiskList.length}
              </p>
            </div>
          </section>

          {/* 2. STRICTLY ADMIN-ONLY FINANCIAL & PROFIT SUMMARY */}
          {canSeeFinancial && fin && (
            <section className="rounded-xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-900">
                <div className="flex items-center gap-2">
                  <Banknote className="w-4 h-4 text-[#C9A84C]" />
                  <h2 className="text-sm sm:text-base font-extrabold text-white">
                    الملخص المالي والأرباح والخسائر
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C9A84C]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>مرئي لمدير النظام فقط</span>
                </span>
              </div>

              <div className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-zinc-400">إجمالي الإيرادات</p>
                    <span
                      className={`text-[10px] font-bold tabular-nums ${
                        fin.comparison.revenueChangePct === null
                          ? 'text-zinc-500'
                          : fin.comparison.revenueChangePct >= 0
                            ? 'text-emerald-400'
                            : 'text-[#e05252]'
                      }`}
                    >
                      {fin.comparison.revenueChangePct === null
                        ? 'جديد'
                        : `${fin.comparison.revenueChangePct > 0 ? '+' : ''}${fin.comparison.revenueChangePct}%`}
                    </span>
                  </div>
                  <p className="text-xl font-extrabold text-[#C9A84C] tabular-nums">
                    {formatEGP(fin.periodRevenueEgp)}
                  </p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    اشتراكات {formatEGP(fin.periodSubscriptionRevenueEgp)} · إضافي {formatEGP(fin.periodOtherIncomeEgp)}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-zinc-400">المصروفات والرواتب</p>
                    <span
                      className={`text-[10px] font-bold tabular-nums ${
                        fin.comparison.outflowChangePct === null
                          ? 'text-zinc-500'
                          : fin.comparison.outflowChangePct <= 0
                            ? 'text-emerald-400'
                            : 'text-[#e05252]'
                      }`}
                    >
                      {fin.comparison.outflowChangePct === null
                        ? '—'
                        : `${fin.comparison.outflowChangePct > 0 ? '+' : ''}${fin.comparison.outflowChangePct}%`}
                    </span>
                  </div>
                  <p className="text-xl font-extrabold text-[#e05252] tabular-nums">
                    {formatEGP(fin.periodTotalOutflowEgp)}
                  </p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    مصروفات {formatEGP(fin.periodExpensesEgp)} · رواتب {formatEGP(fin.periodCoachPayoutsEgp)}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs text-zinc-400">صافي الربح</p>
                    <span className="text-[10px] font-bold text-zinc-400 tabular-nums">
                      هامش {fin.profitMarginPct}%
                    </span>
                  </div>
                  <p
                    className={`text-xl font-extrabold tabular-nums ${
                      fin.periodNetProfitEgp >= 0 ? 'text-emerald-400' : 'text-[#e05252]'
                    }`}
                  >
                    {formatEGP(fin.periodNetProfitEgp)}
                  </p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    السابق: {formatEGP(fin.comparison.prevNetProfitEgp)}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <p className="text-xs text-zinc-400">متوسط الإيراد للعضو النشط</p>
                  <p className="text-xl font-extrabold text-white tabular-nums">
                    {formatEGP(fin.averageRevenuePerActiveMemberEgp)}
                  </p>
                  <p className="text-[11px] text-[#e05252] tabular-nums">
                    ملغاة: {formatEGP(fin.periodVoidedEgp)} · خصومات: {formatEGP(fin.periodDiscountsEgp)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
                {/* Payment Methods Distribution */}
                <div className="space-y-3">
                  <h3 className="text-xs font-bold text-zinc-300">توزيع الإيرادات حسب وسيلة الدفع</h3>
                  <div className="h-3 rounded-full bg-zinc-900 overflow-hidden flex">
                    {totalPaymentsBreakdown > 0 ? (
                      paymentMethods.map((pm) => {
                        const pct = (Math.max(0, pm.value) / totalPaymentsBreakdown) * 100;
                        if (pct <= 0) return null;
                        return (
                          <div
                            key={pm.label}
                            style={{ width: `${pct}%`, backgroundColor: pm.color }}
                            title={`${pm.label}: ${formatEGP(pm.value)}`}
                          />
                        );
                      })
                    ) : (
                      <div className="w-full bg-zinc-800" />
                    )}
                  </div>
                  <div className="grid grid-cols-1 min-[340px]:grid-cols-2 gap-2.5">
                    {paymentMethods.map((pm) => {
                      const pct =
                        totalPaymentsBreakdown > 0
                          ? Math.round((Math.max(0, pm.value) / totalPaymentsBreakdown) * 100)
                          : 0;
                      return (
                        <div
                          key={pm.label}
                          className="rounded-lg border border-zinc-900 bg-black px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="inline-flex items-center gap-2 text-zinc-300">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: pm.color }}
                            />
                            <span>{pm.label}</span>
                          </span>
                          <span className="font-bold text-white tabular-nums">
                            {formatEGP(pm.value)}{' '}
                            <span className="text-[10px] text-zinc-500">({pct}%)</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Daily / Monthly Income vs Outflow Bar Chart (SVG) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-zinc-300 inline-flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-[#C9A84C]" />
                      <span>
                        {useMonthlyChart
                          ? 'الاتجاه الشهري (إيرادات مقابل مصروفات ورواتب)'
                          : 'الإيرادات مقابل المصروفات والرواتب'}
                      </span>
                    </h3>
                    <span className="text-[11px] text-zinc-500 tabular-nums">
                      {chartSeries.length} {useMonthlyChart ? 'شهر' : 'يوم'}
                    </span>
                  </div>

                  {chartSeries.length === 0 ? (
                    <div className="h-36 rounded-lg border border-zinc-900 bg-black flex items-center justify-center text-xs text-zinc-500">
                      لا توجد حركات مالية مسجّلة في هذه الفترة الزمنية.
                    </div>
                  ) : (
                    <div className="rounded-lg border border-zinc-900 bg-black p-3">
                      <svg
                        viewBox="0 0 420 130"
                        className="w-full h-36 overflow-visible"
                        role="img"
                        aria-label="رسم بياني للإيرادات مقابل المصروفات"
                      >
                        {chartSeries.map((d, idx, arr) => {
                          const rev = Math.max(0, d.revenueEgp ?? 0);
                          const out = Math.max(0, (d.expensesEgp ?? 0) + (d.coachPayoutsEgp ?? 0));
                          const slotW = 420 / Math.max(1, arr.length);
                          const barW = Math.max(6, Math.min(14, (slotW - 6) / 2));
                          const revH = rev > 0 ? Math.max(4, Math.round((rev / maxDailyRevenue) * 90)) : 0;
                          const outH = out > 0 ? Math.max(4, Math.round((out / maxDailyRevenue) * 90)) : 0;
                          const groupX = idx * slotW + (slotW - (barW * 2 + 2)) / 2;
                          return (
                            <g key={d.periodKey}>
                              {revH > 0 && (
                                <rect
                                  x={groupX}
                                  y={104 - revH}
                                  width={barW}
                                  height={revH}
                                  rx={2}
                                  fill="#C9A84C"
                                >
                                  <title>{`${d.periodKey} — إيرادات: ${formatEGP(rev)}`}</title>
                                </rect>
                              )}
                              {outH > 0 && (
                                <rect
                                  x={groupX + barW + 2}
                                  y={104 - outH}
                                  width={barW}
                                  height={outH}
                                  rx={2}
                                  fill="#A52A2A"
                                >
                                  <title>{`${d.periodKey} — مصروفات ورواتب: ${formatEGP(out)}`}</title>
                                </rect>
                              )}
                              <text
                                x={groupX + barW}
                                y={122}
                                textAnchor="middle"
                                fontSize="9"
                                fill="#71717a"
                              >
                                {useMonthlyChart ? d.periodKey.slice(2) : d.periodKey.slice(5)}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  )}
                </div>
              </div>

              {fin.expensesByCategory.length > 0 && (
                <div className="pt-3 border-t border-zinc-900 space-y-2.5">
                  <h3 className="text-xs font-bold text-zinc-300">تفصيل المصروفات المعتمدة حسب التصنيف</h3>
                  <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {fin.expensesByCategory.slice(0, 8).map((c) => (
                      <div
                        key={c.key}
                        className="rounded-lg border border-zinc-900 bg-black px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-zinc-300 truncate">{c.labelAr}</span>
                        <span className="font-bold text-[#e05252] tabular-nums shrink-0">
                          {formatEGP(c.amountEgp)} ({c.pct}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 2B. STAFF OWN-SHIFT SUMMARY (Strictly limited to own shift entries) */}
          {!canSeeFinancial && staffShift && (
            <section className="rounded-xl border border-[#C9A84C]/30 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-900">
                <div className="flex items-center gap-2">
                  <Banknote className="w-4 h-4 text-[#C9A84C]" />
                  <h2 className="text-sm font-extrabold text-white">
                    ملخص تحصيل وردياتك ومصروفاتك الشخصية
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-zinc-400">
                  مقتصر على عملياتك المسجلة فقط
                </span>
              </div>

              <div className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <p className="text-xs text-zinc-400">إجمالي تحصيلك في الفترة</p>
                  <p className="text-xl font-extrabold text-[#C9A84C] tabular-nums">
                    {formatEGP(staffShift.totalCollectedEgp)}
                  </p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    عدد الإيصالات: {staffShift.paymentsCount}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <p className="text-xs text-zinc-400">توزيع التحصيل</p>
                  <p className="text-xs font-bold text-white tabular-nums">
                    كاش: {formatEGP(staffShift.cashCollectedEgp)}
                  </p>
                  <p className="text-[11px] text-zinc-400 tabular-nums">
                    فودافون {formatEGP(staffShift.vodafoneCashCollectedEgp)} · إنستا {formatEGP(staffShift.instapayCollectedEgp)} · بطاقة {formatEGP(staffShift.cardCollectedEgp)}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <p className="text-xs text-zinc-400">مصروفاتك المسجلة</p>
                  <p className="text-xl font-extrabold text-white tabular-nums">
                    {formatEGP(staffShift.ownExpensesCompletedEgp)}
                  </p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    بانتظار اعتماد المدير: {staffShift.ownExpensesPendingCount}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                  <p className="text-xs text-zinc-400">تقافيل خزينتك</p>
                  <p className="text-xl font-extrabold text-emerald-400 tabular-nums">
                    {staffShift.closingsCount} تقفيل
                  </p>
                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    {staffShift.lastClosingDate
                      ? `آخر تقفيل ${staffShift.lastClosingDate}: ${formatEGP(staffShift.lastClosingDrawerEgp)}`
                      : 'لا يوجد تقفيل مسجل في الفترة'}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* 2C. Attendance Analytics, Daily/Monthly Trend, 24h Heat-Map & No-Show Rate */}
          {(() => {
            const att = data.attendanceAnalytics;
            const useMonthlyAttChart = Boolean(
              (preset === 'year' || att.dailyTrend.length > 45) && att.monthlyTrend.length > 0
            );
            const trendSlice = useMonthlyAttChart
              ? att.monthlyTrend.slice(-12)
              : att.dailyTrend.slice(-14);
            const maxDailyAtt = Math.max(1, ...trendSlice.map((d) => d.totalCheckIns));
            return (
              <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-900">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#C9A84C]" />
                    <h2 className="text-sm sm:text-base font-extrabold text-white">
                      تحليلات الحضور وساعات الذروة ومعدل التغيب
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold text-zinc-400">
                    من ملخصات الحضور اليومية والشهرية والحجوزات
                  </span>
                </div>

                <div className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                    <p className="text-xs text-zinc-400">إجمالي تسجيلات الحضور</p>
                    <p className="text-xl font-extrabold text-[#C9A84C] tabular-nums">
                      {att.totalCheckIns}
                    </p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      QR كيوسك: {att.qrCheckIns} · QR شخصي: {att.personalQrCheckIns} · يدوي: {att.manualCheckIns}
                    </p>
                  </div>

                  <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                    <p className="text-xs text-zinc-400">متوسط زيارات العضو النشط</p>
                    <p className="text-xl font-extrabold text-white tabular-nums">
                      {att.avgVisitsPerActiveMember}{' '}
                      <span className="text-xs font-bold text-zinc-400">زيارة</span>
                    </p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      انصراف مسجّل: {att.totalCheckOuts} · ملغاة: {att.voidedCount}
                    </p>
                  </div>

                  <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-zinc-400">أعلى ساعة ذروة</p>
                      <Flame className="w-3.5 h-3.5 text-[#C9A84C]" />
                    </div>
                    <p className="text-xl font-extrabold text-white tabular-nums">
                      {att.peakHour !== null ? formatHourAr(att.peakHour) : '—'}
                    </p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      {att.peakHour !== null
                        ? `${att.peakHourCount} زيارة بهذه الساعة · إغلاق تلقائي: ${att.autoClosedCount}`
                        : `إغلاق تلقائي: ${att.autoClosedCount}`}
                    </p>
                  </div>

                  <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
                    <p className="text-xs text-zinc-400">معدل التغيب عن الحصص (No-Show)</p>
                    <p
                      className={`text-xl font-extrabold tabular-nums ${
                        att.noShowRatePct === null
                          ? 'text-zinc-400'
                          : att.noShowRatePct >= 25
                            ? 'text-[#e05252]'
                            : 'text-emerald-400'
                      }`}
                    >
                      {att.noShowRatePct !== null ? `${att.noShowRatePct}%` : '—'}
                    </p>
                    <p className="text-[11px] text-zinc-500 tabular-nums">
                      حضر: {att.bookingsAttended} · تغيّب: {att.bookingsNoShow} (من {att.bookingsTotal} حجز)
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-1">
                  {/* Daily or Monthly Attendance Trend Bar Chart (SVG) */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-zinc-300 inline-flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5 text-[#C9A84C]" />
                        <span>
                          {useMonthlyAttChart ? 'الاتجاه الشهري للحضور' : 'الاتجاه اليومي للحضور'}
                        </span>
                      </h3>
                      <span className="text-[11px] text-zinc-500 tabular-nums">
                        {useMonthlyAttChart
                          ? `آخر ${trendSlice.length} شهر`
                          : `آخر ${trendSlice.length} يوم`}
                      </span>
                    </div>

                    {trendSlice.length === 0 ? (
                      <div className="h-36 rounded-lg border border-zinc-900 bg-black flex items-center justify-center text-xs text-zinc-500">
                        لا توجد سجلات حضور في الفترة الزمنية المختارة.
                      </div>
                    ) : (
                      <div className="rounded-lg border border-zinc-900 bg-black p-3">
                        <svg
                          viewBox="0 0 420 130"
                          className="w-full h-36 overflow-visible"
                          role="img"
                          aria-label="رسم بياني لاتجاه الحضور"
                        >
                          {trendSlice.map((pt, idx, arr) => {
                            const slotW = 420 / Math.max(1, arr.length);
                            const barW = Math.max(8, Math.min(20, slotW - 6));
                            const h =
                              pt.totalCheckIns > 0
                                ? Math.max(4, Math.round((pt.totalCheckIns / maxDailyAtt) * 90))
                                : 0;
                            const x = idx * slotW + (slotW - barW) / 2;
                            return (
                              <g key={pt.periodKey}>
                                {h > 0 && (
                                  <rect
                                    x={x}
                                    y={104 - h}
                                    width={barW}
                                    height={h}
                                    rx={3}
                                    fill="#C9A84C"
                                  >
                                    <title>{`${pt.periodKey} — ${pt.totalCheckIns} زيارة (إغلاق تلقائي: ${pt.autoClosedCount})`}</title>
                                  </rect>
                                )}
                                <text
                                  x={x + barW / 2}
                                  y={122}
                                  textAnchor="middle"
                                  fontSize="9"
                                  fill="#71717a"
                                >
                                  {useMonthlyAttChart ? pt.periodKey.slice(2) : pt.periodKey.slice(5)}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    )}
                  </div>

                  {/* 24-Hour Peak Hours Heat-Map */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-zinc-300 inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                        <span>خريطة ساعات الذروة (24 ساعة)</span>
                      </h3>
                      <span className="text-[11px] text-zinc-500">توقيت القاهرة</span>
                    </div>

                    <div className="grid grid-cols-4 min-[420px]:grid-cols-6 sm:grid-cols-8 gap-1.5">
                      {att.hourHeatMap.map((cell) => {
                        const cellCls =
                          cell.count === 0
                            ? 'border-zinc-900 bg-black text-zinc-600'
                            : cell.pctOfPeak >= 75
                              ? 'border-[#A52A2A] bg-[#A52A2A]/75 text-white'
                              : cell.pctOfPeak >= 45
                                ? 'border-[#C9A84C] bg-[#C9A84C]/35 text-[#fff2c6]'
                                : 'border-[#C9A84C]/30 bg-[#C9A84C]/10 text-zinc-200';
                        return (
                          <div
                            key={cell.hour}
                            title={`${formatHourAr(cell.hour)}: ${cell.count} زيارة`}
                            className={`rounded-lg border px-1.5 py-2 text-center transition ${cellCls}`}
                          >
                            <p className="text-[10px] font-bold">{formatHourAr(cell.hour)}</p>
                            <p className="mt-0.5 text-xs font-extrabold tabular-nums">
                              {cell.count}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            );
          })()}

          {/* 3. Subscriptions by Sport + Top Plans + Peak Hours */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Subscriptions by Sport */}
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
                  <Dumbbell className="w-4 h-4 text-[#C9A84C]" />
                  <span>الاشتراكات حسب النشاط</span>
                </h2>
              </div>

              {data.subscriptionsBySport.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">لا توجد اشتراكات مسجّلة بعد.</p>
              ) : (
                <div className="space-y-3">
                  {data.subscriptionsBySport.map((s) => (
                    <div key={s.sportId} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-zinc-200 truncate">{s.sportName}</span>
                        <span className="text-zinc-400 tabular-nums shrink-0">
                          <strong className="text-white">{s.activeCount}</strong> سارٍ / {s.totalCount}
                          {canSeeFinancial && typeof s.revenueEgp === 'number'
                            ? ` · ${formatEGP(s.revenueEgp)}`
                            : ''}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#C9A84C]"
                          style={{ width: `${Math.round((s.totalCount / maxSportCount) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Most Popular Plans */}
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#C9A84C]" />
                <span>الباقات الأكثر اشتراكاً</span>
              </h2>

              {data.subscriptionsByPlan.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">لا توجد بيانات باقات بعد.</p>
              ) : (
                <div className="divide-y divide-zinc-900">
                  {data.subscriptionsByPlan.slice(0, 6).map((p, idx) => (
                    <div
                      key={p.planId}
                      className="py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-zinc-200 font-semibold truncate">
                        <span className="text-zinc-500 ml-1.5 tabular-nums">{idx + 1}.</span>
                        {p.planName}
                      </span>
                      <span className="font-bold text-[#C9A84C] tabular-nums shrink-0">
                        {p.count} اشتراك
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Peak Hours Distribution */}
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#C9A84C]" />
                <span>فترات الذروة في الجدول</span>
              </h2>

              <div className="space-y-3">
                {data.peakHourBuckets.map((b) => {
                  const metric = Math.max(b.bookedSeats, b.classesCount);
                  return (
                    <div key={b.hourLabel} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-zinc-300 font-semibold">{b.hourLabel}</span>
                        <span className="text-zinc-400 tabular-nums">
                          {b.classesCount} حصة · {b.bookedSeats} حجز
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#A52A2A]"
                          style={{ width: `${Math.round((metric / maxPeakSeats) * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 4. Coach Workload & Class Occupancy */}
          <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Coach Workload */}
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#C9A84C]" />
                <span>عبء العمل للمدربين ({data.coachWorkloads.length})</span>
              </h2>

              {data.coachWorkloads.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">لا توجد ملفات مدربين بعد.</p>
              ) : (
                <>
                  <div className="lg:hidden space-y-2.5">
                    {data.coachWorkloads.map((c) => (
                      <div
                        key={c.coachId}
                        className="rounded-lg border border-zinc-900 bg-black p-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-white truncate">{c.coachName}</p>
                          <p className="text-zinc-400 tabular-nums">
                            {c.weeklyClasses} حصة ({c.weeklyHours} س/أسبوع)
                          </p>
                        </div>
                        <span className="font-bold text-[#C9A84C] tabular-nums shrink-0">
                          {c.assignedTrainees} متدرب
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead>
                        <tr className="border-b border-zinc-900 text-zinc-400">
                          <th className="py-2 px-2 font-semibold">المدرب</th>
                          <th className="py-2 px-2 font-semibold">المتدربون</th>
                          <th className="py-2 px-2 font-semibold">الحصص/أسبوع</th>
                          <th className="py-2 px-2 font-semibold">ساعات/أسبوع</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-900">
                        {data.coachWorkloads.map((c) => (
                          <tr key={c.coachId}>
                            <td className="py-2.5 px-2 font-bold text-white">{c.coachName}</td>
                            <td className="py-2.5 px-2 text-[#C9A84C] font-bold tabular-nums">
                              {c.assignedTrainees}
                            </td>
                            <td className="py-2.5 px-2 text-zinc-300 tabular-nums">
                              {c.weeklyClasses}
                            </td>
                            <td className="py-2.5 px-2 text-zinc-300 tabular-nums">
                              {c.weeklyHours}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Class Occupancy */}
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[#C9A84C]" />
                <span>نسب إشغال الحصص ({data.classOccupancies.length})</span>
              </h2>

              {data.classOccupancies.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">لا توجد حصص نشطة مجدولة بعد.</p>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pl-1">
                  {data.classOccupancies.slice(0, 12).map((cls) => (
                    <div
                      key={cls.classId}
                      className="rounded-lg border border-zinc-900 bg-black p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-white truncate">{cls.title}</span>
                        <span className="font-bold text-[#C9A84C] tabular-nums shrink-0">
                          {cls.occupancyPct}%
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-400">
                        <span>
                          {WEEKDAY_LABEL_MAP[cls.dayOfWeek]} · {formatTime12Ar(cls.startTime)} · {cls.coachName}
                        </span>
                        <span className="tabular-nums">
                          {cls.bookedCount}/{cls.capacity}
                          {cls.waitlistCount > 0 ? ` (+${cls.waitlistCount} انتظار)` : ''}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            cls.occupancyPct >= 95 ? 'bg-[#A52A2A]' : 'bg-[#C9A84C]'
                          }`}
                          style={{ width: `${cls.occupancyPct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* 5. Actionable Follow-Up Lists with 1-Tap Arabic WhatsApp Reminders */}
          <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-900">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-white">
                  قوائم المتابعة السريعة (تذكير واتساب بضغطة واحدة)
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  رسائل عربية جاهزة للتجديد أو تحصيل المديونيات أو متابعة الأعضاء المنقطعين.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActionTab('expiring')}
                  className={`min-h-[38px] px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                    actionTab === 'expiring'
                      ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                      : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  قرب الانتهاء ({data.expiringSoonList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActionTab('debts')}
                  className={`min-h-[38px] px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                    actionTab === 'debts'
                      ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                      : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  المديونيات ({data.debtsList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActionTab('at_risk')}
                  className={`min-h-[38px] px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                    actionTab === 'at_risk'
                      ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                      : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  المعرضون للانقطاع ({data.atRiskList.length})
                </button>
              </div>
            </div>

            {actionTab === 'expiring' &&
              (data.expiringSoonList.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-6">
                  لا يوجد أعضاء قاربت اشتراكاتهم على الانتهاء خلال الأيام السبعة القادمة.
                </p>
              ) : (
                <div className="divide-y divide-zinc-900">
                  {data.expiringSoonList.map((item) => (
                    <div
                      key={item.member.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{item.member.fullName}</p>
                        <p className="text-xs text-zinc-400 tabular-nums">
                          <span dir="ltr">{item.member.phone}</span> ·{' '}
                          <span className="text-[#C9A84C] font-semibold">{item.reason}</span>
                          {item.member.subscriptionEndDate
                            ? ` (حتى ${item.member.subscriptionEndDate})`
                            : ''}
                        </p>
                      </div>
                      <a
                        href={buildWhatsAppUrl(
                          item.member.phone,
                          interpolateWhatsappTemplate(resolvedSettings.whatsappTemplateExpiring, {
                            name: item.member.fullName,
                            gym_name: gymName,
                            end_date: item.member.subscriptionEndDate || item.reason,
                            amount: formatEGP(item.member.totalDebtEgp || 0),
                            days: item.daysRemaining ?? 0,
                          })
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>تذكير تجديد واتساب</span>
                      </a>
                    </div>
                  ))}
                </div>
              ))}

            {actionTab === 'debts' &&
              (data.debtsList.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-6">
                  لا توجد مديونيات قائمة على الأعضاء حالياً.
                </p>
              ) : (
                <div className="divide-y divide-zinc-900">
                  {data.debtsList.map((m) => (
                    <div
                      key={m.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{m.fullName}</p>
                        <p className="text-xs text-zinc-400 tabular-nums">
                          <span dir="ltr">{m.phone}</span> · المتبقي:{' '}
                          <strong className="text-[#e05252]">{formatEGP(m.totalDebtEgp)}</strong>
                        </p>
                      </div>
                      <a
                        href={buildWhatsAppUrl(
                          m.phone,
                          interpolateWhatsappTemplate(resolvedSettings.whatsappTemplateDebt, {
                            name: m.fullName,
                            gym_name: gymName,
                            end_date: m.subscriptionEndDate || '—',
                            amount: m.totalDebtEgp,
                            days: 0,
                          })
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>تذكير سداد واتساب</span>
                      </a>
                    </div>
                  ))}
                </div>
              ))}

            {actionTab === 'at_risk' &&
              (data.atRiskList.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-6">
                  لا يوجد أعضاء منقطعون منذ 10 أيام أو أكثر حالياً.
                </p>
              ) : (
                <div className="divide-y divide-zinc-900">
                  {data.atRiskList.map((item) => (
                    <div
                      key={item.member.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{item.member.fullName}</p>
                        <p className="text-xs text-zinc-400 tabular-nums">
                          <span dir="ltr">{item.member.phone}</span> ·{' '}
                          <span className="text-[#e05252] font-semibold">{item.reason}</span>
                        </p>
                      </div>
                      <a
                        href={buildWhatsAppUrl(
                          item.member.phone,
                          interpolateWhatsappTemplate(resolvedSettings.whatsappTemplateAbsent, {
                            name: item.member.fullName,
                            gym_name: gymName,
                            end_date: item.member.subscriptionEndDate || '—',
                            amount: item.member.totalDebtEgp || 0,
                            days: item.daysAbsentOrExpired,
                          })
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>رسالة اطمئنان واتساب</span>
                      </a>
                    </div>
                  ))}
                </div>
              ))}
          </section>

          {/* 6. Admin Monthly Reward Budget & Points Economy Report */}
          {isAdmin && <RewardBudgetReportCard currentUser={currentUser} />}

          {/* 7. Community Join Requests Report Card (Leads per week, conversion rate, sport & goal breakdown) */}
          <JoinRequestsReportCard currentUser={currentUser} />

          <p className="text-[11px] text-zinc-500 flex items-center justify-between gap-2">
            <span>تم التحديث بتوقيت القاهرة: {data.generatedAtCairo}</span>
            <span className="inline-flex items-center gap-1">
              <Download className="w-3 h-3" />
              <span>التصدير يحترم صلاحيات دورك الحالي تلقائياً</span>
            </span>
          </p>
        </>
      )}
    </div>
  );
};
