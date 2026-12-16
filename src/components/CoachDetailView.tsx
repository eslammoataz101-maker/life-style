import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  CalendarDays,
  CheckCircle2,
  Clock,
  Dumbbell,
  Edit3,
  MessageCircle,
  Phone,
  Power,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  getCoachCompensationAdminOnly,
  listCoachAssignedTrainees,
  listCoachWeeklyClassesReadOnly,
  syncCoachAssignedTraineesCount,
  toggleCoachProfileActive,
  upsertCoachCompensationAdminOnly,
} from '../services/coachesService';
import type { UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  COACH_SALARY_UNIT_AR,
  COACH_VALIDATION_LIMITS,
  SUBSCRIPTION_STATUS_LABELS_AR,
  WEEKDAY_LABEL_MAP,
  WEEKDAY_OPTIONS,
  type CoachCompensation,
  type CoachProfile,
  type CoachSalaryType,
  type GymClass,
  type MemberProfile,
} from '../types/gym';
import {
  buildWhatsAppUrl,
  formatCairoDateTime,
  formatEGP,
  parseLocalizedFloat,
} from '../utils/validation';

interface CoachDetailViewProps {
  currentUser: UserAccount;
  coach: CoachProfile;
  onBack: () => void;
  onEdit: (coach: CoachProfile, compensation: CoachCompensation | null) => void;
  onCoachUpdated: () => void;
}

const STATUS_DOT_COLOR: Record<MemberProfile['subscriptionStatus'], string> = {
  active: 'bg-emerald-400',
  expiring: 'bg-[#C9A84C]',
  expired: 'bg-[#e05252]',
  frozen: 'bg-sky-400',
  cancelled: 'bg-zinc-500',
  none: 'bg-zinc-600',
};

const STATUS_TEXT_COLOR: Record<MemberProfile['subscriptionStatus'], string> = {
  active: 'text-emerald-400',
  expiring: 'text-[#C9A84C]',
  expired: 'text-[#e05252]',
  frozen: 'text-sky-400',
  cancelled: 'text-zinc-400',
  none: 'text-zinc-500',
};

