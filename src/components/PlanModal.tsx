import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Dumbbell,
  Hash,
  PauseCircle,
  Ticket,
  X,
} from 'lucide-react';
import { createPlan, updatePlan } from '../services/plansService';
import { listSportsForSelection } from '../services/sportsService';
import type { UserAccount } from '../types/auth';
import {
  PLAN_VALIDATION_LIMITS,
  type PlanType,
  type SportActivity,
  type SubscriptionPlan,
} from '../types/gym';
import {
  formatEGP,
  parseLocalizedFloat,
  parseLocalizedInt,
  translateFirebaseAuthError,
} from '../utils/validation';
import { SportIcon } from './SportIcon';

interface PlanModalProps {
  actorProfile: UserAccount;
  editingPlan: SubscriptionPlan | null;
  onClose: () => void;
  onSaved: (queuedOffline: boolean) => void;
}

const DURATION_PRESETS = [
  { days: 30, label: 'شهر (30 يوم)' },
  { days: 90, label: '3 شهور (90)' },
  { days: 180, label: '6 شهور (180)' },
  { days: 365, label: 'سنة (365)' },
];

const SESSION_PRESETS = [
  { count: 8, label: '8 حصص' },
  { count: 12, label: '12 حصة' },
  { count: 20, label: '20 حصة' },
  { count: 30, label: '30 حصة' },
];

