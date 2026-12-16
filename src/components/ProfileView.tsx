import React, { useRef, useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, KeyRound, Smartphone, Trash2 } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { updateOwnProfilePreferences } from '../services/authService';
import { computeAttendanceStreak, listAttendanceRecords } from '../services/attendanceService';
import { computeMemberBadges, syncOwnLeaderboardEntry } from '../services/communityService';
import { ROLE_DESCRIPTIONS_AR, ROLE_LABELS_AR, type UserAccount } from '../types/auth';
import {
  compressAvatarToDataUrl,
  formatCairoDate,
  translateFirebaseAuthError,
} from '../utils/validation';
import { SelfPasswordModal } from './PasswordModal';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileViewProps {
  userProfile: UserAccount;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ userProfile }) => {
  const { isInstallable, isInstalled, isIOS } = usePWAInstall();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [busyOptIn, setBusyOptIn] = useState(false);
  const [showPassModal, setShowPassModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccess(null);
    setBusyPhoto(true);
    try {
      const dataUrl = await compressAvatarToDataUrl(file);
      await updateOwnProfilePreferences(userProfile, { photoUrl: dataUrl });
      setSuccess('تم تحديث صورتك الشخصية وحفظها بنجاح.');
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusyPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = async () => {
    setError(null);
    setSuccess(null);
    setBusyPhoto(true);
    try {
      await updateOwnProfilePreferences(userProfile, { photoUrl: '' });
      setSuccess('تمت إزالة الصورة الشخصية.');
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusyPhoto(false);
    }
  };

  const handleLeaderboardToggle = async () => {
    setError(null);
    setSuccess(null);
    setBusyOptIn(true);
    const nextOptIn = !userProfile.leaderboardOptIn;
    try {
      await updateOwnProfilePreferences(userProfile, {
        leaderboardOptIn: nextOptIn,
      });
      // Immediately reflect opt-in / opt-out privacy state in /leaderboardEntries/{uid}
      try {
        const att = await listAttendanceRecords(userProfile, { maxItems: 60 });
        const streak = computeAttendanceStreak(att.items);
        const earnedBadges = computeMemberBadges(att.items, streak).filter((b) => b.earned).length;
        await syncOwnLeaderboardEntry(userProfile, {
          optedIn: nextOptIn,
          monthlyCheckIns: streak.thisMonthCount,
          currentStreakDays: streak.currentStreakDays,
          totalCheckIns: streak.totalValidCount,
          badgesCount: earnedBadges,
        });
      } catch {
        // Non-blocking: preference is already persisted on /users/{uid}
      }
      setSuccess(
        nextOptIn
          ? 'تم تفعيل ظهورك في لوحة المتصدرين الشهرية بنجاح.'
          : 'تم إخفاء اسمك من لوحة المتصدرين الشهرية حفاظاً على خصوصيتك.'
      );
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setBusyOptIn(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold text-white">ملفي الشخصي</h1>
        <p className="text-sm text-zinc-400">{ROLE_DESCRIPTIONS_AR[userProfile.role]}</p>
      </div>

      {error && (
        <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-sm text-red-200">
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3.5 flex items-center gap-2.5 text-sm text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Avatar & Identity Section */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5 pb-6 border-b border-zinc-900">
          <div className="relative w-20 h-20 rounded-full overflow-hidden bg-zinc-900 border border-[#C9A84C]/50 flex items-center justify-center shrink-0">
            {userProfile.photoUrl ? (
              <img
                src={userProfile.photoUrl}
                alt={userProfile.fullName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-2xl font-extrabold text-[#C9A84C]">
                {userProfile.fullName.slice(0, 1)}
              </span>
            )}
          </div>

          <div className="space-y-2.5 flex-1">
            <div>
              <h2 className="text-lg font-bold text-white">{userProfile.fullName}</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className="text-[#C9A84C] font-semibold">{ROLE_LABELS_AR[userProfile.role]}</span>
                <span aria-hidden="true">·</span>
                <span dir="ltr" className="font-mono-num">@{userProfile.username}</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400">حساب نشط</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handlePhotoSelect(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={busyPhoto}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] px-3.5 rounded-lg bg-[#C9A84C] text-black font-bold text-xs hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>{busyPhoto ? 'جارٍ رفع الصورة...' : 'تغيير الصورة الشخصية'}</span>
              </button>

              {userProfile.photoUrl && (
                <button
                  type="button"
                  disabled={busyPhoto}
                  onClick={() => void handleRemovePhoto()}
                  className="min-h-[40px] px-3 rounded-lg border border-zinc-800 text-xs text-zinc-300 hover:text-[#e05252] hover:border-[#A52A2A]/60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف الصورة</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Read-only Details */}
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="space-y-1">
            <dt className="text-xs text-zinc-500">رقم الهاتف المسجّل</dt>
            <dd dir="ltr" className="font-mono-num text-white text-right tabular-nums">
              {userProfile.phone}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs text-zinc-500">تاريخ الانضمام</dt>
            <dd className="text-white tabular-nums">{formatCairoDate(userProfile.createdAt)}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs text-zinc-500">بريد الاسترداد</dt>
            <dd dir="ltr" className="text-zinc-300 text-right font-mono-num text-xs break-all">
              {userProfile.recoveryEmail || 'غير مرتبط ببريد خارجي'}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-xs text-zinc-500">صلاحية تعديل البيانات</dt>
            <dd className="text-zinc-300 text-xs">
              {userProfile.role === 'admin'
                ? 'صلاحية تعديل كاملة (مدير النظام)'
                : 'بيانات الحساب للقراءة فقط — يمكنك تعديل الصورة الشخصية وكلمة المرور'}
            </dd>
          </div>
        </dl>

        {/* Leaderboard opt-in & Password action */}
        <div className="pt-5 border-t border-zinc-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <label className="flex items-center gap-3 text-sm text-zinc-200 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={busyOptIn}
              checked={userProfile.leaderboardOptIn}
              onChange={() => void handleLeaderboardToggle()}
              className="w-4 h-4 rounded accent-[#C9A84C]"
            />
            <span>الموافقة على الظهور في لوحة المتصدرين الشهرية للنادي</span>
          </label>

          <button
            type="button"
            onClick={() => setShowPassModal(true)}
            className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-semibold text-white hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>تغيير كلمة المرور</span>
          </button>
        </div>

        {/* PWA App Installation Card */}
        <div className="pt-5 border-t border-zinc-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[#C9A84C]" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">تثبيت التطبيق على الهاتف (PWA)</p>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {isInstalled
                  ? 'التطبيق مثبّت ويعمل بوضع الشاشة الكاملة على جهازك.'
                  : isInstallable || isIOS
                    ? 'ثبّت LIFE STYLE GYM على شاشتك الرئيسية للوصول السريع لتسجيل الحضور بالباركود.'
                    : 'يمكنك تثبيت التطبيق من قائمة المتصفح (إضافة إلى الشاشة الرئيسية / Install App).'}
              </p>
            </div>
          </div>

          {isInstalled ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400 shrink-0">
              <CheckCircle2 className="w-4 h-4" />
              مثبّت على جهازك
            </span>
          ) : isInstallable || isIOS ? (
            <PWAInstallButton />
          ) : null}
        </div>
      </div>

      {showPassModal && (
        <SelfPasswordModal userProfile={userProfile} onClose={() => setShowPassModal(false)} />
      )}
    </div>
  );
};
