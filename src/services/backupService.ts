import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  startAfter,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  resolveSystemSettings,
  type SystemSettings,
  type UserAccount,
} from '../types/auth';
import type {
  AttendanceRecord,
  CoachProfile,
  GymClass,
  GymCrowdSummary,
  MemberProfile,
  MemberSubscriptionRecord,
  SportActivity,
  SubscriptionPlan,
} from '../types/gym';
import { getCairoTodayKey } from '../utils/validation';
import { getCairoCurrentHour } from './attendanceService';
import {
  rebuildFinanceSummariesAdminOnly,
  type RebuildSummariesResult,
} from './financeService';
import { computeSubscriptionStatus } from './subscriptionsService';

const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MONTH_KEY_REGEX = /^[0-9]{4}-[0-9]{2}$/;
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function assertAdminOnly(actor: UserAccount, actionLabel: string): void {
  if (!actor || actor.role !== 'admin') {
    throw new Error(`صلاحية «${actionLabel}» مخصصة لمدير النظام فقط.`);
  }
}

async function fetchBoundedCollection<T extends Record<string, unknown> = Record<string, unknown>>(
  colName: string,
  maxTotal = 5000
): Promise<T[]> {
  const results: T[] = [];
  let cursor: QueryDocumentSnapshot | null = null;
  while (results.length < maxTotal) {
    const pageConstraints: QueryConstraint[] = cursor
      ? [startAfter(cursor), limit(500)]
      : [limit(500)];
    const snap = await getDocs(query(collection(db, colName), ...pageConstraints));
    snap.docs.forEach((d) => {
      results.push({ ...(d.data() as Record<string, unknown>), id: d.id } as unknown as T);
    });
    if (snap.docs.length < 500) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return results;
}

function serializeFirestoreValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (
    typeof val === 'object' &&
    'toDate' in (val as Record<string, unknown>) &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return String(val);
    }
  }
  if (Array.isArray(val)) {
    return val.map((item) => serializeFirestoreValue(item));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

function sanitizeUserForBackup(raw: Record<string, unknown>): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...raw };
  // Never export internal opaque auth email credentials
  delete clone.authEmail;
  return serializeFirestoreValue(clone) as Record<string, unknown>;
}

// ============================================================================
// 1. Extended Attendance & Operations Summary Rebuild (Admin-only)
// ============================================================================

interface AttendanceBucket {
  periodKey: string;
  totalCheckIns: number;
  totalCheckOuts: number;
  qrCheckIns: number;
  personalQrCheckIns: number;
  manualCheckIns: number;
  autoClosedCount: number;
  voidedCount: number;
  hourCounts: Record<string, number>;
  sportCounts: Record<string, number>;
}

function createEmptyAttendanceBucket(periodKey: string): AttendanceBucket {
  return {
    periodKey,
    totalCheckIns: 0,
    totalCheckOuts: 0,
    qrCheckIns: 0,
    personalQrCheckIns: 0,
    manualCheckIns: 0,
    autoClosedCount: 0,
    voidedCount: 0,
    hourCounts: {},
    sportCounts: {},
  };
}

function getOrCreateAttendanceBucket(
  map: Map<string, AttendanceBucket>,
  key: string
): AttendanceBucket {
  let b = map.get(key);
  if (!b) {
    b = createEmptyAttendanceBucket(key);
    map.set(key, b);
  }
  return b;
}

export interface AttendanceRebuildResult {
  attendanceScanned: number;
  dailyDocsUpdated: number;
  monthlyDocsUpdated: number;
  totalValidCheckIns: number;
  totalVoidedCheckIns: number;
  todayCheckIns: number;
  queuedOffline: boolean;
}

export interface FullSummaryRebuildResult {
  finance: RebuildSummariesResult;
  attendance: AttendanceRebuildResult;
}