export const PlanModal: React.FC<PlanModalProps> = ({
  actorProfile,
  editingPlan,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(editingPlan);

  const [name, setName] = useState(editingPlan?.name ?? '');
  const [type, setType] = useState<PlanType>(editingPlan?.type ?? 'duration');
  const [durationDaysRaw, setDurationDaysRaw] = useState(
    editingPlan
      ? String(editingPlan.durationDays)
      : '30'
  );
  const [sessionCountRaw, setSessionCountRaw] = useState(
    editingPlan && editingPlan.type === 'sessions'
      ? String(editingPlan.sessionCount)
      : '12'
  );
  const [priceRaw, setPriceRaw] = useState(
    editingPlan ? String(editingPlan.priceEgp) : ''
  );
  const [freezeDaysRaw, setFreezeDaysRaw] = useState(
    String(editingPlan?.allowedFreezeDays ?? 7)
  );
  const [description, setDescription] = useState(editingPlan?.description ?? '');
  const [active, setActive] = useState(editingPlan?.active ?? true);
  const [selectedSportIds, setSelectedSportIds] = useState<string[]>(
    editingPlan?.sportIds ?? []
  );

  const [sports, setSports] = useState<SportActivity[]>([]);
  const [loadingSports, setLoadingSports] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void listSportsForSelection(actorProfile, true)
      .then((list) => {
        if (mounted) setSports(list);
      })
      .catch(() => {
        if (mounted) setSports([]);
      })
      .finally(() => {
        if (mounted) setLoadingSports(false);
      });
    return () => {
      mounted = false;
    };
  }, [actorProfile]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  // Keep any archived sports that were already attached to an existing plan visible so editing doesn't silently drop them
  const archivedAttachedSports = useMemo(() => {
    if (!editingPlan) return [];
    const activeSet = new Set(sports.map((s) => s.id));
    return editingPlan.sportIds
      .map((id, idx) => ({ id, name: editingPlan.sportNames[idx] || id }))
      .filter((item) => !activeSet.has(item.id));
  }, [editingPlan, sports]);

  const parsedPricePreview = useMemo(() => {
    const val = parseLocalizedFloat(priceRaw);
    if (!Number.isFinite(val) || val < 0 || val > PLAN_VALIDATION_LIMITS.priceEgpMax) {
      return null;
    }
    return formatEGP(val);
  }, [priceRaw]);

  const toggleSport = (id: string) => {
    setSelectedSportIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSwitchType = (nextType: PlanType) => {
    setType(nextType);
    if (nextType === 'duration') {
      const currentDays = parseLocalizedInt(durationDaysRaw);
      if (!Number.isFinite(currentDays) || currentDays < 1) {
        setDurationDaysRaw('30');
      }
    } else {
      const currentSessions = parseLocalizedInt(sessionCountRaw);
      if (!Number.isFinite(currentSessions) || currentSessions < 1) {
        setSessionCountRaw('12');
      }
      // For a brand-new session plan switching from default 30-day duration, keep optional validity clear (0 = مفتوحة) or let user edit
      if (!isEdit && durationDaysRaw === '30') {
        setDurationDaysRaw('0');
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedDuration =
      type === 'duration'
        ? parseLocalizedInt(durationDaysRaw)
        : durationDaysRaw.trim() === ''
          ? 0
          : parseLocalizedInt(durationDaysRaw);
    const parsedSessions = type === 'sessions' ? parseLocalizedInt(sessionCountRaw) : 0;
    const parsedPrice = parseLocalizedFloat(priceRaw);
    const parsedFreeze = freezeDaysRaw.trim() === '' ? 0 : parseLocalizedInt(freezeDaysRaw);

    if (type === 'duration') {
      if (
        !Number.isFinite(parsedDuration) ||
        parsedDuration < 1 ||
        parsedDuration > PLAN_VALIDATION_LIMITS.durationDaysMax
      ) {
        setError('يرجى إدخال مدة صحيحة للباقة بين 1 و1095 يوماً.');
        return;
      }
    } else {
      if (
        !Number.isFinite(parsedSessions) ||
        parsedSessions < 1 ||
        parsedSessions > PLAN_VALIDATION_LIMITS.sessionCountMax
      ) {
        setError('يرجى إدخال عدد حصص صحيح بين 1 و500 حصة.');
        return;
      }
      if (
        !Number.isFinite(parsedDuration) ||
        parsedDuration < 0 ||
        parsedDuration > PLAN_VALIDATION_LIMITS.durationDaysMax
      ) {
        setError('مدة صلاحية باقة الحصص يجب أن تكون بين 0 (مفتوحة) و1095 يوماً.');
        return;
      }
    }

    if (
      !Number.isFinite(parsedPrice) ||
      parsedPrice < PLAN_VALIDATION_LIMITS.priceEgpMin ||
      parsedPrice > PLAN_VALIDATION_LIMITS.priceEgpMax
    ) {
      setError('يرجى إدخال سعر صحيح بالجنيه المصري (بين 0 و500,000 ج.م).');
      return;
    }

    if (
      !Number.isFinite(parsedFreeze) ||
      parsedFreeze < PLAN_VALIDATION_LIMITS.allowedFreezeDaysMin ||
      parsedFreeze > PLAN_VALIDATION_LIMITS.allowedFreezeDaysMax
    ) {
      setError('أيام التجميد المسموحة يجب أن تكون رقماً صحيحاً بين 0 و180 يوماً.');
      return;
    }

    const sportLookup = new Map<string, string>(sports.map((s) => [s.id, s.name]));
    archivedAttachedSports.forEach((s) => {
      if (!sportLookup.has(s.id)) sportLookup.set(s.id, s.name);
    });

    const chosenSports = selectedSportIds
      .map((id) => ({ id, name: sportLookup.get(id) || '' }))
      .filter((s) => s.name.length > 0);

    if (chosenSports.length < PLAN_VALIDATION_LIMITS.minSports) {
      setError('يرجى اختيار نشاط رياضي واحد على الأقل لهذه الباقة.');
      return;
    }

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const payload = {
        name,
        sports: chosenSports,
        type,
        durationDays: parsedDuration,
        sessionCount: parsedSessions,
        priceEgp: parsedPrice,
        allowedFreezeDays: parsedFreeze,
        description,
        active,
      };

      if (isEdit && editingPlan) {
        await updatePlan(actorProfile, editingPlan, payload);
      } else {
        await createPlan(actorProfile, payload);
      }
      onSaved(queuedOffline);
      onClose();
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
      aria-labelledby="plan-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-3 sm:py-8">
        <div className="w-full max-w-xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg border border-[#C9A84C]/30 bg-[#C9A84C]/10 flex items-center justify-center shrink-0">
                <Ticket className="w-4 h-4 text-[#C9A84C]" />
              </div>
              <div className="min-w-0">
                <h2 id="plan-modal-title" className="text-base sm:text-lg font-bold text-white truncate">
                  {isEdit ? 'تعديل باقة اشتراك' : 'إضافة باقة اشتراك جديدة'}
                </h2>
                <p className="text-xs text-zinc-400 truncate">
                  {isEdit
                    ? 'تحديث تفاصيل الباقة والأنشطة المشمولة والسعر وأيام التجميد.'
                    : 'حدد الأنشطة، نوع الباقة (مدة أو حصص)، السعر بالجنيه المصري، وحد التجميد.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Plan Name */}
            <div className="space-y-1.5">
              <label htmlFor="plan-name" className="block text-xs font-semibold text-zinc-300">
                اسم الباقة <span className="text-[#e05252]">*</span>
              </label>
              <input
                id="plan-name"
                type="text"
                required
                minLength={PLAN_VALIDATION_LIMITS.nameMin}
                maxLength={PLAN_VALIDATION_LIMITS.nameMax}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: اشتراك جيم شهري VIP، باقة 12 حصة ملاكمة..."
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            {/* Plan Type Segmented Selector */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-zinc-300">
                نظام الاحتساب <span className="text-[#e05252]">*</span>
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSwitchType('duration')}
                  aria-pressed={type === 'duration'}
                  className={`min-h-[44px] px-3 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    type === 'duration'
                      ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                      : 'border-zinc-800 bg-black text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <Calendar className="w-4 h-4 shrink-0" />
                  <span>بالمدة (أيام)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchType('sessions')}
                  aria-pressed={type === 'sessions'}
                  className={`min-h-[44px] px-3 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    type === 'sessions'
                      ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                      : 'border-zinc-800 bg-black text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <Hash className="w-4 h-4 shrink-0" />
                  <span>بعدد الحصص</span>
                </button>
              </div>
            </div>

            {/* Duration or Sessions Input + Quick Presets */}
            {type === 'duration' ? (
              <div className="space-y-2">
                <label htmlFor="plan-duration" className="block text-xs font-semibold text-zinc-300">
                  مدة الباقة (بالأيام) <span className="text-[#e05252]">*</span>
                </label>
                <input
                  id="plan-duration"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  required
                  value={durationDaysRaw}
                  onChange={(e) => setDurationDaysRaw(e.target.value)}
                  placeholder="30"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5">
                  {DURATION_PRESETS.map((preset) => (
                    <button
                      key={preset.days}
                      type="button"
                      onClick={() => setDurationDaysRaw(String(preset.days))}
                      className={`min-h-[34px] px-2.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                        parseLocalizedInt(durationDaysRaw) === preset.days
                          ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                          : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label htmlFor="plan-sessions" className="block text-xs font-semibold text-zinc-300">
                    عدد الحصص <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="plan-sessions"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    required
                    value={sessionCountRaw}
                    onChange={(e) => setSessionCountRaw(e.target.value)}
                    placeholder="12"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {SESSION_PRESETS.map((preset) => (
                      <button
                        key={preset.count}
                        type="button"
                        onClick={() => setSessionCountRaw(String(preset.count))}
                        className={`min-h-[32px] px-2 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                          parseLocalizedInt(sessionCountRaw) === preset.count
                            ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                            : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="plan-validity" className="block text-xs font-semibold text-zinc-300">
                    صلاحية الحصص بالأيام (0 = مفتوحة)
                  </label>
                  <input
                    id="plan-validity"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={durationDaysRaw}
                    onChange={(e) => setDurationDaysRaw(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                  />
                  <p className="text-[11px] text-zinc-500">
                    اتركه 0 إذا لم يكن لباقة الحصص تاريخ انتهاء محدد.
                  </p>
                </div>
              </div>
            )}

            {/* Price (EGP) & Allowed Freeze Days */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="plan-price" className="block text-xs font-semibold text-zinc-300">
                    السعر (ج.م) <span className="text-[#e05252]">*</span>
                  </label>
                  {parsedPricePreview && (
                    <span className="text-[11px] font-bold text-[#C9A84C] tabular-nums">
                      {parsedPricePreview}
                    </span>
                  )}
                </div>
                <input
                  id="plan-price"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  required
                  value={priceRaw}
                  onChange={(e) => setPriceRaw(e.target.value)}
                  placeholder="750"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="plan-freeze"
                  className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"
                >
                  <PauseCircle className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>أيام التجميد المسموحة</span>
                </label>
                <input
                  id="plan-freeze"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={freezeDaysRaw}
                  onChange={(e) => setFreezeDaysRaw(e.target.value)}
                  placeholder="7"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            {/* Included Sports Multi-Select */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Dumbbell className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>
                    الأنشطة المشمولة في الباقة <span className="text-[#e05252]">*</span>
                  </span>
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-zinc-500 tabular-nums">
                    تم اختيار {selectedSportIds.length}
                  </span>
                  {sports.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedSportIds(
                            Array.from(
                              new Set([
                                ...sports.map((s) => s.id),
                                ...archivedAttachedSports
                                  .filter((a) => selectedSportIds.includes(a.id))
                                  .map((a) => a.id),
                              ])
                            )
                          )
                        }
                        className="text-[#C9A84C] hover:underline cursor-pointer"
                      >
                        تحديد الكل
                      </button>
                      {selectedSportIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedSportIds([])}
                          className="text-zinc-400 hover:text-white cursor-pointer"
                        >
                          مسح
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {loadingSports ? (
                <div className="h-14 rounded-lg bg-zinc-900/60 animate-pulse" />
              ) : sports.length === 0 && archivedAttachedSports.length === 0 ? (
                <div className="rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3.5 text-xs text-[#f3dfb0] leading-relaxed">
                  لا توجد أنشطة رياضية نشطة حالياً. يرجى إضافة نشاط رياضي واحد على الأقل من قسم «الأنشطة» قبل إنشاء باقة جديدة.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto p-0.5">
                  {sports.map((sport) => {
                    const checked = selectedSportIds.includes(sport.id);
                    return (
                      <label
                        key={sport.id}
                        className={`min-h-[44px] px-3 py-2 rounded-lg border flex items-center gap-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#C9A84C]/70 bg-[#C9A84C]/10 text-white'
                            : 'border-zinc-900 bg-black text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSport(sport.id)}
                          className="w-4 h-4 rounded accent-[#C9A84C] shrink-0"
                        />
                        <SportIcon icon={sport.icon} color={sport.color} size="sm" boxed={false} />
                        <span className="text-xs font-semibold truncate">{sport.name}</span>
                      </label>
                    );
                  })}

                  {archivedAttachedSports.map((arch) => {
                    const checked = selectedSportIds.includes(arch.id);
                    return (
                      <label
                        key={arch.id}
                        className={`min-h-[44px] px-3 py-2 rounded-lg border flex items-center gap-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'border-zinc-600 bg-zinc-900 text-zinc-200'
                            : 'border-zinc-900 bg-black text-zinc-500'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSport(arch.id)}
                          className="w-4 h-4 rounded accent-[#C9A84C] shrink-0"
                        />
                        <span className="text-xs font-semibold truncate">
                          {arch.name} (مؤرشف)
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="plan-desc" className="block text-xs font-semibold text-zinc-300">
                  وصف ومميزات الباقة (اختياري)
                </label>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {description.length}/{PLAN_VALIDATION_LIMITS.descriptionMax}
                </span>
              </div>
              <textarea
                id="plan-desc"
                rows={3}
                maxLength={PLAN_VALIDATION_LIMITS.descriptionMax}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: تشمل الدخول الحر لصالة الحديد والكارديو مع متابعة قياسات شهرية."
                className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
              />
            </div>

            {/* Active Status */}
            <label className="flex items-center gap-3 text-sm text-zinc-200 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 rounded accent-[#C9A84C]"
              />
              <span>الباقة نشطة ومتاحة للاشتراكات الجديدة</span>
            </label>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-zinc-900">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || (sports.length === 0 && archivedAttachedSports.length === 0)}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? 'جارٍ الحفظ...'
                  : isEdit
                    ? 'حفظ التعديلات'
                    : 'إضافة الباقة'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
