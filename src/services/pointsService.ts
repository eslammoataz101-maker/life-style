import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import {
  POINTS_LEDGER_TYPE_LABELS_AR,
  POINTS_LEVEL_LABELS_AR,
  POINTS_SETTINGS_DEFAULTS,
  POINTS_VALIDATION_LIMITS,
  resolvePointsSettings,
  type AttendanceRecord,
  type MemberPointsSummary,
  type PointsLedgerEntry,
  type PointsLedgerType,
  type PointsLevel,
  type PointsSettings,
} from '../types/gym';
import { buildNotificationDocData } from '../utils/notificationHelpers';
import { getCairoTodayKey } from '../utils/validation';

export { POINTS_SETTINGS_DEFAULTS, resolvePointsSettings };

export type SavePointsSettingsInput = Omit<PointsSettings, 'updatedAt' | 'updatedBy'>;

// ============================================================================
// 1. Points Engine & Loyalty Settings (/system/pointsSettings)
// ============================================================================

export async function getPointsSettings(): Promise<PointsSettings> {
  try {
    const snap = await getDoc(doc(db, 'system', 'pointsSettings'));
    if (!snap.exists()) {
      return {
        ...resolvePointsSettings(null),
        updatedAt: null,
        updatedBy: '',
      };
    }
    const data = snap.data() as Partial<PointsSettings>;
    return {
      ...resolvePointsSettings(data),
      updatedAt: data.updatedAt ?? null,
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'system/pointsSettings');
    return {
      ...resolvePointsSettings(null),
      updatedAt: null,
      updatedBy: '',
    };
  }
}

function assertIntRange(value: number, min: number, max: number, labelAr: string): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`${labelAr} يجب أن يكون عدداً صحيحاً بين ${min} و ${max}.`);
  }
  return num;
}

