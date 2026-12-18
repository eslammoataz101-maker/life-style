import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Coins,
  Crown,
  Flame,
  HelpCircle,
  History,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  POINTS_LEDGER_TYPE_LABELS_AR,
  POINTS_LEVEL_LABELS_AR,
  type MemberPointsSummary,
  type PointsLedgerEntry,
  type PointsLevel,
  type PointsSettings,
} from '../types/gym';
import {
  adminAdjustMemberPoints,
  getMemberPointsSummary,
  getNextLevelProgress,
  getPointsSettings,
  listMemberPointsLedger,
  rebuildMemberPointsSummaryFromLedger,
  resolvePointsSettings,
} from '../services/pointsService';
import { formatCairoDateTime, getCairoTodayKey, toWesternDigits } from '../utils/validation';

export function getLevelVisualStyle(level: PointsLevel): {
  badgeClass: string;
  borderClass: string;
  glowClass: string;
  barClass: string;
  accentText: string;
} {
  switch (level) {
    case 'platinum':
      return {
        badgeClass: 'border-cyan-400/50 bg-cyan-950/50 text-cyan-200',
        borderClass: 'border-cyan-500/40',
        glowClass: 'from-cyan-500/15 via-[#0B0B0D] to-[#08080A]',
        barClass: 'bg-gradient-to-l from-cyan-400 to-sky-300',
        accentText: 'text-cyan-300',
      };
    case 'gold':
      return {
        badgeClass: 'border-[#C9A84C]/60 bg-[#C9A84C]/15 text-[#f4dc98]',
        borderClass: 'border-[#C9A84C]/45',
        glowClass: 'from-[#C9A84C]/18 via-[#0B0B0D] to-[#08080A]',
        barClass: 'bg-gradient-to-l from-[#C9A84C] to-amber-300',
        accentText: 'text-[#C9A84C]',
      };
    case 'silver':
      return {
        badgeClass: 'border-zinc-400/50 bg-zinc-800/60 text-zinc-100',
        borderClass: 'border-zinc-500/40',
        glowClass: 'from-zinc-400/12 via-[#0B0B0D] to-[#08080A]',
        barClass: 'bg-gradient-to-l from-zinc-300 to-zinc-100',
        accentText: 'text-zinc-200',
      };
    default:
      return {
        badgeClass: 'border-amber-700/55 bg-amber-950/45 text-amber-300',
        borderClass: 'border-amber-800/40',
        glowClass: 'from-amber-800/15 via-[#0B0B0D] to-[#08080A]',
        barClass: 'bg-gradient-to-l from-amber-600 to-amber-400',
        accentText: 'text-amber-400',
      };
  }
}

interface MemberPointsPanelProps {
  viewer: UserAccount;
  memberId: string;
  memberName: string;
  defaultShowGuide?: boolean;
  compactHeader?: boolean;
  onPointsUpdated?: () => void;
}

type HistoryFilter = 'all' | 'earn' | 'admin' | 'redeem';

