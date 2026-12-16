import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Dumbbell,
  Edit3,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  EXERCISE_DIFFICULTY_LABELS_AR,
  MUSCLE_GROUP_LABELS_AR,
  type ExerciseDifficulty,
  type ExerciseItem,
  type MuscleGroup,
  type SportActivity,
} from '../types/gym';
import {
  listExercises,
  parseVideoEmbed,
  seedStarterExercises,
  toggleExerciseArchive,
} from '../services/communityService';
import { listSportsPaginated } from '../services/sportsService';
import { ExerciseFormModal } from './ExerciseFormModal';

interface ExerciseLibraryViewProps {
  currentUser: UserAccount;
}

const MUSCLE_FILTERS: { key: MuscleGroup | 'all'; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'chest', label: 'الصدر' },
  { key: 'back', label: 'الظهر' },
  { key: 'legs', label: 'الأرجل' },
  { key: 'shoulders', label: 'الأكتاف' },
  { key: 'arms', label: 'الذراعين' },
  { key: 'core', label: 'البطن' },
  { key: 'full_body', label: 'الجسم كامل' },
  { key: 'combat', label: 'قتالي' },
  { key: 'cardio', label: 'كارديو' },
  { key: 'mobility', label: 'مرونة' },
];

const DIFFICULTY_STYLES: Record<ExerciseDifficulty, string> = {
  beginner: 'text-emerald-300 border-emerald-800/60 bg-emerald-950/40',
  intermediate: 'text-[#C9A84C] border-[#C9A84C]/40 bg-[#C9A84C]/10',
  advanced: 'text-red-300 border-[#A52A2A]/60 bg-[#A52A2A]/15',
};