export async function updatePointsSettings(
  admin: UserAccount,
  input: SavePointsSettingsInput
): Promise<{ settings: PointsSettings; queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('تعديل إعدادات نظام النقاط والمستويات متاح لمدير النظام فقط.');
  }

  const minStayMinutes = assertIntRange(
    input.minStayMinutes,
    0,
    POINTS_VALIDATION_LIMITS.minStayMinutesMax,
    'الحد الأدنى لمدة البقاء (دقيقة)'
  );
  const pointsPerVisit = assertIntRange(
    input.pointsPerVisit,
    POINTS_VALIDATION_LIMITS.pointsPerVisitMin,
    POINTS_VALIDATION_LIMITS.pointsPerVisitMax,
    'نقاط الزيارة الواحدة'
  );
  const weeklyConsistency3Bonus = assertIntRange(
    input.weeklyConsistency3Bonus,
    0,
    500,
    'مكافأة الالتزام الأسبوعي (3+ زيارات)'
  );
  const weeklyConsistency5Bonus = assertIntRange(
    input.weeklyConsistency5Bonus,
    0,
    1000,
    'مكافأة الالتزام الأسبوعي (5+ زيارات)'
  );
  const streak7Bonus = assertIntRange(input.streak7Bonus, 0, 1000, 'مكافأة سلسلة 7 أيام');
  const streak30Bonus = assertIntRange(input.streak30Bonus, 0, 2500, 'مكافأة سلسلة 30 يوماً');
  const streak60Bonus = assertIntRange(input.streak60Bonus, 0, 5000, 'مكافأة سلسلة 60 يوماً');
  const streak100Bonus = assertIntRange(input.streak100Bonus, 0, 10000, 'مكافأة سلسلة 100 يوم');
  const firstVisitBonus = assertIntRange(input.firstVisitBonus, 0, 500, 'مكافأة الزيارة الأولى');
  const offPeakBonusPoints = assertIntRange(
    input.offPeakBonusPoints,
    0,
    200,
    'نقاط وقت الهدوء / الصباح المبكر'
  );
  const offPeakStartHour = assertIntRange(
    input.offPeakStartHour,
    0,
    23,
    'ساعة بداية وقت الهدوء'
  );
  const offPeakEndHour = assertIntRange(input.offPeakEndHour, 0, 23, 'ساعة نهاية وقت الهدوء');
  const monthlyCap = assertIntRange(
    input.monthlyCap,
    POINTS_VALIDATION_LIMITS.monthlyCapMin,
    POINTS_VALIDATION_LIMITS.monthlyCapMax,
    'الحد الأقصى الشهري للنقاط'
  );

  const silverThreshold = assertIntRange(
    input.silverThreshold,
    10,
    50000,
    'حد المستوى الفضي'
  );
  const goldThreshold = assertIntRange(input.goldThreshold, 11, 100000, 'حد المستوى الذهبي');
  const platinumThreshold = assertIntRange(
    input.platinumThreshold,
    12,
    200000,
    'حد المستوى البلاتيني'
  );

  if (goldThreshold <= silverThreshold) {
    throw new Error('حد المستوى الذهبي يجب أن يكون أكبر من حد المستوى الفضي.');
  }
  if (platinumThreshold <= goldThreshold) {
    throw new Error('حد المستوى البلاتيني يجب أن يكون أكبر من حد المستوى الذهبي.');
  }

  const staffMaxRewardApprovePoints = assertIntRange(
    input.staffMaxRewardApprovePoints,
    0,
    10000,
    'حد اعتماد الجوائز للموظف (بالنقاط)'
  );
  const monthlyRewardBudgetEgp = assertIntRange(
    input.monthlyRewardBudgetEgp,
    0,
    1000000,
    'الميزانية الشهرية للجوائز (ج.م)'
  );

  const top1Prize = input.top1Prize.trim();
  const top2Prize = input.top2Prize.trim();
  const top3Prize = input.top3Prize.trim();

  if (
    top1Prize.length < 1 ||
    top1Prize.length > POINTS_VALIDATION_LIMITS.prizeMax ||
    top2Prize.length < 1 ||
    top2Prize.length > POINTS_VALIDATION_LIMITS.prizeMax ||
    top3Prize.length < 1 ||
    top3Prize.length > POINTS_VALIDATION_LIMITS.prizeMax
  ) {
    throw new Error(
      `جوائز المراكز الثلاثة الأولى مطلوبة وبحد أقصى ${POINTS_VALIDATION_LIMITS.prizeMax} حرفاً.`
    );
  }

  const payload = {
    enabled: Boolean(input.enabled),
    minStayMinutes,
    pointsPerVisit,
    weeklyConsistency3Bonus,
    weeklyConsistency5Bonus,
    streak7Bonus,
    streak30Bonus,
    streak60Bonus,
    streak100Bonus,
    firstVisitBonus,
    offPeakBonusEnabled: Boolean(input.offPeakBonusEnabled),
    offPeakBonusPoints,
    offPeakStartHour,
    offPeakEndHour,
    monthlyCap,
    silverThreshold,
    goldThreshold,
    platinumThreshold,
    staffMaxRewardApprovePoints,
    monthlyRewardBudgetEgp,
    top1Prize,
    top2Prize,
    top3Prize,
    updatedAt: serverTimestamp(),
    updatedBy: admin.uid,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'system', 'pointsSettings'), payload);
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'POINTS_SETTINGS_UPDATED',
    targetUid: 'pointsSettings',
    targetLabel: `نقاط الزيارة ${pointsPerVisit} · سقف ${monthlyCap}/شهر`,
    details: `تحديث إعدادات نظام النقاط والجوائز: التفعيل ${payload.enabled ? 'مفعل' : 'متوقف'}، نقاط الزيارة ${pointsPerVisit} (أقل بقاء ${minStayMinutes} د)، سقف شهري ${monthlyCap}، المستويات (${silverThreshold}/${goldThreshold}/${platinumThreshold})، حد الموظف ${staffMaxRewardApprovePoints} نقطة، ميزانية الجوائز ${monthlyRewardBudgetEgp} ج.م.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    'system/pointsSettings'
  );

  return {
    settings: {
      ...payload,
      updatedAt: null,
      updatedBy: admin.uid,
    },
    queuedOffline,
  };
}

// ============================================================================
// 2. Loyalty Level Helpers
// ============================================================================

export function computeMemberLevel(
  lifetimePoints: number,
  settings?: Partial<PointsSettings> | null
): PointsLevel {
  const cfg = resolvePointsSettings(settings);
  const pts = Math.max(0, Math.floor(lifetimePoints));
  if (pts >= cfg.platinumThreshold) return 'platinum';
  if (pts >= cfg.goldThreshold) return 'gold';
  if (pts >= cfg.silverThreshold) return 'silver';
  return 'bronze';
}

export interface LevelProgressInfo {
  currentLevel: PointsLevel;
  currentLabelAr: string;
  nextLevel: PointsLevel | null;
  nextLabelAr: string | null;
  currentThreshold: number;
  nextThreshold: number | null;
  remainingPoints: number;
  progressPct: number;
}

export function getNextLevelProgress(
  lifetimePoints: number,
  settings?: Partial<PointsSettings> | null
): LevelProgressInfo {
  const cfg = resolvePointsSettings(settings);
  const pts = Math.max(0, Math.floor(lifetimePoints));
  const currentLevel = computeMemberLevel(pts, cfg);

  let nextLevel: PointsLevel | null = null;
  let currentThreshold = 0;
  let nextThreshold: number | null = null;

  if (currentLevel === 'bronze') {
    nextLevel = 'silver';
    currentThreshold = 0;
    nextThreshold = cfg.silverThreshold;
  } else if (currentLevel === 'silver') {
    nextLevel = 'gold';
    currentThreshold = cfg.silverThreshold;
    nextThreshold = cfg.goldThreshold;
  } else if (currentLevel === 'gold') {
    nextLevel = 'platinum';
    currentThreshold = cfg.goldThreshold;
    nextThreshold = cfg.platinumThreshold;
  } else {
    nextLevel = null;
    currentThreshold = cfg.platinumThreshold;
    nextThreshold = null;
  }

  const remainingPoints = nextThreshold === null ? 0 : Math.max(0, nextThreshold - pts);
  const span = nextThreshold === null ? 1 : Math.max(1, nextThreshold - currentThreshold);
  const progressPct =
    nextThreshold === null
      ? 100
      : Math.min(100, Math.max(0, Math.round(((pts - currentThreshold) / span) * 100)));

  return {
    currentLevel,
    currentLabelAr: POINTS_LEVEL_LABELS_AR[currentLevel],
    nextLevel,
    nextLabelAr: nextLevel ? POINTS_LEVEL_LABELS_AR[nextLevel] : null,
    currentThreshold,
    nextThreshold,
    remainingPoints,
    progressPct,
  };
}

// ============================================================================
// 3. Points Ledger & Member Summary Reads
// ============================================================================

async function resolveMemberRecipientInfo(memberId: string): Promise<{
  recipientUid: string;
  optedIn: boolean | null;
}> {
  try {
    const memberSnap = await getDoc(doc(db, 'members', memberId)).catch(() => null);
    const userUid =
      memberSnap && memberSnap.exists()
        ? ((memberSnap.data() as { userUid?: string }).userUid || memberId)
        : memberId;
    const userSnap = await getDoc(doc(db, 'users', userUid)).catch(() => null);
    return {
      recipientUid: userUid,
      optedIn:
        userSnap && userSnap.exists()
          ? Boolean((userSnap.data() as UserAccount).leaderboardOptIn)
          : null,
    };
  } catch {
    return { recipientUid: memberId, optedIn: null };
  }
}

export async function getMemberPointsSummary(
  viewer: UserAccount,
  memberId: string
): Promise<{ summary: MemberPointsSummary | null; fromCache: boolean }> {
  const isPrivileged = viewer.role === 'admin' || viewer.role === 'staff';
  if (!isPrivileged && getMemberIdForUser(viewer) !== memberId) {
    throw new Error('غير مصرح بعرض ملخص نقاط عضو آخر.');
  }

  try {
    const snap = await getDoc(doc(db, 'memberPointsSummary', memberId));
    if (!snap.exists()) {
      return { summary: null, fromCache: snap.metadata.fromCache };
    }
    const data = snap.data() as MemberPointsSummary;
    return {
      summary: {
        ...data,
        memberId: snap.id,
        pendingSync: snap.metadata.hasPendingWrites,
      },
      fromCache: snap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `memberPointsSummary/${memberId}`);
    throw error;
  }
}

export async function listMemberPointsLedger(
  viewer: UserAccount,
  memberId: string,
  maxItems: number = 100
): Promise<{ items: PointsLedgerEntry[]; fromCache: boolean }> {
  const isPrivileged = viewer.role === 'admin' || viewer.role === 'staff';
  if (!isPrivileged && getMemberIdForUser(viewer) !== memberId) {
    throw new Error('غير مصرح بعرض سجل نقاط عضو آخر.');
  }

  const safeLimit = Math.min(200, Math.max(10, Math.floor(maxItems)));
  try {
    const snap = await getDocs(
      query(
        collection(db, 'pointsLedger'),
        where('memberId', '==', memberId),
        limit(safeLimit)
      )
    );
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as PointsLedgerEntry),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => {
        const msA = a.createdAt ? a.createdAt.toMillis() : 0;
        const msB = b.createdAt ? b.createdAt.toMillis() : 0;
        return msB - msA;
      });
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `pointsLedger?memberId=${memberId}`);
    throw error;
  }
}

export async function listRecentPointsLedger(
  viewer: UserAccount,
  maxItems: number = 150
): Promise<{ items: PointsLedgerEntry[]; fromCache: boolean }> {
  if (viewer.role !== 'admin' && viewer.role !== 'staff') {
    throw new Error('عرض السجل العام للنقاط متاح للإدارة والاستقبال فقط.');
  }

  const safeLimit = Math.min(300, Math.max(10, Math.floor(maxItems)));
  try {
    const snap = await getDocs(
      query(
        collection(db, 'pointsLedger'),
        orderBy('createdAt', 'desc'),
        limit(safeLimit)
      )
    );
    const items = snap.docs.map((d) => ({
      ...(d.data() as PointsLedgerEntry),
      id: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }));
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'pointsLedger');
    throw error;
  }
}

// ============================================================================
// 4. Verified Attendance Points Engine (Check-Out Award & Admin Approval)
// ============================================================================

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const parts = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateKey;
  }
  const [y, m, d] = parts;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Cairo week starts Saturday (0 = Sat .. 6 = Fri), matching scheduleService.
 */
export function getCairoWeekStartDateKey(dateKey: string): string {
  const parts = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateKey;
  }
  const [y, m, d] = parts;
  const utcDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0=Sun..6=Sat
  const cairoDayIndex = (utcDay + 1) % 7; // 0=Sat..6=Fri
  return shiftDateKey(dateKey, -cairoDayIndex);
}

export function isHourInOffPeakWindow(
  hour: number,
  startHour: number,
  endHour: number
): boolean {
  if (hour < 0 || hour > 23) return false;
  if (startHour <= endHour) {
    return hour >= startHour && hour <= endHour;
  }
  return hour >= startHour || hour <= endHour;
}

function computeConsecutiveStreakAtDate(
  validDateKeys: string[],
  anchorDateKey: string
): number {
  const set = new Set(validDateKeys);
  if (!set.has(anchorDateKey)) return 0;
  let streak = 0;
  let cursor = anchorDateKey;
  while (set.has(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export interface AwardedPointBreakdownItem {
  id: string;
  type: PointsLedgerType;
  points: number;
  reason: string;
}

export interface AwardAttendancePointsResult {
  awardedTotal: number;
  items: AwardedPointBreakdownItem[];
  newBalance: number;
  newLifetimePoints: number;
  newMonthlyPoints: number;
  newLevel: PointsLevel;
  previousLevel: PointsLevel;
  leveledUp: boolean;
  skippedReasonAr?: string;
  monthlyCapReached?: boolean;
}

async function readCommittedAttendance(attendanceId: string): Promise<AttendanceRecord | null> {
  const attRef = doc(db, 'attendance', attendanceId);
  let snap = await getDoc(attRef);
  if (!snap.exists()) return null;
  let data = { ...(snap.data() as AttendanceRecord), id: snap.id };
  if (!data.checkOutAt || !data.createdAt) {
    await new Promise((r) => window.setTimeout(r, 250));
    snap = await getDoc(attRef);
    if (!snap.exists()) return null;
    data = { ...(snap.data() as AttendanceRecord), id: snap.id };
  }
  return data;
}

async function ledgerDocExists(entryId: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'pointsLedger', entryId));
    return snap.exists();
  } catch {
    return false;
  }
}

/**
 * Awards points strictly from a verified closed non-auto attendance record.
 * Commits each deterministic ledger entry atomically with /memberPointsSummary/{memberId}.
 */
export async function awardPointsForVerifiedAttendance(
  actor: UserAccount,
  attendanceId: string
): Promise<AwardAttendancePointsResult> {
  const emptyResult = (skippedReasonAr: string): AwardAttendancePointsResult => ({
    awardedTotal: 0,
    items: [],
    newBalance: 0,
    newLifetimePoints: 0,
    newMonthlyPoints: 0,
    newLevel: 'bronze',
    previousLevel: 'bronze',
    leveledUp: false,
    skippedReasonAr,
  });

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return emptyResult('يتم احتساب النقاط عند التزامن مع الخادم أثناء الاتصال بالإنترنت.');
  }

  const att = await readCommittedAttendance(attendanceId);
  if (!att) {
    return emptyResult('تعذر العثور على سجل الحضور الموثق.');
  }
  if ((att.subjectRole || 'trainee') !== 'trainee') {
    return emptyResult('نظام نقاط الولاء مخصص للأعضاء المتدربين فقط.');
  }
  if (att.status !== 'valid' || att.visitStatus !== 'closed' || att.checkOutMethod === 'auto') {
    return emptyResult('الزيارات الملغاة أو المغلقة تلقائياً لا تمنح نقاطاً بدون اعتماد إداري.');
  }
  if (!att.createdAt || !att.checkOutAt) {
    return emptyResult('لم تكتمل بيانات وقت الدخول والخروج بعد.');
  }

  const cfg = await getPointsSettings();
  if (!cfg.enabled) {
    return emptyResult('محرك النقاط متوقف حالياً من إعدادات النادي.');
  }

  const stayMillis = att.checkOutAt.toMillis() - att.createdAt.toMillis();
  const stayMinutes = Math.max(0, Math.floor(stayMillis / 60000));
  if (stayMillis < cfg.minStayMinutes * 60000) {
    return emptyResult(
      `مدة التواجد (${stayMinutes} دقيقة) أقل من الحد الأدنى المطلوب (${cfg.minStayMinutes} دقيقة) لاكتساب النقاط.`
    );
  }

  const memberId = att.memberId;
  const dateKey = att.checkInDate;
  const monthKey = dateKey.slice(0, 7);

  const [summarySnap, recipientInfo, alreadyVisitAwarded] = await Promise.all([
    getDoc(doc(db, 'memberPointsSummary', memberId)),
    resolveMemberRecipientInfo(memberId),
    ledgerDocExists(`visit_${attendanceId}`),
  ]);

  const existingSummary = summarySnap.exists()
    ? (summarySnap.data() as MemberPointsSummary)
    : null;

  const previousLevel: PointsLevel = existingSummary?.level ?? 'bronze';
  const baseBalance = existingSummary?.balance ?? 0;
  const baseLifetime = existingSummary?.lifetimePoints ?? 0;
  const baseMonthlyPoints =
    existingSummary && existingSummary.monthKey === monthKey ? existingSummary.monthlyPoints : 0;

  if (alreadyVisitAwarded || (existingSummary && existingSummary.lastScoredDate === dateKey)) {
    return {
      awardedTotal: 0,
      items: [],
      newBalance: baseBalance,
      newLifetimePoints: baseLifetime,
      newMonthlyPoints: baseMonthlyPoints,
      newLevel: previousLevel,
      previousLevel,
      leveledUp: false,
      skippedReasonAr: 'تم احتساب نقاط زيارة واحدة لهذا اليوم بتوقيت القاهرة مسبقاً.',
    };
  }

  let remainingCap = Math.max(0, cfg.monthlyCap - baseMonthlyPoints);
  if (remainingCap <= 0) {
    return {
      awardedTotal: 0,
      items: [],
      newBalance: baseBalance,
      newLifetimePoints: baseLifetime,
      newMonthlyPoints: baseMonthlyPoints,
      newLevel: previousLevel,
      previousLevel,
      leveledUp: false,
      monthlyCapReached: true,
      skippedReasonAr: `تم بلوغ السقف الشهري للنقاط (${cfg.monthlyCap} نقطة لهذا الشهر).`,
    };
  }

  const optedIn = recipientInfo.optedIn ?? existingSummary?.optedIn ?? false;

  // Read recent valid attendance once to evaluate weekly consistency & streak milestones accurately
  const attHistorySnap = await getDocs(
    query(collection(db, 'attendance'), where('memberId', '==', memberId), limit(120))
  ).catch(() => null);

  const validDates = new Set<string>([dateKey]);
  if (attHistorySnap) {
    attHistorySnap.docs.forEach((d) => {
      const rec = d.data() as AttendanceRecord;
      if (
        rec.status === 'valid' &&
        rec.visitStatus !== 'auto_closed' &&
        rec.checkInDate &&
        rec.checkInDate <= dateKey
      ) {
        validDates.add(rec.checkInDate);
      }
    });
  }

  const sortedValidDates = Array.from(validDates);
  const weekStartDateKey = getCairoWeekStartDateKey(dateKey);
  const weekEndDateKey = shiftDateKey(weekStartDateKey, 6);
  const distinctDaysThisWeek = sortedValidDates.filter(
    (dk) => dk >= weekStartDateKey && dk <= weekEndDateKey
  ).length;
  const currentStreak = computeConsecutiveStreakAtDate(sortedValidDates, dateKey);

  // Build candidate items + deterministic IDs
  const candidates: Array<{
    id: string;
    type: PointsLedgerType;
    rawPoints: number;
    reason: string;
    isVisitCore: boolean;
  }> = [
    {
      id: `visit_${attendanceId}`,
      type: 'visit',
      rawPoints: cfg.pointsPerVisit,
      reason: `نقاط حضور موثق (${dateKey} · ${stayMinutes} دقيقة)`,
      isVisitCore: true,
    },
  ];

  if ((!existingSummary || existingSummary.totalVisits === 0) && cfg.firstVisitBonus > 0) {
    candidates.push({
      id: `first_${memberId}`,
      type: 'first_visit',
      rawPoints: cfg.firstVisitBonus,
      reason: 'مكافأة إتمام أول زيارة موثقة في النادي',
      isVisitCore: false,
    });
  }

  if (
    cfg.offPeakBonusEnabled &&
    cfg.offPeakBonusPoints > 0 &&
    isHourInOffPeakWindow(att.checkInHour, cfg.offPeakStartHour, cfg.offPeakEndHour)
  ) {
    candidates.push({
      id: `offpeak_${attendanceId}`,
      type: 'off_peak',
      rawPoints: cfg.offPeakBonusPoints,
      reason: `مكافأة التمرين في وقت الهدوء (${cfg.offPeakStartHour}:00 - ${cfg.offPeakEndHour}:00)`,
      isVisitCore: false,
    });
  }

  if (distinctDaysThisWeek >= 3 && cfg.weeklyConsistency3Bonus > 0) {
    candidates.push({
      id: `week3_${memberId}_${weekStartDateKey}`,
      type: 'weekly_bonus',
      rawPoints: cfg.weeklyConsistency3Bonus,
      reason: 'مكافأة الانتظام الأسبوعي (3+ أيام حضور في الأسبوع)',
      isVisitCore: false,
    });
  }

  if (distinctDaysThisWeek >= 5 && cfg.weeklyConsistency5Bonus > 0) {
    candidates.push({
      id: `week5_${memberId}_${weekStartDateKey}`,
      type: 'weekly_bonus',
      rawPoints: cfg.weeklyConsistency5Bonus,
      reason: 'مكافأة الانتظام الأسبوعي الفائق (5+ أيام حضور في الأسبوع)',
      isVisitCore: false,
    });
  }

  const streakTargets: Array<{ days: 7 | 30 | 60 | 100; bonus: number }> = [
    { days: 7, bonus: cfg.streak7Bonus },
    { days: 30, bonus: cfg.streak30Bonus },
    { days: 60, bonus: cfg.streak60Bonus },
    { days: 100, bonus: cfg.streak100Bonus },
  ];
  for (const st of streakTargets) {
    if (currentStreak >= st.days && st.bonus > 0) {
      candidates.push({
        id: `streak${st.days}_${memberId}`,
        type: 'streak_milestone',
        rawPoints: st.bonus,
        reason: `مكافأة سلسلة الالتزام (${st.days} يوم متواصل)`,
        isVisitCore: false,
      });
    }
  }

  // Filter out bonuses whose deterministic doc ID already exists
  const nonVisitChecks = await Promise.all(
    candidates.slice(1).map(async (c) => ({
      candidate: c,
      exists: await ledgerDocExists(c.id),
    }))
  );

  const filteredCandidates = [
    candidates[0],
    ...nonVisitChecks.filter((item) => !item.exists).map((item) => item.candidate),
  ];

  // Commit each awarded entry atomically with memberPointsSummary (1-to-1 lastLedgerId coupling)
  let runningBalance = baseBalance;
  let runningLifetime = baseLifetime;
  let runningMonthlyPoints = baseMonthlyPoints;
  let runningMonthlyVisits =
    existingSummary && existingSummary.monthKey === monthKey ? existingSummary.monthlyVisits : 0;
  let runningTotalVisits = existingSummary?.totalVisits ?? 0;
  let summaryCreated = Boolean(existingSummary);
  let monthlyCapReached = false;

  const awardedItems: AwardedPointBreakdownItem[] = [];
  const summaryRef = doc(db, 'memberPointsSummary', memberId);

  for (const item of filteredCandidates) {
    if (remainingCap <= 0) {
      monthlyCapReached = true;
      break;
    }

    const grantedPoints = Math.min(item.rawPoints, remainingCap);
    if (grantedPoints <= 0) {
      monthlyCapReached = true;
      break;
    }
    if (grantedPoints < item.rawPoints) {
      monthlyCapReached = true;
    }

    const nextBalance = runningBalance + grantedPoints;
    const nextLifetime = runningLifetime + grantedPoints;
    const nextMonthlyPoints = runningMonthlyPoints + grantedPoints;
    const nextMonthlyVisits = item.isVisitCore ? runningMonthlyVisits + 1 : runningMonthlyVisits;
    const nextTotalVisits = item.isVisitCore ? runningTotalVisits + 1 : runningTotalVisits;
    const nextLevel = computeMemberLevel(nextLifetime, cfg);

    const ledgerRef = doc(db, 'pointsLedger', item.id);
    const batch = writeBatch(db);

    batch.set(ledgerRef, {
      id: item.id,
      memberId,
      memberName: att.memberName,
      type: item.type,
      points: grantedPoints,
      reason: item.reason.slice(0, POINTS_VALIDATION_LIMITS.reasonMax),
      attendanceId: att.id,
      rewardId: '',
      redemptionId: '',
      monthKey,
      dateKey,
      awardedBy: actor.uid,
      awardedByRole: actor.role,
      createdAt: serverTimestamp(),
    });

    const summaryPayload = {
      memberId,
      memberName: att.memberName,
      optedIn,
      balance: nextBalance,
      monthlyPoints: nextMonthlyPoints,
      monthKey,
      lifetimePoints: nextLifetime,
      monthlyVisits: nextMonthlyVisits,
      totalVisits: nextTotalVisits,
      lastScoredDate: dateKey,
      lastAttendanceId: att.id,
      lastLedgerId: item.id,
      level: nextLevel,
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    };

    if (!summaryCreated) {
      batch.set(summaryRef, summaryPayload);
    } else {
      batch.update(summaryRef, summaryPayload);
    }

    try {
      await batch.commit();
      summaryCreated = true;
      runningBalance = nextBalance;
      runningLifetime = nextLifetime;
      runningMonthlyPoints = nextMonthlyPoints;
      runningMonthlyVisits = nextMonthlyVisits;
      runningTotalVisits = nextTotalVisits;
      remainingCap = Math.max(0, cfg.monthlyCap - runningMonthlyPoints);

      awardedItems.push({
        id: item.id,
        type: item.type,
        points: grantedPoints,
        reason: item.reason,
      });
    } catch {
      // Stop processing further bonuses if a concurrent race or rule cap occurs;
      // previously committed batches remain safely persisted.
      break;
    }
  }

  const finalLevel = computeMemberLevel(runningLifetime, cfg);
  const awardedTotal = awardedItems.reduce((sum, x) => sum + x.points, 0);
  const leveledUp = awardedTotal > 0 && finalLevel !== previousLevel;

  if (awardedTotal > 0) {
    const reasonsSummary = awardedItems
      .slice(0, 3)
      .map((x) => `${x.reason} (+${x.points})`)
      .join(' · ');
    const capNote = monthlyCapReached ? ' (تم بلوغ السقف الشهري)' : '';
    const ptsNotifId = `notif_pts_${att.id}`;
    const ptsNotifPayload = buildNotificationDocData({
      id: ptsNotifId,
      recipientUid: recipientInfo.recipientUid,
      recipientRole: 'trainee',
      sender: actor,
      type: 'points_earned',
      title: `كسبت +${awardedTotal} نقطة ولاء!`,
      body: `${reasonsSummary}. رصيدك الحالي ${runningBalance} نقطة (${runningMonthlyPoints}/${cfg.monthlyCap} هذا الشهر)${capNote}.`,
      linkTab: 'overview',
      timestamp: serverTimestamp(),
    });
    void setDoc(doc(db, 'notifications', ptsNotifId), ptsNotifPayload).catch(() => {});

    if (leveledUp) {
      const lvlNotifId = `notif_lvl_${att.id}_${finalLevel}`;
      const lvlNotifPayload = buildNotificationDocData({
        id: lvlNotifId,
        recipientUid: recipientInfo.recipientUid,
        recipientRole: 'trainee',
        sender: actor,
        type: 'level_up',
        title: `ترقية إلى المستوى ${POINTS_LEVEL_LABELS_AR[finalLevel]}!`,
        body: `تهانينا! وصلت إلى ${runningLifetime} نقطة إجمالية وارتقيت من مستوى ${POINTS_LEVEL_LABELS_AR[previousLevel]} إلى ${POINTS_LEVEL_LABELS_AR[finalLevel]}.`,
        linkTab: 'overview',
        timestamp: serverTimestamp(),
      });
      void setDoc(doc(db, 'notifications', lvlNotifId), lvlNotifPayload).catch(() => {});
    }
  }

  return {
    awardedTotal,
    items: awardedItems,
    newBalance: runningBalance,
    newLifetimePoints: runningLifetime,
    newMonthlyPoints: runningMonthlyPoints,
    newLevel: finalLevel,
    previousLevel,
    leveledUp,
    monthlyCapReached,
  };
}

/**
 * Admin-only approval to grant points for an auto-closed or manually corrected visit
 * (which automatically earns 0 points by rule unless explicitly approved by Admin).
 */
export async function approvePointsForAttendanceAdminOnly(
  admin: UserAccount,
  record: AttendanceRecord,
  reason: string,
  customPoints?: number
): Promise<{
  awardedPoints: number;
  newBalance: number;
  newLevel: PointsLevel;
  queuedOffline: boolean;
}> {
  if (admin.role !== 'admin') {
    throw new Error('اعتماد نقاط الزيارات المغلقة تلقائياً أو المصححة متاح لمدير النظام فقط.');
  }
  if (record.status !== 'valid' || (record.subjectRole || 'trainee') !== 'trainee') {
    throw new Error('يمكن اعتماد النقاط فقط لسجلات حضور الأعضاء الصالحة (غير الملغاة).');
  }

  const cleanReason = reason.trim();
  if (
    cleanReason.length < POINTS_VALIDATION_LIMITS.reasonMin ||
    cleanReason.length > POINTS_VALIDATION_LIMITS.reasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح لاعتماد النقاط (3 أحرف على الأقل).');
  }

  const cfg = await getPointsSettings();
  const points =
    customPoints !== undefined ? Math.round(customPoints) : cfg.pointsPerVisit;
  if (!Number.isInteger(points) || points < 1 || points > 1000) {
    throw new Error('عدد النقاط المعتمدة يجب أن يكون عدداً صحيحاً بين 1 و 1000.');
  }

  const autoVisitId = `visit_${record.id}`;
  const adminApprovalId = `adj_att_${record.id}`;
  const [hasAutoVisit, hasAdminApproval, summarySnap, recipientInfo] = await Promise.all([
    ledgerDocExists(autoVisitId),
    ledgerDocExists(adminApprovalId),
    getDoc(doc(db, 'memberPointsSummary', record.memberId)),
    resolveMemberRecipientInfo(record.memberId),
  ]);

  if (hasAutoVisit || hasAdminApproval) {
    throw new Error('تم احتساب أو اعتماد نقاط لهذه الزيارة مسبقاً ولا يمكن تكرار المنح.');
  }

  const existingSummary = summarySnap.exists()
    ? (summarySnap.data() as MemberPointsSummary)
    : null;
  const optedIn = recipientInfo.optedIn ?? existingSummary?.optedIn ?? false;

  const todayKey = getCairoTodayKey();
  const currentMonthKey = todayKey.slice(0, 7);
  const recordDateKey = record.checkInDate || todayKey;
  const recordMonthKey = recordDateKey.slice(0, 7);

  const prevBalance = existingSummary?.balance ?? 0;
  const prevLifetime = existingSummary?.lifetimePoints ?? 0;
  const nextBalance = prevBalance + points;
  const nextLifetime = prevLifetime + points;

  // Keep summary's active month if it is already >= record's month
  const summaryMonthKey = existingSummary
    ? existingSummary.monthKey >= recordMonthKey
      ? existingSummary.monthKey
      : recordMonthKey
    : currentMonthKey;

  const prevMonthlyPoints =
    existingSummary && existingSummary.monthKey === summaryMonthKey
      ? existingSummary.monthlyPoints
      : 0;
  const nextMonthlyPoints =
    recordMonthKey === summaryMonthKey ? prevMonthlyPoints + points : prevMonthlyPoints;

  const prevMonthlyVisits =
    existingSummary && existingSummary.monthKey === summaryMonthKey
      ? existingSummary.monthlyVisits
      : 0;
  const nextMonthlyVisits =
    recordMonthKey === summaryMonthKey ? prevMonthlyVisits + 1 : prevMonthlyVisits;

  const nextTotalVisits = (existingSummary?.totalVisits ?? 0) + 1;
  const previousLevel: PointsLevel = existingSummary?.level ?? computeMemberLevel(prevLifetime, cfg);
  const nextLevel = computeMemberLevel(nextLifetime, cfg);
  const lastScoredDate =
    existingSummary?.lastScoredDate && existingSummary.lastScoredDate > recordDateKey
      ? existingSummary.lastScoredDate
      : recordDateKey;

  const batch = writeBatch(db);
  const now = serverTimestamp();
  batch.set(doc(db, 'pointsLedger', adminApprovalId), {
    id: adminApprovalId,
    memberId: record.memberId,
    memberName: record.memberName,
    type: 'admin_adjust' as const,
    points,
    reason: `${POINTS_LEDGER_TYPE_LABELS_AR.admin_adjust}: ${cleanReason}`.slice(
      0,
      POINTS_VALIDATION_LIMITS.reasonMax
    ),
    attendanceId: record.id,
    rewardId: '',
    redemptionId: '',
    monthKey: recordMonthKey,
    dateKey: recordDateKey,
    awardedBy: admin.uid,
    awardedByRole: 'admin' as const,
    createdAt: now,
  });

  const summaryPayload = {
    memberId: record.memberId,
    memberName: record.memberName,
    optedIn,
    balance: nextBalance,
    monthlyPoints: nextMonthlyPoints,
    monthKey: summaryMonthKey,
    lifetimePoints: nextLifetime,
    monthlyVisits: nextMonthlyVisits,
    totalVisits: nextTotalVisits,
    lastScoredDate,
    lastAttendanceId: record.id,
    lastLedgerId: adminApprovalId,
    level: nextLevel,
    updatedAt: now,
    updatedBy: admin.uid,
  };

  if (existingSummary) {
    batch.update(doc(db, 'memberPointsSummary', record.memberId), summaryPayload);
  } else {
    batch.set(doc(db, 'memberPointsSummary', record.memberId), summaryPayload);
  }

  const ptsNotifId = `notif_pts_${record.id}`;
  batch.set(
    doc(db, 'notifications', ptsNotifId),
    buildNotificationDocData({
      id: ptsNotifId,
      recipientUid: recipientInfo.recipientUid,
      recipientRole: 'trainee',
      sender: admin,
      type: 'points_earned',
      title: `تم اعتماد +${points} نقطة لحضورك`,
      body: `اعتمدت الإدارة نقاط زيارتك بتاريخ ${recordDateKey} (${cleanReason}). رصيدك الحالي ${nextBalance} نقطة.`,
      linkTab: 'overview',
      timestamp: now,
    })
  );

  if (nextLevel !== previousLevel) {
    const lvlNotifId = `notif_lvl_${record.id}_${nextLevel}`;
    batch.set(
      doc(db, 'notifications', lvlNotifId),
      buildNotificationDocData({
        id: lvlNotifId,
        recipientUid: recipientInfo.recipientUid,
        recipientRole: 'trainee',
        sender: admin,
        type: 'level_up',
        title: `ترقية إلى المستوى ${POINTS_LEVEL_LABELS_AR[nextLevel]}!`,
        body: `تهانينا! وصلت إلى ${nextLifetime} نقطة إجمالية وارتقيت إلى ${POINTS_LEVEL_LABELS_AR[nextLevel]}.`,
        linkTab: 'overview',
        timestamp: now,
      })
    );
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'POINTS_ADJUSTED',
    targetUid: record.memberId,
    targetLabel: `${record.memberName} (+${points} نقطة)`,
    details: `اعتماد إداري لنقاط زيارة (${recordDateKey} · سجل #${record.id}): +${points} نقطة — السبب: ${cleanReason}`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `pointsLedger/${adminApprovalId}`
  );

  return {
    awardedPoints: points,
    newBalance: nextBalance,
    newLevel: nextLevel,
    queuedOffline,
  };
}