export const MemberPointsPanel: React.FC<MemberPointsPanelProps> = ({
  viewer,
  memberId,
  memberName,
  defaultShowGuide = false,
  compactHeader = false,
  onPointsUpdated,
}) => {
  const isAdmin = viewer.role === 'admin';
  const [summary, setSummary] = useState<MemberPointsSummary | null>(null);
  const [ledger, setLedger] = useState<PointsLedgerEntry[]>([]);
  const [pointsCfg, setPointsCfg] = useState<PointsSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(defaultShowGuide);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');

  // Admin Manual Adjust Modal
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'deduct'>('add');
  const [adjustAmountRaw, setAdjustAmountRaw] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Admin single-member rebuild state
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  const loadPointsData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, sumRes, ledgerRes] = await Promise.all([
        getPointsSettings(),
        getMemberPointsSummary(viewer, memberId),
        listMemberPointsLedger(viewer, memberId, 150),
      ]);
      setPointsCfg(cfg);
      setSummary(sumRes.summary);
      setLedger(ledgerRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات النقاط والمستوى.');
    } finally {
      setLoading(false);
    }
  }, [viewer, memberId]);

  useEffect(() => {
    void loadPointsData();
  }, [loadPointsData]);

  useEffect(() => {
    if (!showAdjustModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !adjusting) {
        setShowAdjustModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAdjustModal, adjusting]);

  const cfg = useMemo(() => resolvePointsSettings(pointsCfg), [pointsCfg]);
  const currentMonthKey = getCairoTodayKey().slice(0, 7);

  const balance = summary?.balance ?? 0;
  const lifetimePoints = summary?.lifetimePoints ?? 0;
  const monthlyPoints =
    summary && summary.monthKey === currentMonthKey ? summary.monthlyPoints : 0;
  const monthlyVisits =
    summary && summary.monthKey === currentMonthKey ? summary.monthlyVisits : 0;
  const totalVisits = summary?.totalVisits ?? 0;

  const progress = useMemo(
    () => getNextLevelProgress(lifetimePoints, cfg),
    [lifetimePoints, cfg]
  );
  const style = getLevelVisualStyle(progress.currentLevel);

  const filteredLedger = useMemo(() => {
    if (historyFilter === 'all') return ledger;
    if (historyFilter === 'admin') {
      return ledger.filter((e) => e.type === 'admin_adjust');
    }
    if (historyFilter === 'redeem') {
      return ledger.filter((e) => e.type === 'redeem_reserve' || e.type === 'redeem_refund');
    }
    return ledger.filter(
      (e) =>
        e.type !== 'admin_adjust' &&
        e.type !== 'redeem_reserve' &&
        e.type !== 'redeem_refund'
    );
  }, [ledger, historyFilter]);

  const monthlyCapPct = Math.min(
    100,
    Math.round((monthlyPoints / Math.max(1, cfg.monthlyCap)) * 100)
  );

  const openAdjustModal = () => {
    setAdjustDirection('add');
    setAdjustAmountRaw('');
    setAdjustReason('');
    setAdjustError(null);
    setShowAdjustModal(true);
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || adjusting) return;
    setAdjustError(null);

    const parsed = Number.parseInt(toWesternDigits(adjustAmountRaw).trim(), 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
      setAdjustError('أدخل عدداً صحيحاً من النقاط بين 1 و 10000.');
      return;
    }
    const deltaPoints = adjustDirection === 'add' ? parsed : -parsed;
    const cleanReason = adjustReason.trim();
    if (cleanReason.length < 3) {
      setAdjustError('يرجى كتابة سبب واضح للتعديل اليدوي (3 أحرف على الأقل).');
      return;
    }
    if (balance + deltaPoints < 0) {
      setAdjustError(
        `لا يمكن خصم ${parsed} نقطة لأن الرصيد المتاح حالياً هو ${balance} نقطة فقط.`
      );
      return;
    }

    setAdjusting(true);
    try {
      const res = await adminAdjustMemberPoints(viewer, {
        memberId,
        memberName,
        deltaPoints,
        reason: cleanReason,
      });
      setShowAdjustModal(false);
      setNotice(
        res.queuedOffline
          ? 'تم تسجيل التعديل محلياً بانتظار المزامنة.'
          : `تم تحديث رصيد النقاط بنجاح (الرصيد الجديد: ${res.newBalance} نقطة · المستوى: ${POINTS_LEVEL_LABELS_AR[res.newLevel]}).`
      );
      await loadPointsData();
      onPointsUpdated?.();
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'تعذر تنفيذ التعديل اليدوي.');
    } finally {
      setAdjusting(false);
    }
  };

  const handleRebuildSingle = async () => {
    if (!isAdmin || rebuilding) return;
    setRebuilding(true);
    setError(null);
    setNotice(null);
    try {
      const res = await rebuildMemberPointsSummaryFromLedger(viewer, memberId, memberName);
      setConfirmRebuild(false);
      setNotice(
        res.mismatchFixed
          ? `تمت إعادة بناء الملخص من السجل (${res.entriesProcessed} حركة) وتصحيح الفروق بنجاح.`
          : `الملخص مطابق تماماً للسجل المصدري (${res.entriesProcessed} حركة · الرصيد: ${res.summary.balance} نقطة).`
      );
      await loadPointsData();
      onPointsUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إعادة بناء ملخص النقاط.');
    } finally {
      setRebuilding(false);
    }
  };

  if (loading && !summary && ledger.length === 0) {
    return (
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-6 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#C9A84C]" />
        <span>جارٍ تحميل ملخص النقاط والمستوى...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4 min-w-0">
      {/* Notices & Errors */}
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-emerald-700/60 bg-emerald-950/35 px-4 py-3 flex items-center justify-between gap-2 text-xs text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-zinc-400 hover:text-white cursor-pointer"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/15 px-4 py-3 flex items-start gap-2 text-xs text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Level & Points Summary Card */}
      <section
        className={`rounded-2xl border ${style.borderClass} bg-gradient-to-br ${style.glowClass} p-4 sm:p-5 space-y-4`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl border ${style.borderClass} bg-black/70 flex items-center justify-center shrink-0`}
            >
              <Crown className={`w-6 h-6 ${style.accentText}`} />
            </div>
            <div className="min-w-0">
              {!compactHeader && (
                <p className="text-[11px] font-bold text-zinc-400">
                  بطاقة الولاء ونقاط الحضور
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-black text-white">
                  المستوى {progress.currentLabelAr}
                </h3>
                <span
                  className={`rounded-lg border px-2 py-0.5 text-[11px] font-extrabold ${style.badgeClass}`}
                >
                  {progress.currentLabelAr}
                </span>
                {summary?.pendingSync && (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    بانتظار المزامنة
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                {!cfg.enabled
                  ? 'محرك احتساب النقاط متوقف مؤقتاً من الإعدادات.'
                  : progress.nextLevel
                    ? `متبقي ${progress.remainingPoints} نقطة مكتسبة للوصول إلى المستوى ${progress.nextLabelAr}`
                    : 'تهانينا! وصلت إلى أعلى مستوى ولاء في النادي (البلاتيني)'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              aria-expanded={showGuide}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                showGuide
                  ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                  : 'border-white/15 bg-black/60 text-zinc-200 hover:border-[#C9A84C]'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>كيفية كسب النقاط</span>
            </button>

            <button
              type="button"
              onClick={() => void loadPointsData()}
              disabled={loading}
              aria-label="تحديث النقاط"
              className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl border border-white/15 bg-black/60 text-zinc-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={openAdjustModal}
                  className="min-h-[38px] px-3 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Coins className="w-3.5 h-3.5" />
                  <span>تعديل الرصيد</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRebuild((v) => !v)}
                  className="min-h-[38px] px-3 rounded-xl border border-white/15 bg-black/60 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>تدقيق وإعادة بناء</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Admin single-member rebuild confirmation */}
        {isAdmin && confirmRebuild && (
          <div className="rounded-xl border border-[#C9A84C]/50 bg-black/75 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <p className="font-extrabold text-white">
                تأكيد إعادة بناء ملخص نقاط {memberName} من السجل المصدري؟
              </p>
              <p className="text-zinc-400">
                سيتم إعادة احتساب الرصيد وإجمالي النقاط والمستوى من حركات السجل وتوثيق الإجراء في سجل التدقيق.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={rebuilding}
                onClick={() => setConfirmRebuild(false)}
                className="min-h-[36px] px-3 rounded-lg border border-white/15 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={rebuilding}
                onClick={() => void handleRebuildSingle()}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#C9A84C] text-black text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {rebuilding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>تأكيد وإعادة البناء</span>
              </button>
            </div>
          </div>
        )}

        {/* KPI Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-white/10 bg-black/60 p-3 space-y-1">
            <span className="text-zinc-400 flex items-center gap-1">
              <Coins className="w-3.5 h-3.5 text-[#C9A84C]" />
              الرصيد المتاح
            </span>
            <p className="text-xl sm:text-2xl font-black text-[#C9A84C] tabular-nums">
              {balance} <span className="text-xs font-bold text-zinc-400">نقطة</span>
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/60 p-3 space-y-1">
            <span className="text-zinc-400 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              نقاط هذا الشهر
            </span>
            <p className="text-xl sm:text-2xl font-black text-white tabular-nums">
              {monthlyPoints}{' '}
              <span className="text-xs font-bold text-zinc-500">/ {cfg.monthlyCap}</span>
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-zinc-900">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all"
                style={{ width: `${monthlyCapPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/60 p-3 space-y-1">
            <span className="text-zinc-400 flex items-center gap-1">
              <Award className={`w-3.5 h-3.5 ${style.accentText}`} />
              الإجمالي التراكمي
            </span>
            <p className="text-xl sm:text-2xl font-black text-white tabular-nums">
              {lifetimePoints} <span className="text-xs font-bold text-zinc-400">نقطة</span>
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/60 p-3 space-y-1">
            <span className="text-zinc-400 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-amber-400" />
              الزيارات المحتسبة
            </span>
            <p className="text-xl sm:text-2xl font-black text-white tabular-nums">
              {monthlyVisits}{' '}
              <span className="text-xs font-bold text-zinc-500">هذا الشهر · {totalVisits} كلي</span>
            </p>
          </div>
        </div>

        {/* Level Progress & Tier Milestones */}
        <div className="rounded-xl border border-white/10 bg-black/55 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-zinc-200">
              تقدّم المستوى:{' '}
              <span className={style.accentText}>{progress.currentLabelAr}</span>
              {progress.nextLevel && (
                <span className="text-zinc-400"> → {progress.nextLabelAr}</span>
              )}
            </span>
            <span className="font-extrabold text-white tabular-nums">
              {progress.nextThreshold !== null
                ? `${lifetimePoints} / ${progress.nextThreshold} (${progress.progressPct}%)`
                : `${lifetimePoints} نقطة · الحد الأعلى مكتمل`}
            </span>
          </div>

          <div
            className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-900"
            role="progressbar"
            aria-valuenow={progress.progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="نسبة التقدم للمستوى التالي"
          >
            <div
              className={`h-full rounded-full transition-all duration-500 ${style.barClass}`}
              style={{ width: `${progress.progressPct}%` }}
            />
          </div>

          {/* 4 Level Tiers strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
            {(
              [
                { key: 'bronze' as const, label: 'برونزي', min: 0 },
                { key: 'silver' as const, label: 'فضي', min: cfg.silverThreshold },
                { key: 'gold' as const, label: 'ذهبي', min: cfg.goldThreshold },
                { key: 'platinum' as const, label: 'بلاتيني', min: cfg.platinumThreshold },
              ] as const
            ).map((tier) => {
              const reached = lifetimePoints >= tier.min;
              const isCurrent = progress.currentLevel === tier.key;
              return (
                <div
                  key={tier.key}
                  className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-1 ${
                    isCurrent
                      ? 'border-[#C9A84C]/60 bg-[#C9A84C]/12 text-white'
                      : reached
                        ? 'border-emerald-800/50 bg-emerald-950/20 text-emerald-200'
                        : 'border-white/10 bg-black/40 text-zinc-500'
                  }`}
                >
                  <span className="font-bold">{tier.label}</span>
                  <span className="font-mono-num tabular-nums">{tier.min}+</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Arabic How-To-Earn Rules Guide */}
      {showGuide && (
        <section className="rounded-2xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#C9A84C]" />
              <h4 className="text-sm font-extrabold text-white">
                دليل كسب النقاط في LIFE STYLE GYM
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="text-xs font-bold text-zinc-400 hover:text-white cursor-pointer"
            >
              إخفاء
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl border border-white/10 bg-black/50 p-3 space-y-1">
              <p className="font-extrabold text-[#C9A84C]">
                +{cfg.pointsPerVisit} نقطة لكل زيارة موثقة
              </p>
              <p className="text-zinc-400 leading-relaxed">
                تُمنح عند تسجيل الانصراف عبر QR الكيوسك أو الاستقبال بشرط البقاء لمدة لا تقل عن{' '}
                <strong className="text-white">{cfg.minStayMinutes} دقيقة</strong> (بحد أقصى زيارة واحدة يومياً بتوقيت القاهرة).
              </p>
            </div>

            <div className="rounded-xl border border-white/10 bg-black/50 p-3 space-y-1">
              <p className="font-extrabold text-emerald-300">
                مكافآت الانتظام الأسبوعي والأولى
              </p>
              <p className="text-zinc-400 leading-relaxed">
                أول زيارة موثقة: <strong className="text-white">+{cfg.firstVisitBonus} نقطة</strong>.
                {' '}3+ زيارات بالأسبوع: <strong className="text-white">+{cfg.weeklyConsistency3Bonus}</strong>، و5+ زيارات:{' '}
                <strong className="text-white">+{cfg.weeklyConsistency5Bonus}</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-white/10 bg-black/50 p-3 space-y-1">
              <p className="font-extrabold text-amber-300">
                مكافآت سلاسل الالتزام (Streaks)
              </p>
              <p className="text-zinc-400 leading-relaxed">
                7 أيام: <strong className="text-white">+{cfg.streak7Bonus}</strong> · 30 يوماً:{' '}
                <strong className="text-white">+{cfg.streak30Bonus}</strong> · 60 يوماً:{' '}
                <strong className="text-white">+{cfg.streak60Bonus}</strong> · 100 يوم:{' '}
                <strong className="text-white">+{cfg.streak100Bonus}</strong>.
              </p>
            </div>

            {cfg.offPeakBonusEnabled && cfg.offPeakBonusPoints > 0 && (
              <div className="rounded-xl border border-white/10 bg-black/50 p-3 space-y-1">
                <p className="font-extrabold text-sky-300">
                  +{cfg.offPeakBonusPoints} نقطة لوقت الهدوء
                </p>
                <p className="text-zinc-400 leading-relaxed">
                  مكافأة إضافية عند الحضور بين الساعة{' '}
                  <span dir="ltr" className="font-mono-num text-white">
                    {cfg.offPeakStartHour}:00 - {cfg.offPeakEndHour}:00
                  </span>
                  .
                </p>
              </div>
            )}

            <div className="rounded-xl border border-white/10 bg-black/50 p-3 space-y-1 sm:col-span-2 lg:col-span-2">
              <p className="font-extrabold text-zinc-200">قواعد النزاهة والسقف الشهري</p>
              <p className="text-zinc-400 leading-relaxed">
                السقف الشهري للنقاط المكتسبة هو <strong className="text-white">{cfg.monthlyCap} نقطة</strong>.
                الزيارات التي تُغلق تلقائياً بسبب نسيان تسجيل الانصراف لا تمنح نقاطاً إلا بعد مراجعة واعتماد مدير النظام.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Points History Ledger */}
      <section className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900 pb-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#C9A84C]" />
            <h4 className="text-sm sm:text-base font-bold text-white">
              سجل حركات النقاط ({filteredLedger.length})
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(
              [
                { id: 'all' as const, label: 'الكل' },
                { id: 'earn' as const, label: 'الحضور والمكافآت' },
                { id: 'admin' as const, label: 'تعديلات الإدارة' },
                { id: 'redeem' as const, label: 'استبدال الجوائز' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setHistoryFilter(f.id)}
                className={`min-h-[32px] px-2.5 rounded-lg font-bold transition cursor-pointer ${
                  historyFilter === f.id
                    ? 'bg-[#C9A84C] text-black'
                    : 'border border-zinc-800 bg-black text-zinc-400 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredLedger.length === 0 ? (
          <div className="py-8 text-center space-y-1.5">
            <Coins className="w-7 h-7 text-zinc-700 mx-auto" />
            <p className="text-xs text-zinc-400">
              {ledger.length === 0
                ? 'لا توجد حركات نقاط مسجلة بعد. ابدأ بتسجيل الحضور والانصراف لاكتساب أولى نقاطك!'
                : 'لا توجد حركات مطابقة للتصفية المختارة.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-900 max-h-80 overflow-y-auto pl-1">
            {filteredLedger.map((entry) => {
              const isPositive = entry.points > 0;
              return (
                <div
                  key={entry.id}
                  className="py-3 flex flex-wrap items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-white">
                        {POINTS_LEDGER_TYPE_LABELS_AR[entry.type]}
                      </span>
                      <span className="font-mono-num text-[11px] text-zinc-500" dir="ltr">
                        {entry.createdAt
                          ? formatCairoDateTime(entry.createdAt)
                          : entry.dateKey}
                      </span>
                      {entry.pendingSync && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          معلق
                        </span>
                      )}
                    </div>
                    <p className="text-zinc-300 break-words">{entry.reason}</p>
                  </div>

                  <span
                    dir="ltr"
                    className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-black tabular-nums ${
                      isPositive
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-[#A52A2A]/20 text-red-200 border border-[#A52A2A]/40'
                    }`}
                  >
                    {isPositive ? `+${entry.points}` : entry.points}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Admin-only Manual Points Adjustment Modal */}
      {isAdmin && showAdjustModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-points-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
            <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/40 bg-[#0b0b0d] overflow-hidden shadow-2xl">
              <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
                <div>
                  <h3 id="adjust-points-title" className="text-base font-extrabold text-white">
                    تعديل رصيد النقاط يدوياً
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {memberName} · الرصيد الحالي: {balance} نقطة
                  </p>
                </div>
                <button
                  type="button"
                  disabled={adjusting}
                  onClick={() => setShowAdjustModal(false)}
                  aria-label="إغلاق"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleAdjustSubmit} className="p-5 space-y-4">
                <div className="rounded-xl border border-[#C9A84C]/25 bg-[#C9A84C]/5 p-3 text-[11px] leading-relaxed text-zinc-300">
                  يُضاف التعديل كقيد جديد غير قابل للتعديل أو الحذف في سجل النقاط مع توثيقه في سجل المراجعة.
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAdjustDirection('add')}
                    className={`min-h-[42px] rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      adjustDirection === 'add'
                        ? 'border-emerald-500/60 bg-emerald-950/50 text-emerald-300'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                    <span>إضافة نقاط (+)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustDirection('deduct')}
                    className={`min-h-[42px] rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      adjustDirection === 'deduct'
                        ? 'border-[#A52A2A] bg-[#A52A2A]/25 text-red-200'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Minus className="w-4 h-4" />
                    <span>خصم نقاط (-)</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="adj-amount" className="block text-xs font-semibold text-zinc-300">
                    عدد النقاط <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="adj-amount"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    required
                    value={adjustAmountRaw}
                    onChange={(e) => setAdjustAmountRaw(e.target.value)}
                    placeholder="مثال: 50"
                    className="w-full min-h-[44px] rounded-xl border border-zinc-800 bg-black px-3.5 text-sm text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="adj-reason" className="block text-xs font-semibold text-zinc-300">
                    السبب الإلزامي للتعديل <span className="text-[#e05252]">*</span>
                  </label>
                  <textarea
                    id="adj-reason"
                    rows={3}
                    required
                    minLength={3}
                    maxLength={300}
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    placeholder="مثال: تعويض نقاط تحدي الشهر أو تصحيح قيد سابق..."
                    className="w-full rounded-xl border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                {adjustError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                    <span>{adjustError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-900">
                  <button
                    type="button"
                    disabled={adjusting}
                    onClick={() => setShowAdjustModal(false)}
                    className="min-h-[42px] px-4 rounded-xl border border-zinc-800 text-xs font-bold text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={adjusting || adjustReason.trim().length < 3 || !adjustAmountRaw.trim()}
                    className="min-h-[42px] px-5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8ba63] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {adjusting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>اعتماد التعديل</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
