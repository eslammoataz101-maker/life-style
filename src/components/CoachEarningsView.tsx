import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CalendarDays,
  CheckCircle2,
  Coins,
  Loader2,
  Printer,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  loadCoachOwnEarningsStatement,
  type CoachOwnEarningsData,
} from '../services/payrollService';
import type { SystemSettings, UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  PAYMENT_METHOD_LABELS_AR,
} from '../types/gym';
import { printPayrollStatement } from '../utils/financeExport';
import { formatEGP } from '../utils/validation';

interface CoachEarningsViewProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
}

export const CoachEarningsView: React.FC<CoachEarningsViewProps> = ({
  currentUser,
  settings,
}) => {
  const isCoach = currentUser.role === 'coach';
  const [data, setData] = useState<CoachOwnEarningsData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadOwnData = useCallback(async () => {
    if (!isCoach) return;
    setLoading(true);
    setError(null);
    try {
      const res = await loadCoachOwnEarningsStatement(currentUser);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل كشف مستحقاتك.');
    } finally {
      setLoading(false);
    }
  }, [isCoach, currentUser]);

  useEffect(() => {
    void loadOwnData();
  }, [loadOwnData]);

  const kpis = useMemo(() => {
    const statements = data?.statements ?? [];
    const totalReceivedEgp = statements
      .filter((s) => s.status === 'paid')
      .reduce((sum, s) => sum + s.netAmountEgp, 0);
    const latestStatement = statements.find((s) => s.status !== 'voided') ?? null;
    const activeAdvancesRemainingEgp = (data?.advances ?? [])
      .filter((a) => a.status === 'active')
      .reduce((sum, a) => sum + a.remainingEgp, 0);
    const totalSessions = (data?.deliveredClasses ?? [])
      .filter((d) => d.status === 'completed')
      .reduce((sum, d) => sum + d.sessionsCount, 0);

    return {
      totalReceivedEgp,
      latestStatement,
      activeAdvancesRemainingEgp,
      totalSessions,
    };
  }, [data]);

  if (!isCoach) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-red-400" />
        <h2 className="mt-3 text-base font-extrabold text-white">صلاحية غير متاحة</h2>
        <p className="mt-1 text-xs text-zinc-400">
          هذه الصفحة مخصصة لعرض كشف المستحقات الشخصي للمدربين فقط.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#C9A84C]/25 bg-[#0b0b0d] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
            <Banknote className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-black text-white sm:text-xl">
              كشف مستحقاتي المالية
            </h1>
            <p className="text-xs text-zinc-400">
              كشف رواتبك وعمولاتك الشهرية وسجلات الحصص المنفّذة والسلف الخاصة بك فقط.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadOwnData()}
          disabled={loading}
          className="inline-flex min-h-[42px] items-center gap-1.5 self-start rounded-xl border border-zinc-800 bg-black px-3.5 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث الكشف</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOwnData()}
            className="rounded-lg border border-red-400/30 px-2.5 py-1 font-bold hover:bg-red-500/20 cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-emerald-500/25 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">إجمالي المستلم (المدفوع)</p>
          <p className="mt-1 text-2xl font-black text-emerald-400 tabular-nums">
            {formatEGP(kpis.totalReceivedEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">كافة الكشوفات المصروفة</p>
        </div>

        <div className="rounded-xl border border-[#C9A84C]/30 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">أحدث كشف راتب</p>
          <p className="mt-1 text-2xl font-black text-[#C9A84C] tabular-nums">
            {kpis.latestStatement ? formatEGP(kpis.latestStatement.netAmountEgp) : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {kpis.latestStatement ? `شهر ${kpis.latestStatement.monthKey}` : 'لم يصدر كشف بعد'}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">رصيد السلف المتبقي</p>
          <p className="mt-1 text-2xl font-black text-amber-300 tabular-nums">
            {formatEGP(kpis.activeAdvancesRemainingEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">يُخصم تدريجياً من الراتب</p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">إجمالي الحصص المنفّذة</p>
          <p className="mt-1 text-2xl font-black text-white tabular-nums">{kpis.totalSessions}</p>
          <p className="mt-0.5 text-[11px] text-zinc-500">الحصص المعتمدة لحساب العمولة</p>
        </div>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-zinc-900 bg-[#0b0b0d] py-16 text-sm text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
          <span>جاري تحميل بيانات مستحقاتك...</span>
        </div>
      ) : data ? (
        <div className="space-y-6">
          {/* Monthly Statements */}
          <section className="space-y-3">
            <h2 className="text-sm font-extrabold text-white inline-flex items-center gap-2">
              <Banknote className="h-4 w-4 text-[#C9A84C]" />
              <span>كشوفات الرواتب الشهرية ({data.statements.length})</span>
            </h2>

            {data.statements.length === 0 ? (
              <div className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center text-xs text-zinc-500">
                لم تصدر كشوفات راتب شهرية لحسابك بعد.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {data.statements.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-extrabold text-white">
                          كشف شهر <span dir="ltr">{item.monthKey}</span>
                        </p>
                        <p className="text-xs text-zinc-400">
                          {COACH_SALARY_TYPE_LABELS_AR[item.salaryType]}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-bold ${
                          item.status === 'paid'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : item.status === 'voided'
                              ? 'bg-red-500/15 text-red-300'
                              : 'bg-[#C9A84C]/15 text-[#C9A84C]'
                        }`}
                      >
                        {item.status === 'paid' && <CheckCircle2 className="h-3 w-3" />}
                        {item.status === 'paid'
                          ? 'تم الصرف'
                          : item.status === 'voided'
                            ? 'ملغي'
                            : 'قيد المراجعة'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-black/70 p-3 text-xs">
                      <div>
                        <span className="text-zinc-500">الأساسي: </span>
                        <span className="font-bold text-white tabular-nums">
                          {formatEGP(item.baseAmountEgp)}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">العمولة: </span>
                        <span className="font-bold text-zinc-200 tabular-nums">
                          {formatEGP(item.commissionTotalEgp)} ({item.commissionUnits}×
                          {item.commissionRateEgp})
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">حوافز / خصم: </span>
                        <span className="font-bold tabular-nums">
                          <span className="text-emerald-400">+{item.bonusEgp}</span> /{' '}
                          <span className="text-red-400">-{item.deductionEgp}</span>
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">خصم السلفة: </span>
                        <span className="font-bold text-amber-300 tabular-nums">
                          -{formatEGP(item.advanceDeductionEgp)}
                        </span>
                      </div>
                    </div>

                    {item.adjustmentReason && (
                      <p className="text-[11px] text-zinc-400">
                        ملاحظة / سبب التعديل: {item.adjustmentReason}
                      </p>
                    )}

                    {item.status === 'paid' && (
                      <p className="text-[11px] text-zinc-400">
                        صُرف بتاريخ <span dir="ltr">{item.paidDate}</span> عبر{' '}
                        {PAYMENT_METHOD_LABELS_AR[item.paymentMethod]} · سند{' '}
                        <span dir="ltr">{item.receiptNumber}</span>
                      </p>
                    )}

                    <div className="flex items-center justify-between border-t border-zinc-900 pt-3">
                      <div>
                        <span className="block text-[11px] text-zinc-500">صافي المستحق</span>
                        <span
                          className={`text-lg font-black tabular-nums ${
                            item.status === 'voided'
                              ? 'text-zinc-500 line-through'
                              : 'text-[#C9A84C]'
                          }`}
                        >
                          {formatEGP(item.netAmountEgp)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => printPayrollStatement(item, settings)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 cursor-pointer"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        طباعة كشف الراتب
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Advances & Delivered Classes */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="space-y-3">
              <h2 className="text-sm font-extrabold text-white inline-flex items-center gap-2">
                <Coins className="h-4 w-4 text-[#C9A84C]" />
                <span>سجل السلف ({data.advances.length})</span>
              </h2>
              {data.advances.length === 0 ? (
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center text-xs text-zinc-500">
                  لا توجد سلف مسجلة عليك.
                </div>
              ) : (
                <div className="space-y-2">
                  {data.advances.map((adv) => (
                    <div
                      key={adv.id}
                      className="flex items-center justify-between rounded-xl border border-zinc-900 bg-[#0b0b0d] p-3.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-bold text-white tabular-nums">
                          سلفة {formatEGP(adv.amountEgp)} (قسط {formatEGP(adv.monthlyDeductionEgp)})
                        </p>
                        <p className="text-zinc-400">
                          <span dir="ltr">{adv.advanceDate}</span> ·{' '}
                          {adv.status === 'active'
                            ? 'سارية'
                            : adv.status === 'settled'
                              ? 'مسددة'
                              : 'ملغاة'}
                        </p>
                      </div>
                      <div className="text-left">
                        <span className="block text-[10px] text-zinc-500">المتبقي</span>
                        <span className="font-black text-[#C9A84C] tabular-nums">
                          {formatEGP(adv.remainingEgp)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-extrabold text-white inline-flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-[#C9A84C]" />
                <span>سجل الحصص المنفّذة ({data.deliveredClasses.length})</span>
              </h2>
              {data.deliveredClasses.length === 0 ? (
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center text-xs text-zinc-500">
                  لا توجد حصص منفّذة مسجلة بعد.
                </div>
              ) : (
                <div className="space-y-2">
                  {data.deliveredClasses.map((dc) => (
                    <div
                      key={dc.id}
                      className="flex items-center justify-between rounded-xl border border-zinc-900 bg-[#0b0b0d] p-3.5 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-bold text-white truncate">{dc.classTitle}</p>
                        <p className="text-zinc-400">
                          <span dir="ltr">{dc.sessionDate}</span> ·{' '}
                          {dc.source === 'attendance' ? 'من الحضور' : 'تسجيل يدوي'}
                        </p>
                      </div>
                      <span
                        className={`font-black tabular-nums shrink-0 ${
                          dc.status === 'voided' ? 'text-red-400 line-through' : 'text-[#C9A84C]'
                        }`}
                      >
                        {dc.sessionsCount} حصة
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
};
