import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Users, X } from 'lucide-react';
import { listCoachesForSelection } from '../services/authService';
import { createSportAsAdmin, updateSportAsAdmin } from '../services/sportsService';
import { getCoachIdForUser, type UserAccount } from '../types/auth';
import {
  SPORT_COLOR_SWATCHES,
  SPORT_ICON_OPTIONS,
  SPORT_VALIDATION_LIMITS,
  type SportActivity,
  type SportIconKey,
} from '../types/gym';
import { parseLocalizedInt, translateFirebaseAuthError } from '../utils/validation';
import { SportIcon } from './SportIcon';

interface SportModalProps {
  adminProfile: UserAccount;
  editingSport: SportActivity | null;
  onClose: () => void;
  onSaved: (queuedOffline: boolean) => void;
}

export const SportModal: React.FC<SportModalProps> = ({
  adminProfile,
  editingSport,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(editingSport);

  const [name, setName] = useState(editingSport?.name ?? '');
  const [icon, setIcon] = useState<SportIconKey>(editingSport?.icon ?? 'dumbbell');
  const [color, setColor] = useState(editingSport?.color ?? '#C9A84C');
  const [description, setDescription] = useState(editingSport?.description ?? '');
  const [maxCapacityRaw, setMaxCapacityRaw] = useState(
    String(editingSport?.maxCapacity ?? 25)
  );
  const [active, setActive] = useState(editingSport?.active ?? true);
  const [selectedCoachIds, setSelectedCoachIds] = useState<string[]>(
    editingSport?.defaultCoachIds ?? []
  );

  const [coaches, setCoaches] = useState<UserAccount[]>([]);
  const [loadingCoaches, setLoadingCoaches] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void listCoachesForSelection()
      .then((list) => {
        if (mounted) setCoaches(list);
      })
      .catch(() => {
        if (mounted) setCoaches([]);
      })
      .finally(() => {
        if (mounted) setLoadingCoaches(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const toggleCoach = (uid: string) => {
    setSelectedCoachIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedCap = parseLocalizedInt(maxCapacityRaw);
    if (
      !Number.isFinite(parsedCap) ||
      parsedCap < SPORT_VALIDATION_LIMITS.maxCapacityMin ||
      parsedCap > SPORT_VALIDATION_LIMITS.maxCapacityMax
    ) {
      setError('يرجى إدخال سعة قصوى صحيحة بين 1 و500 متدرب.');
      return;
    }

    // Preserve any existing coach names even if a previously assigned coach is currently inactive
    const existingMap = new Map<string, string>();
    if (editingSport) {
      editingSport.defaultCoachIds.forEach((cid, idx) => {
        existingMap.set(cid, editingSport.defaultCoachNames[idx] || '');
      });
    }
    const coachLookup = new Map<string, string>(
      coaches.map((c) => [getCoachIdForUser(c), c.fullName])
    );

    const defaultCoaches = selectedCoachIds
      .map((uid) => ({
        uid,
        fullName: coachLookup.get(uid) || existingMap.get(uid) || '',
      }))
      .filter((c) => c.fullName.length > 0);

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      if (isEdit && editingSport) {
        await updateSportAsAdmin(adminProfile, editingSport, {
          name,
          icon,
          color,
          description,
          maxCapacity: parsedCap,
          defaultCoaches,
          active,
        });
      } else {
        await createSportAsAdmin(adminProfile, {
          name,
          icon,
          color,
          description,
          maxCapacity: parsedCap,
          defaultCoaches,
          active,
        });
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
      aria-labelledby="sport-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-3 sm:py-8">
        <div className="w-full max-w-xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-3 min-w-0">
              <SportIcon icon={icon} color={color} size="sm" />
              <div className="min-w-0">
                <h2 id="sport-modal-title" className="text-base sm:text-lg font-bold text-white truncate">
                  {isEdit ? 'تعديل نشاط رياضي' : 'إضافة نشاط رياضي جديد'}
                </h2>
                <p className="text-xs text-zinc-400 truncate">
                  {isEdit
                    ? 'تحديث التفاصيل والمدربين الافتراضيين والسعة القصوى.'
                    : 'أضف نشاطاً مثل جيم، ملاكمة، كونغ فو، سباحة، أو زومبا.'}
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

            {/* Name & Max Capacity */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2 space-y-1.5">
                <label htmlFor="sport-name" className="block text-xs font-semibold text-zinc-300">
                  اسم النشاط الرياضي <span className="text-[#e05252]">*</span>
                </label>
                <input
                  id="sport-name"
                  type="text"
                  required
                  minLength={SPORT_VALIDATION_LIMITS.nameMin}
                  maxLength={SPORT_VALIDATION_LIMITS.nameMax}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: ملاكمة، جيم، سباحة، زومبا..."
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sport-cap" className="block text-xs font-semibold text-zinc-300">
                  السعة القصوى <span className="text-[#e05252]">*</span>
                </label>
                <input
                  id="sport-cap"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  required
                  value={maxCapacityRaw}
                  onChange={(e) => setMaxCapacityRaw(e.target.value)}
                  placeholder="25"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            {/* Color Swatches */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-zinc-300">اللون المميز للنشاط</span>
              <div className="flex flex-wrap items-center gap-2">
                {SPORT_COLOR_SWATCHES.map((swatch) => {
                  const selected = color.toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => setColor(swatch.hex)}
                      title={swatch.labelAr}
                      aria-label={swatch.labelAr}
                      aria-pressed={selected}
                      className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A84C] ${
                        selected ? 'border-white scale-105' : 'border-zinc-800 hover:border-zinc-600'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    >
                      {selected && (
                        <Check
                          className={`w-4 h-4 ${
                            swatch.hex === '#E4E4E7' || swatch.hex === '#C9A84C' || swatch.hex === '#F59E0B'
                              ? 'text-black'
                              : 'text-white'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Icon Selector */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-zinc-300">أيقونة النشاط</span>
              <div className="grid grid-cols-2 min-[380px]:grid-cols-3 sm:grid-cols-4 gap-2">
                {SPORT_ICON_OPTIONS.map((opt) => {
                  const selected = icon === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setIcon(opt.key)}
                      aria-pressed={selected}
                      className={`min-h-[44px] px-2.5 py-2 rounded-lg border text-right flex items-center gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                          : 'border-zinc-900 bg-black text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      <SportIcon icon={opt.key} color={selected ? color : '#71717a'} size="sm" boxed={false} />
                      <span className="text-[11px] font-semibold truncate">{opt.labelAr}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="sport-desc" className="block text-xs font-semibold text-zinc-300">
                  وصف النشاط (اختياري)
                </label>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {description.length}/{SPORT_VALIDATION_LIMITS.descriptionMax}
                </span>
              </div>
              <textarea
                id="sport-desc"
                rows={3}
                maxLength={SPORT_VALIDATION_LIMITS.descriptionMax}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: تدريبات قوة ولياقة شاملة بأحدث الأجهزة تحت إشراف المدربين."
                className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
              />
            </div>

            {/* Default Coaches Multi-Select */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>المدربون الافتراضيون</span>
                </span>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  تم اختيار {selectedCoachIds.length}
                </span>
              </div>

              {loadingCoaches ? (
                <div className="h-12 rounded-lg bg-zinc-900/60 animate-pulse" />
              ) : coaches.length === 0 ? (
                <p className="text-xs text-zinc-500 rounded-lg border border-zinc-900 bg-black p-3">
                  لا توجد حسابات مدربين نشطة حالياً. يمكنك إضافة مدربين من قسم «الحسابات» ثم ربطهم هنا لاحقاً.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-1">
                  {coaches.map((coach) => {
                    const coachEntityId = getCoachIdForUser(coach);
                    const checked = selectedCoachIds.includes(coachEntityId);
                    return (
                      <label
                        key={coach.uid}
                        className={`min-h-[42px] px-3 py-2 rounded-lg border flex items-center gap-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#C9A84C]/70 bg-[#C9A84C]/10 text-white'
                            : 'border-zinc-900 bg-black text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCoach(coachEntityId)}
                          className="w-4 h-4 rounded accent-[#C9A84C] shrink-0"
                        />
                        <span className="text-xs font-semibold truncate">{coach.fullName}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Status */}
            <label className="flex items-center gap-3 text-sm text-zinc-200 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 rounded accent-[#C9A84C]"
              />
              <span>النشاط متاح ونشط حالياً (يظهر للمتدربين وفي الباقات والجدول)</span>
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
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
              >
                {submitting
                  ? 'جارٍ الحفظ...'
                  : isEdit
                    ? 'حفظ التعديلات'
                    : 'إضافة النشاط'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
