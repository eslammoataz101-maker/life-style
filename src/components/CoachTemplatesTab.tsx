import React, { useEffect, useState } from 'react';
import {
  Archive,
  BookTemplate,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Loader2,
  Plus,
  Send,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  ATTENDANCE_VALIDATION_LIMITS,
  type MemberProfile,
  type PlanTemplate,
  type WorkoutPlan,
} from '../types/gym';
import {
  applyPlanTemplateToTrainee,
  archivePlanTemplate,
  savePlanTemplate,
} from '../services/coachPortalService';

interface CoachTemplatesTabProps {
  coach: UserAccount;
  templates: PlanTemplate[];
  assignedMembers: MemberProfile[];
  workoutPlans: WorkoutPlan[];
  todayPlanCompletions: Record<string, number[]>;
  onRefresh: () => Promise<void> | void;
  onEditMemberPlan: (member: MemberProfile, existingPlan: WorkoutPlan | null) => void;
  onFeedback: (message: string) => void;
  onError: (message: string) => void;
}

export const CoachTemplatesTab: React.FC<CoachTemplatesTabProps> = ({
  coach,
  templates,
  assignedMembers,
  workoutPlans,
  todayPlanCompletions,
  onRefresh,
  onEditMemberPlan,
  onFeedback,
  onError,
}) => {
  // Template create/edit modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<PlanTemplate | null>(null);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [scheduleSummary, setScheduleSummary] = useState('');
  const [instructions, setInstructions] = useState('');
  const [dietNotes, setDietNotes] = useState('');
  const [exercisesText, setExercisesText] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // Apply template to trainee modal state
  const [applyingTemplate, setApplyingTemplate] = useState<PlanTemplate | null>(null);
  const [targetMemberId, setTargetMemberId] = useState('');
  const [replaceExistingPlan, setReplaceExistingPlan] = useState(true);
  const [applyingBusy, setApplyingBusy] = useState(false);

  // Archive confirmation state
  const [archivingTemplate, setArchivingTemplate] = useState<PlanTemplate | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (applyingTemplate) setApplyingTemplate(null);
        else if (archivingTemplate) setArchivingTemplate(null);
        else if (editorOpen) setEditorOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editorOpen, applyingTemplate, archivingTemplate]);

  const openCreateTemplate = () => {
    setEditingTemplate(null);
    setTitle('');
    setGoal('');
    setScheduleSummary('4 أيام أسبوعياً — Push / Pull / Legs');
    setInstructions('');
    setDietNotes('');
    setExercisesText('');
    setEditorOpen(true);
  };

  const openEditTemplate = (tpl: PlanTemplate) => {
    setEditingTemplate(tpl);
    setTitle(tpl.title);
    setGoal(tpl.goal);
    setScheduleSummary(tpl.scheduleSummary);
    setInstructions(tpl.instructions);
    setDietNotes(tpl.dietNotes);
    setExercisesText(tpl.exercises.join('\n'));
    setEditorOpen(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTpl(true);
    try {
      const exercises = exercisesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const { queuedOffline } = await savePlanTemplate(coach, {
        id: editingTemplate?.id,
        title,
        goal,
        scheduleSummary,
        instructions,
        dietNotes,
        exercises,
      });
      setEditorOpen(false);
      onFeedback(
        queuedOffline
          ? 'تم حفظ القالب محلياً وسيتم مزامنته عند عودة الشبكة.'
          : editingTemplate
            ? 'تم تحديث القالب التدريبي بنجاح.'
            : 'تم إنشاء القالب التدريبي الجديد بنجاح.'
      );
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر حفظ القالب التدريبي.');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleConfirmApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyingTemplate || !targetMemberId) return;
    const member = assignedMembers.find((m) => m.id === targetMemberId);
    if (!member) {
      onError('يرجى اختيار متدرب معيّن من القائمة.');
      return;
    }

    setApplyingBusy(true);
    try {
      const existingPlan = replaceExistingPlan
        ? workoutPlans.find((p) => p.memberId === member.id && p.active) ?? null
        : null;
      const { queuedOffline } = await applyPlanTemplateToTrainee(
        coach,
        applyingTemplate,
        member,
        existingPlan
      );
      setApplyingTemplate(null);
      setTargetMemberId('');
      onFeedback(
        queuedOffline
          ? `تم تعيين القالب للمتدرب "${member.fullName}" محلياً بانتظار المزامنة.`
          : `تم تعيين القالب "${applyingTemplate.title}" للمتدرب "${member.fullName}" بنجاح.`
      );
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر تعيين القالب للمتدرب.');
    } finally {
      setApplyingBusy(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archivingTemplate) return;
    setArchiveBusy(true);
    try {
      await archivePlanTemplate(coach, archivingTemplate);
      setArchivingTemplate(null);
      onFeedback('تمت أرشفة القالب التدريبي.');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'تعذر أرشفة القالب.');
    } finally {
      setArchiveBusy(false);
    }
  };

  const activeAssigned = assignedMembers.filter((m) => m.active);
  const memberMap = new Map(assignedMembers.map((m) => [m.id, m]));

  return (
    <div className="space-y-6">
      {/* Reusable Templates Header & Grid */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <BookTemplate className="w-4 h-4 text-[#C9A84C]" />
              <span>قوالب الخطط التدريبية القابلة لإعادة الاستخدام ({templates.length})</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              أنشئ برامج جاهزة بالتمرين والدايت وطبّقها بنقرة واحدة على أي متدرب معيّن لك.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateTemplate}
            className="min-h-[42px] px-4 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>قالب جديد</span>
          </button>
        </div>

        {templates.length === 0 ? (
          <div className="rounded-xl border border-zinc-900 bg-black p-6 text-center space-y-2">
            <BookTemplate className="w-8 h-8 text-zinc-600 mx-auto" />
            <p className="text-sm font-bold text-white">لا توجد قوالب تدريبية محفوظة بعد</p>
            <p className="text-xs text-zinc-400">
              يمكنك إنشاء قوالب للتضخيم أو التنشيف أو اللياقة وتعيينها بسرعة لمتدربيك.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="rounded-xl border border-zinc-900 bg-black p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">{tpl.title}</h3>
                    <span className="text-[11px] font-semibold text-[#C9A84C] tabular-nums whitespace-nowrap">
                      استُخدم {tpl.usageCount}×
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    {[
                      tpl.goal || 'عام',
                      `${tpl.exercises.length} تمرين`,
                      tpl.scheduleSummary || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {tpl.exercises.length > 0 && (
                    <ul className="text-[11px] text-zinc-300 space-y-1 border-t border-zinc-900 pt-2">
                      {tpl.exercises.slice(0, 3).map((ex, i) => (
                        <li key={i} className="truncate">
                          • {ex}
                        </li>
                      ))}
                      {tpl.exercises.length > 3 && (
                        <li className="text-zinc-500">
                          +{tpl.exercises.length - 3} تمارين أخرى...
                        </li>
                      )}
                    </ul>
                  )}
                  {tpl.dietNotes && (
                    <p className="text-[11px] text-emerald-400/90 line-clamp-2">
                      التغذية: {tpl.dietNotes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-zinc-900 pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setApplyingTemplate(tpl);
                      setTargetMemberId(activeAssigned[0]?.id ?? '');
                      setReplaceExistingPlan(true);
                    }}
                    disabled={activeAssigned.length === 0}
                    className="flex-1 min-h-[38px] px-3 rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/25 disabled:opacity-40 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>تطبيق على متدرب</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditTemplate(tpl)}
                    aria-label={`تعديل ${tpl.title}`}
                    className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg border border-zinc-800 text-zinc-300 hover:border-[#C9A84C] hover:text-white inline-flex items-center justify-center cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setArchivingTemplate(tpl)}
                    aria-label={`أرشفة ${tpl.title}`}
                    className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg border border-zinc-800 text-zinc-400 hover:border-[#A52A2A] hover:text-[#e05252] inline-flex items-center justify-center cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Active Workout Plans Assigned to Coach's Trainees */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#C9A84C]" />
            <span>الخطط النشطة لمتدربيّ ({workoutPlans.length})</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            متابعة نسبة التزام المتدربين بتمارين اليوم وتحديث أي خطة مباشرة.
          </p>
        </div>

        {workoutPlans.length === 0 ? (
          <p className="text-xs text-zinc-500 rounded-xl border border-zinc-900 bg-black p-4">
            لم تقم بتعيين خطط تمرين بعد. يمكنك تعيين خطة من قائمة المتدربين أو بتطبيق قالب جاهز أعلاه.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {workoutPlans.map((plan) => {
              const member = memberMap.get(plan.memberId);
              const doneToday = (todayPlanCompletions[plan.id] ?? []).length;
              const totalEx = plan.exercises.length;
              const pct = totalEx > 0 ? Math.round((doneToday / totalEx) * 100) : 0;

              return (
                <div
                  key={plan.id}
                  className="rounded-xl border border-zinc-900 bg-black p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-white truncate">{plan.title}</p>
                      <p className="text-xs text-[#C9A84C] truncate mt-0.5">
                        المتدرب: {plan.memberName}
                      </p>
                    </div>
                    {member && (
                      <button
                        type="button"
                        onClick={() => onEditMemberPlan(member, plan)}
                        className="min-h-[34px] px-3 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] shrink-0 cursor-pointer"
                      >
                        تعديل
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] text-zinc-400">
                    {[plan.goal || null, plan.scheduleSummary || null, `${totalEx} تمرين`]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>

                  {totalEx > 0 && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] tabular-nums">
                        <span className="text-zinc-400">إنجاز تمارين اليوم</span>
                        <span className={doneToday > 0 ? 'text-emerald-400 font-bold' : 'text-zinc-500'}>
                          {doneToday} / {totalEx} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-400 transition-all"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create/Edit Template Modal */}
      {editorOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tpl-editor-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
          onClick={() => setEditorOpen(false)}
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-6">
            <div
              className="w-full max-w-lg rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
                <h3 id="tpl-editor-title" className="text-base font-extrabold text-white">
                  {editingTemplate ? 'تعديل القالب التدريبي' : 'إنشاء قالب تدريبي جديد'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  aria-label="إغلاق"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveTemplate} className="space-y-4 p-4 sm:p-6">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    عنوان القالب <span className="text-[#A52A2A]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={ATTENDANCE_VALIDATION_LIMITS.workoutTitleMin}
                    maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutTitleMax}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: برنامج تنشيف 4 أيام — مستوى متوسط"
                    className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-zinc-300">الهدف</label>
                    <input
                      type="text"
                      maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutGoalMax}
                      value={goal}
                      onChange={(e) => setGoal(e.target.value)}
                      placeholder="تنشيف / تضخيم / لياقة"
                      className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                      توزيع الأيام
                    </label>
                    <input
                      type="text"
                      maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutScheduleMax}
                      value={scheduleSummary}
                      onChange={(e) => setScheduleSummary(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    قائمة التمارين (تمرين في كل سطر)
                  </label>
                  <textarea
                    rows={5}
                    value={exercisesText}
                    onChange={(e) => setExercisesText(e.target.value)}
                    placeholder={'سكوات 4×10\nبنش برس 4×10\nسحب أرضي 4×12'}
                    className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    توجيهات الأداء والإحماء
                  </label>
                  <textarea
                    rows={2}
                    maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    ملاحظات النظام الغذائي
                  </label>
                  <textarea
                    rows={2}
                    maxLength={ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax}
                    value={dietNotes}
                    onChange={(e) => setDietNotes(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
                  <button
                    type="button"
                    onClick={() => setEditorOpen(false)}
                    className="min-h-[42px] px-4 rounded-xl border border-white/15 text-xs font-bold text-zinc-300 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingTpl}
                    className="min-h-[42px] px-5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    {savingTpl ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>حفظ القالب</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Apply Template to Trainee Modal */}
      {applyingTemplate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tpl-apply-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
          onClick={() => setApplyingTemplate(null)}
        >
          <div className="min-h-full flex items-start justify-center py-6">
            <div
              className="w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-5">
                <h3 id="tpl-apply-title" className="text-sm font-extrabold text-white">
                  تعيين قالب: {applyingTemplate.title}
                </h3>
                <button
                  type="button"
                  onClick={() => setApplyingTemplate(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleConfirmApply} className="p-4 sm:p-5 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    اختر المتدرب المعيّن لك
                  </label>
                  <select
                    required
                    value={targetMemberId}
                    onChange={(e) => setTargetMemberId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    <option value="">— اختر المتدرب —</option>
                    {activeAssigned.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName} ({m.phone})
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-black p-3 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceExistingPlan}
                    onChange={(e) => setReplaceExistingPlan(e.target.checked)}
                    className="h-4 w-4 accent-[#C9A84C]"
                  />
                  <span>تحديث أحدث خطة نشطة للمتدرب بدلاً من إضافة خطة ثانية</span>
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setApplyingTemplate(null)}
                    className="min-h-[40px] px-4 rounded-xl border border-zinc-800 text-xs font-bold text-zinc-300 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={applyingBusy || !targetMemberId}
                    className="min-h-[40px] px-5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {applyingBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>اعتماد وإرسال للمتدرب</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Archive Confirmation Modal */}
      {archivingTemplate && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
          onClick={() => setArchivingTemplate(null)}
        >
          <div className="min-h-full flex items-start justify-center py-8">
            <div
              className="w-full max-w-sm rounded-2xl border border-[#A52A2A]/50 bg-[#0D0D0D] p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-extrabold text-white">تأكيد أرشفة القالب</h3>
              <p className="text-xs text-zinc-300 leading-relaxed">
                هل تريد أرشفة القالب "{archivingTemplate.title}"؟ لن تتأثر الخطط المعيّنة سابقاً للمتدربين.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setArchivingTemplate(null)}
                  className="min-h-[38px] px-4 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  تراجع
                </button>
                <button
                  type="button"
                  disabled={archiveBusy}
                  onClick={() => void handleConfirmArchive()}
                  className="min-h-[38px] px-4 rounded-lg bg-[#A52A2A] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {archiveBusy ? 'جارٍ الأرشفة...' : 'نعم، أرشفة'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
