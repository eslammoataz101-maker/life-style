import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  MapPin,
  Search,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { listMembersPaginated, searchMembersGlobal } from '../services/membersService';
import {
  bookClassSession,
  cancelClassBooking,
  formatTime12Ar,
  getHoursUntilSessionCairo,
  listBookingsForClassSession,
  markClassBookingAttendanceByCoachOrStaff,
  promoteWaitlistedBooking,
} from '../services/scheduleService';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import {
  CLASS_VALIDATION_LIMITS,
  WEEKDAY_LABEL_MAP,
  type ClassBooking,
  type GymClass,
  type MemberProfile,
} from '../types/gym';

interface ClassBookingsModalProps {
  currentUser: UserAccount;
  gymClass: GymClass;
  sessionDate: string;
  cancelHoursCutoff: number;
  onClose: () => void;
  onChanged: () => void;
}

export const ClassBookingsModal: React.FC<ClassBookingsModalProps> = ({
  currentUser,
  gymClass,
  sessionDate,
  cancelHoursCutoff,
  onClose,
  onChanged,
}) => {
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const myCoachId = getCoachIdForUser(currentUser);
  const myMemberId = getMemberIdForUser(currentUser);
  const isOwningCoach = currentUser.role === 'coach' && gymClass.coachId === myCoachId;
  const canMarkAttendance = isAdminOrStaff || isOwningCoach;
  const isTrainee = currentUser.role === 'trainee';

  const [bookings, setBookings] = useState<ClassBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Admin/Staff member booking picker
  const [memberSearch, setMemberSearch] = useState('');
  const [memberOptions, setMemberOptions] = useState<MemberProfile[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [bookingMemberBusy, setBookingMemberBusy] = useState(false);

  // Inline cancel confirmation state
  const [cancellingBooking, setCancellingBooking] = useState<ClassBooking | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const loadBookings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listBookingsForClassSession(currentUser, gymClass.id, sessionDate);
      setBookings(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل قائمة الحجوزات.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, gymClass.id, sessionDate]);

  useEffect(() => {
    void loadBookings();
  }, [loadBookings]);

  // Load initial/searched members for Admin/Staff booking picker
  useEffect(() => {
    if (!isAdminOrStaff) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setSearchingMembers(true);
      try {
        const trimmed = memberSearch.trim();
        const items = trimmed
          ? await searchMembersGlobal(currentUser, trimmed)
          : (await listMembersPaginated(currentUser, { pageSize: 20 })).items;
        if (active) setMemberOptions(items.filter((m) => m.active));
      } catch {
        if (active) setMemberOptions([]);
      } finally {
        if (active) setSearchingMembers(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isAdminOrStaff, memberSearch, currentUser]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const { bookedList, attendedList, noShowList, waitlistedList, cancelledList, myActiveBooking } =
    useMemo(() => {
      const booked = bookings.filter((b) => b.status === 'booked');
      const attended = bookings.filter((b) => b.status === 'attended');
      const noShow = bookings.filter((b) => b.status === 'no_show');
      const waitlisted = bookings
        .filter((b) => b.status === 'waitlisted')
        .sort((a, b) => a.waitlistPosition - b.waitlistPosition);
      const cancelled = bookings.filter((b) => b.status === 'cancelled');
      const own = bookings.find(
        (b) => b.memberId === myMemberId && (b.status === 'booked' || b.status === 'waitlisted')
      );
      return {
        bookedList: booked,
        attendedList: attended,
        noShowList: noShow,
        waitlistedList: waitlisted,
        cancelledList: cancelled,
        myActiveBooking: own ?? null,
      };
    }, [bookings, myMemberId]);

  const liveBookedCount =
    isAdminOrStaff || isOwningCoach
      ? bookedList.length + attendedList.length + noShowList.length
      : gymClass.bookedCount;
  const liveWaitlistCount =
    isAdminOrStaff || isOwningCoach ? waitlistedList.length : gymClass.waitlistCount;
  const seatsLeft = Math.max(0, gymClass.capacity - liveBookedCount);
  const hoursUntilStart = getHoursUntilSessionCairo(sessionDate, gymClass.startTime);
  const traineeWithinCancelCutoff =
    isTrainee && cancelHoursCutoff > 0 && hoursUntilStart < cancelHoursCutoff;

  const handleBookSelf = async () => {
    setError(null);
    setFeedback(null);
    setBookingMemberBusy(true);
    try {
      const res = await bookClassSession(currentUser, gymClass, sessionDate);
      setFeedback(
        res.status === 'booked'
          ? res.queuedOffline
            ? 'تم تسجيل حجزك محلياً وسيُزامَن فور عودة الإنترنت.'
            : 'تم تأكيد حجزك في الحصة بنجاح!'
          : `الحصة مكتملة، تم تسجيلك في قائمة الانتظار (الترتيب #${res.waitlistPosition}).`
      );
      await loadBookings();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إتمام الحجز.');
    } finally {
      setBookingMemberBusy(false);
    }
  };

  const handleBookSelectedMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = memberOptions.find((m) => m.id === selectedMemberId);
    if (!chosen) {
      setError('يرجى اختيار العضو المراد الحجز له.');
      return;
    }
    setError(null);
    setFeedback(null);
    setBookingMemberBusy(true);
    try {
      const res = await bookClassSession(currentUser, gymClass, sessionDate, {
        id: chosen.id,
        fullName: chosen.fullName,
      });
      setSelectedMemberId('');
      setFeedback(
        res.status === 'booked'
          ? `تم تأكيد حجز "${chosen.fullName}" في الحصة.`
          : `الحصة مكتملة، تم تسجيل "${chosen.fullName}" في قائمة الانتظار (#${res.waitlistPosition}).`
      );
      await loadBookings();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إتمام الحجز للعضو.');
    } finally {
      setBookingMemberBusy(false);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancellingBooking) return;
    setError(null);
    setFeedback(null);
    setActionBusyId(cancellingBooking.id);
    try {
      const res = await cancelClassBooking(
        currentUser,
        gymClass,
        cancellingBooking,
        cancelReason,
        cancelHoursCutoff
      );
      setCancellingBooking(null);
      setCancelReason('');
      setFeedback(
        res.promotedMemberName
          ? `تم إلغاء الحجز وترقية "${res.promotedMemberName}" تلقائياً من قائمة الانتظار إلى حجز مؤكد.`
          : 'تم إلغاء الحجز بنجاح.'
      );
      await loadBookings();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إلغاء الحجز.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handlePromote = async (booking: ClassBooking) => {
    setError(null);
    setFeedback(null);
    setActionBusyId(booking.id);
    try {
      await promoteWaitlistedBooking(currentUser, gymClass, booking);
      setFeedback(`تمت ترقية "${booking.memberName}" إلى حجز مؤكد.`);
      await loadBookings();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر ترقية الحجز.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleMarkAttendance = async (
    booking: ClassBooking,
    nextStatus: 'attended' | 'no_show'
  ) => {
    setError(null);
    setFeedback(null);
    setActionBusyId(booking.id);
    try {
      await markClassBookingAttendanceByCoachOrStaff(currentUser, gymClass, booking, nextStatus);
      setFeedback(
        nextStatus === 'attended'
          ? `تم تسجيل حضور "${booking.memberName}" في الحصة.`
          : `تم تسجيل تغيب "${booking.memberName}" عن الحصة.`
      );
      await loadBookings();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الحضور.');
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="class-bookings-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-8">
        <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: gymClass.sportColor || '#C9A84C' }}
                />
                <h2 id="class-bookings-modal-title" className="text-base sm:text-lg font-extrabold text-white truncate">
                  {gymClass.title}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="w-3.5 h-3.5 text-[#C9A84C]" />
                  {WEEKDAY_LABEL_MAP[gymClass.dayOfWeek]} · <span className="tabular-nums">{sessionDate}</span>
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                  {formatTime12Ar(gymClass.startTime)} — {formatTime12Ar(gymClass.endTime)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-zinc-500" />
                  {gymClass.room}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                النشاط: <strong className="text-zinc-200">{gymClass.sportName}</strong> · المدرب:{' '}
                <strong className="text-zinc-200">{gymClass.coachName}</strong>
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق النافذة"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-5">
            {/* Capacity Bar */}
            <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-zinc-300 font-semibold inline-flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#C9A84C]" />
                  <span>
                    المحجوز: <strong className="text-white tabular-nums">{liveBookedCount}</strong> /{' '}
                    <span className="tabular-nums">{gymClass.capacity}</span>
                  </span>
                </span>
                <span className="tabular-nums">
                  {seatsLeft > 0 ? (
                    <span className="text-emerald-400 font-bold">متاح {seatsLeft} مقعد</span>
                  ) : (
                    <span className="text-[#C9A84C] font-bold">
                      مكتملة{liveWaitlistCount > 0 ? ` · قائمة الانتظار: ${liveWaitlistCount}` : ''}
                    </span>
                  )}
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    seatsLeft === 0 ? 'bg-[#A52A2A]' : 'bg-[#C9A84C]'
                  }`}
                  style={{
                    width: `${Math.min(100, Math.round((liveBookedCount / Math.max(1, gymClass.capacity)) * 100))}%`,
                  }}
                />
              </div>
              {gymClass.notes && (
                <p className="text-[11px] text-zinc-400 pt-1">ملاحظة الحصة: {gymClass.notes}</p>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {feedback && (
              <div className="rounded-lg border border-emerald-800/60 bg-emerald-950/30 p-3.5 text-xs text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{feedback}</span>
              </div>
            )}

            {/* Inline Cancel Confirmation Drawer */}
            {cancellingBooking && (
              <form
                onSubmit={handleConfirmCancel}
                className="rounded-xl border border-[#A52A2A]/60 bg-[#A52A2A]/10 p-4 space-y-3"
              >
                <p className="text-xs font-bold text-white">
                  تأكيد إلغاء حجز: {cancellingBooking.memberName}
                </p>
                {isAdminOrStaff &&
                  cancellingBooking.status === 'booked' &&
                  waitlistedList.length > 0 && (
                    <p className="text-[11px] text-[#C9A84C]">
                      سيتم تلقائياً ترقية "{waitlistedList[0].memberName}" من قائمة الانتظار إلى هذا المقعد.
                    </p>
                  )}
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  maxLength={CLASS_VALIDATION_LIMITS.cancelReasonMax}
                  placeholder="سبب الإلغاء (اختياري)"
                  className="w-full min-h-[40px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCancellingBooking(null);
                      setCancelReason('');
                    }}
                    className="min-h-[38px] px-3 rounded-lg border border-zinc-800 text-xs text-zinc-300 hover:text-white cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="submit"
                    disabled={actionBusyId === cancellingBooking.id}
                    className="min-h-[38px] px-4 rounded-lg bg-[#A52A2A] text-white font-bold text-xs hover:bg-[#b83232] disabled:opacity-50 cursor-pointer"
                  >
                    {actionBusyId === cancellingBooking.id ? 'جارٍ الإلغاء...' : 'تأكيد الإلغاء'}
                  </button>
                </div>
              </form>
            )}

            {/* Trainee Self-Booking Controls */}
            {isTrainee && (
              <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3">
                {myActiveBooking ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold text-white">
                        {myActiveBooking.status === 'booked'
                          ? 'أنت مسجّل ومؤكد في هذه الحصة'
                          : `أنت في قائمة الانتظار (ترتيبك #${myActiveBooking.waitlistPosition})`}
                      </p>
                      <span
                        className={`text-xs font-bold ${
                          myActiveBooking.status === 'booked' ? 'text-emerald-400' : 'text-[#C9A84C]'
                        }`}
                      >
                        {myActiveBooking.status === 'booked' ? 'حجز مؤكد' : 'قائمة انتظار'}
                      </span>
                    </div>

                    {traineeWithinCancelCutoff ? (
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {hoursUntilStart <= 0
                          ? 'بدأ موعد الحصة بالفعل ولا يمكن إلغاء الحجز.'
                          : `سياسة النادي تمنع الإلغاء قبل الحصة بأقل من ${cancelHoursCutoff} ساعة. يرجى التواصل مع الاستقبال.`}
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCancellingBooking(myActiveBooking)}
                        className="min-h-[42px] px-4 rounded-lg border border-[#A52A2A]/70 text-[#e05252] hover:bg-[#A52A2A]/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>إلغاء حجزي</span>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      {seatsLeft > 0
                        ? `يمكنك حجز مقعدك الآن في هذه الحصة. سياسة الإلغاء المجاني حتى ${cancelHoursCutoff} ساعة قبل الموعد.`
                        : 'الحصة مكتملة حالياً، يمكنك الانضمام لقائمة الانتظار ليتم إشعارك وترقيتك عند توفر مقعد.'}
                    </p>
                    <button
                      type="button"
                      disabled={bookingMemberBusy || hoursUntilStart < -0.5}
                      onClick={() => void handleBookSelf()}
                      className="w-full sm:w-auto min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>
                        {bookingMemberBusy
                          ? 'جارٍ التسجيل...'
                          : seatsLeft > 0
                            ? 'احجز مقعدي الآن'
                            : 'انضم لقائمة الانتظار'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Admin / Staff: Book Any Member */}
            {isAdminOrStaff && (
              <form
                onSubmit={handleBookSelectedMember}
                className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3"
              >
                <p className="text-xs font-bold text-[#C9A84C]">
                  حجز عضو في هذه الحصة ({seatsLeft > 0 ? 'مقعد مؤكد' : 'سيُضاف لقائمة الانتظار'})
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-5 relative">
                    <Search className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="ابحث عن عضو بالاسم أو الهاتف..."
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-9 pl-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <select
                      aria-label="اختر العضو"
                      value={selectedMemberId}
                      onChange={(e) => setSelectedMemberId(e.target.value)}
                      required
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
                    >
                      <option value="">
                        {searchingMembers ? 'جارٍ البحث...' : '— اختر العضو —'}
                      </option>
                      {memberOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} ({m.phone})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={bookingMemberBusy || !selectedMemberId}
                      className="w-full min-h-[42px] px-3 rounded-lg bg-[#C9A84C] text-black font-bold text-xs hover:bg-[#d8ba63] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{seatsLeft > 0 ? 'حجز' : 'انتظار'}</span>
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Roster (Admin / Staff / Coach) */}
            {!isTrainee && (
              <div className="space-y-4">
                {loading ? (
                  <div className="space-y-2">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-12 rounded-lg bg-zinc-900 animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <>
                    {/* Attended List */}
                    {attendedList.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold text-emerald-400">
                          حضروا الحصة ({attendedList.length})
                        </h3>
                        <div className="rounded-xl border border-emerald-500/25 bg-black divide-y divide-zinc-900">
                          {attendedList.map((b, idx) => (
                            <div
                              key={b.id}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-xs font-bold text-emerald-500 tabular-nums w-5">
                                  {idx + 1}.
                                </span>
                                <span className="text-sm font-semibold text-white truncate">
                                  {b.memberName}
                                </span>
                              </div>
                              <span className="text-[11px] font-bold text-emerald-400 shrink-0">
                                حضر ✓
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Confirmed List awaiting check-in / coach roll call */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold text-[#C9A84C]">
                        الحجوزات المؤكدة بانتظار التحضير ({bookedList.length})
                      </h3>
                      {bookedList.length === 0 ? (
                        <p className="text-xs text-zinc-500 rounded-lg border border-zinc-900 bg-black p-3">
                          {attendedList.length > 0 || noShowList.length > 0
                            ? 'تم استكمال تحضير جميع الحجوزات المؤكدة لهذا الموعد.'
                            : 'لا توجد حجوزات مؤكدة لهذا الموعد بعد.'}
                        </p>
                      ) : (
                        <div className="rounded-xl border border-zinc-900 bg-black divide-y divide-zinc-900">
                          {bookedList.map((b, idx) => (
                            <div
                              key={b.id}
                              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-xs font-bold text-zinc-500 tabular-nums w-5">
                                  {idx + 1}.
                                </span>
                                <span className="text-sm font-semibold text-white truncate">
                                  {b.memberName}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {canMarkAttendance && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={actionBusyId === b.id}
                                      onClick={() => void handleMarkAttendance(b, 'attended')}
                                      className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
                                    >
                                      حضر ✓
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusyId === b.id}
                                      onClick={() => void handleMarkAttendance(b, 'no_show')}
                                      className="min-h-[34px] px-2.5 rounded-lg bg-[#A52A2A]/15 border border-[#A52A2A]/40 text-[11px] font-bold text-red-300 hover:bg-[#A52A2A]/25 disabled:opacity-50 cursor-pointer"
                                    >
                                      تغيب ✕
                                    </button>
                                  </>
                                )}
                                {isAdminOrStaff && (
                                  <button
                                    type="button"
                                    onClick={() => setCancellingBooking(b)}
                                    className="min-h-[34px] px-2.5 rounded-lg border border-zinc-800 text-[11px] font-semibold text-zinc-400 hover:border-[#A52A2A] hover:text-[#e05252] cursor-pointer"
                                  >
                                    إلغاء
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* No-show List */}
                    {noShowList.length > 0 && (
                      <div className="space-y-1.5">
                        <h3 className="text-xs font-semibold text-[#e05252]">
                          لم يحضر / تغيب ({noShowList.length})
                        </h3>
                        <div className="rounded-lg border border-[#A52A2A]/30 bg-black/60 divide-y divide-zinc-900">
                          {noShowList.map((b) => (
                            <div
                              key={b.id}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs text-zinc-300"
                            >
                              <span>{b.memberName}</span>
                              <span className="text-[11px] text-[#e05252]">تغيب</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Waitlist */}
                    {waitlistedList.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold text-[#C9A84C]">
                          قائمة الانتظار ({waitlistedList.length})
                        </h3>
                        <div className="rounded-xl border border-[#C9A84C]/30 bg-black divide-y divide-zinc-900">
                          {waitlistedList.map((b) => (
                            <div
                              key={b.id}
                              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-xs font-bold text-[#C9A84C] tabular-nums">
                                  #{b.waitlistPosition}
                                </span>
                                <span className="text-sm font-semibold text-white truncate">
                                  {b.memberName}
                                </span>
                              </div>
                              {isAdminOrStaff && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {seatsLeft > 0 && (
                                    <button
                                      type="button"
                                      disabled={actionBusyId === b.id}
                                      onClick={() => void handlePromote(b)}
                                      className="min-h-[34px] px-2.5 rounded-lg bg-[#C9A84C] text-black font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <ArrowUpCircle className="w-3.5 h-3.5" />
                                      <span>ترقية</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setCancellingBooking(b)}
                                    className="min-h-[34px] px-2.5 rounded-lg border border-zinc-800 text-[11px] font-semibold text-zinc-400 hover:border-[#A52A2A] hover:text-[#e05252] cursor-pointer"
                                  >
                                    إلغاء
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Cancelled history */}
                    {cancelledList.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <h3 className="text-xs font-semibold text-zinc-500">
                          ملغاة ({cancelledList.length})
                        </h3>
                        <div className="rounded-lg border border-zinc-900 bg-black/60 divide-y divide-zinc-900">
                          {cancelledList.map((b) => (
                            <div
                              key={b.id}
                              className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500"
                            >
                              <span className="line-through">{b.memberName}</span>
                              {b.cancelReason && <span className="text-[11px]">{b.cancelReason}</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
