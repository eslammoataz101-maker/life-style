import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Crosshair,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  Flag,
  Loader2,
  MapPin,
  MessageSquare,
  QrCode,
  RotateCcw,
  Save,
  ShieldAlert,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { updateSystemSettings } from '../services/authService';
import {
  exportFullBackupExcel,
  exportFullBackupJson,
  rebuildAllSummariesAdminOnly,
} from '../services/backupService';
import { flagStaleJoinRequestsForRetention } from '../services/joinRequestsService';
import {
  resolveSystemSettings,
  SYSTEM_SETTINGS_DEFAULTS,
  type ExpiredCheckInMode,
  type UserAccount,
} from '../types/auth';
import {
  formatCairoDateTime,
  parseLocalizedFloat,
  parseLocalizedInt,
  toWesternDigits,
  translateFirebaseAuthError,
} from '../utils/validation';

interface SettingsViewProps {
  adminProfile: UserAccount;
}

type TemplateKey = 'expiring' | 'debt' | 'absent' | 'joinReply';

export const SettingsView: React.FC<SettingsViewProps> = ({ adminProfile }) => {
  const { settings, refreshSettings } = useAuth();
  const resolved = useMemo(() => resolveSystemSettings(settings), [settings]);

  // 1. General Info & Booking
  const [gymName, setGymName] = useState(resolved.gymName);
  const [gymNameEn, setGymNameEn] = useState(resolved.gymNameEn);
  const [phone, setPhone] = useState(resolved.phone || adminProfile.phone);
  const [address, setAddress] = useState(resolved.address);
  const [workingHours, setWorkingHours] = useState(resolved.workingHours);
  const [bookingCancelHoursRaw, setBookingCancelHoursRaw] = useState(
    String(resolved.bookingCancelHoursBefore)
  );

  // 2. Attendance, Auto-Close, Capacity/Crowd & Rotating QR
  const [expiredCheckInMode, setExpiredCheckInMode] = useState<ExpiredCheckInMode>(
    resolved.expiredCheckInMode
  );
  const [autoCloseVisitsTime, setAutoCloseVisitsTime] = useState(resolved.autoCloseVisitsTime);
  const [qrRefreshSecondsRaw, setQrRefreshSecondsRaw] = useState(
    String(resolved.qrRefreshSeconds)
  );
  const [gymCapacityRaw, setGymCapacityRaw] = useState(String(resolved.gymCapacity));
  const [crowdLowMaxPctRaw, setCrowdLowMaxPctRaw] = useState(String(resolved.crowdLowMaxPct));
  const [crowdMediumMaxPctRaw, setCrowdMediumMaxPctRaw] = useState(
    String(resolved.crowdMediumMaxPct)
  );

  // 3. Optional Soft Geofence
  const [geofenceEnabled, setGeofenceEnabled] = useState(resolved.geofenceEnabled);
  const [gymLatitudeRaw, setGymLatitudeRaw] = useState(String(resolved.gymLatitude));
  const [gymLongitudeRaw, setGymLongitudeRaw] = useState(String(resolved.gymLongitude));
  const [geofenceRadiusRaw, setGeofenceRadiusRaw] = useState(
    String(resolved.geofenceRadiusMeters)
  );
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 4. Arabic WhatsApp Templates
  const [templateExpiring, setTemplateExpiring] = useState(resolved.whatsappTemplateExpiring);
  const [templateDebt, setTemplateDebt] = useState(resolved.whatsappTemplateDebt);
  const [templateAbsent, setTemplateAbsent] = useState(resolved.whatsappTemplateAbsent);
  const [templateJoinReply, setTemplateJoinReply] = useState(resolved.whatsappTemplateJoinReply);
  const [activeTemplatePreview, setActiveTemplatePreview] = useState<TemplateKey>('expiring');

  // 5. Public "Join the Community" Form & Retention
  const [joinFormEnabled, setJoinFormEnabled] = useState(resolved.joinFormEnabled);
  const [joinFormWelcomeText, setJoinFormWelcomeText] = useState(resolved.joinFormWelcomeText);
  const [joinFormRetentionDaysRaw, setJoinFormRetentionDaysRaw] = useState(
    String(resolved.joinFormRetentionDays)
  );
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionNotice, setRetentionNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // 6. Admin Backup & Summary Rebuild State
  const [backupBusy, setBackupBusy] = useState<'json' | 'excel' | 'rebuild' | null>(null);
  const [backupProgress, setBackupProgress] = useState<{ label: string; pct: number } | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [confirmRebuild, setConfirmRebuild] = useState(false);

  useEffect(() => {
    if (!settings) return;
    const r = resolveSystemSettings(settings);
    setGymName(r.gymName);
    setGymNameEn(r.gymNameEn);
    setPhone(r.phone || adminProfile.phone);
    setAddress(r.address);
    setWorkingHours(r.workingHours);
    setBookingCancelHoursRaw(String(r.bookingCancelHoursBefore));
    setExpiredCheckInMode(r.expiredCheckInMode);
    setAutoCloseVisitsTime(r.autoCloseVisitsTime);
    setQrRefreshSecondsRaw(String(r.qrRefreshSeconds));
    setGymCapacityRaw(String(r.gymCapacity));
    setCrowdLowMaxPctRaw(String(r.crowdLowMaxPct));
    setCrowdMediumMaxPctRaw(String(r.crowdMediumMaxPct));
    setGeofenceEnabled(r.geofenceEnabled);
    setGymLatitudeRaw(String(r.gymLatitude));
    setGymLongitudeRaw(String(r.gymLongitude));
    setGeofenceRadiusRaw(String(r.geofenceRadiusMeters));
    setTemplateExpiring(r.whatsappTemplateExpiring);
    setTemplateDebt(r.whatsappTemplateDebt);
    setTemplateAbsent(r.whatsappTemplateAbsent);
    setTemplateJoinReply(r.whatsappTemplateJoinReply);
    setJoinFormEnabled(r.joinFormEnabled);
    setJoinFormWelcomeText(r.joinFormWelcomeText);
    setJoinFormRetentionDaysRaw(String(r.joinFormRetentionDays));
  }, [settings, adminProfile.phone]);

  const handleCaptureCurrentLocation = () => {
    setGpsStatus(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus({
        type: 'err',
        text: 'المتصفح الحالي لا يدعم خدمة تحديد الموقع الجغرافي (GPS). أدخل الإحداثيات يدوياً.',
      });
      return;
    }

    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGymLatitudeRaw(pos.coords.latitude.toFixed(6));
        setGymLongitudeRaw(pos.coords.longitude.toFixed(6));
        setGpsStatus({
          type: 'ok',
          text: `تم التقاط موقع النادي الحالي بنجاح (دقة تقريبية: ${Math.round(pos.coords.accuracy)} متر).`,
        });
        setLocatingGps(false);
      },
      (geoErr) => {
        const msg =
          geoErr.code === 1
            ? 'تم رفض إذن الوصول للموقع من المتصفح. يمكنك تفعيل الإذن من إعدادات المتصفح أو إدخال الإحداثيات يدوياً.'
            : geoErr.code === 3
              ? 'انتهت مهلة تحديد الموقع. تأكد من تفعيل GPS وحاول مجدداً.'
              : 'تعذر الحصول على الإحداثيات حالياً. أدخل خط العرض والطول يدوياً.';
        setGpsStatus({ type: 'err', text: msg });
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const insertVariableIntoTemplate = (target: TemplateKey, variable: string) => {
    const appendVar = (prev: string) => {
      const trimmed = prev.trimEnd();
      const next = trimmed ? `${trimmed} ${variable}` : variable;
      return next.slice(0, 500);
    };
    if (target === 'expiring') setTemplateExpiring(appendVar);
    else if (target === 'debt') setTemplateDebt(appendVar);
    else if (target === 'absent') setTemplateAbsent(appendVar);
    else setTemplateJoinReply(appendVar);
  };

  const resetTemplatesToDefault = () => {
    setTemplateExpiring(SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateExpiring);
    setTemplateDebt(SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateDebt);
    setTemplateAbsent(SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateAbsent);
    setTemplateJoinReply(SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateJoinReply);
  };

  const previewTemplateText = (raw: string) => {
    return raw
      .replace(/\{name\}/g, 'أحمد محمود')
      .replace(/\{end_date\}/g, '2026-12-30')
      .replace(/\{amount\}/g, '350')
      .replace(/\{goal\}/g, 'بناء العضلات والتضخيم')
      .replace(/\{time\}/g, 'مساءً (5 م – 12 ص)')
      .replace(/\{gym_name\}/g, gymName || 'LIFE STYLE GYM');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const parsedHours = parseLocalizedInt(bookingCancelHoursRaw);
    if (Number.isNaN(parsedHours) || parsedHours < 0 || parsedHours > 72) {
      setError('مهلة إلغاء الحجز قبل الحصة يجب أن تكون رقماً بين 0 و72 ساعة.');
      return;
    }

    const cleanAutoClose = toWesternDigits(autoCloseVisitsTime).trim();
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(cleanAutoClose)) {
      setError('وقت الإغلاق التلقائي للزيارات يجب أن يكون بصيغة HH:MM (مثال 23:59).');
      return;
    }

    const parsedQrSec = parseLocalizedInt(qrRefreshSecondsRaw);
    if (Number.isNaN(parsedQrSec) || parsedQrSec < 30 || parsedQrSec > 180) {
      setError('مدة تجديد رمز الكيوسك الدوّار يجب أن تكون بين 30 و180 ثانية.');
      return;
    }

    const parsedCapacity = parseLocalizedInt(gymCapacityRaw);
    if (Number.isNaN(parsedCapacity) || parsedCapacity < 10 || parsedCapacity > 1000) {
      setError('السعة الاستيعابية للنادي يجب أن تكون بين 10 و1000 متدرب.');
      return;
    }

    const parsedLowPct = parseLocalizedInt(crowdLowMaxPctRaw);
    if (Number.isNaN(parsedLowPct) || parsedLowPct < 10 || parsedLowPct > 80) {
      setError('حد الازدحام المنخفض يجب أن يكون بين 10% و80%.');
      return;
    }

    const parsedMedPct = parseLocalizedInt(crowdMediumMaxPctRaw);
    if (Number.isNaN(parsedMedPct) || parsedMedPct < 20 || parsedMedPct > 95) {
      setError('حد الازدحام المتوسط يجب أن يكون بين 20% و95%.');
      return;
    }
    if (parsedMedPct <= parsedLowPct) {
      setError('حد الازدحام المتوسط يجب أن يكون أكبر من حد الازدحام المنخفض.');
      return;
    }

    const parsedLat = parseLocalizedFloat(gymLatitudeRaw);
    const parsedLng = parseLocalizedFloat(gymLongitudeRaw);
    if (Number.isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      setError('خط العرض الجغرافي يجب أن يكون رقماً صحيحاً بين -90 و90.');
      return;
    }
    if (Number.isNaN(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      setError('خط الطول الجغرافي يجب أن يكون رقماً صحيحاً بين -180 و180.');
      return;
    }

    const parsedRadius = parseLocalizedInt(geofenceRadiusRaw);
    if (Number.isNaN(parsedRadius) || parsedRadius < 25 || parsedRadius > 2000) {
      setError('نصف القطر المسموح للتحقق الجغرافي يجب أن يكون بين 25 و2000 متر.');
      return;
    }

    const parsedRetentionDays = parseLocalizedInt(joinFormRetentionDaysRaw);
    if (Number.isNaN(parsedRetentionDays) || parsedRetentionDays < 7 || parsedRetentionDays > 365) {
      setError('مدة الاحتفاظ بطلبات الانضمام يجب أن تكون بين 7 و365 يوماً.');
      return;
    }

    if (joinFormWelcomeText.trim().length > 500) {
      setError('الرسالة الترحيبية لنموذج الانضمام يجب ألا تتجاوز 500 حرف.');
      return;
    }

    setSaving(true);
    try {
      await updateSystemSettings(adminProfile, {
        gymName,
        gymNameEn,
        phone,
        address,
        workingHours,
        bookingCancelHoursBefore: parsedHours,
        expiredCheckInMode,
        autoCloseVisitsTime: cleanAutoClose,
        gymCapacity: parsedCapacity,
        crowdLowMaxPct: parsedLowPct,
        crowdMediumMaxPct: parsedMedPct,
        qrRefreshSeconds: parsedQrSec,
        geofenceEnabled,
        gymLatitude: parsedLat,
        gymLongitude: parsedLng,
        geofenceRadiusMeters: parsedRadius,
        whatsappTemplateExpiring: templateExpiring,
        whatsappTemplateDebt: templateDebt,
        whatsappTemplateAbsent: templateAbsent,
        whatsappTemplateJoinReply: templateJoinReply,
        joinFormEnabled,
        joinFormWelcomeText,
        joinFormRetentionDays: parsedRetentionDays,
      });
      await refreshSettings();
      setSaved(true);
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handleRunRetentionSweep = async () => {
    setRetentionNotice(null);
    const parsedDays = parseLocalizedInt(joinFormRetentionDaysRaw);
    if (Number.isNaN(parsedDays) || parsedDays < 7 || parsedDays > 365) {
      setRetentionNotice({
        type: 'err',
        text: 'يرجى إدخال مدة احتفاظ صالحة بين 7 و365 يوماً قبل الفحص.',
      });
      return;
    }

    setRetentionBusy(true);
    try {
      const res = await flagStaleJoinRequestsForRetention(adminProfile, parsedDays);
      if (res.flaggedCount === 0) {
        setRetentionNotice({
          type: 'ok',
          text: `تم فحص السجلات: لا توجد طلبات مفتوحة أقدم من ${parsedDays} يوماً (قبل ${res.cutoffDateKey}).`,
        });
      } else {
        setRetentionNotice({
          type: 'ok',
          text: `تم تمييز ${res.flaggedCount} طلب انضمام أقدم من ${res.cutoffDateKey} للمراجعة والأرشفة الإدارية في تبويب «طلبات الانضمام» (دون حذف صامت).`,
        });
      }
    } catch (err) {
      setRetentionNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر فحص الطلبات المتأخرة حالياً.',
      });
    } finally {
      setRetentionBusy(false);
    }
  };

  const previewMap: Record<TemplateKey, { label: string; value: string }> = {
    expiring: { label: 'تنبيه قرب انتهاء الاشتراك', value: templateExpiring },
    debt: { label: 'تذكير بسداد المديونية / الأقساط', value: templateDebt },
    absent: { label: 'رسالة متابعة الغائبين (+10 أيام)', value: templateAbsent },
    joinReply: { label: 'الرد على طلبات الانضمام للمجتمع', value: templateJoinReply },
  };

  return (
    <div className="space-y-6 max-w-4xl pb-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold text-white">إعدادات النادي وتشغيل البوابات</h1>
        <p className="text-sm text-zinc-400">
          إعدادات الهوية، قواعد الحضور والكيوسك الدوّار، السعة والازدحام، الموقع الجغرافي، وقوالب رسائل واتساب (مدير النظام فقط).
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-sm text-red-200">
            <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {saved && (
          <div className="rounded-xl border border-emerald-700/60 bg-emerald-950/40 p-3.5 flex items-center gap-2.5 text-sm text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>تم حفظ جميع الإعدادات وتوثيق التعديل في سجل التدقيق بنجاح.</span>
          </div>
        )}

        {/* Section 1: Basic Club Details */}
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
          <div className="border-b border-zinc-900 pb-3">
            <h2 className="text-base font-extrabold text-[#C9A84C]">1. بيانات النادي ومواعيد الحصص</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              تظهر في الشاشة الرئيسية وإيصالات السداد المطبوعة وقواعد إلغاء الحجوزات.
            </p>
          </div>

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
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono text-left focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="set-hours" className="block text-xs font-semibold text-zinc-300">
                مواعيد العمل الرسمية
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-1.5">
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

            <div className="space-y-1.5">
              <label htmlFor="set-cancel-hours" className="block text-xs font-semibold text-zinc-300">
                مهلة إلغاء الحجز (ساعات)
              </label>
              <input
                id="set-cancel-hours"
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={bookingCancelHoursRaw}
                onChange={(e) => setBookingCancelHoursRaw(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
              <p className="text-[11px] text-zinc-500">من 0 إلى 72 ساعة قبل موعد الحصة</p>
            </div>
          </div>
        </section>

        {/* Section 2: Attendance Rules, Kiosk Rotation & Crowd Thresholds */}
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-5">
          <div className="border-b border-zinc-900 pb-3 flex items-start gap-2.5">
            <QrCode className="w-5 h-5 text-[#C9A84C] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-extrabold text-[#C9A84C]">
                2. قواعد الحضور، الكود الدوّار، ومؤشر الازدحام
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                تحكّم بسياسة الدخول للحالات الحمراء، وتوقيت إغلاق الزيارات المفتوحة، وسعة الصالة.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-zinc-300">
              سياسة دخول الاشتراكات المنتهية / المجمّدة / بدون رصيد حصص (الحالة الحمراء)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setExpiredCheckInMode('block')}
                className={`min-h-[56px] rounded-xl border p-3.5 text-right transition cursor-pointer ${
                  expiredCheckInMode === 'block'
                    ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                    : 'border-zinc-800 bg-black text-zinc-400 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">منع الدخول تلقائياً (الأكثر صرامة)</span>
                  <ShieldAlert
                    className={`w-4 h-4 shrink-0 ${
                      expiredCheckInMode === 'block' ? 'text-[#C9A84C]' : 'text-zinc-500'
                    }`}
                  />
                </div>
                <p className="text-[11px] text-zinc-400 mt-1">
                  يُرفض الدخول للمتدرب، ويمكن للموظف/المدير فقط تسجيل استثناء يدوي مع توثيق السبب.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setExpiredCheckInMode('allow_with_warning')}
                className={`min-h-[56px] rounded-xl border p-3.5 text-right transition cursor-pointer ${
                  expiredCheckInMode === 'allow_with_warning'
                    ? 'border-[#C9A84C] bg-[#C9A84C]/12 text-white'
                    : 'border-zinc-800 bg-black text-zinc-400 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">السماح مع تحذير وتوثيق السبب</span>
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 ${
                      expiredCheckInMode === 'allow_with_warning'
                        ? 'text-[#C9A84C]'
                        : 'text-zinc-500'
                    }`}
                  />
                </div>
                <p className="text-[11px] text-zinc-400 mt-1">
                  تظهر بطاقة حمراء تحذيرية بالاستقبال مع السماح السريع بتمرير الزيارة وتسجيل الملاحظة.
                </p>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="set-autoclose-time"
                className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300"
              >
                <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                <span>وقت الإغلاق التلقائي للزيارات المفتوحة (بتوقيت القاهرة)</span>
              </label>
              <input
                id="set-autoclose-time"
                type="time"
                dir="ltr"
                value={autoCloseVisitsTime}
                onChange={(e) => setAutoCloseVisitsTime(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
              <p className="text-[11px] text-zinc-500">
                الزيارات التي نسي العضو تسجيل الخروج منها تُغلق تلقائياً بعلامة &quot;إغلاق تلقائي&quot;.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="set-qr-refresh"
                className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300"
              >
                <QrCode className="w-3.5 h-3.5 text-[#C9A84C]" />
                <span>فترة تجديد رمز QR الكيوسك (بالثواني)</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="set-qr-refresh"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={qrRefreshSecondsRaw}
                  onChange={(e) => setQrRefreshSecondsRaw(e.target.value)}
                  className="w-24 min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
                {[30, 60, 90, 120].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setQrRefreshSecondsRaw(String(sec))}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-bold tabular-nums cursor-pointer ${
                      qrRefreshSecondsRaw === String(sec)
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                    }`}
                  >
                    {sec} ث
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-500">
                النطاق المسموح: 30 إلى 180 ثانية (الافتراضي 60 ثانية + 20 ثانية مهلة شبكة).
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-900 bg-black/60 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-zinc-200">
              <Users className="w-4 h-4 text-[#C9A84C]" />
              <span>السعة الاستيعابية وحدود مستويات الازدحام (بدون إظهار أسماء للمتدربين)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="set-capacity" className="block text-[11px] font-semibold text-zinc-400">
                  سعة الصالة القصوى (عضو)
                </label>
                <input
                  id="set-capacity"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={gymCapacityRaw}
                  onChange={(e) => setGymCapacityRaw(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
                <p className="text-[10px] text-zinc-500">10 إلى 1000 متدرب</p>
              </div>

              <div className="space-y-1">
                <label htmlFor="set-low-pct" className="block text-[11px] font-semibold text-emerald-400">
                  حد الازدحام المنخفض حتى (%)
                </label>
                <input
                  id="set-low-pct"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={crowdLowMaxPctRaw}
                  onChange={(e) => setCrowdLowMaxPctRaw(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
                <p className="text-[10px] text-zinc-500">10% إلى 80% (أقل منه = منخفض)</p>
              </div>

              <div className="space-y-1">
                <label htmlFor="set-med-pct" className="block text-[11px] font-semibold text-amber-400">
                  حد الازدحام المتوسط حتى (%)
                </label>
                <input
                  id="set-med-pct"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={crowdMediumMaxPctRaw}
                  onChange={(e) => setCrowdMediumMaxPctRaw(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
                <p className="text-[10px] text-zinc-500">20% إلى 95% (أعلى منه = مرتفع)</p>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Optional Soft Geofence */}
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900 pb-3">
            <div className="flex items-start gap-2.5">
              <MapPin className="w-5 h-5 text-[#C9A84C] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-extrabold text-[#C9A84C]">
                  3. التحقق الجغرافي الاختياري (Geofence)
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  فحص مرن يتحقق من قرب هاتف المتدرب من إحداثيات النادي عند تسجيل الحضور الذاتي.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setGeofenceEnabled((v) => !v)}
              className={`min-h-[42px] px-4 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                geofenceEnabled
                  ? 'border-emerald-500/60 bg-emerald-950/50 text-emerald-300'
                  : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
              }`}
            >
              {geofenceEnabled ? 'مفعّل على التسجيل الذاتي' : 'متوقف حالياً (تفعيل)'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="set-lat" className="block text-[11px] font-semibold text-zinc-400">
                خط العرض (Latitude)
              </label>
              <input
                id="set-lat"
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={gymLatitudeRaw}
                onChange={(e) => setGymLatitudeRaw(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="set-lng" className="block text-[11px] font-semibold text-zinc-400">
                خط الطول (Longitude)
              </label>
              <input
                id="set-lng"
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={gymLongitudeRaw}
                onChange={(e) => setGymLongitudeRaw(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="set-radius" className="block text-[11px] font-semibold text-zinc-400">
                نصف القطر المسموح (متر)
              </label>
              <input
                id="set-radius"
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={geofenceRadiusRaw}
                onChange={(e) => setGeofenceRadiusRaw(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={locatingGps}
              onClick={handleCaptureCurrentLocation}
              className="min-h-[42px] px-4 rounded-xl border border-[#C9A84C]/50 bg-[#C9A84C]/10 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
            >
              {locatingGps ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Crosshair className="w-4 h-4" />
              )}
              <span>التقاط إحداثيات موقعي الحالي (GPS)</span>
            </button>

            <span className="text-[11px] text-zinc-500">
              ملاحظة: الفحص الجغرافي استرشادي مرن على مستوى المتصفح ولا يغني عن صلاحية الكود الدوّار على الخادم.
            </span>
          </div>

          {gpsStatus && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                gpsStatus.type === 'ok'
                  ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300'
                  : 'border-amber-700/60 bg-amber-950/35 text-amber-200'
              }`}
            >
              {gpsStatus.text}
            </div>
          )}
        </section>

        {/* Section 4: Editable Arabic WhatsApp Templates */}
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900 pb-3">
            <div className="flex items-start gap-2.5">
              <MessageSquare className="w-5 h-5 text-[#C9A84C] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-extrabold text-[#C9A84C]">
                  4. قوالب رسائل واتساب العربية
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  المتغيرات المتاحة: <code className="text-[#C9A84C]">{'{name}'}</code>،{' '}
                  <code className="text-[#C9A84C]">{'{end_date}'}</code>،{' '}
                  <code className="text-[#C9A84C]">{'{amount}'}</code>،{' '}
                  <code className="text-[#C9A84C]">{'{gym_name}'}</code>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={resetTemplatesToDefault}
              className="min-h-[38px] px-3 rounded-lg border border-zinc-800 text-xs text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة القوالب الافتراضية</span>
            </button>
          </div>

          <div className="space-y-4">
            {(
              [
                {
                  key: 'expiring' as TemplateKey,
                  id: 'tpl-expiring',
                  label: 'قالب تنبيه قرب انتهاء الاشتراك',
                  value: templateExpiring,
                  setter: setTemplateExpiring,
                  vars: ['{name}', '{end_date}', '{gym_name}'],
                },
                {
                  key: 'debt' as TemplateKey,
                  id: 'tpl-debt',
                  label: 'قالب التذكير بالمديونية / الأقساط المستحقة',
                  value: templateDebt,
                  setter: setTemplateDebt,
                  vars: ['{name}', '{amount}', '{gym_name}'],
                },
                {
                  key: 'absent' as TemplateKey,
                  id: 'tpl-absent',
                  label: 'قالب متابعة الأعضاء الغائبين (+10 أيام)',
                  value: templateAbsent,
                  setter: setTemplateAbsent,
                  vars: ['{name}', '{gym_name}'],
                },
                {
                  key: 'joinReply' as TemplateKey,
                  id: 'tpl-join-reply',
                  label: 'قالب الرد على طلبات الانضمام للمجتمع',
                  value: templateJoinReply,
                  setter: setTemplateJoinReply,
                  vars: ['{name}', '{goal}', '{time}', '{gym_name}'],
                },
              ] as const
            ).map((tpl) => (
              <div
                key={tpl.key}
                className="rounded-xl border border-zinc-900 bg-black/50 p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={tpl.id} className="text-xs font-bold text-zinc-200">
                    {tpl.label}
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tpl.vars.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          insertVariableIntoTemplate(tpl.key, v);
                          setActiveTemplatePreview(tpl.key);
                        }}
                        className="min-h-[30px] px-2 rounded border border-zinc-800 bg-zinc-950 text-[11px] font-mono text-[#C9A84C] hover:border-[#C9A84C] cursor-pointer"
                        dir="ltr"
                      >
                        + {v}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id={tpl.id}
                  rows={2}
                  maxLength={500}
                  value={tpl.value}
                  onFocus={() => setActiveTemplatePreview(tpl.key)}
                  onChange={(e) => {
                    tpl.setter(e.target.value);
                    setActiveTemplatePreview(tpl.key);
                  }}
                  className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-300 font-bold">
              <span>معاينة حية للرسالة: {previewMap[activeTemplatePreview].label}</span>
              <div className="flex flex-wrap items-center gap-1">
                {(['expiring', 'debt', 'absent', 'joinReply'] as TemplateKey[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setActiveTemplatePreview(k)}
                    className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                      activeTemplatePreview === k
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/40'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {k === 'expiring'
                      ? 'انتهاء'
                      : k === 'debt'
                        ? 'مديونية'
                        : k === 'absent'
                          ? 'غياب'
                          : 'رد الانضمام'}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-zinc-200 leading-relaxed">
              {previewTemplateText(previewMap[activeTemplatePreview].value)}
            </p>
          </div>
        </section>

        {/* Section 5: Public "Join the Community" Lead Form & Retention Policy */}
        <section className="rounded-xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900 pb-3">
            <div className="flex items-start gap-2.5">
              <UserPlus className="w-5 h-5 text-[#C9A84C] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-extrabold text-[#C9A84C]">
                  5. نموذج الانضمام العام للمجتمع وسياسة الاحتفاظ
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  تفعيل أو إيقاف النموذج العام على شاشة الدخول، تخصيص الرسالة الترحيبية، وتحديد مدة الاحتفاظ قبل التمييز للمراجعة.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setJoinFormEnabled((v) => !v)}
              aria-pressed={joinFormEnabled}
              className={`min-h-[42px] px-4 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                joinFormEnabled
                  ? 'border-emerald-500/60 bg-emerald-950/50 text-emerald-300'
                  : 'border-[#A52A2A]/70 bg-[#A52A2A]/20 text-red-200'
              }`}
            >
              {joinFormEnabled ? 'النموذج العام مفعّل للزوار' : 'النموذج متوقف مؤقتاً (إعادة تفعيل)'}
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="set-join-welcome" className="block text-xs font-semibold text-zinc-300">
                الرسالة الترحيبية داخل نموذج الانضمام العام
              </label>
              <span className="text-[11px] font-mono-num text-zinc-500">
                {joinFormWelcomeText.length}/500
              </span>
            </div>
            <textarea
              id="set-join-welcome"
              rows={2}
              maxLength={500}
              value={joinFormWelcomeText}
              onChange={(e) => setJoinFormWelcomeText(e.target.value)}
              placeholder={SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText}
              className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white placeholder-zinc-600 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div className="space-y-1.5">
              <label htmlFor="set-join-retention" className="block text-xs font-semibold text-zinc-300">
                مدة الاحتفاظ بطلبات الانضمام (أيام)
              </label>
              <input
                id="set-join-retention"
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={joinFormRetentionDaysRaw}
                onChange={(e) => setJoinFormRetentionDaysRaw(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                من 7 إلى 365 يوماً. يتم تمييز الطلبات الأقدم تلقائياً لتراجعها الإدارة وتؤرشفها مع سبب موثق — <strong className="text-zinc-300">لا يتم حذف أي سجل بصمت أبداً</strong>.
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={retentionBusy || saving}
                onClick={() => void handleRunRetentionSweep()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-amber-600/50 bg-amber-950/30 text-amber-200 hover:bg-amber-950/50 disabled:opacity-50 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {retentionBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Flag className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <span>
                  {retentionBusy
                    ? 'جارٍ فحص الطلبات القديمة...'
                    : `فحص وتمييز الطلبات الأقدم من ${joinFormRetentionDaysRaw || '30'} يوماً الآن`}
                </span>
              </button>
            </div>
          </div>

          {retentionNotice && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                retentionNotice.type === 'ok'
                  ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                  : 'border-[#A52A2A]/60 bg-[#A52A2A]/15 text-red-200'
              }`}
            >
              {retentionNotice.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
              )}
              <span>{retentionNotice.text}</span>
            </div>
          )}
        </section>

        {/* Footer & Submit */}
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400">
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
            className="min-h-[46px] px-6 rounded-xl bg-[#C9A84C] text-black font-extrabold text-sm hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{saving ? 'جارٍ الحفظ...' : 'حفظ جميع الإعدادات'}</span>
          </button>
        </div>
      </form>

      {/* 6. Admin-only Full Backup & All-Summaries Maintenance (outside form) */}
      {adminProfile.role === 'admin' && (
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-900 pb-3">
            <div className="flex items-start gap-2.5">
              <DatabaseBackup className="w-5 h-5 text-[#C9A84C] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-extrabold text-[#C9A84C]">
                  6. النسخ الاحتياطي الشامل وإعادة بناء الملخصات
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  تصدير نسخة احتياطية كاملة (JSON أو Excel) وإعادة احتساب ملخصات المالية والحضور والتشغيل من السجلات المصدرية.
                </p>
              </div>
            </div>
          </div>

          {backupNotice && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 ${
                backupNotice.type === 'ok'
                  ? 'border-emerald-800/60 bg-emerald-950/30 text-emerald-200'
                  : 'border-[#A52A2A]/60 bg-[#A52A2A]/15 text-[#f4b4b4]'
              }`}
            >
              {backupNotice.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#e05252]" />
              )}
              <span>{backupNotice.text}</span>
            </div>
          )}

          {backupProgress && (
            <div className="rounded-xl border border-[#C9A84C]/35 bg-black p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">{backupProgress.label}</span>
                <span className="font-extrabold text-[#C9A84C] tabular-nums">
                  {backupProgress.pct}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-zinc-900">
                <div
                  className="h-full rounded-full bg-[#C9A84C] transition-all duration-300"
                  style={{ width: `${backupProgress.pct}%` }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              disabled={backupBusy !== null}
              onClick={async () => {
                setBackupNotice(null);
                setBackupBusy('json');
                setBackupProgress({ label: 'بدء تجهيز نسخة JSON...', pct: 5 });
                try {
                  const res = await exportFullBackupJson(adminProfile, (label, pct) =>
                    setBackupProgress({ label, pct })
                  );
                  setBackupNotice({
                    type: 'ok',
                    text: `تم تنزيل النسخة الاحتياطية (${res.fileName}) — إجمالي ${res.totalRecords} سجل، مع توثيق العملية في سجل المراجعة.`,
                  });
                } catch (err) {
                  setBackupNotice({
                    type: 'err',
                    text:
                      err instanceof Error
                        ? err.message
                        : 'تعذر تصدير النسخة الاحتياطية (JSON).',
                  });
                } finally {
                  setBackupBusy(null);
                  setTimeout(() => setBackupProgress(null), 2000);
                }
              }}
              className="min-h-[52px] rounded-xl border border-zinc-800 bg-black px-4 py-3 text-right hover:border-[#C9A84C] disabled:opacity-50 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-white">
                  تصدير نسخة كاملة JSON
                </p>
                <p className="text-[11px] text-zinc-400">أرشفة شاملة لكل المجموعات والوثائق</p>
              </div>
              {backupBusy === 'json' ? (
                <Loader2 className="w-5 h-5 text-[#C9A84C] animate-spin shrink-0" />
              ) : (
                <FileText className="w-5 h-5 text-[#C9A84C] shrink-0" />
              )}
            </button>

            <button
              type="button"
              disabled={backupBusy !== null}
              onClick={async () => {
                setBackupNotice(null);
                setBackupBusy('excel');
                setBackupProgress({ label: 'بدء تجهيز مصنف Excel الشامل...', pct: 5 });
                try {
                  const res = await exportFullBackupExcel(adminProfile, (label, pct) =>
                    setBackupProgress({ label, pct })
                  );
                  setBackupNotice({
                    type: 'ok',
                    text: `تم تنزيل مصنف النسخة الاحتياطية (${res.fileName}) — إجمالي ${res.totalRecords} سجل عبر أوراق منظمة.`,
                  });
                } catch (err) {
                  setBackupNotice({
                    type: 'err',
                    text:
                      err instanceof Error
                        ? err.message
                        : 'تعذر تصدير النسخة الاحتياطية (Excel).',
                  });
                } finally {
                  setBackupBusy(null);
                  setTimeout(() => setBackupProgress(null), 2000);
                }
              }}
              className="min-h-[52px] rounded-xl border border-emerald-800/60 bg-emerald-950/20 px-4 py-3 text-right hover:border-emerald-500 disabled:opacity-50 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-emerald-200">
                  تصدير نسخة كاملة Excel
                </p>
                <p className="text-[11px] text-zinc-400">أوراق عربية RTL لجميع سجلات النادي</p>
              </div>
              {backupBusy === 'excel' ? (
                <Loader2 className="w-5 h-5 text-emerald-400 animate-spin shrink-0" />
              ) : (
                <FileSpreadsheet className="w-5 h-5 text-emerald-400 shrink-0" />
              )}
            </button>

            <button
              type="button"
              disabled={backupBusy !== null}
              onClick={() => setConfirmRebuild(true)}
              className="min-h-[52px] rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-4 py-3 text-right hover:bg-[#C9A84C]/20 disabled:opacity-50 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-[#C9A84C]">
                  إعادة بناء جميع الملخصات
                </p>
                <p className="text-[11px] text-zinc-300">
                  المالية + الحضور اليومي/الشهري + الازدحام والتشغيل
                </p>
              </div>
              {backupBusy === 'rebuild' ? (
                <Loader2 className="w-5 h-5 text-[#C9A84C] animate-spin shrink-0" />
              ) : (
                <Download className="w-5 h-5 text-[#C9A84C] shrink-0" />
              )}
            </button>
          </div>

          {confirmRebuild && (
            <div className="rounded-xl border border-[#C9A84C]/50 bg-black p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-extrabold text-white">
                  تأكيد إعادة بناء جميع ملخصات المالية والحضور والتشغيل من الصفر؟
                </p>
                <p className="text-[11px] text-zinc-400">
                  سيتم مسح الفجوات وإعادة حساب التقارير اليومية والشهرية ومؤشر الازدحام من السجلات المصدرية وتوثيق العملية في سجل المراجعة.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmRebuild(false)}
                  className="min-h-[40px] px-3.5 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={async () => {
                    setConfirmRebuild(false);
                    setBackupNotice(null);
                    setBackupBusy('rebuild');
                    setBackupProgress({ label: 'بدء إعادة بناء الملخصات الشاملة...', pct: 5 });
                    try {
                      const res = await rebuildAllSummariesAdminOnly(
                        adminProfile,
                        (label, pct) => setBackupProgress({ label, pct })
                      );
                      setBackupNotice({
                        type: 'ok',
                        text: `اكتملت إعادة البناء الشاملة بنجاح: المالية (${res.finance.paymentsScanned} دفعة، ${res.finance.expensesScanned} مصروف) والحضور (${res.attendance.attendanceScanned} سجل حضور، ${res.attendance.dailyDocsUpdated} يوم، ${res.attendance.monthlyDocsUpdated} شهر).`,
                      });
                    } catch (err) {
                      setBackupNotice({
                        type: 'err',
                        text:
                          err instanceof Error
                            ? err.message
                            : 'تعذر إعادة بناء الملخصات الشاملة.',
                      });
                    } finally {
                      setBackupBusy(null);
                      setTimeout(() => setBackupProgress(null), 2000);
                    }
                  }}
                  className="min-h-[40px] px-4 rounded-lg bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8ba63] cursor-pointer"
                >
                  تأكيد وإعادة البناء
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
