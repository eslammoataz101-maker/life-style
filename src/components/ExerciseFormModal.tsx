import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Dumbbell, Loader2, Video, X } from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  EXERCISE_DIFFICULTY_LABELS_AR,
  EXERCISE_VALIDATION_LIMITS,
  MUSCLE_GROUP_LABELS_AR,
  type ExerciseDifficulty,
  type ExerciseItem,
  type MuscleGroup,
  type SportActivity,
} from '../types/gym';
import { parseVideoEmbed, saveExercise } from '../services/communityService';

interface ExerciseFormModalProps {
  actor: UserAccount;
  sports: SportActivity[];
  existing?: ExerciseItem | null;
  onClose: () => void;
  onSaved: (item: ExerciseItem, queuedOffline: boolean) => void;
}

const MUSCLE_OPTIONS = Object.entries(MUSCLE_GROUP_LABELS_AR) as [MuscleGroup, string][];
const DIFFICULTY_OPTIONS = Object.entries(EXERCISE_DIFFICULTY_LABELS_AR) as [
  ExerciseDifficulty,
  string,
][];

export const ExerciseFormModal: React.FC<ExerciseFormModalProps> = ({
  actor,
  sports,
  existing,
  onClose,
  onSaved,
}) => {
  const [title, setTitle] = useState(existing?.title ?? '');
  const [muscleGroup, setMuscleGroup] = useState<MuscleGroup>(existing?.muscleGroup ?? 'chest');
  const [sportId, setSportId] = useState(existing?.sportId ?? '');
  const [difficulty, setDifficulty] = useState<ExerciseDifficulty>(
    existing?.difficulty ?? 'beginner'
  );
  const [equipment, setEquipment] = useState(existing?.equipment ?? '');
  const [setsReps, setSetsReps] = useState(existing?.setsReps ?? '3 مجموعات × 10–12 تكرار');
  const [videoUrl, setVideoUrl] = useState(existing?.videoUrl ?? '');
  const [instructions, setInstructions] = useState(existing?.instructions ?? '');
  const [tips, setTips] = useState(existing?.tips ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const parsedVideo = parseVideoEmbed(videoUrl);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const selectedSport = sports.find((s) => s.id === sportId);
      const { item, queuedOffline } = await saveExercise(actor, {
        id: existing?.id,
        title,
        muscleGroup,
        sportId: selectedSport?.id ?? '',
        sportName: selectedSport?.name ?? '',
        difficulty,
        equipment,
        setsReps,
        videoUrl,
        instructions,
        tips,
      });
      onSaved(item, queuedOffline);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التمرين. حاول مرة أخرى.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="exercise-form-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-8">
        <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden shadow-2xl">
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2.5 min-w-0">
              <Dumbbell className="w-5 h-5 text-[#C9A84C] shrink-0" />
              <h2 id="exercise-form-title" className="text-base sm:text-lg font-extrabold text-white truncate">
                {existing ? 'تعديل تمرين في المكتبة' : 'إضافة تمرين جديد بالفيديو'}
              </h2>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="p-4 sm:p-6 space-y-4">
            {error && (
              <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 flex items-start gap-2 text-xs sm:text-sm text-red-200">
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300 block">
                اسم التمرين <span className="text-[#e05252]">*</span>
              </label>
              <input
                type="text"
                required
                minLength={EXERCISE_VALIDATION_LIMITS.titleMin}
                maxLength={EXERCISE_VALIDATION_LIMITS.titleMax}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: ضغط صدر مائل بالدمبل (Incline Dumbbell Press)"
                className="w-full min-h-[44px] px-3.5 rounded-lg bg-black border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">المجموعة العضلية</label>
                <select
                  value={muscleGroup}
                  onChange={(e) => setMuscleGroup(e.target.value as MuscleGroup)}
                  className="w-full min-h-[44px] px-3 rounded-lg bg-black border border-zinc-800 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  {MUSCLE_OPTIONS.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">مستوى الصعوبة</label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as ExerciseDifficulty)}
                  className="w-full min-h-[44px] px-3 rounded-lg bg-black border border-zinc-800 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  {DIFFICULTY_OPTIONS.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">النشاط المرتبط (اختياري)</label>
                <select
                  value={sportId}
                  onChange={(e) => setSportId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg bg-black border border-zinc-800 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="">عام (جميع الأنشطة)</option>
                  {sports
                    .filter((s) => s.active)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">الجهاز / الأداة المطلوبة</label>
                <input
                  type="text"
                  maxLength={EXERCISE_VALIDATION_LIMITS.equipmentMax}
                  value={equipment}
                  onChange={(e) => setEquipment(e.target.value)}
                  placeholder="مثال: بار أولمبي، دمبل، وزن الجسم..."
                  className="w-full min-h-[44px] px-3.5 rounded-lg bg-black border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-300 block">المجموعات والتكرارات المقترحة</label>
                <input
                  type="text"
                  maxLength={EXERCISE_VALIDATION_LIMITS.setsRepsMax}
                  value={setsReps}
                  onChange={(e) => setSetsReps(e.target.value)}
                  placeholder="مثال: 4 مجموعات × 10–12 تكرار"
                  className="w-full min-h-[44px] px-3.5 rounded-lg bg-black border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5 text-[#C9A84C]" />
                <span>رابط فيديو الشرح (YouTube / Vimeo / HTTPS)</span>
              </label>
              <input
                type="url"
                dir="ltr"
                maxLength={EXERCISE_VALIDATION_LIMITS.urlMax}
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                className="w-full min-h-[44px] px-3.5 rounded-lg bg-black border border-zinc-800 text-sm text-white text-left font-mono-num placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
              />
              {videoUrl.trim() && (
                <div className="text-[11px] flex items-center gap-1.5 pt-0.5">
                  {parsedVideo.provider === 'youtube' || parsedVideo.provider === 'vimeo' ? (
                    <span className="text-emerald-400 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      تم التعرف على فيديو {parsedVideo.provider === 'youtube' ? 'YouTube' : 'Vimeo'} وسيعمل داخل التطبيق مباشرةً.
                    </span>
                  ) : parsedVideo.isValidHttps ? (
                    <span className="text-[#C9A84C]">
                      رابط HTTPS آمن — سيُفتح الفيديو للمتدرب مباشرة عبر زر المشاهدة.
                    </span>
                  ) : (
                    <span className="text-[#e05252]">
                      الرابط يجب أن يبدأ بـ https:// بدون مسافات.
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300 block">خطوات الأداء الصحيح</label>
              <textarea
                rows={3}
                maxLength={EXERCISE_VALIDATION_LIMITS.instructionsMax}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="اشرح وضعية البداية ومسار الحركة والتنفس خطوة بخطوة..."
                className="w-full p-3 rounded-lg bg-black border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none resize-y"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300 block">
                نصائح الكابتن وتنبيهات السلامة
              </label>
              <textarea
                rows={2}
                maxLength={EXERCISE_VALIDATION_LIMITS.tipsMax}
                value={tips}
                onChange={(e) => setTips(e.target.value)}
                placeholder="مثال: تجنب تقويس أسفل الظهر واختر وزناً مناسباً للتحكم الكامل..."
                className="w-full p-3 rounded-lg bg-black border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none resize-y"
              />
            </div>

            <div className="pt-3 border-t border-zinc-900 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-300 hover:text-white cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-extrabold text-sm hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{existing ? 'حفظ التعديلات' : 'إضافة التمرين للمكتبة'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
