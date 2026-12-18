import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Dumbbell,
  Flag,
  RefreshCw,
  Target,
  TrendingUp,
  UserPlus,
} from 'lucide-react';
import {
  getJoinRequestsAnalytics,
  type JoinRequestsAnalytics,
} from '../services/joinRequestsService';
import type { UserAccount } from '../types/auth';

interface JoinRequestsReportCardProps {
  currentUser: UserAccount;
}

export const JoinRequestsReportCard: React.FC<JoinRequestsReportCardProps> = ({
  currentUser,
}) => {
  const [analytics, setAnalytics] = useState<JoinRequestsAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getJoinRequestsAnalytics(currentUser);
      setAnalytics(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل تقرير طلبات الانضمام حالياً.'
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const maxWeeklyCount = analytics
    ? Math.max(1, ...analytics.weeklySeries.map((w) => w.count))
    : 1;
  const maxGoalCount = analytics
    ? Math.max(1, ...analytics.byGoal.map((g) => g.count))
    : 1;
  const maxSportCount = analytics
    ? Math.max(1, ...analytics.bySport.map((s) => s.count))
    : 1;

  return (
    <section className="rounded-xl border border-[#C9A84C]/30 bg-[#0b0b0d] p-4 sm:p-6 space-y-5">
      {/* Card Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-900 pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C9A84C]">
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>قمع التحويل والنمو المجتمعي</span>
          </div>
          <h2 className="text-base sm:text-lg font-extrabold text-white">
            تقرير طلبات الانضمام للمجتمع
          </h2>
          <p className="text-xs text-zinc-400">
            معدل التحويل إلى أعضاء، الطلبات الأسبوعية (آخر 8 أسابيع)، وتوزيع الاهتمامات حسب النشاط والهدف.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAnalytics()}
          disabled={loading}
          className="min-h-[40px] px-3.5 rounded-lg border border-zinc-800 bg-black text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث المؤشرات</span>
        </button>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="space-y-3" aria-busy="true">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 rounded-xl border border-zinc-900 bg-black animate-pulse"
              />
            ))}
          </div>
          <div className="h-44 rounded-xl border border-zinc-900 bg-black animate-pulse" />
        </div>
      )}

      {/* Error State */}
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
            onClick={() => void loadAnalytics()}
            className="min-h-[36px] px-3 rounded-lg border border-red-400/40 bg-black/40 text-xs font-bold text-white hover:border-white cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && analytics && analytics.totalRequests === 0 && (
        <div className="rounded-xl border border-zinc-900 bg-black p-8 text-center space-y-2">
          <UserPlus className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-bold text-zinc-200">لا توجد طلبات انضمام مسجّلة بعد</p>
          <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
            فور استقبال طلبات جديدة عبر نموذج الانضمام العام على شاشة الدخول، ستظهر هنا إحصائيات التحويل والأسبوع والأنشطة تلقائياً.
          </p>
        </div>
      )}

      {/* Real Analytics Data */}
      {!loading && !error && analytics && analytics.totalRequests > 0 && (
        <div className="space-y-5">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-zinc-900 bg-black p-3.5 space-y-1">
              <p className="text-[11px] font-semibold text-zinc-400">إجمالي الطلبات</p>
              <p className="text-2xl font-extrabold text-white tabular-nums">
                {analytics.totalRequests}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                جديد: <strong className="text-[#C9A84C]">{analytics.newCount}</strong> · قيد المتابعة:{' '}
                <strong className="text-sky-300">{analytics.contactedCount}</strong>
              </p>
            </div>

            <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/15 p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-emerald-300">معدل التحويل لأعضاء</p>
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
              <p className="text-2xl font-extrabold text-emerald-300 tabular-nums">
                {analytics.conversionRatePct}%
              </p>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                تم تحويل <strong className="text-white">{analytics.convertedCount}</strong> عضو فعلي
              </p>
            </div>

            <div className="rounded-xl border border-zinc-900 bg-black p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-zinc-400">طلبات هذا الأسبوع</p>
                <TrendingUp className="w-4 h-4 text-[#C9A84C] shrink-0" />
              </div>
              <p className="text-2xl font-extrabold text-[#C9A84C] tabular-nums">
                {analytics.thisWeekCount}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                الأسبوع السابق: <strong className="text-zinc-300">{analytics.lastWeekCount}</strong> طلب
              </p>
            </div>

            <div className="rounded-xl border border-zinc-900 bg-black p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-zinc-400">حالات الإغلاق والاحتفاظ</p>
                {analytics.flaggedCount > 0 && (
                  <Flag className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="text-lg font-extrabold text-white tabular-nums">
                {analytics.rejectedCount} مرفوض · {analytics.archivedCount} مؤرشف
              </p>
              <p className="text-[11px] tabular-nums">
                {analytics.flaggedCount > 0 ? (
                  <span className="text-amber-300 font-semibold">
                    {analytics.flaggedCount} طلب مقترح للأرشفة الإدارية
                  </span>
                ) : (
                  <span className="text-zinc-500">لا توجد طلبات متأخرة مقترحة للأرشفة</span>
                )}
              </p>
            </div>
          </div>

          {/* Weekly Bar Chart + Goal & Sport Breakdowns */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* Requests Per Week */}
            <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-bold text-white inline-flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-[#C9A84C]" />
                  <span>الطلبات أسبوعياً (آخر 8 أسابيع)</span>
                </h3>
                <span className="text-[10px] text-zinc-500">السبت – الجمعة</span>
              </div>

              <svg
                viewBox="0 0 360 135"
                className="w-full h-36 overflow-visible"
                role="img"
                aria-label="رسم بياني لطلبات الانضمام الأسبوعية"
              >
                {analytics.weeklySeries.map((pt, idx, arr) => {
                  const slotW = 360 / Math.max(1, arr.length);
                  const barW = Math.max(14, Math.min(26, slotW - 10));
                  const totalH =
                    pt.count > 0
                      ? Math.max(6, Math.round((pt.count / maxWeeklyCount) * 84))
                      : 0;
                  const convH =
                    pt.convertedCount > 0
                      ? Math.max(
                          4,
                          Math.round((pt.convertedCount / maxWeeklyCount) * 84)
                        )
                      : 0;
                  const x = idx * slotW + (slotW - barW) / 2;
                  return (
                    <g key={pt.weekStart}>
                      {totalH > 0 && (
                        <rect
                          x={x}
                          y={104 - totalH}
                          width={barW}
                          height={totalH}
                          rx={3}
                          fill="#C9A84C"
                          fillOpacity={0.85}
                        >
                          <title>{`أسبوع ${pt.weekStart} إلى ${pt.weekEnd}: ${pt.count} طلب (${pt.convertedCount} محوّل)`}</title>
                        </rect>
                      )}
                      {convH > 0 && (
                        <rect
                          x={x}
                          y={104 - convH}
                          width={barW}
                          height={convH}
                          rx={3}
                          fill="#10B981"
                        />
                      )}
                      {pt.count > 0 && (
                        <text
                          x={x + barW / 2}
                          y={98 - totalH}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="700"
                          fill="#f4f4f5"
                        >
                          {pt.count}
                        </text>
                      )}
                      <text
                        x={x + barW / 2}
                        y={124}
                        textAnchor="middle"
                        fontSize="9"
                        fill="#71717a"
                      >
                        {pt.shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-900 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#C9A84C]" />
                  <span>إجمالي الطلبات</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                  <span>التحويل إلى أعضاء</span>
                </span>
              </div>
            </div>

            {/* Requests by Goal */}
            <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3">
              <h3 className="text-xs sm:text-sm font-bold text-white inline-flex items-center gap-1.5">
                <Target className="w-4 h-4 text-[#C9A84C]" />
                <span>الطلبات حسب الهدف الرياضي</span>
              </h3>

              <div className="space-y-2.5">
                {analytics.byGoal.map((item) => (
                  <div key={item.goal} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-zinc-200 truncate">
                        {item.labelAr}
                      </span>
                      <span className="text-zinc-400 tabular-nums shrink-0">
                        <strong className="text-white">{item.count}</strong> ({item.pct}%)
                        {item.convertedCount > 0 ? (
                          <span className="text-emerald-400"> · {item.convertedCount} عضو</span>
                        ) : null}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#C9A84C]"
                        style={{
                          width: `${item.count > 0 ? Math.max(4, Math.round((item.count / maxGoalCount) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Requests by Sport */}
            <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3">
              <h3 className="text-xs sm:text-sm font-bold text-white inline-flex items-center gap-1.5">
                <Dumbbell className="w-4 h-4 text-[#C9A84C]" />
                <span>الطلبات حسب النشاط المطلوب</span>
              </h3>

              {analytics.bySport.length === 0 ? (
                <p className="text-xs text-zinc-500 py-6 text-center">
                  لا توجد أنشطة مختارة في الطلبات بعد.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-56 overflow-y-auto pl-1">
                  {analytics.bySport.slice(0, 8).map((sport) => (
                    <div key={sport.sportName} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-zinc-200 truncate">
                          {sport.sportName}
                        </span>
                        <span className="text-zinc-400 tabular-nums shrink-0">
                          <strong className="text-white">{sport.count}</strong> ({sport.pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#A52A2A]"
                          style={{
                            width: `${Math.max(4, Math.round((sport.count / maxSportCount) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="text-[11px] text-zinc-500 tabular-nums">
            تحديث مؤشرات طلبات الانضمام: {analytics.generatedAtCairo}
          </p>
        </div>
      )}
    </section>
  );
};
