import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Dumbbell,
  Eye,
  EyeOff,
  HeartPulse,
  Link2,
  PhoneCall,
  RefreshCw,
  Scale,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { listCoachesForSelection } from '../services/authService';
import {
  createMemberWithOptionalAccount,
  listUnlinkedTraineeAccounts,
  updateMemberProfile,
} from '../services/membersService';
import { listSportsForSelection } from '../services/sportsService';
import type { UserAccount } from '../types/auth';
import {
  MEASUREMENT_VALIDATION_LIMITS,
  MEMBER_VALIDATION_LIMITS,
  type MemberGender,
  type MemberProfile,
  type SportActivity,
} from '../types/gym';
import {
  compressAvatarToDataUrl,
  getCairoTodayKey,
  parseLocalizedFloat,
  translateFirebaseAuthError,
  VALIDATION_LIMITS,
} from '../utils/validation';
import { SportIcon } from './SportIcon';

export interface MemberModalPrefill {
  fullName?: string;
  phone?: string;
  birthDate?: string;
  gender?: MemberGender;
  goal?: string;
  sportIds?: string[];
  coachNotes?: string;
  suggestedUsername?: string;
  bannerSubtitle?: string;
}

interface MemberModalProps {
  actorProfile: UserAccount;
  editingMember: MemberProfile | null;
  prefillData?: MemberModalPrefill | null;
  onClose: () => void;
  onSaved: (queuedOffline: boolean, memberId?: string) => void;
}

const GOAL_SUGGESTIONS = [
  'إنقاص الوزن وحرق الدهون',
  'بناء الكتلة العضلية',
  'زيادة اللياقة والقوة البدنية',
  'إعداد بدني وفنون قتالية',
  'تأهيل وعلاج حركي',
];

function generateTemporaryPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return 'Lsg' + Array.from(bytes, (b) => chars[b % chars.length]).join('').slice(0, 7);
}