function formatTime12Ar(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr, 10);
  if (Number.isNaN(h)) return hhmm;
  const period = h < 12 ? 'ص' : 'م';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || '00'} ${period}`;
}

export const CoachDetailView: React.FC<CoachDetailViewProps> = ({
  currentUser,
  coach,
  onBack,
  onEdit,
  onCoachUpdated,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const canManage = currentUser.role === 'admin' || currentUser.role === 'staff';

  const [trainees, setTrainees] = useState<MemberProfile[]>([]);
  const [classes, setClasses] = useState<GymClass[]>([]);
  const [compensation, setCompensation] = useState<CoachCompensation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [togglingActive, setTogglingActive] = useState(false);

  // Admin-only inline compensation edit form
  const [editingComp, setEditingComp] = useState(false);
  const [salaryType, setSalaryType] = useState<CoachSalaryType>('fixed');
  const [baseSalaryRaw, setBaseSalaryRaw] = useState('');
  const [commissionBasis, setCommissionBasis] = useState<'member' | 'session'>('session');
  const [amountRaw, setAmountRaw] = useState('');
  const [compNotes, setCompNotes] = useState('');
  const [savingComp, setSavingComp] = useState(false);

  const loadDetailData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [assignedList, classList, compData] = await Promise.all([
        listCoachAssignedTrainees(coach.id),
        listCoachWeeklyClassesReadOnly(coach.id),
        isAdmin ? getCoachCompensationAdminOnly(currentUser, coach.id) : Promise.resolve(null),
      ]);
      setTrainees(assignedList);
      setClasses(classList);
      setCompensation(compData);

      if (compData) {
        setSalaryType(compData.salaryType);
        setBaseSalaryRaw(compData.baseSalaryEgp ? String(compData.baseSalaryEgp) : '');
        setCommissionBasis(compData.commissionBasis ?? 'session');
        setAmountRaw(String(compData.amountEgp));
        setCompNotes(compData.notes);
      }

      // Silently reconcile stored assignedTraineesCount if drift exists
      if (canManage && assignedList.length !== coach.assignedTraineesCount) {
        void syncCoachAssignedTraineesCount(currentUser, coach, assignedList.length);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل المدرب.');
    } finally {
      setLoading(false);
    }
  }, [coach, currentUser, isAdmin, canManage]);

  useEffect(() => {
    void loadDetailData();
  }, [loadDetailData]);

  const workload = useMemo(() => {
    const activeTrainees = trainees.filter(
      (t) => t.subscriptionStatus === 'active' || t.subscriptionStatus === 'expiring'
    ).length;
    const activeClasses = classes.filter((c) => c.active);
    const totalWeeklyMinutes = activeClasses.reduce(
      (sum, c) => sum + Math.max(0, c.endMinutes - c.startMinutes),
      0
    );
    const totalWeeklyHours = Math.round((totalWeeklyMinutes / 60) * 10) / 10;
    const totalClassCapacity = activeClasses.reduce((sum, c) => sum + c.capacity, 0);
    const totalClassBooked = activeClasses.reduce((sum, c) => sum + c.bookedCount, 0);
    return {
      totalTrainees: trainees.length,
      activeTrainees,
      activeClassesCount: activeClasses.length,
      totalWeeklyHours,
      totalClassCapacity,
      totalClassBooked,
    };
  }, [trainees, classes]);

  const estimatedMonthlyComp = useMemo(() => {
    if (!isAdmin || !compensation) return null;
    if (compensation.salaryType === 'fixed') {
      return {
        amount: Math.round(compensation.amountEgp),
        note: 'راتب شهري ثابت',
      };
    }
    if (compensation.salaryType === 'commission_per_member') {
      return {
        amount: Math.round(compensation.amountEgp * workload.activeTrainees),
        note: `تقديري بناءً على ${workload.activeTrainees} متدرب نشط حالياً`,
      };
    }
    if (compensation.salaryType === 'mixed') {
      const base = Math.round(compensation.baseSalaryEgp ?? 0);
      const isMember = compensation.commissionBasis === 'member';
      const units = isMember ? workload.activeTrainees : workload.activeClassesCount * 4;
      return {
        amount: Math.round(base + compensation.amountEgp * units),
        note: isMember
          ? `ثابت ${formatEGP(base)} + عمولة ${workload.activeTrainees} متدرب نشط`
          : `ثابت ${formatEGP(base)} + تقديري ${units} حصة/شهر`,
      };
    }
    return {
      amount: Math.round(compensation.amountEgp * workload.activeClassesCount * 4),
      note: `تقديري بناءً على ${workload.activeClassesCount} حصة أسبوعياً × 4 أسابيع`,
    };
  }, [isAdmin, compensation, workload]);

  const handleToggleActive = async () => {
    if (!canManage) return;
    setTogglingActive(true);
    setError(null);
    setFeedback(null);
    try {
      const { queuedOffline } = await toggleCoachProfileActive(currentUser, coach, !coach.active);
      setFeedback(
        queuedOffline
          ? 'تم حفظ تغيير حالة المدرب محلياً وسيُزامَن فور عودة الإنترنت.'
          : !coach.active
            ? 'تم تفعيل ملف المدرب بنجاح.'
            : 'تم تعطيل ملف المدرب مؤقتاً.'
      );
      onCoachUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة المدرب.');
    } finally {
      setTogglingActive(false);
    }
  };

  const handleSaveCompensation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setError(null);
    setFeedback(null);

    const parsed = Math.round(parseLocalizedFloat(amountRaw));
    if (Number.isNaN(parsed) || parsed < 0) {
      setError('يرجى إدخال مبلغ صحيح بالجنيه المصري (عدد صحيح).');
      return;
    }
    const parsedBase =
      salaryType === 'mixed' ? Math.round(parseLocalizedFloat(baseSalaryRaw) || 0) : 0;
    if (salaryType === 'mixed' && (Number.isNaN(parsedBase) || parsedBase < 0)) {
      setError('يرجى إدخال الراتب الأساسي الثابت كعدد صحيح.');
      return;
    }

    setSavingComp(true);
    try {
      const { queuedOffline } = await upsertCoachCompensationAdminOnly(
        currentUser,
        coach.id,
        coach.fullName,
        {
          salaryType,
          amountEgp: parsed,
          baseSalaryEgp: salaryType === 'mixed' ? parsedBase : undefined,
          commissionBasis: salaryType === 'mixed' ? commissionBasis : undefined,
          notes: compNotes.trim(),
        }
      );
      setEditingComp(false);
      setFeedback(
        queuedOffline
          ? 'تم حفظ بيانات الراتب محلياً وستُزامَن فور عودة الإنترنت.'
          : 'تم تحديث بيانات الراتب/العمولة بنجاح.'
      );
      await loadDetailData();
      onCoachUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الراتب.');
    } finally {
      setSavingComp(false);
    }
  };

  const whatsappUrl = buildWhatsAppUrl(
    coach.phone,
    `مرحباً كابتن ${coach.fullName}، معك إدارة LIFE STYLE GYM.`
  );

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-900">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] self-start px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة لقائمة المدربين</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[42px] px-3.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-950/60 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <MessageCircle className="w-4 h-4" />
            <span>واتساب</span>
          </a>
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => onEdit(coach, isAdmin ? compensation : null)}
                className="min-h-[42px] px-3.5 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-4 h-4" />
                <span>تعديل الملف</span>
              </button>
              <button
                type="button"
                disabled={togglingActive}
                onClick={() => void handleToggleActive()}
                className={`min-h-[42px] px-3.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  coach.active
                    ? 'border-[#A52A2A]/60 text-[#e05252] hover:bg-[#A52A2A]/15'
                    : 'border-emerald-700/60 text-emerald-400 hover:bg-emerald-950/40'
                }`}
              >
                <Power className="w-4 h-4" />
                <span>{coach.active ? 'تعطيل' : 'تفعيل'}</span>
              </button>
            </>
          )}
        </div>
      </div>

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
        <div className="rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3.5 text-xs text-emerald-200 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Coach Profile Header Card */}
      <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          {coach.photoUrl ? (
            <img
              src={coach.photoUrl}
              alt={coach.fullName}
              referrerPolicy="no-referrer"
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border border-zinc-800 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-2xl font-extrabold text-[#C9A84C] shrink-0">
              {coach.fullName.slice(0, 1)}
            </div>
          )}

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words">
                {coach.fullName}
              </h1>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                <span
                  className={`w-2 h-2 rounded-full ${coach.active ? 'bg-emerald-400' : 'bg-[#e05252]'}`}
                />
                <span className={coach.active ? 'text-emerald-400' : 'text-[#e05252]'}>
                  {coach.active ? 'نشط' : 'غير نشط'}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5 tabular-nums" dir="ltr">
                <Phone className="w-3.5 h-3.5 text-[#C9A84C]" />
                {coach.phone}
              </span>
              {coach.workingHours && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                  {coach.workingHours}
                </span>
              )}
            </div>

            {coach.sportNames.length > 0 && (
              <p className="text-xs text-zinc-300 pt-0.5">
                <span className="text-zinc-500">التخصصات: </span>
                {coach.sportNames.join(' · ')}
              </p>
            )}
          </div>
        </div>

        {coach.bio && (
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed pt-3 border-t border-zinc-900">
            {coach.bio}
          </p>
        )}

        {/* 7-Day Availability Strip (Sat–Fri) */}
        <div className="space-y-2 pt-3 border-t border-zinc-900">
          <p className="text-xs font-semibold text-zinc-400 inline-flex items-center gap-1.5">
            <CalendarDays className="w-3.5 h-3.5 text-[#C9A84C]" />
            <span>جدول أيام التواجد الأسبوعي (بتوقيت القاهرة)</span>
          </p>
          <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
            {WEEKDAY_OPTIONS.map((opt) => {
              const works = coach.workingDays.includes(opt.day);
              return (
                <div
                  key={opt.day}
                  className={`rounded-lg border px-2 py-2 text-center text-xs font-bold ${
                    works
                      ? 'border-[#C9A84C]/50 bg-[#C9A84C]/12 text-[#C9A84C]'
                      : 'border-zinc-900 bg-black text-zinc-600'
                  }`}
                >
                  {opt.labelAr}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Workload KPI Strip */}
      <section className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>المتدربون المعيّنون</span>
            <Users className="w-4 h-4 text-[#C9A84C]" />
          </div>
          {loading ? (
            <div className="h-7 w-14 rounded bg-zinc-900 animate-pulse" />
          ) : (
            <>
              <p className="text-2xl font-extrabold text-white tabular-nums">
                {workload.totalTrainees}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                منهم {workload.activeTrainees} باشتراك سارٍ
              </p>
            </>
          )}
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>الحصص الأسبوعية</span>
            <CalendarDays className="w-4 h-4 text-[#C9A84C]" />
          </div>
          {loading ? (
            <div className="h-7 w-14 rounded bg-zinc-900 animate-pulse" />
          ) : (
            <>
              <p className="text-2xl font-extrabold text-white tabular-nums">
                {workload.activeClassesCount}
              </p>
              <p className="text-[11px] text-zinc-500 tabular-nums">
                عبء التدريب: {workload.totalWeeklyHours} ساعة / أسبوع
              </p>
            </>
          )}
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>أيام العمل</span>
            <Clock className="w-4 h-4 text-[#C9A84C]" />
          </div>
          <p className="text-2xl font-extrabold text-[#C9A84C] tabular-nums">
            {coach.workingDays.length} <span className="text-xs font-semibold text-zinc-400">أيام</span>
          </p>
          <p className="text-[11px] text-zinc-500 truncate">
            {coach.workingHours || 'لم تُحدد ساعات العمل بعد'}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>الأنشطة والتخصصات</span>
            <Dumbbell className="w-4 h-4 text-[#C9A84C]" />
          </div>
          <p className="text-2xl font-extrabold text-white tabular-nums">
            {coach.sportIds.length}
          </p>
          <p className="text-[11px] text-zinc-500 truncate">
            {coach.sportNames.join('، ') || 'بدون أنشطة مربوطة'}
          </p>
        </div>
      </section>

      {/* STRICTLY ADMIN-ONLY COMPENSATION PANEL */}
      {isAdmin && (
        <section className="rounded-xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-900">
            <div className="flex items-center gap-2">
              <Banknote className="w-4 h-4 text-[#C9A84C]" />
              <h2 className="text-sm font-bold text-white">الراتب والعمولات</h2>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#C9A84C]">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>مرئي لمدير النظام فقط</span>
              </span>
            </div>

            {!editingComp && (
              <button
                type="button"
                onClick={() => {
                  setSalaryType(compensation?.salaryType ?? 'fixed');
                  setAmountRaw(compensation ? String(compensation.amountEgp) : '');
                  setCompNotes(compensation?.notes ?? '');
                  setEditingComp(true);
                }}
                className="min-h-[38px] px-3 rounded-lg border border-zinc-800 text-xs font-bold text-[#C9A84C] hover:border-[#C9A84C] cursor-pointer"
              >
                {compensation ? 'تعديل الراتب / العمولة' : 'إضافة الراتب / العمولة'}
              </button>
            )}
          </div>

          {editingComp ? (
            <form onSubmit={handleSaveCompensation} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <label htmlFor="detail-salary-type" className="block text-xs font-semibold text-zinc-300">
                    نظام الحساب *
                  </label>
                  <select
                    id="detail-salary-type"
                    value={salaryType}
                    onChange={(e) => setSalaryType(e.target.value as CoachSalaryType)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    {(Object.keys(COACH_SALARY_TYPE_LABELS_AR) as CoachSalaryType[]).map((key) => (
                      <option key={key} value={key}>
                        {COACH_SALARY_TYPE_LABELS_AR[key]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="detail-salary-amount" className="block text-xs font-semibold text-zinc-300">
                    {salaryType === 'mixed'
                      ? `العمولة (ج.م / ${commissionBasis === 'member' ? 'متدرب' : 'حصة'}) *`
                      : `القيمة (ج.م — ${COACH_SALARY_UNIT_AR[salaryType]}) *`}
                  </label>
                  <input
                    id="detail-salary-amount"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={amountRaw}
                    onChange={(e) => setAmountRaw(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none text-left tabular-nums"
                  />
                </div>

                {salaryType === 'mixed' && (
                  <>
                    <div className="space-y-1.5">
                      <label htmlFor="detail-base-salary" className="block text-xs font-semibold text-zinc-300">
                        الراتب الأساسي الشهري (ج.م) *
                      </label>
                      <input
                        id="detail-base-salary"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={baseSalaryRaw}
                        onChange={(e) => setBaseSalaryRaw(e.target.value)}
                        required
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none text-left tabular-nums"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="detail-comm-basis" className="block text-xs font-semibold text-zinc-300">
                        أساس العمولة
                      </label>
                      <select
                        id="detail-comm-basis"
                        value={commissionBasis}
                        onChange={(e) => setCommissionBasis(e.target.value as 'member' | 'session')}
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                      >
                        <option value="session">لكل حصة</option>
                        <option value="member">لكل متدرب</option>
                      </select>
                    </div>
                  </>
                )}

                <div className="sm:col-span-2 space-y-1.5">
                  <label htmlFor="detail-comp-notes" className="block text-xs font-semibold text-zinc-300">
                    ملاحظات (اختياري)
                  </label>
                  <input
                    id="detail-comp-notes"
                    type="text"
                    value={compNotes}
                    onChange={(e) => setCompNotes(e.target.value)}
                    maxLength={COACH_VALIDATION_LIMITS.compensationNotesMax}
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingComp(false)}
                  disabled={savingComp}
                  className="min-h-[40px] px-4 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingComp}
                  className="min-h-[40px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-xs hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
                >
                  {savingComp ? 'جارٍ الحفظ...' : 'حفظ البيانات المالية'}
                </button>
              </div>
            </form>
          ) : loading ? (
            <div className="h-14 rounded-lg bg-zinc-900 animate-pulse" />
          ) : compensation ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <p className="text-xs text-zinc-500">نظام الحساب</p>
                <p className="text-sm font-bold text-white">
                  {COACH_SALARY_TYPE_LABELS_AR[compensation.salaryType]}
                </p>
                <p className="text-[11px] text-zinc-500">
                  آخر تحديث: {formatCairoDateTime(compensation.updatedAt)}
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-zinc-500">القيمة المسجّلة</p>
                <p className="text-xl font-extrabold text-[#C9A84C] tabular-nums">
                  {compensation.salaryType === 'mixed' ? (
                    <>
                      {formatEGP(compensation.baseSalaryEgp ?? 0)}{' '}
                      <span className="text-xs font-semibold text-zinc-300">
                        + {formatEGP(compensation.amountEgp)} /{' '}
                        {compensation.commissionBasis === 'member' ? 'متدرب' : 'حصة'}
                      </span>
                    </>
                  ) : (
                    <>
                      {formatEGP(compensation.amountEgp)}{' '}
                      <span className="text-xs font-semibold text-zinc-400">
                        / {COACH_SALARY_UNIT_AR[compensation.salaryType]}
                      </span>
                    </>
                  )}
                </p>
              </div>

              {estimatedMonthlyComp && (
                <div className="space-y-1">
                  <p className="text-xs text-zinc-500">التكلفة الشهرية التقديرية</p>
                  <p className="text-xl font-extrabold text-white tabular-nums">
                    {formatEGP(estimatedMonthlyComp.amount)}
                  </p>
                  <p className="text-[11px] text-zinc-500">{estimatedMonthlyComp.note}</p>
                </div>
              )}

              {compensation.notes && (
                <div className="md:col-span-3 pt-2 border-t border-zinc-900 text-xs text-zinc-400">
                  <span className="text-zinc-500">ملاحظات: </span>
                  {compensation.notes}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-zinc-400">
              لم يتم تسجيل راتب أو عمولة لهذا المدرب بعد. اضغط على "إضافة الراتب / العمولة" لتحديد النظام المالي.
            </p>
          )}
        </section>
      )}

      {/* Assigned Trainees Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
            <Users className="w-4 h-4 text-[#C9A84C]" />
            <span>المتدربون المعيّنون ({trainees.length})</span>
          </h2>
          <span className="text-xs text-zinc-500">
            يُعيّن المدرب لكل عضو من قسم "الأعضاء"
          </span>
        </div>

        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 rounded-xl bg-[#0b0b0d] border border-zinc-900 animate-pulse" />
            ))}
          </div>
        ) : trainees.length === 0 ? (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center space-y-1.5">
            <p className="text-sm font-bold text-zinc-300">لا يوجد متدربون معيّنون لهذا المدرب حالياً</p>
            <p className="text-xs text-zinc-500">
              يمكنك تعيين متدربين لهذا المدرب عند إنشاء أو تعديل ملف العضو في قسم "الأعضاء".
            </p>
          </div>
        ) : (
          <>
            {/* Cards below lg */}
            <div className="lg:hidden space-y-2.5">
              {trainees.map((member) => (
                <div
                  key={member.id}
                  className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {member.photoUrl ? (
                        <img
                          src={member.photoUrl}
                          alt={member.fullName}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-full object-cover border border-zinc-800 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs font-bold text-[#C9A84C] shrink-0">
                          {member.fullName.slice(0, 1)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{member.fullName}</p>
                        <p className="text-xs text-zinc-400 tabular-nums" dir="ltr">
                          {member.phone}
                        </p>
                      </div>
                    </div>

                    <a
                      href={buildWhatsAppUrl(
                        member.phone,
                        `مرحباً ${member.fullName}، معك LIFE STYLE GYM بخصوص خطتك مع كابتن ${coach.fullName}.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`مراسلة ${member.fullName} عبر واتساب`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-emerald-800/50 text-emerald-400 hover:bg-emerald-950/50 shrink-0"
                    >
                      <MessageCircle className="w-4 h-4" />
                    </a>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-900 text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-semibold ${STATUS_TEXT_COLOR[member.subscriptionStatus]}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT_COLOR[member.subscriptionStatus]}`} />
                      {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                    </span>
                    <span className="text-zinc-400 tabular-nums">
                      {member.subscriptionEndDate ? `حتى ${member.subscriptionEndDate}` : '—'}
                    </span>
                    {member.totalDebtEgp > 0 && (
                      <span className="text-[#e05252] font-bold tabular-nums">
                        مديونية: {formatEGP(member.totalDebtEgp)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Table at lg+ */}
            <div className="hidden lg:block rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-zinc-900 text-xs text-zinc-400">
                    <th className="py-3 px-4 font-semibold">المتدرب</th>
                    <th className="py-3 px-4 font-semibold">الهاتف</th>
                    <th className="py-3 px-4 font-semibold">حالة الاشتراك</th>
                    <th className="py-3 px-4 font-semibold">تاريخ الانتهاء</th>
                    <th className="py-3 px-4 font-semibold">الهدف</th>
                    <th className="py-3 px-4 font-semibold">تواصل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900">
                  {trainees.map((member) => (
                    <tr key={member.id} className="hover:bg-zinc-950/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          {member.photoUrl ? (
                            <img
                              src={member.photoUrl}
                              alt={member.fullName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-full object-cover border border-zinc-800 shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs font-bold text-[#C9A84C] shrink-0">
                              {member.fullName.slice(0, 1)}
                            </div>
                          )}
                          <span className="font-bold text-white">{member.fullName}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-300 tabular-nums" dir="ltr">
                        {member.phone}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className={`inline-flex items-center gap-1.5 font-semibold ${STATUS_TEXT_COLOR[member.subscriptionStatus]}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT_COLOR[member.subscriptionStatus]}`} />
                          {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-300 tabular-nums">
                        {member.subscriptionEndDate || '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-zinc-400 max-w-[220px] truncate">
                        {member.goal || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <a
                          href={buildWhatsAppUrl(
                            member.phone,
                            `مرحباً ${member.fullName}، معك LIFE STYLE GYM بخصوص خطتك مع كابتن ${coach.fullName}.`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 hover:underline"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>واتساب</span>
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Weekly Classes Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#C9A84C]" />
            <span>الحصص الأسبوعية المجدولة ({classes.length})</span>
          </h2>
          {workload.totalClassCapacity > 0 && (
            <span className="text-xs text-zinc-400 tabular-nums">
              الإشغال الإجمالي: {workload.totalClassBooked} / {workload.totalClassCapacity} مقعد
            </span>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-24 rounded-xl bg-[#0b0b0d] border border-zinc-900 animate-pulse" />
            ))}
          </div>
        ) : classes.length === 0 ? (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 text-center space-y-1.5">
            <p className="text-sm font-bold text-zinc-300">لا توجد حصص أسبوعية مجدولة لهذا المدرب بعد</p>
            <p className="text-xs text-zinc-500">
              ستظهر هنا تلقائياً جميع الحصص الأسبوعية المربوطة بهذا المدرب من الجدول الأسبوعي.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {classes.map((cls) => {
              const occupancyPct =
                cls.capacity > 0 ? Math.min(100, Math.round((cls.bookedCount / cls.capacity) * 100)) : 0;
              return (
                <div
                  key={cls.id}
                  className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cls.sportColor || '#C9A84C' }}
                        />
                        <p className="text-sm font-bold text-white truncate">{cls.title}</p>
                      </div>
                      <p className="text-xs text-zinc-400">
                        {cls.sportName} · {cls.room}
                      </p>
                    </div>
                    <span className={`text-xs font-bold shrink-0 ${cls.active ? 'text-[#C9A84C]' : 'text-zinc-500'}`}>
                      {WEEKDAY_LABEL_MAP[cls.dayOfWeek] ?? ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300 tabular-nums">
                    <span>
                      {formatTime12Ar(cls.startTime)} — {formatTime12Ar(cls.endTime)}
                    </span>
                    <span className="text-zinc-400">
                      المحجوز: {cls.bookedCount} / {cls.capacity}
                      {cls.waitlistCount > 0 ? ` (+${cls.waitlistCount} انتظار)` : ''}
                    </span>
                  </div>

                  <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#C9A84C] transition-all"
                      style={{ width: `${occupancyPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