// ============================================================================
// 5. Member Summary Directory, Admin Manual Adjustment & Audited Rebuild
// ============================================================================

export async function listMemberPointsSummaries(
  viewer: UserAccount,
  maxItems: number = 200
): Promise<{ items: MemberPointsSummary[]; fromCache: boolean }> {
  if (viewer.role !== 'admin' && viewer.role !== 'staff') {
    throw new Error('عرض ملخصات نقاط الأعضاء متاح للإدارة والاستقبال فقط.');
  }

  const safeLimit = Math.min(500, Math.max(10, Math.floor(maxItems)));
  try {
    const snap = await getDocs(
      query(
        collection(db, 'memberPointsSummary'),
        orderBy('lifetimePoints', 'desc'),
        limit(safeLimit)
      )
    );
    const items = snap.docs.map((d) => ({
      ...(d.data() as MemberPointsSummary),
      memberId: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }));
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'memberPointsSummary');
    throw error;
  }
}

export interface AdminAdjustPointsInput {
  memberId: string;
  memberName: string;
  deltaPoints: number;
  reason: string;
}

/**
 * Admin-only manual balance adjustment (creates an immutable pointsLedger entry + updates memberPointsSummary + auditLog).
 * Staff cannot invoke or pass security rules for manual point adjustments.
 */
