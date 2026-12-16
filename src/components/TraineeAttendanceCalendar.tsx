import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import {
  ATTENDANCE_METHOD_LABELS_AR,
  type AttendanceRecord,
  type VisitStatus,
} from '../types/gym';

const VISIT_STATUS_LABELS_AR: Record<VisitStatus, string> = {
  open: 'متواجد بالصالة',
  closed: 'تم الانصراف',
  auto_closed: 'إغلاق تلقائي',
};
import { getCairoDayOfWeekForDateKey } from '../services/attendanceService';
import { formatCairoDateTime, getCairoTodayKey } from '../utils/validation';

interface TraineeAttendanceCalendarProps {
  records: AttendanceRecord[];
  streak: {
    currentStreakDays: number;
    thisMonthCount: number;
    totalValidCount: number;
  };
}

const WEEK_HEADERS_AR = ['س', 'ح', 'ن', 'ث', 'ر', 'خ', 'ج'];
const WEEK_HEADERS_FULL_AR = [
  'السبت',
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
];

function shiftMonthKey(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${ny}-${nm}`;
}

function getDaysInMonth(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function formatMonthLabelAr(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  return new Intl.DateTimeFormat('ar-EG', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

function formatHourRangeAr(hour: number): string {
  const period = hour >= 12 ? 'م' : 'ص';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${period}`;
}

