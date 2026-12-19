import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  Calendar,
  CheckCircle2,
  Coins,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Gift,
  Loader2,
  Lock,
  Medal,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import {
  POINTS_LEVEL_LABELS_AR,
  POINTS_VALIDATION_LIMITS,
  type AchievementBadge,
  type BadgeTier,
  type HallOfFameSummary,
  type LeaderboardMonthlySummary,
  type LeaderboardRankItem,
  type MemberPointsSummary,
  type MemberProfile,
  type PointsLevel,
  type PointsSettings,
} from '../types/gym';
import { updateOwnProfilePreferences } from '../services/authService';
import {
  computeAttendanceStreak,
  listAttendanceRecords,
} from '../services/attendanceService';
import {
  buildLeaderboardAggregatesFromData,
  clampMonthlyGoalVisits,
  computeMemberBadges,
  computeMonthlyConsistencyPct,
  DEFAULT_MONTHLY_GOAL_VISITS,
  getHallOfFameSummary,
  getLeaderboardDisplayName,
  getMonthlyLeaderboardSummary,
  getOwnLeaderboardEntry,
  listAvailableLeaderboardMonths,
  listMonthlyLeaderboard,
  refreshMonthlyLeaderboardAndHallOfFame,
  syncOwnLeaderboardEntry,
  updateMonthlyLeaderboardPrizes,
  type LeaderboardBoardType,
} from '../services/communityService';
import { getMemberPointsSummary, getPointsSettings } from '../services/pointsService';
import { getCairoTodayKey } from '../utils/validation';
import { GymCrowdCard } from './GymCrowdCard';
import { getLevelVisualStyle } from './MemberPointsPanel';

interface CommunityViewProps {
  currentUser: UserAccount;
}

const TIER_STYLES: Record<BadgeTier, { border: string; icon: string; tag: string; label: string }> = {
  bronze: {
    border: 'border-amber-800/50 bg-amber-950/15',
    icon: 'text-amber-400',
    tag: 'text-amber-300 bg-amber-950/60 border-amber-800/50',
    label: 'برونزية',
  },
  silver: {
    border: 'border-zinc-600/50 bg-zinc-900/40',
    icon: 'text-zinc-200',
    tag: 'text-zinc-200 bg-zinc-800/70 border-zinc-700',
    label: 'فضية',
  },
  gold: {
    border: 'border-[#C9A84C]/60 bg-[#C9A84C]/10',
    icon: 'text-[#C9A84C]',
    tag: 'text-[#C9A84C] bg-[#C9A84C]/15 border-[#C9A84C]/40',
    label: 'ذهبية',
  },
  crimson: {
    border: 'border-[#A52A2A]/70 bg-[#A52A2A]/15',
    icon: 'text-[#e05252]',
    tag: 'text-red-200 bg-[#A52A2A]/30 border-[#A52A2A]/60',
    label: 'أسطورية',
  },
};

const GOAL_PRESETS: Array<{ visits: number; label: string }> = [
  { visits: 8, label: '8 زيارات / شهر (يومان أسبوعياً)' },
  { visits: 12, label: '12 زيارة / شهر (3 أيام أسبوعياً)' },
  { visits: 16, label: '16 زيارة / شهر (4 أيام أسبوعياً)' },
  { visits: 20, label: '20 زيارة / شهر (5 أيام أسبوعياً)' },
  { visits: 24, label: '24 زيارة / شهر (6 أيام أسبوعياً)' },
  { visits: 28, label: '28 زيارة / شهر (التزام يومي)' },
];

const BOARD_TABS: Array<{
  id: LeaderboardBoardType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'mostPoints', label: 'الأكثر نقاطاً', icon: Coins },
  { id: 'mostVisits', label: 'الأكثر حضوراً', icon: Flame },
  { id: 'bestConsistency', label: 'الأكثر التزاماً (%)', icon: Target },
  { id: 'hallOfFame', label: 'لوحة الشرف الدائمة', icon: Crown },
];

interface NormalizedDisplayRow {
  memberId: string;
  displayName: string;
  photoUrl: string;
  level: PointsLevel;
  primaryText: string;
  primaryUnit: string;
  secondaryText: string;
  rawValue: number;
}

