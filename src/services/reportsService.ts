import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { UserAccount } from '../types/auth';
import { hasPermission } from '../config/permissions';
import {
  EXPENSE_CATEGORY_LABELS_AR,
  OTHER_INCOME_CATEGORY_LABELS_AR,
  type AttendanceSummaryRollup,
  type CashClosingRecord,
  type ClassBooking,
  type CoachProfile,
  type ExpenseRecord,
  type GymClass,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type OperationsSummary,
  type OtherIncomeRecord,
  type PaymentRecord,
} from '../types/gym';
import { getCairoTodayKey } from '../utils/validation';

export type ReportRangePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

export interface OperationalRollupDoc {
  periodKey: string;
  newMembers?: number;
  newSubscriptions?: number;
  renewals?: number;
  cancellations?: number;
  freezes?: number;
  classBookings?: number;
  paymentsCount?: number;
  updatedAt?: Timestamp | null;
}

export interface FinancialRollupDoc {
  periodKey: string;
  revenueEgp?: number;
  otherIncomeEgp?: number;
  expensesEgp?: number;
  expensesCashEgp?: number;
  coachPayoutsEgp?: number;
  coachPayoutsCashEgp?: number;
  cashEgp?: number;
  vodafoneCashEgp?: number;
  instapayEgp?: number;
  cardEgp?: number;
  voidedEgp?: number;
  discountsEgp?: number;
  debtsAddedEgp?: number;
  debtsCollectedEgp?: number;
  updatedAt?: Timestamp | null;
}

export interface FinanceSummaryDoc {
  totalRevenueEgp?: number;
  totalOtherIncomeEgp?: number;
  totalExpensesEgp?: number;
  totalCoachPayoutsEgp?: number;
  totalVoidedEgp?: number;
  totalDebtEgp?: number;
  totalCoachPayrollEgp?: number;
  updatedAt?: Timestamp | null;
}

export interface SportSubscriptionStat {
  sportId: string;
  sportName: string;
  totalCount: number;
  activeCount: number;
  /** Admin-only metric; undefined for Staff */
  revenueEgp?: number;
}

export interface PlanSubscriptionStat {
  planId: string;
  planName: string;
  count: number;
}

export interface CoachWorkloadStat {
  coachId: string;
  coachName: string;
  assignedTrainees: number;
  weeklyClasses: number;
  weeklyHours: number;
  totalCapacity: number;
  totalBooked: number;
}

export interface ClassOccupancyStat {
  classId: string;
  title: string;
  sportName: string;
  sportColor: string;
  coachName: string;
  dayOfWeek: number;
  startTime: string;
  room: string;
  capacity: number;
  bookedCount: number;
  waitlistCount: number;
  occupancyPct: number;
}

export interface PeakHourBucket {
  hourLabel: string;
  hourStart: number;
  classesCount: number;
  bookedSeats: number;
}

export interface ExpiringMemberItem {
  member: MemberProfile;
  daysRemaining: number | null;
  reason: string;
}

export interface AtRiskMemberItem {
  member: MemberProfile;
  daysAbsentOrExpired: number;
  reason: string;
}

export interface ReportCategoryStat {
  key: string;
  labelAr: string;
  amountEgp: number;
  count: number;
  pct: number;
}

export interface ReportPeriodComparison {
  prevStartDate: string;
  prevEndDate: string;
  prevRevenueEgp: number;
  revenueChangePct: number | null;
  prevOutflowEgp: number;
  outflowChangePct: number | null;
  prevNetProfitEgp: number;
  netProfitChangePct: number | null;
}

export interface AdminFinancialReportBlock {
  financeSummary: FinanceSummaryDoc | null;
  dailySeries: FinancialRollupDoc[];
  monthlySeries: FinancialRollupDoc[];
  periodRevenueEgp: number;
  periodSubscriptionRevenueEgp: number;
  periodOtherIncomeEgp: number;
  periodExpensesEgp: number;
  periodCoachPayoutsEgp: number;
  periodTotalOutflowEgp: number;
  periodNetProfitEgp: number;
  profitMarginPct: number;
  averageRevenuePerActiveMemberEgp: number;
  periodCashEgp: number;
  periodVodafoneCashEgp: number;
  periodInstapayEgp: number;
  periodCardEgp: number;
  periodVoidedEgp: number;
  periodDiscountsEgp: number;
  periodDebtsAddedEgp: number;
  periodDebtsCollectedEgp: number;
  expensesByCategory: ReportCategoryStat[];
  otherIncomeByCategory: ReportCategoryStat[];
  comparison: ReportPeriodComparison;
}

export interface StaffShiftReportBlock {
  totalCollectedEgp: number;
  paymentsCount: number;
  cashCollectedEgp: number;
  vodafoneCashCollectedEgp: number;
  instapayCollectedEgp: number;
  cardCollectedEgp: number;
  ownExpensesCompletedEgp: number;
  ownExpensesPendingCount: number;
  closingsCount: number;
  lastClosingDate: string;
  lastClosingDrawerEgp: number;
  lastClosingVarianceEgp: number;
}