export const TraineeAttendanceCalendar: React.FC<TraineeAttendanceCalendarProps> = ({
  records,
  streak,
}) => {
  const todayKey = getCairoTodayKey();
  const currentMonthKey = todayKey.slice(0, 7);

  const [monthKey, setMonthKey] = useState<string>(currentMonthKey);
  const [selectedDayKey, setSelectedDayKey] = useState<string>(todayKey);
  const [historyScope, setHistoryScope] = useState<'month' | 'all'>('month');

  const recordsByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord[]>();
    records.forEach((rec) => {
      const list = map.get(rec.checkInDate) ?? [];
      list.push(rec);
      map.set(rec.checkInDate, list);
    });
    return map;
  }, [records]);

  const monthRecords = useMemo(
    () => records.filter((r) => r.checkInDate.startsWith(monthKey)),
    [records, monthKey]
  );

  const monthValidCount = useMemo(
    () => monthRecords.filter((r) => r.status === 'valid').length,
    [monthRecords]
  );

  const monthUniqueDays = useMemo(
    () =>
      new Set(monthRecords.filter((r) => r.status === 'valid').map((r) => r.checkInDate)).size,
    [monthRecords]
  );

  const daysInMonth = getDaysInMonth(monthKey);
  const firstDayOffset = getCairoDayOfWeekForDateKey(`${monthKey}-01`); // 0 = Sat .. 6 = Fri

  const calendarCells = useMemo(() => {
    const cells: Array<{ dayNum: number | null; dateKey: string | null }> = [];
    for (let i = 0; i < firstDayOffset; i++) {
      cells.push({ dayNum: null, dateKey: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dayStr = String(d).padStart(2, '0');
      cells.push({ dayNum: d, dateKey: `${monthKey}-${dayStr}` });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dayNum: null, dateKey: null });
    }
    return cells;
  }, [firstDayOffset, daysInMonth, monthKey]);

  const selectedDayRecords = useMemo(
    () => (selectedDayKey ? recordsByDate.get(selectedDayKey) ?? [] : []),
    [recordsByDate, selectedDayKey]
  );

  const displayedHistory = historyScope === 'month' ? monthRecords : records;

  const commitmentPct = useMemo(() => {
    const denominator =
      monthKey === currentMonthKey
        ? Math.max(1, Number.parseInt(todayKey.slice(8, 10), 10))
        : daysInMonth;
    return Math.min(100, Math.round((monthUniqueDays / denominator) * 100));
  }, [monthKey, currentMonthKey, todayKey, daysInMonth, monthUniqueDays]);

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>زيارات الشهر المختار</span>
            <Calendar className="h-4 w-4 text-[#C9A84C]" />
          </div>
          <p className="text-2xl font-black text-[#C9A84C] tabular-nums">{monthValidCount}</p>
          <p className="text-[11px] text-zinc-400">{monthUniqueDays} يوم حضور فعلي</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>سلسلة الانتظام</span>
            <Flame className="h-4 w-4 text-[#C9A84C]" />
          </div>
          <p className="text-2xl font-black text-white tabular-nums">
            {streak.currentStreakDays}{' '}
            <span className="text-xs font-bold text-zinc-400">يوم</span>
          </p>
          <p className="text-[11px] text-zinc-400">أيام متتالية بدون انقطاع</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>معدل الالتزام</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-black text-emerald-400 tabular-nums">{commitmentPct}%</p>
          <p className="text-[11px] text-zinc-400">من أيام الشهر المنقضية</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>إجمالي الحضور</span>
            <CheckCircle2 className="h-4 w-4 text-zinc-300" />
          </div>
          <p className="text-2xl font-black text-white tabular-nums">{streak.totalValidCount}</p>
          <p className="text-[11px] text-zinc-400">كافة الزيارات المسجّلة</p>
        </div>
      </div>

      {/* Calendar + Selected Day Detail */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-white">
              تقويم الحضور الشهري
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMonthKey((prev) => shiftMonthKey(prev, -1))}
                aria-label="الشهر السابق"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-800 bg-black text-zinc-300 hover:border-[#C9A84C] hover:text-white cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <span className="min-w-[110px] text-center text-xs sm:text-sm font-bold text-[#C9A84C]">
                {formatMonthLabelAr(monthKey)}
              </span>
              <button
                type="button"
                disabled={monthKey >= currentMonthKey}
                onClick={() => setMonthKey((prev) => shiftMonthKey(prev, 1))}
                aria-label="الشهر التالي"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-800 bg-black text-zinc-300 hover:border-[#C9A84C] hover:text-white disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEK_HEADERS_FULL_AR.map((dayName, idx) => (
              <div
                key={dayName}
                className="py-1.5 text-[11px] font-bold text-zinc-400"
                title={dayName}
              >
                <span className="sm:hidden">{WEEK_HEADERS_AR[idx]}</span>
                <span className="hidden sm:inline">{dayName}</span>
              </div>
            ))}
          </div>

          {/* Calendar Days Grid */}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {calendarCells.map((cell, idx) => {
              if (!cell.dateKey || !cell.dayNum) {
                return <div key={`empty-${idx}`} className="aspect-square rounded-lg bg-black/20" />;
              }

              const dayVisits = recordsByDate.get(cell.dateKey) ?? [];
              const validVisits = dayVisits.filter((v) => v.status === 'valid');
              const hasValid = validVisits.length > 0;
              const hasVoidedOnly = !hasValid && dayVisits.length > 0;
              const isToday = cell.dateKey === todayKey;
              const isSelected = cell.dateKey === selectedDayKey;

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => setSelectedDayKey(cell.dateKey!)}
                  className={`relative aspect-square min-h-[36px] rounded-xl border text-xs font-bold transition flex flex-col items-center justify-center cursor-pointer ${
                    isSelected
                      ? 'border-[#C9A84C] ring-2 ring-[#C9A84C]/35 bg-[#C9A84C]/15 text-white'
                      : hasValid
                        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200 hover:border-emerald-400'
                        : hasVoidedOnly
                          ? 'border-red-500/35 bg-red-500/10 text-red-300'
                          : isToday
                            ? 'border-zinc-600 bg-zinc-900/70 text-white'
                            : 'border-zinc-900 bg-black/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <span className="tabular-nums">{cell.dayNum}</span>
                  {hasValid && (
                    <span className="mt-0.5 flex items-center gap-0.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      {validVisits.length > 1 && (
                        <span className="text-[9px] text-emerald-300 tabular-nums">
                          ×{validVisits.length}
                        </span>
                      )}
                    </span>
                  )}
                  {isToday && !isSelected && (
                    <span className="absolute top-1 left-1 h-1.5 w-1.5 rounded-full bg-[#C9A84C]" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-zinc-900 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              يوم حضور
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#C9A84C]" />
              اليوم / المحدد
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-red-400" />
              زيارة ملغاة
            </span>
          </div>
        </section>

        {/* Selected Day Details */}
        <section className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h3 className="text-sm font-extrabold text-white">تفاصيل اليوم المحدد</h3>
              <p className="text-xs text-[#C9A84C] font-mono-num" dir="ltr">
                {selectedDayKey}
              </p>
            </div>
            {monthKey !== currentMonthKey && (
              <button
                type="button"
                onClick={() => {
                  setMonthKey(currentMonthKey);
                  setSelectedDayKey(todayKey);
                }}
                className="text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer"
              >
                العودة لليوم
              </button>
            )}
          </div>

          {selectedDayRecords.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Calendar className="h-8 w-8 text-zinc-700 mx-auto" />
              <p className="text-xs text-zinc-400">لا توجد زيارات مسجلة في هذا اليوم.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {selectedDayRecords.map((rec) => {
                const isVoided = rec.status === 'voided';
                const visitStatus = rec.visitStatus ?? 'closed';
                return (
                  <div
                    key={rec.id}
                    className={`rounded-xl border p-3.5 space-y-2 text-xs ${
                      isVoided
                        ? 'border-red-500/30 bg-red-950/15'
                        : 'border-white/10 bg-black/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">
                        {rec.sportName || 'تدريب الجيم'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isVoided
                            ? 'text-red-400'
                            : visitStatus === 'open'
                              ? 'text-sky-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {isVoided ? (
                          <>
                            <XCircle className="h-3.5 w-3.5" />
                            زيارة ملغاة
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {VISIT_STATUS_LABELS_AR[visitStatus]}
                          </>
                        )}
                      </span>
                    </div>

                    <div className="space-y-1 text-zinc-400">
                      <p className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-[#C9A84C] shrink-0" />
                        <span>دخول: {formatCairoDateTime(rec.createdAt)}</span>
                      </p>
                      {rec.checkOutAt && (
                        <p>انصراف: {formatCairoDateTime(rec.checkOutAt)}</p>
                      )}
                      <p>
                        الطريقة: {ATTENDANCE_METHOD_LABELS_AR[rec.method]} · ساعة{' '}
                        {formatHourRangeAr(rec.checkInHour)}
                        {rec.sessionDeducted ? ' · خصم حصة واحدة' : ''}
                      </p>
                    </div>

                    {isVoided && rec.voidReason && (
                      <p className="text-[11px] text-red-300">سبب الإلغاء: {rec.voidReason}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Attendance Log (Cards on < lg, Table on lg+) */}
      <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-extrabold text-white">
            سجل الحضور التفصيلي ({displayedHistory.length})
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHistoryScope('month')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                historyScope === 'month'
                  ? 'bg-[#C9A84C] text-black'
                  : 'border border-zinc-800 text-zinc-300 hover:border-zinc-700'
              }`}
            >
              الشهر المختار
            </button>
            <button
              type="button"
              onClick={() => setHistoryScope('all')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                historyScope === 'all'
                  ? 'bg-[#C9A84C] text-black'
                  : 'border border-zinc-800 text-zinc-300 hover:border-zinc-700'
              }`}
            >
              كل السجل ({records.length})
            </button>
          </div>
        </div>

        {displayedHistory.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-500">
            لا توجد سجلات حضور في هذه الفترة.
          </p>
        ) : (
          <>
            {/* Mobile Cards (< lg) */}
            <div className="space-y-2.5 lg:hidden">
              {displayedHistory.map((rec) => {
                const isVoided = rec.status === 'voided';
                const visitStatus = rec.visitStatus ?? 'closed';
                return (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-white/10 bg-black/50 p-3.5 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num font-bold text-[#C9A84C]" dir="ltr">
                        {rec.checkInDate}
                      </span>
                      <span
                        className={
                          isVoided
                            ? 'text-red-400 font-bold'
                            : visitStatus === 'open'
                              ? 'text-sky-300 font-bold'
                              : 'text-emerald-400 font-bold'
                        }
                      >
                        {isVoided ? 'ملغاة' : VISIT_STATUS_LABELS_AR[visitStatus]}
                      </span>
                    </div>
                    <p className="font-bold text-white">{rec.sportName || 'تدريب الجيم'}</p>
                    <p className="text-zinc-400">
                      {ATTENDANCE_METHOD_LABELS_AR[rec.method]} · دخول{' '}
                      {formatCairoDateTime(rec.createdAt)}
                      {rec.sessionDeducted ? ' · حصة -1' : ''}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (lg+) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-zinc-900 text-zinc-400">
                    <th className="py-2.5 px-3 font-semibold">التاريخ</th>
                    <th className="py-2.5 px-3 font-semibold">النشاط</th>
                    <th className="py-2.5 px-3 font-semibold">وقت الدخول</th>
                    <th className="py-2.5 px-3 font-semibold">وقت الانصراف</th>
                    <th className="py-2.5 px-3 font-semibold">الطريقة</th>
                    <th className="py-2.5 px-3 font-semibold">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900">
                  {displayedHistory.map((rec) => {
                    const isVoided = rec.status === 'voided';
                    const visitStatus = rec.visitStatus ?? 'closed';
                    return (
                      <tr key={rec.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-3 font-mono-num text-[#C9A84C]" dir="ltr">
                          {rec.checkInDate}
                        </td>
                        <td className="py-3 px-3 font-bold text-white">
                          {rec.sportName || 'تدريب الجيم'}
                          {rec.sessionDeducted && (
                            <span className="mr-2 text-[10px] text-amber-300">(حصة -1)</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-zinc-300">
                          {formatCairoDateTime(rec.createdAt)}
                        </td>
                        <td className="py-3 px-3 text-zinc-400">
                          {rec.checkOutAt ? formatCairoDateTime(rec.checkOutAt) : '—'}
                        </td>
                        <td className="py-3 px-3 text-zinc-300">
                          {ATTENDANCE_METHOD_LABELS_AR[rec.method]}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-bold ${
                              isVoided
                                ? 'text-red-400'
                                : visitStatus === 'open'
                                  ? 'text-sky-300'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {isVoided ? 'ملغاة' : VISIT_STATUS_LABELS_AR[visitStatus]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
