import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Ruler, Save, Scale, X } from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  MEMBER_VALIDATION_LIMITS,
  type BodyMeasurement,
  type MemberProfile,
} from '../types/gym';
import {
  listMemberMeasurements,
  recordMemberMeasurement,
  updateMemberCoachNotes,
  updateMemberFitnessGoal,
} from '../services/membersService';
import { getCairoTodayKey, parseLocalizedFloat } from '../utils/validation';
import { MeasurementsChart } from './MemberProfileView';

interface CoachProgressModalProps {
  open: boolean;
  coach: UserAccount;
  member: MemberProfile | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const CoachProgressModal: React.FC<CoachProgressModalProps> = ({
  open,
  coach,
  member,
  onClose,
  onSaved,
}) => {
  const [measurements, setMeasurements] = useState<BodyMeasurement[]>([]);
  const [loadingChart, setLoadingChart] = useState(false);

  // Measurement form fields
  const [recordedDate, setRecordedDate] = useState(getCairoTodayKey());
  const [weightInput, setWeightInput] = useState('');
  const [heightInput, setHeightInput] = useState('');
  const [bodyFatInput, setBodyFatInput] = useState('');
  const [waistInput, setWaistInput] = useState('');
  const [chestInput, setChestInput] = useState('');
  const [armInput, setArmInput] = useState('');
  const [measNotes, setMeasNotes] = useState('');
  const [savingMeas, setSavingMeas] = useState(false);

  // Coach notes & target weight
  const [coachNotes, setCoachNotes] = useState('');
  const [goalWeightInput, setGoalWeightInput] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !member) return;
    setRecordedDate(getCairoTodayKey());
    setWeightInput(member.latestWeightKg > 0 ? String(member.latestWeightKg) : '');
    setHeightInput(member.latestHeightCm > 0 ? String(member.latestHeightCm) : '');
    setBodyFatInput(member.latestBodyFatPct > 0 ? String(member.latestBodyFatPct) : '');
    setWaistInput('');
    setChestInput('');
    setArmInput('');
    setMeasNotes('');
    setCoachNotes(member.coachNotes || '');
    setGoalWeightInput(member.goalWeightKg && member.goalWeightKg > 0 ? String(member.goalWeightKg) : '');
    setError(null);