/**
 * Strictly Admin-only full rebuild of /attendanceDaily/*, /attendanceMonthly/*,
 * /summary/operations, /summary/gymCrowd, and checkIns on /reportsDaily & /reportsMonthly.
 */
export async function rebuildAttendanceAndOpsSummariesAdminOnly(
  actor: UserAccount,
  onProgress?: (stepLabel: string, pct: number) => void
): Promise<AttendanceRebuildResult> {
  assertAdminOnly(actor, 'إعادة بناء ملخصات الحضور والتشغيل');
  const todayKey = getCairoTodayKey();
  const currentHour = getCairoCurrentHour();
  const prevHour = currentHour > 0 ? currentHour - 1 : -1;

  try {
    onProgress?.('جاري قراءة سجلات الحضور والانصراف وبيانات التشغيل...', 55);

    const [
      attendanceRecords,
      sports,
      plans,
      members,
      subscriptions,
      coaches,
      classes,
      settingsSnap,
      crowdSnap,
      existingAttDailySnap,
      existingAttMonthlySnap,
    ] = await Promise.all([
      fetchBoundedCollection<AttendanceRecord & Record<string, unknown>>('attendance'),
      fetchBoundedCollection<SportActivity & Record<string, unknown>>('sports', 500),
      fetchBoundedCollection<SubscriptionPlan & Record<string, unknown>>('plans', 500),
      fetchBoundedCollection<MemberProfile & Record<string, unknown>>('members'),
      fetchBoundedCollection<MemberSubscriptionRecord & Record<string, unknown>>('subscriptions'),
      fetchBoundedCollection<CoachProfile & Record<string, unknown>>('coaches', 500),
      fetchBoundedCollection<GymClass & Record<string, unknown>>('classes', 500),
      getDoc(doc(db, 'system', 'settings')),
      getDoc(doc(db, 'summary', 'gymCrowd')),
      getDocs(query(collection(db, 'attendanceDaily'), limit(2500))),
      getDocs(query(collection(db, 'attendanceMonthly'), limit(500))),
    ]);

    onProgress?.('جاري تجميع إحصائيات الحضور اليومية والشهرية...', 72);

    const dailyMap = new Map<string, AttendanceBucket>();
    const monthlyMap = new Map<string, AttendanceBucket>();

    let totalValidCheckIns = 0;
    let totalVoidedCheckIns = 0;

    for (const rec of attendanceRecords) {
      const dateKey = DATE_KEY_REGEX.test(rec.checkInDate) ? rec.checkInDate : todayKey;
      const monthKey = dateKey.slice(0, 7);
      const dBucket = getOrCreateAttendanceBucket(dailyMap, dateKey);
      const mBucket = getOrCreateAttendanceBucket(monthlyMap, monthKey);

      if (rec.status === 'voided') {
        dBucket.voidedCount += 1;
        mBucket.voidedCount += 1;
        totalVoidedCheckIns += 1;
        continue;
      }

      if (rec.status !== 'valid') continue;

      totalValidCheckIns += 1;
      dBucket.totalCheckIns += 1;
      mBucket.totalCheckIns += 1;

      if (rec.method === 'qr') {
        dBucket.qrCheckIns += 1;
        mBucket.qrCheckIns += 1;
      } else if (rec.method === 'personal_qr') {
        dBucket.personalQrCheckIns += 1;
        mBucket.personalQrCheckIns += 1;
      } else {
        dBucket.manualCheckIns += 1;
        mBucket.manualCheckIns += 1;
      }

      if (rec.visitStatus === 'closed' || rec.visitStatus === 'auto_closed') {
        dBucket.totalCheckOuts += 1;
        mBucket.totalCheckOuts += 1;
      }

      if (rec.visitStatus === 'auto_closed' || rec.checkOutMethod === 'auto') {
        dBucket.autoClosedCount += 1;
        mBucket.autoClosedCount += 1;
      }

      const hr = Number.isFinite(rec.checkInHour)
        ? Math.min(23, Math.max(0, Math.round(rec.checkInHour)))
        : 12;
      const hrKey = String(hr);
      dBucket.hourCounts[hrKey] = (dBucket.hourCounts[hrKey] ?? 0) + 1;
      mBucket.hourCounts[hrKey] = (mBucket.hourCounts[hrKey] ?? 0) + 1;

      if (rec.sportId && VALID_ID_REGEX.test(rec.sportId)) {
        dBucket.sportCounts[rec.sportId] = (dBucket.sportCounts[rec.sportId] ?? 0) + 1;
        mBucket.sportCounts[rec.sportId] = (mBucket.sportCounts[rec.sportId] ?? 0) + 1;
      }
    }

    // Zero stale rollups that no longer have records (hard delete is forbidden)
    existingAttDailySnap.docs.forEach((d) => {
      if (DATE_KEY_REGEX.test(d.id) && !dailyMap.has(d.id)) {
        dailyMap.set(d.id, createEmptyAttendanceBucket(d.id));
      }
    });
    existingAttMonthlySnap.docs.forEach((d) => {
      if (MONTH_KEY_REGEX.test(d.id) && !monthlyMap.has(d.id)) {
        monthlyMap.set(d.id, createEmptyAttendanceBucket(d.id));
      }
    });

    // Recompute summary/operations cleanly
    let activeMembers = 0;
    let expiringMembers = 0;
    let expiredMembers = 0;
    let frozenMembers = 0;
    for (const m of members) {
      if (m.subscriptionStatus === 'active') activeMembers += 1;
      else if (m.subscriptionStatus === 'expiring') expiringMembers += 1;
      else if (m.subscriptionStatus === 'expired') expiredMembers += 1;
      else if (m.subscriptionStatus === 'frozen') frozenMembers += 1;
    }

    let activeSubscriptions = 0;
    for (const s of subscriptions) {
      const liveStatus = computeSubscriptionStatus(s, todayKey);
      if (liveStatus === 'active' || liveStatus === 'expiring') {
        activeSubscriptions += 1;
      }
    }

    const operationsDoc = {
      totalSports: sports.length,
      activeSports: sports.filter((s) => s.active).length,
      totalPlans: plans.length,
      activePlans: plans.filter((p) => p.active).length,
      totalMembers: members.length,
      activeMembers,
      expiringMembers,
      expiredMembers,
      frozenMembers,
      activeSubscriptions,
      totalCoaches: coaches.filter((c) => c.active).length,
      activeClasses: classes.filter((c) => c.active).length,
    };

    // Recompute summary/gymCrowd cleanly
    const resolvedSettings = resolveSystemSettings(
      settingsSnap.exists() ? (settingsSnap.data() as SystemSettings) : null
    );
    const prevCrowd = crowdSnap.exists() ? (crowdSnap.data() as GymCrowdSummary) : null;
    const manualOverrideCount =
      prevCrowd &&
      typeof prevCrowd.manualOverrideCount === 'number' &&
      prevCrowd.manualOverrideCount >= -1 &&
      prevCrowd.manualOverrideCount <= 1000
        ? Math.round(prevCrowd.manualOverrideCount)
        : -1;
    const todayBucket = dailyMap.get(todayKey);
    const todayCheckIns = todayBucket?.totalCheckIns ?? 0;

    const crowdDoc = {
      dateKey: todayKey,
      capacity: Math.min(1000, Math.max(10, resolvedSettings.gymCapacity)),
      todayTotalCheckIns: Math.min(10000, Math.max(0, todayCheckIns)),
      activeHour: currentHour,
      activeHourCount: Math.min(1000, todayBucket?.hourCounts[String(currentHour)] ?? 0),
      prevHour,
      prevHourCount:
        prevHour >= 0 ? Math.min(1000, todayBucket?.hourCounts[String(prevHour)] ?? 0) : 0,
      manualOverrideCount,
    };

    type WriteTask =
      | { kind: 'operations'; data: Record<string, unknown> }
      | { kind: 'crowd'; data: Record<string, unknown> }
      | { kind: 'attDaily'; id: string; data: AttendanceBucket }
      | { kind: 'attMonthly'; id: string; data: AttendanceBucket }
      | { kind: 'repDaily'; id: string; checkIns: number }
      | { kind: 'repMonthly'; id: string; checkIns: number };

    const tasks: WriteTask[] = [
      { kind: 'operations', data: operationsDoc },
      { kind: 'crowd', data: crowdDoc },
    ];

    for (const [dateKey, b] of dailyMap.entries()) {
      if (!DATE_KEY_REGEX.test(dateKey)) continue;
      tasks.push({ kind: 'attDaily', id: dateKey, data: b });
      tasks.push({ kind: 'repDaily', id: dateKey, checkIns: b.totalCheckIns });
    }
    for (const [monthKey, b] of monthlyMap.entries()) {
      if (!MONTH_KEY_REGEX.test(monthKey)) continue;
      tasks.push({ kind: 'attMonthly', id: monthKey, data: b });
      tasks.push({ kind: 'repMonthly', id: monthKey, checkIns: b.totalCheckIns });
    }

    const chunkSize = 360;
    const totalChunks = Math.max(1, Math.ceil(tasks.length / chunkSize));
    let anyQueuedOffline = false;

    for (let i = 0; i < totalChunks; i++) {
      const slice = tasks.slice(i * chunkSize, (i + 1) * chunkSize);
      const pct = Math.min(98, 76 + Math.round(((i + 1) / totalChunks) * 22));
      onProgress?.(`جاري حفظ ملخصات الحضور والتشغيل (دفعة ${i + 1} من ${totalChunks})...`, pct);

      const batch = writeBatch(db);
      const now = serverTimestamp();

      for (const t of slice) {
        if (t.kind === 'operations') {
          batch.set(doc(db, 'summary', 'operations'), { ...t.data, updatedAt: now });
        } else if (t.kind === 'crowd') {
          batch.set(doc(db, 'summary', 'gymCrowd'), { ...t.data, updatedAt: now });
        } else if (t.kind === 'attDaily') {
          batch.set(doc(db, 'attendanceDaily', t.id), { ...t.data, updatedAt: now });
        } else if (t.kind === 'attMonthly') {
          batch.set(doc(db, 'attendanceMonthly', t.id), { ...t.data, updatedAt: now });
        } else if (t.kind === 'repDaily') {
          batch.set(
            doc(db, 'reportsDaily', t.id),
            { periodKey: t.id, checkIns: t.checkIns, updatedAt: now },
            { merge: true }
          );
        } else if (t.kind === 'repMonthly') {
          batch.set(
            doc(db, 'reportsMonthly', t.id),
            { periodKey: t.id, checkIns: t.checkIns, updatedAt: now },
            { merge: true }
          );
        }
      }

      if (i === totalChunks - 1) {
        batch.set(doc(collection(db, 'auditLogs')), {
          actorUid: actor.uid,
          actorName: actor.fullName || actor.username,
          actorRole: 'admin',
          action: 'ATTENDANCE_SUMMARIES_REBUILT',
          targetUid: 'attendance_summaries',
          targetLabel: 'attendanceDaily, attendanceMonthly & operations',
          details: `إعادة بناء ملخصات الحضور والتشغيل (${attendanceRecords.length} سجل حضور -> ${totalValidCheckIns} زيارة صالحة، ${totalVoidedCheckIns} ملغاة، ${dailyMap.size} يوم، ${monthlyMap.size} شهر).`,
          createdAt: now,
        });
      }

      const { queuedOffline } = await commitBatchWithSyncState(
        batch,
        OperationType.WRITE,
        'attendanceDaily'
      );
      if (queuedOffline) anyQueuedOffline = true;
    }

    onProgress?.('اكتملت إعادة بناء جميع الملخصات بنجاح.', 100);

    return {
      attendanceScanned: attendanceRecords.length,
      dailyDocsUpdated: dailyMap.size,
      monthlyDocsUpdated: monthlyMap.size,
      totalValidCheckIns,
      totalVoidedCheckIns,
      todayCheckIns,
      queuedOffline: anyQueuedOffline,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'attendanceDaily');
    throw error;
  }
}

