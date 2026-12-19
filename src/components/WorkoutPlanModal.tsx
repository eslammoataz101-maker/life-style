import React, { useEffect, useState } from 'react';
import { BookTemplate, CheckCircle2, ClipboardList, Loader2, X } from 'lucide-react';
import { getCoachIdForUser, type UserAccount } from '../types/auth';
import {
  ATTENDANCE_VALIDATION_LIMITS,
  type MemberProfile,
  type PlanTemplate,
  type WorkoutPlan,
} from '../types/gym';
import { saveWorkoutPlan } from '../services/attendanceService';
import { listPlanTemplates, savePlanTemplate } from '../services/coachPortalService';

interface WorkoutPlanModalProps {
  open: boolean;
  actor: UserAccount;
  member: MemberProfile | null;
  existingPlan?: WorkoutPlan | null;
  templates?: PlanTemplate[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const WorkoutPlanModal: React.FC<WorkoutPlanModalProps> = ({
  open,
  actor,
  member,
  existingPlan = null,
  templates: initialTemplates,
  onClose,
  onSaved,
}) => {
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [scheduleSummary, setScheduleSummary] = useState('');
  const [instructions, setInstructions] = useState('');
  const [dietNotes, setDietNotes] = useState('');
  const [exercisesText, setExercisesText] = useState('');
  const [templates, setTemplates] = useState<PlanTemplate[]>(initialTemplates ?? []);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    if (initialTemplates) {
      setTemplates(initialTemplates);
      return;
    }
    if (actor.role === 'coach' || actor.role === 'admin') {
      listPlanTemplates(actor)
        .then(setTemplates)
        .catch(() => setTemplates([]));
    }
  }, [open, initialTemplates, actor]);

  useEffect(() => {
    if (!open) return;
    if (existingPlan) {
      setTitle(existingPlan.title);
      setGoal(existingPlan.goal);
      setScheduleSummary(existingPlan.scheduleSummary);
      setInstructions(existingPlan.instructions);
      setDietNotes(existingPlan.dietNotes || '');
      setExercisesText(existingPlan.exercises.join('\n'));
    } else {
      setTitle('');
      setGoal(member?.goal ?? '');
      setScheduleSummary('4 أيام أسبوعياً — Push / Pull / Legs + كارديو');
      setInstructions('');
      setDietNotes('');
      setExercisesText('');
    }
    setSelectedTemplateId('');
    setSaveAsTemplate(false);
    setError(null);
  }, [open, existingPlan, member]);

  if (!open || !member) return null;

  const handleApplyTemplateSelection = (templateId: string) => {
    setSelectedTemplateId(templateId);
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setTitle(tpl.title);
    setGoal(tpl.goal);
    setScheduleSummary(tpl.scheduleSummary);
    setInstructions(tpl.instructions);
    setDietNotes(tpl.dietNotes || '');
    setExercisesText(tpl.exercises.join('\n'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const exercises = exercisesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    setSubmitting(true);
    try {
      const coachId =
        actor.role === 'coach'
          ? getCoachIdForUser(actor)
          : existingPlan?.coachId || member.assignedCoachId || getCoachIdForUser(actor);
      const coachName =
        actor.role === 'coach'
          ? actor.fullName || actor.username
          : existingPlan?.coachName || member.assignedCoachName || actor.fullName || actor.username;

      const { queuedOffline } = await saveWorkoutPlan(actor, {
        id: existingPlan?.id,
        memberId: member.id,
        memberName: member.fullName,
        coachId,
        coachName,
        title,
        goal,
        scheduleSummary,
        instructions,
        dietNotes,
        exercises,
      });

      if (saveAsTemplate) {
        await savePlanTemplate(actor, {
          coachId,
          coachName,
          title,
          goal,
          scheduleSummary,
          instructions,
          dietNotes,
          exercises,
        });
      }

      onSaved(
        queuedOffline
          ? 'تم حفظ خطة التمرين محلياً وستظهر للمتدرب فور عودة الاتصال.'
          : saveAsTemplate
            ? `تم حفظ خطة التمرين للعضو ${member.fullName} وحفظ نسخة منها في قوالبك القابلة لإعادة الاستخدام.`
            : `تم حفظ خطة التمرين للعضو ${member.fullName} بنجاح وستظهر فوراً في بوابة المتدرب.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ خطة التمرين.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      aria-labelledby="workout-plan-modal-title"
      onClick={onClose}
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-6">
        <div
          className="w-full max-w-lg rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
                <ClipboardList className="h-5 w-5" />
              </div>
              <div>
                <h2 id="workout-plan-modal-title" className="text-base font-extrabold text-white">
                  {existingPlan ? 'تحديث خطة التمرين' : 'إضافة خطة تمرين وتعليمات'}
                </h2>
                <p className="text-xs text-zinc-400">المتدرب: {member.fullName}</p>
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

          <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
                {error}
              </div>
            )}

            {templates.length > 0 && (
              <div className="rounded-xl border border-[#C9A84C]/25 bg-black/70 p-3 space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-bold text-[#C9A84C]">
                  <BookTemplate className="h-3.5 w-3.5" />
                  <span>استيراد سريع من قالب محفوظ (اختياري)</span>
                </label>
                <select
                  value={selectedTemplateId}
                  onChange={(e) => handleApplyTemplateSelection(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-white/15 bg-[#0D0D0D] px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="">— اختر قالباً لتعبئة الحقول تلقائياً —</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.title} ({tpl.exercises.length} تمرين)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                عنوان البرنامج التدريبي <span className="text-[#A52A2A]">*</span>
              </label>
              <input
                type="text"
                required
                minLength={ATTENDANCE_VALIDATION_LIMITS.workoutTitleMin}
                maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutTitleMax}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: برنامج تضخيم عضلي — المرحلة الأولى"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">الهدف</label>
                <input
                  type="text"
                  maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutGoalMax}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="زيادة الكتلة / حرق الدهون"
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  توزيع أيام التمرين
                </label>
                <input
                  type="text"
                  maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutScheduleMax}
                  value={scheduleSummary}
                  onChange={(e) => setScheduleSummary(e.target.value)}
                  placeholder="السبت، الإثنين، الأربعاء، الخميس"
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                قائمة التمارين (اكتب كل تمرين في سطر منفصل)
              </label>
              <textarea
                rows={5}
                value={exercisesText}
                onChange={(e) => setExercisesText(e.target.value)}
                placeholder={'بنش برس بار 4×10\nسحب عالي ظهر 4×12\nسكوات 4×10\nمشي سريع 20 دقيقة'}
                className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm leading-relaxed text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                تعليمات وتوجيهات المدرب (الإحماء والأداء)
              </label>
              <textarea
                rows={3}
                maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="احرص على الإحماء 10 دقائق والالتزام بالراحة 60-90 ثانية بين المجموعات..."
                className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                ملاحظات النظام الغذائي (الدايت والتغذية)
              </label>
              <textarea
                rows={3}
                maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax}
                value={dietNotes}
                onChange={(e) => setDietNotes(e.target.value)}
                placeholder="مثال: 140 جم بروتين يومياً، تقليل السكريات، شرب 3 لتر ماء..."
                className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-zinc-800 bg-black/50 px-3.5 py-2.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={saveAsTemplate}
                onChange={(e) => setSaveAsTemplate(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-700 accent-[#C9A84C]"
              />
              <span>حفظ نسخة أيضاً في قوالبي القابلة لإعادة الاستخدام لمتدربين آخرين</span>
            </label>

            <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                حفظ وإرسال للمتدرب
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
