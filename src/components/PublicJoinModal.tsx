import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Info,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  getPublicJoinConfig,
  submitPublicJoinRequest,
  type PublicSportOption,
  type SubmitJoinRequestResult,
} from '../services/joinRequestsService';
import { SYSTEM_SETTINGS_DEFAULTS, type PublicGymProfile } from '../types/auth';
import {
  JOIN_REQUEST_AGE_GROUP_LABELS_AR,
  JOIN_REQUEST_GENDER_LABELS_AR,
  JOIN_REQUEST_GOAL_LABELS_AR,
  JOIN_REQUEST_TIME_LABELS_AR,
  JOIN_REQUEST_VALIDATION_LIMITS,
  type JoinRequestAgeGroup,
  type JoinRequestGender,
  type JoinRequestGoal,
  type JoinRequestPreferredTime,
} from '../types/gym';
import {
  buildWhatsAppUrl,
  isValidEgyptianPhone,
  normalizeEgyptianPhone,
  toWesternDigits,
} from '../utils/validation';
import { BrandLogo } from './BrandLogo';
import { SportIcon } from './SportIcon';

interface PublicJoinModalProps {
  onBack: () => void;
  initialProfile?: PublicGymProfile | null;
}

const GOAL_OPTIONS: { value: JoinRequestGoal; label: string }[] = (
  Object.entries(JOIN_REQUEST_GOAL_LABELS_AR) as [JoinRequestGoal, string][]
).map(([value, label]) => ({ value, label }));

const TIME_OPTIONS: { value: JoinRequestPreferredTime; label: string }[] = (
  Object.entries(JOIN_REQUEST_TIME_LABELS_AR) as [JoinRequestPreferredTime, string][]
).map(([value, label]) => ({ value, label }));

const AGE_GROUP_OPTIONS: { value: Exclude<JoinRequestAgeGroup, ''>; label: string }[] = (
  Object.entries(JOIN_REQUEST_AGE_GROUP_LABELS_AR) as [
    Exclude<JoinRequestAgeGroup, ''>,
    string,
  ][]
).map(([value, label]) => ({ value, label }));

const GENDER_OPTIONS: { value: JoinRequestGender; label: string }[] = [
  { value: '', label: 'غير محدد' },
  { value: 'male', label: JOIN_REQUEST_GENDER_LABELS_AR.male },
  { value: 'female', label: JOIN_REQUEST_GENDER_LABELS_AR.female },
];

