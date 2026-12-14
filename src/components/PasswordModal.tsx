import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  KeyRound,
  Mail,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  changeOwnPassword,
  forcePasswordChangeNextLogin,
  sendAccountPasswordResetEmail,
} from '../services/authService';
import type { UserAccount } from '../types/auth';
import { isInternalAuthEmail, translateFirebaseAuthError } from '../utils/validation';

const CLOUD_FUNCTION_SNIPPET = `// Firebase Cloud Function (2nd Gen) - يتطلب خطة Blaze لنشر دوال الخادم
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

export const adminResetPassword = onCall({ region: 'europe-west1' }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول');
  const db = getFirestore();
  const callerDoc = await db.doc(\`users/\${req.auth.uid}\`).get();
  if (!callerDoc.exists || callerDoc.data()?.role !== 'admin' || !callerDoc.data()?.active) {
    throw new HttpsError('permission-denied', 'صلاحية المدير مطلوبة');
  }
  const { targetUid, newPassword } = req.data as { targetUid: string; newPassword: string };
  if (!targetUid || !newPassword || newPassword.length < 8) {
    throw new HttpsError('invalid-argument', 'بيانات غير صالحة');
  }
  await getAuth().updateUser(targetUid, { password: newPassword });
  await db.doc(\`users/\${targetUid}\`).update({ mustChangePassword: true, updatedAt: FieldValue.serverTimestamp() });
  return { ok: true };
});`;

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
  const hasRealAuthEmail = !isInternalAuthEmail(targetUser.authEmail);
  const [busy, setBusy] = useState<'email' | 'force' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleSendResetLink = async () => {
    setError(null);
    setSuccess(null);
    setBusy('email');
    try {
      await sendAccountPasswordResetEmail(adminProfile, targetUser);
      setSuccess(`تم إرسال رابط إعادة التعيين بنجاح إلى ${targetUser.authEmail} وتم تسجيل الإجراء في سجل التدقيق.`);
      onUpdated();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleForceChange = async () => {
    setError(null);
    setSuccess(null);
    setBusy('force');
    try {
      await forcePasswordChangeNextLogin(adminProfile, targetUser);
      setSuccess('تم تفعيل إلزام المستخدم بتغيير كلمة المرور فور تسجيل دخوله القادم.');
      onUpdated();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const handleCopySnippet = async () => {
    await navigator.clipboard.writeText(CLOUD_FUNCTION_SNIPPET);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-lg rounded-xl border border-zinc-800 bg-[#0b0b0d] my-8 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-900">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#C9A84C]" />
            <h2 className="text-base font-bold text-white">إدارة كلمة مرور: {targetUser.fullName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-sm text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3 text-sm text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {/* Action 1: Official Firebase Password Reset Email (if real email exists) */}
          <div className="space-y-2 pb-4 border-b border-zinc-900">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Mail className="w-4 h-4 text-[#C9A84C]" />
              <span>إرسال رابط إعادة تعيين رسمي عبر البريد</span>
            </div>
            {hasRealAuthEmail ? (
              <>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  هذا الحساب مرتبط ببريد حقيقي (<span dir="ltr" className="font-mono-num text-zinc-200">{targetUser.authEmail}</span>). يمكنك إرسال رابط رسمي من Firebase لتعيين كلمة مرور جديدة بأمان.
                </p>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleSendResetLink()}
                  className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {busy === 'email' ? 'جارٍ الإرسال...' : 'إرسال رابط إعادة التعيين الآن'}
                </button>
              </>
            ) : (
              <p className="text-xs text-zinc-400 leading-relaxed">
                هذا الحساب تم إنشاؤه بدون بريد إلكتروني حقيقي (يستخدم اسماً/هاتفاً فقط)، لذا لا يمكن إرسال بريد استرداد إليه. يُنصح بإدخال بريد حقيقي عند إنشاء الحسابات الجديدة إذا أردت تفعيل الاسترداد بالبريد.
              </p>
            )}
          </div>

          {/* Action 2: Force password change on next login */}
          <div className="space-y-2 pb-4 border-b border-zinc-900">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <ShieldAlert className="w-4 h-4 text-[#C9A84C]" />
              <span>إلزام تغيير كلمة المرور عند الدخول القادم</span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              يمنع المستخدم من الوصول لأي شاشة عند تسجيل دخوله القادم حتى يقوم بتعيين كلمة مرور جديدة بنفسه.
            </p>
            <button
              type="button"
              disabled={busy !== null || targetUser.mustChangePassword}
              onClick={() => void handleForceChange()}
              className="min-h-[44px] px-4 rounded-lg border border-zinc-700 bg-zinc-900 text-white font-semibold text-sm hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {targetUser.mustChangePassword
                ? 'مفعّل بالفعل لهذا الحساب'
                : busy === 'force'
                  ? 'جارٍ التفعيل...'
                  : 'تفعيل الإلزام عند الدخول القادم'}
            </button>
          </div>

          {/* Technical Explanation: Direct admin overwrite requires Cloud Function */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Server className="w-4 h-4 text-[#A52A2A]" />
                <span>تعيين كلمة مرور جديدة مباشرة (يتطلب دالة خادم)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                className="text-xs text-[#C9A84C] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showCode ? 'إخفاء الكود' : 'عرض كود Cloud Function'}
              </button>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              لأسباب أمنية في Firebase Auth، لا يُسمح للواجهة الأمامية بتغيير كلمة مرور مستخدم آخر دون معرفة كلمته الحالية. لتفعيل التعيين المباشر من لوحة المدير، يلزم نشر دالة خادم (Firebase Cloud Function مع Admin SDK).
            </p>
            {showCode && (
              <div className="space-y-2">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleCopySnippet()}
                    className="inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-[#C9A84C] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copied ? 'تم النسخ' : 'نسخ كود الدالة'}</span>
                  </button>
                </div>
                <pre
                  dir="ltr"
                  className="p-3 rounded-lg bg-black border border-zinc-800 text-[11px] text-zinc-300 overflow-x-auto font-mono-num leading-relaxed text-left"
                >
                  {CLOUD_FUNCTION_SNIPPET}
                </pre>
              </div>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-900">
          <h2 className="text-base font-bold text-white">تغيير كلمة المرور الخاصة بك</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-sm text-red-200 flex items-start gap-2">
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
              <div className="flex items-center justify-end gap-3 pt-2">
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
  );
};
