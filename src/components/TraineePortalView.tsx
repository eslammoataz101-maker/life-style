import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  Crown,
  Dumbbell,
  Flame,
  Gift,
  HelpCircle,
  Home,
  Loader2,
  LogOut,
  MapPin,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Scale,
  Ticket,
  Trophy,
  UserCircle,
  Video,
} from 'lucide-react';
import { getMemberIdForUser, type SystemSettings, type UserAccount } from '../types/auth';
import {
  BOOKING_STATUS_LABELS_AR,
  PAYMENT_METHOD_LABELS_AR,
  POINTS_LEVEL_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type ClassBooking,
  type InstallmentRecord,
  type LeaderboardMonthlySummary,
  type MemberPointsSummary,
  type PointsSettings,
  type VoucherRecord,
} from '../types/gym';
import {
  loadTraineePortalData,
  type TraineePortalSnapshot,
} from '../services/attendanceService';
import {
  computeMemberBadges,
  getMonthlyLeaderboardSummary,
} from '../services/communityService';
import {
  getMemberPointsSummary,
  getNextLevelProgress,
  getPointsSettings,
  resolvePointsSettings,
} from '../services/pointsService';
import {
  ensureExpiringVoucherNotificationsForTrainee,
  isVoucherExpiringSoon,
  listVouchers,
} from '../services/rewardsService';
import { formatTime12Ar } from '../services/scheduleService';
import { diffDaysBetweenKeys } from '../services/subscriptionsService';
import type { PrintableReceiptData } from '../utils/financeExport';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import { AnnouncementsBanner } from './AnnouncementsBanner';
import { GymCrowdCard } from './GymCrowdCard';
import { MemberPointsPanel, getLevelVisualStyle } from './MemberPointsPanel';
import { getSubscriptionStatusColor } from './MemberProfileView';
import { PersonalQrCard } from './PersonalQrCard';
import { QrScannerCard } from './QrScannerCard';
import { ReceiptModal } from './ReceiptModal';
import type { Phase1Tab } from './RoleOverviewView';
import { ScheduleView } from './ScheduleView';
import { TraineeAttendanceCalendar } from './TraineeAttendanceCalendar';
import { TraineeProgressTab } from './TraineeProgressTab';
import { TraineeWorkoutPlanTab } from './TraineeWorkoutPlanTab';

interface TraineePortalViewProps {
  userProfile: UserAccount;
  settings: SystemSettings | null;
  onNavigate: (tab: Phase1Tab) => void;
}

type PortalSubTab =
  | 'home'
  | 'points'
  | 'subscription'
  | 'attendance'
  | 'schedule'
  | 'plan'
  | 'progress';

const PORTAL_TABS: Array<{
  id: PortalSubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'الرئيسية', icon: Home },
  { id: 'points', label: 'نقاطي والمستوى', icon: Coins },
  { id: 'subscription', label: 'اشتراكي ومدفوعاتي', icon: CreditCard },
  { id: 'attendance', label: 'حضوري والتقويم', icon: Calendar },
  { id: 'schedule', label: 'جدول الحصص', icon: CalendarDays },
  { id: 'plan', label: 'خطتي والتمارين', icon: ClipboardList },
  { id: 'progress', label: 'تقدمي والقياسات', icon: Scale },
];

const INSTALLMENT_STATUS_AR: Record<InstallmentRecord['status'], string> = {
  pending: 'مستحق',
  partial: 'مدفوع جزئياً',
  paid: 'مسدّد',
  cancelled: 'ملغي',
};

