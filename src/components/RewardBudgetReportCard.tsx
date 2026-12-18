import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Coins,
  Gift,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  getMonthlyRewardBudgetReport,
  type MonthlyRewardBudgetReport,
} from '../services/rewardsService';
import type { UserAccount } from '../types/auth';
import { REWARD_TYPE_LABELS_AR } from '../types/gym';
import { formatEGP, getCairoTodayKey } from '../utils/validation';

interface RewardBudgetReportCardProps {
  currentUser: UserAccount;
}

export const RewardBudgetReportCard: React.FC<RewardBudgetReportCardProps> = ({
  currentUser,
}) => {
  const [monthKey, setMonthKey] = useState<string>(() => getCairoTodayKey().slice(0, 7));
  const [report, setReport] = useState<MonthlyRewardBudgetReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (currentUser.role !== 'admin') return;
    setLoading(true);
    setError(null);
    try {
      const res = await getMonthlyRewardBudgetReport(currentUser, monthKey);
      setReport(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل تقرير ميزانية النقاط والمكافآت حالياً.'
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser, monthKey]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  if (currentUser.role !== 'admin') {
    return null;
  }

  return (
    <section className="rounded-xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-6 space-y-5">
      {/* Header + Month Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-900 pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C9A84C]">
            <Gift className="w-4 h-4 shrink-0" />
            <span>اقتصاد النقاط وتكلفة المكافآت الشهرية</span>
          </div>
          <h2 className="text-base sm:text-lg font-extrabold text-white">
            تقرير ميزانية المكافآت والنقاط (شهري)
          </h2>
          <p className="text-xs text-zinc-400">
            مقارنة النقاط الممنوحة والمستبدلة والتكلفة التقديرية للمكافآت المعتمدة مقابل السقف الشهري المحدد في الإعدادات.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
            <span className="font-semibold">الشهر:</span>
            <input
              type="month"
              value={monthKey}
              onChange={(e) => {
                if (e.target.value) setMonthKey(e.target.value);
              }}
              aria-label="اختيار شهر تقرير المكافآت"
              className="min-h-[40px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-bold text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
              dir="ltr"
            />
          </label>
          <button
            type="button"
            onClick={() => void loadReport()}
            disabled={loading}
            className="min-h-[40px] px-3.5 rounded-lg border border-zinc-800 bg-black text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Loading */}
      {loading && (
        <div className="space-y-3" aria-busy="true">
          <div className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-24 rounded-xl border border-zinc-900 bg-black animate-pulse"
              />
            ))}
          </div>
          <div className="h-28 rounded-xl border border-zinc-900 bg-black animate-pulse" />
        </div>
      )}

      {/* Error */}
      {!loading && error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/15 p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadReport()}
            className="min-h-[36px] px-3 rounded-lg border border-red-400/40 bg-black/40 text-xs font-bold text-white hover:border-white cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Content */}
      {!loading && !error && report && (
        <>
          {/* Over-Budget or Approaching-Budget Warning Banner */}
          {report.isBudgetExceeded && (
            <div
              role="alert"
              className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/20 p-4 flex items-start gap-3 text-xs sm:text-sm text-red-100"
            >
              <AlertTriangle className="w-5 h-5 text-[#e05252] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-extrabold text-white">
                  تنبيه: تم تجاوز الميزانية الشهرية للمكافآت ({report.monthKey})!
                </p>
                <p className="text-red-200/90 leading-relaxed tabular-nums">
                  التكلفة التقديرية للمكافآت المعتمدة والمستخدمة بلغت{' '}
                  <strong>{formatEGP(report.estimatedCostEgp)}</strong> مقابل ميزانية شهرية قدرها{' '}
                  <strong>{formatEGP(report.monthlyBudgetEgp)}</strong> (زيادة بمقدار{' '}
                  <strong>
                    {formatEGP(Math.max(0, report.estimatedCostEgp - report.monthlyBudgetEgp))}
                  </strong>
                  ). يُنصح بمراجعة أسعار المكافآت أو تعديل سقف الميزانية من الإعدادات.
                </p>
              </div>
            </div>
          )}

          {!report.isBudgetExceeded && report.isApproachingBudget && (
            <div className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed tabular-nums">
                ملاحظة: استهلاك ميزانية المكافآت وصل إلى{' '}
                <strong className="text-white">{report.budgetUtilizationPct}%</strong> من الحد
                الشهري ({formatEGP(report.estimatedCostEgp)} من {formatEGP(report.monthlyBudgetEgp)}).
              </span>
            </div>
          )}

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <p className="text-xs text-zinc-400">النقاط الممنوحة هذا الشهر</p>
                <Coins className="w-3.5 h-3.5 text-[#C9A84C]" />
              </div>
              <p className="text-xl font-extrabold text-[#C9A84C] tabular-nums">
                {report.pointsIssued.toLocaleString('en-US')}{' '}
                <span className="text-xs font-bold text-zinc-400">نقطة</span>
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                زيارات ومكافآت: {report.pointsIssuedFromVisits} · تعديلات:{' '}
                {report.pointsIssuedFromAdjustments}
              </p>
            </div>

            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <p className="text-xs text-zinc-400">النقاط المستبدلة (المعتمدة)</p>
                <Award className="w-3.5 h-3.5 text-emerald-400" />
              </div>
              <p className="text-xl font-extrabold text-white tabular-nums">
                {report.pointsRedeemedNet.toLocaleString('en-US')}{' '}
                <span className="text-xs font-bold text-zinc-400">نقطة</span>
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                محجوز قيد المراجعة: {report.pointsReservedPending} · مسترد:{' '}
                {report.pointsRefunded}
              </p>
            </div>

            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <p className="text-xs text-zinc-400">التكلفة التقديرية للمكافآت</p>
                <TrendingUp
                  className={`w-3.5 h-3.5 ${
                    report.isBudgetExceeded ? 'text-[#e05252]' : 'text-[#C9A84C]'
                  }`}
                />
              </div>
              <p
                className={`text-xl font-extrabold tabular-nums ${
                  report.isBudgetExceeded
                    ? 'text-[#e05252]'
                    : report.isApproachingBudget
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }`}
              >
                {formatEGP(report.estimatedCostEgp)}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                طلبات معلقة بانتظار الاعتماد: {formatEGP(report.pendingEstimatedCostEgp)}
              </p>
            </div>

            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 space-y-1">
              <p className="text-xs text-zinc-400">الميزانية الشهرية المحددة</p>
              <p className="text-xl font-extrabold text-white tabular-nums">
                {formatEGP(report.monthlyBudgetEgp)}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                {report.isBudgetExceeded
                  ? `متجاوزة بنسبة ${report.budgetUtilizationPct}%`
                  : `متبقي ${formatEGP(report.remainingBudgetEgp)} (${report.budgetUtilizationPct}% مستهلك)`}
              </p>
            </div>
          </div>

          {/* Budget Utilization Bar + Status Counts */}
          <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-zinc-200">
                نسبة استهلاك ميزانية المكافآت ({report.monthKey})
              </span>
              <span
                className={`font-extrabold tabular-nums ${
                  report.isBudgetExceeded
                    ? 'text-[#e05252]'
                    : report.isApproachingBudget
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }`}
              >
                {formatEGP(report.estimatedCostEgp)} / {formatEGP(report.monthlyBudgetEgp)} (
                {report.budgetUtilizationPct}%)
              </span>
            </div>

            <div className="h-2.5 w-full rounded-full bg-zinc-900 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  report.isBudgetExceeded
                    ? 'bg-[#A52A2A]'
                    : report.isApproachingBudget
                      ? 'bg-amber-400'
                      : 'bg-[#C9A84C]'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, report.budgetUtilizationPct))}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-zinc-400 tabular-nums">
              <span>
                معتمدة/مستخدمة: <strong className="text-emerald-300">{report.approvedOrUsedCount}</strong>
              </span>
              <span>
                قيد المراجعة: <strong className="text-amber-300">{report.pendingCount}</strong>
              </span>
              <span>
                مرفوضة: <strong className="text-zinc-300">{report.rejectedCount}</strong>
              </span>
              <span>
                منتهية: <strong className="text-zinc-400">{report.expiredCount}</strong>
              </span>
            </div>
          </div>

          {/* Top Redeemed Rewards Breakdown */}
          {report.topRewards.length === 0 ? (
            <div className="rounded-xl border border-zinc-900 bg-black p-6 text-center text-xs text-zinc-500">
              لا توجد مكافآت معتمدة أو مستخدمة مسجلة خلال شهر {report.monthKey} حتى الآن.
            </div>
          ) : (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-zinc-300">
                تفصيل المكافآت المعتمدة والمستخدمة خلال الشهر
              </h3>
              <div className="overflow-x-auto rounded-xl border border-zinc-900 bg-black">
                <table className="w-full text-right text-xs">
                  <thead>
                    <tr className="border-b border-zinc-900 text-zinc-400">
                      <th className="py-2.5 px-3 font-bold">المكافأة</th>
                      <th className="py-2.5 px-3 font-bold">النوع</th>
                      <th className="py-2.5 px-3 font-bold">العدد</th>
                      <th className="py-2.5 px-3 font-bold">النقاط</th>
                      <th className="py-2.5 px-3 font-bold">التكلفة التقديرية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-900/70">
                    {report.topRewards.map((row) => (
                      <tr key={row.rewardId} className="text-zinc-200">
                        <td className="py-2.5 px-3 font-bold text-white">{row.rewardName}</td>
                        <td className="py-2.5 px-3 text-zinc-400">
                          {REWARD_TYPE_LABELS_AR[row.rewardType] || row.rewardType}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-bold">{row.count}</td>
                        <td className="py-2.5 px-3 tabular-nums text-[#C9A84C] font-bold">
                          {row.pointsSpent}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-bold text-white">
                          {formatEGP(row.estimatedCostEgp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