export interface AttendanceDailyTrendPoint {
  periodKey: string;
  totalCheckIns: number;
  totalCheckOuts: number;
  autoClosedCount: number;
  voidedCount: number;
}

export interface HourlyHeatMapCell {
  hour: number;
  label: string;
  count: number;
  pctOfPeak: number;
}

export interface AttendanceAnalyticsBlock {
  totalCheckIns: number;
  totalCheckOuts: number;
  autoClosedCount: number;
  voidedCount: number;
  qrCheckIns: number;
  personalQrCheckIns: number;
  manualCheckIns: number;
  avgVisitsPerActiveMember: number;
  dailyTrend: AttendanceDailyTrendPoint[];
  monthlyTrend: AttendanceDailyTrendPoint[];
  hourHeatMap: HourlyHeatMapCell[];
  peakHour: number | null;
  peakHourCount: number;
  bookingsTotal: number;
  bookingsAttended: number;
  bookingsNoShow: number;
  noShowRatePct: number | null;
}

export interface ReportsDashboardData {
  startDate: string;
  endDate: string;
  operationsSummary: OperationsSummary | null;
  dailyOperational: OperationalRollupDoc[];
  periodTotals: {
    newMembers: number;
    newSubscriptions: number;
    renewals: number;
    cancellations: number;
    freezes: number;
    classBookings: number;
    paymentsCount: number;
  };
  memberStatusCounts: {
    active: number;
    expiring: number;
    expired: number;
    frozen: number;
    none: number;
    total: number;
    totalDebtMembersCount: number;
    totalDebtAmountEgp: number;
  };
  subscriptionsBySport: SportSubscriptionStat[];
  subscriptionsByPlan: PlanSubscriptionStat[];
  coachWorkloads: CoachWorkloadStat[];
  classOccupancies: ClassOccupancyStat[];
  peakHourBuckets: PeakHourBucket[];
  attendanceAnalytics: AttendanceAnalyticsBlock;
  expiringSoonList: ExpiringMemberItem[];
  debtsList: MemberProfile[];
  atRiskList: AtRiskMemberItem[];
  /** STRICTLY ADMIN-ONLY — always null for Staff */
  adminFinancial: AdminFinancialReportBlock | null;
  /** Strictly Staff's own shift collections & closings — null for Admin */
  staffShiftSummary: StaffShiftReportBlock | null;
  generatedAtCairo: string;
}