    let active = true;
    setLoadingChart(true);
    listMemberMeasurements(member.id)
      .then((list) => {
        if (active) setMeasurements(list);
      })
      .catch(() => {
        if (active) setMeasurements([]);
      })
      .finally(() => {
        if (active) setLoadingChart(false);
      });
    return () => {
      active = false;
    };
  }, [open, member]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !member) return null;

  const handleSaveMeasurement = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const weightKg = parseLocalizedFloat(weightInput);
    if (!Number.isFinite(weightKg) || weightKg < 20 || weightKg > 400) {
      setError('يرجى إدخال وزن صحيح بين 20 و400 كجم.');
      return;
    }
    const heightCm = heightInput.trim() ? parseLocalizedFloat(heightInput) : 0;
    const bodyFatPct = bodyFatInput.trim() ? parseLocalizedFloat(bodyFatInput) : 0;
    const waistCm = waistInput.trim() ? parseLocalizedFloat(waistInput) : undefined;
    const chestCm = chestInput.trim() ? parseLocalizedFloat(chestInput) : undefined;
    const armCm = armInput.trim() ? parseLocalizedFloat(armInput) : undefined;

    setSavingMeas(true);
    try {
      await recordMemberMeasurement(coach, member.id, member.fullName, {
        recordedDate,
        weightKg,
        heightCm: Number.isFinite(heightCm) ? heightCm : 0,
        bodyFatPct: Number.isFinite(bodyFatPct) ? bodyFatPct : 0,
        waistCm: waistCm !== undefined && Number.isFinite(waistCm) ? waistCm : undefined,
        chestCm: chestCm !== undefined && Number.isFinite(chestCm) ? chestCm : undefined,
        armCm: armCm !== undefined && Number.isFinite(armCm) ? armCm : undefined,
        notes: measNotes,
      });
      const updatedList = await listMemberMeasurements(member.id);
      setMeasurements(updatedList);
      setMeasNotes('');
      onSaved(`تم تسجيل قياسات "${member.fullName}" وتحديث منحنى التقدم.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل القياس.');
    } finally {
      setSavingMeas(false);
    }
  };

  const handleSaveNotesAndTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavingNotes(true);
    try {
      await updateMemberCoachNotes(coach, member, coachNotes);
      const parsedGoalW = goalWeightInput.trim() ? parseLocalizedFloat(goalWeightInput) : 0;
      if (Number.isFinite(parsedGoalW) && parsedGoalW >= 0) {
        await updateMemberFitnessGoal(coach, member.id, { goalWeightKg: parsedGoalW });
      }
      onSaved(`تم حفظ ملاحظات المدرب والوزن المستهدف للمتدرب "${member.fullName}".`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ ملاحظات التقدم.');
    } finally {
      setSavingNotes(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="coach-progress-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
      onClick={onClose}
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-6">
        <div
          className="w-full max-w-2xl rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
                <Scale className="h-5 w-5" />
              </div>
              <div>
                <h2 id="coach-progress-modal-title" className="text-base font-extrabold text-white">
                  تقدم وقياسات المتدرب
                </h2>
                <p className="text-xs text-zinc-400">
                  {member.fullName} {member.goal ? `· الهدف: ${member.goal}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-6">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200"
              >
                {error}
              </div>
            )}

            {/* Progress Chart */}
            <div className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#C9A84C]">منحنى القياسات البدنية</h3>
                {member.goalWeightKg && member.goalWeightKg > 0 ? (
                  <span className="text-[11px] text-emerald-400 tabular-nums">
                    الوزن المستهدف: {member.goalWeightKg} كجم
                  </span>
                ) : null}
              </div>
              {loadingChart ? (
                <div className="h-40 rounded-lg bg-zinc-900 animate-pulse" />
              ) : (
                <MeasurementsChart
                  measurements={measurements}
                  goalWeightKg={member.goalWeightKg}
                />
              )}
            </div>

            {/* Record New Measurement */}
            <form
              onSubmit={handleSaveMeasurement}
              className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3.5"
            >
              <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                <Ruler className="w-4 h-4 text-[#C9A84C]" />
                <span>تسجيل قياس بدني جديد</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">التاريخ</label>
                  <input
                    type="date"
                    required
                    value={recordedDate}
                    onChange={(e) => setRecordedDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">الوزن (كجم) *</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={weightInput}
                    onChange={(e) => setWeightInput(e.target.value)}
                    placeholder="78.5"
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">الطول (سم)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={heightInput}
                    onChange={(e) => setHeightInput(e.target.value)}
                    placeholder="176"
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">نسبة الدهون (%)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={bodyFatInput}
                    onChange={(e) => setBodyFatInput(e.target.value)}
                    placeholder="18.2"
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">محيط الخصر (سم)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={waistInput}
                    onChange={(e) => setWaistInput(e.target.value)}
                    placeholder="اختياري"
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">محيط الصدر (سم)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={chestInput}
                    onChange={(e) => setChestInput(e.target.value)}
                    placeholder="اختياري"
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">محيط الذراع (سم)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={armInput}
                    onChange={(e) => setArmInput(e.target.value)}
                    placeholder="اختياري"
                    className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  maxLength={300}
                  value={measNotes}
                  onChange={(e) => setMeasNotes(e.target.value)}
                  placeholder="ملاحظة القياس (مثال: تطور جيد في الكتلة العضلية)"
                  className="flex-1 min-h-[40px] rounded-lg border border-zinc-800 bg-[#0D0D0D] px-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingMeas}
                  className="min-h-[40px] px-4 rounded-lg bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {savingMeas ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>تسجيل القياس</span>
                </button>
              </div>
            </form>

            {/* Coach Notes + Target Weight */}
            <form
              onSubmit={handleSaveNotesAndTarget}
              className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-white">ملاحظات المتابعة والوزن المستهدف</h3>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-zinc-400">الهدف (كجم):</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={goalWeightInput}
                    onChange={(e) => setGoalWeightInput(e.target.value)}
                    placeholder="75"
                    className="w-20 min-h-[34px] rounded-lg border border-zinc-800 bg-[#0D0D0D] px-2 text-xs text-white text-center focus:border-[#C9A84C] focus:outline-none tabular-nums"
                  />
                </div>
              </div>
              <textarea
                rows={3}
                maxLength={MEMBER_VALIDATION_LIMITS.coachNotesMax}
                value={coachNotes}
                onChange={(e) => setCoachNotes(e.target.value)}
                placeholder="اكتب ملاحظاتك الفنية والغذائية أو نقاط التركيز لهذا المتدرب..."
                className="w-full rounded-lg border border-zinc-800 bg-[#0D0D0D] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="submit"
                  disabled={savingNotes}
                  className="min-h-[40px] px-4 rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/15 text-[#C9A84C] text-xs font-extrabold hover:bg-[#C9A84C]/25 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {savingNotes ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>حفظ الملاحظات والهدف</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