export const TraineePortalView: React.FC<TraineePortalViewProps> = ({
  userProfile,
  settings,
  onNavigate,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<PortalSubTab>('home');
  const [data, setData] = useState<TraineePortalSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [showPersonalQr, setShowPersonalQr] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [receiptData, setReceiptData] = useState<PrintableReceiptData | null>(null);
  const [pointsSummary, setPointsSummary] = useState<MemberPointsSummary | null>(null);
  const [pointsSettings, setPointsSettings] = useState<PointsSettings | null>(null);
  const [monthlyBoard, setMonthlyBoard] = useState<LeaderboardMonthlySummary | null>(null);
  const [activeVouchers, setActiveVouchers] = useState<VoucherRecord[]>([]);
  const [pointsGuideDefault, setPointsGuideDefault] = useState(false);

  const gymName = settings?.gymName || 'لايف ستايل جيم';

  const myMemberId = getMemberIdForUser(userProfile);

  const fetchPortal = useCallback(async () => {
    setLoading(true);
    setError(null);
    const monthKeyNow = getCairoTodayKey().slice(0, 7);
    try {
      const [snapshot, sumRes, cfgRes, boardRes, vouchersRes] = await Promise.all([
        loadTraineePortalData(userProfile),
        getMemberPointsSummary(userProfile, myMemberId).catch(() => ({
          summary: null,
          fromCache: false,
        })),
        getPointsSettings().catch(() => null),
        getMonthlyLeaderboardSummary(monthKeyNow).catch(() => ({
          summary: null,
          fromCache: false,
        })),
        listVouchers(userProfile, {
          memberId: myMemberId,
          status: 'active',
          maxItems: 20,
        }).catch(() => [] as VoucherRecord[]),
      ]);
      setData(snapshot);
      setPointsSummary(sumRes.summary);
      setPointsSettings(cfgRes);
      setMonthlyBoard(boardRes.summary);
      setActiveVouchers(vouchersRes);
      if (vouchersRes.length > 0) {
        void ensureExpiringVoucherNotificationsForTrainee(userProfile, vouchersRes).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بوابة المتدرب.');
    } finally {
      setLoading(false);
    }
  }, [userProfile, myMemberId]);

  useEffect(() => {
    void fetchPortal();
  }, [fetchPortal]);

  const todayKey = getCairoTodayKey();
  const sub = data?.activeSubscription ?? null;
  const member = data?.member ?? null;
  const liveStatus = data?.liveStatus ?? 'none';
  const daysLeft = sub ? Math.max(0, diffDaysBetweenKeys(todayKey, sub.endDate)) : 0;
  const remainingSessions =
    sub && sub.type === 'sessions'
      ? Math.max(0, sub.totalSessions - sub.usedSessions)
      : member?.remainingSessions ?? 0;
  const isInsideNow = Boolean(data?.openVisit && data.openVisit.status === 'open');

  const resolvedSportsText = useMemo(() => {
    if (sub?.sportNames && sub.sportNames.length > 0) {
      return sub.sportNames.join(' · ');
    }
    if (member?.sportIds && member.sportIds.length > 0 && data?.sports) {
      const map = new Map(data.sports.map((s) => [s.id, s.name]));
      const names = member.sportIds.map((id) => map.get(id)).filter(Boolean);
      if (names.length > 0) return names.join(' · ');
    }
    return 'الجيم العام';
  }, [sub?.sportNames, member?.sportIds, data?.sports]);

  const remainingBalanceEgp = sub
    ? Math.max(0, sub.remainingAmountEgp)
    : member?.totalDebtEgp ?? 0;

  const dueInstallmentsCount = useMemo(
    () =>
      (data?.installments ?? []).filter(
        (i) => i.status === 'pending' || i.status === 'partial'
      ).length,
    [data?.installments]
  );

  const todayBookingByClassId = useMemo(() => {
    const map = new Map<string, ClassBooking>();
    (data?.upcomingBookings ?? []).forEach((b) => {
      if (b.sessionDate === todayKey) {
        map.set(b.classId, b);
      }
    });
    return map;
  }, [data?.upcomingBookings, todayKey]);

  const resolvedPointsCfg = useMemo(
    () => resolvePointsSettings(pointsSettings),
    [pointsSettings]
  );
  const homeLifetimePoints = pointsSummary?.lifetimePoints ?? 0;
  const homePointsBalance = pointsSummary?.balance ?? 0;
  const homeMonthlyPoints =
    pointsSummary && pointsSummary.monthKey === todayKey.slice(0, 7)
      ? pointsSummary.monthlyPoints
      : 0;
  const homeLevelProgress = useMemo(
    () => getNextLevelProgress(homeLifetimePoints, resolvedPointsCfg),
    [homeLifetimePoints, resolvedPointsCfg]
  );
  const homeLevelStyle = getLevelVisualStyle(homeLevelProgress.currentLevel);

  const homeMonthlyRankLabel = useMemo(() => {
    if (!userProfile.leaderboardOptIn) {
      return 'مخفي (خصوصية)';
    }
    if (!monthlyBoard) {
      return 'بانتظار النشر';
    }
    const ptsIdx = monthlyBoard.mostPoints.findIndex((i) => i.memberId === myMemberId);
    if (ptsIdx >= 0) return `#${ptsIdx + 1} (نقاط)`;
    const visitsIdx = monthlyBoard.mostVisits.findIndex((i) => i.memberId === myMemberId);
    if (visitsIdx >= 0) return `#${visitsIdx + 1} (حضور)`;
    return homeMonthlyPoints > 0 ? 'خارج أول 50' : '—';
  }, [homeMonthlyPoints, monthlyBoard, userProfile.leaderboardOptIn, myMemberId]);

  const usableVouchers = useMemo(
    () => activeVouchers.filter((v) => v.expiresAt >= todayKey),
    [activeVouchers, todayKey]
  );

  const expiringSoonVouchers = useMemo(
    () => usableVouchers.filter((v) => isVoucherExpiringSoon(v, todayKey) !== null),
    [usableVouchers, todayKey]
  );

  const badgesStats = useMemo(() => {
    if (!data) return { earnedCount: 0, totalCount: 14 };
    const badges = computeMemberBadges(
      data.attendanceHistory,
      data.streak,
      member?.attendanceCount ?? 0
    );
    return {
      earnedCount: badges.filter((b) => b.earned).length,
      totalCount: badges.length || 14,
    };
  }, [data, member?.attendanceCount]);

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-xl bg-zinc-900 shrink-0" />
          <div className="space-y-2 flex-1">
            <div className="h-3 w-28 rounded bg-zinc-900" />
            <div className="h-6 w-48 rounded bg-zinc-900" />
          </div>
        </div>
        <div className="h-14 w-full rounded-xl bg-zinc-900" />
        <div className="h-36 w-full rounded-xl bg-[#0b0b0d] border border-zinc-800/80" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-[#0b0b0d] border border-zinc-800/80" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Clean Greeting & Big Check-In / Check-Out Primary CTA */}
      <header className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {userProfile.photoUrl ? (
              <img
                src={userProfile.photoUrl}
                alt={userProfile.fullName}
                referrerPolicy="no-referrer"
                className="h-12 w-12 shrink-0 rounded-xl object-cover border border-zinc-800"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-lg font-bold text-[#C9A84C]">
                {userProfile.fullName.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-medium text-zinc-400 truncate">{gymName}</p>
              <h1 className="truncate text-lg sm:text-2xl font-bold text-white leading-tight">
                أهلاً، {userProfile.fullName}
              </h1>
              {(isInsideNow || data?.checkedInToday) && (
                <p
                  className={`inline-flex items-center gap-1 text-xs font-semibold ${
                    isInsideNow ? 'text-sky-300' : 'text-emerald-400'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{isInsideNow ? 'متواجد الآن داخل الصالة' : 'تم تسجيل حضورك اليوم'}</span>
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void fetchPortal()}
            aria-label="تحديث البيانات"
            title="تحديث البيانات"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-zinc-800/80 bg-[#0b0b0d] text-zinc-300 hover:border-zinc-700 hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setShowScanner((v) => !v);
              if (!showScanner) setShowPersonalQr(false);
            }}
            className={`inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-colors active:scale-[0.99] cursor-pointer ${
              isInsideNow
                ? 'bg-sky-400 text-black hover:bg-sky-300'
                : 'bg-[#C9A84C] text-black hover:bg-[#d8ba63]'
            }`}
          >
            {isInsideNow ? <LogOut className="h-5 w-5 shrink-0" /> : <QrCode className="h-5 w-5 shrink-0" />}
            <span>
              {showScanner
                ? 'إخفاء الماسح'
                : isInsideNow
                  ? 'تسجيل انصراف'
                  : 'تسجيل حضور'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowPersonalQr((v) => !v);
              if (!showPersonalQr) setShowScanner(false);
            }}
            className={`inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showPersonalQr
                ? 'border-[#C9A84C]/60 bg-[#C9A84C]/12 text-[#C9A84C]'
                : 'border-zinc-800/80 bg-[#0b0b0d] text-zinc-200 hover:border-zinc-700 hover:text-white'
            }`}
          >
            <QrCode className="h-4 w-4 shrink-0" />
            <span>بطاقتي</span>
          </button>
        </div>
      </header>

      {/* Clean Underline Sub-Navigation */}
      <nav
        aria-label="أقسام بوابة المتدرب"
        className="flex items-center gap-1 overflow-x-auto border-b border-zinc-800/80"
      >
        {PORTAL_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative inline-flex min-h-[44px] items-center gap-1.5 px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive ? 'text-[#C9A84C]' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
              {tab.id === 'subscription' && dueInstallmentsCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                  {dueInstallmentsCount}
                </span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 inset-x-1 h-[2px] rounded-t-full bg-[#C9A84C]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#A52A2A]/60 bg-[#A52A2A]/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {/* Inline QR Scanner when toggled */}
      {showScanner && (
        <QrScannerCard
          trainee={userProfile}
          settings={settings}
          openVisit={data?.openVisit ?? null}
          checkedInToday={Boolean(data?.checkedInToday)}
          onCheckedIn={(_rec, warning) => {
            setToast(
              warning
                ? `تم تسجيل حضورك بنجاح. ${warning}`
                : 'تم تسجيل حضورك بنجاح! تمرين موفق.'
            );
            setShowScanner(false);
            void fetchPortal();
          }}
          onCheckedOut={(pointsAwarded) => {
            if (pointsAwarded && pointsAwarded.awardedTotal > 0) {
              const lvlText = pointsAwarded.leveledUp
                ? ` · ترقية إلى المستوى ${POINTS_LEVEL_LABELS_AR[pointsAwarded.newLevel]}!`
                : '';
              setToast(
                `تم تسجيل انصرافك بنجاح! +${pointsAwarded.awardedTotal} نقطة مكتسبة (رصيدك: ${pointsAwarded.newBalance} نقطة${lvlText})`
              );
            } else {
              setToast('تم تسجيل انصرافك وإغلاق زيارتك بنجاح!');
            }
            setShowScanner(false);
            void fetchPortal();
          }}
        />
      )}

      {/* Inline Personal Rotating QR Card for Reception when toggled */}
      {showPersonalQr && <PersonalQrCard trainee={userProfile} compact />}

      {/* ================= TAB: HOME ================= */}
      {activeSubTab === 'home' && (
        <div className="space-y-6">
          {/* Targeted Announcements (auto-hides when empty) */}
          <AnnouncementsBanner
            currentUser={userProfile}
            memberSportIds={member?.sportIds}
            onNavigate={onNavigate}
          />

          {/* Alerts (only when debt due or voucher expiring) */}
          {(remainingBalanceEgp > 0 || expiringSoonVouchers.length > 0) && (
            <div className="space-y-2.5">
              {remainingBalanceEgp > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab('subscription')}
                  className="w-full text-right flex items-center justify-between gap-3 rounded-xl border border-[#A52A2A]/50 bg-[#A52A2A]/10 px-4 py-3 text-sm text-red-100 hover:bg-[#A52A2A]/15 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#e05252]" />
                    <span className="leading-snug">
                      رصيد متبقٍ على اشتراكك:{' '}
                      <strong className="font-bold tabular-nums">{formatEGP(remainingBalanceEgp)}</strong>
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-zinc-200 shrink-0">التفاصيل ←</span>
                </button>
              )}

              {expiringSoonVouchers.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('rewards')}
                  className="w-full text-right flex items-center justify-between gap-3 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-4 py-3 text-sm text-zinc-100 hover:bg-[#C9A84C]/15 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Ticket className="h-4 w-4 shrink-0 text-[#C9A84C]" />
                    <span className="leading-snug truncate">
                      لديك {expiringSoonVouchers.length} قسيمة توشك على الانتهاء ({expiringSoonVouchers[0].rewardName})
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-[#C9A84C] shrink-0">قسائمي ←</span>
                </button>
              )}
            </div>
          )}

          {/* Subscription Card */}
          <section className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800/60 pb-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs text-zinc-400">اشتراكي الحالي</p>
                <h2 className="text-base sm:text-lg font-bold text-white leading-snug">
                  {sub ? sub.planName : 'لا يوجد اشتراك نشط حالياً'}
                </h2>
                <p className="text-xs text-zinc-400">{resolvedSportsText}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className={`text-xs font-bold ${getSubscriptionStatusColor(liveStatus)}`}>
                  {SUBSCRIPTION_STATUS_LABELS_AR[liveStatus]}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('subscription')}
                  className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer whitespace-nowrap"
                >
                  الفواتير ←
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="space-y-0.5">
                <p className="text-xs text-zinc-400">المتبقي</p>
                <p className="text-sm font-bold text-white tabular-nums">
                  {sub
                    ? sub.type === 'sessions'
                      ? `${remainingSessions} / ${sub.totalSessions} حصة`
                      : `${daysLeft} يوم`
                    : '—'}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs text-zinc-400">تاريخ الانتهاء</p>
                <p className="text-sm font-bold text-white font-mono-num" dir="ltr">
                  {sub ? sub.endDate : '—'}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs text-zinc-400">الرصيد المتبقي</p>
                <p
                  className={`text-sm font-bold tabular-nums ${
                    remainingBalanceEgp > 0 ? 'text-[#e05252]' : 'text-emerald-400'
                  }`}
                >
                  {remainingBalanceEgp > 0 ? formatEGP(remainingBalanceEgp) : 'مسدّد'}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs text-zinc-400">المدرب</p>
                <p className="text-sm font-bold text-white truncate">
                  {member?.assignedCoachName || 'غير معيّن'}
                </p>
              </div>
            </div>
          </section>

          {/* Points & Level Card */}
          <section className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-900">
                  <Crown className={`h-5 w-5 ${homeLevelStyle.accentText}`} />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <h2 className="text-sm font-bold text-white leading-snug">
                    نقاطي · {homeLevelProgress.currentLabelAr}
                  </h2>
                  <p className="text-xs text-zinc-400 tabular-nums">
                    الرصيد: <strong className="text-zinc-100">{homePointsBalance}</strong>
                    {' · '}هذا الشهر: {homeMonthlyPoints}/{resolvedPointsCfg.monthlyCap}
                    {' · '}الترتيب: {homeMonthlyRankLabel}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPointsGuideDefault(false);
                  setActiveSubTab('points');
                }}
                className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer whitespace-nowrap"
              >
                سجل النقاط ←
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                <span>
                  {homeLevelProgress.nextLevel
                    ? `متبقي ${homeLevelProgress.remainingPoints} نقطة للوصول إلى ${homeLevelProgress.nextLabelAr}`
                    : 'وصلت لأعلى مستوى ولاء'}
                </span>
                <span className="font-semibold tabular-nums text-zinc-200">
                  {homeLevelProgress.nextThreshold !== null
                    ? `${homeLifetimePoints} / ${homeLevelProgress.nextThreshold}`
                    : `${homeLifetimePoints} نقطة`}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${homeLevelStyle.barClass}`}
                  style={{ width: `${homeLevelProgress.progressPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('rewards')}
                className="min-h-[38px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-semibold text-zinc-200 hover:border-zinc-700 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Gift className="h-3.5 w-3.5 text-zinc-400" />
                <span>المكافآت{usableVouchers.length > 0 ? ` (${usableVouchers.length})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('community')}
                className="min-h-[38px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-semibold text-zinc-200 hover:border-zinc-700 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trophy className="h-3.5 w-3.5 text-zinc-400" />
                <span>المتصدرون</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPointsGuideDefault(true);
                  setActiveSubTab('points');
                }}
                className="min-h-[38px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-semibold text-zinc-200 hover:border-zinc-700 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <HelpCircle className="h-3.5 w-3.5 text-zinc-400" />
                <span>كيف أكسب؟</span>
              </button>
            </div>
          </section>

          {/* Today's Classes (hidden when empty) */}
          {data?.todayClasses && data.todayClasses.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Clock className="h-4 w-4 text-zinc-400 shrink-0" />
                  <span>حصص اليوم</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('schedule')}
                  className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer"
                >
                  الجدول ←
                </button>
              </div>

              <div className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] divide-y divide-zinc-800/60 overflow-hidden">
                {data.todayClasses.map((cls) => {
                  const myBooking = todayBookingByClassId.get(cls.id);
                  const seatsLeft = Math.max(0, cls.capacity - cls.bookedCount);
                  return (
                    <div
                      key={cls.id}
                      className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between p-4"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-semibold text-white">
                          {cls.title}
                          {cls.sportName && (
                            <span className="text-xs font-normal text-zinc-400"> · {cls.sportName}</span>
                          )}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                          <span>
                            {formatTime12Ar(cls.startTime)} — {formatTime12Ar(cls.endTime)}
                          </span>
                          {cls.coachName && <span>كابتن {cls.coachName}</span>}
                          {cls.room && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 text-zinc-500" />
                              {cls.room}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        {myBooking ? (
                          <span
                            className={`text-xs font-semibold ${
                              myBooking.status === 'waitlisted'
                                ? 'text-[#C9A84C]'
                                : 'text-emerald-400'
                            }`}
                          >
                            {BOOKING_STATUS_LABELS_AR[myBooking.status]}
                          </span>
                        ) : (
                          <span className="text-xs text-zinc-400 tabular-nums">
                            {seatsLeft > 0 ? `متاح ${seatsLeft}` : 'قائمة انتظار'}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveSubTab('schedule')}
                          className="min-h-[36px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-semibold text-zinc-100 hover:border-zinc-700 cursor-pointer"
                        >
                          {myBooking ? 'إدارة' : 'احجز'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Compact Stats Row */}
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => setActiveSubTab('attendance')}
              className="text-right rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 hover:border-zinc-700 transition-colors cursor-pointer space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>سلسلة الانتظام</span>
                <Flame className="h-4 w-4 text-zinc-500" />
              </div>
              <p className="text-xl font-bold text-white tabular-nums">
                {data?.streak.currentStreakDays ?? 0}{' '}
                <span className="text-xs font-normal text-zinc-400">يوم</span>
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('progress')}
              className="text-right rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 hover:border-zinc-700 transition-colors cursor-pointer space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>آخر وزن</span>
                <Scale className="h-4 w-4 text-zinc-500" />
              </div>
              <p className="text-xl font-bold text-white tabular-nums">
                {member && member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('community')}
              className="text-right rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 hover:border-zinc-700 transition-colors cursor-pointer space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>شاراتي</span>
                <Award className="h-4 w-4 text-zinc-500" />
              </div>
              <p className="text-xl font-bold text-white tabular-nums">
                {badgesStats.earnedCount} / {badgesStats.totalCount}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('exercises')}
              className="text-right rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 hover:border-zinc-700 transition-colors cursor-pointer space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>خطط التمرين</span>
                <Video className="h-4 w-4 text-zinc-500" />
              </div>
              <p className="text-xl font-bold text-white tabular-nums">
                {data?.workoutPlans.length ?? 0}
              </p>
            </button>
          </section>

          {/* Workout Plan & Upcoming Bookings (each hidden when empty) */}
          {((data?.workoutPlans && data.workoutPlans.length > 0) ||
            (data?.upcomingBookings && data.upcomingBookings.length > 0)) && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {data?.workoutPlans && data.workoutPlans.length > 0 && (
                <section className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-white">خطتي الحالية</h2>
                    <button
                      type="button"
                      onClick={() => setActiveSubTab('plan')}
                      className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer"
                    >
                      عرض ←
                    </button>
                  </div>
                  <div className="space-y-2">
                    {data.workoutPlans.slice(0, 2).map((plan) => {
                      const done = (data.todayCompletions[plan.id] ?? []).length;
                      return (
                        <div
                          key={plan.id}
                          className="rounded-lg bg-black/60 border border-zinc-800/60 p-3 space-y-0.5"
                        >
                          <p className="text-sm font-semibold text-white">{plan.title}</p>
                          <p className="text-xs text-zinc-400">
                            كابتن {plan.coachName}
                            {plan.exercises.length > 0 &&
                              ` · أنجزت اليوم ${done}/${plan.exercises.length}`}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {data?.upcomingBookings && data.upcomingBookings.length > 0 && (
                <section className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-white">حجوزاتي القادمة</h2>
                    <button
                      type="button"
                      onClick={() => setActiveSubTab('schedule')}
                      className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer"
                    >
                      الجدول ←
                    </button>
                  </div>
                  <div className="divide-y divide-zinc-800/60">
                    {data.upcomingBookings.slice(0, 4).map((b) => (
                      <div
                        key={b.id}
                        className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-white">{b.classTitle}</p>
                          <p className="text-xs text-zinc-400 font-mono-num" dir="ltr">
                            {b.sessionDate}
                          </p>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            b.status === 'booked' || b.status === 'attended'
                              ? 'text-emerald-400'
                              : 'text-[#C9A84C]'
                          }`}
                        >
                          {BOOKING_STATUS_LABELS_AR[b.status]}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* Live Gym Crowd */}
          <GymCrowdCard currentUser={userProfile} compact />
        </div>
      )}

      {/* ================= TAB: POINTS, LEVELS & HISTORY ================= */}
      {activeSubTab === 'points' && (
        <MemberPointsPanel
          viewer={userProfile}
          memberId={myMemberId}
          memberName={member?.fullName || userProfile.fullName}
          defaultShowGuide={pointsGuideDefault}
          onPointsUpdated={() => void fetchPortal()}
        />
      )}

      {/* ================= TAB: SUBSCRIPTION & PAYMENTS ================= */}
      {activeSubTab === 'subscription' && (
        <div className="space-y-5">
          {/* Active Subscription Card */}
          <section className="rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Ticket className="h-5 w-5 text-[#C9A84C]" />
                <h2 className="text-sm sm:text-base font-extrabold text-white">
                  تفاصيل الاشتراك الحالي
                </h2>
              </div>
              <span className={`text-xs font-extrabold ${getSubscriptionStatusColor(liveStatus)}`}>
                {SUBSCRIPTION_STATUS_LABELS_AR[liveStatus]}
              </span>
            </div>

            {sub ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                <div>
                  <p className="text-zinc-500">الباقة</p>
                  <p className="mt-1 font-extrabold text-white">{sub.planName}</p>
                </div>
                <div>
                  <p className="text-zinc-500">النشاط</p>
                  <p className="mt-1 font-bold text-[#C9A84C]">{resolvedSportsText}</p>
                </div>
                <div>
                  <p className="text-zinc-500">من — إلى</p>
                  <p className="mt-1 font-mono-num text-white" dir="ltr">
                    {sub.startDate} → {sub.endDate}
                  </p>
                </div>
                <div>
                  <p className="text-zinc-500">
                    {sub.type === 'sessions' ? 'الحصص المتبقية' : 'الأيام المتبقية'}
                  </p>
                  <p className="mt-1 font-extrabold text-white tabular-nums">
                    {sub.type === 'sessions'
                      ? `${remainingSessions} / ${sub.totalSessions} حصة`
                      : `${daysLeft} يوم`}
                  </p>
                </div>
                <div>
                  <p className="text-zinc-500">المدفوع / الإجمالي</p>
                  <p className="mt-1 font-extrabold text-emerald-400 tabular-nums">
                    {formatEGP(sub.paidAmountEgp)} / {formatEGP(sub.finalPriceEgp)}
                  </p>
                </div>
                <div>
                  <p className="text-zinc-500">الرصيد المتبقي</p>
                  <p
                    className={`mt-1 font-extrabold tabular-nums ${
                      sub.remainingAmountEgp > 0 ? 'text-[#e05252]' : 'text-emerald-400'
                    }`}
                  >
                    {formatEGP(sub.remainingAmountEgp)}
                  </p>
                </div>
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-zinc-400">
                لا يوجد اشتراك نشط مسجّل حالياً. تواصل مع الاستقبال لتفعيل اشتراكك.
              </p>
            )}
          </section>

          {/* Installments Due / Paid */}
          <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-[#C9A84C]" />
                <h2 className="text-sm sm:text-base font-extrabold text-white">
                  الأقساط المستحقة والمدفوعة ({data?.installments.length ?? 0})
                </h2>
              </div>
            </div>

            {data?.installments && data.installments.length > 0 ? (
              <>
                <div className="space-y-2.5 lg:hidden">
                  {data.installments.map((inst) => {
                    const remaining = Math.max(0, inst.amountEgp - inst.paidAmountEgp);
                    const isOverdue =
                      (inst.status === 'pending' || inst.status === 'partial') &&
                      inst.dueDate < todayKey;
                    return (
                      <div
                        key={inst.id}
                        className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                          isOverdue
                            ? 'border-red-500/35 bg-red-950/15'
                            : 'border-white/10 bg-black/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">
                            قسط #{inst.installmentNumber} ·{' '}
                            <span className="font-mono-num text-[#C9A84C]" dir="ltr">
                              {inst.dueDate}
                            </span>
                          </span>
                          <span
                            className={`font-bold ${
                              inst.status === 'paid'
                                ? 'text-emerald-400'
                                : isOverdue
                                  ? 'text-red-400'
                                  : 'text-amber-300'
                            }`}
                          >
                            {isOverdue ? 'متأخر السداد' : INSTALLMENT_STATUS_AR[inst.status]}
                          </span>
                        </div>
                        <p className="text-zinc-300 tabular-nums">
                          القيمة: {formatEGP(inst.amountEgp)} · المدفوع:{' '}
                          {formatEGP(inst.paidAmountEgp)}
                          {remaining > 0 && ` · المتبقي: ${formatEGP(remaining)}`}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead>
                      <tr className="border-b border-zinc-900 text-zinc-400">
                        <th className="py-2.5 px-3 font-semibold">القسط</th>
                        <th className="py-2.5 px-3 font-semibold">تاريخ الاستحقاق</th>
                        <th className="py-2.5 px-3 font-semibold">القيمة</th>
                        <th className="py-2.5 px-3 font-semibold">المدفوع</th>
                        <th className="py-2.5 px-3 font-semibold">المتبقي</th>
                        <th className="py-2.5 px-3 font-semibold">الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-900">
                      {data.installments.map((inst) => {
                        const remaining = Math.max(0, inst.amountEgp - inst.paidAmountEgp);
                        const isOverdue =
                          (inst.status === 'pending' || inst.status === 'partial') &&
                          inst.dueDate < todayKey;
                        return (
                          <tr key={inst.id} className="hover:bg-white/[0.02]">
                            <td className="py-3 px-3 font-bold text-white">
                              قسط #{inst.installmentNumber}
                            </td>
                            <td className="py-3 px-3 font-mono-num text-[#C9A84C]" dir="ltr">
                              {inst.dueDate}
                            </td>
                            <td className="py-3 px-3 text-white tabular-nums">
                              {formatEGP(inst.amountEgp)}
                            </td>
                            <td className="py-3 px-3 text-emerald-400 tabular-nums">
                              {formatEGP(inst.paidAmountEgp)}
                            </td>
                            <td className="py-3 px-3 text-zinc-300 tabular-nums">
                              {remaining > 0 ? formatEGP(remaining) : '—'}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`font-bold ${
                                  inst.status === 'paid'
                                    ? 'text-emerald-400'
                                    : isOverdue
                                      ? 'text-red-400'
                                      : 'text-amber-300'
                                }`}
                              >
                                {isOverdue ? 'متأخر السداد' : INSTALLMENT_STATUS_AR[inst.status]}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="py-6 text-center text-xs text-zinc-500">
                لا توجد أقساط مجدولة على حسابك حالياً.
              </p>
            )}
          </section>

          {/* Payment History + Printable Receipts + Subscriptions Archive */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <section className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Receipt className="h-5 w-5 text-[#C9A84C]" />
                  <h2 className="text-sm font-extrabold text-white">
                    سجل المدفوعات والإيصالات ({data?.recentPayments.length ?? 0})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('profile')}
                  className="inline-flex items-center gap-1 text-xs font-bold text-zinc-400 hover:text-white cursor-pointer"
                >
                  <UserCircle className="h-3.5 w-3.5" />
                  ملفي الشخصي
                </button>
              </div>

              {data?.recentPayments && data.recentPayments.length > 0 ? (
                <div className="space-y-2 max-h-[460px] overflow-y-auto pl-0.5">
                  {data.recentPayments.map((p) => {
                    const isReversal = p.kind === 'reversal' || p.amountEgp < 0;
                    const isVoided = p.status === 'voided';
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/50 p-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p
                              className={`font-extrabold tabular-nums ${
                                isReversal
                                  ? 'text-red-400'
                                  : isVoided
                                    ? 'text-zinc-500 line-through'
                                    : 'text-[#C9A84C]'
                              }`}
                            >
                              {formatEGP(p.amountEgp)}
                            </p>
                            {(isVoided || isReversal) && (
                              <span className="text-[11px] font-bold text-red-400">
                                · {isReversal ? 'قيد عكسي' : 'ملغي'}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-zinc-300">
                            {p.categoryName || 'دفعة اشتراك نادي'}
                          </p>
                          <p className="text-[11px] text-zinc-400">
                            {PAYMENT_METHOD_LABELS_AR[p.method]} ·{' '}
                            <span dir="ltr">{p.paymentDate}</span>
                          </p>
                          <p className="font-mono text-[10px] text-zinc-500" dir="ltr">
                            {p.receiptNumber}
                            {p.referenceNumber ? ` · Ref: ${p.referenceNumber}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setReceiptData({
                              receiptNumber: p.receiptNumber,
                              title: isReversal
                                ? 'قيد عكسي لإيصال ملغي'
                                : p.categoryName || 'دفعة اشتراك نادي',
                              categoryName: p.categoryName || undefined,
                              customerName: p.memberName,
                              customerPhone: userProfile.phone || undefined,
                              dateKey: p.paymentDate,
                              amountEgp: p.amountEgp,
                              method: p.method,
                              referenceNumber: p.referenceNumber || undefined,
                              kind: p.kind,
                              status: p.status,
                              voidReason: p.voidReason,
                              cashierName: p.recordedByName || undefined,
                              notes: p.notes,
                            })
                          }
                          className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3 font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>طباعة / PDF</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="py-8 text-center text-xs text-zinc-500">
                  لا توجد مدفوعات مسجلة بعد.
                </p>
              )}
            </section>

            {/* All Subscriptions History */}
            <section className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 border-b border-white/10 pb-3">
                <Ticket className="h-5 w-5 text-[#C9A84C]" />
                <h2 className="text-sm font-extrabold text-white">
                  سجل الاشتراكات ({data?.allSubscriptions.length ?? 0})
                </h2>
              </div>

              {data?.allSubscriptions && data.allSubscriptions.length > 0 ? (
                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pl-0.5">
                  {data.allSubscriptions.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-white/10 bg-black/50 p-3.5 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-white">{item.planName}</span>
                        <span className={`font-bold ${getSubscriptionStatusColor(item.status)}`}>
                          {SUBSCRIPTION_STATUS_LABELS_AR[item.status]}
                        </span>
                      </div>
                      <p className="text-zinc-400 font-mono-num" dir="ltr">
                        {item.startDate} → {item.endDate}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-300 tabular-nums">
                        <span>الإجمالي: {formatEGP(item.finalPriceEgp)}</span>
                        {item.type === 'sessions' && (
                          <span>
                            الحصص: {Math.max(0, item.totalSessions - item.usedSessions)}/
                            {item.totalSessions}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-8 text-center text-xs text-zinc-500">
                  لا توجد اشتراكات سابقة.
                </p>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ================= TAB: ATTENDANCE CALENDAR ================= */}
      {activeSubTab === 'attendance' && (
        <TraineeAttendanceCalendar
          records={data?.attendanceHistory ?? []}
          streak={
            data?.streak ?? { currentStreakDays: 0, thisMonthCount: 0, totalValidCount: 0 }
          }
        />
      )}

      {/* ================= TAB: WEEKLY SCHEDULE ================= */}
      {activeSubTab === 'schedule' && (
        <ScheduleView
          currentUser={userProfile}
          onDataChanged={() => {
            void fetchPortal();
          }}
        />
      )}

      {/* ================= TAB: WORKOUT PLAN & EXERCISE LIBRARY ================= */}
      {activeSubTab === 'plan' && (
        <TraineeWorkoutPlanTab
          userProfile={userProfile}
          workoutPlans={data?.workoutPlans ?? []}
          coachNotes={member?.coachNotes}
          initialCompletions={data?.todayCompletions ?? {}}
          onNavigateExercises={() => onNavigate('exercises')}
        />
      )}

      {/* ================= TAB: PROGRESS & MEASUREMENTS ================= */}
      {activeSubTab === 'progress' && (
        <TraineeProgressTab
          userProfile={userProfile}
          member={member}
          measurements={data?.measurements ?? []}
          onUpdated={fetchPortal}
        />
      )}

      <ReceiptModal
        receipt={receiptData}
        settings={settings}
        onClose={() => setReceiptData(null)}
      />
    </div>
  );
};
