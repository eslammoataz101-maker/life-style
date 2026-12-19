import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import gymHeroImg from '../assets/images/gym-hero.webp';
import { useAuth } from '../context/AuthContext';
import { firebaseConfig } from '../lib/firebase';
import {
  bootstrapFirstAdmin,
  changeOwnPassword,
  loginWithIdentifier,
  requestPasswordResetByEmail,
} from '../services/authService';
import { getPublicGymProfile } from '../services/joinRequestsService';
import type { PublicGymProfile } from '../types/auth';
import {
  buildWhatsAppUrl,
  isValidEgyptianPhone,
  isValidEmail,
  toWesternDigits,
  translateFirebaseAuthError,
} from '../utils/validation';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

const PublicJoinModal = lazy(() =>
  import('./PublicJoinModal').then((m) => ({ default: m.PublicJoinModal }))
);

const AuthVisualPanel: React.FC<{ isSetup: boolean }> = ({ isSetup }) => {
  const [bgFailed, setBgFailed] = useState(false);

  return (
    <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between overflow-hidden bg-[#08080a] border-r border-zinc-900">
      {!bgFailed && (
        <img
          src={gymHeroImg}
          alt="نادي LIFE STYLE GYM الرياضي"
          onError={() => setBgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/65 to-black/35" />

      <div className="relative z-10 flex items-center justify-between p-8 xl:p-12">
        <BrandLogo size="md" responsiveCompact={false} />
        <PWAInstallButton compact />
      </div>

      <div className="relative z-10 p-8 xl:p-12 max-w-xl space-y-5">
        <p className="text-sm font-semibold text-[#C9A84C]">
          {isSetup ? 'التهيئة الآمنة للتشغيل الأول' : 'بوابة إدارة النادي الرياضي'}
        </p>
        <h2 className="text-3xl xl:text-4xl font-extrabold leading-tight text-white [text-wrap:balance]">
          {isSetup
            ? 'إعداد حساب المدير الأول وتفعيل قواعد الحماية'
            : 'إدارة احترافية متكاملة لنادي لايف ستايل جيم'}
        </h2>
        <p className="text-base leading-relaxed text-zinc-300">
          {isSetup
            ? 'يتم إنشاء حساب المدير الرئيسي مرة واحدة فقط مع إغلاق التسجيل العام تلقائياً على مستوى قاعدة البيانات، لضمان أعلى درجات الأمان.'
            : 'منصة موحدة لإدارة الأعضاء والاشتراكات والمالية والحضور بصلاحيات دقيقة محمية على مستوى قاعدة البيانات السحابية.'}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-2 text-xs text-zinc-400">
          <span>القاهرة، مصر (Africa/Cairo)</span>
          <span aria-hidden="true">·</span>
          <span>العملة: الجنيه المصري (EGP)</span>
          <span aria-hidden="true">·</span>
          <span>يعمل دون إنترنت (PWA)</span>
        </div>
      </div>
    </div>
  );
};

const EmailPasswordConsoleGuide: React.FC = () => (
  <div className="rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/5 p-3.5 sm:p-4 space-y-2.5 text-xs text-zinc-200 leading-relaxed">
    <p className="font-bold text-[#C9A84C]">خطوة لازمة في Firebase Console (مرة واحدة فقط):</p>
    <ol className="list-decimal list-inside space-y-1.5 text-zinc-300">
      <li>
        افتح مشروع Firebase (<span className="font-mono-num text-white break-all">{firebaseConfig.projectId}</span>) ثم انتقل إلى{' '}
        <strong className="text-white">Authentication → Sign-in method</strong>.
      </li>
      <li>
        اضغط <strong className="text-white">Add new provider</strong> واختر{' '}
        <strong className="text-white">Email/Password</strong> ثم فعّل الخيار الأول واضغط <strong className="text-white">Save</strong>.
      </li>
      <li>عد إلى هنا وأعد المحاولة مباشرة.</li>
    </ol>
  </div>
);

export const FirstRunSetupScreen: React.FC = () => {
  const { refreshSystemState } = useAuth();
  const [gymName, setGymName] = useState('LIFE STYLE GYM');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsConsoleEnable, setNeedsConsoleEnable] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNeedsConsoleEnable(false);

    if (password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setSubmitting(true);
    try {
      await bootstrapFirstAdmin({
        gymName,
        fullName,
        username,
        phone,
        recoveryEmail,
        password,
      });
      await refreshSystemState();
    } catch (err) {
      const translated = translateFirebaseAuthError(err);
      setError(translated.message);
      if (translated.isEmailPasswordDisabled) {
        setNeedsConsoleEnable(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-black text-white grid grid-cols-1 lg:grid-cols-12 items-stretch">
      <div className="lg:col-span-5 flex flex-col lg:justify-between p-4 min-[360px]:p-5 sm:p-8 lg:p-10 pt-safe pb-safe px-safe bg-black min-w-0">
        <div className="w-full max-w-md mx-auto flex flex-col space-y-5 lg:my-auto min-w-0">
          <div className="flex items-center justify-between gap-2 lg:hidden pb-3 border-b border-zinc-900">
            <BrandLogo size="sm" />
            <PWAInstallButton compact />
          </div>

          <div className="space-y-5 min-w-0">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C9A84C]">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>التشغيل الأول للنظام</span>
            </div>
            <h1 className="text-xl min-[360px]:text-2xl sm:text-3xl font-extrabold text-white [text-wrap:balance]">
              إنشاء حساب المدير الأول
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
              تظهر هذه الشاشة لمرة واحدة فقط. فور إنشاء المدير الأول يتم قفل التسجيل العام نهائياً في قواعد الأمان.
            </p>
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

          {needsConsoleEnable && <EmailPasswordConsoleGuide />}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="setup-gym" className="block text-xs font-semibold text-zinc-300">
                اسم النادي
              </label>
              <input
                id="setup-gym"
                type="text"
                required
                maxLength={100}
                value={gymName}
                onChange={(e) => setGymName(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                placeholder="LIFE STYLE GYM"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="setup-fullname" className="block text-xs font-semibold text-zinc-300">
                الاسم الكامل للمدير
              </label>
              <input
                id="setup-fullname"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                placeholder="مثال: إسلام معتز"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label htmlFor="setup-username" className="block text-xs font-semibold text-zinc-300">
                  اسم المستخدم (إنجليزي)
                </label>
                <input
                  id="setup-username"
                  type="text"
                  dir="ltr"
                  required
                  minLength={3}
                  maxLength={32}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white font-mono-num placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                  placeholder="admin"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="setup-phone" className="block text-xs font-semibold text-zinc-300">
                  رقم الموبايل المصري
                </label>
                <input
                  id="setup-phone"
                  type="tel"
                  dir="ltr"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white font-mono-num placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                  placeholder="01012345678"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="setup-email" className="block text-xs font-semibold text-zinc-300">
                بريد إلكتروني خاص للإدارة (اختياري — يُحفظ بسريّة ولا يظهر في فهرس الدخول)
              </label>
              <input
                id="setup-email"
                type="email"
                dir="ltr"
                maxLength={150}
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                placeholder="admin@example.com"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label htmlFor="setup-pass" className="block text-xs font-semibold text-zinc-300">
                  كلمة المرور (8 أحرف+)
                </label>
                <div className="relative">
                  <input
                    id="setup-pass"
                    type={showPass ? 'text' : 'password'}
                    dir="ltr"
                    required
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pl-10 pr-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    className="absolute inset-y-0 left-0 px-3 flex items-center text-zinc-400 hover:text-white cursor-pointer"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="setup-pass-confirm" className="block text-xs font-semibold text-zinc-300">
                  تأكيد كلمة المرور
                </label>
                <input
                  id="setup-pass-confirm"
                  type={showPass ? 'text' : 'password'}
                  dir="ltr"
                  required
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] mt-2 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>{submitting ? 'جارٍ تهيئة النظام...' : 'إنشاء المدير الأول وتفعيل النظام'}</span>
            </button>
          </form>
          </div>
        </div>

        <p className="text-xs text-zinc-500 text-center lg:text-right pt-6 lg:pt-4 w-full max-w-md mx-auto lg:max-w-none">
          LIFE STYLE GYM · جميع الحقوق محفوظة
        </p>
      </div>

      <AuthVisualPanel isSetup />
    </div>
  );
};

export const LoginScreen: React.FC = () => {
  const { disabledNotice, clearDisabledNotice } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsConsoleEnable, setNeedsConsoleEnable] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [publicProfile, setPublicProfile] = useState<PublicGymProfile | null>(null);

  useEffect(() => {
    let mounted = true;
    void getPublicGymProfile().then((prof) => {
      if (mounted && prof) {
        setPublicProfile(prof);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNeedsConsoleEnable(false);
    clearDisabledNotice();
    setSubmitting(true);

    try {
      await loginWithIdentifier(identifier, password);
    } catch (err) {
      const translated = translateFirebaseAuthError(err);
      setError(translated.message);
      if (translated.isEmailPasswordDisabled) {
        setNeedsConsoleEnable(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenForgotModal = () => {
    setResetError(null);
    setResetSent(false);
    setResetEmail(isValidEmail(identifier.trim().toLowerCase()) ? identifier.trim().toLowerCase() : '');
    setShowForgotModal(true);
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetSubmitting(true);
    try {
      await requestPasswordResetByEmail(resetEmail);
      setResetSent(true);
    } catch (err) {
      setResetError(translateFirebaseAuthError(err).message);
    } finally {
      setResetSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-black text-white grid grid-cols-1 lg:grid-cols-12 items-stretch">
      <div className="lg:col-span-5 flex flex-col lg:justify-between p-4 min-[360px]:p-5 sm:p-8 lg:p-10 pt-safe pb-safe px-safe bg-black min-w-0">
        <div className="w-full max-w-md mx-auto space-y-5 lg:my-auto min-w-0">
          <div className="flex items-center justify-between gap-2 lg:hidden pb-3 border-b border-zinc-900">
            <BrandLogo size="sm" />
            <PWAInstallButton compact />
          </div>

          <div className="space-y-5 min-w-0">
          <div className="space-y-2.5">
            <div className="hidden lg:block pb-1">
              <BrandLogo size="lg" fullEmblem />
            </div>
            <h1 className="text-xl min-[360px]:text-2xl sm:text-3xl font-extrabold text-white [text-wrap:balance]">
              تسجيل الدخول إلى النظام
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400">
              أدخل اسم المستخدم أو رقم الهاتف المصري أو البريد الإلكتروني المسجّل.
            </p>
          </div>

          {disabledNotice && (
            <div
              role="alert"
              className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{disabledNotice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{error}</span>
            </div>
          )}

          {needsConsoleEnable && <EmailPasswordConsoleGuide />}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-identifier" className="block text-xs font-semibold text-zinc-300">
                اسم المستخدم أو رقم الهاتف أو البريد الإلكتروني
              </label>
              <input
                id="login-identifier"
                type="text"
                dir="ltr"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3.5 text-sm text-white font-mono-num placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                placeholder="username أو 01012345678 أو email@example.com"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="login-password" className="block text-xs font-semibold text-zinc-300">
                  كلمة المرور
                </label>
                <button
                  type="button"
                  onClick={handleOpenForgotModal}
                  className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer"
                >
                  نسيت كلمة المرور؟
                </button>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPass ? 'text' : 'password'}
                  dir="ltr"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-[46px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pl-11 pr-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none text-left"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute inset-y-0 left-0 px-3.5 flex items-center text-zinc-400 hover:text-white cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] mt-2 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-4 h-4 shrink-0" />
              <span>{submitting ? 'جارٍ التحقق من البيانات...' : 'دخول'}</span>
            </button>
          </form>

          {/* Public "Join the Community" Lead Card (no self-account creation) */}
          <div className="rounded-xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <p className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#C9A84C] shrink-0" />
                  <span>لست عضواً؟ انضم إلى مجتمع LIFE STYLE GYM</span>
                </p>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  أرسل طلب انضمام مبدئي ليتواصل معك فريق الاستقبال وتحديد أنسب برنامج واشتراك لك.
                </p>
              </div>
            </div>

            {publicProfile && (publicProfile.phone || publicProfile.address) && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300 pt-0.5">
                {publicProfile.phone && (
                  <a
                    href={`tel:${toWesternDigits(publicProfile.phone).replace(/\s+/g, '')}`}
                    dir="ltr"
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg border border-zinc-800 bg-black text-zinc-200 hover:border-[#C9A84C] transition-colors font-mono-num"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                    <span>{publicProfile.phone}</span>
                  </a>
                )}
                {publicProfile.phone && isValidEgyptianPhone(publicProfile.phone) && (
                  <a
                    href={buildWhatsAppUrl(
                      publicProfile.phone,
                      `مرحباً إدارة ${publicProfile.gymName}، أود الاستفسار عن الاشتراك والانضمام للنادي.`
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg border border-emerald-800/60 bg-emerald-950/30 text-emerald-300 hover:border-emerald-500 transition-colors font-semibold"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>واتساب</span>
                  </a>
                )}
                {publicProfile.address && (
                  <span className="inline-flex items-center gap-1 text-zinc-400">
                    <MapPin className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                    <span>{publicProfile.address}</span>
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowJoinModal(true)}
              className="w-full min-h-[46px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>سجّل بياناتك</span>
            </button>
          </div>

          <div className="pt-3 border-t border-zinc-900 text-xs text-zinc-500 leading-relaxed">
            التسجيل الذاتي مغلق لحماية بيانات الأعضاء. يتم إنشاء جميع الحسابات حصرياً من خلال إدارة النادي.
          </div>
          </div>
        </div>

        <p className="text-xs text-zinc-500 text-center lg:text-right pt-5 lg:pt-4 w-full max-w-md mx-auto lg:max-w-none">
          LIFE STYLE GYM · القاهرة، مصر
        </p>
      </div>

      <AuthVisualPanel isSetup={false} />

      {showJoinModal && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-6 text-sm text-zinc-300">
              جارٍ تحميل نموذج الانضمام...
            </div>
          }
        >
          <PublicJoinModal
            initialProfile={publicProfile}
            onBack={() => setShowJoinModal(false)}
          />
        </Suspense>
      )}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm p-4 pt-safe pb-safe">
          <div className="min-h-full flex items-center justify-center">
            <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[#C9A84C] shrink-0" />
                  <h2 className="text-base font-bold text-white">استعادة كلمة المرور</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowForgotModal(false)}
                  className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 min-h-[36px] px-2 cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>رجوع للدخول</span>
                </button>
              </div>

              {resetError && (
                <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs sm:text-sm text-red-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                  <span>{resetError}</span>
                </div>
              )}

              {resetSent ? (
                <div className="space-y-4">
                  <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-4 flex items-start gap-3 text-xs sm:text-sm text-emerald-200 leading-relaxed">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>
                      إذا كان البريد الإلكتروني مسجلاً لدينا، فسيتم إرسال رابط إعادة تعيين كلمة المرور إليه خلال لحظات. يرجى فحص البريد الوارد أو مجلد الرسائل غير المرغوب فيها (Spam).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowForgotModal(false)}
                    className="w-full min-h-[44px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] cursor-pointer"
                  >
                    العودة لتسجيل الدخول
                  </button>
                </div>
              ) : (
                <form onSubmit={handleForgotSubmit} className="space-y-4">
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                    أدخل بريدك الإلكتروني المسجّل في النادي وسنرسل لك رابطاً لتعيين كلمة مرور جديدة.
                  </p>
                  <div className="space-y-1.5">
                    <label htmlFor="forgot-email" className="block text-xs font-semibold text-zinc-300">
                      البريد الإلكتروني
                    </label>
                    <input
                      id="forgot-email"
                      type="email"
                      dir="ltr"
                      required
                      maxLength={150}
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="rounded-lg border border-zinc-800 bg-black/70 p-3 text-[11px] text-zinc-400 leading-relaxed">
                    إذا كان حسابك بدون بريد إلكتروني، يرجى مراجعة الاستقبال أو إدارة النادي لإصدار بيانات دخول جديدة لك مع الحفاظ على اشتراكاتك وسجل حضورك ونقاطك بالكامل.
                  </div>
                  <button
                    type="submit"
                    disabled={resetSubmitting}
                    className="w-full min-h-[44px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                  >
                    {resetSubmitting ? 'جارٍ الإرسال...' : 'إرسال رابط إعادة التعيين'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const ForcedPasswordChangeScreen: React.FC = () => {
  const { userProfile, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!userProfile) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور الجديدتان غير متطابقتين.');
      return;
    }
    setSubmitting(true);
    try {
      await changeOwnPassword(userProfile, currentPassword, newPassword);
      setStatusMessage('تم تغيير كلمة المرور بنجاح! جارٍ فتح حسابك الآن...');
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-black text-white overflow-y-auto p-4 sm:p-6 pt-safe pb-safe px-safe">
      <div className="min-h-full flex items-start sm:items-center justify-center py-4">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-8 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <BrandLogo size="sm" />
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white min-h-[40px] px-2 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
              <span>خروج</span>
            </button>
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C9A84C]">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>تحديث إلزامي للأمان</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-white">تغيير كلمة المرور قبل المتابعة</h1>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
              أهلاً {userProfile.fullName}. يلزم تعيين كلمة مرور شخصية جديدة لحسابك قبل استخدام النظام.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs sm:text-sm text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {statusMessage ? (
            <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-4 flex items-start gap-3 text-xs sm:text-sm text-emerald-200 leading-relaxed">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <span>{statusMessage}</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="force-cur" className="block text-xs font-semibold text-zinc-300">
                  كلمة المرور الحالية
                </label>
                <input
                  id="force-cur"
                  type="password"
                  dir="ltr"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="force-new" className="block text-xs font-semibold text-zinc-300">
                  كلمة المرور الجديدة (8 أحرف على الأقل)
                </label>
                <input
                  id="force-new"
                  type="password"
                  dir="ltr"
                  required
                  minLength={8}
                  maxLength={72}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="force-confirm" className="block text-xs font-semibold text-zinc-300">
                  تأكيد كلمة المرور الجديدة
                </label>
                <input
                  id="force-confirm"
                  type="password"
                  dir="ltr"
                  required
                  minLength={8}
                  maxLength={72}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {submitting ? 'جارٍ التحديث...' : 'حفظ كلمة المرور والمتابعة'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