export async function adminAdjustMemberPoints(
  admin: UserAccount,
  input: AdminAdjustPointsInput
): Promise<{
  entryId: string;
  newBalance: number;
  newLifetimePoints: number;
  newLevel: PointsLevel;
  previousLevel: PointsLevel;
  queuedOffline: boolean;
}> {
  if (admin.role !== 'admin') {
    throw new Error('التعديل اليدوي لرصيد النقاط متاح لمدير النظام فقط.');
  }

  const memberId = input.memberId.trim();
  const cleanName = input.memberName.trim().slice(0, 100) || 'عضو';
  const cleanReason = input.reason.trim();
  const deltaPoints = Math.round(Number(input.deltaPoints));

  if (!memberId) {
    throw new Error('معرّف العضو مطلوب.');
  }
  if (!Number.isInteger(deltaPoints) || deltaPoints === 0 || deltaPoints < -10000 || deltaPoints > 10000) {
    throw new Error('قيمة التعديل يجب أن تكون عدداً صحيحاً غير صفري بين -10000 و +10000.');
  }
  if (
    cleanReason.length < POINTS_VALIDATION_LIMITS.reasonMin ||
    cleanReason.length > POINTS_VALIDATION_LIMITS.reasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح للتعديل اليدوي (3 أحرف على الأقل).');
  }

  const [cfg, summarySnap, recipientInfo] = await Promise.all([
    getPointsSettings(),
    getDoc(doc(db, 'memberPointsSummary', memberId)),
    resolveMemberRecipientInfo(memberId),
  ]);

  const existingSummary = summarySnap.exists()
    ? (summarySnap.data() as MemberPointsSummary)
    : null;

  const prevBalance = existingSummary?.balance ?? 0;
  const prevLifetime = existingSummary?.lifetimePoints ?? 0;
  const previousLevel: PointsLevel = existingSummary?.level ?? computeMemberLevel(prevLifetime, cfg);

  const nextBalance = prevBalance + deltaPoints;
  if (nextBalance < 0) {
    throw new Error(
      `لا يمكن خصم ${Math.abs(deltaPoints)} نقطة لأن رصيد العضو الحالي هو ${prevBalance} نقطة فقط.`
    );
  }

  const todayKey = getCairoTodayKey();
  const currentMonthKey = todayKey.slice(0, 7);
  const optedIn = recipientInfo.optedIn ?? existingSummary?.optedIn ?? false;

  const nextLifetime = Math.max(0, prevLifetime + deltaPoints);
  const prevMonthly =
    existingSummary && existingSummary.monthKey === currentMonthKey
      ? existingSummary.monthlyPoints
      : 0;
  const nextMonthly = Math.max(0, prevMonthly + deltaPoints);
  const monthlyVisits =
    existingSummary && existingSummary.monthKey === currentMonthKey
      ? existingSummary.monthlyVisits
      : 0;
  const totalVisits = existingSummary?.totalVisits ?? 0;
  const nextLevel = computeMemberLevel(nextLifetime, cfg);

  const ledgerRef = doc(collection(db, 'pointsLedger'));
  const batch = writeBatch(db);

  batch.set(ledgerRef, {
    id: ledgerRef.id,
    memberId,
    memberName: cleanName,
    type: 'admin_adjust' as const,
    points: deltaPoints,
    reason: cleanReason,
    attendanceId: '',
    rewardId: '',
    redemptionId: '',
    monthKey: currentMonthKey,
    dateKey: todayKey,
    awardedBy: admin.uid,
    awardedByRole: 'admin' as const,
    createdAt: serverTimestamp(),
  });

  const summaryPayload = {
    memberId,
    memberName: cleanName,
    optedIn,
    balance: nextBalance,
    monthlyPoints: nextMonthly,
    monthKey: currentMonthKey,
    lifetimePoints: nextLifetime,
    monthlyVisits,
    totalVisits,
    lastScoredDate: existingSummary?.lastScoredDate ?? '',
    lastAttendanceId: existingSummary?.lastAttendanceId ?? '',
    lastLedgerId: ledgerRef.id,
    level: nextLevel,
    updatedAt: serverTimestamp(),
    updatedBy: admin.uid,
  };

  if (existingSummary) {
    batch.update(doc(db, 'memberPointsSummary', memberId), summaryPayload);
  } else {
    batch.set(doc(db, 'memberPointsSummary', memberId), summaryPayload);
  }

  const signLabel = deltaPoints > 0 ? `+${deltaPoints}` : `${deltaPoints}`;
  const now = serverTimestamp();

  if (deltaPoints > 0) {
    const ptsNotifId = `notif_pts_${ledgerRef.id}`;
    batch.set(
      doc(db, 'notifications', ptsNotifId),
      buildNotificationDocData({
        id: ptsNotifId,
        recipientUid: recipientInfo.recipientUid,
        recipientRole: 'trainee',
        sender: admin,
        type: 'points_earned',
        title: `تمت إضافة +${deltaPoints} نقطة إلى رصيدك`,
        body: `أضافت الإدارة ${deltaPoints} نقطة (${cleanReason}). رصيدك الحالي ${nextBalance} نقطة.`,
        linkTab: 'overview',
        timestamp: now,
      })
    );

    if (nextLevel !== previousLevel) {
      const lvlNotifId = `notif_lvl_${ledgerRef.id}_${nextLevel}`;
      batch.set(
        doc(db, 'notifications', lvlNotifId),
        buildNotificationDocData({
          id: lvlNotifId,
          recipientUid: recipientInfo.recipientUid,
          recipientRole: 'trainee',
          sender: admin,
          type: 'level_up',
          title: `ترقية إلى المستوى ${POINTS_LEVEL_LABELS_AR[nextLevel]}!`,
          body: `تهانينا! وصلت إلى ${nextLifetime} نقطة إجمالية وارتقيت إلى ${POINTS_LEVEL_LABELS_AR[nextLevel]}.`,
          linkTab: 'overview',
          timestamp: now,
        })
      );
    }
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'POINTS_ADJUSTED',
    targetUid: memberId,
    targetLabel: `${cleanName} (${signLabel} نقطة)`,
    details: `تعديل يدوي لرصيد نقاط ${cleanName}: ${signLabel} نقطة (الرصيد الجديد: ${nextBalance}، المستوى: ${POINTS_LEVEL_LABELS_AR[nextLevel]}) — السبب: ${cleanReason}`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `pointsLedger/${ledgerRef.id}`
  );

  return {
    entryId: ledgerRef.id,
    newBalance: nextBalance,
    newLifetimePoints: nextLifetime,
    newLevel: nextLevel,
    previousLevel,
    queuedOffline,
  };
}

