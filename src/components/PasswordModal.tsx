import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  KeyRound,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import { CLOUD_FUNCTIONS_REFERENCE } from '../lib/cloudFunctionsReference';
import {
  adminResetPasswordViaFunction,
  changeOwnPassword,
  hasCloudFunctionsConfigured,
  setMustChangePasswordAsAdmin,
} from '../services/authService';
import type { UserAccount } from '../types/auth';
import { translateFirebaseAuthError } from '../utils/validation';

interface AdminPasswordModalProps {
  adminProfile: UserAccount;
  targetUser: UserAccount;
  onClose: () => void;
  onUpdated: () => void;
}

export const AdminPasswordModal: React.FC<AdminPasswordModalProps> = ({
  adminProfile,
  targetUser,
  onClose,
  onUpdated,
}) => {
  const functionsReady = hasCloudFunctionsConfigured();
  const isSelf = targetUser.uid === adminProfile.uid;

  const [newTempPassword, setNewTempPassword] = useState('');
  const [busy, setBusy] = useState<'reset' | 'flag' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleToggleMustChange = async (required: boolean) => {
    setError(null);
    setSuccess(null);
    setBusy('flag');
    try {
      await setMustChangePasswordAsAdmin(adminProfile, targetUser, required);
      setSuccess(
        required
          ? 'تم تفعيل قيد تغيير كلمة المرور الإلزامي عند الدخول القادم.'
          : 'تم رفع قيد تغيير كلمة المرور الإلزامي عن هذا الحساب.'
      );
      onUpdated();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleDirectReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy('reset');
    try {
      await adminResetPasswordViaFunction(targetUser.uid, newTempPassword);
      setNewTempPassword('');
      setSuccess('تم تعيين كلمة المرور الجديدة عبر دالة الخادم وتفعيل إلزام التغيير عند الدخول القادم.');
      onUpdated();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleCopySnippet = async () => {
    await navigator.clipboard.writeText(CLOUD_FUNCTIONS_REFERENCE.trim());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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

            {/* 1. Mandatory password change toggle (server-locked in firestore.rules) */}
            {!isSelf && (
              <div className="space-y-2.5 pb-4 border-b border-zinc-900">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ShieldAlert className="w-4 h-4 text-[#C9A84C] shrink-0" />
                  <span>قيد تغيير كلمة المرور عند الدخول القادم</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  قواعد الأمان تمنع المستخدم من إلغاء هذا القيد بنفسه؛ يُزال فقط بعد تغيير حقيقي لكلمة المرور عبر دالة الخادم أو بمراجعة المدير.
                </p>
                <div className="flex flex-wrap gap-2">
                  {targetUser.mustChangePassword ? (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleToggleMustChange(false)}
                      className="min-h-[44px] px-4 rounded-lg border border-emerald-700/70 bg-emerald-950/40 text-emerald-300 font-semibold text-xs sm:text-sm hover:bg-emerald-950/70 disabled:opacity-50 cursor-pointer"
                    >
                      {busy === 'flag' ? 'جارٍ التحديث...' : 'رفع القيد بعد التأكد من التغيير'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleToggleMustChange(true)}
                      className="min-h-[44px] px-4 rounded-lg border border-zinc-700 bg-zinc-900 text-white font-semibold text-xs sm:text-sm hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 cursor-pointer"
                    >
                      {busy === 'flag' ? 'جارٍ التفعيل...' : 'تفعيل الإلزام عند الدخول القادم'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 2. Server Cloud Function Direct Reset */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Server className="w-4 h-4 text-[#A52A2A] shrink-0" />
                  <span>تعيين كلمة مرور جديدة مباشرة (دالة الخادم)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  className="text-xs text-[#C9A84C] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {showCode ? 'إخفاء كود الدوال' : 'عرض كود Cloud Functions'}
                </button>
              </div>

              {functionsReady ? (
                <form onSubmit={handleDirectReset} className="space-y-3">
                  <input
                    type="password"
                    dir="ltr"
                    required
                    minLength={8}
                    maxLength={72}
                    value={newTempPassword}
                    onChange={(e) => setNewTempPassword(e.target.value)}
                    placeholder="كلمة مرور مؤقتة جديدة (8 أحرف+)"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy !== null}
                    className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                  >
                    {busy === 'reset' ? 'جارٍ التعيين...' : 'تعيين كلمة المرور الجديدة'}
                  </button>
                </form>
              ) : (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  التعيين المباشر لكلمة مرور مستخدم آخر وفك قيد <span className="font-mono-num text-zinc-200">mustChangePassword</span> تلقائياً بعد التغيير يتطلبان نشر دالتي الخادم (<span className="font-mono-num text-zinc-200">adminResetPassword</span> و <span className="font-mono-num text-zinc-200">completeMandatoryPasswordChange</span>) على مشروع Firebase مُرقّى (خطة Blaze) ووضع رابطه في <span className="font-mono-num text-zinc-200">VITE_FUNCTIONS_BASE_URL</span>.
                </p>
              )}

              {showCode && (
                <div className="space-y-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleCopySnippet()}
                      className="inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-[#C9A84C] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copied ? 'تم النسخ' : 'نسخ كود الدوال'}</span>
                    </button>
                  </div>
                  <pre
                    dir="ltr"
                    className="p-3 rounded-lg bg-black border border-zinc-800 text-[11px] text-zinc-300 overflow-x-auto max-h-64 font-mono-num leading-relaxed text-left"
                  >
                    {CLOUD_FUNCTIONS_REFERENCE.trim()}
                  </pre>
                </div>
              )}
            </div>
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
