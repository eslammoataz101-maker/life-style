import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Crown,
  Eye,
  EyeOff,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  canGrantPermissionMap,
  DEFAULT_ROLE_PRESETS,
  getEffectivePermissions,
  isSuperAdminUser,
  sanitizePermissionsForRole,
  type PermissionsMap,
  type RolePreset,
} from '../config/permissions';
import {
  createAccountAsAdmin,
  listCoachesForSelection,
  updateAccountAsAdmin,
} from '../services/authService';
import { listRolePresets, reapplyPresetToUser } from '../services/presetsService';
import { getCoachIdForUser, ROLE_LABELS_AR, type UserAccount, type UserRole } from '../types/auth';
import { translateFirebaseAuthError } from '../utils/validation';
import { PermissionsChecklist } from './PermissionsChecklist';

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
  const isActorAdmin = adminProfile.role === 'admin';
  const isActorSuperAdmin = isSuperAdminUser(adminProfile);

  const [fullName, setFullName] = useState(editingUser?.fullName ?? '');
  const [username, setUsername] = useState(editingUser?.username ?? '');
  const [phone, setPhone] = useState(editingUser?.phone ?? '');
  const [role, setRole] = useState<UserRole>(editingUser?.role ?? 'trainee');
  const [isSuperAdminFlag, setIsSuperAdminFlag] = useState(
    Boolean(editingUser?.role === 'admin' && editingUser?.superAdmin === true)
  );
  const [recoveryEmail, setRecoveryEmail] = useState(editingUser?.recoveryEmail ?? '');
  const [assignedCoachId, setAssignedCoachId] = useState(editingUser?.assignedCoachId ?? '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(
    editingUser ? editingUser.mustChangePassword : true
  );
  const [notes, setNotes] = useState(editingUser?.notes ?? '');

  const [presets, setPresets] = useState<RolePreset[]>(() =>
    DEFAULT_ROLE_PRESETS.map((p) => ({ ...p, permissions: { ...p.permissions } }))
  );
  const [selectedPresetId, setSelectedPresetId] = useState<string>(editingUser?.presetId ?? '');
  const [permissions, setPermissions] = useState<PermissionsMap>(() => {
    if (!editingUser) return {};
    if (editingUser.role === 'staff' || editingUser.role === 'coach') {
      return getEffectivePermissions(editingUser);
    }
    return {};
  });
  const [confirmReapply, setConfirmReapply] = useState(false);
  const [reapplying, setReapplying] = useState(false);

  const [coaches, setCoaches] = useState<UserAccount[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);

  const isLegacyUnmigratedStaff = Boolean(
    editingUser && editingUser.role === 'staff' && !editingUser.permissions
  );

  useEffect(() => {
    void listCoachesForSelection()
      .then(setCoaches)
      .catch(() => setCoaches([]));
    void listRolePresets()
      .then(setPresets)
      .catch(() => undefined);
  }, []);

  const availableRoles: UserRole[] = useMemo(() => {
    const base: UserRole[] = ['trainee', 'coach', 'staff'];
    if (isActorSuperAdmin || (isEditing && editingUser?.role === 'admin')) {
      base.push('admin');
    }
    return base;
  }, [isActorSuperAdmin, isEditing, editingUser?.role]);

  const rolePresets = useMemo(
    () => presets.filter((p) => p.targetRole === role),
    [presets, role]
  );

  const activePreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || null,
    [presets, selectedPresetId]
  );

  const hasCustomPermsUI = role === 'staff' || role === 'coach';

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    setConfirmReapply(false);
    setInfoNote(null);
    if (nextRole !== 'admin') {
      setIsSuperAdminFlag(false);
    }
    if (nextRole === 'staff' || nextRole === 'coach') {
      if (editingUser && editingUser.role === nextRole) {
        setPermissions(getEffectivePermissions(editingUser));
        setSelectedPresetId(editingUser.presetId ?? '');
      } else {
        setPermissions({});
        setSelectedPresetId('');
      }
    } else {
      setPermissions({});
      setSelectedPresetId('');
    }
  };

  const handleApplyPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    setConfirmReapply(false);
    if (!presetId || (role !== 'staff' && role !== 'coach')) return;
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;

    const clean = sanitizePermissionsForRole(role, found.permissions);
    // If delegate lacks a permission in the template, keep only keys they can grant
    if (!isActorAdmin) {
      const filtered: PermissionsMap = {};
      for (const [k, v] of Object.entries(clean)) {
        if (v === true && canGrantPermissionMap(adminProfile, {}, { [k]: true })) {
          filtered[k as keyof PermissionsMap] = true;
        }
      }
      setPermissions(filtered);
      setInfoNote(`تم نسخ صلاحيات قالب "${found.name}" المتاحة لحسابك فقط. يمكنك تعديلها قبل الحفظ.`);
    } else {
      setPermissions(clean);
      setInfoNote(`تم نسخ صلاحيات قالب "${found.name}". يمكنك تعديل أي صلاحية يدوياً قبل الحفظ.`);
    }
  };

  const handleConfirmReapply = async () => {
    if (!editingUser || !activePreset) return;
    setReapplying(true);
    setError(null);
    setInfoNote(null);
    try {
      const applied = await reapplyPresetToUser(adminProfile, editingUser, activePreset);
      setPermissions(applied);
      setConfirmReapply(false);
      setInfoNote(`تمت إعادة تطبيق قالب "${activePreset.name}" وحفظها في سجل التدقيق.`);
      onSaved();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setReapplying(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const presetName = activePreset?.name ?? (editingUser?.presetId === selectedPresetId ? editingUser?.presetName ?? '' : '');

    try {
      if (editingUser) {
        await updateAccountAsAdmin(adminProfile, editingUser, {
          fullName,
          username,
          phone,
          role,
          superAdmin: role === 'admin' && isActorSuperAdmin ? isSuperAdminFlag : undefined,
          permissions: hasCustomPermsUI ? sanitizePermissionsForRole(role, permissions) : {},
          presetId: hasCustomPermsUI ? selectedPresetId : '',
          presetName: hasCustomPermsUI ? presetName : '',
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
          superAdmin: role === 'admin' && isActorSuperAdmin ? isSuperAdminFlag : false,
          permissions: hasCustomPermsUI ? sanitizePermissionsForRole(role, permissions) : {},
          presetId: hasCustomPermsUI ? selectedPresetId : '',
          presetName: hasCustomPermsUI ? presetName : '',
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
        <div
          className={`w-full ${
            hasCustomPermsUI ? 'max-w-3xl' : 'max-w-lg'
          } rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden`}
        >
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

            {infoNote && (
              <div className="rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3 text-xs text-[#ebd288]">
                {infoNote}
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
                  disabled={isEditing && !isActorAdmin}
                  minLength={3}
                  maxLength={32}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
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
                  نوع الحساب (الدور)
                </label>
                <select
                  id="acc-role"
                  value={role}
                  disabled={isEditingSelf || (isEditing && editingUser?.role === 'admin' && !isActorSuperAdmin)}
                  onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                >
                  {availableRoles.map((r) => (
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

            {/* superAdmin toggle (admin role + superAdmin actor only) */}
            {role === 'admin' && isActorSuperAdmin && !isEditingSelf && (
              <label className="flex items-start gap-2.5 rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/8 p-3 text-xs sm:text-sm text-zinc-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isSuperAdminFlag}
                  onChange={(e) => setIsSuperAdminFlag(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded accent-[#C9A84C] shrink-0"
                />
                <div className="space-y-0.5">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#C9A84C]">
                    <Crown className="w-3.5 h-3.5" />
                    <span>مدير النظام (صلاحيات عليا)</span>
                  </span>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    يسمح بإنشاء أو تعديل المديرين الآخرين، منح/سحب صفة مدير النظام، والحذف النهائي للسجلات المؤرشفة الخالية من التبعيات.
                  </p>
                </div>
              </label>
            )}

            {/* Staff / Coach Preset Selector + Granular Permissions Checklist */}
            {hasCustomPermsUI && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5 sm:p-4 space-y-4">
                {isLegacyUnmigratedStaff && (
                  <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-2.5 text-[11px] text-amber-200 leading-relaxed">
                    هذا الحساب قديم ويعمل حالياً بالصلاحيات التشغيلية الافتراضية. عند الحفظ سيتم تثبيت القائمة المحددة أدناه كصلاحيات صريحة له.
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                  <div className="flex-1 space-y-1.5 min-w-0">
                    <label htmlFor="acc-preset" className="block text-xs font-semibold text-zinc-300">
                      قالب صلاحيات جاهز (يُنسخ عند الاختيار)
                    </label>
                    <select
                      id="acc-preset"
                      value={selectedPresetId}
                      disabled={isEditingSelf}
                      onChange={(e) => handleApplyPreset(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                    >
                      <option value="">تخصيص يدوي بدون قالب</option>
                      {rolePresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isEditing && !isEditingSelf && activePreset && isActorAdmin && (
                    <button
                      type="button"
                      onClick={() => setConfirmReapply((v) => !v)}
                      className="min-h-[44px] px-3.5 rounded-lg border border-[#C9A84C]/50 text-xs font-semibold text-[#C9A84C] hover:bg-[#C9A84C]/10 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>إعادة تطبيق القالب</span>
                    </button>
                  )}
                </div>

                {confirmReapply && activePreset && (
                  <div className="rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3 space-y-2.5">
                    <p className="text-xs text-zinc-100 leading-relaxed">
                      هل تريد استبدال صلاحيات هذا الحساب الحالية بالنسخة الأحدث من قالب &ldquo;{activePreset.name}&rdquo;؟ سيتم تسجيل التغيير (قبل/بعد) في سجل التدقيق.
                    </p>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={reapplying}
                        onClick={() => setConfirmReapply(false)}
                        className="min-h-[38px] px-3 rounded-lg border border-zinc-700 text-xs text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={reapplying}
                        onClick={() => void handleConfirmReapply()}
                        className="min-h-[38px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-xs hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                      >
                        {reapplying ? 'جارٍ التطبيق...' : 'تأكيد إعادة التطبيق'}
                      </button>
                    </div>
                  </div>
                )}

                <PermissionsChecklist
                  role={role}
                  value={permissions}
                  onChange={setPermissions}
                  actor={adminProfile}
                  disabled={isEditingSelf}
                />
              </div>
            )}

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
                  {coaches.map((c) => {
                    const coachEntityId = getCoachIdForUser(c);
                    return (
                      <option key={c.uid} value={coachEntityId}>
                        {c.fullName} ({c.username})
                      </option>
                    );
                  })}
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
                  إنشاء الحساب يتم عبر جلسة معزولة دون تسجيل خروجك. عند إضافة بريد إلكتروني، يمكن للمستخدم استلام رابط إعادة تعيين كلمة المرور مباشرة.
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

            {!isEditingSelf && (!isEditing || isActorAdmin) && (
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
                <p className="text-[11px] text-zinc-500 pr-6 leading-relaxed">
                  يُطلب من المستخدم تعيين كلمة مرور خاصة فور دخوله الأول، ويُزال القيد تلقائياً بعد إتمام التغيير.
                </p>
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
