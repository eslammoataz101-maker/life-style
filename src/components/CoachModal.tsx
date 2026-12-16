import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CalendarDays,
  Camera,
  Clock,
  Dumbbell,
  Eye,
  EyeOff,
  Link2,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  createCoachProfileWithOptionalAccount,
  listUnlinkedCoachAccounts,
  updateCoachProfile,
  type CoachCompensationInput,
} from '../services/coachesService';
import { listSportsForSelection } from '../services/sportsService';
import type { UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  COACH_SALARY_UNIT_AR,
  COACH_VALIDATION_LIMITS,
  WEEKDAY_OPTIONS,
  type CoachCompensation,
  type CoachProfile,
  type CoachSalaryType,
  type SportActivity,
} from '../types/gym';
import {
  compressAvatarToDataUrl,
  parseLocalizedFloat,
  translateFirebaseAuthError,
  VALIDATION_LIMITS,
} from '../utils/validation';
import { SportIcon } from './SportIcon';

interface CoachModalProps {
  actorProfile: UserAccount;
  editingCoach: CoachProfile | null;
  /** Strictly passed ONLY when actorProfile.role === 'admin' */
  existingCompensation: CoachCompensation | null;
  /** Optional pre-selected unlinked coach account when launched from unlinked banner */
  initialLinkCoach?: UserAccount | null;
  onClose: () => void;
  onSaved: (queuedOffline: boolean, coachId?: string) => void;
}

const WORKING_HOURS_PRESETS = [
  'الوردية الصباحية (8:00 ص - 4:00 م)',
  'الوردية المسائية (4:00 م - 12:00 ص)',
  'فترتان (10:00 ص - 2:00 م / 6:00 م - 10:00 م)',
  'حسب مواعيد الحصص الأسبوعية',
];

function generateTemporaryPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return 'Lsg' + Array.from(bytes, (b) => chars[b % chars.length]).join('').slice(0, 7);
}

