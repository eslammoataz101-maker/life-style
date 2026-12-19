import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  Clock,
  Dumbbell,
  MapPin,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { listCoachesForSelection } from '../services/authService';
import { listCoachesPaginated } from '../services/coachesService';
import {
  createGymClass,
  detectScheduleConflicts,
  formatTime12Ar,
  parseTimeToMinutes,
  updateGymClass,
} from '../services/scheduleService';
import { listSportsForSelection } from '../services/sportsService';
import { getCoachIdForUser, type UserAccount } from '../types/auth';
import {
  CLASS_VALIDATION_LIMITS,
  WEEKDAY_OPTIONS,
  type GymClass,
  type SportActivity,
} from '../types/gym';
import { parseLocalizedInt, translateFirebaseAuthError } from '../utils/validation';

interface CoachOption {
  id: string;
  fullName: string;
  sportIds: string[];
}

interface ClassModalProps {
  actorProfile: UserAccount;
  editingClass: GymClass | null;
  existingClasses: GymClass[];
  initialDayOfWeek?: number;
  onClose: () => void;
  onSaved: (queuedOffline: boolean) => void;
}

const ROOM_PRESETS = [
  'الصالة الرئيسية',
  'استوديو اللياقة',
  'حلبة الملاكمة والفنون القتالية',
  'صالة الكارديو',
  'المسبح',
  'قاعة الزومبا',
];

