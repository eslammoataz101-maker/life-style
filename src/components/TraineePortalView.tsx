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
      <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-white/10 bg-[#0D0D0D] py-20 text-sm text-zinc-400">
        <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
        جاري تحميل بوابتك التدريبية...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Hero Greeting & Instant Check-In / Check-Out & Personal QR CTAs */}
      <div className="rounded-2xl border border-[#C9A84C]/35 bg-gradient-to-br from-[#C9A84C]/15 via-[#0B0B0D] to-[#08080A] p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5 min-w-0">
            {userProfile.photoUrl ? (
              <img
                src={userProfile.photoUrl}
                alt={userProfile.fullName}
                referrerPolicy="no-referrer"
                className="h-14 w-14 shrink-0 rounded-2xl border-2 border-[#C9A84C]/60 object-cover"
              />
            ) : (
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[#C9A84C]/40 bg-black text-xl font-black text-[#C9A84C]">
                {userProfile.fullName.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#C9A84C]">{gymName} · بوابة المتدرب</p>
              <h1 className="truncate text-lg font-black text-white sm:text-2xl">
                أهلاً كابتن {userProfile.fullName}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-bold">
                <span className={getSubscriptionStatusColor(liveStatus)}>
                  حالة الاشتراك: {SUBSCRIPTION_STATUS_LABELS_AR[liveStatus]}
                </span>
                {isInsideNow ? (
                  <span className="inline-flex items-center gap-1 text-sky-300">
                    <span aria-hidden="true">·</span>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    متواجد الآن داخل الصالة
                  </span>
                ) : (
                  data?.checkedInToday && (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <span aria-hidden="true">·</span>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      مسجّل حضور اليوم
                    </span>
                  )
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowScanner((v) => !v);
                if (!showScanner) setShowPersonalQr(false);
              }}
              className={`inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-extrabold transition sm:flex-none whitespace-nowrap cursor-pointer ${
                isInsideNow
                  ? 'bg-sky-400 text-black hover:bg-sky-300'
                  : 'bg-[#C9A84C] text-black hover:bg-[#d8b95c]'
              }`}
            >
              {isInsideNow ? <LogOut className="h-4 w-4 shrink-0" /> : <QrCode className="h-4 w-4 shrink-0" />}
              <span>
                {showScanner
                  ? 'إخفاء الماسح'
                  : isInsideNow
                    ? 'تسجيل انصراف (QR)'
                    : 'تسجيل حضور'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowPersonalQr((v) => !v);
                if (!showPersonalQr) setShowScanner(false);
              }}
              className={`inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition whitespace-nowrap cursor-pointer ${
                showPersonalQr
                  ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                  : 'border-white/15 bg-black text-zinc-200 hover:border-[#C9A84C]'
              }`}
            >
              <QrCode className="h-4 w-4 shrink-0" />
              <span>بطاقتي (QR)</span>
            </button>

            <button
              type="button"
              onClick={() => void fetchPortal()}
              aria-label="تحديث البيانات"
              className="flex min-h-[46px] min-w-[46px] items-center justify-center rounded-xl border border-white/15 bg-black text-zinc-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Portal Segmented Navigation */}
      <nav
        aria-label="أقسام بوابة المتدرب"
        className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-white/10 bg-[#0B0B0D] p-1.5"
      >
        {PORTAL_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-extrabold transition whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#C9A84C] text-black'
                  : 'text-zinc-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
              {tab.id === 'subscription' && dueInstallmentsCount > 0 && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                    isActive ? 'bg-black/20 text-black' : 'bg-[#A52A2A]/25 text-red-200'
                  }`}
                >
                  {dueInstallmentsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-300">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs sm:text-sm text-red-300">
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
        <div className="space-y-5">
          {/* Targeted Announcements */}
          <AnnouncementsBanner
            currentUser={userProfile}
            memberSportIds={member?.sportIds}
            onNavigate={onNavigate}
          />

          {/* Subscription Detailed Summary Card */}
          <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <p className="text-xs text-zinc-400">بطاقة الاشتراك الحالي</p>
                <h2 className="text-base sm:text-lg font-black text-white mt-0.5">
                  {sub ? sub.planName : 'لا يوجد اشتراك نشط حالياً'}
                </h2>
                <p className="text-xs text-[#C9A84C] font-semibold mt-0.5">
                  النشاط: {resolvedSportsText}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-xs font-extrabold ${getSubscriptionStatusColor(liveStatus)}`}>
                  {SUBSCRIPTION_STATUS_LABELS_AR[liveStatus]}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('subscription')}
                  className="min-h-[36px] rounded-lg border border-white/15 bg-black px-3 text-xs font-bold text-[#C9A84C] hover:border-[#C9A84C] cursor-pointer whitespace-nowrap"
                >
                  الفواتير والأقساط ←
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div>
                <p className="text-zinc-500">المتبقي</p>
                <p className="mt-0.5 text-sm sm:text-base font-extrabold text-white tabular-nums">
                  {sub
                    ? sub.type === 'sessions'
                      ? `${remainingSessions} من ${sub.totalSessions} حصة`
                      : `${daysLeft} يوم`
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-zinc-500">تاريخ الانتهاء</p>
                <p className="mt-0.5 text-sm sm:text-base font-extrabold text-white font-mono-num" dir="ltr">
                  {sub ? sub.endDate : '—'}
                </p>
              </div>
              <div>
                <p className="text-zinc-500">الرصيد المتبقي / المديونية</p>
                <p
                  className={`mt-0.5 text-sm sm:text-base font-extrabold tabular-nums ${
                    remainingBalanceEgp > 0 ? 'text-[#e05252]' : 'text-emerald-400'
                  }`}
                >
                  {remainingBalanceEgp > 0 ? formatEGP(remainingBalanceEgp) : 'مسدّد بالكامل'}
                </p>
              </div>
              <div>
                <p className="text-zinc-500">المدرب المعيّن</p>
                <p className="mt-0.5 text-sm sm:text-base font-extrabold text-white truncate">
                  {member?.assignedCoachName || 'غير معيّن بعد'}
                </p>
              </div>
            </div>
          </div>

          {/* Debt Alert if any */}
          {remainingBalanceEgp > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-200 sm:text-sm">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
                <span>
                  يوجد رصيد متبقي على اشتراكك بقيمة{' '}
                  <strong className="text-white">{formatEGP(remainingBalanceEgp)}</strong> — يمكنك
                  مراجعة جدول الأقساط أو السداد في الاستقبال.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveSubTab('subscription')}
                className="text-xs font-extrabold text-[#C9A84C] hover:underline cursor-pointer"
              >
                تفاصيل الأقساط ←
              </button>
            </div>
          )}

          {/* Expiring Voucher Alert */}
          {expiringSoonVouchers.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-200 sm:text-sm">
              <div className="flex items-center gap-2.5">
                <Ticket className="h-5 w-5 shrink-0 text-amber-400" />
                <span>
                  تنبيه: لديك{' '}
                  <strong className="text-white">{expiringSoonVouchers.length}</strong> قسيمة مكافأة
                  توشك على الانتهاء خلال 3 أيام (أبرزها {expiringSoonVouchers[0].rewardName} · كود{' '}
                  <span className="font-mono-num text-[#C9A84C]" dir="ltr">
                    {expiringSoonVouchers[0].code}
                  </span>
                  ).
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('rewards')}
                className="text-xs font-extrabold text-[#C9A84C] hover:underline cursor-pointer"
              >
                عرض قسائمي ←
              </button>
            </div>
          )}

          {/* Points & Loyalty Level Summary Card on Home */}
          <section
            className={`rounded-2xl border ${homeLevelStyle.borderClass} bg-gradient-to-br ${homeLevelStyle.glowClass} p-4 sm:p-5 space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${homeLevelStyle.borderClass} bg-black/70`}
                >
                  <Crown className={`h-5 w-5 ${homeLevelStyle.accentText}`} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm sm:text-base font-black text-white">
                      نقاط الولاء · المستوى {homeLevelProgress.currentLabelAr}
                    </h2>
                    <span
                      className={`rounded-lg border px-2 py-0.5 text-[10px] font-extrabold ${homeLevelStyle.badgeClass}`}
                    >
                      {homeLevelProgress.currentLabelAr}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    الرصيد المتاح:{' '}
                    <strong className="text-[#C9A84C] tabular-nums">{homePointsBalance} نقطة</strong>
                    {' · '}هذا الشهر:{' '}
                    <strong className="text-white tabular-nums">
                      {homeMonthlyPoints}/{resolvedPointsCfg.monthlyCap}
                    </strong>
                    {' · '}ترتيبك هذا الشهر:{' '}
                    <strong className="text-[#C9A84C] tabular-nums">{homeMonthlyRankLabel}</strong>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('rewards')}
                  className="min-h-[36px] rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/15 px-3 text-xs font-extrabold text-[#f3dfb0] hover:bg-[#C9A84C]/25 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Gift className="h-3.5 w-3.5 text-[#C9A84C]" />
                  <span>
                    المكافآت وقسائمي{usableVouchers.length > 0 ? ` (${usableVouchers.length})` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('community')}
                  className="min-h-[36px] rounded-lg border border-white/15 bg-black/60 px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trophy className="h-3.5 w-3.5 text-[#C9A84C]" />
                  <span>المتصدرون</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPointsGuideDefault(true);
                    setActiveSubTab('points');
                  }}
                  className="min-h-[36px] rounded-lg border border-white/15 bg-black/60 px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <HelpCircle className="h-3.5 w-3.5 text-[#C9A84C]" />
                  <span>كيف أكسب النقاط؟</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPointsGuideDefault(false);
                    setActiveSubTab('points');
                  }}
                  className="min-h-[36px] rounded-lg bg-[#C9A84C] px-3 text-xs font-extrabold text-black hover:bg-[#d8b95c] cursor-pointer"
                >
                  سجل النقاط ←
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300">
                <span>
                  {homeLevelProgress.nextLevel
                    ? `متبقي ${homeLevelProgress.remainingPoints} نقطة للوصول إلى ${homeLevelProgress.nextLabelAr}`
                    : 'أعلى مستوى ولاء مكتمل (البلاتيني)'}
                </span>
                <span className="font-bold tabular-nums text-white">
                  {homeLevelProgress.nextThreshold !== null
                    ? `${homeLifetimePoints} / ${homeLevelProgress.nextThreshold} (${homeLevelProgress.progressPct}%)`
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
          </section>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => setActiveSubTab('attendance')}
              className="text-right rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 hover:border-[#C9A84C] transition cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>سلسلة الانتظام</span>
                <Flame className="h-4 w-4 text-[#C9A84C]" />
              </div>
              <p className="mt-1.5 text-2xl font-black text-[#C9A84C] tabular-nums">
                {data?.streak.currentStreakDays ?? 0}{' '}
                <span className="text-xs font-bold text-zinc-400">يوم</span>
              </p>
              <p className="mt-1 text-[11px] text-zinc-400">
                هذا الشهر: {data?.streak.thisMonthCount ?? 0} زيارة · عرض التقويم
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('progress')}
              className="text-right rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 hover:border-[#C9A84C] transition cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>آخر وزن مسجّل</span>
                <Scale className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-1.5 text-2xl font-black text-white tabular-nums">
                {member && member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
              </p>
              <p className="mt-1 text-[11px] text-zinc-400">
                {member?.goalWeightKg && member.goalWeightKg > 0
                  ? `الهدف: ${member.goalWeightKg} كجم`
                  : member && member.latestBodyFatPct > 0
                    ? `نسبة الدهون: ${member.latestBodyFatPct}%`
                    : 'سجّل قياساتك وتقدمك'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('plan')}
              className="text-right rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 hover:border-[#C9A84C] transition cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>خطط التمرين النشطة</span>
                <Dumbbell className="h-4 w-4 text-[#C9A84C]" />
              </div>
              <p className="mt-1.5 text-2xl font-black text-white tabular-nums">
                {data?.workoutPlans.length ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-zinc-400">اضغط لمتابعة تمارين اليوم</p>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('schedule')}
              className="text-right rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 hover:border-[#C9A84C] transition cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>حصص اليوم</span>
                <CalendarDays className="h-4 w-4 text-[#C9A84C]" />
              </div>
              <p className="mt-1.5 text-2xl font-black text-white tabular-nums">
                {data?.todayClasses.length ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-zinc-400">
                حجوزات قادمة: {data?.upcomingBookings.length ?? 0}
              </p>
            </button>
          </div>

          {/* Live Gym Crowd + Quick Links */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <GymCrowdCard currentUser={userProfile} compact />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 lg:col-span-5">
              <button
                type="button"
                onClick={() => onNavigate('community')}
                className="text-right rounded-xl border border-[#C9A84C]/35 bg-[#0D0D0D] p-4 hover:border-[#C9A84C] transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#C9A84C]/15 border border-[#C9A84C]/40 flex items-center justify-center shrink-0">
                    <Award className="w-5 h-5 text-[#C9A84C]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-white truncate">
                      شاراتي ولوحة المتصدرين
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      {badgesStats.earnedCount} / {badgesStats.totalCount} شارة مكتسبة · تحدي الشهر
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold text-[#C9A84C] shrink-0">عرض ←</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('exercises')}
                className="text-right rounded-xl border border-white/10 bg-[#0D0D0D] p-4 hover:border-[#C9A84C] transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
                    <Video className="w-5 h-5 text-[#C9A84C]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-white truncate">
                      مكتبة التمارين بالفيديو
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      شاهد الأداء الصحيح ونصائح المدرب لكل عضلة
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold text-[#C9A84C] shrink-0">تصفّح ←</span>
              </button>
            </div>
          </div>

          {/* Today's Classes & Upcoming Bookings */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Today's Gym Classes */}
            <section className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-[#C9A84C]" />
                  <h2 className="text-sm font-extrabold text-white">
                    حصص اليوم في الصالة ({data?.todayClasses.length ?? 0})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('schedule')}
                  className="text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer"
                >
                  حجز من الجدول ←
                </button>
              </div>

              {data?.todayClasses && data.todayClasses.length > 0 ? (
                <div className="space-y-2.5">
                  {data.todayClasses.map((cls) => {
                    const myBooking = todayBookingByClassId.get(cls.id);
                    const seatsLeft = Math.max(0, cls.capacity - cls.bookedCount);
                    return (
                      <div
                        key={cls.id}
                        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-white/10 bg-black/55 p-3.5 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-white text-sm">{cls.title}</span>
                            {cls.sportName && (
                              <span className="text-[#C9A84C] font-semibold">· {cls.sportName}</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-400">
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

                        <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                          {myBooking ? (
                            <span
                              className={`font-bold ${
                                myBooking.status === 'waitlisted'
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                              }`}
                            >
                              {BOOKING_STATUS_LABELS_AR[myBooking.status]}
                            </span>
                          ) : (
                            <span className="text-zinc-400 tabular-nums">
                              {seatsLeft > 0 ? `متاح ${seatsLeft} مقعد` : 'مكتمل (انتظار)'}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveSubTab('schedule')}
                            className="min-h-[34px] rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3 font-bold text-[#C9A84C] hover:bg-[#C9A84C] hover:text-black transition cursor-pointer"
                          >
                            {myBooking ? 'إدارة' : 'احجز'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-8 text-center">
                  <CalendarDays className="mx-auto h-8 w-8 text-zinc-700" />
                  <p className="mt-2 text-xs text-zinc-400">
                    لا توجد حصص جماعية مجدولة لليوم. تصفح الجدول الأسبوعي لحجز حصص الأيام القادمة.
                  </p>
                </div>
              )}
            </section>

            {/* Quick Plan & Upcoming Bookings Preview */}
            <div className="lg:col-span-5 space-y-4">
              <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="h-5 w-5 text-[#C9A84C]" />
                    <h2 className="text-sm font-extrabold text-white">خطتي الحالية</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('plan')}
                    className="text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer"
                  >
                    فتح التمارين التفاعلية ←
                  </button>
                </div>

                {data?.workoutPlans && data.workoutPlans.length > 0 ? (
                  <div className="space-y-2">
                    {data.workoutPlans.slice(0, 2).map((plan) => {
                      const done = (data.todayCompletions[plan.id] ?? []).length;
                      return (
                        <div
                          key={plan.id}
                          className="rounded-xl border border-[#C9A84C]/25 bg-black/60 p-3.5 text-xs space-y-1"
                        >
                          <p className="font-black text-[#C9A84C]">{plan.title}</p>
                          <p className="text-zinc-400">
                            كابتن {plan.coachName}
                            {plan.exercises.length > 0 &&
                              ` · أنجزت اليوم ${done}/${plan.exercises.length} تمرين`}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-5 text-center space-y-1.5">
                    <Activity className="mx-auto h-7 w-7 text-zinc-700" />
                    <p className="text-xs text-zinc-400">لم تُضف خطة تمرين مكتوبة بعد.</p>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-5 w-5 text-[#C9A84C]" />
                    <h2 className="text-sm font-extrabold text-white">حجوزاتي القادمة</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('schedule')}
                    className="text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer"
                  >
                    الجدول ←
                  </button>
                </div>

                {data?.upcomingBookings && data.upcomingBookings.length > 0 ? (
                  <div className="space-y-2">
                    {data.upcomingBookings.slice(0, 4).map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/50 p-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-bold text-white">{b.classTitle}</p>
                          <p className="text-zinc-400" dir="ltr">
                            {b.sessionDate}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-bold ${
                            b.status === 'booked' || b.status === 'attended'
                              ? 'text-emerald-300'
                              : 'text-amber-300'
                          }`}
                        >
                          {BOOKING_STATUS_LABELS_AR[b.status]}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-5 text-center text-xs text-zinc-500">
                    لا توجد حصص محجوزة قادمة.
                  </p>
                )}
              </section>
            </div>
          </div>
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