function addDaysUtc(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function diffDaysUtc(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map((n) => Number.parseInt(n, 10));
  const [y2, m2, d2] = toKey.split('-').map((n) => Number.parseInt(n, 10));
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

function calcPctDelta(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function resolveReportDateRange(
  preset: ReportRangePreset,
  customStart?: string,
  customEnd?: string
): { startDate: string; endDate: string } {
  const today = getCairoTodayKey();
  if (preset === 'today') {
    return { startDate: today, endDate: today };
  }
  if (preset === 'week') {
    return { startDate: addDaysUtc(today, -6), endDate: today };
  }
  if (preset === 'month') {
    return { startDate: `${today.slice(0, 7)}-01`, endDate: today };
  }
  if (preset === 'year') {
    return { startDate: `${today.slice(0, 4)}-01-01`, endDate: today };
  }
  const s = customStart && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(customStart) ? customStart : addDaysUtc(today, -29);
  const e = customEnd && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(customEnd) ? customEnd : today;
  return s <= e ? { startDate: s, endDate: e } : { startDate: e, endDate: s };
}

/**
 * Loads operational reports for Admin & Staff, and financial/profit rollups STRICTLY for Admin only.
 * Zero composite indexes required; uses pre-aggregated summary & daily rollup docs to minimize reads.
 */
export async function loadReportsDashboard(
  viewer: UserAccount,
  startDate: string,
  endDate: string
): Promise<ReportsDashboardData> {
  if (viewer.role !== 'admin' && viewer.role !== 'staff') {
    throw new Error('عرض التقارير متاح لمدير النظام وموظف الاستقبال فقط.');
  }
  const isAdmin = viewer.role === 'admin' || hasPermission(viewer, 'reports.financial');
  const todayKey = getCairoTodayKey();

  const startMonth = startDate.slice(0, 7);
  const endMonth = endDate.slice(0, 7);
  const spanDays = Math.max(1, diffDaysUtc(startDate, endDate) + 1);

  try {
    // 1. Operational & Attendance Summary queries (allowed for Admin & Staff — zero salary/profit data)
    const [
      opsSnap,
      dailyOpsSnap,
      membersSnap,
      subsSnap,
      coachesSnap,
      classesSnap,
      attDailySnap,
      attMonthlySnap,
      bookingsSnap,
    ] = await Promise.all([
      getDoc(doc(db, 'summary', 'operations')),
      getDocs(
        query(
          collection(db, 'reportsDaily'),
          where('periodKey', '>=', startDate),
          where('periodKey', '<=', endDate),
          limit(400)
        )
      ),
      getDocs(query(collection(db, 'members'), limit(350))),
      getDocs(query(collection(db, 'subscriptions'), limit(350))),
      getDocs(query(collection(db, 'coaches'), limit(150))),
      getDocs(query(collection(db, 'classes'), where('active', '==', true), limit(200))),
      getDocs(
        query(
          collection(db, 'attendanceDaily'),
          where('periodKey', '>=', startDate),
          where('periodKey', '<=', endDate),
          limit(400)
        )
      ),
      getDocs(
        query(
          collection(db, 'attendanceMonthly'),
          where('periodKey', '>=', startMonth),
          where('periodKey', '<=', endMonth),
          limit(60)
        )
      ),
      getDocs(
        query(
          collection(db, 'bookings'),
          where('sessionDate', '>=', startDate),
          where('sessionDate', '<=', endDate),
          limit(500)
        )
      ),
    ]);

    const operationsSummary = opsSnap.exists() ? (opsSnap.data() as OperationsSummary) : null;
    const dailyOperational = dailyOpsSnap.docs
      .map((d) => d.data() as OperationalRollupDoc)
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey));

    const periodTotals = dailyOperational.reduce(
      (acc, d) => ({
        newMembers: acc.newMembers + (d.newMembers ?? 0),
        newSubscriptions: acc.newSubscriptions + (d.newSubscriptions ?? 0),
        renewals: acc.renewals + (d.renewals ?? 0),
        cancellations: acc.cancellations + (d.cancellations ?? 0),
        freezes: acc.freezes + (d.freezes ?? 0),
        classBookings: acc.classBookings + (d.classBookings ?? 0),
        paymentsCount: acc.paymentsCount + (d.paymentsCount ?? 0),
      }),
      {
        newMembers: 0,
        newSubscriptions: 0,
        renewals: 0,
        cancellations: 0,
        freezes: 0,
        classBookings: 0,
        paymentsCount: 0,
      }
    );

    const members = membersSnap.docs.map((d) => {
      const data = d.data() as MemberProfile;
      return { ...data, id: data.id || d.id };
    });
    const subscriptions = subsSnap.docs.map((d) => {
      const data = d.data() as MemberSubscriptionRecord;
      return { ...data, id: data.id || d.id };
    });
    const coaches = coachesSnap.docs.map((d) => {
      const data = d.data() as CoachProfile;
      return { ...data, id: data.id || d.id };
    });
    const activeClasses = classesSnap.docs.map((d) => {
      const data = d.data() as GymClass;
      return { ...data, id: data.id || d.id };
    });

    // Member status breakdown & actionable lists
    const memberStatusCounts = {
      active: 0,
      expiring: 0,
      expired: 0,
      frozen: 0,
      none: 0,
      total: members.length,
      totalDebtMembersCount: 0,
      totalDebtAmountEgp: 0,
    };

    const expiringSoonList: ExpiringMemberItem[] = [];
    const debtsList: MemberProfile[] = [];
    const atRiskList: AtRiskMemberItem[] = [];

    for (const m of members) {
      if (m.subscriptionStatus === 'active') memberStatusCounts.active += 1;
      else if (m.subscriptionStatus === 'expiring') memberStatusCounts.expiring += 1;
      else if (m.subscriptionStatus === 'expired') memberStatusCounts.expired += 1;
      else if (m.subscriptionStatus === 'frozen') memberStatusCounts.frozen += 1;
      else memberStatusCounts.none += 1;

      if (m.totalDebtEgp > 0) {
        memberStatusCounts.totalDebtMembersCount += 1;
        memberStatusCounts.totalDebtAmountEgp += m.totalDebtEgp;
        debtsList.push(m);
      }

      // Expiring soon (within 7 days or <= 2 sessions)
      if (m.active && (m.subscriptionStatus === 'active' || m.subscriptionStatus === 'expiring')) {
        const daysLeft = m.subscriptionEndDate
          ? diffDaysUtc(todayKey, m.subscriptionEndDate)
          : null;
        const lowDays = daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;
        const lowSessions = m.remainingSessions > 0 && m.remainingSessions <= 2;

        if (m.subscriptionStatus === 'expiring' || lowDays || lowSessions) {
          const reason = lowSessions
            ? `متبقي ${m.remainingSessions} ${m.remainingSessions === 1 ? 'حصة' : 'حصص'}`
            : daysLeft !== null
              ? daysLeft === 0
                ? 'ينتهي اليوم'
                : `متبقي ${daysLeft} ${daysLeft === 1 ? 'يوم' : 'أيام'}`
              : 'قارب على الانتهاء';
          expiringSoonList.push({ member: m, daysRemaining: daysLeft, reason });
        }

        // At-risk: absent 10+ days (or no attendance recorded 10+ days after start)
        const refDate = m.lastAttendanceAt
          ? m.lastAttendanceAt.slice(0, 10)
          : m.startDate;
        if (refDate && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(refDate)) {
          const daysAbsent = diffDaysUtc(refDate, todayKey);
          if (daysAbsent >= 10) {
            atRiskList.push({
              member: m,
              daysAbsentOrExpired: daysAbsent,
              reason: m.lastAttendanceAt
                ? `غائب منذ ${daysAbsent} يوماً`
                : `لم يسجل حضوراً منذ ${daysAbsent} يوماً`,
            });
          }
        }
      } else if (m.active && m.subscriptionStatus === 'expired' && m.subscriptionEndDate) {
        const daysSinceExpiry = diffDaysUtc(m.subscriptionEndDate, todayKey);
        if (daysSinceExpiry >= 1 && daysSinceExpiry <= 30) {
          atRiskList.push({
            member: m,
            daysAbsentOrExpired: daysSinceExpiry,
            reason: `منتهي الاشتراك منذ ${daysSinceExpiry} يوماً`,
          });
        }
      }
    }

    expiringSoonList.sort(
      (a, b) => (a.daysRemaining ?? 99) - (b.daysRemaining ?? 99)
    );
    debtsList.sort((a, b) => b.totalDebtEgp - a.totalDebtEgp);
    atRiskList.sort((a, b) => b.daysAbsentOrExpired - a.daysAbsentOrExpired);

    // Subscriptions by Sport & Plan
    const sportMap = new Map<string, SportSubscriptionStat>();
    const planMap = new Map<string, PlanSubscriptionStat>();

    for (const sub of subscriptions) {
      if (sub.status === 'cancelled') continue;
      const isLive = sub.status === 'active' || sub.status === 'expiring';

      const pStat = planMap.get(sub.planId) ?? {
        planId: sub.planId,
        planName: sub.planName,
        count: 0,
      };
      pStat.count += 1;
      planMap.set(sub.planId, pStat);

      const sportCount = Math.max(1, sub.sportIds.length);
      sub.sportIds.forEach((sId, idx) => {
        const sName = sub.sportNames[idx] || 'نشاط رياضي';
        const existing = sportMap.get(sId) ?? {
          sportId: sId,
          sportName: sName,
          totalCount: 0,
          activeCount: 0,
          ...(isAdmin ? { revenueEgp: 0 } : {}),
        };
        existing.totalCount += 1;
        if (isLive) existing.activeCount += 1;
        if (isAdmin) {
          existing.revenueEgp =
            Math.round(((existing.revenueEgp ?? 0) + sub.paidAmountEgp / sportCount) * 100) / 100;
        }
        sportMap.set(sId, existing);
      });
    }

    const subscriptionsBySport = Array.from(sportMap.values()).sort(
      (a, b) => b.totalCount - a.totalCount
    );
    const subscriptionsByPlan = Array.from(planMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // Coach workload & Class occupancy
    const coachClassMap = new Map<
      string,
      { classes: number; minutes: number; capacity: number; booked: number }
    >();
    for (const cls of activeClasses) {
      const entry = coachClassMap.get(cls.coachId) ?? {
        classes: 0,
        minutes: 0,
        capacity: 0,
        booked: 0,
      };
      entry.classes += 1;
      entry.minutes += Math.max(0, cls.endMinutes - cls.startMinutes);
      entry.capacity += cls.capacity;
      entry.booked += cls.bookedCount;
      coachClassMap.set(cls.coachId, entry);
    }

    const coachWorkloads: CoachWorkloadStat[] = coaches
      .map((c) => {
        const stats = coachClassMap.get(c.id) ?? {
          classes: 0,
          minutes: 0,
          capacity: 0,
          booked: 0,
        };
        return {
          coachId: c.id,
          coachName: c.fullName,
          assignedTrainees: c.assignedTraineesCount || 0,
          weeklyClasses: stats.classes,
          weeklyHours: Math.round((stats.minutes / 60) * 10) / 10,
          totalCapacity: stats.capacity,
          totalBooked: stats.booked,
        };
      })
      .sort(
        (a, b) =>
          b.assignedTrainees + b.weeklyClasses * 3 - (a.assignedTrainees + a.weeklyClasses * 3)
      );

    const classOccupancies: ClassOccupancyStat[] = activeClasses
      .map((cls) => ({
        classId: cls.id,
        title: cls.title,
        sportName: cls.sportName,
        sportColor: cls.sportColor || '#C9A84C',
        coachName: cls.coachName,
        dayOfWeek: cls.dayOfWeek,
        startTime: cls.startTime,
        room: cls.room,
        capacity: cls.capacity,
        bookedCount: cls.bookedCount,
        waitlistCount: cls.waitlistCount,
        occupancyPct:
          cls.capacity > 0 ? Math.min(100, Math.round((cls.bookedCount / cls.capacity) * 100)) : 0,
      }))
      .sort((a, b) => b.occupancyPct - a.occupancyPct || b.bookedCount - a.bookedCount);

    // Peak Hours Distribution (4 Cairo dayparts)
    const buckets: PeakHourBucket[] = [
      { hourLabel: 'صباحاً (6 ص - 12 م)', hourStart: 6, classesCount: 0, bookedSeats: 0 },
      { hourLabel: 'ظهراً (12 م - 4 م)', hourStart: 12, classesCount: 0, bookedSeats: 0 },
      { hourLabel: 'مساءً (4 م - 8 م)', hourStart: 16, classesCount: 0, bookedSeats: 0 },
      { hourLabel: 'ليلاً (8 م - 12 ص)', hourStart: 20, classesCount: 0, bookedSeats: 0 },
    ];

    for (const cls of activeClasses) {
      const hr = Math.floor(cls.startMinutes / 60);
      const bucketIdx = hr < 12 ? 0 : hr < 16 ? 1 : hr < 20 ? 2 : 3;
      buckets[bucketIdx].classesCount += 1;
      buckets[bucketIdx].bookedSeats += cls.bookedCount;
    }

    // 1b. Attendance Daily & Monthly Rollup Analytics & Class No-Show Rate
    const attDailyDocs = attDailySnap.docs
      .map((d) => d.data() as AttendanceSummaryRollup)
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey));
    const attMonthlyDocs = attMonthlySnap.docs
      .map((d) => d.data() as AttendanceSummaryRollup)
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey));

    const toTrendPoint = (d: AttendanceSummaryRollup): AttendanceDailyTrendPoint => ({
      periodKey: d.periodKey,
      totalCheckIns: Math.max(0, d.totalCheckIns ?? 0),
      totalCheckOuts: Math.max(0, d.totalCheckOuts ?? 0),
      autoClosedCount: Math.max(0, d.autoClosedCount ?? 0),
      voidedCount: Math.max(0, d.voidedCount ?? 0),
    });

    const dailyTrend: AttendanceDailyTrendPoint[] = attDailyDocs.map(toTrendPoint);
    const monthlyTrend: AttendanceDailyTrendPoint[] = attMonthlyDocs.map(toTrendPoint);

    const kpiRollupSource =
      (spanDays > 380 || attDailyDocs.length >= 400) && attMonthlyDocs.length > 0
        ? attMonthlyDocs
        : attDailyDocs;

    const hourSums = Array.from({ length: 24 }, () => 0);
    let totalAttCheckIns = 0;
    let totalAttCheckOuts = 0;
    let totalAutoClosed = 0;
    let totalAttVoided = 0;
    let qrCheckIns = 0;
    let personalQrCheckIns = 0;
    let manualCheckIns = 0;

    for (const d of kpiRollupSource) {
      totalAttCheckIns += Math.max(0, d.totalCheckIns ?? 0);
      totalAttCheckOuts += Math.max(0, d.totalCheckOuts ?? 0);
      totalAutoClosed += Math.max(0, d.autoClosedCount ?? 0);
      totalAttVoided += Math.max(0, d.voidedCount ?? 0);
      qrCheckIns += Math.max(0, d.qrCheckIns ?? 0);
      personalQrCheckIns += Math.max(0, d.personalQrCheckIns ?? 0);
      manualCheckIns += Math.max(0, d.manualCheckIns ?? 0);

      if (d.hourCounts) {
        Object.entries(d.hourCounts).forEach(([hrKey, cnt]) => {
          const hrNum = Number.parseInt(hrKey, 10);
          if (hrNum >= 0 && hrNum <= 23 && typeof cnt === 'number' && cnt > 0) {
            hourSums[hrNum] += cnt;
          }
        });
      }
    }

    const peakHourCount = Math.max(0, ...hourSums);
    const peakHour =
      peakHourCount > 0 ? hourSums.findIndex((c) => c === peakHourCount) : null;

    const hourHeatMap: HourlyHeatMapCell[] = hourSums.map((cnt, hr) => {
      const period = hr >= 12 ? 'م' : 'ص';
      const h12 = hr % 12 === 0 ? 12 : hr % 12;
      return {
        hour: hr,
        label: `${h12} ${period}`,
        count: cnt,
        pctOfPeak: peakHourCount > 0 ? Math.round((cnt / peakHourCount) * 100) : 0,
      };
    });

    const activeMembersTotal = Math.max(
      0,
      memberStatusCounts.active + memberStatusCounts.expiring
    );
    const avgVisitsPerActiveMember =
      activeMembersTotal > 0 ? Math.round((totalAttCheckIns / activeMembersTotal) * 10) / 10 : 0;

    let bookingsTotal = 0;
    let bookingsAttended = 0;
    let bookingsNoShow = 0;
    bookingsSnap.docs.forEach((d) => {
      const b = d.data() as ClassBooking;
      if (b.status === 'cancelled' || b.status === 'waitlisted') return;
      bookingsTotal += 1;
      if (b.status === 'attended') {
        bookingsAttended += 1;
      } else if (b.status === 'no_show' || (b.status === 'booked' && b.sessionDate < todayKey)) {
        bookingsNoShow += 1;
      }
    });
    const evaluatedBookings = bookingsAttended + bookingsNoShow;
    const noShowRatePct =
      evaluatedBookings > 0 ? Math.round((bookingsNoShow / evaluatedBookings) * 1000) / 10 : null;

    const attendanceAnalytics: AttendanceAnalyticsBlock = {
      totalCheckIns: totalAttCheckIns,
      totalCheckOuts: totalAttCheckOuts,
      autoClosedCount: totalAutoClosed,
      voidedCount: totalAttVoided,
      qrCheckIns,
      personalQrCheckIns,
      manualCheckIns,
      avgVisitsPerActiveMember,
      dailyTrend,
      monthlyTrend,
      hourHeatMap,
      peakHour,
      peakHourCount,
      bookingsTotal,
      bookingsAttended,
      bookingsNoShow,
      noShowRatePct,
    };

    // 2. STRICTLY ADMIN-ONLY FINANCIAL ROLLUPS (NEVER queried for Staff!)
    let adminFinancial: AdminFinancialReportBlock | null = null;
    if (isAdmin) {
      const spanDays = Math.max(1, diffDaysUtc(startDate, endDate) + 1);
      const prevEndDate = addDaysUtc(startDate, -1);
      const prevStartDate = addDaysUtc(prevEndDate, -(spanDays - 1));
      const startMonth = startDate.slice(0, 7);
      const endMonth = endDate.slice(0, 7);
      const prevStartMonth = prevStartDate.slice(0, 7);
      const prevEndMonth = prevEndDate.slice(0, 7);

      const [
        finSummarySnap,
        dailyFinSnap,
        monthlyFinSnap,
        prevFinSnap,
        expensesSnap,
        paymentsSnap,
        legacyOtherSnap,
      ] = await Promise.all([
        getDoc(doc(db, 'summary', 'finance')),
        getDocs(
          query(
            collection(db, 'financeDaily'),
            where('periodKey', '>=', startDate),
            where('periodKey', '<=', endDate),
            limit(400)
          )
        ),
        getDocs(
          query(
            collection(db, 'financeMonthly'),
            where('periodKey', '>=', startMonth),
            where('periodKey', '<=', endMonth),
            limit(60)
          )
        ),
        spanDays <= 380
          ? getDocs(
              query(
                collection(db, 'financeDaily'),
                where('periodKey', '>=', prevStartDate),
                where('periodKey', '<=', prevEndDate),
                limit(400)
              )
            )
          : getDocs(
              query(
                collection(db, 'financeMonthly'),
                where('periodKey', '>=', prevStartMonth),
                where('periodKey', '<=', prevEndMonth),
                limit(60)
              )
            ),
        getDocs(
          query(
            collection(db, 'expenses'),
            where('expenseDate', '>=', startDate),
            where('expenseDate', '<=', endDate),
            limit(500)
          )
        ),
        getDocs(
          query(
            collection(db, 'payments'),
            where('paymentDate', '>=', startDate),
            where('paymentDate', '<=', endDate),
            limit(500)
          )
        ),
        getDocs(
          query(
            collection(db, 'otherIncome'),
            where('incomeDate', '>=', startDate),
            where('incomeDate', '<=', endDate),
            limit(300)
          )
        ),
      ]);

      const financeSummary = finSummarySnap.exists()
        ? (finSummarySnap.data() as FinanceSummaryDoc)
        : null;
      const dailySeries = dailyFinSnap.docs
        .map((d) => d.data() as FinancialRollupDoc)
        .sort((a, b) => a.periodKey.localeCompare(b.periodKey));
      const monthlySeries = monthlyFinSnap.docs
        .map((d) => d.data() as FinancialRollupDoc)
        .sort((a, b) => a.periodKey.localeCompare(b.periodKey));

      const sourceRollups =
        spanDays > 380 || dailySeries.length >= 400 ? monthlySeries : dailySeries;

      const sums = sourceRollups.reduce(
        (acc, d) => ({
          revenue: acc.revenue + Math.max(0, d.revenueEgp ?? 0),
          otherIncome: acc.otherIncome + Math.max(0, d.otherIncomeEgp ?? 0),
          expenses: acc.expenses + Math.max(0, d.expensesEgp ?? 0),
          payouts: acc.payouts + Math.max(0, d.coachPayoutsEgp ?? 0),
          cash: acc.cash + Math.max(0, d.cashEgp ?? 0),
          vodafone: acc.vodafone + Math.max(0, d.vodafoneCashEgp ?? 0),
          instapay: acc.instapay + Math.max(0, d.instapayEgp ?? 0),
          card: acc.card + Math.max(0, d.cardEgp ?? 0),
          voided: acc.voided + Math.max(0, d.voidedEgp ?? 0),
          discounts: acc.discounts + Math.max(0, d.discountsEgp ?? 0),
          debtsAdded: acc.debtsAdded + Math.max(0, d.debtsAddedEgp ?? 0),
          debtsCollected: acc.debtsCollected + Math.max(0, d.debtsCollectedEgp ?? 0),
        }),
        {
          revenue: 0,
          otherIncome: 0,
          expenses: 0,
          payouts: 0,
          cash: 0,
          vodafone: 0,
          instapay: 0,
          card: 0,
          voided: 0,
          discounts: 0,
          debtsAdded: 0,
          debtsCollected: 0,
        }
      );

      const periodRevenueEgp = Math.round(sums.revenue);
      const periodOtherIncomeEgp = Math.round(sums.otherIncome);
      const periodSubscriptionRevenueEgp = Math.max(0, periodRevenueEgp - periodOtherIncomeEgp);
      const periodExpensesEgp = Math.round(sums.expenses);
      const periodCoachPayoutsEgp = Math.round(sums.payouts);
      const periodTotalOutflowEgp = periodExpensesEgp + periodCoachPayoutsEgp;
      const periodNetProfitEgp = periodRevenueEgp - periodTotalOutflowEgp;
      const profitMarginPct =
        periodRevenueEgp > 0 ? Math.round((periodNetProfitEgp / periodRevenueEgp) * 1000) / 10 : 0;

      const activeMembersCount = Math.max(
        0,
        memberStatusCounts.active + memberStatusCounts.expiring
      );
      const averageRevenuePerActiveMemberEgp =
        activeMembersCount > 0 ? Math.round(periodRevenueEgp / activeMembersCount) : 0;

      let prevRevenueEgp = 0;
      let prevOutflowEgp = 0;
      prevFinSnap.docs.forEach((d) => {
        const row = d.data() as FinancialRollupDoc;
        prevRevenueEgp += Math.max(0, row.revenueEgp ?? 0);
        prevOutflowEgp += Math.max(0, row.expensesEgp ?? 0) + Math.max(0, row.coachPayoutsEgp ?? 0);
      });
      prevRevenueEgp = Math.round(prevRevenueEgp);
      prevOutflowEgp = Math.round(prevOutflowEgp);
      const prevNetProfitEgp = prevRevenueEgp - prevOutflowEgp;

      // Expenses by category
      const expCatMap = new Map<string, { labelAr: string; amount: number; count: number }>();
      expensesSnap.docs.forEach((d) => {
        const exp = d.data() as ExpenseRecord;
        if (exp.status !== 'completed') return;
        const key = exp.category || 'other';
        const fallbackLabel =
          (EXPENSE_CATEGORY_LABELS_AR as Record<string, string>)[key] || key;
        const cur = expCatMap.get(key) ?? {
          labelAr: exp.categoryName || fallbackLabel,
          amount: 0,
          count: 0,
        };
        cur.amount += Math.round(exp.amountEgp);
        cur.count += 1;
        expCatMap.set(key, cur);
      });
      const expTotal = Array.from(expCatMap.values()).reduce((s, v) => s + v.amount, 0);
      const expensesByCategory: ReportCategoryStat[] = Array.from(expCatMap.entries())
        .map(([key, v]) => ({
          key,
          labelAr: v.labelAr,
          amountEgp: v.amount,
          count: v.count,
          pct: expTotal > 0 ? Math.round((v.amount / expTotal) * 100) : 0,
        }))
        .sort((a, b) => b.amountEgp - a.amountEgp);

      // Other income by category (unified payments + legacy otherIncome)
      const incCatMap = new Map<string, { labelAr: string; amount: number; count: number }>();
      paymentsSnap.docs.forEach((d) => {
        const p = d.data() as PaymentRecord;
        if (p.status !== 'completed' || p.kind !== 'other' || p.amountEgp <= 0) return;
        const key = p.categoryId || p.categoryName || 'other';
        const cur = incCatMap.get(key) ?? {
          labelAr: p.categoryName || 'إيرادات أخرى',
          amount: 0,
          count: 0,
        };
        cur.amount += Math.round(p.amountEgp);
        cur.count += 1;
        incCatMap.set(key, cur);
      });
      legacyOtherSnap.docs.forEach((d) => {
        const inc = d.data() as OtherIncomeRecord;
        if (inc.status !== 'completed') return;
        const key = `legacy_${inc.category}`;
        const cur = incCatMap.get(key) ?? {
          labelAr: OTHER_INCOME_CATEGORY_LABELS_AR[inc.category] || 'إيرادات أخرى',
          amount: 0,
          count: 0,
        };
        cur.amount += Math.round(inc.amountEgp);
        cur.count += 1;
        incCatMap.set(key, cur);
      });
      const incTotal = Array.from(incCatMap.values()).reduce((s, v) => s + v.amount, 0);
      const otherIncomeByCategory: ReportCategoryStat[] = Array.from(incCatMap.entries())
        .map(([key, v]) => ({
          key,
          labelAr: v.labelAr,
          amountEgp: v.amount,
          count: v.count,
          pct: incTotal > 0 ? Math.round((v.amount / incTotal) * 100) : 0,
        }))
        .sort((a, b) => b.amountEgp - a.amountEgp);

      adminFinancial = {
        financeSummary,
        dailySeries,
        monthlySeries,
        periodRevenueEgp,
        periodSubscriptionRevenueEgp,
        periodOtherIncomeEgp,
        periodExpensesEgp,
        periodCoachPayoutsEgp,
        periodTotalOutflowEgp,
        periodNetProfitEgp,
        profitMarginPct,
        averageRevenuePerActiveMemberEgp,
        periodCashEgp: Math.round(sums.cash),
        periodVodafoneCashEgp: Math.round(sums.vodafone),
        periodInstapayEgp: Math.round(sums.instapay),
        periodCardEgp: Math.round(sums.card),
        periodVoidedEgp: Math.round(sums.voided),
        periodDiscountsEgp: Math.round(sums.discounts),
        periodDebtsAddedEgp: Math.round(sums.debtsAdded),
        periodDebtsCollectedEgp: Math.round(sums.debtsCollected),
        expensesByCategory,
        otherIncomeByCategory,
        comparison: {
          prevStartDate,
          prevEndDate,
          prevRevenueEgp,
          revenueChangePct: calcPctDelta(periodRevenueEgp, prevRevenueEgp),
          prevOutflowEgp,
          outflowChangePct: calcPctDelta(periodTotalOutflowEgp, prevOutflowEgp),
          prevNetProfitEgp,
          netProfitChangePct: calcPctDelta(periodNetProfitEgp, prevNetProfitEgp),
        },
      };
    }

    // 3. STRICTLY STAFF OWN SHIFT SUMMARY (never touches /summary/finance, rollups, or payroll)
    let staffShiftSummary: StaffShiftReportBlock | null = null;
    if (!isAdmin) {
      const [ownPaymentsSnap, ownExpensesSnap, ownClosingsSnap] = await Promise.all([
        getDocs(query(collection(db, 'payments'), where('createdBy', '==', viewer.uid), limit(400))),
        getDocs(query(collection(db, 'expenses'), where('createdBy', '==', viewer.uid), limit(300))),
        getDocs(query(collection(db, 'cashClosings'), where('closedBy', '==', viewer.uid), limit(60))),
      ]);

      let totalCollectedEgp = 0;
      let paymentsCount = 0;
      let cashCollectedEgp = 0;
      let vodafoneCashCollectedEgp = 0;
      let instapayCollectedEgp = 0;
      let cardCollectedEgp = 0;

      ownPaymentsSnap.docs.forEach((d) => {
        const p = d.data() as PaymentRecord;
        if (p.status !== 'completed' || p.kind === 'reversal' || p.amountEgp <= 0) return;
        if (p.paymentDate < startDate || p.paymentDate > endDate) return;
        const amt = Math.round(p.amountEgp);
        totalCollectedEgp += amt;
        paymentsCount += 1;
        if (p.method === 'cash') cashCollectedEgp += amt;
        else if (p.method === 'vodafone_cash') vodafoneCashCollectedEgp += amt;
        else if (p.method === 'instapay') instapayCollectedEgp += amt;
        else if (p.method === 'card') cardCollectedEgp += amt;
      });

      let ownExpensesCompletedEgp = 0;
      let ownExpensesPendingCount = 0;
      ownExpensesSnap.docs.forEach((d) => {
        const e = d.data() as ExpenseRecord;
        if (e.expenseDate < startDate || e.expenseDate > endDate) return;
        if (e.status === 'completed') ownExpensesCompletedEgp += Math.round(e.amountEgp);
        else if (e.status === 'pending') ownExpensesPendingCount += 1;
      });

      const closingsInRange = ownClosingsSnap.docs
        .map((d) => d.data() as CashClosingRecord)
        .filter((c) => c.status === 'closed' && c.closingDate >= startDate && c.closingDate <= endDate)
        .sort((a, b) => b.closingDate.localeCompare(a.closingDate));

      const latestClosing = closingsInRange[0] ?? null;

      staffShiftSummary = {
        totalCollectedEgp,
        paymentsCount,
        cashCollectedEgp,
        vodafoneCashCollectedEgp,
        instapayCollectedEgp,
        cardCollectedEgp,
        ownExpensesCompletedEgp,
        ownExpensesPendingCount,
        closingsCount: closingsInRange.length,
        lastClosingDate: latestClosing ? latestClosing.closingDate : '',
        lastClosingDrawerEgp: latestClosing ? latestClosing.actualDrawerCashEgp : 0,
        lastClosingVarianceEgp: latestClosing ? latestClosing.varianceEgp : 0,
      };
    }

    const generatedAtCairo = new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

    return {
      startDate,
      endDate,
      operationsSummary,
      dailyOperational,
      periodTotals,
      memberStatusCounts,
      subscriptionsBySport,
      subscriptionsByPlan,
      coachWorkloads,
      classOccupancies,
      peakHourBuckets: buckets,
      attendanceAnalytics,
      expiringSoonList,
      debtsList,
      atRiskList,
      adminFinancial,
      staffShiftSummary,
      generatedAtCairo,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reportsDaily');
  }
}
