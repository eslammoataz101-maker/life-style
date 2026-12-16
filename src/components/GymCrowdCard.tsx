import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { resolveSystemSettings, type UserAccount } from '../types/auth';
import type { CrowdLevel, GymCrowdStatus } from '../types/gym';
import {
  getGymCrowdStatus,
  updateGymCrowdSettings,
} from '../services/communityService';
import { toWesternDigits } from '../utils/validation';

interface GymCrowdCardProps {
  currentUser: UserAccount;
  compact?: boolean;
}

const LEVEL_STYLES: Record<
  CrowdLevel,
  { badge: string; bar: string; dot: string; border: string }
> = {
  quiet: {
    badge: 'text-emerald-300 border-emerald-700/60 bg-emerald-950/50',
    bar: 'bg-emerald-500',
    dot: 'bg-emerald-400',
    border: 'border-emerald-900/50',
  },
  moderate: {
    badge: 'text-[#C9A84C] border-[#C9A84C]/50 bg-[#C9A84C]/10',
    bar: 'bg-[#C9A84C]',
    dot: 'bg-[#C9A84C]',
    border: 'border-[#C9A84C]/30',
  },
  busy: {
    badge: 'text-amber-300 border-amber-700/60 bg-amber-950/50',
    bar: 'bg-amber-500',
    dot: 'bg-amber-400',
    border: 'border-amber-900/50',
  },
  peak: {
    badge: 'text-red-300 border-[#A52A2A]/70 bg-[#A52A2A]/20',
    bar: 'bg-[#A52A2A]',
    dot: 'bg-[#e05252]',
    border: 'border-[#A52A2A]/50',
  },
};

export const GymCrowdCard: React.FC<GymCrowdCardProps> = ({
  currentUser,
  compact = false,
}) => {
  const { settings } = useAuth();
  const resolved = resolveSystemSettings(settings);
  const canAdjust = currentUser.role === 'admin' || currentUser.role === 'staff';
  const [status, setStatus] = useState<GymCrowdStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [capacityInput, setCapacityInput] = useState(String(resolved.gymCapacity));
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [manualInput, setManualInput] = useState('0');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const loadCrowd = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getGymCrowdStatus({
        capacity: resolved.gymCapacity,
        lowMaxPct: resolved.crowdLowMaxPct,
        mediumMaxPct: resolved.crowdMediumMaxPct,
      });
      setStatus(res.status);
      setCapacityInput(String(res.status.capacity));
      if (res.status.isManualOverride) {
        setMode('manual');
        setManualInput(String(res.status.estimatedNow));
      } else {
        setMode('auto');
        setManualInput(String(res.status.estimatedNow));
      }
    } catch {
      // keep previous state silently
    } finally {
      setLoading(false);
    }
  }, [resolved.gymCapacity, resolved.crowdLowMaxPct, resolved.crowdMediumMaxPct]);

  useEffect(() => {
    void loadCrowd();
  }, [loadCrowd]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    const parsedCap = Number.parseInt(toWesternDigits(capacityInput), 10);
    const parsedManual =
      mode === 'manual' ? Number.parseInt(toWesternDigits(manualInput), 10) : -1;

    if (!Number.isFinite(parsedCap) || parsedCap < 10 || parsedCap > 1000) {
      setError('أدخل سعة صحيحة بين 10 و 1000.');
      return;
    }
    if (mode === 'manual' && (!Number.isFinite(parsedManual) || parsedManual < 0 || parsedManual > 1000)) {
      setError('أدخل عدد متواجدين صحيح بين 0 و 1000.');
      return;
    }

    setSaving(true);
    try {
      const res = await updateGymCrowdSettings(currentUser, {
        capacity: parsedCap,
        manualOverrideCount: parsedManual,
      });
      setStatus(res.status);
      setEditing(false);
      setSavedMsg('تم تحديث مؤشر ازدحام الجيم بنجاح.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث المؤشر.');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 animate-pulse space-y-3">
        <div className="h-4 w-40 rounded bg-zinc-900" />
        <div className="h-7 w-52 rounded bg-zinc-900" />
        <div className="h-2.5 w-full rounded bg-zinc-900" />
      </div>
    );
  }

  const current = status ?? {
    estimatedNow: 0,
    capacity: 60,
    occupancyPct: 0,
    level: 'quiet' as CrowdLevel,
    labelAr: 'هادئ ومثالي للتمرين',
    adviceAr: 'الأجهزة متاحة بسهولة — وقت ممتاز للتركيز على تمرينك.',
    todayTotalCheckIns: 0,
    isManualOverride: false,
    updatedAt: null,
  };

  const styles = LEVEL_STYLES[current.level];

  return (
    <section
      className={`rounded-xl border ${styles.border} bg-[#0b0b0d] ${
        compact ? 'p-4 space-y-3' : 'p-4 sm:p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-300">
              <span className={`w-2 h-2 rounded-full ${styles.dot} animate-pulse`} />
              <span>ازدحام الجيم الآن</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[11px] font-extrabold ${styles.badge}`}
            >
              {current.labelAr}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2.5 pt-0.5">
            <span className="text-2xl sm:text-3xl font-extrabold text-white tabular-nums">
              {current.estimatedNow}
            </span>
            <span className="text-xs text-zinc-400 tabular-nums">
              متدرب حالياً من سعة {current.capacity} ({current.occupancyPct}%)
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canAdjust && (
            <button
              type="button"
              onClick={() => {
                setEditing((v) => !v);
                setError(null);
                setSavedMsg(null);
              }}
              className="min-h-[36px] px-2.5 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ضبط المؤشر</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadCrowd()}
            disabled={loading}
            aria-label="تحديث مؤشر الازدحام"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#C9A84C] hover:border-[#C9A84C]/60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Occupancy Progress Bar */}
      <div className="space-y-1.5">
        <div className="h-2.5 w-full rounded-full bg-zinc-900 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${styles.bar}`}
            style={{ width: `${Math.max(4, current.occupancyPct)}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <Activity className="w-3.5 h-3.5 text-[#C9A84C]" />
            <span>{current.adviceAr}</span>
          </span>
          <span className="inline-flex items-center gap-1 text-zinc-500 tabular-nums shrink-0">
            <Users className="w-3.5 h-3.5" />
            <span>حضور اليوم: {current.todayTotalCheckIns}</span>
            {current.isManualOverride && <span>· تحديث يدوي</span>}
          </span>
        </div>
      </div>

      {savedMsg && (
        <div className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      {/* Admin/Staff Inline Calibration Panel */}
      {canAdjust && editing && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="pt-3 border-t border-zinc-900 space-y-3"
        >
          {error && (
            <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-zinc-400 block">
                السعة القصوى للصالة
              </label>
              <input
                type="number"
                min={10}
                max={1000}
                value={capacityInput}
                onChange={(e) => setCapacityInput(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg bg-black border border-zinc-800 text-sm text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-zinc-400 block">وضع الحساب</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'auto' | 'manual')}
                className="w-full min-h-[40px] px-3 rounded-lg bg-black border border-zinc-800 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                <option value="auto">تلقائي (من الحضور المباشر)</option>
                <option value="manual">تحديد يدوي من الاستقبال</option>
              </select>
            </div>

            {mode === 'manual' && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-zinc-400 block">
                  العدد الحالي في الصالة
                </label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg bg-black border border-zinc-800 text-sm text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setEditing(false)}
              className="min-h-[38px] px-3 rounded-lg border border-zinc-800 text-xs text-zinc-300 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[38px] px-4 rounded-lg bg-[#C9A84C] text-black font-extrabold text-xs hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>حفظ الإعداد</span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