/**
 * Rebuilds BOTH financial summaries and attendance/operational summaries in sequence.
 */
export async function rebuildAllSummariesAdminOnly(
  actor: UserAccount,
  onProgress?: (stepLabel: string, pct: number) => void
): Promise<FullSummaryRebuildResult> {
  assertAdminOnly(actor, 'إعادة بناء جميع الملخصات');

  const finance = await rebuildFinanceSummariesAdminOnly(actor, (label, pct) => {
    onProgress?.(label, Math.round(pct * 0.5));
  });

  const attendance = await rebuildAttendanceAndOpsSummariesAdminOnly(actor, (label, pct) => {
    onProgress?.(label, Math.max(50, pct));
  });

  return { finance, attendance };
}

// ============================================================================
// 2. Full Admin Backup Export (JSON + Multi-Sheet RTL Excel)
// ============================================================================

interface FullBackupDataset {
  exportedAtIso: string;
  exportedBy: string;
  todayCairo: string;
  system: {
    settings: Record<string, unknown> | null;
    financeSettings: Record<string, unknown> | null;
    summaryOperations: Record<string, unknown> | null;
    summaryFinance: Record<string, unknown> | null;
    summaryAccounts: Record<string, unknown> | null;
    summaryGymCrowd: Record<string, unknown> | null;
  };
  collections: {
    users: Record<string, unknown>[];
    sports: Record<string, unknown>[];
    plans: Record<string, unknown>[];
    members: Record<string, unknown>[];
    coaches: Record<string, unknown>[];
    subscriptions: Record<string, unknown>[];
    payments: Record<string, unknown>[];
    otherIncome: Record<string, unknown>[];
    expenses: Record<string, unknown>[];
    incomeCategories: Record<string, unknown>[];
    expenseCategories: Record<string, unknown>[];
    installments: Record<string, unknown>[];
    coachCompensation: Record<string, unknown>[];
    coachPayouts: Record<string, unknown>[];
    payrollRuns: Record<string, unknown>[];
    payrollItems: Record<string, unknown>[];
    advances: Record<string, unknown>[];
    deliveredClasses: Record<string, unknown>[];
    cashClosings: Record<string, unknown>[];
    classes: Record<string, unknown>[];
    bookings: Record<string, unknown>[];
    attendance: Record<string, unknown>[];
    openVisits: Record<string, unknown>[];
    attendanceCorrections: Record<string, unknown>[];
    attendanceDaily: Record<string, unknown>[];
    attendanceMonthly: Record<string, unknown>[];
    financeDaily: Record<string, unknown>[];
    financeMonthly: Record<string, unknown>[];
    reportsDaily: Record<string, unknown>[];
    reportsMonthly: Record<string, unknown>[];
    workoutPlans: Record<string, unknown>[];
    planTemplates: Record<string, unknown>[];
    exercises: Record<string, unknown>[];
    announcements: Record<string, unknown>[];
  };
}