interface ComputedSummaryFields {
  balance: number;
  monthlyPoints: number;
  monthKey: string;
  lifetimePoints: number;
  monthlyVisits: number;
  totalVisits: number;
  lastScoredDate: string;
  lastAttendanceId: string;
  lastLedgerId: string;
  level: PointsLevel;
}

function computeSummaryFieldsFromLedger(
  entries: PointsLedgerEntry[],
  cfg: Omit<PointsSettings, 'updatedAt' | 'updatedBy'>,
  currentMonthKey: string
): ComputedSummaryFields {
  const sorted = [...entries].sort((a, b) => {
    const msA = a.createdAt ? a.createdAt.toMillis() : 0;
    const msB = b.createdAt ? b.createdAt.toMillis() : 0;
    if (msA !== msB) return msA - msB;
    const dateCmp = (a.dateKey || '').localeCompare(b.dateKey || '');
    if (dateCmp !== 0) return dateCmp;
    return a.id.localeCompare(b.id);
  });

  let balanceRaw = 0;
  let lifetimeRaw = 0;
  let monthlyRaw = 0;
  let monthlyVisits = 0;
  let totalVisits = 0;
  let lastScoredDate = '';
  let lastAttendanceId = '';
  let lastLedgerId = '';

  for (const e of sorted) {
    balanceRaw += e.points;

    if (e.type !== 'redeem_reserve' && e.type !== 'redeem_refund') {
      lifetimeRaw = Math.max(0, lifetimeRaw + e.points);
      if (e.monthKey === currentMonthKey) {
        monthlyRaw = Math.max(0, monthlyRaw + e.points);
      }
    }

    const isVisitCountEntry = e.type === 'visit' || e.id.startsWith('adj_att_');
    if (isVisitCountEntry) {
      totalVisits += 1;
      if (e.monthKey === currentMonthKey) {
        monthlyVisits += 1;
      }
      if (e.dateKey && e.dateKey > lastScoredDate) {
        lastScoredDate = e.dateKey;
      }
      if (e.attendanceId) {
        lastAttendanceId = e.attendanceId;
      }
    }

    if (e.id) {
      lastLedgerId = e.id;
    }
  }

  const balance = Math.max(0, balanceRaw);
  const lifetimePoints = Math.max(0, lifetimeRaw);
  const monthlyPoints = Math.max(0, monthlyRaw);
  const level = computeMemberLevel(lifetimePoints, cfg);

  return {
    balance,
    monthlyPoints,
    monthKey: currentMonthKey,
    lifetimePoints,
    monthlyVisits,
    totalVisits,
    lastScoredDate,
    lastAttendanceId,
    lastLedgerId,
    level,
  };
}

