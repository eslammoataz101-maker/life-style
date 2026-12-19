import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  MapPin,
  QrCode,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { resolveSystemSettings, type SystemSettings, type UserAccount } from '../types/auth';
import {
  POINTS_LEVEL_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type AttendanceRecord,
  type CheckInAlertTier,
  type OpenVisitRecord,
} from '../types/gym';
import {
  mapSelfCheckInErrorToArabic,
  recordEmployeeShiftQrCheckIn,
  recordSelfQrCheckOut,
  recordTraineeQrCheckIn,
} from '../services/attendanceService';
import type { AwardAttendancePointsResult } from '../services/pointsService';
import { formatCairoDateTime, toWesternDigits } from '../utils/validation';

interface QrScannerCardProps {
  trainee: UserAccount;
  settings?: SystemSettings | null;
  openVisit?: OpenVisitRecord | null;
  checkedInToday?: boolean;
  onCheckedIn: (record: AttendanceRecord, warningMessage: string) => void;
  onCheckedOut?: (pointsAwarded?: AwardAttendancePointsResult | null) => void;
}

interface ScanOutcomeBanner {
  tier: CheckInAlertTier;
  title: string;
  subtitle: string;
  extraNote?: string;
}

export const QrScannerCard: React.FC<QrScannerCardProps> = ({
  trainee,
  settings,
  openVisit = null,
  onCheckedIn,
  onCheckedOut,
}) => {
  const resolvedSettings = useMemo(() => resolveSystemSettings(settings), [settings]);
  const isCheckoutMode = Boolean(openVisit && openVisit.status === 'open');
  const isShiftUser = trainee.role === 'coach' || trainee.role === 'staff';

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ScanOutcomeBanner | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanIntervalRef = useRef<number | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const stopCamera = useCallback(() => {
    if (scanIntervalRef.current !== null) {
      window.clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const submitCode = useCallback(
    async (rawCode: string) => {
      if (busyRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setError(
          'الاتصال بالإنترنت منقطع حالياً. التسجيل الذاتي عبر الكود الدوّار غير متاح بدون إنترنت؛ يرجى التوجه لموظف الاستقبال لتسجيل دخولك.'
        );
        return;
      }

      busyRef.current = true;
      setSubmitting(true);
      setError(null);
      setOutcome(null);

      try {
        if (isCheckoutMode) {
          const { pointsAwarded } = await recordSelfQrCheckOut(trainee, rawCode, settings);
          stopCamera();
          setPinInput('');

          let extraNote: string | undefined;
          if (!isShiftUser && pointsAwarded) {
            if (pointsAwarded.awardedTotal > 0) {
              const levelUpText = pointsAwarded.leveledUp
                ? ` · ترقية إلى المستوى ${POINTS_LEVEL_LABELS_AR[pointsAwarded.newLevel]}!`
                : '';
              extraNote = `+${pointsAwarded.awardedTotal} نقطة مكتسبة! (الرصيد: ${pointsAwarded.newBalance} نقطة${levelUpText})`;
            } else if (pointsAwarded.skippedReasonAr) {
              extraNote = pointsAwarded.skippedReasonAr;
            }
          }

          setOutcome({
            tier: 'green',
            title: isShiftUser ? 'تم تسجيل انصراف ورديتك بنجاح!' : 'تم تسجيل انصرافك بنجاح!',
            subtitle: isShiftUser
              ? 'نهاية وردية موفقة — تم إغلاق سجل حضور الوردية وإثبات وقت الانصراف.'
              : 'شكراً لتمرينك اليوم في لايف ستايل جيم. نراك في الحصة القادمة!',
            extraNote,
          });
          onCheckedOut?.(pointsAwarded);
        } else if (isShiftUser) {
          const { record, warningMessage, alertTier } = await recordEmployeeShiftQrCheckIn(
            trainee,
            rawCode,
            settings
          );
          stopCamera();
          setPinInput('');
          setOutcome({
            tier: alertTier,
            title: 'تم تسجيل حضور ورديتك بنجاح!',
            subtitle:
              trainee.role === 'coach'
                ? 'وردية مدرب نشطة — يمكنك الآن توثيق حصصك المنفّذة اليوم لتغذية عمولات الرواتب.'
                : 'وردية استقبال نشطة — يوم عمل موفق في لايف ستايل جيم.',
            extraNote: `وردية رقم #${record.visitSeq}`,
          });
          onCheckedIn(record, warningMessage);
        } else {
          const { record, warningMessage, alertTier, eligibility, autoAttendedClassTitles } =
            await recordTraineeQrCheckIn(trainee, rawCode, settings);
          stopCamera();
          setPinInput('');
          const notes: string[] = [];
          if (record.sessionDeducted) {
            notes.push(`تم خصم حصة — الرصيد المتبقي: ${record.remainingSessionsAfter}`);
          }
          if (autoAttendedClassTitles.length > 0) {
            notes.push(`تم تأكيد حضورك تلقائياً في حصة: ${autoAttendedClassTitles.join('، ')}`);
          }
          const statusLabel = SUBSCRIPTION_STATUS_LABELS_AR[eligibility.liveStatus];
          setOutcome({
            tier: alertTier,
            title: 'تم تسجيل حضورك بنجاح! تمرين موفق',
            subtitle: warningMessage
              ? warningMessage
              : `حالة الاشتراك: ${statusLabel}${eligibility.subscription ? ` (${eligibility.subscription.planName})` : ''}`,
            extraNote: notes.length > 0 ? notes.join(' • ') : undefined,
          });
          onCheckedIn(record, warningMessage);
        }
      } catch (err) {
        setError(
          mapSelfCheckInErrorToArabic(
            err,
            isCheckoutMode ? 'checkout' : isShiftUser ? 'shift' : 'checkin'
          )
        );
      } finally {
        setSubmitting(false);
        busyRef.current = false;
      }
    },
    [isCheckoutMode, isShiftUser, trainee, settings, stopCamera, onCheckedIn, onCheckedOut]
  );

  const startCamera = async () => {
    setCameraError(null);
    setError(null);
    if (!isOnline) {
      setError(
        'الاتصال بالإنترنت منقطع. يرجى التوجه لموظف الاستقبال لتسجيل دخولك أو العودة عند توفر الشبكة.'
      );
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'متصفحك لا يدعم فتح الكاميرا مباشرة. يمكنك إدخال رمز الاستقبال المكوّن من 6 أرقام بالأسفل.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play().catch(() => {});

        scanIntervalRef.current = window.setInterval(() => {
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (!v || !canvas || v.readyState < 2 || busyRef.current) return;

          const width = v.videoWidth;
          const height = v.videoHeight;
          if (!width || !height) return;

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;

          ctx.drawImage(v, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const decoded = jsQR(imageData.data, width, height, {
            inversionAttempts: 'dontInvert',
          });
          if (decoded && decoded.data) {
            void submitCode(decoded.data);
          }
        }, 280);
      }, 120);
    } catch {
      setCameraError(
        'تعذر الوصول للكاميرا (ربما تم رفض الإذن). يمكنك السماح بالكاميرا من إعدادات المتصفح أو إدخال الرمز المكون من 6 أرقام الظاهر على شاشة الاستقبال.'
      );
      stopCamera();
    }
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = toWesternDigits(pinInput).replace(/\s+/g, '');
    if (clean.length < 6) {
      setError('يرجى إدخال رمز الاستقبال المكوّن من 6 أرقام.');
      return;
    }
    void submitCode(clean);
  };

  const outcomeStyle =
    outcome?.tier === 'yellow'
      ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
      : outcome?.tier === 'red'
        ? 'border-red-500/45 bg-red-500/15 text-red-200'
        : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200';

  return (
    <div className="rounded-2xl border border-[#C9A84C]/35 bg-[#0A0A0A] p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              isCheckoutMode
                ? 'bg-sky-500/15 text-sky-400'
                : 'bg-[#C9A84C]/15 text-[#C9A84C]'
            }`}
          >
            {isCheckoutMode ? (
              <LogOut className="h-5 w-5" />
            ) : (
              <QrCode className="h-5 w-5" />
            )}
          </div>
          <div>
            <h3 className="text-base font-extrabold text-white">
              {isCheckoutMode
                ? isShiftUser
                  ? 'تسجيل انصراف الوردية عبر شاشة الاستقبال'
                  : 'تسجيل الانصراف عبر شاشة الاستقبال'
                : isShiftUser
                  ? 'تسجيل حضور الوردية عبر QR الكيوسك'
                  : 'تسجيل الحضور الذاتي عبر QR الكيوسك'}
            </h3>
            <p className="text-xs text-zinc-400">
              {isCheckoutMode
                ? isShiftUser
                  ? 'امسح رمز QR الاستقبال أو أدخل الكود (6 أرقام) لإغلاق ورديتك الحالية'
                  : 'امسح رمز QR الاستقبال أو أدخل الكود (6 أرقام) لإغلاق زيارتك الحالية'
                : 'امسح رمز QR الظاهر على شاشة الاستقبال أو أدخل الرمز السريع المكوّن من 6 أرقام'}
            </p>
          </div>
        </div>

        {resolvedSettings.geofenceEnabled && !isCheckoutMode && (
          <span className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-300">
            <MapPin className="h-3.5 w-3.5" />
            تحقق الموقع الجغرافي مفعّل
          </span>
        )}
      </div>

      {/* Active Open Visit Status Banner */}
      {isCheckoutMode && openVisit && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              {isShiftUser ? 'أنت مسجّل في وردية مفتوحة حالياً منذ ' : 'أنت مسجّل داخل الصالة حالياً منذ '}
              <span dir="ltr">{formatCairoDateTime(openVisit.checkedInAt)}</span>
            </span>
          </div>
          <span className="rounded-lg bg-black/50 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
            {isShiftUser ? `وردية رقم #${openVisit.visitSeq}` : `زيارة رقم #${openVisit.visitSeq}`}
          </span>
        </div>
      )}

      {/* Offline Restriction Notice */}
      {!isOnline && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-extrabold">لا يوجد اتصال بالإنترنت حالياً</p>
            <p className="mt-0.5 text-[11px] text-amber-200/90">
              لتأمين الرمز الدوّار ومنع تكراره، التسجيل الذاتي يتطلب اتصالاً بالإنترنت. يرجى مراجعة موظف الاستقبال لتسجيل دخولك يدوياً أو بمسح بطاقة QR الشخصية الخاصة بك.
            </p>
          </div>
        </div>
      )}

      {/* Instant Green / Yellow / Red Outcome Card */}
      {outcome && (
        <div className={`mt-4 rounded-xl border p-3.5 ${outcomeStyle}`}>
          <div className="flex items-start gap-2.5">
            {outcome.tier === 'yellow' ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            ) : outcome.tier === 'red' ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            )}
            <div>
              <p className="text-sm font-extrabold text-white">{outcome.title}</p>
              <p className="mt-0.5 text-xs">{outcome.subtitle}</p>
              {outcome.extraNote && (
                <p className="mt-1 text-xs font-extrabold text-[#C9A84C]">
                  {outcome.extraNote}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs leading-relaxed text-red-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {cameraError && (
        <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
          {cameraError}
        </div>
      )}

      {/* Camera Scanner Area */}
      <div className="mt-4">
        {cameraActive ? (
          <div className="space-y-3">
            <div className="relative mx-auto aspect-square max-w-xs overflow-hidden rounded-2xl border-2 border-[#C9A84C] bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-dashed border-[#C9A84C]/80" />
              {submitting && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 text-xs font-bold text-[#C9A84C]">
                  <Loader2 className="h-7 w-7 animate-spin" />
                  جاري التحقق من الرمز...
                </div>
              )}
            </div>
            <canvas ref={canvasRef} className="hidden" />
            <button
              type="button"
              onClick={stopCamera}
              className="mx-auto inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
            >
              <CameraOff className="h-4 w-4" />
              إغلاق الكاميرا
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void startCamera()}
            disabled={submitting || !isOnline}
            className={`inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-extrabold transition disabled:opacity-50 ${
              isCheckoutMode
                ? 'bg-sky-400 text-black hover:bg-sky-300'
                : 'bg-[#C9A84C] text-black hover:bg-[#d8b95c]'
            }`}
          >
            <Camera className="h-5 w-5" />
            {isCheckoutMode
              ? 'فتح الكاميرا لمسح QR الانصراف'
              : 'فتح الكاميرا لمسح QR الاستقبال'}
          </button>
        )}
      </div>

      {/* Divider */}
      <div className="my-4 flex items-center gap-3">
        <div className="h-px flex-1 bg-white/10" />
        <span className="text-[11px] font-bold text-zinc-500">أو إدخال رمز الاستقبال</span>
        <div className="h-px flex-1 bg-white/10" />
      </div>

      {/* 6-digit PIN Form */}
      <form onSubmit={handlePinSubmit} className="flex flex-col gap-2.5 sm:flex-row">
        <div className="relative flex-1">
          <KeyRound className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            inputMode="numeric"
            maxLength={64}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            disabled={!isOnline}
            placeholder="أدخل الرمز المكوّن من 6 أرقام"
            className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-center font-mono text-sm font-bold tracking-widest text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none disabled:opacity-50"
          />
        </div>
        <button
          type="submit"
          disabled={submitting || !isOnline || pinInput.trim().length < 6}
          className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border px-5 text-sm font-extrabold transition disabled:opacity-50 ${
            isCheckoutMode
              ? 'border-sky-400/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
              : 'border-[#C9A84C]/50 bg-[#C9A84C]/15 text-[#C9A84C] hover:bg-[#C9A84C]/25'
          }`}
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : isCheckoutMode ? (
            <LogOut className="h-4 w-4" />
          ) : (
            <CheckCircle2 className="h-4 w-4" />
          )}
          {isCheckoutMode ? 'تأكيد الانصراف' : 'تأكيد الحضور'}
        </button>
      </form>
    </div>
  );
};