async function collectFullBackupDataset(
  actor: UserAccount,
  onProgress?: (stepLabel: string, pct: number) => void
): Promise<FullBackupDataset> {
  assertAdminOnly(actor, 'تصدير نسخة احتياطية شاملة');
  const todayKey = getCairoTodayKey();

  onProgress?.('جاري قراءة الإعدادات والملخصات...', 10);
  const [
    settingsSnap,
    finSettingsSnap,
    sumOpsSnap,
    sumFinSnap,
    sumAccSnap,
    sumCrowdSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'system', 'settings')),
    getDoc(doc(db, 'system', 'financeSettings')),
    getDoc(doc(db, 'summary', 'operations')),
    getDoc(doc(db, 'summary', 'finance')),
    getDoc(doc(db, 'summary', 'accounts')),
    getDoc(doc(db, 'summary', 'gymCrowd')),
  ]);

  onProgress?.('جاري قراءة الأعضاء والاشتراكات والحسابات...', 28);
  const [
    usersRaw,
    sports,
    plans,
    members,
    coaches,
    subscriptions,
  ] = await Promise.all([
    fetchBoundedCollection('users'),
    fetchBoundedCollection('sports'),
    fetchBoundedCollection('plans'),
    fetchBoundedCollection('members'),
    fetchBoundedCollection('coaches'),
    fetchBoundedCollection('subscriptions'),
  ]);

  onProgress?.('جاري قراءة السجلات المالية والرواتب...', 50);
  const [
    payments,
    otherIncome,
    expenses,
    incomeCategories,
    expenseCategories,
    installments,
    coachCompensation,
    coachPayouts,
    payrollRuns,
    payrollItems,
    advances,
    deliveredClasses,
    cashClosings,
  ] = await Promise.all([
    fetchBoundedCollection('payments'),
    fetchBoundedCollection('otherIncome'),
    fetchBoundedCollection('expenses'),
    fetchBoundedCollection('incomeCategories'),
    fetchBoundedCollection('expenseCategories'),
    fetchBoundedCollection('installments'),
    fetchBoundedCollection('coachCompensation'),
    fetchBoundedCollection('coachPayouts'),
    fetchBoundedCollection('payrollRuns'),
    fetchBoundedCollection('payrollItems'),
    fetchBoundedCollection('advances'),
    fetchBoundedCollection('deliveredClasses'),
    fetchBoundedCollection('cashClosings'),
  ]);

  onProgress?.('جاري قراءة الحضور والحصص والخطط...', 75);
  const [
    classes,
    bookings,
    attendance,
    openVisits,
    attendanceCorrections,
    attendanceDaily,
    attendanceMonthly,
    financeDaily,
    financeMonthly,
    reportsDaily,
    reportsMonthly,
    workoutPlans,
    planTemplates,
    exercises,
    announcements,
  ] = await Promise.all([
    fetchBoundedCollection('classes'),
    fetchBoundedCollection('bookings'),
    fetchBoundedCollection('attendance'),
    fetchBoundedCollection('openVisits'),
    fetchBoundedCollection('attendanceCorrections'),
    fetchBoundedCollection('attendanceDaily'),
    fetchBoundedCollection('attendanceMonthly'),
    fetchBoundedCollection('financeDaily'),
    fetchBoundedCollection('financeMonthly'),
    fetchBoundedCollection('reportsDaily'),
    fetchBoundedCollection('reportsMonthly'),
    fetchBoundedCollection('workoutPlans'),
    fetchBoundedCollection('planTemplates'),
    fetchBoundedCollection('exercises'),
    fetchBoundedCollection('announcements'),
  ]);

  onProgress?.('جاري تجهيز ملف النسخة الاحتياطية...', 90);

  return {
    exportedAtIso: new Date().toISOString(),
    exportedBy: actor.fullName || actor.username,
    todayCairo: todayKey,
    system: {
      settings: settingsSnap.exists()
        ? (serializeFirestoreValue(settingsSnap.data()) as Record<string, unknown>)
        : null,
      financeSettings: finSettingsSnap.exists()
        ? (serializeFirestoreValue(finSettingsSnap.data()) as Record<string, unknown>)
        : null,
      summaryOperations: sumOpsSnap.exists()
        ? (serializeFirestoreValue(sumOpsSnap.data()) as Record<string, unknown>)
        : null,
      summaryFinance: sumFinSnap.exists()
        ? (serializeFirestoreValue(sumFinSnap.data()) as Record<string, unknown>)
        : null,
      summaryAccounts: sumAccSnap.exists()
        ? (serializeFirestoreValue(sumAccSnap.data()) as Record<string, unknown>)
        : null,
      summaryGymCrowd: sumCrowdSnap.exists()
        ? (serializeFirestoreValue(sumCrowdSnap.data()) as Record<string, unknown>)
        : null,
    },
    collections: {
      users: usersRaw.map(sanitizeUserForBackup),
      sports: sports.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      plans: plans.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      members: members.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      coaches: coaches.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      subscriptions: subscriptions.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      payments: payments.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      otherIncome: otherIncome.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      expenses: expenses.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      incomeCategories: incomeCategories.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      expenseCategories: expenseCategories.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      installments: installments.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      coachCompensation: coachCompensation.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      coachPayouts: coachPayouts.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      payrollRuns: payrollRuns.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      payrollItems: payrollItems.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      advances: advances.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      deliveredClasses: deliveredClasses.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      cashClosings: cashClosings.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      classes: classes.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      bookings: bookings.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      attendance: attendance.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      openVisits: openVisits.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      attendanceCorrections: attendanceCorrections.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      attendanceDaily: attendanceDaily.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      attendanceMonthly: attendanceMonthly.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      financeDaily: financeDaily.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      financeMonthly: financeMonthly.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      reportsDaily: reportsDaily.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      reportsMonthly: reportsMonthly.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      workoutPlans: workoutPlans.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      planTemplates: planTemplates.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      exercises: exercises.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
      announcements: announcements.map((r) => serializeFirestoreValue(r) as Record<string, unknown>),
    },
  };
}

