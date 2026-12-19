import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  formatTime12Ar,
  getCairoNowParts,
  getCairoWeekDays,
  listBookingsForWeek,
  listWeeklyClasses,
  toggleGymClassActive,
} from '../services/scheduleService';
import { listSportsForSelection } from '../services/sportsService';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import {
  CLASS_VALIDATION_LIMITS,
  type ClassBooking,
  type GymClass,
  type SportActivity,
} from '../types/gym';
import { ClassBookingsModal } from './ClassBookingsModal';
import { ClassModal } from './ClassModal';

interface ScheduleViewProps {
  currentUser: UserAccount;
  onDataChanged?: () => void;
}

export const ScheduleView: React.FC<ScheduleViewProps> = ({ currentUser, onDataChanged }) => {
  const { settings } = useAuth();
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const isCoach = currentUser.role === 'coach';
  const isTrainee = currentUser.role === 'trainee';
  const viewerMemberId = getMemberIdForUser(currentUser);
  const viewerCoachId = getCoachIdForUser(currentUser);

  const cancelHoursCutoff =
    settings?.bookingCancelHoursBefore ?? CLASS_VALIDATION_LIMITS.defaultBookingCancelHours;

  const [weekOffset, setWeekOffset] = useState<number>(0);
  const weekDays = useMemo(() => getCairoWeekDays(weekOffset), [weekOffset]);
  const [selectedMobileDay, setSelectedMobileDay] = useState<number>(
    () => getCairoNowParts().dayOfWeek
  );

  const [classes, setClasses] = useState<GymClass[]>([]);
  const [weekBookings, setWeekBookings] = useState<ClassBooking[]>([]);
  const [sports, setSports] = useState<SportActivity[]>([]);

  // Filters
  const [sportFilter, setSportFilter] = useState<string>('all');
  const [coachFilter, setCoachFilter] = useState<string>('all');
  const [traineeScope, setTraineeScope] = useState<'all' | 'mine'>('all');
  const [showArchived, setShowArchived] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyClassId, setBusyClassId] = useState<string | null>(null);

  // Modals
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<GymClass | null>(null);
  const [modalInitialDay, setModalInitialDay] = useState<number>(0);
  const [bookingModalTarget, setBookingModalTarget] = useState<{
    gymClass: GymClass;
    sessionDate: string;
  } | null>(null);

  const weekStartKey = weekDays[0]?.dateKey ?? '';
  const weekEndKey = weekDays[6]?.dateKey ?? '';

  const loadScheduleData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [classList, bookingList, sportList] = await Promise.all([
        listWeeklyClasses(currentUser, isAdminOrStaff && showArchived),
        listBookingsForWeek(currentUser, weekStartKey, weekEndKey),
        listSportsForSelection(currentUser, isTrainee),
      ]);
      setClasses(classList);
      setWeekBookings(bookingList);
      setSports(sportList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الجدول الأسبوعي.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isAdminOrStaff, isTrainee, showArchived, weekStartKey, weekEndKey]);

  useEffect(() => {
    void loadScheduleData();
  }, [loadScheduleData]);

  // Extract unique coaches from loaded classes for the coach filter dropdown
  const coachFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    classes.forEach((c) => {
      if (c.coachId && c.coachName) map.set(c.coachId, c.coachName);
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [classes]);

  // Index week bookings by `${classId}__${sessionDate}`
  const bookingStatsBySession = useMemo(() => {
    const map = new Map<
      string,
      {
        bookedCount: number;
        waitlistCount: number;
        myBooking: ClassBooking | null;
      }
    >();

    for (const b of weekBookings) {
      if (b.status === 'cancelled') continue;
      const key = `${b.classId}__${b.sessionDate}`;
      const entry = map.get(key) ?? { bookedCount: 0, waitlistCount: 0, myBooking: null };
      if (b.status === 'booked') entry.bookedCount += 1;
      if (b.status === 'waitlisted') entry.waitlistCount += 1;
      if (b.memberId === viewerMemberId) entry.myBooking = b;
      map.set(key, entry);
    }
    return map;
  }, [weekBookings, viewerMemberId]);

  const dateKeyByDay = useMemo(() => {
    const map: Record<number, string> = {};
    weekDays.forEach((d) => {
      map[d.dayOfWeek] = d.dateKey;
    });
    return map;
  }, [weekDays]);

  // Apply role & user filters
  const filteredClasses = useMemo(() => {
    return classes.filter((cls) => {
      if (isCoach && cls.coachId !== viewerCoachId) return false;
      if (isTrainee && !cls.active) return false;
      if (!showArchived && !cls.active) return false;
      if (sportFilter !== 'all' && cls.sportId !== sportFilter) return false;
      if (!isCoach && coachFilter !== 'all' && cls.coachId !== coachFilter) return false;
      if (isTrainee && traineeScope === 'mine') {
        const sessionDate = dateKeyByDay[cls.dayOfWeek];
        const stats = bookingStatsBySession.get(`${cls.id}__${sessionDate}`);
        if (!stats?.myBooking) return false;
      }
      return true;
    });
  }, [
    classes,
    isCoach,
    isTrainee,
    showArchived,
    sportFilter,
    coachFilter,
    traineeScope,
    viewerCoachId,
    dateKeyByDay,
    bookingStatsBySession,
  ]);

  const classesByDay = useMemo(() => {
    const grouped: Record<number, GymClass[]> = {
      0: [],
      1: [],
      2: [],
      3: [],
      4: [],
      5: [],
      6: [],
    };
    filteredClasses.forEach((cls) => {
      if (grouped[cls.dayOfWeek]) {
        grouped[cls.dayOfWeek].push(cls);
      }
    });
    Object.values(grouped).forEach((list) =>
      list.sort((a, b) => a.startMinutes - b.startMinutes)
    );
    return grouped;
  }, [filteredClasses]);

  const summaryStats = useMemo(() => {
    const activeCount = filteredClasses.filter((c) => c.active).length;
    const totalMyBookings = isTrainee
      ? weekBookings.filter(
          (b) => b.memberId === viewerMemberId && (b.status === 'booked' || b.status === 'waitlisted')
        ).length
      : weekBookings.filter((b) => b.status === 'booked').length;
    const waitlistTotal = weekBookings.filter((b) => b.status === 'waitlisted').length;
    return { activeCount, totalMyBookings, waitlistTotal };
  }, [filteredClasses, weekBookings, isTrainee, viewerMemberId]);

  const handleToggleClassActive = async (cls: GymClass) => {
    setBusyClassId(cls.id);
    setError(null);
    setFeedback(null);
    try {
      const { queuedOffline } = await toggleGymClassActive(currentUser, cls, !cls.active);
      setFeedback(
        queuedOffline
          ? 'تم حفظ التعديل محلياً وسيُزامَن فور عودة الإنترنت.'
          : !cls.active
            ? `تمت استعادة حصة "${cls.title}" في الجدول.`
            : `تمت أرشفة حصة "${cls.title}" من الجدول.`
      );
      await loadScheduleData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الحصة.');
    } finally {
      setBusyClassId(null);
    }
  };

  const renderClassCard = (cls: GymClass, sessionDate: string, compact = false) => {
    const stats = bookingStatsBySession.get(`${cls.id}__${sessionDate}`);
    const bookedCount = isTrainee ? cls.bookedCount : stats?.bookedCount ?? 0;
    const waitlistCount = isTrainee ? cls.waitlistCount : stats?.waitlistCount ?? 0;
    const myBooking = stats?.myBooking ?? null;
    const seatsLeft = Math.max(0, cls.capacity - bookedCount);
    const isBusy = busyClassId === cls.id;

    return (
      <article
        key={cls.id}
        className={`rounded-xl border bg-[#0b0b0d] overflow-hidden transition-colors ${
          cls.active ? 'border-zinc-900 hover:border-zinc-700' : 'border-zinc-900/60 opacity-65'
        }`}
      >
        <div className="h-1 w-full" style={{ backgroundColor: cls.sportColor || '#C9A84C' }} />
        <div className={`${compact ? 'p-3 space-y-2' : 'p-4 space-y-2.5'}`}>
          {/* Title & Time */}
          <div className="space-y-1">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-bold text-white leading-snug break-words">
                {cls.title}
              </h3>
              {!cls.active && (
                <span className="text-[10px] font-bold text-zinc-500 shrink-0">مؤرشفة</span>
              )}
            </div>
            <p className="text-[11px] font-semibold text-[#C9A84C] inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3 h-3 shrink-0" />
              <span>
                {formatTime12Ar(cls.startTime)} — {formatTime12Ar(cls.endTime)}
              </span>
            </p>
          </div>

          {/* Metadata */}
          <div className="space-y-0.5 text-[11px] text-zinc-400">
            <p className="truncate">
              <span className="text-zinc-500">النشاط: </span>
              <span className="text-zinc-200">{cls.sportName}</span>
            </p>
            <p className="truncate">
              <span className="text-zinc-500">المدرب: </span>
              <span className="text-zinc-200">{cls.coachName}</span>
            </p>
            <p className="inline-flex items-center gap-1 truncate max-w-full">
              <MapPin className="w-3 h-3 text-zinc-500 shrink-0" />
              <span className="truncate">{cls.room}</span>
            </p>
          </div>

          {/* Capacity & Occupancy */}
          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
              <span className="text-zinc-400">
                {bookedCount} / {cls.capacity}
                {waitlistCount > 0 ? ` (+${waitlistCount} انتظار)` : ''}
              </span>
              <span className={seatsLeft === 0 ? 'text-[#e05252] font-bold' : 'text-emerald-400 font-semibold'}>
                {seatsLeft === 0 ? 'مكتملة' : `متاح ${seatsLeft}`}
              </span>
            </div>
            <div className="h-1 rounded-full bg-zinc-900 overflow-hidden">
              <div
                className={`h-full rounded-full ${seatsLeft === 0 ? 'bg-[#A52A2A]' : 'bg-[#C9A84C]'}`}
                style={{
                  width: `${Math.min(100, Math.round((bookedCount / Math.max(1, cls.capacity)) * 100))}%`,
                }}
              />
            </div>
          </div>

          {/* Trainee Own Booking Status */}
          {isTrainee && myBooking && (
            <p
              className={`text-[11px] font-bold ${
                myBooking.status === 'booked' ? 'text-emerald-400' : 'text-[#C9A84C]'
              }`}
            >
              {myBooking.status === 'booked'
                ? '✓ أنت محجوز ومؤكد في هذه الحصة'
                : `⏳ في قائمة الانتظار (#${myBooking.waitlistPosition})`}
            </p>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-900">
            <button
              type="button"
              onClick={() => setBookingModalTarget({ gymClass: cls, sessionDate })}
              className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer ${
                isTrainee && !myBooking
                  ? 'bg-[#C9A84C] text-black hover:bg-[#d8ba63]'
                  : 'border border-zinc-800 bg-black text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C]'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isTrainee
                  ? myBooking
                    ? 'إدارة حجزي'
                    : seatsLeft > 0
                      ? 'احجز'
                      : 'قائمة الانتظار'
                  : 'الحجوزات'}
              </span>
            </button>

            {isAdminOrStaff && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingClass(cls);
                    setModalInitialDay(cls.dayOfWeek);
                    setClassModalOpen(true);
                  }}
                  aria-label={`تعديل ${cls.title}`}
                  title="تعديل الحصة"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleToggleClassActive(cls)}
                  aria-label={cls.active ? `أرشفة ${cls.title}` : `استعادة ${cls.title}`}
                  title={cls.active ? 'أرشفة الحصة' : 'استعادة الحصة'}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer disabled:opacity-50"
                >
                  {cls.active ? <Archive className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                </button>
              </>
            )}
          </div>
        </div>
      </article>
    );
  };

  const activeMobileDayInfo =
    weekDays.find((d) => d.dayOfWeek === selectedMobileDay) ?? weekDays[0];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C9A84C]">
            توقيت القاهرة (السبت — الجمعة)
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            {isCoach ? 'جدول حصصي الأسبوعي' : 'الجدول الأسبوعي وحجز الحصص'}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            {isAdminOrStaff
              ? 'إدارة الحصص الأسبوعية، منع تعارض المدربين والقاعات، ومتابعة الحجوزات وقوائم الانتظار.'
              : isCoach
                ? 'عرض مواعيد حصصك الأسبوعية وقوائم المتدربين المحجوزين.'
                : `استعرض الحصص المتاحة واحجز مقعدك أو انضم لقائمة الانتظار (الإلغاء متاح قبل الحصة بـ ${cancelHoursCutoff} ساعة).`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadScheduleData()}
            aria-label="تحديث الجدول"
            className="min-h-[44px] min-w-[44px] px-3 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span className="hidden min-[380px]:inline">تحديث</span>
          </button>

          {isAdminOrStaff && (
            <button
              type="button"
              onClick={() => {
                setEditingClass(null);
                setModalInitialDay(selectedMobileDay);
                setClassModalOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة حصة</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback & Errors */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3.5 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="إغلاق الإشعار"
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Week Switcher & Quick Summary */}
      <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Week Navigation */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => Math.max(0, w - 1))}
              disabled={weekOffset === 0}
              aria-label="الأسبوع السابق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-zinc-800 bg-black text-zinc-300 hover:border-[#C9A84C] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <div className="px-3 py-1.5 rounded-lg border border-zinc-800 bg-black text-xs text-center min-w-0 flex-1 sm:flex-none">
              <p className="font-bold text-[#C9A84C]">
                {weekOffset === 0 ? 'الأسبوع الحالي' : weekOffset === 1 ? 'الأسبوع القادم' : `بعد ${weekOffset} أسابيع`}
              </p>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {weekDays[0]?.shortDateAr} — {weekDays[6]?.shortDateAr}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => Math.min(4, w + 1))}
              disabled={weekOffset >= 4}
              aria-label="الأسبوع القادم"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-zinc-800 bg-black text-zinc-300 hover:border-[#C9A84C] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          {/* Compact Inline Metrics */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400 tabular-nums">
            <span>
              الحصص: <strong className="text-white">{summaryStats.activeCount}</strong>
            </span>
            <span>
              {isTrainee ? 'حجوزاتي هذا الأسبوع: ' : 'الحجوزات المؤكدة: '}
              <strong className="text-[#C9A84C]">{summaryStats.totalMyBookings}</strong>
            </span>
            {!isTrainee && summaryStats.waitlistTotal > 0 && (
              <span>
                قائمة الانتظار: <strong className="text-white">{summaryStats.waitlistTotal}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Filters Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-zinc-900">
          {isTrainee && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setTraineeScope('all')}
                className={`min-h-[42px] rounded-lg border text-xs font-bold cursor-pointer ${
                  traineeScope === 'all'
                    ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                    : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                }`}
              >
                كل الحصص
              </button>
              <button
                type="button"
                onClick={() => setTraineeScope('mine')}
                className={`min-h-[42px] rounded-lg border text-xs font-bold cursor-pointer ${
                  traineeScope === 'mine'
                    ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                    : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                }`}
              >
                حصصي ({summaryStats.totalMyBookings})
              </button>
            </div>
          )}

          <select
            aria-label="تصفية حسب النشاط"
            value={sportFilter}
            onChange={(e) => setSportFilter(e.target.value)}
            className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none"
          >
            <option value="all">كل الأنشطة</option>
            {sports.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {!isCoach && (
            <select
              aria-label="تصفية حسب المدرب"
              value={coachFilter}
              onChange={(e) => setCoachFilter(e.target.value)}
              className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            >
              <option value="all">كل المدربين</option>
              {coachFilterOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}

          {isAdminOrStaff && (
            <label className="min-h-[42px] px-3 rounded-lg border border-zinc-800 bg-black inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="w-4 h-4 rounded border-zinc-700 accent-[#C9A84C]"
              />
              <span>إظهار الحصص المؤرشفة</span>
            </label>
          )}
        </div>
      </section>

      {/* Main Schedule Content */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-7 gap-3">
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="h-48 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* PHONE VIEW (< md): Day-by-Day Tabs + Vertical Agenda */}
          <div className="md:hidden space-y-4">
            <div
              role="tablist"
              aria-label="أيام الأسبوع"
              className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1"
            >
              {weekDays.map((day) => {
                const count = classesByDay[day.dayOfWeek]?.length ?? 0;
                const active = selectedMobileDay === day.dayOfWeek;
                return (
                  <button
                    key={day.dayOfWeek}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedMobileDay(day.dayOfWeek)}
                    className={`min-h-[54px] min-w-[70px] px-2.5 py-1.5 rounded-xl border shrink-0 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                        : day.isToday
                          ? 'border-[#C9A84C]/50 bg-[#0b0b0d] text-white'
                          : 'border-zinc-900 bg-[#0b0b0d] text-zinc-400'
                    }`}
                  >
                    <span className="text-xs font-extrabold">{day.labelAr}</span>
                    <span className={`text-[10px] tabular-nums ${active ? 'text-black/80 font-bold' : 'text-zinc-500'}`}>
                      {count} {count === 1 ? 'حصة' : 'حصص'}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeMobileDayInfo && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-extrabold text-white">
                      {activeMobileDayInfo.labelAr}
                    </h2>
                    <span className="text-xs text-zinc-400 tabular-nums">
                      {activeMobileDayInfo.shortDateAr}
                    </span>
                    {activeMobileDayInfo.isToday && (
                      <span className="text-[11px] font-bold text-[#C9A84C]">· اليوم</span>
                    )}
                  </div>
                  {isAdminOrStaff && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingClass(null);
                        setModalInitialDay(activeMobileDayInfo.dayOfWeek);
                        setClassModalOpen(true);
                      }}
                      className="text-xs font-bold text-[#C9A84C] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة</span>
                    </button>
                  )}
                </div>

                {(classesByDay[activeMobileDayInfo.dayOfWeek] ?? []).length === 0 ? (
                  <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center space-y-1.5">
                    <CalendarDays className="w-7 h-7 text-zinc-600 mx-auto" />
                    <p className="text-sm font-bold text-zinc-300">
                      لا توجد حصص يوم {activeMobileDayInfo.labelAr}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {isTrainee && traineeScope === 'mine'
                        ? 'ليس لديك حجوزات في هذا اليوم.'
                        : 'جرّب اختيار يوم آخر أو إزالة أحد الفلاتر.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {(classesByDay[activeMobileDayInfo.dayOfWeek] ?? []).map((cls) =>
                      renderClassCard(cls, activeMobileDayInfo.dateKey, false)
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* TABLET & DESKTOP VIEW (md+): Adaptive 7-Day Sat–Fri Week Grid */}
          <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3 items-start">
            {weekDays.map((day) => {
              const dayClasses = classesByDay[day.dayOfWeek] ?? [];
              return (
                <section
                  key={day.dayOfWeek}
                  className={`rounded-xl border bg-[#070709] flex flex-col min-h-[260px] ${
                    day.isToday ? 'border-[#C9A84C]/60' : 'border-zinc-900'
                  }`}
                >
                  <header
                    className={`px-3 py-2.5 border-b flex items-center justify-between gap-2 ${
                      day.isToday
                        ? 'border-[#C9A84C]/40 bg-[#C9A84C]/10'
                        : 'border-zinc-900 bg-[#0b0b0d]'
                    } rounded-t-xl`}
                  >
                    <div className="min-w-0">
                      <p className={`text-xs font-extrabold ${day.isToday ? 'text-[#C9A84C]' : 'text-white'}`}>
                        {day.labelAr}
                        {day.isToday ? ' · اليوم' : ''}
                      </p>
                      <p className="text-[11px] text-zinc-400 tabular-nums">{day.shortDateAr}</p>
                    </div>
                    {isAdminOrStaff && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingClass(null);
                          setModalInitialDay(day.dayOfWeek);
                          setClassModalOpen(true);
                        }}
                        aria-label={`إضافة حصة يوم ${day.labelAr}`}
                        title={`إضافة حصة يوم ${day.labelAr}`}
                        className="w-7 h-7 rounded-lg border border-zinc-800 text-zinc-400 hover:border-[#C9A84C] hover:text-[#C9A84C] flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </header>

                  <div className="p-2.5 space-y-2.5 flex-1">
                    {dayClasses.length === 0 ? (
                      <p className="text-[11px] text-zinc-600 text-center py-8">
                        لا توجد حصص
                      </p>
                    ) : (
                      dayClasses.map((cls) => renderClassCard(cls, day.dateKey, true))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {/* Class Create / Edit Modal (Admin & Staff) */}
      {classModalOpen && isAdminOrStaff && (
        <ClassModal
          actorProfile={currentUser}
          editingClass={editingClass}
          existingClasses={classes}
          initialDayOfWeek={modalInitialDay}
          onClose={() => {
            setClassModalOpen(false);
            setEditingClass(null);
          }}
          onSaved={(queuedOffline) => {
            setClassModalOpen(false);
            setEditingClass(null);
            setFeedback(
              queuedOffline
                ? 'تم حفظ الحصة محلياً وستُزامَن فور عودة الإنترنت.'
                : 'تم حفظ الحصة في الجدول الأسبوعي بنجاح.'
            );
            void loadScheduleData();
            onDataChanged?.();
          }}
        />
      )}

      {/* Class Bookings & Waitlist Modal */}
      {bookingModalTarget && (
        <ClassBookingsModal
          currentUser={currentUser}
          gymClass={bookingModalTarget.gymClass}
          sessionDate={bookingModalTarget.sessionDate}
          cancelHoursCutoff={cancelHoursCutoff}
          onClose={() => setBookingModalTarget(null)}
          onChanged={() => {
            void loadScheduleData();
            onDataChanged?.();
          }}
        />
      )}
    </div>
  );
};
