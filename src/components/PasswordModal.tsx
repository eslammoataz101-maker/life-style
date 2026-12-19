import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import {
  changeOwnPassword,
  reissueUserLoginAsAdmin,
  sendPasswordResetEmailAsAdmin,
  setMustChangePasswordAsAdmin,
} from '../services/authService';
import type { UserAccount } from '../types/auth';
import { isInternalAuthEmail, translateFirebaseAuthError } from '../utils/validation';

interface AdminPasswordModalProps {
  adminProfile: UserAccount;
  targetUser: UserAccount;
  onClose: () => void;
  onUpdated: () => void;
}

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => chars[b % chars.length])
    .join('');
}

export const AdminPasswordModal: React.FC<AdminPasswordModalProps> = ({
  adminProfile,
  targetUser,
  onClose,
  onUpdated,
}) => {
  const isSelf = targetUser.uid === adminProfile.uid;
  const hasDirectEmailReset =
    Boolean(targetUser.recoveryEmail) && !isInternalAuthEmail(targetUser.authEmail);

  const [newTempPassword, setNewTempPassword] = useState('');
  const [showTempPass, setShowTempPass] = useState(false);
  const [reissueUsername, setReissueUsername] = useState(targetUser.username);
  const [reissueEmail, setReissueEmail] = useState(
    isInternalAuthEmail(targetUser.authEmail) ? targetUser.recoveryEmail || '' : ''
  );
  const [reissueMustChange, setReissueMustChange] = useState(true);
  const [busy, setBusy] = useState<'flag' | 'email' | 'reissue' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [reissuedCredentials, setReissuedCredentials] = useState<{
    username: string;
    phone: string;
    password: string;
    linkedLabel: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  const handleToggleMustChange = async (required: boolean) => {
    setError(null);
    setSuccess(null);
    setBusy('flag');
    try {
      await setMustChangePasswordAsAdmin(adminProfile, targetUser, required);
      setSuccess(
        required
          ? 'تم تفعيل إلزام تغيير كلمة المرور عند الدخول القادم.'
          : 'تم رفع قيد تغيير كلمة المرور عن هذا الحساب.'
      );
      onUpdated();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSendResetEmail = async () => {
    setError(null);
    setSuccess(null);
    setBusy('email');
    try {
      await sendPasswordResetEmailAsAdmin(adminProfile, targetUser);
      setSuccess(
        `تم إرسال رابط إعادة تعيين كلمة المرور إلى (${targetUser.recoveryEmail}) وتوثيق العملية في سجل الأمان.`
      );
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleReissueLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy('reissue');
    try {
      const issuedPassword = newTempPassword;
      const res = await reissueUserLoginAsAdmin(adminProfile, targetUser, {
        newPassword: issuedPassword,
        newUsername: reissueUsername,
        newRecoveryEmail: reissueEmail,
        mustChangePassword: reissueMustChange,
      });

      const linkedLabel = res.linkedMemberId
        ? `تم الحفاظ على سجل العضو (${res.linkedMemberId}) بالكامل`
        : res.linkedCoachId
          ? `تم الحفاظ على سجل المدرب (${res.linkedCoachId}) بالكامل`
          : 'تم الحفاظ على نوع الحساب وصلاحياته';

      setReissuedCredentials({
        username: res.username,
        phone: targetUser.phone,
        password: issuedPassword,
        linkedLabel,
      });
      setNewTempPassword('');
      setSuccess('تم إصدار بيانات الدخول الجديدة وتعطيل الدخول القديم بنجاح.');
      onUpdated();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleCopyCredentials = async () => {
    if (!reissuedCredentials) return;
    const text = [
      `بيانات دخول LIFE STYLE GYM — ${targetUser.fullName}`,
      `اسم المستخدم: ${reissuedCredentials.username}`,
      `رقم الهاتف: ${reissuedCredentials.phone}`,
      `كلمة المرور المؤقتة: ${reissuedCredentials.password}`,
    ].join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedCreds(true);
    window.setTimeout(() => setCopiedCreds(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe">
      <div className="min-h-full flex items-start justify-center py-2 sm:py-6">
        <div className="w-full max-w-lg rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-[#C9A84C] shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                إدارة كلمة مرور: {targetUser.fullName}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-5">
            {error && (
              <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs sm:text-sm text-red-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span className="break-words min-w-0">{error}</span>
              </div>
            )}

            {success && (
              <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3 text-xs sm:text-sm text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{success}</span>
              </div>
            )}

            {reissuedCredentials && (
              <div className="rounded-xl border border-[#C9A84C]/50 bg-[#C9A84C]/10 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#C9A84C]">بيانات الدخول الجديدة الجاهزة للتسليم</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCredentials()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#C9A84C]/40 bg-black px-2.5 py-1 text-[11px] font-semibold text-white hover:border-[#C9A84C] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedCreds ? 'تم النسخ' : 'نسخ البيانات'}</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono-num text-zinc-200">
                  <div>
                    اسم المستخدم: <strong dir="ltr">{reissuedCredentials.username}</strong>
                  </div>
                  <div>
                    الهاتف: <strong dir="ltr">{reissuedCredentials.phone}</strong>
                  </div>
                  <div className="sm:col-span-2">
                    كلمة المرور المؤقتة:{' '}
                    <strong dir="ltr" className="text-[#C9A84C] select-all">
                      {reissuedCredentials.password}
                    </strong>
                  </div>
                </div>
                <p className="text-[11px] text-emerald-300">{reissuedCredentials.linkedLabel}</p>
              </div>
            )}

            {/* 1. Mandatory password change toggle */}
            {!isSelf && (
              <div className="space-y-2.5 pb-4 border-b border-zinc-900">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ShieldAlert className="w-4 h-4 text-[#C9A84C] shrink-0" />
                  <span>قيد تغيير كلمة المرور عند الدخول القادم</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  عند التفعيل يُطلب من المستخدم تعيين كلمة مرور جديدة عند دخوله التالي، ويُزال القيد تلقائياً بمجرد إتمام التغيير.
                </p>
                <div className="flex flex-wrap gap-2">
                  {targetUser.mustChangePassword ? (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleToggleMustChange(false)}
                      className="min-h-[42px] px-4 rounded-lg border border-emerald-700/70 bg-emerald-950/40 text-emerald-300 font-semibold text-xs sm:text-sm hover:bg-emerald-950/70 disabled:opacity-50 cursor-pointer"
                    >
                      {busy === 'flag' ? 'جارٍ التحديث...' : 'إلغاء إلزام تغيير كلمة المرور'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleToggleMustChange(true)}
                      className="min-h-[42px] px-4 rounded-lg border border-zinc-700 bg-zinc-900 text-white font-semibold text-xs sm:text-sm hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 cursor-pointer"
                    >
                      {busy === 'flag' ? 'جارٍ التفعيل...' : 'تفعيل الإلزام عند الدخول القادم'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 2. Password reset link via real email */}
            <div className="space-y-2.5 pb-4 border-b border-zinc-900">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Mail className="w-4 h-4 text-[#C9A84C] shrink-0" />
                <span>إرسال رابط إعادة تعيين الباسورد (للحسابات ببريد حقيقي)</span>
              </div>

              {hasDirectEmailReset ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    البريد المسجّل:{' '}
                    <span dir="ltr" className="font-mono-num text-zinc-200">
                      {targetUser.recoveryEmail}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleSendResetEmail()}
                    className="min-h-[42px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-xs sm:text-sm hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Mail className="w-4 h-4" />
                    <span>{busy === 'email' ? 'جارٍ الإرسال...' : 'إرسال رابط إعادة تعيين الباسورد'}</span>
                  </button>
                </div>
              ) : (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {targetUser.recoveryEmail
                    ? 'هذا الحساب مُنشأ بالنظام القديم ولا يقبل رابط البريد مباشرة. استخدم "إصدار بيانات دخول جديدة" بالأسفل وأدخل البريد لتفعيل الروابط مستقبلاً.'
                    : 'هذا الحساب غير مربوط ببريد إلكتروني. استخدم "إصدار بيانات دخول جديدة" بالأسفل إذا نسي المستخدم كلمة المرور.'}
                </p>
              )}
            </div>

            {/* 3. Reissue new login for same member/coach/user */}
            {!isSelf && !reissuedCredentials && (
              <form onSubmit={handleReissueLogin} className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <UserPlus className="w-4 h-4 text-[#C9A84C] shrink-0" />
                  <span>إصدار بيانات دخول جديدة لنفس المستخدم</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  يُنشئ حساب دخول جديد بكلمة مرور مؤقتة ويعطّل الحساب القديم فوراً، مع الحفاظ الكامل على سجل العضو أو المدرب (الاشتراكات، المدفوعات، الحضور، النقاط، والمكافآت).
                </p>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="reissue-pass" className="text-xs font-semibold text-zinc-300">
                      كلمة المرور المؤقتة الجديدة (8 أحرف+)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setNewTempPassword(generateTempPassword());
                        setShowTempPass(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs text-[#C9A84C] hover:underline cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>توليد كلمة قوية</span>
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="reissue-pass"
                      type={showTempPass ? 'text' : 'password'}
                      dir="ltr"
                      required
                      minLength={8}
                      maxLength={72}
                      value={newTempPassword}
                      onChange={(e) => setNewTempPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black pl-10 pr-3.5 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowTempPass((v) => !v)}
                      aria-label={showTempPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      className="absolute inset-y-0 left-0 px-3 flex items-center text-zinc-400 hover:text-white cursor-pointer"
                    >
                      {showTempPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="reissue-username" className="text-xs font-semibold text-zinc-300">
                      اسم المستخدم (يمكن إبقاءه كما هو)
                    </label>
                    <input
                      id="reissue-username"
                      type="text"
                      dir="ltr"
                      required
                      minLength={3}
                      maxLength={32}
                      value={reissueUsername}
                      onChange={(e) => setReissueUsername(e.target.value)}
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="reissue-email" className="text-xs font-semibold text-zinc-300">
                      بريد إلكتروني (اختياري)
                    </label>
                    <input
                      id="reissue-email"
                      type="email"
                      dir="ltr"
                      maxLength={150}
                      value={reissueEmail}
                      onChange={(e) => setReissueEmail(e.target.value)}
                      placeholder="user@email.com"
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={reissueMustChange}
                    onChange={(e) => setReissueMustChange(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#C9A84C]"
                  />
                  <span>إلزام المستخدم بتغيير كلمة المرور المؤقتة عند أول دخول</span>
                </label>

                <button
                  type="submit"
                  disabled={busy !== null}
                  className="w-full min-h-[44px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                >
                  {busy === 'reissue'
                    ? 'جارٍ إصدار الدخول الجديد...'
                    : 'إصدار بيانات دخول جديدة وتعطيل القديم'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface SelfPasswordModalProps {
  userProfile: UserAccount;
  onClose: () => void;
}

export const SelfPasswordModal: React.FC<SelfPasswordModalProps> = ({ userProfile, onClose }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور الجديدتان غير متطابقتين.');
      return;
    }
    setSubmitting(true);
    try {
      await changeOwnPassword(userProfile, currentPassword, newPassword);
      setSuccess(true);
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe">
      <div className="min-h-full flex items-start justify-center py-2 sm:py-8">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <h2 className="text-sm sm:text-base font-bold text-white">تغيير كلمة المرور الخاصة بك</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-4">
            {error && (
              <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs sm:text-sm text-red-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {success ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-4 flex items-center gap-3 text-sm text-emerald-200">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>تم تحديث كلمة المرور بنجاح وتسجيل العملية في سجل الأمان.</span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full min-h-[44px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="self-cur" className="block text-xs font-semibold text-zinc-300">
                    كلمة المرور الحالية
                  </label>
                  <input
                    id="self-cur"
                    type="password"
                    dir="ltr"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="self-new" className="block text-xs font-semibold text-zinc-300">
                    كلمة المرور الجديدة (8 أحرف+)
                  </label>
                  <input
                    id="self-new"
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
                  <label htmlFor="self-confirm" className="block text-xs font-semibold text-zinc-300">
                    تأكيد كلمة المرور الجديدة
                  </label>
                  <input
                    id="self-confirm"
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
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'جارٍ التحديث...' : 'حفظ كلمة المرور'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
