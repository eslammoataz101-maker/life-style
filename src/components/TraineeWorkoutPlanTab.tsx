import React, { useEffect, useState } from 'react';
import {
  Activity,
  Apple,
  Calendar,
  Check,
  ClipboardList,
  Loader2,
  Sparkles,
  Video,
} from 'lucide-react';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import type { WorkoutPlan } from '../types/gym';
import {
  listWorkoutCompletionsForDate,
  toggleWorkoutExerciseCompletion,
} from '../services/attendanceService';
import { addDaysToDateKey } from '../services/subscriptionsService';
import { getCairoTodayKey } from '../utils/validation';
import { ExerciseLibraryView } from './ExerciseLibraryView';

interface TraineeWorkoutPlanTabProps {
  userProfile: UserAccount;
  workoutPlans: WorkoutPlan[];
  coachNotes?: string;
  initialCompletions?: Record<string, number[]>;
  onNavigateExercises?: () => void;
}

export const TraineeWorkoutPlanTab: React.FC<TraineeWorkoutPlanTabProps> = ({
  userProfile,
  workoutPlans,
  coachNotes,
  initialCompletions = {},
  onNavigateExercises,
}) => {
  const todayKey = getCairoTodayKey();
  const yesterdayKey = addDaysToDateKey(todayKey, -1);

  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [completionsByPlan, setCompletionsByPlan] =
    useState<Record<string, number[]>>(initialCompletions);
  const [loadingDate, setLoadingDate] = useState(false);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showExerciseLibrary, setShowExerciseLibrary] = useState(false);

  useEffect(() => {
    if (selectedDate === todayKey) {
      setCompletionsByPlan(initialCompletions);
    }
  }, [initialCompletions, selectedDate, todayKey]);

  const memberId = getMemberIdForUser(userProfile);

  const handleSelectDate = async (dateKey: string) => {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateKey)) return;
    setSelectedDate(dateKey);
    setError(null);
    setLoadingDate(true);
    try {
      const map = await listWorkoutCompletionsForDate(userProfile, memberId, dateKey);
      setCompletionsByPlan(map);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل سجل التمارين لهذا اليوم.');
    } finally {
      setLoadingDate(false);
    }
  };

  const handleToggleExercise = async (plan: WorkoutPlan, exerciseIndex: number) => {
    const lockKey = `${plan.id}:${exerciseIndex}`;
    if (togglingKey === lockKey) return;

    const currentIndices = completionsByPlan[plan.id] ?? [];
    setTogglingKey(lockKey);
    setError(null);

    try {
      const { completedIndices } = await toggleWorkoutExerciseCompletion(userProfile, {
        memberId,
        planId: plan.id,
        dateKey: selectedDate,
        exerciseIndex,
        currentIndices,
      });
      setCompletionsByPlan((prev) => ({
        ...prev,
        [plan.id]: completedIndices,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ حالة التمرين.');
    } finally {
      setTogglingKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Day Switcher */}
      <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-[#C9A84C]" />
              <span>خطتي التدريبية والغذائية</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              علّم التمارين المنجزة يومياً لمتابعة التزامك مع مدربك
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSelectDate(todayKey)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                selectedDate === todayKey
                  ? 'bg-[#C9A84C] text-black'
                  : 'border border-zinc-800 bg-black text-zinc-300 hover:border-[#C9A84C]'
              }`}
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => void handleSelectDate(yesterdayKey)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                selectedDate === yesterdayKey
                  ? 'bg-[#C9A84C] text-black'
                  : 'border border-zinc-800 bg-black text-zinc-300 hover:border-[#C9A84C]'
              }`}
            >
              أمس
            </button>
            <div className="relative flex items-center">
              <Calendar className="h-3.5 w-3.5 text-zinc-400 pointer-events-none absolute right-2.5" />
              <input
                type="date"
                dir="ltr"
                value={selectedDate}
                max={todayKey}
                onChange={(e) => void handleSelectDate(e.target.value)}
                aria-label="تاريخ التمرين"
                className="min-h-[38px] rounded-lg border border-zinc-800 bg-black pr-8 pl-2.5 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">
            {error}
          </div>
        )}

        {loadingDate ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin text-[#C9A84C]" />
            جارٍ تحميل إنجاز اليوم المختار...
          </div>
        ) : workoutPlans.length === 0 ? (
          <div className="py-10 text-center space-y-2.5">
            <Activity className="mx-auto h-9 w-9 text-zinc-600" />
            <p className="text-sm font-bold text-zinc-300">لا توجد خطة تمرين مسجّلة لك بعد</p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              عندما يُعد مدربك برنامجك التدريبي وملاحظات التغذية، سيظهر هنا فوراً مع قائمة التمارين التفاعلية.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {workoutPlans.map((plan) => {
              const completedIndices = completionsByPlan[plan.id] ?? [];
              const completedSet = new Set(completedIndices);
              const totalCount = plan.exercises.length;
              const doneCount = plan.exercises.filter((_, idx) => completedSet.has(idx)).length;
              const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

              return (
                <article
                  key={plan.id}
                  className="rounded-2xl border border-[#C9A84C]/30 bg-black/60 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between border-b border-white/10 pb-3">
                    <div className="space-y-1">
                      <h3 className="text-base font-black text-[#C9A84C]">{plan.title}</h3>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                        <span>المدرب: كابتن {plan.coachName}</span>
                        {plan.goal && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-zinc-200">الهدف: {plan.goal}</span>
                          </>
                        )}
                      </div>
                      {plan.scheduleSummary && (
                        <p className="text-xs font-semibold text-zinc-300">
                          الجدول الأسبوعي: {plan.scheduleSummary}
                        </p>
                      )}
                    </div>

                    {totalCount > 0 && (
                      <div className="sm:text-left shrink-0 space-y-1">
                        <p className="text-xs font-extrabold text-white tabular-nums">
                          الإنجاز ({selectedDate}):{' '}
                          <span className="text-[#C9A84C]">
                            {doneCount}/{totalCount}
                          </span>{' '}
                          ({pct}%)
                        </p>
                        <div className="h-2 w-full sm:w-36 rounded-full bg-zinc-900 overflow-hidden">
                          <div
                            className="h-full bg-[#C9A84C] transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Instructions & Diet Notes */}
                  {(plan.instructions || plan.dietNotes) && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {plan.instructions && (
                        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 space-y-1.5">
                          <p className="text-xs font-bold text-[#C9A84C] flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>توجيهات التمرين والإحماء</span>
                          </p>
                          <p className="text-xs leading-relaxed text-zinc-300 whitespace-pre-line">
                            {plan.instructions}
                          </p>
                        </div>
                      )}

                      {plan.dietNotes && (
                        <div className="rounded-xl border border-emerald-900/60 bg-emerald-950/20 p-3.5 space-y-1.5">
                          <p className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                            <Apple className="h-3.5 w-3.5" />
                            <span>النظام الغذائي ونصائح التغذية</span>
                          </p>
                          <p className="text-xs leading-relaxed text-zinc-200 whitespace-pre-line">
                            {plan.dietNotes}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Checkable Exercises */}
                  {plan.exercises.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-zinc-400">
                        تمارين اليوم (اضغط على التمرين عند الانتهاء منه)
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {plan.exercises.map((ex, idx) => {
                          const checked = completedSet.has(idx);
                          const isBusy = togglingKey === `${plan.id}:${idx}`;
                          return (
                            <button
                              key={`${plan.id}-chk-${idx}`}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleExercise(plan, idx)}
                              aria-pressed={checked}
                              className={`min-h-[46px] w-full rounded-xl border px-3.5 py-2.5 text-right transition flex items-center gap-3 cursor-pointer ${
                                checked
                                  ? 'border-emerald-500/45 bg-emerald-950/30 text-emerald-100'
                                  : 'border-zinc-800 bg-zinc-950 text-zinc-200 hover:border-[#C9A84C]/60'
                              }`}
                            >
                              <span
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border text-xs font-black transition ${
                                  checked
                                    ? 'border-emerald-400 bg-emerald-400 text-black'
                                    : 'border-zinc-700 bg-black text-[#C9A84C]'
                                }`}
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : checked ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  idx + 1
                                )}
                              </span>
                              <span
                                className={`text-xs sm:text-sm leading-snug ${
                                  checked ? 'line-through opacity-80' : 'font-semibold'
                                }`}
                              >
                                {ex}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {coachNotes && (
          <div className="rounded-xl border border-white/10 bg-zinc-950 p-4 space-y-1">
            <p className="text-xs font-bold text-[#C9A84C]">ملاحظات المتابعة العامة من المدرب</p>
            <p className="text-xs sm:text-sm leading-relaxed text-zinc-300 whitespace-pre-line">
              {coachNotes}
            </p>
          </div>
        )}
      </div>

      {/* Inline Exercise Video Library Access */}
      <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C] shrink-0">
              <Video className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-white">
                مكتبة التمارين بالفيديو
              </h3>
              <p className="text-xs text-zinc-400">
                شاهد الشرح العملي وروابط الفيديو لكل تمرين حسب العضلة
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowExerciseLibrary((v) => !v)}
              className="min-h-[42px] px-4 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] cursor-pointer"
            >
              {showExerciseLibrary ? 'إخفاء المكتبة' : 'عرض المكتبة هنا'}
            </button>
            {onNavigateExercises && (
              <button
                type="button"
                onClick={onNavigateExercises}
                className="min-h-[42px] px-3.5 rounded-xl border border-zinc-800 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] cursor-pointer"
              >
                فتح في صفحة كاملة
              </button>
            )}
          </div>
        </div>

        {showExerciseLibrary && (
          <div className="pt-3 border-t border-white/10">
            <ExerciseLibraryView currentUser={userProfile} />
          </div>
        )}
      </div>
    </div>
  );
};