export const MemberModal: React.FC<MemberModalProps> = ({
  actorProfile,
  editingMember,
  prefillData = null,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(editingMember);
  const isAdmin = actorProfile.role === 'admin';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Account mode (Create only)
  const [accountMode, setAccountMode] = useState<'create_new' | 'link_existing'>('create_new');
  const [unlinkedTrainees, setUnlinkedTrainees] = useState<UserAccount[]>([]);
  const [loadingTrainees, setLoadingTrainees] = useState(!isEdit);
  const [selectedTraineeUid, setSelectedTraineeUid] = useState('');

  // Account creation credentials
  const [username, setUsername] = useState(
    !isEdit ? (prefillData?.suggestedUsername ?? '') : ''
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(true);

  // Member fields
  const [fullName, setFullName] = useState(
    editingMember?.fullName ?? prefillData?.fullName ?? ''
  );
  const [phone, setPhone] = useState(editingMember?.phone ?? prefillData?.phone ?? '');
  const [photoUrl, setPhotoUrl] = useState(editingMember?.photoUrl ?? '');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [birthDate, setBirthDate] = useState(
    editingMember?.birthDate ?? prefillData?.birthDate ?? ''
  );
  const [gender, setGender] = useState<MemberGender>(
    editingMember?.gender ?? prefillData?.gender ?? 'male'
  );
  const [startDate, setStartDate] = useState(editingMember?.startDate ?? getCairoTodayKey());
  const [goal, setGoal] = useState(editingMember?.goal ?? prefillData?.goal ?? '');
  const [emergencyContactName, setEmergencyContactName] = useState(
    editingMember?.emergencyContactName ?? ''
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(
    editingMember?.emergencyContactPhone ?? ''
  );
  const [healthNotes, setHealthNotes] = useState(editingMember?.healthNotes ?? '');
  const [coachNotes, setCoachNotes] = useState(
    editingMember?.coachNotes ?? prefillData?.coachNotes ?? ''
  );
  const [assignedCoachId, setAssignedCoachId] = useState(editingMember?.assignedCoachId ?? '');
  const [selectedSportIds, setSelectedSportIds] = useState<string[]>(
    editingMember?.sportIds ?? prefillData?.sportIds ?? []
  );
  const [active, setActive] = useState(editingMember?.active ?? true);

  // Optional initial measurements (Create only)
  const [weightRaw, setWeightRaw] = useState('');
  const [heightRaw, setHeightRaw] = useState('');
  const [bodyFatRaw, setBodyFatRaw] = useState('');

  // Pickers data
  const [coaches, setCoaches] = useState<UserAccount[]>([]);
  const [sports, setSports] = useState<SportActivity[]>([]);
  const [loadingPickers, setLoadingPickers] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const tasks: Promise<void>[] = [
      Promise.all([listCoachesForSelection(), listSportsForSelection(actorProfile, true)])
        .then(([coachList, sportList]) => {
          if (mounted) {
            setCoaches(coachList);
            setSports(sportList);
          }
        })
        .catch(() => {
          if (mounted) {
            setCoaches([]);
            setSports([]);
          }
        })
        .finally(() => {
          if (mounted) setLoadingPickers(false);
        }),
    ];

    if (!isEdit) {
      tasks.push(
        listUnlinkedTraineeAccounts()
          .then((list) => {
            if (mounted) setUnlinkedTrainees(list);
          })
          .catch(() => {
            if (mounted) setUnlinkedTrainees([]);
          })
          .finally(() => {
            if (mounted) setLoadingTrainees(false);
          })
      );
    }

    void Promise.all(tasks);
    return () => {
      mounted = false;
    };
  }, [actorProfile, isEdit]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSelectExistingTrainee = (uid: string) => {
    setSelectedTraineeUid(uid);
    const found = unlinkedTrainees.find((t) => t.uid === uid);
    if (!found) return;
    setFullName(found.fullName);
    setPhone(found.phone);
    setPhotoUrl(found.photoUrl || '');
    if (found.assignedCoachId) {
      setAssignedCoachId(found.assignedCoachId);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPhotoBusy(true);
    try {
      const dataUrl = await compressAvatarToDataUrl(file);
      setPhotoUrl(dataUrl);
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setPhotoBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const toggleSport = (id: string) => {
    setSelectedSportIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const selectedCoach = coaches.find(
      (c) => (c.coachId && c.coachId.trim() ? c.coachId.trim() : c.uid) === assignedCoachId
    );
    const assignedCoachName =
      selectedCoach?.fullName ||
      (editingMember && editingMember.assignedCoachId === assignedCoachId
        ? editingMember.assignedCoachName
        : '');

    // Parse optional initial measurements in create mode
    let initialMeasurement: { weightKg: number; heightCm: number; bodyFatPct: number } | null = null;
    if (!isEdit && (weightRaw.trim() || heightRaw.trim() || bodyFatRaw.trim())) {
      const w = parseLocalizedFloat(weightRaw);
      if (
        !Number.isFinite(w) ||
        w < MEASUREMENT_VALIDATION_LIMITS.weightMin ||
        w > MEASUREMENT_VALIDATION_LIMITS.weightMax
      ) {
        setError('لتسجيل قياسات أولية، يرجى إدخال وزن صحيح بين 20 و400 كجم (أو اترك حقول القياسات فارغة).');
        return;
      }
      const h = heightRaw.trim() ? parseLocalizedFloat(heightRaw) : 0;
      const bf = bodyFatRaw.trim() ? parseLocalizedFloat(bodyFatRaw) : 0;
      if (
        !Number.isFinite(h) ||
        h < MEASUREMENT_VALIDATION_LIMITS.heightMin ||
        h > MEASUREMENT_VALIDATION_LIMITS.heightMax
      ) {
        setError('الطول يجب أن يكون بين 0 و260 سم.');
        return;
      }
      if (
        !Number.isFinite(bf) ||
        bf < MEASUREMENT_VALIDATION_LIMITS.bodyFatMin ||
        bf > MEASUREMENT_VALIDATION_LIMITS.bodyFatMax
      ) {
        setError('نسبة الدهون يجب أن تكون بين 0 و80%.');
        return;
      }
      initialMeasurement = { weightKg: w, heightCm: h, bodyFatPct: bf };
    }

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      if (isEdit && editingMember) {
        await updateMemberProfile(actorProfile, editingMember, {
          fullName,
          phone: isAdmin ? phone : editingMember.phone,
          photoUrl,
          birthDate,
          gender,
          goal,
          emergencyContactName,
          emergencyContactPhone,
          healthNotes,
          coachNotes,
          startDate,
          assignedCoachId,
          assignedCoachName,
          sportIds: selectedSportIds,
          active,
        });
        onSaved(queuedOffline, editingMember.id);
      } else {
        const existingTrainee =
          accountMode === 'link_existing'
            ? unlinkedTrainees.find((t) => t.uid === selectedTraineeUid) || null
            : null;
        const newId = await createMemberWithOptionalAccount(actorProfile, {
          accountMode,
          existingTrainee,
          username,
          password,
          recoveryEmail,
          mustChangePassword,
          fullName,
          phone,
          photoUrl,
          birthDate,
          gender,
          goal,
          emergencyContactName,
          emergencyContactPhone,
          healthNotes,
          coachNotes,
          startDate,
          assignedCoachId,
          assignedCoachName,
          sportIds: selectedSportIds,
          initialMeasurement,
        });
        onSaved(queuedOffline, newId);
      }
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
      aria-labelledby="member-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-3 sm:py-8">
        <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg border border-[#C9A84C]/30 bg-[#C9A84C]/10 flex items-center justify-center shrink-0">
                <UserPlus className="w-4 h-4 text-[#C9A84C]" />
              </div>
              <div className="min-w-0">
                <h2 id="member-modal-title" className="text-base sm:text-lg font-bold text-white truncate">
                  {isEdit ? 'تعديل ملف العضو' : 'تسجيل عضو جديد'}
                </h2>
                <p className="text-xs text-zinc-400 truncate">
                  {isEdit
                    ? `تحديث البيانات الشخصية والصحية والمدرب المعيّن (@${editingMember?.username})`
                    : 'أنشئ حساب دخول للمتدرب مع ملف العضوية دفعة واحدة، أو اربطه بحساب متدرب قائم.'}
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

          <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-6">
            {!isEdit && prefillData && (
              <div className="rounded-lg border border-[#C9A84C]/45 bg-[#C9A84C]/10 p-3.5 text-xs sm:text-sm text-amber-100 leading-relaxed">
                <p className="font-bold text-[#C9A84C]">تحويل طلب انضمام إلى عضو رسمي</p>
                <p className="text-xs text-zinc-300 mt-0.5">
                  {prefillData.bannerSubtitle ||
                    'تمت تعبئة بيانات المتقدم تلقائياً من طلب الانضمام. عيّن كلمة المرور أو اربط حساباً قائماً لإتمام التحويل.'}
                </p>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Account Creation or Linking Mode (Create Only) */}
            {!isEdit && (
              <section className="space-y-4 rounded-xl border border-zinc-900 bg-black/60 p-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAccountMode('create_new')}
                    aria-pressed={accountMode === 'create_new'}
                    className={`min-h-[44px] px-3 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      accountMode === 'create_new'
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <UserPlus className="w-4 h-4 shrink-0" />
                    <span>إنشاء حساب متدرب جديد</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountMode('link_existing')}
                    aria-pressed={accountMode === 'link_existing'}
                    className={`min-h-[44px] px-3 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      accountMode === 'link_existing'
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Link2 className="w-4 h-4 shrink-0" />
                    <span>ربط بحساب متدرب قائم</span>
                  </button>
                </div>

                {accountMode === 'link_existing' ? (
                  <div className="space-y-1.5">
                    <label htmlFor="existing-trainee" className="block text-xs font-semibold text-zinc-300">
                      اختر حساب المتدرب القائم <span className="text-[#e05252]">*</span>
                    </label>
                    {loadingTrainees ? (
                      <div className="h-11 rounded-lg bg-zinc-900 animate-pulse" />
                    ) : unlinkedTrainees.length === 0 ? (
                      <p className="text-xs text-zinc-400 rounded-lg border border-zinc-800 bg-black p-3">
                        لا توجد حسابات متدربين غير مرتبطة حالياً. استخدم خيار «إنشاء حساب متدرب جديد».
                      </p>
                    ) : (
                      <select
                        id="existing-trainee"
                        required
                        value={selectedTraineeUid}
                        onChange={(e) => handleSelectExistingTrainee(e.target.value)}
                        className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                      >
                        <option value="">— اختر متدرباً —</option>
                        {unlinkedTrainees.map((t) => (
                          <option key={t.uid} value={t.uid}>
                            {t.fullName} ({t.phone} · @{t.username})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1.5">
                        <label htmlFor="member-username" className="block text-xs font-semibold text-zinc-300">
                          اسم المستخدم للدخول (إنجليزي) <span className="text-[#e05252]">*</span>
                        </label>
                        <input
                          id="member-username"
                          type="text"
                          dir="ltr"
                          required
                          minLength={VALIDATION_LIMITS.usernameMin}
                          maxLength={VALIDATION_LIMITS.usernameMax}
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="ahmed.hassan"
                          className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="member-password" className="block text-xs font-semibold text-zinc-300">
                            كلمة المرور <span className="text-[#e05252]">*</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setPassword(generateTemporaryPassword());
                              setShowPassword(true);
                            }}
                            className="text-[11px] text-[#C9A84C] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>توليد تلقائي</span>
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            id="member-password"
                            type={showPassword ? 'text' : 'password'}
                            dir="ltr"
                            required
                            minLength={VALIDATION_LIMITS.passwordMin}
                            maxLength={VALIDATION_LIMITS.passwordMax}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="8 أحرف على الأقل"
                            className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black pl-3.5 pr-10 text-sm text-white text-left placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-center">
                      <div className="space-y-1.5">
                        <label htmlFor="member-recovery-email" className="block text-xs font-semibold text-zinc-300">
                          بريد استرداد (اختياري)
                        </label>
                        <input
                          id="member-recovery-email"
                          type="email"
                          dir="ltr"
                          value={recoveryEmail}
                          onChange={(e) => setRecoveryEmail(e.target.value)}
                          placeholder="name@example.com"
                          className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                        />
                      </div>

                      <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer pt-2 sm:pt-5">
                        <input
                          type="checkbox"
                          checked={mustChangePassword}
                          onChange={(e) => setMustChangePassword(e.target.checked)}
                          className="w-4 h-4 rounded accent-[#C9A84C] shrink-0"
                        />
                        <span>إلزام المتدرب بتغيير كلمة المرور عند أول دخول</span>
                      </label>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Profile Photo + Core Identity */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                {photoUrl ? (
                  <img
                    src={photoUrl}
                    alt={fullName || 'صورة العضو'}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-full object-cover border border-[#C9A84C]/50 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-lg font-extrabold text-[#C9A84C] shrink-0">
                    {fullName.trim().slice(0, 1) || 'ع'}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handlePhotoUpload(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] px-3.5 rounded-lg border border-zinc-800 bg-black text-xs font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{photoBusy ? 'جارٍ ضغط الصورة...' : photoUrl ? 'تغيير الصورة' : 'رفع صورة شخصية'}</span>
                  </button>
                  {photoUrl && (
                    <button
                      type="button"
                      onClick={() => setPhotoUrl('')}
                      className="min-h-[40px] px-3 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-400 hover:text-[#e05252] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>إزالة</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="member-fullname" className="block text-xs font-semibold text-zinc-300">
                    الاسم الكامل <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="member-fullname"
                    type="text"
                    required
                    minLength={MEMBER_VALIDATION_LIMITS.fullNameMin}
                    maxLength={MEMBER_VALIDATION_LIMITS.fullNameMax}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: أحمد محمود علي"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="member-phone" className="block text-xs font-semibold text-zinc-300">
                    رقم الموبايل (مصري) <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="member-phone"
                    type="tel"
                    dir="ltr"
                    required
                    disabled={
                      (!isEdit && accountMode === 'link_existing') || (isEdit && !isAdmin)
                    }
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01012345678"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                  />
                  {isEdit && !isAdmin && (
                    <p className="text-[11px] text-zinc-500">
                      تعديل رقم هاتف الدخول متاح لمدير النظام فقط.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="member-gender" className="block text-xs font-semibold text-zinc-300">
                    النوع
                  </label>
                  <select
                    id="member-gender"
                    value={gender}
                    onChange={(e) => setGender(e.target.value as MemberGender)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    <option value="male">ذكر</option>
                    <option value="female">أنثى</option>
                    <option value="unspecified">غير محدد</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="member-birth" className="block text-xs font-semibold text-zinc-300">
                    تاريخ الميلاد
                  </label>
                  <input
                    id="member-birth"
                    type="date"
                    dir="ltr"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="member-start" className="block text-xs font-semibold text-zinc-300">
                    تاريخ الانضمام <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="member-start"
                    type="date"
                    dir="ltr"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
              </div>

              {/* Goal + quick presets */}
              <div className="space-y-2">
                <label htmlFor="member-goal" className="block text-xs font-semibold text-zinc-300">
                  الهدف التدريبي
                </label>
                <input
                  id="member-goal"
                  type="text"
                  maxLength={MEMBER_VALIDATION_LIMITS.goalMax}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="مثال: إنقاص 10 كجم وتحسين اللياقة"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5">
                  {GOAL_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setGoal(s)}
                      className="min-h-[30px] px-2.5 rounded-md border border-zinc-800 bg-black text-[11px] text-zinc-400 hover:text-white hover:border-zinc-700 cursor-pointer"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Assigned Coach & Preferred Sports */}
            <section className="space-y-4 pt-2 border-t border-zinc-900">
              <div className="space-y-1.5">
                <label
                  htmlFor="member-coach"
                  className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>المدرب المشرف (اختياري)</span>
                </label>
                <select
                  id="member-coach"
                  value={assignedCoachId}
                  onChange={(e) => setAssignedCoachId(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="">بدون مدرب معيّن حالياً</option>
                  {coaches.map((coach) => {
                    const coachEntityId =
                      coach.coachId && coach.coachId.trim() ? coach.coachId.trim() : coach.uid;
                    return (
                      <option key={coach.uid} value={coachEntityId}>
                        {coach.fullName}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Dumbbell className="w-3.5 h-3.5 text-[#C9A84C]" />
                    <span>الأنشطة الرياضية (اختياري)</span>
                  </span>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    تم اختيار {selectedSportIds.length}
                  </span>
                </div>
                {loadingPickers ? (
                  <div className="h-12 rounded-lg bg-zinc-900/60 animate-pulse" />
                ) : sports.length === 0 ? (
                  <p className="text-xs text-zinc-500">لا توجد أنشطة مضافة بعد.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto p-0.5">
                    {sports.map((sport) => {
                      const checked = selectedSportIds.includes(sport.id);
                      return (
                        <label
                          key={sport.id}
                          className={`min-h-[42px] px-3 py-2 rounded-lg border flex items-center gap-2.5 cursor-pointer transition-colors ${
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
                  </div>
                )}
              </div>
            </section>

            {/* Emergency Contact & Health Notes */}
            <section className="space-y-4 pt-2 border-t border-zinc-900">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="member-em-name"
                    className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"
                  >
                    <PhoneCall className="w-3.5 h-3.5 text-[#C9A84C]" />
                    <span>جهة اتصال الطوارئ (الاسم)</span>
                  </label>
                  <input
                    id="member-em-name"
                    type="text"
                    maxLength={MEMBER_VALIDATION_LIMITS.emergencyNameMax}
                    value={emergencyContactName}
                    onChange={(e) => setEmergencyContactName(e.target.value)}
                    placeholder="مثال: ولي الأمر / أخ / زوج"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="member-em-phone" className="block text-xs font-semibold text-zinc-300">
                    رقم هاتف الطوارئ (مصري)
                  </label>
                  <input
                    id="member-em-phone"
                    type="tel"
                    dir="ltr"
                    value={emergencyContactPhone}
                    onChange={(e) => setEmergencyContactPhone(e.target.value)}
                    placeholder="01112345678"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="member-health"
                    className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"
                  >
                    <HeartPulse className="w-3.5 h-3.5 text-[#e05252]" />
                    <span>ملاحظات صحية وإصابات سابقة (اختياري)</span>
                  </label>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {healthNotes.length}/{MEMBER_VALIDATION_LIMITS.healthNotesMax}
                  </span>
                </div>
                <textarea
                  id="member-health"
                  rows={2}
                  maxLength={MEMBER_VALIDATION_LIMITS.healthNotesMax}
                  value={healthNotes}
                  onChange={(e) => setHealthNotes(e.target.value)}
                  placeholder="مثال: إصابة قديمة بالركبة، ضغط، حساسية..."
                  className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="member-coach-notes" className="block text-xs font-semibold text-zinc-300">
                    ملاحظات المدرب (اختياري)
                  </label>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {coachNotes.length}/{MEMBER_VALIDATION_LIMITS.coachNotesMax}
                  </span>
                </div>
                <textarea
                  id="member-coach-notes"
                  rows={2}
                  maxLength={MEMBER_VALIDATION_LIMITS.coachNotesMax}
                  value={coachNotes}
                  onChange={(e) => setCoachNotes(e.target.value)}
                  placeholder="ملاحظات أولية حول المستوى أو البرنامج المقترح..."
                  className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
                />
              </div>
            </section>

            {/* Optional Initial Body Measurements (Create Only) */}
            {!isEdit && (
              <section className="space-y-3 pt-2 border-t border-zinc-900">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                  <Scale className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>القياسات البدنية الأولية (اختياري — تُضاف لسجل التقدم)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="init-weight" className="block text-[11px] text-zinc-400">
                      الوزن (كجم)
                    </label>
                    <input
                      id="init-weight"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={weightRaw}
                      onChange={(e) => setWeightRaw(e.target.value)}
                      placeholder="82.5"
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="init-height" className="block text-[11px] text-zinc-400">
                      الطول (سم)
                    </label>
                    <input
                      id="init-height"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={heightRaw}
                      onChange={(e) => setHeightRaw(e.target.value)}
                      placeholder="178"
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="init-fat" className="block text-[11px] text-zinc-400">
                      نسبة الدهون (%)
                    </label>
                    <input
                      id="init-fat"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={bodyFatRaw}
                      onChange={(e) => setBodyFatRaw(e.target.value)}
                      placeholder="18.5"
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                </div>
              </section>
            )}

            {/* Active Status (Edit Only) */}
            {isEdit && (
              <label className="flex items-center gap-3 text-sm text-zinc-200 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#C9A84C]"
                />
                <span>ملف العضو نشط في النادي</span>
              </label>
            )}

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
                disabled={
                  submitting ||
                  photoBusy ||
                  (!isEdit && accountMode === 'link_existing' && !selectedTraineeUid)
                }
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? 'جارٍ الحفظ...'
                  : isEdit
                    ? 'حفظ التعديلات'
                    : accountMode === 'create_new'
                      ? 'إنشاء الحساب والملف'
                      : 'ربط وحفظ الملف'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