export const ClassModal: React.FC<ClassModalProps> = ({
  actorProfile,
  editingClass,
  existingClasses,
  initialDayOfWeek = 0,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(editingClass);

  const [sports, setSports] = useState<SportActivity[]>([]);
  const [coaches, setCoaches] = useState<CoachOption[]>([]);
  const [loadingPickers, setLoadingPickers] = useState(true);

  const [title, setTitle] = useState(editingClass?.title ?? '');
  const [sportId, setSportId] = useState(editingClass?.sportId ?? '');
  const [coachId, setCoachId] = useState(editingClass?.coachId ?? '');
  const [room, setRoom] = useState(editingClass?.room ?? '');
  const [dayOfWeek, setDayOfWeek] = useState<number>(
    editingClass?.dayOfWeek ?? initialDayOfWeek
  );
  const [startTime, setStartTime] = useState(editingClass?.startTime ?? '18:00');
  const [endTime, setEndTime] = useState(editingClass?.endTime ?? '19:00');
  const [capacityRaw, setCapacityRaw] = useState(
    String(editingClass?.capacity ?? 15)
  );
  const [recurringWeekly, setRecurringWeekly] = useState(
    editingClass?.recurringWeekly ?? true
  );
  const [active, setActive] = useState(editingClass?.active ?? true);
  const [notes, setNotes] = useState(editingClass?.notes ?? '');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const loadPickers = async () => {
      try {
        const [sportList, coachProfilesRes, coachUsers] = await Promise.all([
          listSportsForSelection(actorProfile, false),
          listCoachesPaginated(actorProfile, { statusFilter: 'active', pageSize: 100 }),
          listCoachesForSelection(),
        ]);
        if (!mounted) return;
        setSports(sportList);

        // Merge /coaches profiles with active /users role=='coach' so every coach is selectable
        const coachMap = new Map<string, CoachOption>();
        coachProfilesRes.items.forEach((cp) => {
          coachMap.set(cp.id, {
            id: cp.id,
            fullName: cp.fullName,
            sportIds: cp.sportIds,
          });
        });
        coachUsers.forEach((cu) => {
          const coachEntityId = getCoachIdForUser(cu);
          if (!coachMap.has(coachEntityId)) {
            coachMap.set(coachEntityId, {
              id: coachEntityId,
              fullName: cu.fullName,
              sportIds: [],
            });
          }
        });
        // Preserve existing coach when editing if archived
        if (editingClass && !coachMap.has(editingClass.coachId)) {
          coachMap.set(editingClass.coachId, {
            id: editingClass.coachId,
            fullName: editingClass.coachName,
            sportIds: [],
          });
        }

        const merged = Array.from(coachMap.values()).sort((a, b) =>
          a.fullName.localeCompare(b.fullName, 'ar')
        );
        setCoaches(merged);

        if (!isEdit) {
          const activeSports = sportList.filter((s) => s.active);
          if (!sportId && activeSports.length > 0) {
            const first = activeSports[0];
            setSportId(first.id);
            setCapacityRaw(String(Math.min(first.maxCapacity, 30)));
          }
          if (!coachId && merged.length > 0) {
            setCoachId(merged[0].id);
          }
        }
      } catch {
        if (mounted) {
          setSports([]);
          setCoaches([]);
        }
      } finally {
        if (mounted) setLoadingPickers(false);
      }
    };

    void loadPickers();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorProfile, isEdit]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSportChange = (nextSportId: string) => {
    setSportId(nextSportId);
    const selected = sports.find((s) => s.id === nextSportId);
    if (!selected) return;
    if (!isEdit) {
      if (!title.trim()) {
        setTitle(`حصة ${selected.name}`);
      }
      setCapacityRaw(String(Math.min(selected.maxCapacity, 50)));
      if (selected.defaultCoachIds.length > 0) {
        const defaultCoach = coaches.find((c) => selected.defaultCoachIds.includes(c.id));
        if (defaultCoach) setCoachId(defaultCoach.id);
      }
    }
  };

  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);
  const durationMinutes =
    !Number.isNaN(startMinutes) && !Number.isNaN(endMinutes) && endMinutes > startMinutes
      ? endMinutes - startMinutes
      : 0;

  // Live coach & room conflict detection
  const liveConflicts = useMemo(() => {
    if (!active || !coachId || !room.trim() || durationMinutes <= 0) return [];
    return detectScheduleConflicts(
      {
        dayOfWeek,
        startMinutes,
        endMinutes,
        coachId,
        room: room.trim(),
        active,
      },
      existingClasses,
      editingClass?.id
    );
  }, [active, coachId, room, dayOfWeek, startMinutes, endMinutes, durationMinutes, existingClasses, editingClass]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const selectedSport = sports.find((s) => s.id === sportId);
    if (!selectedSport) {
      setError('يرجى اختيار النشاط الرياضي.');
      return;
    }
    const selectedCoach = coaches.find((c) => c.id === coachId);
    if (!selectedCoach) {
      setError('يرجى اختيار المدرب المسؤول عن الحصة.');
      return;
    }

    const capacity = parseLocalizedInt(capacityRaw);
    if (
      Number.isNaN(capacity) ||
      capacity < CLASS_VALIDATION_LIMITS.capacityMin ||
      capacity > CLASS_VALIDATION_LIMITS.capacityMax
    ) {
      setError('السعة القصوى يجب أن تكون رقماً بين 1 و200.');
      return;
    }

    if (liveConflicts.length > 0) {
      setError(liveConflicts[0].message);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title,
        sport: selectedSport,
        coachId: selectedCoach.id,
        coachName: selectedCoach.fullName,
        room,
        dayOfWeek,
        startTime,
        endTime,
        capacity,
        recurringWeekly,
        active,
        notes,
      };
      if (isEdit && editingClass) {
        const res = await updateGymClass(actorProfile, editingClass, payload);
        onSaved(res.queuedOffline);
      } else {
        const res = await createGymClass(actorProfile, payload);
        onSaved(res.queuedOffline);
      }
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="class-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-8">
        <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="min-w-0">
              <h2 id="class-modal-title" className="text-base sm:text-lg font-extrabold text-white truncate">
                {isEdit ? `تعديل الحصة: ${editingClass?.title}` : 'إضافة حصة في الجدول الأسبوعي'}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                يتحقق النظام تلقائياً من عدم تعارض موعد المدرب أو القاعة قبل الحفظ.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="إغلاق النافذة"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start gap-2.5 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Live Conflict Blocking Alert */}
            {liveConflicts.length > 0 && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/20 p-3.5 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[#ff7b7b]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>تم اكتشاف تعارض في الموعد (يُمنع الحفظ قبل حله)</span>
                </div>
                <ul className="space-y-1 text-xs text-red-100 list-disc list-inside">
                  {liveConflicts.map((c, idx) => (
                    <li key={`${c.type}-${idx}`}>{c.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {loadingPickers ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-12 rounded-lg bg-zinc-900 animate-pulse" />
                ))}
              </div>
            ) : sports.length === 0 ? (
              <div className="rounded-lg border border-zinc-800 bg-black p-4 text-xs text-zinc-400 leading-relaxed">
                يرجى إضافة نشاط رياضي واحد على الأقل من تبويب "الأنشطة" قبل إنشاء حصة في الجدول الأسبوعي.
              </div>
            ) : (
              <>
                {/* Sport & Title */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="cls-sport" className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                      <Dumbbell className="w-3.5 h-3.5 text-[#C9A84C]" />
                      <span>النشاط الرياضي *</span>
                    </label>
                    <select
                      id="cls-sport"
                      value={sportId}
                      onChange={(e) => handleSportChange(e.target.value)}
                      required
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                    >
                      <option value="">— اختر النشاط —</option>
                      {sports.map((s) => {
                        if (!s.active && s.id !== sportId) return null;
                        return (
                          <option key={s.id} value={s.id}>
                            {s.name} {!s.active ? '(مؤرشف)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="cls-title" className="block text-xs font-semibold text-zinc-300">
                      اسم / عنوان الحصة *
                    </label>
                    <input
                      id="cls-title"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="مثال: ملاكمة للمبتدئين"
                      required
                      minLength={CLASS_VALIDATION_LIMITS.titleMin}
                      maxLength={CLASS_VALIDATION_LIMITS.titleMax}
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Coach & Capacity */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2 space-y-1.5">
                    <label htmlFor="cls-coach" className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-[#C9A84C]" />
                      <span>المدرب المسؤول *</span>
                    </label>
                    {coaches.length === 0 ? (
                      <p className="text-xs text-[#e05252] rounded-lg border border-[#A52A2A]/50 bg-black p-3">
                        لا يوجد مدربون نشطون بعد. أضف مدرباً من قسم "المدربون" أو "الحسابات".
                      </p>
                    ) : (
                      <select
                        id="cls-coach"
                        value={coachId}
                        onChange={(e) => setCoachId(e.target.value)}
                        required
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                      >
                        <option value="">— اختر المدرب —</option>
                        {coaches.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.fullName}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="cls-capacity" className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#C9A84C]" />
                      <span>السعة القصوى *</span>
                    </label>
                    <input
                      id="cls-capacity"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={capacityRaw}
                      onChange={(e) => setCapacityRaw(e.target.value)}
                      required
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Room / Area */}
                <div className="space-y-1.5">
                  <label htmlFor="cls-room" className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#C9A84C]" />
                    <span>القاعة / منطقة التدريب *</span>
                  </label>
                  <input
                    id="cls-room"
                    type="text"
                    value={room}
                    onChange={(e) => setRoom(e.target.value)}
                    placeholder="مثال: استوديو اللياقة"
                    required
                    maxLength={CLASS_VALIDATION_LIMITS.roomMax}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ROOM_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRoom(preset)}
                        className="min-h-[30px] px-2.5 rounded-md border border-zinc-800 bg-black text-[11px] text-zinc-400 hover:border-[#C9A84C]/60 hover:text-[#C9A84C] cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Day & Time (Sat–Fri, Africa/Cairo) */}
                <div className="space-y-3">
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                      <CalendarDays className="w-3.5 h-3.5 text-[#C9A84C]" />
                      <span>اليوم (الأسبوع يبدأ من السبت) *</span>
                    </label>
                    <div className="grid grid-cols-3 min-[380px]:grid-cols-4 sm:grid-cols-7 gap-2">
                      {WEEKDAY_OPTIONS.map((opt) => {
                        const selected = dayOfWeek === opt.day;
                        return (
                          <button
                            key={opt.day}
                            type="button"
                            onClick={() => setDayOfWeek(opt.day)}
                            aria-pressed={selected}
                            className={`min-h-[42px] px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                                : 'border-zinc-800 bg-black text-zinc-400 hover:text-white hover:border-zinc-700'
                            }`}
                          >
                            {opt.labelAr}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 min-[340px]:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="cls-start" className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                        <span>وقت البداية *</span>
                      </label>
                      <input
                        id="cls-start"
                        type="time"
                        dir="ltr"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        required
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="cls-end" className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                        <span>وقت النهاية *</span>
                      </label>
                      <input
                        id="cls-end"
                        type="time"
                        dir="ltr"
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                        required
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>
                  </div>

                  {durationMinutes > 0 && (
                    <p className="text-xs text-zinc-400 tabular-nums">
                      التوقيت المعروض: <strong className="text-[#C9A84C]">{formatTime12Ar(startTime)} — {formatTime12Ar(endTime)}</strong> · المدة: {durationMinutes} دقيقة
                    </p>
                  )}
                </div>

                {/* Notes & Flags */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label htmlFor="cls-notes" className="block text-xs font-semibold text-zinc-300">
                      ملاحظات للحصة (اختياري)
                    </label>
                    <input
                      id="cls-notes"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      maxLength={CLASS_VALIDATION_LIMITS.notesMax}
                      placeholder="مثال: إحضار قفازات الملاكمة ورباط اليد"
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none min-h-[38px]">
                      <input
                        type="checkbox"
                        checked={recurringWeekly}
                        onChange={(e) => setRecurringWeekly(e.target.checked)}
                        className="w-4 h-4 rounded border-zinc-700 accent-[#C9A84C]"
                      />
                      <span>تتكرر أسبوعياً</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none min-h-[38px]">
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={(e) => setActive(e.target.checked)}
                        className="w-4 h-4 rounded border-zinc-700 accent-[#C9A84C]"
                      />
                      <span>الحصة نشطة ومتاحة للحجز</span>
                    </label>
                  </div>
                </div>
              </>
            )}

            {/* Footer */}
            <div className="flex flex-col-reverse min-[360px]:flex-row items-stretch min-[360px]:items-center justify-end gap-2.5 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-300 hover:text-white hover:bg-zinc-900 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || loadingPickers || sports.length === 0 || coaches.length === 0 || liveConflicts.length > 0}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ الحفظ...' : isEdit ? 'حفظ التعديلات' : 'إضافة الحصة للجدول'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