export const PublicJoinModal: React.FC<PublicJoinModalProps> = ({
  onBack,
  initialProfile = null,
}) => {
  const openedAtRef = useRef<number>(Date.now());

  const [loadingConfig, setLoadingConfig] = useState(true);
  const [configWarning, setConfigWarning] = useState<string | null>(null);
  const [profile, setProfile] = useState<PublicGymProfile>(
    initialProfile ?? {
      gymName: 'LIFE STYLE GYM',
      gymNameEn: 'LIFE STYLE GYM',
      phone: '',
      address: '',
      workingHours: '',
      joinFormEnabled: SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled,
      joinFormWelcomeText: SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText,
      updatedAt: null,
    }
  );
  const [sports, setSports] = useState<PublicSportOption[]>([]);

  // Form fields
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [ageGroup, setAgeGroup] = useState<JoinRequestAgeGroup>('');
  const [birthYearRaw, setBirthYearRaw] = useState('');
  const [gender, setGender] = useState<JoinRequestGender>('');
  const [goal, setGoal] = useState<JoinRequestGoal>('fitness');
  const [selectedSportIds, setSelectedSportIds] = useState<string[]>([]);
  const [preferredTime, setPreferredTime] = useState<JoinRequestPreferredTime>('evening');
  const [notes, setNotes] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [honeypot, setHoneypot] = useState('');

  // Submission states
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitJoinRequestResult | null>(null);

  useEffect(() => {
    openedAtRef.current = Date.now();
    let mounted = true;

    async function load() {
      setLoadingConfig(true);
      setConfigWarning(null);
      try {
        const data = await getPublicJoinConfig();
        if (!mounted) return;
        setProfile(data.profile);
        setSports(data.sports);
      } catch {
        if (!mounted) return;
        setConfigWarning('تم تحميل النموذج بالبيانات الافتراضية. تأكد من الاتصال بالإنترنت قبل الإرسال.');
      } finally {
        if (mounted) setLoadingConfig(false);
      }
    }

    void load();
    return () => {
      mounted = false;
    };
  }, []);

  // Close with Escape key for accessibility
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack, submitting]);

  const normalizedPhonePreview = useMemo(() => normalizeEgyptianPhone(phone), [phone]);
  const hasArabicDigitsInPhone = useMemo(() => /[٠-٩۰-۹]/.test(phone), [phone]);
  const isPhoneValid = useMemo(
    () => (phone.trim() === '' ? false : isValidEgyptianPhone(phone)),
    [phone]
  );

  const gymWhatsAppHref = useMemo(() => {
    if (!profile.phone || !isValidEgyptianPhone(profile.phone)) return '';
    return buildWhatsAppUrl(
      profile.phone,
      `مرحباً إدارة ${profile.gymName}، أود الاستفسار عن الاشتراك والانضمام للنادي.`
    );
  }, [profile.gymName, profile.phone]);

  const toggleSport = (sportId: string) => {
    setError(null);
    setSelectedSportIds((prev) => {
      if (prev.includes(sportId)) {
        return prev.filter((id) => id !== sportId);
      }
      if (prev.length >= JOIN_REQUEST_VALIDATION_LIMITS.maxSportsSelected) {
        setError(
          `يمكنك اختيار حتى ${JOIN_REQUEST_VALIDATION_LIMITS.maxSportsSelected} أنشطة رياضية كحد أقصى.`
        );
        return prev;
      }
      return [...prev, sportId];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const selectedSports = sports
      .filter((s) => selectedSportIds.includes(s.id))
      .map((s) => ({ id: s.id, name: s.name }));

    setSubmitting(true);
    try {
      const submission = await submitPublicJoinRequest({
        fullName,
        phone,
        ageGroup,
        birthYearRaw,
        gender,
        goal,
        selectedSports,
        preferredTime,
        notes,
        consentGiven,
        honeypot,
        fillDurationMs: Date.now() - openedAtRef.current,
      });
      setResult(submission);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'تعذر إرسال الطلب حالياً. يرجى المحاولة مرة أخرى.';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="join-community-title"
      className="fixed inset-0 z-50 bg-black text-white overflow-y-auto pt-safe pb-safe px-safe"
    >
      <div className="min-h-dvh flex flex-col">
        {/* Top Navigation Header */}
        <header className="sticky top-0 z-20 border-b border-zinc-900 bg-black/90 backdrop-blur-md">
          <div className="max-w-3xl mx-auto px-3 min-[360px]:px-4 sm:px-6 h-16 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBack}
              disabled={submitting}
              className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs sm:text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-white disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              <ArrowRight className="w-4 h-4 text-[#C9A84C] shrink-0" />
              <span>رجوع للدخول</span>
            </button>

            <BrandLogo size="sm" />
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 w-full max-w-3xl mx-auto px-3 min-[360px]:px-4 sm:px-6 py-5 sm:py-8 space-y-5">
          {/* Hero / Gym Info Banner */}
          <section className="rounded-xl border border-[#C9A84C]/35 bg-gradient-to-b from-[#141417] to-[#0b0b0d] p-4 sm:p-6 space-y-4">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C9A84C]">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>طلب انضمام مبدئي — بدون إنشاء حساب</span>
              </div>
              <h1
                id="join-community-title"
                className="text-xl min-[360px]:text-2xl sm:text-3xl font-extrabold text-white [text-wrap:balance]"
              >
                انضم إلى مجتمع {profile.gymName}
              </h1>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {profile.joinFormWelcomeText || SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText}
              </p>
            </div>

            {(profile.phone || profile.address || profile.workingHours) && (
              <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-center gap-2.5 sm:gap-4 text-xs text-zinc-300">
                {profile.phone && (
                  <a
                    href={`tel:${toWesternDigits(profile.phone).replace(/\s+/g, '')}`}
                    dir="ltr"
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-zinc-800 bg-black/60 text-white hover:border-[#C9A84C] transition-colors font-mono-num"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                    <span>{profile.phone}</span>
                  </a>
                )}

                {gymWhatsAppHref && (
                  <a
                    href={gymWhatsAppHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:border-emerald-500 hover:text-emerald-200 transition-colors font-semibold"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>واتساب الاستقبال</span>
                  </a>
                )}

                {profile.address && (
                  <span className="inline-flex items-center gap-1.5 text-zinc-400">
                    <MapPin className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                    <span>{profile.address}</span>
                  </span>
                )}

                {profile.workingHours && (
                  <span className="inline-flex items-center gap-1.5 text-zinc-400">
                    <Clock className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                    <span>{profile.workingHours}</span>
                  </span>
                )}
              </div>
            )}
          </section>

          {configWarning && (
            <div className="rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3 flex items-start gap-2.5 text-xs text-amber-200">
              <Info className="w-4 h-4 text-[#C9A84C] shrink-0 mt-0.5" />
              <span>{configWarning}</span>
            </div>
          )}

          {/* Loading State */}
          {loadingConfig ? (
            <div className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-6 space-y-4 animate-pulse">
              <div className="h-5 w-44 rounded bg-zinc-900" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="h-11 rounded-lg bg-zinc-900" />
                <div className="h-11 rounded-lg bg-zinc-900" />
              </div>
              <div className="h-24 rounded-lg bg-zinc-900" />
              <div className="h-12 rounded-lg bg-zinc-900" />
            </div>
          ) : !profile.joinFormEnabled ? (
            /* Disabled Form State */
            <section className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-[#C9A84C]/10 border border-[#C9A84C]/30 flex items-center justify-center mx-auto">
                <Info className="w-6 h-6 text-[#C9A84C]" />
              </div>
              <div className="space-y-2 max-w-md mx-auto">
                <h2 className="text-lg sm:text-xl font-bold text-white">
                  استقبال الطلبات عبر الموقع متوقف مؤقتاً
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  يمكنك زيارة فرع النادي مباشرة أو التواصل مع فريق الاستقبال عبر الهاتف أو واتساب لمعرفة أحدث الباقات والمواعيد.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                {gymWhatsAppHref && (
                  <a
                    href={gymWhatsAppHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>تواصل عبر واتساب</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg border border-zinc-700 text-sm font-semibold text-white hover:border-[#C9A84C] transition-colors cursor-pointer"
                >
                  <span>العودة لشاشة الدخول</span>
                </button>
              </div>
            </section>
          ) : result ? (
            /* Success / Neutral Daily-Duplicate Confirmation Screen */
            <section className="rounded-xl border border-[#C9A84C]/40 bg-[#0b0b0d] p-5 sm:p-8 space-y-6">
              <div className="flex flex-col items-center text-center space-y-3">
                <div
                  className={`w-14 h-14 rounded-full flex items-center justify-center border ${
                    result.status === 'created'
                      ? 'bg-emerald-950/40 border-emerald-600/50 text-emerald-400'
                      : 'bg-[#C9A84C]/10 border-[#C9A84C]/50 text-[#C9A84C]'
                  }`}
                >
                  <CheckCircle2 className="w-7 h-7" />
                </div>

                <h2 className="text-xl sm:text-2xl font-extrabold text-white [text-wrap:balance]">
                  {result.status === 'created'
                    ? 'تم استلام طلب انضمامك بنجاح!'
                    : 'طلبك مسجّل لدينا بالفعل'}
                </h2>

                <p className="text-xs sm:text-sm text-zinc-300 max-w-lg leading-relaxed">
                  {result.status === 'created'
                    ? `شكراً لتواصلك مع ${profile.gymName}. سيقوم فريق الاستقبال بمراجعة بياناتك والتواصل معك قريباً لتنسيق الموعد الأنسب لك.`
                    : `لدينا بالفعل طلب انضمام قيد المتابعة مسجّل لهذا الرقم (${result.normalizedPhone}) بتاريخ اليوم أو الفترة الحالية، لذلك لا حاجة لإعادة الإرسال الآن. سيتواصل معك فريق الاستقبال في أقرب وقت.`}
                </p>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-black/70 p-4 space-y-2.5 text-xs sm:text-sm">
                <p className="font-bold text-[#C9A84C]">ملخص البيانات المستلمة</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-zinc-300">
                  <div>
                    <span className="text-zinc-500">الاسم: </span>
                    <span className="text-white font-semibold">{fullName.trim()}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500">الموبايل: </span>
                    <span dir="ltr" className="text-white font-mono-num inline-block">
                      {result.normalizedPhone}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500">الهدف: </span>
                    <span className="text-white">{JOIN_REQUEST_GOAL_LABELS_AR[goal]}</span>
                  </div>
                  <div>
                    <span className="text-zinc-500">الوقت المفضل: </span>
                    <span className="text-white">{JOIN_REQUEST_TIME_LABELS_AR[preferredTime]}</span>
                  </div>
                </div>
              </div>

              {(profile.phone || profile.address) && (
                <div className="rounded-lg border border-zinc-800 bg-[#141417]/70 p-4 space-y-3">
                  <p className="text-xs font-semibold text-zinc-300">
                    هل ترغب في التواصل الفوري مع الاستقبال؟
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {profile.phone && (
                      <a
                        href={`tel:${toWesternDigits(profile.phone).replace(/\s+/g, '')}`}
                        className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg border border-zinc-700 bg-black text-xs sm:text-sm font-semibold text-white hover:border-[#C9A84C] transition-colors"
                      >
                        <Phone className="w-4 h-4 text-[#C9A84C]" />
                        <span dir="ltr" className="font-mono-num">
                          {profile.phone}
                        </span>
                      </a>
                    )}
                    {gymWhatsAppHref && (
                      <a
                        href={gymWhatsAppHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg border border-emerald-700/60 bg-emerald-950/40 text-xs sm:text-sm font-semibold text-emerald-200 hover:border-emerald-500 transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>مراسلة عبر واتساب</span>
                      </a>
                    )}
                  </div>
                  {profile.address && (
                    <p className="text-xs text-zinc-400 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                      <span>{profile.address}</span>
                    </p>
                  )}
                </div>
              )}

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={onBack}
                  className="w-full sm:w-auto min-h-[46px] px-6 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] transition-colors cursor-pointer"
                >
                  العودة إلى صفحة تسجيل الدخول
                </button>
              </div>
            </section>
          ) : (
            /* Public Lead Form */
            <form
              onSubmit={handleSubmit}
              noValidate
              className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-4 min-[360px]:p-5 sm:p-6 space-y-5"
            >
              {/* Anti-bot hidden honeypot field (never visible to real users) */}
              <div
                aria-hidden="true"
                className="fixed -left-[9999px] top-0 w-px h-px overflow-hidden opacity-0 pointer-events-none"
              >
                <label htmlFor="join-company-website">الموقع الإلكتروني</label>
                <input
                  id="join-company-website"
                  name="company_website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
                >
                  <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                  <span className="break-words min-w-0">{error}</span>
                </div>
              )}

              {/* Name & Phone */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="join-full-name" className="block text-xs font-semibold text-zinc-200">
                    الاسم الكامل <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="join-full-name"
                    type="text"
                    required
                    minLength={JOIN_REQUEST_VALIDATION_LIMITS.minNameLength}
                    maxLength={JOIN_REQUEST_VALIDATION_LIMITS.maxNameLength}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: أحمد محمود حسن"
                    className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="join-phone" className="block text-xs font-semibold text-zinc-200">
                    رقم الموبايل المصري <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="join-phone"
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    required
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01012345678"
                    aria-describedby="join-phone-hint"
                    className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                  />
                  <p id="join-phone-hint" className="text-[11px] text-zinc-400 leading-snug">
                    {hasArabicDigitsInPhone && normalizedPhonePreview ? (
                      <span>
                        سيتم الحفظ بصيغة:{' '}
                        <span dir="ltr" className="font-mono-num text-[#C9A84C] inline-block">
                          {normalizedPhonePreview}
                        </span>
                        {isPhoneValid ? ' ✓' : ''}
                      </span>
                    ) : (
                      'يبدأ بـ 010 أو 011 أو 012 أو 015 (ويقبل الأرقام العربية أو +20).'
                    )}
                  </p>
                </div>
              </div>

              {/* Optional Age Range, Birth Year, Gender */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="join-age-group" className="block text-xs font-semibold text-zinc-300">
                    الفئة العمرية (اختياري)
                  </label>
                  <select
                    id="join-age-group"
                    value={ageGroup}
                    onChange={(e) => setAgeGroup(e.target.value as JoinRequestAgeGroup)}
                    className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    <option value="">غير محدد</option>
                    {AGE_GROUP_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="join-birth-year" className="block text-xs font-semibold text-zinc-300">
                    سنة الميلاد (اختياري)
                  </label>
                  <input
                    id="join-birth-year"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={4}
                    value={birthYearRaw}
                    onChange={(e) => setBirthYearRaw(e.target.value)}
                    placeholder="مثال: 1998"
                    className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="join-gender" className="block text-xs font-semibold text-zinc-300">
                    النوع (اختياري)
                  </label>
                  <select
                    id="join-gender"
                    value={gender}
                    onChange={(e) => setGender(e.target.value as JoinRequestGender)}
                    className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    {GENDER_OPTIONS.map((opt) => (
                      <option key={opt.value || 'unset'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Primary Goal */}
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-zinc-200">
                  الهدف الرياضي الأساسي <span className="text-[#e05252]">*</span>
                </legend>
                <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {GOAL_OPTIONS.map((opt) => {
                    const active = goal === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setGoal(opt.value)}
                        className={`min-h-[44px] px-3 py-2 rounded-lg border text-right text-xs sm:text-sm font-medium transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          active
                            ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                            : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {active && <Check className="w-4 h-4 text-[#C9A84C] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* Preferred Sports from Active Sports */}
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-zinc-200">
                  الأنشطة الرياضية المفضلة (اختياري)
                </legend>
                {sports.length === 0 ? (
                  <div className="rounded-lg border border-zinc-800/80 bg-black/60 px-3.5 py-3 text-xs text-zinc-400">
                    سيعرض لك فريق الاستقبال جميع الأنشطة الرياضية المتاحة عند التواصل.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {sports.map((sport) => {
                      const selected = selectedSportIds.includes(sport.id);
                      return (
                        <button
                          key={sport.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => toggleSport(sport.id)}
                          className={`min-h-[46px] px-3 py-2 rounded-lg border text-right transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                            selected
                              ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                              : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <SportIcon icon={sport.icon} color={sport.color} size="sm" boxed={false} />
                            <span className="text-xs sm:text-sm font-medium truncate">{sport.name}</span>
                          </span>
                          {selected && <Check className="w-4 h-4 text-[#C9A84C] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </fieldset>

              {/* Preferred Time */}
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-zinc-200">
                  الوقت المفضل للتمرين <span className="text-[#e05252]">*</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {TIME_OPTIONS.map((opt) => {
                    const active = preferredTime === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPreferredTime(opt.value)}
                        className={`min-h-[44px] px-3 py-2 rounded-lg border text-right text-xs sm:text-sm font-medium transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          active
                            ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                            : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-4 h-4 text-[#C9A84C] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* Notes */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="join-notes" className="block text-xs font-semibold text-zinc-300">
                    ملاحظات أو استفسارات إضافية (اختياري)
                  </label>
                  <span className="text-[11px] font-mono-num text-zinc-400">
                    {notes.length}/{JOIN_REQUEST_VALIDATION_LIMITS.maxNotesLength}
                  </span>
                </div>
                <textarea
                  id="join-notes"
                  rows={3}
                  maxLength={JOIN_REQUEST_VALIDATION_LIMITS.maxNotesLength}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: أرغب في معرفة باقات الاشتراك الشهرية أو أوقات التدريب الفردي..."
                  className="w-full rounded-lg border border-zinc-800 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
                />
              </div>

              {/* Required Consent Checkbox & Arabic Privacy Notice */}
              <div className="rounded-lg border border-zinc-800 bg-black/70 p-3.5 sm:p-4 space-y-2.5">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    id="join-consent"
                    type="checkbox"
                    required
                    checked={consentGiven}
                    onChange={(e) => setConsentGiven(e.target.checked)}
                    className="mt-1 h-4 w-4 shrink-0 accent-[#C9A84C] rounded border-zinc-700 cursor-pointer"
                  />
                  <span className="text-xs sm:text-sm text-zinc-200 leading-relaxed">
                    أوافق على تواصل إدارة <strong className="text-white">{profile.gymName}</strong> معي عبر الهاتف أو واتساب، وعلى حفظ بياناتي المذكورة أعلاه لهذا الغرض. <span className="text-[#e05252]">*</span>
                  </span>
                </label>

                <div className="flex items-start gap-2 pt-1 text-[11px] sm:text-xs text-zinc-400 leading-relaxed">
                  <ShieldCheck className="w-4 h-4 text-[#C9A84C] shrink-0 mt-0.5" />
                  <p>
                    <strong className="text-zinc-300">إشعار الخصوصية:</strong> تُستخدم بياناتك حصرياً للتواصل بشأن طلب الانضمام والاستشارات الرياضية داخل {profile.gymName}، ولا تتم مشاركتها مع أي طرف ثالث. يتم الاحتفاظ بالبيانات وفق سياسة الخصوصية والمدة المحددة من الإدارة. إرسال هذا الطلب لا يُنشئ حساب دخول؛ تُنشأ الحسابات رسمياً بعد استكمال التسجيل في النادي.
                  </p>
                </div>
              </div>

              {/* Submit Actions */}
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={onBack}
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[46px] px-5 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-300 hover:border-zinc-600 hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  إلغاء والعودة
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[48px] px-7 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>{submitting ? 'جارٍ إرسال الطلب...' : 'إرسال طلب الانضمام'}</span>
                </button>
              </div>
            </form>
          )}
        </main>
      </div>
    </div>
  );
};
