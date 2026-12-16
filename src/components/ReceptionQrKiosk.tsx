import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { resolveSystemSettings, type SystemSettings, type UserAccount } from '../types/auth';
import {
  ATTENDANCE_CODE_LIMITS,
  type AttendanceCodeState,
  type GymCrowdStatus,
} from '../types/gym';
import {
  getAttendanceCodeState,
  QR_PAYLOAD_PREFIX,
  rotateAttendanceCode,
} from '../services/attendanceService';
import { getGymCrowdStatus } from '../services/communityService';
import { formatCairoDateTime } from '../utils/validation';

interface ReceptionQrKioskProps {
  actor: UserAccount;
  gymName: string;
  todayCheckInsCount: number;
  settings?: SystemSettings | null;
}

function formatCairoClock(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export const ReceptionQrKiosk: React.FC<ReceptionQrKioskProps> = ({
  actor,
  gymName,
  todayCheckInsCount,
  settings,
}) => {
  const resolvedSettings = useMemo(() => resolveSystemSettings(settings), [settings]);
  const refreshIntervalSeconds = resolvedSettings.qrRefreshSeconds;
  const rotateBufferSeconds = Math.min(
    ATTENDANCE_CODE_LIMITS.graceSeconds,
    Math.max(6, Math.floor(refreshIntervalSeconds / 4))
  );

  const kioskRootRef = useRef<HTMLDivElement | null>(null);
  const [codeState, setCodeState] = useState<AttendanceCodeState | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(refreshIntervalSeconds);
  const [cairoClock, setCairoClock] = useState<string>(() => formatCairoClock(new Date()));
  const [crowdStatus, setCrowdStatus] = useState<GymCrowdStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [rotating, setRotating] = useState(false);
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(true);
  const [isFullscreenOverlay, setIsFullscreenOverlay] = useState(false);
  const [showDesignNotes, setShowDesignNotes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rotatingRef = useRef(false);

  const renderQrImage = useCallback(async (code: string) => {
    try {
      const url = await QRCode.toDataURL(`${QR_PAYLOAD_PREFIX}${code}`, {
        width: 360,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      setQrDataUrl(url);
    } catch {
      setError('تعذر توليد صورة رمز QR.');
    }
  }, []);

  const refreshCrowd = useCallback(async () => {
    try {
      const res = await getGymCrowdStatus({
        capacity: resolvedSettings.gymCapacity,
        lowMaxPct: resolvedSettings.crowdLowMaxPct,
        mediumMaxPct: resolvedSettings.crowdMediumMaxPct,
      });
      setCrowdStatus(res.status);
    } catch {
      // Keep previous crowd indicator silently
    }
  }, [
    resolvedSettings.gymCapacity,
    resolvedSettings.crowdLowMaxPct,
    resolvedSettings.crowdMediumMaxPct,
  ]);

  const triggerRotate = useCallback(
    async (logAudit: boolean) => {
      if (rotatingRef.current) return;
      rotatingRef.current = true;
      setRotating(true);
      setError(null);
      try {
        const next = await rotateAttendanceCode(actor, {
          logAudit,
          refreshIntervalSeconds,
        });
        setCodeState(next);
        await renderQrImage(next.code);
        const expMs =
          next.expiresAt?.toMillis() ??
          Date.now() + (refreshIntervalSeconds + ATTENDANCE_CODE_LIMITS.graceSeconds) * 1000;
        const displaySeconds = Math.max(
          0,
          Math.min(refreshIntervalSeconds, Math.ceil((expMs - Date.now()) / 1000) - rotateBufferSeconds)
        );
        setSecondsLeft(displaySeconds > 0 ? displaySeconds : refreshIntervalSeconds);
        void refreshCrowd();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تجديد رمز الكيوسك.');
      } finally {
        setRotating(false);
        setLoading(false);
        rotatingRef.current = false;
      }
    },
    [actor, refreshIntervalSeconds, rotateBufferSeconds, renderQrImage, refreshCrowd]
  );

  // Initial load of attendanceCodes/current
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void refreshCrowd();

    getAttendanceCodeState(actor)
      .then(async (existing) => {
        if (cancelled) return;
        const expMs = existing?.expiresAt?.toMillis() ?? 0;
        const serverRemaining = Math.ceil((expMs - Date.now()) / 1000);
        if (
          existing &&
          existing.active &&
          existing.refreshIntervalSeconds === refreshIntervalSeconds &&
          serverRemaining > rotateBufferSeconds + 5
        ) {
          setCodeState(existing);
          setSecondsLeft(Math.max(1, serverRemaining - rotateBufferSeconds));
          await renderQrImage(existing.code);
          setLoading(false);
        } else {
          await triggerRotate(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          void triggerRotate(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [actor, refreshIntervalSeconds, rotateBufferSeconds, renderQrImage, triggerRotate, refreshCrowd]);

  // 1-second tick for Cairo clock + countdown + auto-rotation
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCairoClock(formatCairoClock(new Date()));
      if (!codeState?.expiresAt) return;
      const serverRemaining = Math.ceil((codeState.expiresAt.toMillis() - Date.now()) / 1000);
      const displayRemaining = Math.max(0, serverRemaining - rotateBufferSeconds);
      setSecondsLeft(displayRemaining);
      if (autoRotateEnabled && displayRemaining <= 0 && !rotatingRef.current) {
        void triggerRotate(false);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [codeState, autoRotateEnabled, rotateBufferSeconds, triggerRotate]);

  // Fullscreen keyboard escape + native fullscreen listener
  useEffect(() => {
    const handleFsChange = () => {
      if (!document.fullscreenElement && isFullscreenOverlay) {
        // Keep overlay state controllable manually via Escape or toggle button
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreenOverlay) {
        setIsFullscreenOverlay(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        }
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullscreenOverlay]);

  const toggleFullscreen = async () => {
    const next = !isFullscreenOverlay;
    setIsFullscreenOverlay(next);
    try {
      if (next && kioskRootRef.current && document.fullscreenEnabled && !document.fullscreenElement) {
        await kioskRootRef.current.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Safe fallback inside embedded iframes: fixed viewport overlay remains active
    }
  };

  const progressPct = Math.min(
    100,
    Math.max(0, Math.round((secondsLeft / Math.max(1, refreshIntervalSeconds)) * 100))
  );

  const crowdBadgeColor =
    crowdStatus?.level === 'peak' || crowdStatus?.level === 'busy'
      ? 'border-[#A52A2A]/70 bg-[#A52A2A]/20 text-red-200'
      : crowdStatus?.level === 'moderate'
        ? 'border-[#C9A84C]/50 bg-[#C9A84C]/15 text-[#C9A84C]'
        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';

  return (
    <div
      ref={kioskRootRef}
      className={
        isFullscreenOverlay
          ? 'fixed inset-0 z-50 overflow-y-auto bg-black p-4 sm:p-8 flex flex-col items-center justify-center'
          : 'mx-auto max-w-2xl'
      }
    >
      <div
        className={`w-full rounded-2xl border border-[#C9A84C]/40 bg-[#0A0A0A] p-4 sm:p-7 text-center shadow-2xl ${
          isFullscreenOverlay ? 'max-w-4xl my-auto' : ''
        }`}
      >
        {/* Kiosk Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4 text-right">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C] border border-[#C9A84C]/30">
              <QrCode className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-white truncate">
                بوابة الحضور الذكي — {gymName}
              </h2>
              <p className="text-xs text-zinc-400">
                امسح رمز QR من تطبيق المتدرب أو أدخل الرقم السداسي خلال المهلة (يتجدد كل {refreshIntervalSeconds} ثانية)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              dir="ltr"
              className="rounded-xl border border-zinc-800 bg-black px-3 py-1.5 text-xs font-mono font-bold text-[#C9A84C] tabular-nums"
              title="التوقيت المحلي — القاهرة"
            >
              {cairoClock}
            </div>

            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-extrabold text-emerald-300 inline-flex items-center gap-1.5 tabular-nums">
              <Users className="h-3.5 w-3.5" />
              <span>زيارات اليوم: {todayCheckInsCount}</span>
            </div>

            {crowdStatus && (
              <div
                className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold inline-flex items-center gap-1.5 ${crowdBadgeColor}`}
              >
                <Activity className="h-3.5 w-3.5" />
                <span>{crowdStatus.labelAr.split('·')[0].trim()}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="min-h-[38px] px-3 rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {isFullscreenOverlay ? (
                <>
                  <Minimize2 className="h-4 w-4" />
                  <span>خروج من ملء الشاشة</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-4 w-4" />
                  <span className="hidden sm:inline">ملء الشاشة (تابلت / TV)</span>
                  <span className="sm:hidden">تكبير</span>
                </>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Main Kiosk Body: responsive side-by-side on fullscreen/large, stacked cleanly on narrow */}
        <div
          className={`mt-6 grid gap-6 items-center ${
            isFullscreenOverlay ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {/* QR Box */}
          <div className="flex flex-col items-center">
            <div
              className={`relative flex items-center justify-center rounded-2xl border-4 border-[#C9A84C] bg-white p-3 shadow-lg shadow-[#C9A84C]/15 ${
                isFullscreenOverlay ? 'h-72 w-72 sm:h-80 sm:w-80' : 'h-60 w-60 sm:h-72 sm:w-72'
              }`}
            >
              {loading || !qrDataUrl ? (
                <Loader2 className="h-10 w-10 animate-spin text-zinc-700" />
              ) : (
                <img
                  src={qrDataUrl}
                  alt="رمز QR تسجيل الحضور الدوّار في الاستقبال"
                  className="h-full w-full object-contain"
                />
              )}
            </div>
            <p className="mt-2.5 text-[11px] text-zinc-400">
              المسح صالح لتسجيل الدخول أو الخروج للمتدربين والمدربين والموظفين
            </p>
          </div>

          {/* 6-Digit PIN + Countdown + Controls */}
          <div className="flex flex-col items-center space-y-4 w-full">
            {codeState && (
              <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-black p-4 sm:p-5">
                <p className="text-xs font-bold text-zinc-400">
                  أو أدخل رمز الاستقبال السريع (6 أرقام)
                </p>
                <p
                  className={`mt-2 font-mono font-black tracking-[0.26em] text-[#C9A84C] tabular-nums ${
                    isFullscreenOverlay ? 'text-4xl sm:text-5xl' : 'text-3xl sm:text-4xl'
                  }`}
                  dir="ltr"
                >
                  {codeState.pinCode}
                </p>
                <p className="mt-2 text-[11px] text-zinc-500">
                  آخر تدوير: {formatCairoDateTime(codeState.rotatedAt)}
                </p>
              </div>
            )}

            {/* Countdown Progress Bar */}
            <div className="w-full max-w-sm space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1 text-zinc-400">
                  <Clock className="h-3.5 w-3.5 text-[#C9A84C]" />
                  <span>يتجدد الرمز خلال</span>
                </span>
                <span
                  className={`font-extrabold tabular-nums ${
                    secondsLeft <= 15 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {secondsLeft} ثانية
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-zinc-900">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${
                    secondsLeft <= 15 ? 'bg-amber-400' : 'bg-[#C9A84C]'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Controls */}
            <div className="flex flex-wrap items-center justify-center gap-2.5 w-full">
              <button
                type="button"
                onClick={() => void triggerRotate(true)}
                disabled={rotating}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2 text-xs font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-60 sm:text-sm cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${rotating ? 'animate-spin' : ''}`} />
                <span>تجديد الرمز الآن</span>
              </button>

              <button
                type="button"
                onClick={() => setAutoRotateEnabled((v) => !v)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition sm:text-sm cursor-pointer ${
                  autoRotateEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/15 bg-black text-zinc-400 hover:text-white'
                }`}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{autoRotateEnabled ? 'التجديد التلقائي مفعّل' : 'التجديد التلقائي متوقف'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Security Design & Limitations Explanation */}
        <div className="mt-6 border-t border-white/10 pt-4 text-right">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-[#C9A84C] shrink-0" />
              <span>
                يُحفظ الرمز في <code className="text-[#C9A84C]">attendanceCodes/current</code> وتتحقق قواعد Firestore من مطابقته وتوقيته مباشرة من الخادم.
              </span>
            </p>
            <button
              type="button"
              onClick={() => setShowDesignNotes((v) => !v)}
              className="min-h-[34px] px-3 rounded-lg border border-zinc-800 text-[11px] font-bold text-zinc-300 hover:border-[#C9A84C]/50 hover:text-[#C9A84C] inline-flex items-center gap-1 cursor-pointer"
            >
              <Info className="w-3.5 h-3.5" />
              <span>تصميم الأمان وحدود النظام</span>
              {showDesignNotes ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {showDesignNotes && (
            <div className="mt-3 rounded-xl border border-zinc-800 bg-black/80 p-4 text-xs text-zinc-300 space-y-2 leading-relaxed">
              <p>
                <strong className="text-[#C9A84C]">1. آلية الحماية:</strong>{' '}
                يولّد الكيوسك رمزاً عشوائياً طويلاً داخل QR ورمزاً سريعاً من 6 أرقام كل{' '}
                {refreshIntervalSeconds} ثانية في مستند <span dir="ltr">attendanceCodes/current</span>.
                تمنع قواعد الأمان المتدربين والمدربين من قراءة هذا المستند مباشرة؛ وعند تسجيل الحضور، يتحقق الخادم من مطابقة الرمز المرسل مع المستند ومن أن <span dir="ltr">request.time &lt;= expiresAt</span>.
              </p>
              <p>
                <strong className="text-[#C9A84C]">2. حدود النظام المعروفة:</strong>{' '}
                يمنع التدوير السريع استخدام لقطات الشاشة القديمة، لكنه لا يمنع متدرباً حاضراً فعلياً داخل الصالة من تصوير الشاشة وإرسال الرمز لصديق خارجه خلال نافذة الصلاحية ({refreshIntervalSeconds} ثانية + {ATTENDANCE_CODE_LIMITS.graceSeconds} ثانية مهلة شبكة)، كما أن التسجيل الذاتي لا يعمل بدون إنترنت لتعذّر التحقق من الرمز الحَيّ.
              </p>
              <p>
                <strong className="text-[#C9A84C]">3. طبقة تقليل المخاطر:</strong>{' '}
                يمكن لمدير النظام تفعيل <strong>التحقق الجغرافي الاختياري</strong> من الإعدادات (مع العلم أن إحداثيات GPS من المتصفح فحص مرن قابل للتحايل على الأجهزة المتقدمة)، أو الاعتماد على مسح الموظف لرمز QR الشخصي للمتدرب في الاستقبال.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
