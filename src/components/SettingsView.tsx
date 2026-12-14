import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Save } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { updateSystemSettings } from '../services/authService';
import type { UserAccount } from '../types/auth';
import { formatCairoDateTime, translateFirebaseAuthError } from '../utils/validation';

interface SettingsViewProps {
  adminProfile: UserAccount;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ adminProfile }) => {
  const { settings, refreshSettings } = useAuth();
  const [gymName, setGymName] = useState(settings?.gymName ?? 'LIFE STYLE GYM');
  const [gymNameEn, setGymNameEn] = useState(settings?.gymNameEn ?? 'LIFE STYLE GYM');
  const [phone, setPhone] = useState(settings?.phone ?? adminProfile.phone);
  const [address, setAddress] = useState(settings?.address ?? 'القاهرة، مصر');
  const [workingHours, setWorkingHours] = useState(
    settings?.workingHours ?? 'يومياً من 7:00 صباحاً حتى 12:00 منتصف الليل'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setGymName(settings.gymName);
    setGymNameEn(settings.gymNameEn);
    setPhone(settings.phone);
    setAddress(settings.address);
    setWorkingHours(settings.workingHours);
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      await updateSystemSettings(adminProfile, {
        gymName,
        gymNameEn,
        phone,
        address,
        workingHours,
      });
      await refreshSettings();
      setSaved(true);
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold text-white">إعدادات النادي</h1>
        <p className="text-sm text-zinc-400">
          متاحة لمدير النظام فقط (محمية بقواعد Firestore Security Rules).
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 space-y-5"
      >
        {error && (
          <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-sm text-red-200">
            <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {saved && (
          <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3.5 flex items-center gap-2.5 text-sm text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>تم حفظ الإعدادات وتوثيق التعديل في سجل التدقيق.</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="set-gym-ar" className="block text-xs font-semibold text-zinc-300">
              اسم النادي (عربي / عرض)
            </label>
            <input
              id="set-gym-ar"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={gymName}
              onChange={(e) => setGymName(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-gym-en" className="block text-xs font-semibold text-zinc-300">
              الاسم بالإنجليزية (للفواتير والإيصالات)
            </label>
            <input
              id="set-gym-en"
              type="text"
              dir="ltr"
              required
              minLength={2}
              maxLength={100}
              value={gymNameEn}
              onChange={(e) => setGymNameEn(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="set-phone" className="block text-xs font-semibold text-zinc-300">
              هاتف الاستقبال / واتساب
            </label>
            <input
              id="set-phone"
              type="tel"
              dir="ltr"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num text-left focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-hours" className="block text-xs font-semibold text-zinc-300">
              مواعيد العمل
            </label>
            <input
              id="set-hours"
              type="text"
              maxLength={120}
              value={workingHours}
              onChange={(e) => setWorkingHours(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="set-addr" className="block text-xs font-semibold text-zinc-300">
            العنوان
          </label>
          <input
            id="set-addr"
            type="text"
            maxLength={300}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
          />
        </div>

        <div className="pt-2 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-2">
            <span>المنطقة الزمنية: Africa/Cairo</span>
            <span aria-hidden="true">·</span>
            <span>العملة: الجنيه المصري (EGP)</span>
            {settings?.updatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">آخر تحديث: {formatCairoDateTime(settings.updatedAt)}</span>
              </>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