async function logBackupExportAudit(
  actor: UserAccount,
  formatLabel: 'JSON' | 'Excel',
  totalDocs: number
): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'FULL_BACKUP_EXPORTED',
    targetUid: `backup_${formatLabel.toLowerCase()}`,
    targetLabel: `نسخة احتياطية (${formatLabel})`,
    details: `تصدير نسخة احتياطية شاملة بصيغة ${formatLabel} (${totalDocs} سجل عبر جميع المجموعات).`,
    createdAt: serverTimestamp(),
  });
  await commitBatchWithSyncState(batch, OperationType.WRITE, 'auditLogs');
}

function countDatasetRecords(dataset: FullBackupDataset): number {
  return Object.values(dataset.collections).reduce((sum, list) => sum + list.length, 0);
}

/**
 * Exports full gym database backup as a formatted JSON file (Admin-only).
 */
export async function exportFullBackupJson(
  actor: UserAccount,
  onProgress?: (stepLabel: string, pct: number) => void
): Promise<{ totalRecords: number; fileName: string }> {
  const dataset = await collectFullBackupDataset(actor, onProgress);
  const totalRecords = countDatasetRecords(dataset);
  const fileName = `LIFE_STYLE_GYM_Backup_${dataset.todayCairo}.json`;

  const jsonBlob = new Blob([JSON.stringify(dataset, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(jsonBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  await logBackupExportAudit(actor, 'JSON', totalRecords);
  onProgress?.('تم تصدير النسخة الاحتياطية (JSON) بنجاح.', 100);
  return { totalRecords, fileName };
}

/**
 * Exports full gym database backup as a multi-sheet RTL Excel workbook (Admin-only).
 * Dynamically imports 'xlsx' so the initial bundle stays lean.
 */
export async function exportFullBackupExcel(
  actor: UserAccount,
  onProgress?: (stepLabel: string, pct: number) => void
): Promise<{ totalRecords: number; fileName: string }> {
  const dataset = await collectFullBackupDataset(actor, onProgress);
  const totalRecords = countDatasetRecords(dataset);
  const XLSX = await import('xlsx');

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const addSheet = (name: string, rows: Record<string, unknown>[]) => {
    const safeRows = rows.length > 0 ? rows : [{ ملاحظة: 'لا توجد سجلات' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    ws['!views'] = [{ rightToLeft: true }];
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  };

  const flattenRow = (row: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v === null || v === undefined) {
        out[k] = '';
      } else if (typeof v === 'object') {
        out[k] = JSON.stringify(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  };

  addSheet('بيانات النسخة', [
    { البند: 'اسم النادي', القيمة: String(dataset.system.settings?.gymName || 'LIFE STYLE GYM') },
    { البند: 'تاريخ التصدير (القاهرة)', القيمة: dataset.todayCairo },
    { البند: 'وقت التصدير (ISO)', القيمة: dataset.exportedAtIso },
    { البند: 'تم التصدير بواسطة', القيمة: dataset.exportedBy },
    { البند: 'إجمالي السجلات المصدرة', القيمة: totalRecords },
    { البند: 'الأعضاء', القيمة: dataset.collections.members.length },
    { البند: 'الاشتراكات', القيمة: dataset.collections.subscriptions.length },
    { البند: 'المدفوعات', القيمة: dataset.collections.payments.length },
    { البند: 'المصروفات', القيمة: dataset.collections.expenses.length },
    { البند: 'سجلات الحضور', القيمة: dataset.collections.attendance.length },
  ]);

  addSheet('الأعضاء', dataset.collections.members.map(flattenRow));
  addSheet('الاشتراكات', dataset.collections.subscriptions.map(flattenRow));
  addSheet('المدفوعات', dataset.collections.payments.map(flattenRow));
  addSheet('الأقساط', dataset.collections.installments.map(flattenRow));
  addSheet('المصروفات', dataset.collections.expenses.map(flattenRow));
  addSheet(
    'الرواتب والسلف',
    [
      ...dataset.collections.payrollItems.map((r) => flattenRow({ نوع_السجل: 'payrollItem', ...r })),
      ...dataset.collections.coachPayouts.map((r) => flattenRow({ نوع_السجل: 'coachPayout', ...r })),
      ...dataset.collections.advances.map((r) => flattenRow({ نوع_السجل: 'advance', ...r })),
      ...dataset.collections.deliveredClasses.map((r) => flattenRow({ نوع_السجل: 'deliveredClass', ...r })),
    ]
  );
  addSheet('الحضور والانصراف', dataset.collections.attendance.map(flattenRow));
  addSheet('تصحيحات الحضور', dataset.collections.attendanceCorrections.map(flattenRow));
  addSheet('ملخص الحضور اليومي', dataset.collections.attendanceDaily.map(flattenRow));
  addSheet('ملخص الحضور الشهري', dataset.collections.attendanceMonthly.map(flattenRow));
  addSheet('الملخص المالي اليومي', dataset.collections.financeDaily.map(flattenRow));
  addSheet('الملخص المالي الشهري', dataset.collections.financeMonthly.map(flattenRow));
  addSheet('الحصص الأسبوعية', dataset.collections.classes.map(flattenRow));
  addSheet('الحجوزات', dataset.collections.bookings.map(flattenRow));
  addSheet('خطط التمرين', dataset.collections.workoutPlans.map(flattenRow));
  addSheet('مكتبة التمارين', dataset.collections.exercises.map(flattenRow));
  addSheet(
    'الأنشطة والباقات',
    [
      ...dataset.collections.sports.map((r) => flattenRow({ النوع: 'نشاط', ...r })),
      ...dataset.collections.plans.map((r) => flattenRow({ النوع: 'باقة', ...r })),
    ]
  );
  addSheet('الإعلانات', dataset.collections.announcements.map(flattenRow));
  addSheet('الموظفون والحسابات', dataset.collections.users.map(flattenRow));

  const fileName = `LIFE_STYLE_GYM_Backup_${dataset.todayCairo}.xlsx`;
  XLSX.writeFile(wb, fileName);

  await logBackupExportAudit(actor, 'Excel', totalRecords);
  onProgress?.('تم تصدير النسخة الاحتياطية (Excel) بنجاح.', 100);
  return { totalRecords, fileName };
}
