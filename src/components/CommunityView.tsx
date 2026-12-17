import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Loader2,
  Lock,
  Medal,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { UserAccount } from '../types/auth';
import type { AchievementBadge, BadgeTier, LeaderboardEntry, MemberProfile } from '../types/gym';
import { updateOwnProfilePreferences } from '../services/authService';
import {
  computeAttendanceStreak,
  listAttendanceRecords,
} from '../services/attendanceService';
import {
  computeMemberBadges,
  listMonthlyLeaderboard,
  syncOwnLeaderboardEntry,
} from '../services/communityService';
import { getCairoTodayKey } from '../utils/validation';
import { GymCrowdCard } from './GymCrowdCard';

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

export const CommunityView: React.FC<CommunityViewProps> = ({ currentUser }) => {
  const [subTab, setSubTab] = useState<'leaderboard' | 'badges'>('leaderboard');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [badges, setBadges] = useState<AchievementBadge[]>([]);
  const [streakInfo, setStreakInfo] = useState({
    currentStreakDays: 0,
    thisMonthCount: 0,
    totalValidCount: 0,
  });
  const [optedIn, setOptedIn] = useState<boolean>(currentUser.leaderboardOptIn);
  const [loading, setLoading] = useState(true);
  const [busyToggle, setBusyToggle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const monthKey = getCairoTodayKey().slice(0, 7);

  useEffect(() => {
    setOptedIn(currentUser.leaderboardOptIn);
  }, [currentUser.leaderboardOptIn]);

  const loadCommunity = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lbRes, attRes, memberSnap] = await Promise.all([
        listMonthlyLeaderboard(monthKey),
        listAttendanceRecords(currentUser, { maxItems: 120 }).catch(() => ({
          items: [],
          fromCache: false,
        })),
        getDoc(doc(db, 'members', currentUser.uid)).catch(() => null),
      ]);

      const ownAttendance = attRes.items.filter((r) => r.memberId === currentUser.uid);
      const streak = computeAttendanceStreak(ownAttendance);
      const memberAttendanceCount =
        memberSnap && memberSnap.exists()
          ? (memberSnap.data() as MemberProfile).attendanceCount || 0
          : 0;
      const computedBadges = computeMemberBadges(ownAttendance, streak, memberAttendanceCount);

      setStreakInfo({
        currentStreakDays: streak.currentStreakDays,
        thisMonthCount: streak.thisMonthCount,
        totalValidCount: Math.max(streak.totalValidCount, memberAttendanceCount),
      });
      setBadges(computedBadges);

      // Keep opted-in user's own leaderboard row fresh automatically
      if (currentUser.leaderboardOptIn) {
        const earnedCount = computedBadges.filter((b) => b.earned).length;
        try {
          await syncOwnLeaderboardEntry(currentUser, {
            optedIn: true,
            monthlyCheckIns: streak.thisMonthCount,
            currentStreakDays: streak.currentStreakDays,
            totalCheckIns: Math.max(streak.totalValidCount, memberAttendanceCount),
            badgesCount: earnedCount,
          });
          const refreshed = await listMonthlyLeaderboard(monthKey);
          setEntries(refreshed.entries);
        } catch {
          setEntries(lbRes.entries);
        }
      } else {
        setEntries(lbRes.entries);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات لوحة المتصدرين والشارات.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, monthKey]);

  useEffect(() => {
    void loadCommunity();
  }, [loadCommunity]);

  const handleToggleOptIn = async () => {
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
      });
      setOptedIn(nextVal);
      setToast(
        nextVal
          ? 'تم انضمامك إلى لوحة المتصدرين الشهرية بنجاح! واصل التمرين.'
          : 'تم إخفاء اسمك من لوحة المتصدرين الشهرية فوراً.'
      );
      const refreshed = await listMonthlyLeaderboard(monthKey);
      setEntries(refreshed.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث تفضيل الخصوصية.');
    } finally {
      setBusyToggle(false);
    }
  };

  const earnedBadgesCount = useMemo(() => badges.filter((b) => b.earned).length, [badges]);
  const myRank = useMemo(() => {
    const idx = entries.findIndex((e) => e.memberId === currentUser.uid);
    return idx >= 0 ? idx + 1 : null;
  }, [entries, currentUser.uid]);

  const topThree = entries.slice(0, 3);
  const restEntries = entries.slice(3);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-zinc-900">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#C9A84C]">
            التحفيز والانضباط · شهر {monthKey}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            الشارات، المتصدرون، وازدحام الصالة
          </h1>
          <p className="text-sm text-zinc-400">
            تابع حالة الصالة الآن قبل حضورك، واجمع شارات الالتزام، وشارك اختيارياً في تحدي الشهر مع أبطال النادي.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCommunity()}
          disabled={loading}
          className="min-h-[44px] px-4 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-xs font-semibold text-zinc-300 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 self-start md:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث البيانات</span>
        </button>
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

      {/* Sub-navigation Tabs */}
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
          <span>لوحة المتصدرين الشهرية ({entries.length})</span>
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
          <span>شاراتي وإنجازاتي ({earnedBadgesCount}/{badges.length || 14})</span>
        </button>
      </div>

      {/* TAB 1: OPT-IN MONTHLY LEADERBOARD */}
      {subTab === 'leaderboard' && (
        <div className="space-y-5">
          {/* Privacy-First Opt-in Control Card */}
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#C9A84C]/10 border border-[#C9A84C]/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-[#C9A84C]" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-extrabold text-white">
                    خصوصيتك أولاً — المشاركة اختيارية بالكامل
                  </h2>
                  {myRank && optedIn && (
                    <span className="px-2 py-0.5 rounded bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-[11px] font-bold text-[#C9A84C]">
                      ترتيبك الحالي: #{myRank}
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  يظهر فقط الاسم الأول أو اللقب والصورة الشخصية وعدد أيام الحضور وسلسلة الالتزام والشارات — لا يتم عرض اسمك الكامل أو رقم هاتفك أو بيانات اشتراكك أبداً.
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
              <span>
                {optedIn ? 'إخفاء اسمي من اللوحة' : 'انضم للوحة المتصدرين الآن'}
              </span>
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-40 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse"
                />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 sm:p-10 text-center space-y-3">
              <Trophy className="w-10 h-10 text-[#C9A84C]/60 mx-auto" />
              <h3 className="text-base font-extrabold text-white">
                لا يوجد مشاركون في لوحة المتصدرين هذا الشهر بعد
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto">
                فعّل خيار «انضم للوحة المتصدرين الآن» بالأعلى لتكون أول بطل يظهر على المنصة هذا الشهر!
              </p>
            </div>
          ) : (
            <>
              {/* Top 3 Podium Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {topThree.map((entry, idx) => {
                  const rank = idx + 1;
                  const isMe = entry.memberId === currentUser.uid;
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

                      <div className="space-y-0.5">
                        <p className="text-base font-extrabold text-white">
                          {entry.displayName}{' '}
                          {isMe && <span className="text-xs text-[#C9A84C]">(أنت)</span>}
                        </p>
                        <p className="text-xs text-zinc-400 tabular-nums">
                          {entry.badgesCount} شارة مكتسبة · إجمالي {entry.totalCheckIns} زيارة
                        </p>
                      </div>

                      <div className="w-full pt-3 border-t border-zinc-800/70 grid grid-cols-2 gap-2">
                        <div className="rounded-lg bg-black/70 p-2">
                          <p className="text-[10px] text-zinc-500">حضور الشهر</p>
                          <p className="text-lg font-extrabold text-[#C9A84C] tabular-nums">
                            {entry.monthlyCheckIns}
                          </p>
                        </div>
                        <div className="rounded-lg bg-black/70 p-2">
                          <p className="text-[10px] text-zinc-500">سلسلة متتالية</p>
                          <p className="text-lg font-extrabold text-white tabular-nums inline-flex items-center gap-1">
                            <Flame className="w-4 h-4 text-amber-400" />
                            <span>{entry.currentStreakDays}</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Remaining Ranked List */}
              {restEntries.length > 0 && (
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] divide-y divide-zinc-900">
                  {restEntries.map((entry, idx) => {
                    const rank = idx + 4;
                    const isMe = entry.memberId === currentUser.uid;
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
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-white truncate">
                              {entry.displayName}{' '}
                              {isMe && <span className="text-xs text-[#C9A84C]">(أنت)</span>}
                            </p>
                            <p className="text-[11px] text-zinc-500 tabular-nums">
                              {entry.badgesCount} شارة · إجمالي {entry.totalCheckIns} زيارة
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-4 text-xs shrink-0 tabular-nums">
                          <div className="text-center">
                            <p className="text-[10px] text-zinc-500">هذا الشهر</p>
                            <p className="font-extrabold text-[#C9A84C]">{entry.monthlyCheckIns}</p>
                          </div>
                          <div className="text-center">
                            <p className="text-[10px] text-zinc-500">السلسلة</p>
                            <p className="font-bold text-white inline-flex items-center gap-0.5">
                              <Flame className="w-3.5 h-3.5 text-amber-400" />
                              <span>{entry.currentStreakDays}</span>
                            </p>
                          </div>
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
    </div>
  );
};