function hasSummaryMismatch(
  existing: MemberPointsSummary | null,
  computed: ComputedSummaryFields
): boolean {
  if (!existing) return true;
  return (
    existing.balance !== computed.balance ||
    existing.lifetimePoints !== computed.lifetimePoints ||
    existing.monthlyPoints !== computed.monthlyPoints ||
    existing.monthKey !== computed.monthKey ||
    existing.monthlyVisits !== computed.monthlyVisits ||
    existing.totalVisits !== computed.totalVisits ||
    existing.level !== computed.level ||
    existing.lastLedgerId !== computed.lastLedgerId
  );
}

/**
 * Admin-only audited rebuild of a single member's points summary from append-only pointsLedger.
 */
export async function rebuildMemberPointsSummaryFromLedger(
  admin: UserAccount,
  memberId: string,
  fallbackName?: string
): Promise<{
  summary: MemberPointsSummary;
  entriesProcessed: number;
  mismatchFixed: boolean;
  queuedOffline: boolean;
}> {
  if (admin.role !== 'admin') {
    throw new Error('إعادة بناء ملخص النقاط من السجل متاح لمدير النظام فقط.');
  }

  const cleanId = memberId.trim();
  if (!cleanId) {
    throw new Error('معرّف العضو مطلوب.');
  }

  const currentMonthKey = getCairoTodayKey().slice(0, 7);
  const [cfg, ledgerSnap, summarySnap, userSnap] = await Promise.all([
    getPointsSettings(),
    getDocs(
      query(collection(db, 'pointsLedger'), where('memberId', '==', cleanId), limit(1000))
    ),
    getDoc(doc(db, 'memberPointsSummary', cleanId)),
    getDoc(doc(db, 'users', cleanId)).catch(() => null),
  ]);

  const entries: PointsLedgerEntry[] = ledgerSnap.docs.map((d) => ({
    ...(d.data() as PointsLedgerEntry),
    id: d.id,
  }));

  const existingSummary = summarySnap.exists()
    ? (summarySnap.data() as MemberPointsSummary)
    : null;
  const userDocData =
    userSnap && userSnap.exists() ? (userSnap.data() as UserAccount) : null;

  const memberName = (
    userDocData?.fullName ||
    existingSummary?.memberName ||
    entries[0]?.memberName ||
    fallbackName ||
    'عضو'
  )
    .trim()
    .slice(0, 100);
  const optedIn = userDocData
    ? Boolean(userDocData.leaderboardOptIn)
    : existingSummary?.optedIn ?? false;

  const computed = computeSummaryFieldsFromLedger(entries, cfg, currentMonthKey);
  const mismatchFixed = hasSummaryMismatch(existingSummary, computed);

  const summaryPayload = {
    memberId: cleanId,
    memberName,
    optedIn,
    ...computed,
    updatedAt: serverTimestamp(),
    updatedBy: admin.uid,
  };

  const batch = writeBatch(db);
  if (existingSummary) {
    batch.update(doc(db, 'memberPointsSummary', cleanId), summaryPayload);
  } else {
    batch.set(doc(db, 'memberPointsSummary', cleanId), summaryPayload);
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'POINTS_SUMMARIES_REBUILT',
    targetUid: cleanId,
    targetLabel: `${memberName} (${computed.balance} نقطة)`,
    details: `إعادة بناء ومطابقة ملخص نقاط ${memberName} من السجل (${entries.length} حركة): الرصيد ${computed.balance}، الإجمالي ${computed.lifetimePoints}، نقاط الشهر ${computed.monthlyPoints}، المستوى ${POINTS_LEVEL_LABELS_AR[computed.level]}${mismatchFixed ? ' (تم تصحيح فروق).' : ' (مطابق تماماً).'}` ,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `memberPointsSummary/${cleanId}`
  );

  return {
    summary: {
      ...summaryPayload,
      updatedAt: null,
    },
    entriesProcessed: entries.length,
    mismatchFixed,
    queuedOffline,
  };
}

