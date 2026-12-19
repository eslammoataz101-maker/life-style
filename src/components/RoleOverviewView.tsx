import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CalendarClock,
  ChevronLeft,
  CreditCard,
  Gift,
  QrCode,
  RefreshCw,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { listAttendanceRecords } from '../services/attendanceService';
import { listDebtsOverview, listOtherIncomePaginated } from '../services/financeService';
import { listMembersPaginated } from '../services/membersService';
import { listRewardRedemptions } from '../services/rewardsService';
import { hasPermission } from '../config/permissions';
import { getOperationsSummary } from '../services/sportsService';
import { listPaymentsPaginated, listSubscriptionsPaginated } from '../services/subscriptionsService';
import type { UserAccount } from '../types/auth';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import { AnnouncementsBanner } from './AnnouncementsBanner';
import { GymCrowdCard } from './GymCrowdCard';

export type Phase1Tab =
  | 'overview'
  | 'attendance'
  | 'members'
  | 'joinRequests'
  | 'subscriptions'
  | 'schedule'
  | 'coaches'
  | 'finance'
  | 'earnings'
  | 'reports'
  | 'exercises'
  | 'community'
  | 'rewards'
  | 'sports'
  | 'plans'
  | 'notifications'
  | 'users'
  | 'audit'
  | 'recycleBin'
  | 'settings'
  | 'profile';

interface RoleOverviewViewProps {
  userProfile: UserAccount;
  gymName: string;
  onNavigate: (tab: Phase1Tab) => void;
  summaryVersion: number;
  newJoinRequestsCount?: number;
}

interface AttentionItem {
  id: string;
  title: string;
  subtitle: string;
  badgeText: string;
  tone: 'danger' | 'warn';
  targetTab: Phase1Tab;
}

interface DashboardStats {
  todayAttendance: number;
  todayIncomeEgp: number;
  expiringSoonCount: number;
  attentionItems: AttentionItem[];
}

function getArabicGreeting(): string {
  const now = new Date();
  const hourStr = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hour12: false,
    timeZone: 'Africa/Cairo',
  }).format(now);
  const hour = Number(hourStr);
  if (hour < 12) return 'صباح الخير';
  return 'مساء الخير';
}

function getFirstName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return parts[0] || fullName;
}

