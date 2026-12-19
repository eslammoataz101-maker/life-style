import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Clock,
  Copy,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import { ATTENDANCE_VALIDATION_LIMITS } from '../types/gym';
import { createPersonalMemberQrPayload } from '../services/attendanceService';

interface PersonalQrCardProps {
  trainee: UserAccount;
  compact?: boolean;
}

export const PersonalQrCard: React.FC<PersonalQrCardProps> = ({
  trainee,
  compact = false,
}) => {
  const isShiftUser = trainee.role === 'coach' || trainee.role === 'staff';
  const [payload, setPayload] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [expiresAtMs, setExpiresAtMs] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(
    ATTENDANCE_VALIDATION_LIMITS.personalQrTtlSeconds
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const subjectQrId = isShiftUser ? trainee.uid : getMemberIdForUser(trainee);

  const regenerate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const generated = await createPersonalMemberQrPayload(
        subjectQrId,
        ATTENDANCE_VALIDATION_LIMITS.personalQrTtlSeconds
      );
      const dataUrl = await QRCode.toDataURL(generated.payload, {
        width: compact ? 220 : 280,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      setPayload(generated.payload);
      setExpiresAtMs(generated.expiresAtMs);
      setQrDataUrl(dataUrl);
      setSecondsLeft(
        Math.max(0, Math.ceil((generated.expiresAtMs - Date.now()) / 1000))
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر توليد بطاقة QR الشخصية.'
      );
    } finally {
      setLoading(false);
    }
  }, [subjectQrId, compact]);

  useEffect(() => {
    void regenerate();
  }, [regenerate]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!expiresAtMs) return;
      const remaining = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
      setSecondsLeft(remaining);
      // Auto-rotate cleanly 20s before actual TTL expiry
      if (remaining <= 20) {
        void regenerate();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAtMs, regenerate]);

  const handleCopy = async () => {
    if (!payload || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const progressPct = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        (secondsLeft / ATTENDANCE_VALIDATION_LIMITS.personalQrTtlSeconds) * 100
      )
    )
  );

  return (
    <div className="rounded-2xl border border-[#C9A84C]/35 bg-[#0A0A0A] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
            <QrCode className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white sm:text-base">
              {isShiftUser ? 'بطاقة QR الشخصية لتسجيل الوردية' : 'بطاقة QR الشخصية للاستقبال'}
            </h3>
            <p className="text-[11px] text-zinc-400">
              {isShiftUser
                ? 'أبرز هذا الرمز لموظف الاستقبال لمسحه وتسجيل حضور أو انصراف ورديتك سريعاً'
                : 'أبرز هذا الرمز لموظف الاستقبال لمسحه وتسجيل دخولك سريعاً'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void regenerate()}
          disabled={loading}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          تحديث الرمز
        </button>
      </div>

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </div>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-3">
          <div className="relative flex items-center justify-center rounded-2xl border-2 border-[#C9A84C]/60 bg-white p-3 shadow-lg">
            {loading && !qrDataUrl ? (
              <div className="flex h-48 w-48 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-black" />
              </div>
            ) : (
              <img
                src={qrDataUrl}
                alt={isShiftUser ? 'بطاقة QR الشخصية للوردية' : 'بطاقة QR الشخصية للمتدرب'}
                className={compact ? 'h-40 w-40 sm:h-44 sm:w-44' : 'h-48 w-48 sm:h-52 sm:w-52'}
              />
            )}
          </div>

          <div className="w-full max-w-xs space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="inline-flex items-center gap-1 text-zinc-400">
                <Clock className="h-3.5 w-3.5 text-[#C9A84C]" />
                يتجدد تلقائياً خلال
              </span>
              <span className="tabular-nums text-[#C9A84C]">{secondsLeft} ثانية</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
              <div
                className="h-full rounded-full bg-[#C9A84C] transition-all duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {payload && (
            <div className="flex w-full max-w-xs items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/70 px-3 py-2">
              <span
                className="truncate font-mono text-[10px] text-zinc-400"
                dir="ltr"
              >
                {payload}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                aria-label="نسخ الرمز"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[10px] font-bold text-zinc-300 hover:border-[#C9A84C] hover:text-white"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    نُسخ
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    نسخ
                  </>
                )}
              </button>
            </div>
          )}

          <div className="flex w-full items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px] leading-relaxed text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              حماية الخصوصية: الرمز مؤقت وموقّع إلكترونياً ولا يحتوي على رقم الهاتف أو أي بيانات مالية، ويتغير تلقائياً لمنع إعادة استخدامه.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
