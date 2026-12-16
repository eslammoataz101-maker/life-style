import React, { useEffect, useState } from 'react';
import { AlertCircle, Eye, EyeOff, RefreshCw, X } from 'lucide-react';
import {
  createAccountAsAdmin,
  hasCloudFunctionsConfigured,
  listCoachesForSelection,
  updateAccountAsAdmin,
} from '../services/authService';
import { ROLE_LABELS_AR, type UserAccount, type UserRole } from '../types/auth';
import { translateFirebaseAuthError } from '../utils/validation';

interface AccountModalProps {
  adminProfile: UserAccount;
  editingUser: UserAccount | null;
  onClose: () => void;
  onSaved: () => void;
}

function generateStrongPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => chars[b % chars.length])
    .join('');
}

export const AccountModal: React.FC<AccountModalProps> = ({
  adminProfile,
  editingUser,
  onClose,
  onSaved,
}) => {
  const isEditing = Boolean(editingUser);
  const isEditingSelf = editingUser?.uid === adminProfile.uid;
  const functionsReady = hasCloudFunctionsConfigured();

  const [fullName, setFullName] = useState(editingUser?.fullName ?? '');
  const [username, setUsername] = useState(editingUser?.username ?? '');
  const [phone, setPhone] = useState(editingUser?.phone ?? '');
  const [role, setRole] = useState<UserRole>(editingUser?.role ?? 'trainee');
  const [recoveryEmail, setRecoveryEmail] = useState(editingUser?.recoveryEmail ?? '');
  const [assignedCoachId, setAssignedCoachId] = useState(editingUser?.assignedCoachId ?? '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(
    editingUser ? editingUser.mustChangePassword : functionsReady
  );
  const [notes, setNotes] = useState(editingUser?.notes ?? '');
  const [coaches, setCoaches] = useState<UserAccount[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listCoachesForSelection()
      .then(setCoaches)
      .catch(() => setCoaches([]));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (editingUser) {
        await updateAccountAsAdmin(adminProfile, editingUser, {
          fullName,
          username,
          phone,
          role,
          recoveryEmail,
          assignedCoachId,
          mustChangePassword,
          notes,
        });
      } else {
        await createAccountAsAdmin(adminProfile, {
          fullName,
          username,
          phone,
          role,
          password,
          recoveryEmail,
          assignedCoachId,
          mustChangePassword,
          notes,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe">
      <div className="min-h-full flex items-start justify-center py-2 sm:py-6">
        <div className="w-full max-w-lg rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              {isEditing ? `تعديل حساب: ${editingUser?.fullName}` : 'إنشاء حساب جديد'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4">
            {error && (
              <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs sm:text-sm text-red-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span className="break-words min-w-0">{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="acc-fullname" className="block text-xs font-semibold text-zinc-300">
                الاسم الكامل
              </label>
              <input
                id="acc-fullname"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                placeholder="الاسم ثلاثي أو ثنائي"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label htmlFor="acc-username" className="block text-xs font-semibold text-zinc-300">
                  اسم المستخدم (للدخول)
                </label>
                <input
                  id="acc-username"
                  type="text"
                  dir="ltr"
                  required
                  minLength={3}
                  maxLength={32}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none"
                  placeholder="coach_ahmed"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="acc-phone" className="block text-xs font-semibold text-zinc-300">
                  رقم الموبايل المصري (للدخول أيضاً)
                </label>
                <input
                  id="acc-phone"
                  type="tel"
                  dir="ltr"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none"
                  placeholder="01012345678"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label htmlFor="acc-role" className="block text-xs font-semibold text-zinc-300">
                  الصلاحية (الدور)
                </label>
                <select
                  id="acc-role"
                  value={role}
                  disabled={isEditingSelf}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                >
                  {(['trainee', 'coach', 'staff', 'admin'] as UserRole[]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS_AR[r]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="acc-email" className="block text-xs font-semibold text-zinc-300">
                  بريد إلكتروني خاص (اختياري — سري)
                </label>
                <input
                  id="acc-email"
                  type="email"
                  dir="ltr"
                  maxLength={150}
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                  placeholder="user@email.com"
                />
              </div>
            </div>

            {role === 'trainee' && (
              <div className="space-y-1.5">
                <label htmlFor="acc-coach" className="block text-xs font-semibold text-zinc-300">
                  المدرب المسؤول (يحدد من يرى هذا المتدرب في قواعد الأمان)
                </label>
                <select
                  id="acc-coach"
                  value={assignedCoachId}
                  onChange={(e) => setAssignedCoachId(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="">بدون مدرب معيّن حالياً</option>
                  {coaches.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.fullName} ({c.username})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isEditing && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="acc-pass" className="block text-xs font-semibold text-zinc-300">
                    كلمة المرور المبدئية (8 أحرف+)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPassword(generateStrongPassword());
                      setShowPass(true);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-[#C9A84C] hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>توليد كلمة قوية</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="acc-pass"
                    type={showPass ? 'text' : 'password'}
                    dir="ltr"
                    required
                    minLength={8}
                    maxLength={72}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black pl-10 pr-3.5 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label="إظهار أو إخفاء كلمة المرور"
                    className="absolute inset-y-0 left-0 px-3 flex items-center text-zinc-400 hover:text-white cursor-pointer"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-xs text-zinc-500">
                  إنشاء الحساب يتم عبر جلسة معزولة ولا يؤدي لتسجيل خروجك كمدير، مع استخدام معرف داخلي مشفّر لا يكشف البريد الخاص.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="acc-notes" className="block text-xs font-semibold text-zinc-300">
                ملاحظات إدارية (اختياري)
              </label>
              <textarea
                id="acc-notes"
                rows={2}
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none resize-none"
                placeholder="أي ملاحظات داخلية تخص الحساب..."
              />
            </div>

            {!isEditingSelf && (
              <div className="space-y-1 pt-1">
                <label className="flex items-start gap-2.5 text-xs sm:text-sm text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mustChangePassword}
                    onChange={(e) => setMustChangePassword(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded accent-[#C9A84C] shrink-0"
                  />
                  <span>إلزام المستخدم بتغيير كلمة المرور عند الدخول القادم</span>
                </label>
                {!functionsReady && (
                  <p className="text-[11px] text-zinc-500 pr-6 leading-relaxed">
                    ملاحظة أمان: فك هذا القيد محمي بقواعد Firestore (لا يمكن للمستخدم إزالته بنفسه)، ويُزال تلقائياً عند نشر دالة الخادم أو يدوياً من لوحة المدير.
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-4 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 transition-colors cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {submitting ? 'جارٍ الحفظ...' : isEditing ? 'حفظ التعديلات' : 'إنشاء الحساب'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