export const RoleOverviewView: React.FC<RoleOverviewViewProps> = ({
  userProfile,
  gymName,
  onNavigate,
  summaryVersion,
  newJoinRequestsCount = 0,
}) => {
  const isAdmin = userProfile.role === 'admin';
  const isAdminOrStaff = userProfile.role === 'admin' || userProfile.role === 'staff';
  const canAttendance =
    hasPermission(userProfile, 'attendance.kiosk') ||
    hasPermission(userProfile, 'attendance.manual') ||
    hasPermission(userProfile, 'attendance.corrections');
  const canMembers = hasPermission(userProfile, 'members.view');
  const canCreateMember = hasPermission(userProfile, 'members.create');
  const canSubscriptions =
    hasPermission(userProfile, 'subscriptions.view') ||
    hasPermission(userProfile, 'subscriptions.create') ||
    hasPermission(userProfile, 'subscriptions.renew');
  const canRenewSub =
    hasPermission(userProfile, 'subscriptions.renew') ||
    hasPermission(userProfile, 'subscriptions.create');
  const canCollectPayment = hasPermission(userProfile, 'payments.record');
  const canViewFinanceIncome = isAdmin || hasPermission(userProfile, 'reports.financial');
  const canViewPayments = hasPermission(userProfile, 'payments.view') || canCollectPayment;
  const canApproveRewards = hasPermission(userProfile, 'rewards.approve');
  const canJoinRequests = hasPermission(userProfile, 'joinRequests.manage');
  const todayKey = getCairoTodayKey();

  const [stats, setStats] = useState<DashboardStats>({
    todayAttendance: 0,
    todayIncomeEgp: 0,
    expiringSoonCount: 0,
    attentionItems: [],
  });
  const [loading, setLoading] = useState(true);
  const [showAllAttention, setShowAllAttention] = useState(false);

  const loadDashboard = useCallback(async () => {
    if (!isAdminOrStaff) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [
        attendanceRes,
        opsRes,
        expiringSubsRes,
        debtsRes,
        expiredMembersRes,
        pendingRewardsRes,
        todayPaymentsRes,
        otherIncomeRes,
      ] = await Promise.all([
        canAttendance
          ? listAttendanceRecords(userProfile, {
              dateKey: todayKey,
              subjectRole: 'trainee',
              statusFilter: 'valid',
              maxItems: 200,
            }).catch(() => ({ items: [], fromCache: false }))
          : Promise.resolve({ items: [], fromCache: false }),
        getOperationsSummary().catch(() => null),
        canSubscriptions
          ? listSubscriptionsPaginated(userProfile, {
              statusFilter: 'expiring',
              pageSize: 20,
            }).catch(() => ({ items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false }))
          : Promise.resolve({ items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false }),
        canViewPayments
          ? listDebtsOverview(userProfile).catch(() => ({
              items: [],
              totalDebtEgp: 0,
              fromCache: false,
            }))
          : Promise.resolve({ items: [], totalDebtEgp: 0, fromCache: false }),
        canMembers
          ? listMembersPaginated(userProfile, {
              statusFilter: 'expired',
              pageSize: 5,
            }).catch(() => ({ items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false }))
          : Promise.resolve({ items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false }),
        canApproveRewards
          ? listRewardRedemptions(userProfile, {
              status: 'pending',
              maxItems: 5,
            }).catch(() => [])
          : Promise.resolve([]),
        canViewFinanceIncome
          ? listPaymentsPaginated(userProfile, {
              dateFrom: todayKey,
              dateTo: todayKey,
              statusFilter: 'completed',
              pageSize: 100,
            }).catch(() => ({ items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false }))
          : Promise.resolve(null),
        canViewFinanceIncome
          ? listOtherIncomePaginated(userProfile, {
              status: 'completed',
              pageSize: 50,
            }).catch(() => ({ items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false }))
          : Promise.resolve(null),
      ]);

      const paymentsTodaySum = todayPaymentsRes
        ? todayPaymentsRes.items.reduce((sum, p) => sum + (p.amountEgp || 0), 0)
        : 0;
      const otherIncomeTodaySum = otherIncomeRes
        ? otherIncomeRes.items
            .filter((i) => i.incomeDate === todayKey && i.status === 'completed')
            .reduce((sum, i) => sum + (i.amountEgp || 0), 0)
        : 0;

      const attention: AttentionItem[] = [];

      // 1) Pending reward redemptions
      pendingRewardsRes.forEach((req) => {
        attention.push({
          id: `reward-${req.id}`,
          title: `طلب مكافأة: ${req.memberName}`,
          subtitle: `${req.rewardName} · ${req.pointsCost} نقطة`,
          badgeText: 'موافقة معلّقة',
          tone: 'warn',
          targetTab: 'rewards',
        });
      });

      // 2) Debts due
      debtsRes.items.slice(0, 5).forEach((d) => {
        attention.push({
          id: `debt-${d.subscription.id}`,
          title: d.subscription.memberName,
          subtitle: `رصيد متبقٍ على اشتراك ${d.subscription.planName}`,
          badgeText: formatEGP(d.subscription.remainingAmountEgp),
          tone: 'danger',
          targetTab: 'finance',
        });
      });

      // 3) Expired members
      expiredMembersRes.items.slice(0, 5).forEach((m) => {
        attention.push({
          id: `expired-${m.id}`,
          title: m.fullName,
          subtitle: m.subscriptionEndDate
            ? `اشتراك منتهٍ منذ ${m.subscriptionEndDate}`
            : 'اشتراك منتهي ويحتاج تجديد',
          badgeText: 'منتهٍ',
          tone: 'danger',
          targetTab: 'members',
        });
      });

      setStats({
        todayAttendance: attendanceRes.items.length,
        todayIncomeEgp: paymentsTodaySum + otherIncomeTodaySum,
        expiringSoonCount: opsRes?.expiringMembers ?? expiringSubsRes.items.length,
        attentionItems: attention,
      });
    } finally {
      setLoading(false);
    }
  }, [
    canApproveRewards,
    canAttendance,
    canMembers,
    canSubscriptions,
    canViewFinanceIncome,
    canViewPayments,
    isAdminOrStaff,
    todayKey,
    userProfile,
  ]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard, summaryVersion]);

  // Combine server-side attention items with live new join requests count
  const allAttentionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];
    if (canJoinRequests && newJoinRequestsCount > 0) {
      items.push({
        id: 'join-requests-live',
        title: `${newJoinRequestsCount} طلب انضمام جديد`,
        subtitle: 'بانتظار المراجعة والتواصل من الاستقبال',
        badgeText: 'جديد',
        tone: 'warn',
        targetTab: 'joinRequests',
      });
    }
    return [...items, ...stats.attentionItems];
  }, [canJoinRequests, newJoinRequestsCount, stats.attentionItems]);

  const visibleAttentionItems = showAllAttention
    ? allAttentionItems
    : allAttentionItems.slice(0, 5);

  const summaryCards = useMemo(() => {
    const cards: Array<{
      id: string;
      label: string;
      value: string;
      icon: React.ComponentType<{ className?: string }>;
      targetTab: Phase1Tab;
      danger?: boolean;
    }> = [];

    if (canAttendance) {
      cards.push({
        id: 'attendance',
        label: 'حضور اليوم',
        value: String(stats.todayAttendance),
        icon: QrCode,
        targetTab: 'attendance',
      });
    }

    if (canViewFinanceIncome) {
      cards.push({
        id: 'income',
        label: 'دخل اليوم',
        value: formatEGP(stats.todayIncomeEgp),
        icon: Wallet,
        targetTab: 'finance',
      });
    }

    if (canSubscriptions) {
      cards.push({
        id: 'expiring',
        label: 'ينتهي هذا الأسبوع',
        value: String(stats.expiringSoonCount),
        icon: CalendarClock,
        targetTab: 'subscriptions',
        danger: stats.expiringSoonCount > 0,
      });
    }

    if (canJoinRequests) {
      cards.push({
        id: 'leads',
        label: 'طلبات انضمام جديدة',
        value: String(newJoinRequestsCount),
        icon: UserPlus,
        targetTab: 'joinRequests',
        danger: newJoinRequestsCount > 0,
      });
    }

    return cards;
  }, [
    canAttendance,
    canJoinRequests,
    canSubscriptions,
    canViewFinanceIncome,
    newJoinRequestsCount,
    stats.expiringSoonCount,
    stats.todayAttendance,
    stats.todayIncomeEgp,
  ]);

  return (
    <div className="space-y-6">
      {/* Greeting Header */}
      <header className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p className="text-xs font-medium text-zinc-400 truncate">{gymName}</p>
          <h1 className="text-xl sm:text-2xl font-bold text-white leading-tight">
            {getArabicGreeting()}، {getFirstName(userProfile.fullName)}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          disabled={loading}
          aria-label="تحديث البيانات"
          title="تحديث البيانات"
          className="h-10 w-10 shrink-0 rounded-lg border border-zinc-800/80 bg-[#0b0b0d] text-zinc-300 hover:border-zinc-700 hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      {/* Quick Action Buttons (hidden automatically if user lacks permission) */}
      {(canAttendance || canCreateMember || canCollectPayment || canRenewSub) && (
        <section
          aria-label="إجراءات سريعة"
          className="grid grid-cols-2 lg:grid-cols-4 gap-3"
        >
          {canAttendance && (
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="min-h-[60px] px-3 sm:px-4 rounded-xl bg-[#C9A84C] text-black hover:bg-[#d8ba63] active:scale-[0.99] transition-colors flex items-center justify-center gap-2 text-sm font-bold cursor-pointer"
            >
              <QrCode className="w-5 h-5 shrink-0" />
              <span className="leading-tight">تسجيل حضور</span>
            </button>
          )}

          {canCreateMember && (
            <button
              type="button"
              onClick={() => onNavigate('members')}
              className="min-h-[60px] px-3 sm:px-4 rounded-xl border border-zinc-800/80 bg-[#0b0b0d] text-zinc-100 hover:border-zinc-700 hover:bg-[#141417] active:scale-[0.99] transition-colors flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer"
            >
              <Users className="w-5 h-5 text-zinc-300 shrink-0" />
              <span className="leading-tight">عضو جديد</span>
            </button>
          )}

          {canCollectPayment && (
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="min-h-[60px] px-3 sm:px-4 rounded-xl border border-zinc-800/80 bg-[#0b0b0d] text-zinc-100 hover:border-zinc-700 hover:bg-[#141417] active:scale-[0.99] transition-colors flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer"
            >
              <Banknote className="w-5 h-5 text-zinc-300 shrink-0" />
              <span className="leading-tight">تحصيل دفعة</span>
            </button>
          )}

          {canRenewSub && (
            <button
              type="button"
              onClick={() => onNavigate('subscriptions')}
              className="min-h-[60px] px-3 sm:px-4 rounded-xl border border-zinc-800/80 bg-[#0b0b0d] text-zinc-100 hover:border-zinc-700 hover:bg-[#141417] active:scale-[0.99] transition-colors flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer"
            >
              <CreditCard className="w-5 h-5 text-zinc-300 shrink-0" />
              <span className="leading-tight">تجديد اشتراك</span>
            </button>
          )}
        </section>
      )}

      {/* Targeted Announcements Banner (auto-hides when empty) */}
      <AnnouncementsBanner currentUser={userProfile} onNavigate={onNavigate} />

      {/* Max 4 Summary Cards (tap through to their pages) */}
      {summaryCards.length > 0 && (
      <section aria-label="ملخص اليوم">
        <div
          className={`grid grid-cols-2 gap-3 ${
            summaryCards.length === 4
              ? 'lg:grid-cols-4'
              : summaryCards.length === 3
                ? 'sm:grid-cols-3'
                : 'sm:grid-cols-2'
          }`}
        >
          {summaryCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onNavigate(card.targetTab)}
                className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] hover:border-zinc-700 hover:bg-[#141417] p-4 text-right flex flex-col justify-between gap-3 transition-colors cursor-pointer min-w-0"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-xs font-medium text-zinc-400 leading-snug">
                    {card.label}
                  </span>
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      card.danger ? 'text-[#e05252]' : 'text-zinc-500'
                    }`}
                  />
                </div>
                {loading ? (
                  <div className="h-7 w-20 rounded-md bg-zinc-900 animate-pulse" />
                ) : (
                  <p
                    className={`text-xl sm:text-2xl font-bold tabular-nums leading-tight ${
                      card.danger ? 'text-[#e05252]' : 'text-white'
                    }`}
                  >
                    {card.value}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </section>
      )}

      {/* Needs Your Attention (hidden when empty; limited to 5 items with View All) */}
      {loading ? (
        <section className="space-y-3" aria-label="يحتاج انتباهك">
          <div className="h-4 w-28 rounded bg-zinc-900 animate-pulse" />
          <div className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] divide-y divide-zinc-800/60">
            {[1, 2, 3].map((i) => (
              <div key={i} className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-40 rounded bg-zinc-900 animate-pulse" />
                  <div className="h-3 w-56 rounded bg-zinc-900 animate-pulse" />
                </div>
                <div className="h-5 w-16 rounded bg-zinc-900 animate-pulse shrink-0" />
              </div>
            ))}
          </div>
        </section>
      ) : (
        allAttentionItems.length > 0 && (
          <section aria-labelledby="home-attention-title" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="home-attention-title"
                className="text-sm font-bold text-white flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0" />
                <span>يحتاج انتباهك</span>
              </h2>
              {allAttentionItems.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllAttention((v) => !v)}
                  className="text-xs font-semibold text-[#C9A84C] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {showAllAttention ? 'عرض أقل' : `عرض الكل (${allAttentionItems.length})`}
                </button>
              )}
            </div>

            <div className="rounded-xl border border-zinc-800/80 bg-[#0b0b0d] divide-y divide-zinc-800/60 overflow-hidden">
              {visibleAttentionItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.targetTab)}
                  className="w-full p-4 flex items-center justify-between gap-3 text-right hover:bg-[#141417] transition-colors cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span
                      className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        item.tone === 'danger' ? 'bg-[#A52A2A]' : 'bg-[#C9A84C]'
                      }`}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold text-white leading-snug truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-zinc-400 leading-snug truncate">
                        {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-bold tabular-nums whitespace-nowrap ${
                        item.tone === 'danger' ? 'text-[#e05252]' : 'text-[#C9A84C]'
                      }`}
                    >
                      {item.badgeText}
                    </span>
                    <ChevronLeft className="w-4 h-4 text-zinc-500" />
                  </div>
                </button>
              ))}
            </div>
          </section>
        )
      )}

      {/* Live Gym Crowd Occupancy Widget */}
      <GymCrowdCard currentUser={userProfile} compact />

      {/* Subtle shortcut to Rewards Queue when pending — only shown if there are no attention items duplicating it */}
      {isAdminOrStaff && !loading && allAttentionItems.length === 0 && (
        <section className="flex justify-end">
          <button
            type="button"
            onClick={() => onNavigate('rewards')}
            className="text-xs font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Gift className="w-3.5 h-3.5" />
            <span>متابعة المكافآت والقسائم</span>
          </button>
        </section>
      )}
    </div>
  );
};