/**
 * Admin-only audited rebuild of all member points summaries from the append-only pointsLedger.
 */
export async function rebuildAllPointsSummariesFromLedger(
  admin: UserAccount
): Promise<{
  rebuiltCount: number;
  mismatchesFixed: number;
  totalLedgerEntries: number;
}> {
  if (admin.role !== 'admin') {
    throw new Error('إعادة بناء جميع ملخصات النقاط من السجل متاح لمدير النظام فقط.');
  }

  const currentMonthKey = getCairoTodayKey().slice(0, 7);
  const [cfg, ledgerSnap, summariesSnap, traineesSnap] = await Promise.all([
    getPointsSettings(),
    getDocs(query(collection(db, 'pointsLedger'), limit(3000))),
    getDocs(query(collection(db, 'memberPointsSummary'), limit(1000))),
    getDocs(query(collection(db, 'users'), where('role', '==', 'trainee'), limit(1000))).catch(
      () => null
    ),
  ]);

  const byMember = new Map<string, PointsLedgerEntry[]>();
  ledgerSnap.docs.forEach((d) => {
    const entry = { ...(d.data() as PointsLedgerEntry), id: d.id };
    if (!entry.memberId) return;
    const arr = byMember.get(entry.memberId) ?? [];
    arr.push(entry);
    byMember.set(entry.memberId, arr);
  });

  const existingMap = new Map<string, MemberPointsSummary>();
  summariesSnap.docs.forEach((d) => {
    existingMap.set(d.id, { ...(d.data() as MemberPointsSummary), memberId: d.id });
  });

  const userMap = new Map<string, UserAccount>();
  if (traineesSnap) {
    traineesSnap.docs.forEach((d) => {
      userMap.set(d.id, { ...(d.data() as UserAccount), uid: d.id });
    });
  }

  const allMemberIds = new Set<string>([...byMember.keys(), ...existingMap.keys()]);
  const ops: Array<{
    memberId: string;
    isUpdate: boolean;
    payload: Record<string, unknown>;
  }> = [];
  let mismatchesFixed = 0;

  allMemberIds.forEach((memberId) => {
    const entries = byMember.get(memberId) ?? [];
    const existing = existingMap.get(memberId) ?? null;
    const userDoc = userMap.get(memberId) ?? null;
    const memberName = (
      userDoc?.fullName ||
      existing?.memberName ||
      entries[0]?.memberName ||
      'عضو'
    )
      .trim()
      .slice(0, 100);
    const optedIn = userDoc ? Boolean(userDoc.leaderboardOptIn) : existing?.optedIn ?? false;

    const computed = computeSummaryFieldsFromLedger(entries, cfg, currentMonthKey);
    if (hasSummaryMismatch(existing, computed)) {
      mismatchesFixed += 1;
    }

    ops.push({
      memberId,
      isUpdate: Boolean(existing),
      payload: {
        memberId,
        memberName,
        optedIn,
        ...computed,
        updatedAt: serverTimestamp(),
        updatedBy: admin.uid,
      },
    });
  });

  // Commit in batches of <= 350 writes
  const chunkSize = 350;
  for (let i = 0; i < ops.length; i += chunkSize) {
    const chunk = ops.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((op) => {
      const ref = doc(db, 'memberPointsSummary', op.memberId);
      if (op.isUpdate) {
        batch.update(ref, op.payload);
      } else {
        batch.set(ref, op.payload);
      }
    });
    await batch.commit();
  }

  const auditBatch = writeBatch(db);
  auditBatch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'POINTS_SUMMARIES_REBUILT',
    targetUid: 'allMembersPointsSummary',
    targetLabel: `${ops.length} عضو (${mismatchesFixed} فروق مصححة)`,
    details: `إعادة بناء شاملة لملخصات نقاط الأعضاء من السجل المصدري (${ledgerSnap.size} حركة): تم تحديث ${ops.length} ملخص وتصحيح ${mismatchesFixed} حالة اختلاف.`,
    createdAt: serverTimestamp(),
  });
  await auditBatch.commit();

  return {
    rebuiltCount: ops.length,
    mismatchesFixed,
    totalLedgerEntries: ledgerSnap.size,
  };
}