export const CommunityView: React.FC<CommunityViewProps> = ({ currentUser }) => {
  const currentMonthKey = getCairoTodayKey().slice(0, 7);

  const [subTab, setSubTab] = useState<'leaderboard' | 'badges'>('leaderboard');
  const [boardType, setBoardType] = useState<LeaderboardBoardType>('mostPoints');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(currentMonthKey);
  const [availableMonths, setAvailableMonths] = useState<string[]>([currentMonthKey]);

  const [monthlySummary, setMonthlySummary] = useState<LeaderboardMonthlySummary | null>(null);
  const [hallOfFame, setHallOfFame] = useState<HallOfFameSummary | null>(null);
  const [isFallbackPreview, setIsFallbackPreview] = useState(false);

  const [pointsSettings, setPointsSettings] = useState<PointsSettings | null>(null);
  const [ownSummary, setOwnSummary] = useState<MemberPointsSummary | null>(null);
  const [monthlyGoalVisits, setMonthlyGoalVisits] = useState<number>(DEFAULT_MONTHLY_GOAL_VISITS);

  const [badges, setBadges] = useState<AchievementBadge[]>([]);
  const [streakInfo, setStreakInfo] = useState({
    currentStreakDays: 0,
    thisMonthCount: 0,
    totalValidCount: 0,
  });

  const [optedIn, setOptedIn] = useState<boolean>(currentUser.leaderboardOptIn);
  const [loading, setLoading] = useState(true);
  const [busyToggle, setBusyToggle] = useState(false);
  const [busyGoal, setBusyGoal] = useState(false);
  const [busyRefreshBoard, setBusyRefreshBoard] = useState(false);

  const [showPrizeModal, setShowPrizeModal] = useState(false);
  const [prizeTop1, setPrizeTop1] = useState('');
  const [prizeTop2, setPrizeTop2] = useState('');
  const [prizeTop3, setPrizeTop3] = useState('');
  const [busySavePrizes, setBusySavePrizes] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const canManageBoards = currentUser.role === 'admin' || currentUser.role === 'staff';
  const isCurrentMonth = selectedMonthKey === currentMonthKey;

  useEffect(() => {
    setOptedIn(currentUser.leaderboardOptIn);
  }, [currentUser.leaderboardOptIn]);

  const loadCommunity = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsFallbackPreview(false);
    try {
      const myMemberId = getMemberIdForUser(currentUser);
      const [
        monthsList,
        monthlyRes,
        hofRes,
        cfgRes,
        attRes,
        memberSnap,
        ownPtsRes,
        ownEntry,
      ] = await Promise.all([
        listAvailableLeaderboardMonths(12),
        getMonthlyLeaderboardSummary(selectedMonthKey),
        getHallOfFameSummary(),
        getPointsSettings().catch(() => null),
        listAttendanceRecords(currentUser, { maxItems: 120 }).catch(() => ({
          items: [],
          fromCache: false,
        })),
        getDoc(doc(db, 'members', myMemberId)).catch(() => null),
        getMemberPointsSummary(currentUser, myMemberId).catch(() => ({
          summary: null,
          fromCache: false,
        })),
        getOwnLeaderboardEntry(myMemberId),
      ]);

      setAvailableMonths(monthsList);
      setPointsSettings(cfgRes);
      setOwnSummary(ownPtsRes.summary);

      const resolvedGoal = clampMonthlyGoalVisits(ownEntry?.monthlyGoalVisits);
      setMonthlyGoalVisits(resolvedGoal);

      const ownAttendance = attRes.items.filter((r) => r.memberId === myMemberId);
      const streak = computeAttendanceStreak(ownAttendance);
      const memberAttendanceCount =
        memberSnap && memberSnap.exists()
          ? (memberSnap.data() as MemberProfile).attendanceCount || 0
          : 0;
      const totalValid = Math.max(streak.totalValidCount, memberAttendanceCount);
      const computedBadges = computeMemberBadges(ownAttendance, streak, memberAttendanceCount);

      setStreakInfo({
        currentStreakDays: streak.currentStreakDays,
        thisMonthCount: streak.thisMonthCount,
        totalValidCount: totalValid,
      });
      setBadges(computedBadges);

      // Sync opted-in user's own leaderboard entry cleanly (never exceeds memberPointsSummary)
      const earnedCount = computedBadges.filter((b) => b.earned).length;
      if (currentUser.leaderboardOptIn) {
        try {
          await syncOwnLeaderboardEntry(currentUser, {
            optedIn: true,
            monthlyCheckIns: streak.thisMonthCount,
            currentStreakDays: streak.currentStreakDays,
            totalCheckIns: totalValid,
            badgesCount: earnedCount,
            monthlyGoalVisits: resolvedGoal,
          });
        } catch {
          // Non-blocking
        }
      }

      let nextMonthly = monthlyRes.summary;
      let nextHof = hofRes.summary;

      // If current month's pre-aggregated summary does not exist yet:
      // - Admin/Staff auto-publishes it once cleanly.
      // - Trainee/Coach gets a lightweight fallback preview from opted-in entries (0 ledger reads).
      if (isCurrentMonth && !nextMonthly) {
        if (canManageBoards) {
          try {
            const published = await refreshMonthlyLeaderboardAndHallOfFame(
              currentUser,
              currentMonthKey
            );
            nextMonthly = published.monthly;
            nextHof = published.hallOfFame;
          } catch {
            // Fall through to preview if offline/transient
          }
        }
        if (!nextMonthly) {
          try {
            const fallbackEntries = await listMonthlyLeaderboard(currentMonthKey);
            const built = buildLeaderboardAggregatesFromData(
              fallbackEntries.entries,
              currentMonthKey,
              cfgRes
            );
            nextMonthly = {
              ...built.monthly,
              updatedAt: null,
              updatedBy: '',
            };
            if (!nextHof) {
              nextHof = {
                leaders: built.hallOfFameLeaders,
                updatedAt: null,
                updatedBy: '',
              };
            }
            setIsFallbackPreview(true);
          } catch {
            // Ignore fallback error; show empty state
          }
        }
      }

      setMonthlySummary(nextMonthly);
      setHallOfFame(nextHof);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات لوحة المتصدرين والشارات.');
    } finally {
      setLoading(false);
    }
  }, [canManageBoards, currentMonthKey, currentUser, isCurrentMonth, selectedMonthKey]);

  useEffect(() => {
    void loadCommunity();
  }, [loadCommunity]);

  const handleToggleOptIn = async () => {
    if (busyToggle) return;
    setBusyToggle(true);
    setError(null);
    setToast(null);
    const nextVal = !optedIn;
    try {
      await updateOwnProfilePreferences(currentUser, { leaderboardOptIn: nextVal });
      const earnedCount = badges.filter((b) => b.earned).length;
      await syncOwnLeaderboardEntry(currentUser, {
        optedIn: nextVal,
        monthlyCheckIns: streakInfo.thisMonthCount,
        currentStreakDays: streakInfo.currentStreakDays,
        totalCheckIns: streakInfo.totalValidCount,
        badgesCount: earnedCount,
        monthlyGoalVisits,
      });
      setOptedIn(nextVal);

      if (canManageBoards) {
        const refreshed = await refreshMonthlyLeaderboardAndHallOfFame(
          currentUser,
          currentMonthKey
        );
        setMonthlySummary(refreshed.monthly);
        setHallOfFame(refreshed.hallOfFame);
      }

      setToast(
        nextVal
          ? 'تم انضمامك إلى لوحات المتصدرين بنجاح! يظهر اسمك الأول أو لقبك فقط.'
          : 'تم إخفاء اسمك من لوحات المتصدرين فوراً حفاظاً على خصوصيتك.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث تفضيل الخصوصية.');
    } finally {
      setBusyToggle(false);
    }
  };

  const handleGoalChange = async (nextGoalRaw: number) => {
    const nextGoal = clampMonthlyGoalVisits(nextGoalRaw);
    setMonthlyGoalVisits(nextGoal);
    if (busyGoal) return;
    setBusyGoal(true);
    setError(null);
    setToast(null);
    try {
      const earnedCount = badges.filter((b) => b.earned).length;
      await syncOwnLeaderboardEntry(currentUser, {
        optedIn,
        monthlyCheckIns: streakInfo.thisMonthCount,
        currentStreakDays: streakInfo.currentStreakDays,
        totalCheckIns: streakInfo.totalValidCount,
        badgesCount: earnedCount,
        monthlyGoalVisits: nextGoal,
      });
      if (canManageBoards && optedIn) {
        const refreshed = await refreshMonthlyLeaderboardAndHallOfFame(
          currentUser,
          currentMonthKey
        );
        setMonthlySummary(refreshed.monthly);
        setHallOfFame(refreshed.hallOfFame);
      }
      setToast(`تم تحديث خطتك الشهرية إلى ${nextGoal} زيارة — تُحسب نسبة الالتزام بناءً عليها.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ خطة الحضور الشهرية.');
    } finally {
      setBusyGoal(false);
    }
  };

  const handleAdminRefreshBoards = async () => {
    if (!canManageBoards || busyRefreshBoard) return;
    setBusyRefreshBoard(true);
    setError(null);
    setToast(null);
    try {
      const res = await refreshMonthlyLeaderboardAndHallOfFame(
        currentUser,
        selectedMonthKey
      );
      setMonthlySummary(res.monthly);
      if (selectedMonthKey === currentMonthKey) {
        setHallOfFame(res.hallOfFame);
      }
      setIsFallbackPreview(false);
      setToast(`تم تحديث ونشر التصنيف المجمّع لشهر ${selectedMonthKey} بنجاح.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث اللوحات المجمّعة.');
    } finally {
      setBusyRefreshBoard(false);
    }
  };

  const openPrizesModal = () => {
    setPrizeTop1(monthlySummary?.prizeTop1 ?? pointsSettings?.top1Prize ?? '');
    setPrizeTop2(monthlySummary?.prizeTop2 ?? pointsSettings?.top2Prize ?? '');
    setPrizeTop3(monthlySummary?.prizeTop3 ?? pointsSettings?.top3Prize ?? '');
    setShowPrizeModal(true);
  };

  const handleSaveMonthPrizes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageBoards || busySavePrizes) return;
    setBusySavePrizes(true);
    setError(null);
    setToast(null);
    try {
      const res = await updateMonthlyLeaderboardPrizes(currentUser, selectedMonthKey, {
        prizeTop1,
        prizeTop2,
        prizeTop3,
      });
      setMonthlySummary(res.monthly);
      setShowPrizeModal(false);
      setToast(`تم حفظ جوائز المراكز الثلاثة الأولى لشهر ${selectedMonthKey}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ جوائز الشهر.');
    } finally {
      setBusySavePrizes(false);
    }
  };

  const earnedBadgesCount = useMemo(() => badges.filter((b) => b.earned).length, [badges]);

  const myMemberId = getMemberIdForUser(currentUser);

  // Active board rows (excluding self immediately if opted out!)
  const activeRows: NormalizedDisplayRow[] = useMemo(() => {
    const excludeSelfIfOptedOut = <T extends { memberId: string }>(arr: T[]): T[] =>
      optedIn ? arr : arr.filter((item) => item.memberId !== myMemberId);

    if (boardType === 'hallOfFame') {
      const leaders = excludeSelfIfOptedOut(hallOfFame?.leaders ?? []);
      return leaders.map((l) => ({
        memberId: l.memberId,
        displayName: l.displayName,
        photoUrl: l.photoUrl,
        level: l.level,
        primaryText: `${l.lifetimePoints}`,
        primaryUnit: 'نقطة إجمالية',
        secondaryText: `${l.totalCheckIns} زيارة · سلسلة ${l.currentStreakDays} يوم`,
        rawValue: l.lifetimePoints,
      }));
    }

    if (!monthlySummary) return [];

    if (boardType === 'mostPoints') {
      const list: LeaderboardRankItem[] = excludeSelfIfOptedOut(monthlySummary.mostPoints);
      return list.map((item) => ({
        memberId: item.memberId,
        displayName: item.displayName,
        photoUrl: item.photoUrl,
        level: item.level,
        primaryText: `${item.value}`,
        primaryUnit: 'نقطة',
        secondaryText: `${item.secondaryValue} زيارة هذا الشهر`,
        rawValue: item.value,
      }));
    }

    if (boardType === 'mostVisits') {
      const list: LeaderboardRankItem[] = excludeSelfIfOptedOut(monthlySummary.mostVisits);
      return list.map((item) => ({
        memberId: item.memberId,
        displayName: item.displayName,
        photoUrl: item.photoUrl,
        level: item.level,
        primaryText: `${item.value}`,
        primaryUnit: 'زيارة',
        secondaryText: `سلسلة ${item.secondaryValue} يوم`,
        rawValue: item.value,
      }));
    }

    const list: LeaderboardRankItem[] = excludeSelfIfOptedOut(monthlySummary.bestConsistency);
    return list.map((item) => ({
      memberId: item.memberId,
      displayName: item.displayName,
      photoUrl: item.photoUrl,
      level: item.level,
      primaryText: `${item.value}%`,
      primaryUnit: 'التزام',
      secondaryText: `الهدف الشهري: ${item.secondaryValue} زيارة`,
      rawValue: item.value,
    }));
  }, [boardType, myMemberId, hallOfFame, monthlySummary, optedIn]);

  // Member's own personal stats & rank (always visible to themselves)
  const myMonthlyPoints =
    ownSummary && ownSummary.monthKey === currentMonthKey ? ownSummary.monthlyPoints : 0;
  const myLifetimePoints = ownSummary?.lifetimePoints ?? 0;
  const myLevel: PointsLevel = ownSummary?.level ?? 'bronze';
  const myConsistencyPct = computeMonthlyConsistencyPct(
    streakInfo.thisMonthCount,
    monthlyGoalVisits
  );

  const myRank = useMemo(() => {
    const idx = activeRows.findIndex((r) => r.memberId === myMemberId);
    return idx >= 0 ? idx + 1 : null;
  }, [activeRows, myMemberId]);

  const myBoardMetric = useMemo(() => {
    if (boardType === 'mostPoints') {
      return {
        label: 'نقاطك هذا الشهر',
        valueText: `${myMonthlyPoints} نقطة`,
        scoreNum: myMonthlyPoints,
      };
    }
    if (boardType === 'mostVisits') {
      return {
        label: 'زياراتك هذا الشهر',
        valueText: `${streakInfo.thisMonthCount} زيارة`,
        scoreNum: streakInfo.thisMonthCount,
      };
    }
    if (boardType === 'bestConsistency') {
      return {
        label: 'نسبة التزامك الشهرية',
        valueText: `${myConsistencyPct}% (${streakInfo.thisMonthCount}/${monthlyGoalVisits})`,
        scoreNum: myConsistencyPct,
      };
    }
    return {
      label: 'نقاطك الإجمالية',
      valueText: `${myLifetimePoints} نقطة`,
      scoreNum: myLifetimePoints,
    };
  }, [
    boardType,
    monthlyGoalVisits,
    myConsistencyPct,
    myLifetimePoints,
    myMonthlyPoints,
    streakInfo.thisMonthCount,
  ]);

  const topThree = activeRows.slice(0, 3);
  const restRows = activeRows.slice(3);

  const displayPrizes = {
    p1: monthlySummary?.prizeTop1 ?? pointsSettings?.top1Prize ?? '',
    p2: monthlySummary?.prizeTop2 ?? pointsSettings?.top2Prize ?? '',
    p3: monthlySummary?.prizeTop3 ?? pointsSettings?.top3Prize ?? '',
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C9A84C]">
            التحفيز والانضباط · شهر {selectedMonthKey}
            {isCurrentMonth ? ' (الحالي)' : ' (أرشيف شهري)'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            الشارات، لوحات المتصدرين، وازدحام الصالة
          </h1>
          <p className="text-sm text-zinc-400">
            نافس اختيارياً في ثلاث لوحات شهرية عادلة أو في لوحة الشرف الدائمة، وتابع حالة الصالة وشاراتك.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 min-h-[44px] text-xs text-zinc-300">
            <Calendar className="w-4 h-4 text-[#C9A84C] shrink-0" />
            <span className="sr-only">اختر الشهر</span>
            <select
              value={selectedMonthKey}
              onChange={(e) => setSelectedMonthKey(e.target.value)}
              className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
            >
              {availableMonths.map((mk) => (
                <option key={mk} value={mk} className="bg-zinc-950 text-white">
                  {mk === currentMonthKey ? `${mk} (الحالي)` : mk}
                </option>
              ))}
            </select>
          </label>

          {canManageBoards && (
            <>
              <button
                type="button"
                onClick={openPrizesModal}
                className="min-h-[44px] px-3.5 rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Gift className="w-4 h-4" />
                <span>جوائز الشهر</span>
              </button>

              <button
                type="button"
                disabled={busyRefreshBoard}
                onClick={() => void handleAdminRefreshBoards()}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#C9A84C] text-xs font-extrabold text-black hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {busyRefreshBoard ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trophy className="w-4 h-4" />
                )}
                <span>نشر وتحديث التصنيف</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void loadCommunity()}
            disabled={loading}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Live Gym Crowd Now */}
      <GymCrowdCard currentUser={currentUser} />

      {toast && (
        <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-3.5 flex items-center justify-between gap-3 text-sm text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toast}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs text-emerald-300 hover:text-white cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-sm text-red-200">
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Primary Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('leaderboard')}
          className={`min-h-[44px] px-4 rounded-lg text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'leaderboard'
              ? 'bg-[#C9A84C] text-black'
              : 'border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white'
          }`}
        >
          <Trophy className="w-4 h-4" />
          <span>
            لوحات المتصدرين
            {monthlySummary ? ` (${monthlySummary.totalOptedInCount})` : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('badges')}
          className={`min-h-[44px] px-4 rounded-lg text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'badges'
              ? 'bg-[#C9A84C] text-black'
              : 'border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white'
          }`}
        >
          <Award className="w-4 h-4" />
          <span>
            شاراتي وإنجازاتي ({earnedBadgesCount}/{badges.length || 14})
          </span>
        </button>
      </div>

      {/* TAB 1: OPT-IN MULTI-BOARD LEADERBOARDS & HALL OF FAME */}
      {subTab === 'leaderboard' && (
        <div className="space-y-5">
          {/* Privacy + Personal Consistency Plan Control Card */}
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#C9A84C]/10 border border-[#C9A84C]/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-[#C9A84C]" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-extrabold text-white">
                    خصوصيتك أولاً — المشاركة اختيارية بالاسم الأول فقط
                  </h2>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    يظهر فقط اسمك الأول أو لقبك ({getLeaderboardDisplayName(currentUser.fullName, currentUser.username)}) والصورة ومستوى الولاء — بدون رقم الهاتف أو البريد أو بيانات الاشتراك.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={busyToggle}
                onClick={() => void handleToggleOptIn()}
                className={`min-h-[44px] px-4 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-2 shrink-0 transition-colors cursor-pointer ${
                  optedIn
                    ? 'border border-zinc-700 bg-black text-zinc-200 hover:border-[#A52A2A] hover:text-[#e05252]'
                    : 'bg-[#C9A84C] text-black hover:bg-[#d8ba63]'
                }`}
              >
                {busyToggle ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : optedIn ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
                <span>{optedIn ? 'إخفاء اسمي من اللوحات' : 'انضم للوحات المتصدرين'}</span>
              </button>
            </div>

            {/* Personal Monthly Goal & Always-Visible Rank Strip */}
            <div className="pt-3.5 border-t border-zinc-900 grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-center">
              <div className="rounded-lg border border-zinc-800/80 bg-black/70 p-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-bold text-[#C9A84C]">
                    هدفك المخطط لهذا الشهر (لوحة الالتزام)
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    اختر عدد أيام تمرينك المخططة لتتنافس بعدل حسب نسبة التنفيذ %
                  </p>
                </div>
                <select
                  value={monthlyGoalVisits}
                  disabled={busyGoal}
                  onChange={(e) => void handleGoalChange(Number(e.target.value))}
                  aria-label="الهدف الشهري للحضور"
                  className="min-h-[38px] rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs font-bold text-white focus:border-[#C9A84C] focus:outline-none cursor-pointer"
                >
                  {GOAL_PRESETS.map((p) => (
                    <option key={p.visits} value={p.visits}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[11px] text-zinc-300">
                    {myBoardMetric.label} ({BOARD_TABS.find((t) => t.id === boardType)?.label})
                  </p>
                  <p className="text-base font-black text-white tabular-nums">
                    {myBoardMetric.valueText}
                    <span className="mr-2 text-[11px] font-bold text-[#C9A84C]">
                      · {POINTS_LEVEL_LABELS_AR[myLevel]}
                    </span>
                  </p>
                </div>
                <div className="text-left">
                  <span className="inline-block rounded-lg border border-[#C9A84C]/50 bg-black/80 px-2.5 py-1 text-xs font-extrabold text-[#C9A84C] tabular-nums">
                    {!optedIn
                      ? 'الخصوصية مفعّلة (مخفي)'
                      : !isCurrentMonth && boardType !== 'hallOfFame'
                        ? myRank
                          ? `ترتيبك آنذاك: #${myRank}`
                          : `ترتيبك غير مسجّل في ${selectedMonthKey}`
                        : myRank
                          ? `ترتيبك الآن: #${myRank}`
                          : myBoardMetric.scoreNum === 0
                            ? 'لم تدخل التصنيف بعد'
                            : 'خارج أول 50 مركزاً'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 4 Board Switcher Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-zinc-900 bg-[#0b0b0d] p-1.5">
            {BOARD_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = boardType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBoardType(tab.id)}
                  className={`min-h-[42px] px-3.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-[#C9A84C] text-black'
                      : 'text-zinc-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Monthly Top-3 Prizes Banner (Monthly boards only) */}
          {boardType !== 'hallOfFame' &&
            (displayPrizes.p1 || displayPrizes.p2 || displayPrizes.p3) && (
              <div className="rounded-xl border border-[#C9A84C]/30 bg-gradient-to-l from-[#C9A84C]/10 via-[#0b0b0d] to-[#0b0b0d] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-[#C9A84C]">
                    <Gift className="w-4 h-4" />
                    <span>جوائز أوائل شهر {selectedMonthKey}</span>
                  </div>
                  {canManageBoards && (
                    <button
                      type="button"
                      onClick={openPrizesModal}
                      className="text-[11px] font-bold text-[#C9A84C] hover:underline cursor-pointer"
                    >
                      تعديل جوائز هذا الشهر ←
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg border border-[#C9A84C]/40 bg-black/70 p-2.5">
                    <p className="text-[10px] font-bold text-[#C9A84C]">المركز الأول #1</p>
                    <p className="mt-0.5 font-bold text-white">{displayPrizes.p1 || '—'}</p>
                  </div>
                  <div className="rounded-lg border border-zinc-700/70 bg-black/70 p-2.5">
                    <p className="text-[10px] font-bold text-zinc-300">المركز الثاني #2</p>
                    <p className="mt-0.5 font-bold text-white">{displayPrizes.p2 || '—'}</p>
                  </div>
                  <div className="rounded-lg border border-amber-800/60 bg-black/70 p-2.5">
                    <p className="text-[10px] font-bold text-amber-400">المركز الثالث #3</p>
                    <p className="mt-0.5 font-bold text-white">{displayPrizes.p3 || '—'}</p>
                  </div>
                </div>
              </div>
            )}

          {boardType === 'bestConsistency' && (
            <div className="rounded-lg border border-zinc-800 bg-[#0b0b0d] px-4 py-2.5 text-xs text-zinc-300">
              تُحسب لوحة <strong className="text-[#C9A84C]">الأكثر التزاماً (%)</strong> بقسمة زياراتك الفعلية في الشهر على هدفك المخطط (حد أقصى 100%)، حتى يتنافس أصحاب 2–3 حصص أسبوعياً بعدل مع أصحاب الحضور اليومي.
            </div>
          )}

          {isFallbackPreview && (
            <div className="rounded-lg border border-amber-700/50 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-200">
              معاينة حية مبدئية من المشاركين — سيتم تثبيت اللوحة الشهرية المجمّعة فور تحديثها من الاستقبال أو الإدارة.
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-44 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse"
                />
              ))}
            </div>
          ) : activeRows.length === 0 ? (
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 sm:p-10 text-center space-y-3">
              <Trophy className="w-10 h-10 text-[#C9A84C]/60 mx-auto" />
              <h3 className="text-base font-extrabold text-white">
                {boardType === 'hallOfFame'
                  ? 'لوحة الشرف الدائمة بانتظار أول الأبطال'
                  : `لا توجد نتائج منشورة في هذه اللوحة لشهر ${selectedMonthKey} بعد`}
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto">
                {isCurrentMonth
                  ? 'انضم للوحة المتصدرين وأتمّ زيارات موثقة داخل النادي لتظهر في التصنيف!'
                  : 'لم يتم أرشفة تصنيف مجمّع لهذا الشهر، أو لا يوجد مشاركون مسجلون فيه.'}
              </p>
            </div>
          ) : (
            <>
              {/* Top 3 Podium Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {topThree.map((entry, idx) => {
                  const rank = idx + 1;
                  const isMe = entry.memberId === myMemberId;
                  const lvlStyle = getLevelVisualStyle(entry.level);
                  const accent =
                    rank === 1
                      ? 'border-[#C9A84C] bg-gradient-to-b from-[#C9A84C]/15 to-[#0b0b0d]'
                      : rank === 2
                        ? 'border-zinc-500/70 bg-gradient-to-b from-zinc-700/15 to-[#0b0b0d]'
                        : 'border-amber-700/60 bg-gradient-to-b from-amber-800/15 to-[#0b0b0d]';
                  const rankColor =
                    rank === 1
                      ? 'text-[#C9A84C]'
                      : rank === 2
                        ? 'text-zinc-200'
                        : 'text-amber-400';

                  return (
                    <div
                      key={entry.memberId}
                      className={`rounded-2xl border p-5 flex flex-col items-center text-center space-y-3 ${accent}`}
                    >
                      <div className="flex items-center gap-1.5">
                        {rank === 1 ? (
                          <Crown className={`w-5 h-5 ${rankColor}`} />
                        ) : (
                          <Medal className={`w-5 h-5 ${rankColor}`} />
                        )}
                        <span className={`text-sm font-extrabold ${rankColor}`}>
                          المركز #{rank}
                        </span>
                      </div>

                      {entry.photoUrl ? (
                        <img
                          src={entry.photoUrl}
                          alt={entry.displayName}
                          referrerPolicy="no-referrer"
                          className="w-16 h-16 rounded-full object-cover border-2 border-[#C9A84C]/60"
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-full bg-zinc-900 border-2 border-[#C9A84C]/50 flex items-center justify-center text-xl font-extrabold text-[#C9A84C]">
                          {entry.displayName.slice(0, 1)}
                        </div>
                      )}

                      <div className="space-y-1">
                        <p className="text-base font-extrabold text-white">
                          {entry.displayName}{' '}
                          {isMe && <span className="text-xs text-[#C9A84C]">(أنت)</span>}
                        </p>
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-bold ${lvlStyle.badgeClass}`}
                        >
                          المستوى {POINTS_LEVEL_LABELS_AR[entry.level]}
                        </span>
                      </div>

                      <div className="w-full pt-3 border-t border-zinc-800/70 space-y-1.5">
                        <div className="rounded-lg bg-black/70 p-2.5">
                          <p className="text-2xl font-black text-[#C9A84C] tabular-nums">
                            {entry.primaryText}{' '}
                            <span className="text-xs font-bold text-zinc-300">
                              {entry.primaryUnit}
                            </span>
                          </p>
                          <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                            {entry.secondaryText}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Remaining Ranked List (#4..#50) */}
              {restRows.length > 0 && (
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] divide-y divide-zinc-900">
                  {restRows.map((entry, idx) => {
                    const rank = idx + 4;
                    const isMe = entry.memberId === myMemberId;
                    const lvlStyle = getLevelVisualStyle(entry.level);
                    return (
                      <div
                        key={entry.memberId}
                        className={`p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 ${
                          isMe ? 'bg-[#C9A84C]/10' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-8 text-center text-sm font-extrabold text-zinc-400 tabular-nums shrink-0">
                            #{rank}
                          </span>
                          {entry.photoUrl ? (
                            <img
                              src={entry.photoUrl}
                              alt={entry.displayName}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-full object-cover border border-zinc-800 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs font-bold text-[#C9A84C] shrink-0">
                              {entry.displayName.slice(0, 1)}
                            </div>
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-bold text-white truncate">
                                {entry.displayName}{' '}
                                {isMe && <span className="text-xs text-[#C9A84C]">(أنت)</span>}
                              </p>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${lvlStyle.badgeClass}`}
                              >
                                {POINTS_LEVEL_LABELS_AR[entry.level]}
                              </span>
                            </div>
                            <p className="text-[11px] text-zinc-500 tabular-nums">
                              {entry.secondaryText}
                            </p>
                          </div>
                        </div>

                        <div className="text-left shrink-0 tabular-nums">
                          <p className="text-base font-extrabold text-[#C9A84C]">
                            {entry.primaryText}
                          </p>
                          <p className="text-[10px] text-zinc-500">{entry.primaryUnit}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: STREAKS & ACHIEVEMENT BADGES */}
      {subTab === 'badges' && (
        <div className="space-y-5">
          {/* Personal Streak KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
              <p className="text-xs text-zinc-400">سلسلة الالتزام الحالية</p>
              <p className="text-2xl sm:text-3xl font-extrabold text-[#C9A84C] tabular-nums inline-flex items-center gap-1.5">
                <Flame className="w-6 h-6 text-amber-400" />
                <span>{streakInfo.currentStreakDays}</span>
                <span className="text-xs font-semibold text-zinc-400">يوم</span>
              </p>
            </div>
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
              <p className="text-xs text-zinc-400">حضور هذا الشهر</p>
              <p className="text-2xl sm:text-3xl font-extrabold text-white tabular-nums">
                {streakInfo.thisMonthCount}
              </p>
            </div>
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
              <p className="text-xs text-zinc-400">إجمالي الزيارات</p>
              <p className="text-2xl sm:text-3xl font-extrabold text-white tabular-nums">
                {streakInfo.totalValidCount}
              </p>
            </div>
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
              <p className="text-xs text-zinc-400">الشارات المكتسبة</p>
              <p className="text-2xl sm:text-3xl font-extrabold text-emerald-400 tabular-nums">
                {earnedBadgesCount} / {badges.length}
              </p>
            </div>
          </div>

          {/* Badges Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3.5">
            {badges.map((badge) => {
              const tier = TIER_STYLES[badge.tier];
              return (
                <div
                  key={badge.id}
                  className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    badge.earned
                      ? tier.border
                      : 'border-zinc-900 bg-[#0b0b0d]/80 opacity-80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          badge.earned
                            ? 'bg-black/70 border border-zinc-800'
                            : 'bg-zinc-950 border border-zinc-900'
                        }`}
                      >
                        {badge.earned ? (
                          <Sparkles className={`w-5 h-5 ${tier.icon}`} />
                        ) : (
                          <Lock className="w-4 h-4 text-zinc-600" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-white truncate">
                          {badge.titleAr}
                        </h3>
                        <span
                          className={`inline-block mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-bold ${tier.tag}`}
                        >
                          شارة {tier.label}
                        </span>
                      </div>
                    </div>

                    {badge.earned && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                  </div>

                  <p className="text-xs text-zinc-400 leading-relaxed">{badge.descriptionAr}</p>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className={badge.earned ? 'text-emerald-400 font-bold' : 'text-zinc-500'}>
                        {badge.earned ? 'مكتسبة!' : 'التقدم الحالي'}
                      </span>
                      <span className="text-zinc-300 font-semibold">{badge.progressLabel}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          badge.earned ? 'bg-[#C9A84C]' : 'bg-zinc-600'
                        }`}
                        style={{ width: `${badge.progressPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Admin / Staff Per-Month Prizes Modal */}
      {showPrizeModal && canManageBoards && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`جوائز شهر ${selectedMonthKey}`}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/40 bg-[#0b0b0d] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-900 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-white">
                  تحديد جوائز شهر {selectedMonthKey}
                </h2>
                <p className="text-xs text-zinc-400">
                  تظهر جوائز المراكز الثلاثة الأولى في لوحات الشهر المحدّد فقط.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrizeModal(false)}
                aria-label="إغلاق النافذة"
                className="w-9 h-9 rounded-lg border border-zinc-800 flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveMonthPrizes(e)} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#C9A84C]">
                  جائزة المركز الأول (#1)
                </label>
                <input
                  type="text"
                  maxLength={POINTS_VALIDATION_LIMITS.prizeMax}
                  value={prizeTop1}
                  onChange={(e) => setPrizeTop1(e.target.value)}
                  placeholder="مثال: اشتراك شهر مجاني"
                  className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-zinc-300">
                  جائزة المركز الثاني (#2)
                </label>
                <input
                  type="text"
                  maxLength={POINTS_VALIDATION_LIMITS.prizeMax}
                  value={prizeTop2}
                  onChange={(e) => setPrizeTop2(e.target.value)}
                  placeholder="مثال: خصم 50% على التجديد القادم"
                  className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-amber-400">
                  جائزة المركز الثالث (#3)
                </label>
                <input
                  type="text"
                  maxLength={POINTS_VALIDATION_LIMITS.prizeMax}
                  value={prizeTop3}
                  onChange={(e) => setPrizeTop3(e.target.value)}
                  placeholder="مثال: حصتان تدريبيتان مجانيتان"
                  className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPrizeModal(false)}
                  className="min-h-[42px] px-4 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busySavePrizes}
                  className="min-h-[42px] px-4 rounded-lg bg-[#C9A84C] text-xs font-extrabold text-black hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busySavePrizes && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>حفظ الجوائز</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