export const CoachModal: React.FC<CoachModalProps> = ({
  actorProfile,
  editingCoach,
  existingCompensation,
  initialLinkCoach = null,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(editingCoach);
  const isAdmin = actorProfile.role === 'admin';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Account mode (Create only — Staff can only link existing coach accounts)
  const [accountMode, setAccountMode] = useState<'link_existing' | 'create_new'>(
    initialLinkCoach || !isAdmin ? 'link_existing' : 'link_existing'
  );
  const [unlinkedCoaches, setUnlinkedCoaches] = useState<UserAccount[]>([]);
  const [loadingUnlinked, setLoadingUnlinked] = useState(!isEdit);
  const [selectedCoachUid, setSelectedCoachUid] = useState(initialLinkCoach?.uid ?? '');

  // New coach account credentials (Admin only)
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(false);

  // Operational fields
  const [fullName, setFullName] = useState(
    editingCoach?.fullName ?? initialLinkCoach?.fullName ?? ''
  );
  const [phone, setPhone] = useState(editingCoach?.phone ?? initialLinkCoach?.phone ?? '');
  const [photoUrl, setPhotoUrl] = useState(
    editingCoach?.photoUrl ?? initialLinkCoach?.photoUrl ?? ''
  );
  const [photoBusy, setPhotoBusy] = useState(false);
  const [selectedSportIds, setSelectedSportIds] = useState<string[]>(
    editingCoach?.sportIds ?? []
  );
  const [workingDays, setWorkingDays] = useState<number[]>(
    editingCoach?.workingDays ?? [0, 1, 2, 3, 4, 5] // Sat–Thu default in Egypt
  );
  const [workingHours, setWorkingHours] = useState(editingCoach?.workingHours ?? '');
  const [bio, setBio] = useState(editingCoach?.bio ?? '');
  const [active, setActive] = useState(editingCoach?.active ?? true);

  // Admin-only compensation fields (strictly ignored & unrendered for Staff)
  const [includeCompensation, setIncludeCompensation] = useState<boolean>(
    isAdmin && Boolean(existingCompensation)
  );
  const [salaryType, setSalaryType] = useState<CoachSalaryType>(
    existingCompensation?.salaryType ?? 'fixed'
  );
  const [baseSalaryRaw, setBaseSalaryRaw] = useState<string>(
    existingCompensation?.baseSalaryEgp ? String(existingCompensation.baseSalaryEgp) : ''
  );
  const [commissionBasis, setCommissionBasis] = useState<'member' | 'session'>(
    existingCompensation?.commissionBasis ?? 'session'
  );
  const [amountRaw, setAmountRaw] = useState<string>(
    existingCompensation ? String(existingCompensation.amountEgp) : ''
  );
  const [compNotes, setCompNotes] = useState<string>(existingCompensation?.notes ?? '');

  // Sports list
  const [sports, setSports] = useState<SportActivity[]>([]);
  const [loadingSports, setLoadingSports] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    const loadPickers = async () => {
      try {
        const [sportList, unlinkedList] = await Promise.all([
          listSportsForSelection(actorProfile, false),
          !isEdit ? listUnlinkedCoachAccounts() : Promise.resolve([]),
        ]);
        if (!mounted) return;
        setSports(sportList);
        if (!isEdit) {
          setUnlinkedCoaches(unlinkedList);
          // Default to create_new for Admin when no unlinked coach accounts exist
          if (isAdmin && !initialLinkCoach && unlinkedList.length === 0) {
            setAccountMode('create_new');
          }
        }
      } catch {
        if (mounted) {
          setSports([]);
          setUnlinkedCoaches([]);
        }
      } finally {
        if (mounted) {
          setLoadingSports(false);
          setLoadingUnlinked(false);
        }
      }
    };

    void loadPickers();
    return () => {
      mounted = false;
    };
  }, [actorProfile, isEdit, isAdmin, initialLinkCoach]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSelectExistingCoach = (uid: string) => {
    setSelectedCoachUid(uid);
    const found = unlinkedCoaches.find((c) => c.uid === uid);
    if (!found) return;
    setFullName(found.fullName);
    setPhone(found.phone);
    setPhotoUrl(found.photoUrl || '');
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPhotoBusy(true);
    try {
      const compressed = await compressAvatarToDataUrl(file);
      setPhotoUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر معالجة الصورة.');
    } finally {
      setPhotoBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const toggleSport = (sportId: string) => {
    setSelectedSportIds((prev) =>
      prev.includes(sportId) ? prev.filter((id) => id !== sportId) : [...prev, sportId]
    );
  };

  const toggleDay = (day: number) => {
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Map selectedSportIds to aligned sportNames (preserving any archived sport names on edit)
    const sportMap = new Map(sports.map((s) => [s.id, s.name]));
    const fallbackNameMap = new Map(
      (editingCoach?.sportIds ?? []).map((id, idx) => [id, editingCoach?.sportNames[idx] ?? ''])
    );
    const cleanedSportIds: string[] = [];
    const cleanedSportNames: string[] = [];
    for (const id of selectedSportIds) {
      const resolvedName = sportMap.get(id) || fallbackNameMap.get(id);
      if (resolvedName) {
        cleanedSportIds.push(id);
        cleanedSportNames.push(resolvedName);
      }
    }

    // Build optional Admin-only compensation payload
    let compensationPayload: CoachCompensationInput | null = null;
    if (isAdmin && includeCompensation) {
      const parsedAmount = Math.round(parseLocalizedFloat(amountRaw));
      if (Number.isNaN(parsedAmount) || parsedAmount < 0) {
        setError('يرجى إدخال قيمة صحيحة للراتب أو العمولة بالجنيه المصري (عدد صحيح).');
        return;
      }
      const parsedBase =
        salaryType === 'mixed' ? Math.round(parseLocalizedFloat(baseSalaryRaw) || 0) : 0;
      if (salaryType === 'mixed' && (Number.isNaN(parsedBase) || parsedBase < 0)) {
        setError('يرجى إدخال قيمة صحيحة للراتب الأساسي الثابت بالجنيه المصري.');
        return;
      }
      compensationPayload = {
        salaryType,
        amountEgp: parsedAmount,
        baseSalaryEgp: salaryType === 'mixed' ? parsedBase : undefined,
        commissionBasis: salaryType === 'mixed' ? commissionBasis : undefined,
        notes: compNotes.trim(),
      };
    }

    setSubmitting(true);
    try {
      if (isEdit && editingCoach) {
        const res = await updateCoachProfile(actorProfile, editingCoach, {
          fullName,
          phone,
          photoUrl,
          sportIds: cleanedSportIds,
          sportNames: cleanedSportNames,
          workingDays,
          workingHours,
          bio,
          active,
          compensation: compensationPayload,
        });
        onSaved(res.queuedOffline, editingCoach.id);
      } else {
        const selectedAccount =
          accountMode === 'link_existing'
            ? unlinkedCoaches.find((c) => c.uid === selectedCoachUid) ||
              (initialLinkCoach && initialLinkCoach.uid === selectedCoachUid
                ? initialLinkCoach
                : undefined)
            : undefined;

        if (accountMode === 'link_existing' && !selectedAccount) {
          throw new Error('يرجى اختيار حساب مدرب قائم لربطه بملف التشغيل.');
        }

        const res = await createCoachProfileWithOptionalAccount(actorProfile, {
          accountMode,
          existingCoach: selectedAccount,
          username,
          password,
          recoveryEmail,
          mustChangePassword,
          fullName,
          phone,
          photoUrl,
          sportIds: cleanedSportIds,
          sportNames: cleanedSportNames,
          workingDays,
          workingHours,
          bio,
          active,
          compensation: compensationPayload,
        });
        onSaved(res.queuedOffline, res.coachId);
      }
    } catch (err) {
      const translated = translateFirebaseAuthError(err);
      setError(translated.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="coach-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-8">
        <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="min-w-0">
              <h2 id="coach-modal-title" className="text-base sm:text-lg font-extrabold text-white truncate">
                {isEdit ? `تعديل ملف المدرب: ${editingCoach?.fullName}` : 'إضافة ملف مدرب جديد'}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {isEdit
                  ? 'تحديث الأنشطة، أيام وساعات العمل، والبيانات التشغيلية للمدرب.'
                  : isAdmin
                    ? 'يمكنك ربط حساب مدرب قائم أو إنشاء حساب مدرب جديد مع ملف التشغيل.'
                    : 'اختر حساب مدرب قائم لإعداد ملف التشغيل والأنشطة ومواعيد العمل.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="إغلاق النافذة"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-6">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start gap-2.5 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Account Linkage / Creation Mode (Create only) */}
            {!isEdit && (
              <div className="space-y-4 rounded-xl border border-zinc-900 bg-black p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#C9A84C]">حساب تسجيل دخول المدرب</p>
                  {!isAdmin && (
                    <span className="text-[11px] text-zinc-400">
                      إنشاء حسابات مدربين جديدة متاح لمدير النظام فقط
                    </span>
                  )}
                </div>

                {isAdmin && (
                  <div className="grid grid-cols-1 min-[340px]:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAccountMode('link_existing')}
                      className={`min-h-[44px] px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                        accountMode === 'link_existing'
                          ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                          : 'border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <Link2 className="w-4 h-4 shrink-0" />
                      <span>ربط حساب مدرب قائم</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountMode('create_new')}
                      className={`min-h-[44px] px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                        accountMode === 'create_new'
                          ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                          : 'border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <UserPlus className="w-4 h-4 shrink-0" />
                      <span>إنشاء حساب مدرب جديد</span>
                    </button>
                  </div>
                )}

                {accountMode === 'link_existing' ? (
                  <div className="space-y-1.5">
                    <label htmlFor="existing-coach-select" className="block text-xs font-semibold text-zinc-300">
                      اختر حساب المدرب *
                    </label>
                    {loadingUnlinked ? (
                      <div className="h-11 rounded-lg bg-zinc-900 animate-pulse" />
                    ) : unlinkedCoaches.length === 0 && !initialLinkCoach ? (
                      <div className="rounded-lg border border-zinc-800 bg-[#0b0b0d] p-3 text-xs text-zinc-400 leading-relaxed">
                        لا توجد حسابات مدربين غير مربوطة بملفات تشغيل حالياً.{' '}
                        {isAdmin
                          ? 'يمكنك التبديل إلى "إنشاء حساب مدرب جديد" أعلاه لإضافة مدرب جديد مباشرة.'
                          : 'يرجى الطلب من مدير النظام إنشاء حساب مدرب جديد من قسم الحسابات.'}
                      </div>
                    ) : (
                      <select
                        id="existing-coach-select"
                        value={selectedCoachUid}
                        onChange={(e) => handleSelectExistingCoach(e.target.value)}
                        required
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                      >
                        <option value="">— اختر حساب مدرب —</option>
                        {initialLinkCoach &&
                          !unlinkedCoaches.some((u) => u.uid === initialLinkCoach.uid) && (
                            <option value={initialLinkCoach.uid}>
                              {initialLinkCoach.fullName} ({initialLinkCoach.phone})
                            </option>
                          )}
                        {unlinkedCoaches.map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.fullName} — @{u.username} ({u.phone})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                    <div className="space-y-1.5">
                      <label htmlFor="coach-username" className="block text-xs font-semibold text-zinc-300">
                        اسم المستخدم للدخول (بالإنجليزية) *
                      </label>
                      <input
                        id="coach-username"
                        type="text"
                        dir="ltr"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="coach.ahmed"
                        required
                        minLength={VALIDATION_LIMITS.usernameMin}
                        maxLength={VALIDATION_LIMITS.usernameMax}
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none text-left"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="coach-password" className="block text-xs font-semibold text-zinc-300">
                          كلمة المرور *
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setPassword(generateTemporaryPassword());
                            setShowPassword(true);
                          }}
                          className="text-[11px] font-semibold text-[#C9A84C] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>توليد تلقائي</span>
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          id="coach-password"
                          type={showPassword ? 'text' : 'password'}
                          dir="ltr"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="8 أحرف على الأقل"
                          required
                          minLength={VALIDATION_LIMITS.passwordMin}
                          maxLength={VALIDATION_LIMITS.passwordMax}
                          className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 pl-10 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none text-left"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                          className="absolute inset-y-0 left-1 px-2 flex items-center text-zinc-400 hover:text-white cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="coach-recovery-email" className="block text-xs font-semibold text-zinc-300">
                        بريد الاسترداد (اختياري)
                      </label>
                      <input
                        id="coach-recovery-email"
                        type="email"
                        dir="ltr"
                        value={recoveryEmail}
                        onChange={(e) => setRecoveryEmail(e.target.value)}
                        placeholder="coach@example.com"
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none text-left"
                      />
                    </div>

                    <div className="flex items-center pt-1 sm:pt-6">
                      <label className="inline-flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer select-none min-h-[40px]">
                        <input
                          type="checkbox"
                          checked={mustChangePassword}
                          onChange={(e) => setMustChangePassword(e.target.checked)}
                          className="w-4 h-4 rounded border-zinc-700 accent-[#C9A84C]"
                        />
                        <span>إلزام تغيير كلمة المرور عند أول دخول</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Photo & Core Identity */}
            <div className="space-y-4">
              <div className="flex flex-col min-[360px]:flex-row items-start min-[360px]:items-center gap-4">
                <div className="relative shrink-0">
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt={fullName || 'صورة المدرب'}
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 rounded-full object-cover border border-zinc-800"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-lg font-extrabold text-[#C9A84C]">
                      {(fullName || 'م').slice(0, 1)}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 flex-1 min-w-0">
                  <p className="text-xs font-semibold text-zinc-300">الصورة الشخصية للمدرب</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[38px] px-3 rounded-lg border border-zinc-800 bg-black text-xs font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{photoBusy ? 'جارٍ الضغط...' : photoUrl ? 'تغيير الصورة' : 'رفع صورة'}</span>
                    </button>
                    {photoUrl && (
                      <button
                        type="button"
                        onClick={() => setPhotoUrl('')}
                        className="min-h-[38px] px-2.5 rounded-lg border border-zinc-800 text-xs text-zinc-400 hover:text-[#e05252] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إزالة</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="coach-fullname" className="block text-xs font-semibold text-zinc-300">
                    الاسم الكامل *
                  </label>
                  <input
                    id="coach-fullname"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="كابتن أحمد محمود"
                    required
                    minLength={COACH_VALIDATION_LIMITS.fullNameMin}
                    maxLength={COACH_VALIDATION_LIMITS.fullNameMax}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="coach-phone" className="block text-xs font-semibold text-zinc-300">
                    رقم الموبايل (مصر) *
                  </label>
                  <input
                    id="coach-phone"
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01012345678"
                    required
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none text-left tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Sports Specialties */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                  <Dumbbell className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>الأنشطة الرياضية التي يدرّبها ({selectedSportIds.length})</span>
                </label>
              </div>
              {loadingSports ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-11 rounded-lg bg-zinc-900 animate-pulse" />
                  ))}
                </div>
              ) : sports.length === 0 ? (
                <p className="text-xs text-zinc-500 rounded-lg border border-zinc-900 bg-black p-3">
                  لا توجد أنشطة مضافة بعد. يمكنك إضافة الأنشطة من تبويب "الأنشطة" ثم ربطها لاحقاً.
                </p>
              ) : (
                <div className="grid grid-cols-1 min-[320px]:grid-cols-2 sm:grid-cols-3 gap-2">
                  {sports.map((sport) => {
                    const checked = selectedSportIds.includes(sport.id);
                    if (!sport.active && !checked) return null;
                    return (
                      <button
                        key={sport.id}
                        type="button"
                        onClick={() => toggleSport(sport.id)}
                        className={`min-h-[44px] px-3 py-2 rounded-lg border text-right flex items-center gap-2 transition-colors cursor-pointer ${
                          checked
                            ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                            : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <span
                          className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${sport.color}22` }}
                        >
                          <SportIcon icon={sport.icon} color={sport.color} size="sm" boxed={false} />
                        </span>
                        <span className="text-xs font-semibold truncate flex-1">{sport.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Working Days & Hours (Saturday - Friday, Africa/Cairo) */}
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>أيام العمل الأسبوعية ({workingDays.length} / 7)</span>
                </label>
                <div className="grid grid-cols-3 min-[380px]:grid-cols-4 sm:grid-cols-7 gap-2">
                  {WEEKDAY_OPTIONS.map((opt) => {
                    const selected = workingDays.includes(opt.day);
                    return (
                      <button
                        key={opt.day}
                        type="button"
                        onClick={() => toggleDay(opt.day)}
                        aria-pressed={selected}
                        className={`min-h-[42px] px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                            : 'border-zinc-800 bg-black text-zinc-400 hover:text-white hover:border-zinc-700'
                        }`}
                      >
                        {opt.labelAr}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="coach-working-hours"
                  className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5"
                >
                  <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>ساعات العمل / الوردية</span>
                </label>
                <input
                  id="coach-working-hours"
                  type="text"
                  value={workingHours}
                  onChange={(e) => setWorkingHours(e.target.value)}
                  maxLength={COACH_VALIDATION_LIMITS.workingHoursMax}
                  placeholder="مثال: من 4:00 عصراً حتى 11:00 مساءً"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {WORKING_HOURS_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setWorkingHours(preset)}
                      className="min-h-[30px] px-2.5 rounded-md border border-zinc-800 bg-black text-[11px] text-zinc-400 hover:border-[#C9A84C]/60 hover:text-[#C9A84C] transition-colors cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Bio & Active Flag */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="coach-bio" className="block text-xs font-semibold text-zinc-300">
                  نبذة وخبرة المدرب (اختياري)
                </label>
                <textarea
                  id="coach-bio"
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={COACH_VALIDATION_LIMITS.bioMax}
                  placeholder="شهادات التدريب، سنوات الخبرة، والتخصص الدقيق..."
                  className="w-full rounded-lg border border-zinc-800 bg-black px-3 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none resize-none"
                />
              </div>

              <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-zinc-200 cursor-pointer select-none min-h-[40px]">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="w-4 h-4 rounded border-zinc-700 accent-[#C9A84C]"
                />
                <span>ملف المدرب نشط ومتاح للتعيين وجدولة الحصص</span>
              </label>
            </div>

            {/* STRICTLY ADMIN-ONLY COMPENSATION SECTION */}
            {isAdmin && (
              <div className="rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/[0.04] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Banknote className="w-4 h-4 text-[#C9A84C]" />
                    <span className="text-xs font-bold text-[#C9A84C]">
                      الراتب والعمولة (سري — لمدير النظام فقط)
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeCompensation}
                      onChange={(e) => setIncludeCompensation(e.target.checked)}
                      className="w-4 h-4 rounded border-zinc-700 accent-[#C9A84C]"
                    />
                    <span>تحديد / تحديث الراتب</span>
                  </label>
                </div>

                {includeCompensation && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                    <div className="space-y-1.5">
                      <label htmlFor="coach-salary-type" className="block text-xs font-semibold text-zinc-300">
                        نظام الحساب *
                      </label>
                      <select
                        id="coach-salary-type"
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
                      <label htmlFor="coach-salary-amount" className="block text-xs font-semibold text-zinc-300">
                        {salaryType === 'mixed'
                          ? `عمولة إضافية (ج.م / ${commissionBasis === 'member' ? 'متدرب' : 'حصة'}) *`
                          : `القيمة (ج.م — ${COACH_SALARY_UNIT_AR[salaryType]}) *`}
                      </label>
                      <input
                        id="coach-salary-amount"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={amountRaw}
                        onChange={(e) => setAmountRaw(e.target.value)}
                        placeholder="0"
                        required
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none text-left tabular-nums"
                      />
                    </div>

                    {salaryType === 'mixed' && (
                      <>
                        <div className="space-y-1.5">
                          <label htmlFor="coach-base-salary" className="block text-xs font-semibold text-zinc-300">
                            الراتب الأساسي الشهري (ج.م) *
                          </label>
                          <input
                            id="coach-base-salary"
                            type="text"
                            inputMode="numeric"
                            dir="ltr"
                            value={baseSalaryRaw}
                            onChange={(e) => setBaseSalaryRaw(e.target.value)}
                            placeholder="3000"
                            required
                            className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none text-left tabular-nums"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label htmlFor="coach-commission-basis" className="block text-xs font-semibold text-zinc-300">
                            أساس احتساب العمولة
                          </label>
                          <select
                            id="coach-commission-basis"
                            value={commissionBasis}
                            onChange={(e) => setCommissionBasis(e.target.value as 'member' | 'session')}
                            className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                          >
                            <option value="session">لكل حصة منفّذة</option>
                            <option value="member">لكل متدرب نشط</option>
                          </select>
                        </div>
                      </>
                    )}

                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="coach-comp-notes" className="block text-xs font-semibold text-zinc-300">
                        ملاحظات مالية (اختياري)
                      </label>
                      <input
                        id="coach-comp-notes"
                        type="text"
                        value={compNotes}
                        onChange={(e) => setCompNotes(e.target.value)}
                        maxLength={COACH_VALIDATION_LIMITS.compensationNotesMax}
                        placeholder="مثال: يُصرف يوم 1 من كل شهر + حافز تجديد"
                        className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white placeholder:text-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Footer */}
            <div className="flex flex-col-reverse min-[360px]:flex-row items-stretch min-[360px]:items-center justify-end gap-2.5 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-300 hover:text-white hover:bg-zinc-900 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || photoBusy}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? 'جارٍ الحفظ...'
                  : isEdit
                    ? 'حفظ التعديلات'
                    : accountMode === 'create_new'
                      ? 'إنشاء الحساب وملف المدرب'
                      : 'حفظ ملف المدرب'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