export const ExerciseLibraryView: React.FC<ExerciseLibraryViewProps> = ({ currentUser }) => {
  const canManage = currentUser.role === 'admin' || currentUser.role === 'coach';

  const [items, setItems] = useState<ExerciseItem[]>([]);
  const [sports, setSports] = useState<SportActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleGroup | 'all'>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<ExerciseDifficulty | 'all'>('all');
  const [includeArchived, setIncludeArchived] = useState(false);

  const [selectedExercise, setSelectedExercise] = useState<ExerciseItem | null>(null);
  const [editingExercise, setEditingExercise] = useState<ExerciseItem | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState<ExerciseItem | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [exRes, spRes] = await Promise.all([
        listExercises(currentUser, { includeArchived }),
        listSportsPaginated(currentUser, { statusFilter: 'active', pageSize: 50 }).catch(() => ({
          items: [] as SportActivity[],
        })),
      ]);
      setItems(exRes.items);
      setSports(spRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل مكتبة التمارين.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, includeArchived]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedExercise && !confirmArchive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        setSelectedExercise(null);
        setConfirmArchive(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedExercise, confirmArchive, busyAction]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (muscleFilter !== 'all' && item.muscleGroup !== muscleFilter) return false;
      if (difficultyFilter !== 'all' && item.difficulty !== difficultyFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.titleLower} ${item.equipment} ${item.sportName} ${MUSCLE_GROUP_LABELS_AR[item.muscleGroup]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, muscleFilter, difficultyFilter, search]);

  const handleSeedStarter = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const { count, queuedOffline } = await seedStarterExercises(currentUser);
      setToast(
        queuedOffline
          ? `تم حفظ ${count} تمارين أساسية محلياً وسيتم مزامنتها فور عودة الاتصال.`
          : `تمت إضافة ${count} تمارين أساسية بالفيديو إلى المكتبة بنجاح.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة التمارين الأساسية.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmArchiveToggle = async () => {
    if (!confirmArchive) return;
    setBusyAction(true);
    setError(null);
    try {
      const nextActive = !confirmArchive.active;
      await toggleExerciseArchive(currentUser, confirmArchive, nextActive);
      setToast(
        nextActive
          ? `تمت استعادة التمرين «${confirmArchive.title}» إلى المكتبة.`
          : `تمت أرشفة التمرين «${confirmArchive.title}».`
      );
      setConfirmArchive(null);
      setSelectedExercise(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة التمرين.');
    } finally {
      setBusyAction(false);
    }
  };

  const activePlayerVideo = selectedExercise ? parseVideoEmbed(selectedExercise.videoUrl) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C9A84C]">مكتبة الأداء الصحيح · فيديو وشرح مفصّل</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">مكتبة التمارين بالفيديو</h1>
          <p className="text-sm text-zinc-400">
            تصفّح التمارين حسب المجموعة العضلية ومستوى الخبرة، وشاهد الشرح بالفيديو ونصائح الكابتن للأداء الآمن.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-extrabold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة تمرين</span>
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3.5 flex items-center justify-between gap-3 text-sm text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toast}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs text-emerald-300 hover:text-white cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-sm text-red-200">
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Search & Filters */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم التمرين، العضلة، أو الجهاز..."
              className="w-full min-h-[44px] pr-10 pl-3.5 rounded-lg bg-black border border-zinc-800 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <select
            aria-label="تصفية حسب مستوى الصعوبة"
            value={difficultyFilter}
            onChange={(e) => setDifficultyFilter(e.target.value as ExerciseDifficulty | 'all')}
            className="min-h-[44px] px-3.5 rounded-lg bg-black border border-zinc-800 text-sm text-white focus:border-[#C9A84C] focus:outline-none sm:w-44"
          >
            <option value="all">كل المستويات</option>
            <option value="beginner">مبتدئ</option>
            <option value="intermediate">متوسط</option>
            <option value="advanced">متقدم</option>
          </select>

          {canManage && (
            <label className="min-h-[44px] px-3.5 rounded-lg bg-black border border-zinc-800 flex items-center gap-2 text-xs text-zinc-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="w-4 h-4 accent-[#C9A84C]"
              />
              <span>إظهار المؤرشف</span>
            </label>
          )}
        </div>

        {/* Muscle Group Horizontal Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {MUSCLE_FILTERS.map((f) => {
            const active = muscleFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setMuscleFilter(f.key)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#C9A84C] text-black'
                    : 'bg-black border border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden animate-pulse"
            >
              <div className="aspect-video bg-zinc-900" />
              <div className="p-4 space-y-2.5">
                <div className="h-4 w-3/4 rounded bg-zinc-900" />
                <div className="h-3 w-1/2 rounded bg-zinc-900" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 sm:p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#C9A84C]/10 border border-[#C9A84C]/30 flex items-center justify-center mx-auto">
            <Video className="w-7 h-7 text-[#C9A84C]" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-lg font-extrabold text-white">مكتبة التمارين فارغة حالياً</h2>
            <p className="text-sm text-zinc-400">
              {canManage
                ? 'ابدأ بإضافة تمارينك المفضلة مع روابط الفيديو، أو أضف حزمة البداية الجاهزة (8 تمارين أساسية بالفيديو) بضغطة واحدة.'
                : 'سيقوم المدربون بإضافة تمارين وشروحات فيديو قريباً.'}
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleSeedStarter()}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-extrabold text-sm hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                {busyAction ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>إضافة 8 تمارين أساسية بالفيديو</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-bold text-white hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة تمرين يدوياً</span>
              </button>
            </div>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
          <p className="text-sm font-bold text-white">لا توجد تمارين مطابقة للبحث أو الفلتر</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setMuscleFilter('all');
              setDifficultyFilter('all');
            }}
            className="text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer"
          >
            إعادة ضبط الفلاتر
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4">
          {filtered.map((item) => {
            const videoInfo = parseVideoEmbed(item.videoUrl);
            const thumb = item.thumbnailUrl || videoInfo.autoThumbnailUrl || '';
            return (
              <article
                key={item.id}
                className={`rounded-xl border bg-[#0b0b0d] overflow-hidden flex flex-col transition-colors ${
                  item.active
                    ? 'border-zinc-900 hover:border-[#C9A84C]/50'
                    : 'border-zinc-900/70 opacity-70'
                }`}
              >
                {/* Video Poster / Thumbnail */}
                <button
                  type="button"
                  onClick={() => setSelectedExercise(item)}
                  className="relative aspect-video w-full bg-zinc-950 overflow-hidden group cursor-pointer text-right"
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={item.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-950 via-black to-[#C9A84C]/10">
                      <Dumbbell className="w-9 h-9 text-[#C9A84C]/70" />
                      <span className="text-[11px] text-zinc-500">
                        {MUSCLE_GROUP_LABELS_AR[item.muscleGroup]}
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="w-12 h-12 rounded-full bg-[#C9A84C] text-black flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform">
                      <Play className="w-5 h-5 fill-black mr-0.5" />
                    </span>
                  </div>
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-black/80 border border-zinc-800 text-[10px] font-bold text-[#C9A84C]">
                      {MUSCLE_GROUP_LABELS_AR[item.muscleGroup]}
                    </span>
                    {!item.active && (
                      <span className="px-2 py-0.5 rounded bg-[#A52A2A]/90 text-[10px] font-bold text-white">
                        مؤرشف
                      </span>
                    )}
                  </div>
                  {item.videoUrl && (
                    <span className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded bg-black/80 text-[10px] font-semibold text-zinc-200 inline-flex items-center gap-1">
                      <Video className="w-3 h-3 text-[#C9A84C]" />
                      <span>فيديو</span>
                    </span>
                  )}
                </button>

                {/* Card Body */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-sm font-extrabold text-white leading-snug line-clamp-2">
                        {item.title}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`px-2 py-0.5 rounded border font-bold ${DIFFICULTY_STYLES[item.difficulty]}`}
                      >
                        {EXERCISE_DIFFICULTY_LABELS_AR[item.difficulty]}
                      </span>
                      {item.sportName && (
                        <span className="px-2 py-0.5 rounded border border-zinc-800 bg-black text-zinc-300">
                          {item.sportName}
                        </span>
                      )}
                      {item.pendingSync && (
                        <span className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-700/50 text-amber-300">
                          بانتظار المزامنة
                        </span>
                      )}
                    </div>

                    {item.setsReps && (
                      <p className="text-xs text-[#C9A84C] font-semibold">{item.setsReps}</p>
                    )}
                    {item.equipment && (
                      <p className="text-xs text-zinc-400 truncate">الأداة: {item.equipment}</p>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-zinc-900 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedExercise(item)}
                      className="min-h-[38px] px-3 rounded-lg bg-zinc-900 hover:bg-[#C9A84C] hover:text-black text-xs font-bold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>مشاهدة الشرح</span>
                    </button>

                    {canManage && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEditingExercise(item)}
                          aria-label={`تعديل ${item.title}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#C9A84C] hover:border-[#C9A84C]/60 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmArchive(item)}
                          aria-label={item.active ? `أرشفة ${item.title}` : `استعادة ${item.title}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#e05252] hover:border-[#A52A2A]/60 cursor-pointer"
                        >
                          {item.active ? (
                            <Archive className="w-3.5 h-3.5" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Exercise Detail & Video Player Modal */}
      {selectedExercise && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exercise-detail-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedExercise(null);
          }}
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-8">
            <div className="w-full max-w-3xl rounded-2xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden shadow-2xl">
              <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#C9A84C] font-bold">
                    <span>{MUSCLE_GROUP_LABELS_AR[selectedExercise.muscleGroup]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{EXERCISE_DIFFICULTY_LABELS_AR[selectedExercise.difficulty]}</span>
                    {selectedExercise.sportName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-zinc-400">{selectedExercise.sportName}</span>
                      </>
                    )}
                  </div>
                  <h2
                    id="exercise-detail-title"
                    className="text-base sm:text-xl font-extrabold text-white mt-0.5"
                  >
                    {selectedExercise.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedExercise(null)}
                  aria-label="إغلاق"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-6 space-y-5">
                {/* Video Player or Safe External Link */}
                {activePlayerVideo?.embedUrl ? (
                  <div className="aspect-video w-full rounded-xl overflow-hidden border border-zinc-800 bg-black">
                    <iframe
                      src={activePlayerVideo.embedUrl}
                      title={selectedExercise.title}
                      className="w-full h-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                    />
                  </div>
                ) : selectedExercise.videoUrl && activePlayerVideo?.isValidHttps ? (
                  <div className="rounded-xl border border-zinc-800 bg-black p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-white">رابط فيديو خارجي للتمرين</p>
                      <p className="text-xs text-zinc-400">
                        افتح الفيديو في نافذة آمنة لمشاهدة شرح الأداء.
                      </p>
                    </div>
                    <a
                      href={selectedExercise.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-extrabold text-sm hover:bg-[#d8ba63] inline-flex items-center justify-center gap-2 shrink-0"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>تشغيل الفيديو</span>
                    </a>
                  </div>
                ) : (
                  <div className="rounded-xl border border-zinc-900 bg-black p-4 text-xs text-zinc-500 text-center">
                    لا يوجد فيديو مرفق لهذا التمرين حالياً — راجع خطوات الأداء التفصيلية بالأسفل.
                  </div>
                )}

                {/* Quick Specs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-zinc-900 bg-black p-3.5 space-y-1">
                    <p className="text-[11px] text-zinc-500">المجموعات والتكرارات المقترحة</p>
                    <p className="text-sm font-bold text-[#C9A84C]">
                      {selectedExercise.setsReps || 'حسب توجيهات المدرب'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-zinc-900 bg-black p-3.5 space-y-1">
                    <p className="text-[11px] text-zinc-500">الأداة / الجهاز</p>
                    <p className="text-sm font-bold text-white">
                      {selectedExercise.equipment || 'وزن الجسم / غير محدد'}
                    </p>
                  </div>
                </div>

                {/* Instructions */}
                {selectedExercise.instructions && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-bold text-zinc-300">خطوات الأداء الصحيح</h3>
                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-line rounded-xl border border-zinc-900 bg-black p-4">
                      {selectedExercise.instructions}
                    </p>
                  </div>
                )}

                {/* Coach Tips */}
                {selectedExercise.tips && (
                  <div className="rounded-xl border border-[#C9A84C]/30 bg-[#C9A84C]/5 p-4 space-y-1">
                    <h3 className="text-xs font-extrabold text-[#C9A84C]">نصيحة الكابتن للسلامة</h3>
                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-line">
                      {selectedExercise.tips}
                    </p>
                  </div>
                )}

                {/* Footer Actions */}
                <div className="pt-3 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedExercise.videoUrl && activePlayerVideo?.isValidHttps && (
                      <a
                        href={selectedExercise.videoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3.5 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>فتح الرابط الأصلي</span>
                      </a>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedExercise;
                          setSelectedExercise(null);
                          setEditingExercise(target);
                        }}
                        className="min-h-[40px] px-3.5 rounded-lg border border-zinc-800 text-xs font-semibold text-white hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل التمرين</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedExercise(null)}
                    className="min-h-[40px] px-4 rounded-lg bg-zinc-900 text-xs font-bold text-white hover:bg-zinc-800 cursor-pointer"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {(showCreateModal || editingExercise) && (
        <ExerciseFormModal
          actor={currentUser}
          sports={sports}
          existing={editingExercise}
          onClose={() => {
            setShowCreateModal(false);
            setEditingExercise(null);
          }}
          onSaved={(saved, queuedOffline) => {
            setShowCreateModal(false);
            setEditingExercise(null);
            setToast(
              queuedOffline
                ? `تم حفظ «${saved.title}» محلياً بانتظار عودة الاتصال.`
                : `تم حفظ التمرين «${saved.title}» بنجاح.`
            );
            void loadData();
          }}
        />
      )}

      {/* Archive / Restore Confirmation Modal */}
      {confirmArchive && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyAction) setConfirmArchive(null);
          }}
        >
          <div className="min-h-full flex items-start justify-center py-8">
            <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#0b0b0d] p-5 space-y-4">
              <h3 className="text-base font-extrabold text-white">
                {confirmArchive.active ? 'تأكيد أرشفة التمرين' : 'استعادة التمرين'}
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {confirmArchive.active
                  ? `هل تريد أرشفة التمرين «${confirmArchive.title}»؟ سيتم إخفاؤه عن المتدربين مع الاحتفاظ به في السجل دون حذف نهائي.`
                  : `هل تريد إعادة تفعيل التمرين «${confirmArchive.title}» ليظهر مجدداً لجميع المتدربين؟`}
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setConfirmArchive(null)}
                  className="min-h-[42px] px-4 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleConfirmArchiveToggle()}
                  className={`min-h-[42px] px-4 rounded-lg text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer ${
                    confirmArchive.active
                      ? 'bg-[#A52A2A] text-white hover:bg-[#b83232]'
                      : 'bg-[#C9A84C] text-black hover:bg-[#d8ba63]'
                  }`}
                >
                  {busyAction && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{confirmArchive.active ? 'تأكيد الأرشفة' : 'استعادة'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
