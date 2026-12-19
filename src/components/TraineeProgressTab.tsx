import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Plus,
  Save,
  Scale,
  Target,
} from 'lucide-react';
import {
  recordMemberMeasurement,
  updateMemberFitnessGoal,
} from '../services/membersService';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import {
  MEASUREMENT_VALIDATION_LIMITS,
  MEMBER_VALIDATION_LIMITS,
  type BodyMeasurement,
  type MemberProfile,
} from '../types/gym';
import { getCairoTodayKey, parseLocalizedFloat } from '../utils/validation';
import { MeasurementsChart } from './MemberProfileView';

interface TraineeProgressTabProps {
  userProfile: UserAccount;
  member: MemberProfile | null;
  measurements: BodyMeasurement[];
  onUpdated: () => Promise<void> | void;
}

export const TraineeProgressTab: React.FC<TraineeProgressTabProps> = ({
  userProfile,
  member,
  measurements,
  onUpdated,
}) => {
  const todayKey = getCairoTodayKey();
  const resolvedMemberId = member?.id || getMemberIdForUser(userProfile);

  // Goal & target weight form state
  const [goalDraft, setGoalDraft] = useState(member?.goal ?? '');
  const [goalWeightRaw, setGoalWeightRaw] = useState(
    member?.goalWeightKg && member.goalWeightKg > 0 ? String(member.goalWeightKg) : ''
  );
  const [savingGoal, setSavingGoal] = useState(false);

  // Add measurement form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [mDate, setMDate] = useState(todayKey);
  const [mWeightRaw, setMWeightRaw] = useState(
    member?.latestWeightKg && member.latestWeightKg > 0 ? String(member.latestWeightKg) : ''
  );
  const [mHeightRaw, setMHeightRaw] = useState(
    member?.latestHeightCm && member.latestHeightCm > 0 ? String(member.latestHeightCm) : ''
  );
  const [mBodyFatRaw, setMBodyFatRaw] = useState(
    member?.latestBodyFatPct && member.latestBodyFatPct > 0 ? String(member.latestBodyFatPct) : ''
  );
  const [mWaistRaw, setMWaistRaw] = useState('');
  const [mChestRaw, setMChestRaw] = useState('');
  const [mArmRaw, setMArmRaw] = useState('');
  const [mNotes, setMNotes] = useState('');
  const [savingMeasurement, setSavingMeasurement] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setGoalDraft(member?.goal ?? '');
    setGoalWeightRaw(
      member?.goalWeightKg && member.goalWeightKg > 0 ? String(member.goalWeightKg) : ''
    );
  }, [member?.goal, member?.goalWeightKg]);

  const latestMeasurement = useMemo(
    () => (measurements.length > 0 ? measurements[measurements.length - 1] : null),
    [measurements]
  );

  const bmi = useMemo(() => {
    const w = member?.latestWeightKg ?? 0;
    const h = member?.latestHeightCm ?? 0;
    if (w <= 0 || h <= 0) return null;
    const hm = h / 100;
    return Math.round((w / (hm * hm)) * 10) / 10;
  }, [member?.latestWeightKg, member?.latestHeightCm]);

  const weightToGoalDelta = useMemo(() => {
    const cur = member?.latestWeightKg ?? 0;
    const target = member?.goalWeightKg ?? 0;
    if (cur <= 0 || target <= 0) return null;
    return Math.round((cur - target) * 10) / 10;
  }, [member?.latestWeightKg, member?.goalWeightKg]);

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGoal) return;
    setError(null);
    setNotice(null);

    const parsedWeight = goalWeightRaw.trim() ? parseLocalizedFloat(goalWeightRaw) : 0;
    if (
      goalWeightRaw.trim() &&
      (!Number.isFinite(parsedWeight) ||
        parsedWeight < 0 ||
        parsedWeight > MEASUREMENT_VALIDATION_LIMITS.weightMax)
    ) {
      setError('الوزن المستهدف يجب أن يكون رقماً صالحاً بين 0 و400 كجم.');
      return;
    }

    setSavingGoal(true);
    try {
      const { queuedOffline } = await updateMemberFitnessGoal(userProfile, resolvedMemberId, {
        goal: goalDraft,
        goalWeightKg: parsedWeight,
      });
      setNotice(
        queuedOffline
          ? 'تم حفظ هدفك محلياً بانتظار المزامنة.'
          : 'تم تحديث هدفك والوزن المستهدف بنجاح!'
      );
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الهدف.');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleAddMeasurement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingMeasurement) return;
    setError(null);
    setNotice(null);

    const weightKg = parseLocalizedFloat(mWeightRaw);
    const heightCm = mHeightRaw.trim() ? parseLocalizedFloat(mHeightRaw) : 0;
    const bodyFatPct = mBodyFatRaw.trim() ? parseLocalizedFloat(mBodyFatRaw) : 0;
    const waistCm = mWaistRaw.trim() ? parseLocalizedFloat(mWaistRaw) : undefined;
    const chestCm = mChestRaw.trim() ? parseLocalizedFloat(mChestRaw) : undefined;
    const armCm = mArmRaw.trim() ? parseLocalizedFloat(mArmRaw) : undefined;

    if (!Number.isFinite(weightKg)) {
      setError('يرجى إدخال قيمة صالحة للوزن بالكيلوجرام.');
      return;
    }

    setSavingMeasurement(true);
    try {
      await recordMemberMeasurement(
        userProfile,
        resolvedMemberId,
        member?.fullName || userProfile.fullName,
        {
          recordedDate: mDate,
          weightKg,
          heightCm: Number.isFinite(heightCm) ? heightCm : 0,
          bodyFatPct: Number.isFinite(bodyFatPct) ? bodyFatPct : 0,
          waistCm: Number.isFinite(waistCm as number) ? waistCm : undefined,
          chestCm: Number.isFinite(chestCm as number) ? chestCm : undefined,
          armCm: Number.isFinite(armCm as number) ? armCm : undefined,
          notes: mNotes,
        }
      );
      setNotice('تم تسجيل قياسك الجديد وتحديث منحنى التقدم بنجاح!');
      setMNotes('');
      setMWaistRaw('');
      setMChestRaw('');
      setMArmRaw('');
      setShowAddForm(false);
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ القياس.');
    } finally {
      setSavingMeasurement(false);
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 text-xs sm:text-sm text-red-200 flex items-start gap-2.5"
        >
          <AlertCircle className="h-4 w-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-700/60 bg-emerald-950/40 p-3.5 text-xs sm:text-sm text-emerald-200 flex items-center gap-2.5">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Body Snapshot KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 space-y-1">
          <p className="text-xs text-zinc-400">الوزن الحالي</p>
          <p className="text-2xl font-black text-[#C9A84C] tabular-nums">
            {member && member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
          </p>
          <p className="text-[11px] text-zinc-400">
            {bmi !== null ? `مؤشر الكتلة BMI: ${bmi}` : 'أضف وزنك وطولك لحساب BMI'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-4 space-y-1">
          <p className="text-xs text-zinc-400">الوزن المستهدف</p>
          <p className="text-2xl font-black text-emerald-400 tabular-nums">
            {member?.goalWeightKg && member.goalWeightKg > 0 ? `${member.goalWeightKg} كجم` : 'غير محدد'}
          </p>
          <p className="text-[11px] text-zinc-400">
            {weightToGoalDelta === null
              ? 'حدد وزنك المستهدف بالأسفل'
              : weightToGoalDelta === 0
                ? 'وصلت إلى وزنك المستهدف!'
                : weightToGoalDelta > 0
                  ? `متبقي ${weightToGoalDelta} كجم للنزول`
                  : `متبقي ${Math.abs(weightToGoalDelta)} كجم للزيادة`}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-4 space-y-1">
          <p className="text-xs text-zinc-400">نسبة الدهون</p>
          <p className="text-2xl font-black text-white tabular-nums">
            {member && member.latestBodyFatPct > 0 ? `${member.latestBodyFatPct}%` : '—'}
          </p>
          <p className="text-[11px] text-zinc-400">
            {member && member.latestHeightCm > 0 ? `الطول: ${member.latestHeightCm} سم` : 'الطول غير مسجل'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0D0D0D] p-4 space-y-1">
          <p className="text-xs text-zinc-400">آخر محيط خصر مسجل</p>
          <p className="text-2xl font-black text-white tabular-nums">
            {latestMeasurement?.waistCm && latestMeasurement.waistCm > 0
              ? `${latestMeasurement.waistCm} سم`
              : '—'}
          </p>
          <p className="text-[11px] text-zinc-400">
            إجمالي القياسات: {measurements.length}
          </p>
        </div>
      </div>

      {/* Chart & Measurement Entry */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <section className="xl:col-span-8 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-[#C9A84C]" />
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                منحنى تطور القياسات ({measurements.length})
              </h2>
            </div>

            {member && (
              <button
                type="button"
                onClick={() => {
                  setMDate(getCairoTodayKey());
                  setShowAddForm((v) => !v);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>{showAddForm ? 'إغلاق النموذج' : 'تسجيل قياس جديد'}</span>
              </button>
            )}
          </div>

          {!member && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              ملف العضوية لم يكتمل ربطه من الاستقبال بعد؛ ستتوفر إضافة القياسات فور تفعيل ملف العضو.
            </div>
          )}

          {showAddForm && member && (
            <form
              onSubmit={handleAddMeasurement}
              className="rounded-xl border border-[#C9A84C]/35 bg-black/70 p-4 space-y-4"
            >
              <p className="text-xs font-extrabold text-[#C9A84C]">
                إضافة قياس جديد (يمكنك تسجيل وزنك ومحيطات الجسم متى شئت)
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <label htmlFor="tp-date" className="block text-[11px] font-bold text-zinc-300">
                    التاريخ <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="tp-date"
                    type="date"
                    dir="ltr"
                    required
                    max={todayKey}
                    value={mDate}
                    onChange={(e) => setMDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="tp-weight" className="block text-[11px] font-bold text-zinc-300">
                    الوزن (كجم) <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="tp-weight"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    required
                    value={mWeightRaw}
                    onChange={(e) => setMWeightRaw(e.target.value)}
                    placeholder="78.5"
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="tp-fat" className="block text-[11px] font-bold text-zinc-300">
                    نسبة الدهون (%)
                  </label>
                  <input
                    id="tp-fat"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={mBodyFatRaw}
                    onChange={(e) => setMBodyFatRaw(e.target.value)}
                    placeholder="18.0"
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="tp-height" className="block text-[11px] font-bold text-zinc-300">
                    الطول (سم)
                  </label>
                  <input
                    id="tp-height"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={mHeightRaw}
                    onChange={(e) => setMHeightRaw(e.target.value)}
                    placeholder="176"
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor="tp-waist" className="block text-[11px] font-bold text-zinc-300">
                    محيط الخصر (سم)
                  </label>
                  <input
                    id="tp-waist"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={mWaistRaw}
                    onChange={(e) => setMWaistRaw(e.target.value)}
                    placeholder="84"
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="tp-chest" className="block text-[11px] font-bold text-zinc-300">
                    محيط الصدر (سم)
                  </label>
                  <input
                    id="tp-chest"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={mChestRaw}
                    onChange={(e) => setMChestRaw(e.target.value)}
                    placeholder="102"
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="tp-arm" className="block text-[11px] font-bold text-zinc-300">
                    محيط الذراع (سم)
                  </label>
                  <input
                    id="tp-arm"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={mArmRaw}
                    onChange={(e) => setMArmRaw(e.target.value)}
                    placeholder="36"
                    className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="tp-notes" className="block text-[11px] font-bold text-zinc-300">
                  ملاحظات (اختياري)
                </label>
                <input
                  id="tp-notes"
                  type="text"
                  maxLength={MEASUREMENT_VALIDATION_LIMITS.notesMax}
                  value={mNotes}
                  onChange={(e) => setMNotes(e.target.value)}
                  placeholder="مثال: قياس صباحي قبل الإفطار"
                  className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={savingMeasurement}
                  onClick={() => setShowAddForm(false)}
                  className="min-h-[40px] px-4 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingMeasurement}
                  className="min-h-[40px] px-5 rounded-lg bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {savingMeasurement ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Scale className="h-3.5 w-3.5" />
                  )}
                  <span>{savingMeasurement ? 'جارٍ الحفظ...' : 'حفظ القياس'}</span>
                </button>
              </div>
            </form>
          )}

          <MeasurementsChart
            measurements={measurements}
            goalWeightKg={member?.goalWeightKg}
          />
        </section>

        {/* Fitness Goal & Target Weight Card */}
        <section className="xl:col-span-4 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <Target className="h-5 w-5 text-[#C9A84C]" />
            <h2 className="text-sm sm:text-base font-extrabold text-white">هدفي التدريبي</h2>
          </div>

          <form onSubmit={handleSaveGoal} className="space-y-3.5">
            <div className="space-y-1">
              <label htmlFor="tp-goal" className="block text-xs font-bold text-zinc-300">
                الهدف الشخصي
              </label>
              <textarea
                id="tp-goal"
                rows={3}
                disabled={!member}
                maxLength={MEMBER_VALIDATION_LIMITS.goalMax}
                value={goalDraft}
                onChange={(e) => setGoalDraft(e.target.value)}
                placeholder="مثال: إنقاص 6 كجم من الدهون ورفع اللياقة خلال 3 أشهر"
                className="w-full rounded-xl border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none disabled:opacity-50"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="tp-goal-weight" className="block text-xs font-bold text-zinc-300">
                الوزن المستهدف (كجم)
              </label>
              <input
                id="tp-goal-weight"
                type="text"
                inputMode="decimal"
                dir="ltr"
                disabled={!member}
                value={goalWeightRaw}
                onChange={(e) => setGoalWeightRaw(e.target.value)}
                placeholder="75"
                className="w-full min-h-[44px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white font-mono-num focus:border-[#C9A84C] focus:outline-none disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={!member || savingGoal}
              className="w-full min-h-[44px] rounded-xl border border-[#C9A84C]/50 bg-[#C9A84C]/15 text-[#f3dfb0] text-xs sm:text-sm font-extrabold hover:bg-[#C9A84C] hover:text-black transition disabled:opacity-40 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {savingGoal ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              <span>{savingGoal ? 'جارٍ التحديث...' : 'حفظ الهدف'}</span>
            </button>
          </form>
        </section>
      </div>

      {/* Measurements History (Cards < lg, Table lg+) */}
      <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
        <h3 className="text-sm sm:text-base font-extrabold text-white">
          سجل القياسات التاريخي ({measurements.length})
        </h3>

        {measurements.length === 0 ? (
          <p className="py-6 text-center text-xs text-zinc-500">
            لا توجد قياسات مسجّلة حتى الآن. اضغط &quot;تسجيل قياس جديد&quot; لتسجيل أول قياس!
          </p>
        ) : (
          <>
            <div className="space-y-2.5 lg:hidden">
              {[...measurements].reverse().map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-white/10 bg-black/50 p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num font-bold text-[#C9A84C]" dir="ltr">
                      {m.recordedDate}
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      {m.recordedBy === userProfile.uid || m.recordedBy === resolvedMemberId
                        ? 'تسجيل شخصي'
                        : 'بواسطة المدرب/الإدارة'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                    <strong className="text-white">{m.weightKg} كجم</strong>
                    {m.bodyFatPct > 0 && (
                      <span className="text-[#e05252]">دهون {m.bodyFatPct}%</span>
                    )}
                    {m.heightCm > 0 && <span className="text-zinc-400">طول {m.heightCm} سم</span>}
                    {typeof m.waistCm === 'number' && m.waistCm > 0 && (
                      <span className="text-zinc-300">خصر {m.waistCm} سم</span>
                    )}
                    {typeof m.chestCm === 'number' && m.chestCm > 0 && (
                      <span className="text-zinc-300">صدر {m.chestCm} سم</span>
                    )}
                    {typeof m.armCm === 'number' && m.armCm > 0 && (
                      <span className="text-zinc-300">ذراع {m.armCm} سم</span>
                    )}
                  </div>
                  {m.notes && <p className="text-zinc-400">{m.notes}</p>}
                </div>
              ))}
            </div>

            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-zinc-900 text-zinc-400">
                    <th className="py-2.5 px-3 font-semibold">التاريخ</th>
                    <th className="py-2.5 px-3 font-semibold">الوزن</th>
                    <th className="py-2.5 px-3 font-semibold">الدهون</th>
                    <th className="py-2.5 px-3 font-semibold">الطول</th>
                    <th className="py-2.5 px-3 font-semibold">المحيطات (سم)</th>
                    <th className="py-2.5 px-3 font-semibold">بواسطة</th>
                    <th className="py-2.5 px-3 font-semibold">ملاحظات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900">
                  {[...measurements].reverse().map((m) => {
                    const circParts = [
                      m.waistCm && m.waistCm > 0 ? `خصر ${m.waistCm}` : '',
                      m.chestCm && m.chestCm > 0 ? `صدر ${m.chestCm}` : '',
                      m.armCm && m.armCm > 0 ? `ذراع ${m.armCm}` : '',
                    ].filter(Boolean);
                    return (
                      <tr key={m.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-3 font-mono-num text-[#C9A84C]" dir="ltr">
                          {m.recordedDate}
                        </td>
                        <td className="py-3 px-3 font-bold text-white tabular-nums">
                          {m.weightKg} كجم
                        </td>
                        <td className="py-3 px-3 text-[#e05252] tabular-nums">
                          {m.bodyFatPct > 0 ? `${m.bodyFatPct}%` : '—'}
                        </td>
                        <td className="py-3 px-3 text-zinc-300 tabular-nums">
                          {m.heightCm > 0 ? `${m.heightCm} سم` : '—'}
                        </td>
                        <td className="py-3 px-3 text-zinc-300 tabular-nums">
                          {circParts.length > 0 ? circParts.join(' · ') : '—'}
                        </td>
                        <td className="py-3 px-3 text-zinc-400">
                          {m.recordedBy === userProfile.uid || m.recordedBy === resolvedMemberId
                            ? 'أنا'
                            : 'المدرب/الإدارة'}
                        </td>
                        <td className="py-3 px-3 text-zinc-400 max-w-xs truncate">
                          {m.notes || '—'}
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
