import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import {
  EXERCISE_VALIDATION_LIMITS,
  MUSCLE_GROUP_LABELS_AR,
  type AchievementBadge,
  type AttendanceRecord,
  type CrowdLevel,
  type ExerciseDifficulty,
  type ExerciseItem,
  type GymCrowdStatus,
  type GymCrowdSummary,
  type HallOfFameLeader,
  type HallOfFameSummary,
  type LeaderboardEntry,
  type LeaderboardMonthlySummary,
  type LeaderboardRankItem,
  type MemberPointsSummary,
  type MuscleGroup,
  type PointsLevel,
  type PointsSettings,
} from '../types/gym';
import { getCairoTodayKey, normalizeSearchText } from '../utils/validation';
import { computeMemberLevel, getPointsSettings } from './pointsService';

// ============================================================================
// 1. Cairo Time Helpers & Safe Video URL Parser
// ============================================================================

export function getCairoHourAndMinute(date: Date = new Date()): {
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const rawHour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '12', 10);
  const rawMin = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
  const hour = Number.isFinite(rawHour) ? (rawHour === 24 ? 0 : Math.min(23, Math.max(0, rawHour))) : 12;
  const minute = Number.isFinite(rawMin) ? Math.min(59, Math.max(0, rawMin)) : 0;
  return { hour, minute };
}

export interface ParsedVideoInfo {
  isValidHttps: boolean;
  embedUrl: string | null;
  autoThumbnailUrl: string | null;
  provider: 'youtube' | 'vimeo' | 'external' | 'none';
}

export function parseVideoEmbed(rawUrl: string): ParsedVideoInfo {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { isValidHttps: false, embedUrl: null, autoThumbnailUrl: null, provider: 'none' };
  }
  if (!EXERCISE_VALIDATION_LIMITS.httpsUrlRegex.test(trimmed)) {
    return { isValidHttps: false, embedUrl: null, autoThumbnailUrl: null, provider: 'none' };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { isValidHttps: false, embedUrl: null, autoThumbnailUrl: null, provider: 'none' };
    }
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    // YouTube standard, short link, shorts, or embed
    let ytId: string | null = null;
    if (host === 'youtu.be') {
      ytId = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
    } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (parsed.pathname === '/watch') {
        ytId = parsed.searchParams.get('v');
      } else if (
        parsed.pathname.startsWith('/shorts/') ||
        parsed.pathname.startsWith('/embed/')
      ) {
        ytId = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
      }
    }

    if (ytId && /^[a-zA-Z0-9_-]{11}$/.test(ytId)) {
      return {
        isValidHttps: true,
        embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?rel=0`,
        autoThumbnailUrl: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
        provider: 'youtube',
      };
    }

    // Vimeo
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      const numericId = [...segments].reverse().find((s) => /^[0-9]{6,12}$/.test(s));
      if (numericId) {
        return {
          isValidHttps: true,
          embedUrl: `https://player.vimeo.com/video/${numericId}`,
          autoThumbnailUrl: null,
          provider: 'vimeo',
        };
      }
    }

    return {
      isValidHttps: true,
      embedUrl: null,
      autoThumbnailUrl: null,
      provider: 'external',
    };
  } catch {
    return { isValidHttps: false, embedUrl: null, autoThumbnailUrl: null, provider: 'none' };
  }
}

// ============================================================================
// 2. Achievement Badges Engine (Deterministic from real attendance records)
// ============================================================================

export function computeMemberBadges(
  records: AttendanceRecord[],
  streak: { currentStreakDays: number; thisMonthCount: number; totalValidCount: number },
  memberAttendanceCount = 0
): AchievementBadge[] {
  const valid = records.filter((r) => r.status === 'valid');
  const totalCount = Math.max(streak.totalValidCount, memberAttendanceCount);
  const earlyBirdCount = valid.filter((r) => r.checkInHour < 9).length;
  const nightOwlCount = valid.filter((r) => r.checkInHour >= 20).length;

  const makeBadge = (
    id: string,
    titleAr: string,
    descriptionAr: string,
    tier: AchievementBadge['tier'],
    current: number,
    target: number,
    unitAr: string
  ): AchievementBadge => {
    const clamped = Math.min(target, Math.max(0, current));
    const progressPct = target > 0 ? Math.round((clamped / target) * 100) : 0;
    return {
      id,
      titleAr,
      descriptionAr,
      tier,
      earned: current >= target,
      progressLabel: `${clamped} / ${target} ${unitAr}`,
      progressPct,
    };
  };

  return [
    makeBadge('first_step', 'الخطوة الأولى', 'إتمام أول حضور فعلي داخل النادي', 'bronze', totalCount, 1, 'زيارة'),
    makeBadge('streak_3', 'بداية نارية', '3 أيام حضور متتالية بدون انقطاع', 'bronze', streak.currentStreakDays, 3, 'أيام'),
    makeBadge('streak_7', 'بطل الأسبوع', '7 أيام حضور متتالية', 'silver', streak.currentStreakDays, 7, 'أيام'),
    makeBadge('streak_14', 'التزام حديدي', '14 يوم حضور متتالي', 'gold', streak.currentStreakDays, 14, 'يوم'),
    makeBadge('streak_30', 'أسطورة الشهر', '30 يوم حضور متتالي — قمة الانضباط', 'crimson', streak.currentStreakDays, 30, 'يوم'),
    makeBadge('monthly_8', 'منتظم الشهر', '8 زيارات خلال الشهر الحالي', 'bronze', streak.thisMonthCount, 8, 'زيارة'),
    makeBadge('monthly_15', 'نجم الشهر', '15 زيارة خلال الشهر الحالي', 'silver', streak.thisMonthCount, 15, 'زيارة'),
    makeBadge('monthly_22', 'وحش الصالة', '22 زيارة أو أكثر في شهر واحد', 'gold', streak.thisMonthCount, 22, 'زيارة'),
    makeBadge('total_10', 'نادي الـ 10', 'الوصول إلى 10 زيارات إجمالية', 'bronze', totalCount, 10, 'زيارة'),
    makeBadge('total_25', 'نادي الـ 25', 'الوصول إلى 25 زيارة إجمالية', 'silver', totalCount, 25, 'زيارة'),
    makeBadge('total_50', 'نادي الـ 50', 'الوصول إلى 50 زيارة إجمالية', 'gold', totalCount, 50, 'زيارة'),
    makeBadge('total_100', 'نادي المئوية', '100 زيارة في LIFE STYLE GYM', 'crimson', totalCount, 100, 'زيارة'),
    makeBadge('early_bird', 'صقر الصباح', '3 زيارات قبل الساعة 9 صباحاً', 'gold', earlyBirdCount, 3, 'زيارات'),
    makeBadge('night_owl', 'بطل المساء', '3 زيارات بعد الساعة 8 مساءً', 'silver', nightOwlCount, 3, 'زيارات'),
  ];
}

// ============================================================================
// 3. Live Gym Crowd ("ازدحام الجيم الآن")
// ============================================================================

export interface CrowdThresholdsConfig {
  capacity?: number;
  lowMaxPct?: number;
  mediumMaxPct?: number;
}

export function evaluateGymCrowdStatus(
  raw: GymCrowdSummary | null,
  thresholds?: CrowdThresholdsConfig
): GymCrowdStatus {
  const todayKey = getCairoTodayKey();
  const { hour: nowHour, minute: nowMinute } = getCairoHourAndMinute();
  const configuredCap =
    thresholds?.capacity && thresholds.capacity >= 10 ? thresholds.capacity : undefined;
  const capacity = configuredCap ?? (raw && raw.capacity >= 10 ? raw.capacity : 60);
  const lowMaxPct =
    thresholds?.lowMaxPct && thresholds.lowMaxPct >= 10 && thresholds.lowMaxPct <= 80
      ? thresholds.lowMaxPct
      : 40;
  const mediumMaxPct =
    thresholds?.mediumMaxPct && thresholds.mediumMaxPct > lowMaxPct && thresholds.mediumMaxPct <= 95
      ? thresholds.mediumMaxPct
      : 75;

  let estimatedNow = 0;
  let todayTotalCheckIns = 0;
  let isManualOverride = false;

  if (raw && raw.dateKey === todayKey) {
    todayTotalCheckIns = Math.max(0, raw.todayTotalCheckIns || 0);
    if (typeof raw.manualOverrideCount === 'number' && raw.manualOverrideCount >= 0) {
      estimatedNow = raw.manualOverrideCount;
      isManualOverride = true;
    } else {
      const prevWeight = Math.max(0, 1 - nowMinute / 60);
      if (raw.activeHour === nowHour) {
        const carry = raw.prevHour === nowHour - 1 ? Math.round((raw.prevHourCount || 0) * prevWeight) : 0;
        estimatedNow = Math.max(0, (raw.activeHourCount || 0) + carry);
      } else if (raw.activeHour === nowHour - 1) {
        estimatedNow = Math.max(0, Math.round((raw.activeHourCount || 0) * prevWeight));
      } else {
        estimatedNow = 0;
      }
    }
  }

  const occupancyPct = Math.min(100, Math.round((estimatedNow / capacity) * 100));
  let level: CrowdLevel = 'quiet';
  let labelAr = 'منخفض · هادئ ومثالي للتمرين';
  let adviceAr = 'الأجهزة متاحة بسهولة — وقت ممتاز للتركيز على تمرينك.';

  if (occupancyPct > 90) {
    level = 'peak';
    labelAr = 'مرتفع جداً · ذروة الازدحام';
    adviceAr = 'الصالة ممتلئة تقريباً حالياً؛ يفضّل التمرين السريع أو الحضور بعد ساعة.';
  } else if (occupancyPct > mediumMaxPct) {
    level = 'busy';
    labelAr = 'مرتفع · مزدحم نسبياً';
    adviceAr = 'حركة نشطة في الصالة؛ قد تحتاج لمشاركة بعض الأجهزة الأساسية.';
  } else if (occupancyPct > lowMaxPct) {
    level = 'moderate';
    labelAr = 'متوسط · حركة طبيعية';
    adviceAr = 'أجواء حماسية ومناسبة للتمرين بدون انتظار طويل.';
  }

  return {
    estimatedNow,
    capacity,
    occupancyPct,
    level,
    labelAr,
    adviceAr,
    todayTotalCheckIns,
    isManualOverride,
    updatedAt: raw?.updatedAt ?? null,
  };
}

export function prepareGymCrowdNextDoc(
  existing: GymCrowdSummary | null,
  checkInHour: number,
  todayKey: string,
  options: { preserveOverrideOnRollover?: boolean } = {}
): Omit<GymCrowdSummary, 'updatedAt'> {
  const capacity = existing && existing.capacity >= 10 ? existing.capacity : 60;
  const manualOverrideCount =
    existing && typeof existing.manualOverrideCount === 'number'
      ? existing.dateKey === todayKey || options.preserveOverrideOnRollover
        ? existing.manualOverrideCount
        : -1
      : -1;

  if (!existing || existing.dateKey !== todayKey) {
    return {
      dateKey: todayKey,
      capacity,
      todayTotalCheckIns: 1,
      activeHour: checkInHour,
      activeHourCount: 1,
      prevHour: -1,
      prevHourCount: 0,
      manualOverrideCount,
    };
  }

  if (existing.activeHour === checkInHour) {
    return {
      dateKey: todayKey,
      capacity,
      todayTotalCheckIns: (existing.todayTotalCheckIns || 0) + 1,
      activeHour: checkInHour,
      activeHourCount: (existing.activeHourCount || 0) + 1,
      prevHour: existing.prevHour ?? -1,
      prevHourCount: existing.prevHourCount ?? 0,
      manualOverrideCount,
    };
  }

  if (existing.activeHour === checkInHour - 1) {
    return {
      dateKey: todayKey,
      capacity,
      todayTotalCheckIns: (existing.todayTotalCheckIns || 0) + 1,
      activeHour: checkInHour,
      activeHourCount: 1,
      prevHour: existing.activeHour,
      prevHourCount: existing.activeHourCount || 0,
      manualOverrideCount,
    };
  }

  return {
    dateKey: todayKey,
    capacity,
    todayTotalCheckIns: (existing.todayTotalCheckIns || 0) + 1,
    activeHour: checkInHour,
    activeHourCount: 1,
    prevHour: -1,
    prevHourCount: 0,
    manualOverrideCount,
  };
}

export async function getGymCrowdSummary(): Promise<GymCrowdSummary | null> {
  try {
    const snap = await getDoc(doc(db, 'summary', 'gymCrowd'));
    if (!snap.exists()) return null;
    return snap.data() as GymCrowdSummary;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'summary/gymCrowd');
    return null;
  }
}

export async function getGymCrowdStatus(
  thresholds?: CrowdThresholdsConfig
): Promise<{
  raw: GymCrowdSummary | null;
  status: GymCrowdStatus;
}> {
  const raw = await getGymCrowdSummary();
  return { raw, status: evaluateGymCrowdStatus(raw, thresholds) };
}

export async function updateGymCrowdSettings(
  actor: UserAccount,
  input: { capacity: number; manualOverrideCount: number }
): Promise<{ status: GymCrowdStatus; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تحديث مؤشر ازدحام الجيم متاح للإدارة والاستقبال فقط.');
  }

  const capacity = Math.round(input.capacity);
  const manualOverrideCount = Math.round(input.manualOverrideCount);
  if (!Number.isFinite(capacity) || capacity < 10 || capacity > 1000) {
    throw new Error('السعة الاستيعابية يجب أن تكون بين 10 و 1000 متدرب.');
  }
  if (!Number.isFinite(manualOverrideCount) || manualOverrideCount < -1 || manualOverrideCount > 1000) {
    throw new Error('العدد اليدوي يجب أن يكون -1 (تلقائي) أو بين 0 و 1000.');
  }

  const todayKey = getCairoTodayKey();
  const { hour: nowHour } = getCairoHourAndMinute();
  const existing = await getGymCrowdSummary();

  const nextDoc: Omit<GymCrowdSummary, 'updatedAt'> =
    existing && existing.dateKey === todayKey
      ? {
          dateKey: todayKey,
          capacity,
          todayTotalCheckIns: existing.todayTotalCheckIns || 0,
          activeHour: existing.activeHour ?? nowHour,
          activeHourCount: existing.activeHourCount || 0,
          prevHour: existing.prevHour ?? -1,
          prevHourCount: existing.prevHourCount || 0,
          manualOverrideCount,
        }
      : {
          dateKey: todayKey,
          capacity,
          todayTotalCheckIns: 0,
          activeHour: nowHour,
          activeHourCount: 0,
          prevHour: -1,
          prevHourCount: 0,
          manualOverrideCount,
        };

  const batch = writeBatch(db);
  batch.set(doc(db, 'summary', 'gymCrowd'), {
    ...nextDoc,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'GYM_CROWD_UPDATED',
    targetUid: 'gymCrowd',
    targetLabel: `سعة ${capacity} · ${manualOverrideCount >= 0 ? `يدوي (${manualOverrideCount})` : 'حساب تلقائي'}`,
    details: `تحديث إعدادات مؤشر ازدحام الجيم: السعة ${capacity}، الوضع ${manualOverrideCount >= 0 ? `يدوي (${manualOverrideCount} متواجد الآن)` : 'تلقائي حسب الحضور الحي'}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    'summary/gymCrowd'
  );

  return {
    status: evaluateGymCrowdStatus({ ...nextDoc, updatedAt: null }),
    queuedOffline,
  };
}

// ============================================================================
// 4. Opt-In Monthly Leaderboards (3 Boards + Hall of Fame, Low Reads, Zero PII)
// ============================================================================

export type LeaderboardBoardType =
  | 'mostPoints'
  | 'mostVisits'
  | 'bestConsistency'
  | 'hallOfFame';

export const DEFAULT_MONTHLY_GOAL_VISITS = 12;

export function clampMonthlyGoalVisits(val?: number): number {
  const num = Math.round(Number(val ?? DEFAULT_MONTHLY_GOAL_VISITS));
  if (!Number.isFinite(num)) return DEFAULT_MONTHLY_GOAL_VISITS;
  return Math.min(31, Math.max(4, num));
}

export function computeMonthlyConsistencyPct(
  monthlyCheckIns: number,
  monthlyGoalVisits: number
): number {
  const visits = Math.max(0, Math.round(monthlyCheckIns));
  if (visits <= 0) return 0;
  const goal = clampMonthlyGoalVisits(monthlyGoalVisits);
  return Math.min(100, Math.max(0, Math.round((visits / goal) * 100)));
}

/**
 * Exposes only first name or username nickname on the opt-in leaderboard
 * (never full legal name, phone, email, or subscription status).
 */
export function getLeaderboardDisplayName(fullName?: string, username?: string): string {
  const firstToken = (fullName || '').trim().split(/\s+/)[0] || '';
  if (firstToken.length >= 2) {
    return firstToken.slice(0, 60);
  }
  const nick = (username || fullName || 'بطل').trim();
  return (nick.length >= 2 ? nick : `${nick}_`).slice(0, 60);
}

export async function getOwnLeaderboardEntry(uid: string): Promise<LeaderboardEntry | null> {
  try {
    const snap = await getDoc(doc(db, 'leaderboardEntries', uid));
    if (!snap.exists()) return null;
    return {
      ...(snap.data() as LeaderboardEntry),
      memberId: snap.id,
    };
  } catch {
    return null;
  }
}

export async function syncOwnLeaderboardEntry(
  user: UserAccount,
  stats: {
    optedIn: boolean;
    monthlyCheckIns: number;
    currentStreakDays: number;
    totalCheckIns: number;
    badgesCount: number;
    monthlyGoalVisits?: number;
    monthlyPoints?: number;
    lifetimePoints?: number;
    level?: PointsLevel;
  }
): Promise<LeaderboardEntry> {
  const monthKey = getCairoTodayKey().slice(0, 7);
  const memberId = getMemberIdForUser(user);

  // Read verified points summary & existing goal preference so client sync never violates summary caps
  const [summarySnap, existingEntrySnap] = await Promise.all([
    getDoc(doc(db, 'memberPointsSummary', memberId)).catch(() => null),
    stats.monthlyGoalVisits === undefined
      ? getDoc(doc(db, 'leaderboardEntries', memberId)).catch(() => null)
      : Promise.resolve(null),
  ]);

  const summary =
    summarySnap && summarySnap.exists() ? (summarySnap.data() as MemberPointsSummary) : null;
  const existingEntry =
    existingEntrySnap && existingEntrySnap.exists()
      ? (existingEntrySnap.data() as LeaderboardEntry)
      : null;

  const totalCheckIns = Math.min(100000, Math.max(0, Math.round(stats.totalCheckIns)));
  const monthlyCheckIns = Math.min(
    62,
    totalCheckIns,
    Math.max(0, Math.round(stats.monthlyCheckIns))
  );
  const currentStreakDays = Math.min(3650, Math.max(0, Math.round(stats.currentStreakDays)));
  const badgesCount = Math.min(20, Math.max(0, Math.round(stats.badgesCount)));

  const monthlyGoalVisits = clampMonthlyGoalVisits(
    stats.monthlyGoalVisits ?? existingEntry?.monthlyGoalVisits ?? DEFAULT_MONTHLY_GOAL_VISITS
  );
  const monthlyConsistencyPct = computeMonthlyConsistencyPct(
    monthlyCheckIns,
    monthlyGoalVisits
  );

  // Anti-forgery cap: never exceed verified memberPointsSummary totals
  const verifiedMonthlyMax = summary
    ? summary.monthKey === monthKey
      ? Math.max(0, summary.monthlyPoints)
      : 0
    : 0;
  const verifiedLifetimeMax = summary ? Math.max(0, summary.lifetimePoints) : 0;

  const rawMonthlyPoints =
    stats.monthlyPoints !== undefined
      ? Math.max(0, Math.round(stats.monthlyPoints))
      : verifiedMonthlyMax;
  const rawLifetimePoints =
    stats.lifetimePoints !== undefined
      ? Math.max(0, Math.round(stats.lifetimePoints))
      : verifiedLifetimeMax;

  const monthlyPoints = Math.min(50000, verifiedMonthlyMax, rawMonthlyPoints);
  const lifetimePoints = Math.min(10000000, verifiedLifetimeMax, rawLifetimePoints);
  const level: PointsLevel = summary?.level ?? stats.level ?? 'bronze';

  const displayName = getLeaderboardDisplayName(user.fullName, user.username);
  const payload = {
    memberId,
    displayName,
    photoUrl: user.photoUrl || '',
    optedIn: Boolean(stats.optedIn),
    monthKey,
    monthlyCheckIns,
    currentStreakDays,
    totalCheckIns,
    badgesCount,
    monthlyPoints,
    monthlyGoalVisits,
    monthlyConsistencyPct,
    lifetimePoints,
    level,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'leaderboardEntries', memberId), payload);
    await commitBatchWithSyncState(
      batch,
      OperationType.WRITE,
      `leaderboardEntries/${memberId}`
    );
    return {
      ...payload,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `leaderboardEntries/${memberId}`);
    throw error;
  }
}

export async function getMonthlyLeaderboardSummary(
  monthKey: string = getCairoTodayKey().slice(0, 7)
): Promise<{ summary: LeaderboardMonthlySummary | null; fromCache: boolean }> {
  try {
    const snap = await getDoc(doc(db, 'leaderboardMonthly', monthKey));
    if (!snap.exists()) {
      return { summary: null, fromCache: snap.metadata.fromCache };
    }
    const data = snap.data() as LeaderboardMonthlySummary;
    return {
      summary: {
        ...data,
        monthKey: snap.id,
        mostVisits: Array.isArray(data.mostVisits) ? data.mostVisits : [],
        mostPoints: Array.isArray(data.mostPoints) ? data.mostPoints : [],
        bestConsistency: Array.isArray(data.bestConsistency) ? data.bestConsistency : [],
      },
      fromCache: snap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `leaderboardMonthly/${monthKey}`);
    throw error;
  }
}

export async function getHallOfFameSummary(): Promise<{
  summary: HallOfFameSummary | null;
  fromCache: boolean;
}> {
  try {
    const snap = await getDoc(doc(db, 'summary', 'hallOfFame'));
    if (!snap.exists()) {
      return { summary: null, fromCache: snap.metadata.fromCache };
    }
    const data = snap.data() as HallOfFameSummary;
    return {
      summary: {
        ...data,
        leaders: Array.isArray(data.leaders) ? data.leaders : [],
      },
      fromCache: snap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'summary/hallOfFame');
    throw error;
  }
}

export async function listAvailableLeaderboardMonths(
  maxMonths: number = 12
): Promise<string[]> {
  const currentMonth = getCairoTodayKey().slice(0, 7);
  const set = new Set<string>([currentMonth]);
  try {
    const snap = await getDocs(
      query(
        collection(db, 'leaderboardMonthly'),
        orderBy('monthKey', 'desc'),
        limit(Math.min(24, Math.max(1, Math.floor(maxMonths))))
      )
    );
    snap.docs.forEach((d) => {
      if (/^[0-9]{4}-[0-9]{2}$/.test(d.id)) {
        set.add(d.id);
      }
    });
  } catch {
    // Non-blocking: at least current month is always selectable
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function buildLeaderboardAggregatesFromData(
  entries: LeaderboardEntry[],
  monthKey: string,
  settings: Partial<PointsSettings> | null | undefined,
  summaryMap?: Map<string, MemberPointsSummary>,
  prizesOverride?: { prizeTop1?: string; prizeTop2?: string; prizeTop3?: string }
): {
  monthly: Omit<LeaderboardMonthlySummary, 'updatedAt' | 'updatedBy'>;
  hallOfFameLeaders: HallOfFameLeader[];
} {
  const optedInEntries = entries.filter((e) => e.optedIn === true);

  interface NormalizedBoardCandidate {
    memberId: string;
    displayName: string;
    photoUrl: string;
    monthlyCheckIns: number;
    currentStreakDays: number;
    totalCheckIns: number;
    monthlyPoints: number;
    monthlyGoalVisits: number;
    monthlyConsistencyPct: number;
    lifetimePoints: number;
    level: PointsLevel;
  }

  const normalized: NormalizedBoardCandidate[] = optedInEntries.map((entry) => {
    const sum = summaryMap?.get(entry.memberId);
    const isSameMonth = entry.monthKey === monthKey;
    const monthlyCheckIns = isSameMonth ? Math.max(0, entry.monthlyCheckIns || 0) : 0;
    const monthlyPoints =
      sum && sum.monthKey === monthKey
        ? Math.max(0, sum.monthlyPoints || 0)
        : isSameMonth
          ? Math.max(0, entry.monthlyPoints || 0)
          : 0;
    const lifetimePoints = sum
      ? Math.max(sum.lifetimePoints || 0, entry.lifetimePoints || 0)
      : Math.max(0, entry.lifetimePoints || 0);
    const level: PointsLevel =
      sum?.level ?? entry.level ?? computeMemberLevel(lifetimePoints, settings);
    const monthlyGoalVisits = clampMonthlyGoalVisits(entry.monthlyGoalVisits);
    const monthlyConsistencyPct = computeMonthlyConsistencyPct(
      monthlyCheckIns,
      monthlyGoalVisits
    );

    return {
      memberId: entry.memberId,
      displayName: (entry.displayName || 'بطل').trim().slice(0, 60),
      photoUrl: entry.photoUrl || '',
      monthlyCheckIns,
      currentStreakDays: Math.max(0, entry.currentStreakDays || 0),
      totalCheckIns: Math.max(0, entry.totalCheckIns || 0),
      monthlyPoints,
      monthlyGoalVisits,
      monthlyConsistencyPct,
      lifetimePoints,
      level,
    };
  });

  const mostVisits: LeaderboardRankItem[] = normalized
    .filter((c) => c.monthlyCheckIns > 0)
    .sort((a, b) => {
      if (b.monthlyCheckIns !== a.monthlyCheckIns) return b.monthlyCheckIns - a.monthlyCheckIns;
      if (b.currentStreakDays !== a.currentStreakDays) {
        return b.currentStreakDays - a.currentStreakDays;
      }
      return b.totalCheckIns - a.totalCheckIns;
    })
    .slice(0, 50)
    .map((c) => ({
      memberId: c.memberId,
      displayName: c.displayName,
      photoUrl: c.photoUrl,
      value: c.monthlyCheckIns,
      secondaryValue: c.currentStreakDays,
      level: c.level,
    }));

  const mostPoints: LeaderboardRankItem[] = normalized
    .filter((c) => c.monthlyPoints > 0)
    .sort((a, b) => {
      if (b.monthlyPoints !== a.monthlyPoints) return b.monthlyPoints - a.monthlyPoints;
      if (b.monthlyCheckIns !== a.monthlyCheckIns) return b.monthlyCheckIns - a.monthlyCheckIns;
      return b.lifetimePoints - a.lifetimePoints;
    })
    .slice(0, 50)
    .map((c) => ({
      memberId: c.memberId,
      displayName: c.displayName,
      photoUrl: c.photoUrl,
      value: c.monthlyPoints,
      secondaryValue: c.monthlyCheckIns,
      level: c.level,
    }));

  const bestConsistency: LeaderboardRankItem[] = normalized
    .filter((c) => c.monthlyCheckIns >= 1 && c.monthlyConsistencyPct > 0)
    .sort((a, b) => {
      if (b.monthlyConsistencyPct !== a.monthlyConsistencyPct) {
        return b.monthlyConsistencyPct - a.monthlyConsistencyPct;
      }
      if (b.monthlyCheckIns !== a.monthlyCheckIns) return b.monthlyCheckIns - a.monthlyCheckIns;
      return b.currentStreakDays - a.currentStreakDays;
    })
    .slice(0, 50)
    .map((c) => ({
      memberId: c.memberId,
      displayName: c.displayName,
      photoUrl: c.photoUrl,
      value: c.monthlyConsistencyPct,
      secondaryValue: c.monthlyGoalVisits,
      level: c.level,
    }));

  const hallOfFameLeaders: HallOfFameLeader[] = normalized
    .filter((c) => c.lifetimePoints > 0 || c.totalCheckIns > 0)
    .sort((a, b) => {
      if (b.lifetimePoints !== a.lifetimePoints) return b.lifetimePoints - a.lifetimePoints;
      if (b.totalCheckIns !== a.totalCheckIns) return b.totalCheckIns - a.totalCheckIns;
      return b.currentStreakDays - a.currentStreakDays;
    })
    .slice(0, 50)
    .map((c) => ({
      memberId: c.memberId,
      displayName: c.displayName,
      photoUrl: c.photoUrl,
      lifetimePoints: c.lifetimePoints,
      totalCheckIns: c.totalCheckIns,
      currentStreakDays: c.currentStreakDays,
      level: c.level,
    }));

  const prizeTop1 = (prizesOverride?.prizeTop1 ?? settings?.top1Prize ?? '')
    .trim()
    .slice(0, 120);
  const prizeTop2 = (prizesOverride?.prizeTop2 ?? settings?.top2Prize ?? '')
    .trim()
    .slice(0, 120);
  const prizeTop3 = (prizesOverride?.prizeTop3 ?? settings?.top3Prize ?? '')
    .trim()
    .slice(0, 120);

  return {
    monthly: {
      monthKey,
      prizeTop1,
      prizeTop2,
      prizeTop3,
      mostVisits,
      mostPoints,
      bestConsistency,
      totalOptedInCount: optedInEntries.length,
    },
    hallOfFameLeaders,
  };
}

/**
 * Admin/Staff only: rebuilds and publishes the pre-aggregated monthly boards
 * (/leaderboardMonthly/{monthKey}) and all-time Hall of Fame (/summary/hallOfFame)
 * strictly from optedIn == true members so trainees read only 1-2 summary docs.
 */
export async function refreshMonthlyLeaderboardAndHallOfFame(
  actor: UserAccount,
  monthKey: string = getCairoTodayKey().slice(0, 7),
  prizesOverride?: { prizeTop1?: string; prizeTop2?: string; prizeTop3?: string }
): Promise<{
  monthly: LeaderboardMonthlySummary;
  hallOfFame: HallOfFameSummary;
  queuedOffline: boolean;
}> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تحديث ونشر لوحات المتصدرين متاح للإدارة والاستقبال فقط.');
  }

  const currentMonthKey = getCairoTodayKey().slice(0, 7);
  const [entriesSnap, summariesSnap, cfg, existingMonthlySnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'leaderboardEntries'),
        where('optedIn', '==', true),
        limit(500)
      )
    ),
    getDocs(query(collection(db, 'memberPointsSummary'), limit(500))),
    getPointsSettings(),
    getDoc(doc(db, 'leaderboardMonthly', monthKey)).catch(() => null),
  ]);

  const entries: LeaderboardEntry[] = entriesSnap.docs.map((d) => ({
    ...(d.data() as LeaderboardEntry),
    memberId: d.id,
  }));

  const summaryMap = new Map<string, MemberPointsSummary>();
  summariesSnap.docs.forEach((d) => {
    summaryMap.set(d.id, {
      ...(d.data() as MemberPointsSummary),
      memberId: d.id,
    });
  });

  const existingMonthly =
    existingMonthlySnap && existingMonthlySnap.exists()
      ? (existingMonthlySnap.data() as LeaderboardMonthlySummary)
      : null;

  const resolvedPrizes = {
    prizeTop1:
      prizesOverride?.prizeTop1 !== undefined
        ? prizesOverride.prizeTop1
        : existingMonthly?.prizeTop1 ?? cfg.top1Prize,
    prizeTop2:
      prizesOverride?.prizeTop2 !== undefined
        ? prizesOverride.prizeTop2
        : existingMonthly?.prizeTop2 ?? cfg.top2Prize,
    prizeTop3:
      prizesOverride?.prizeTop3 !== undefined
        ? prizesOverride.prizeTop3
        : existingMonthly?.prizeTop3 ?? cfg.top3Prize,
  };

  const built = buildLeaderboardAggregatesFromData(
    entries,
    monthKey,
    cfg,
    summaryMap,
    resolvedPrizes
  );

  const batch = writeBatch(db);
  batch.set(doc(db, 'leaderboardMonthly', monthKey), {
    ...built.monthly,
    updatedAt: serverTimestamp(),
    updatedBy: actor.uid,
  });

  // Update all-time Hall of Fame whenever refreshing current month (or if explicitly current)
  const shouldUpdateHallOfFame = monthKey === currentMonthKey;
  if (shouldUpdateHallOfFame) {
    batch.set(doc(db, 'summary', 'hallOfFame'), {
      leaders: built.hallOfFameLeaders,
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    });
  }

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `leaderboardMonthly/${monthKey}`
  );

  return {
    monthly: {
      ...built.monthly,
      updatedAt: null,
      updatedBy: actor.uid,
    },
    hallOfFame: {
      leaders: built.hallOfFameLeaders,
      updatedAt: null,
      updatedBy: actor.uid,
    },
    queuedOffline,
  };
}

/**
 * Admin/Staff only: updates top-3 prizes for a specific monthKey.
 * If the monthly summary exists, preserves rankings (or builds if missing).
 */
export async function updateMonthlyLeaderboardPrizes(
  actor: UserAccount,
  monthKey: string,
  prizes: { prizeTop1: string; prizeTop2: string; prizeTop3: string }
): Promise<{ monthly: LeaderboardMonthlySummary; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تعديل جوائز الشهر متاح للإدارة والاستقبال فقط.');
  }

  const prizeTop1 = prizes.prizeTop1.trim().slice(0, 120);
  const prizeTop2 = prizes.prizeTop2.trim().slice(0, 120);
  const prizeTop3 = prizes.prizeTop3.trim().slice(0, 120);

  const existingSnap = await getDoc(doc(db, 'leaderboardMonthly', monthKey));
  if (!existingSnap.exists()) {
    const res = await refreshMonthlyLeaderboardAndHallOfFame(actor, monthKey, {
      prizeTop1,
      prizeTop2,
      prizeTop3,
    });
    return { monthly: res.monthly, queuedOffline: res.queuedOffline };
  }

  const existing = existingSnap.data() as LeaderboardMonthlySummary;
  const payload = {
    monthKey,
    prizeTop1,
    prizeTop2,
    prizeTop3,
    mostVisits: Array.isArray(existing.mostVisits) ? existing.mostVisits : [],
    mostPoints: Array.isArray(existing.mostPoints) ? existing.mostPoints : [],
    bestConsistency: Array.isArray(existing.bestConsistency) ? existing.bestConsistency : [],
    totalOptedInCount: Math.max(0, existing.totalOptedInCount || 0),
    updatedAt: serverTimestamp(),
    updatedBy: actor.uid,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'leaderboardMonthly', monthKey), payload);
  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `leaderboardMonthly/${monthKey}`
  );

  return {
    monthly: {
      ...payload,
      updatedAt: null,
      updatedBy: actor.uid,
    },
    queuedOffline,
  };
}

export async function listMonthlyLeaderboard(
  monthKey: string = getCairoTodayKey().slice(0, 7)
): Promise<{ entries: LeaderboardEntry[]; fromCache: boolean }> {
  try {
    // Single-field where query — zero composite indexes & strictly matches security rule
    const snap = await getDocs(
      query(
        collection(db, 'leaderboardEntries'),
        where('optedIn', '==', true),
        limit(100)
      )
    );

    const entries: LeaderboardEntry[] = snap.docs
      .map((d) => {
        const data = d.data() as LeaderboardEntry;
        const isCurrentMonth = data.monthKey === monthKey;
        return {
          ...data,
          memberId: d.id,
          monthlyCheckIns: isCurrentMonth ? data.monthlyCheckIns : 0,
        };
      })
      .sort((a, b) => {
        if (b.monthlyCheckIns !== a.monthlyCheckIns) return b.monthlyCheckIns - a.monthlyCheckIns;
        if (b.currentStreakDays !== a.currentStreakDays) return b.currentStreakDays - a.currentStreakDays;
        return b.totalCheckIns - a.totalCheckIns;
      });

    return { entries, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leaderboardEntries');
    throw error;
  }
}

// ============================================================================
// 5. Exercise Library with Video Links (Admin & Coach manage, All read)
// ============================================================================

export async function listExercises(
  viewer: UserAccount,
  options: {
    muscleGroup?: MuscleGroup | 'all';
    difficulty?: ExerciseDifficulty | 'all';
    search?: string;
    includeArchived?: boolean;
  } = {}
): Promise<{ items: ExerciseItem[]; fromCache: boolean }> {
  const canSeeArchived =
    viewer.role === 'admin' || viewer.role === 'staff' || viewer.role === 'coach';
  const showArchived = canSeeArchived && Boolean(options.includeArchived);
  const searchNorm = normalizeSearchText(options.search ?? '');

  try {
    const constraints: QueryConstraint[] = showArchived
      ? [orderBy('updatedAt', 'desc'), limit(200)]
      : [where('active', '==', true), limit(200)];

    const snap = await getDocs(query(collection(db, 'exercises'), ...constraints));
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as ExerciseItem),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((item) => {
        if (!showArchived && !item.active) return false;
        if (options.muscleGroup && options.muscleGroup !== 'all' && item.muscleGroup !== options.muscleGroup) {
          return false;
        }
        if (options.difficulty && options.difficulty !== 'all' && item.difficulty !== options.difficulty) {
          return false;
        }
        if (searchNorm) {
          const hay = normalizeSearchText(
            `${item.title} ${item.equipment} ${item.sportName} ${MUSCLE_GROUP_LABELS_AR[item.muscleGroup]}`
          );
          if (!hay.includes(searchNorm)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));

    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exercises');
    throw error;
  }
}

export interface SaveExerciseInput {
  id?: string;
  title: string;
  muscleGroup: MuscleGroup;
  sportId: string;
  sportName: string;
  difficulty: ExerciseDifficulty;
  equipment: string;
  setsReps: string;
  videoUrl: string;
  thumbnailUrl?: string;
  instructions: string;
  tips: string;
}

export async function saveExercise(
  actor: UserAccount,
  input: SaveExerciseInput
): Promise<{ item: ExerciseItem; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'coach') {
    throw new Error('إضافة وتعديل التمارين متاح لمدير النظام والمدربين فقط.');
  }

  const title = input.title.trim();
  const titleLower = normalizeSearchText(title);
  const equipment = input.equipment.trim();
  const setsReps = input.setsReps.trim();
  const videoUrl = input.videoUrl.trim();
  const parsedVideo = parseVideoEmbed(videoUrl);
  const thumbnailUrl = (input.thumbnailUrl?.trim() || parsedVideo.autoThumbnailUrl || '').trim();
  const instructions = input.instructions.trim();
  const tips = input.tips.trim();

  if (
    title.length < EXERCISE_VALIDATION_LIMITS.titleMin ||
    title.length > EXERCISE_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('يرجى إدخال اسم واضح للتمرين (من 2 إلى 120 حرفاً).');
  }
  if (videoUrl && !parsedVideo.isValidHttps) {
    throw new Error('رابط الفيديو يجب أن يبدأ بـ https:// ويكون رابطاً صحيحاً (مثل YouTube أو Vimeo).');
  }
  if (videoUrl.length > EXERCISE_VALIDATION_LIMITS.urlMax) {
    throw new Error('رابط الفيديو طويل جداً (الحد الأقصى 500 حرف).');
  }
  if (thumbnailUrl && !EXERCISE_VALIDATION_LIMITS.httpsUrlRegex.test(thumbnailUrl)) {
    throw new Error('رابط الصورة المصغرة يجب أن يبدأ بـ https://.');
  }
  if (instructions.length > EXERCISE_VALIDATION_LIMITS.instructionsMax) {
    throw new Error('شرح التمرين طويل جداً (الحد الأقصى 1500 حرف).');
  }
  if (tips.length > EXERCISE_VALIDATION_LIMITS.tipsMax) {
    throw new Error('نصائح الأداء طويلة جداً (الحد الأقصى 600 حرف).');
  }

  const ref = input.id ? doc(db, 'exercises', input.id) : doc(collection(db, 'exercises'));
  const batch = writeBatch(db);

  if (input.id) {
    batch.update(ref, {
      title,
      titleLower,
      muscleGroup: input.muscleGroup,
      sportId: input.sportId || '',
      sportName: input.sportName || '',
      difficulty: input.difficulty,
      equipment,
      setsReps,
      videoUrl,
      thumbnailUrl,
      instructions,
      tips,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(ref, {
      id: ref.id,
      title,
      titleLower,
      muscleGroup: input.muscleGroup,
      sportId: input.sportId || '',
      sportName: input.sportName || '',
      difficulty: input.difficulty,
      equipment,
      setsReps,
      videoUrl,
      thumbnailUrl,
      instructions,
      tips,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
      createdByName: actor.fullName || actor.username,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: input.id ? 'EXERCISE_UPDATED' : 'EXERCISE_CREATED',
    targetUid: ref.id,
    targetLabel: title,
    details: `${input.id ? 'تعديل' : 'إضافة'} تمرين "${title}" (${MUSCLE_GROUP_LABELS_AR[input.muscleGroup]}) في مكتبة التمارين.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    input.id ? OperationType.UPDATE : OperationType.CREATE,
    `exercises/${ref.id}`
  );

  return {
    item: {
      id: ref.id,
      title,
      titleLower,
      muscleGroup: input.muscleGroup,
      sportId: input.sportId || '',
      sportName: input.sportName || '',
      difficulty: input.difficulty,
      equipment,
      setsReps,
      videoUrl,
      thumbnailUrl,
      instructions,
      tips,
      active: true,
      createdAt: null,
      updatedAt: null,
      createdBy: actor.uid,
      createdByName: actor.fullName || actor.username,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function toggleExerciseArchive(
  actor: UserAccount,
  item: ExerciseItem,
  nextActive: boolean
): Promise<{ queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'coach') {
    throw new Error('أرشفة أو استعادة التمارين متاحة لمدير النظام والمدربين فقط.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'exercises', item.id), {
    active: nextActive,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: nextActive ? 'EXERCISE_UPDATED' : 'EXERCISE_ARCHIVED',
    targetUid: item.id,
    targetLabel: item.title,
    details: `${nextActive ? 'استعادة' : 'أرشفة'} تمرين "${item.title}" في مكتبة التمارين.`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `exercises/${item.id}`);
}

const STARTER_EXERCISES: Omit<SaveExerciseInput, 'id' | 'sportId' | 'sportName'>[] = [
  {
    title: 'ضغط صدر مستوي بالبار (Barbell Bench Press)',
    muscleGroup: 'chest',
    difficulty: 'intermediate',
    equipment: 'بار أولمبي وبنش مستوي',
    setsReps: '4 مجموعات × 8–10 تكرارات',
    videoUrl: 'https://www.youtube.com/watch?v=rT7DgCr-3pg',
    instructions:
      'استلقِ على البنش مع تثبيت القدمين على الأرض وضم لوحي الكتف للخلف. أنزل البار ببطء حتى منتصف الصدر ثم ادفعه للأعلى بثبات مع إخراج الزفير.',
    tips: 'حافظ على زاوية الكوع 45 درجة تقريباً لتجنب إجهاد مفصل الكتف.',
  },
  {
    title: 'سحب علوي واسع للظهر (Lat Pulldown)',
    muscleGroup: 'back',
    difficulty: 'beginner',
    equipment: 'جهاز السحب العلوي (Cable)',
    setsReps: '4 مجموعات × 10–12 تكرار',
    videoUrl: 'https://www.youtube.com/watch?v=CAwf7n6Luuc',
    instructions:
      'أمسك البار بقبضة أوسع قليلاً من الكتفين، واجلس مع إمالة خفيفة للخلف. اسحب البار نحو أعلى الصدر بقيادة الكوعين للأسفل ثم ارجع ببطء.',
    tips: 'تجنب أرجحة الظهر بالكامل؛ ركز على شد عضلات المجنص (Lats).',
  },
  {
    title: 'القرفصاء بالبار (Barbell Back Squat)',
    muscleGroup: 'legs',
    difficulty: 'intermediate',
    equipment: 'بار أولمبي وراك سكوات',
    setsReps: '4 مجموعات × 8–10 تكرارات',
    videoUrl: 'https://www.youtube.com/watch?v=ultWZbUMPL8',
    instructions:
      'ضع البار على أعلى الظهر وافتح القدمين بعرض الكتفين. انزل بالحوض للخلف وللأسفل حتى يصبح الفخذان موازيين للأرض ثم ادفع بالكعبين للصعود.',
    tips: 'حافظ على استقامة الظهر وشد عضلات البطن (Bracing) طوال الحركة.',
  },
  {
    title: 'الرفرفة الجانبية بالدمبل (Dumbbell Lateral Raise)',
    muscleGroup: 'shoulders',
    difficulty: 'beginner',
    equipment: 'زوج دمبل',
    setsReps: '3 مجموعات × 12–15 تكرار',
    videoUrl: 'https://www.youtube.com/watch?v=3VcKaXpzqRo',
    instructions:
      'قف مستقيماً مع انثناء خفيف جداً في الكوعين. ارفع الدمبل للجانبين حتى مستوى الكتف مع توقف ثانية في الأعلى ثم انزل بتحكم.',
    tips: 'اختر وزناً مناسباً يسمح بالأداء النقي بدون رفع الكتفين للأعلى.',
  },
  {
    title: 'تمرين البايسبس بالدمبل بالتبادل (Alternating Dumbbell Curl)',
    muscleGroup: 'arms',
    difficulty: 'beginner',
    equipment: 'زوج دمبل',
    setsReps: '3 مجموعات × 12 تكرار لكل ذراع',
    videoUrl: 'https://www.youtube.com/watch?v=sAq_ocpRh_I',
    instructions:
      'ثبّت الكوعين بجانب الجذع وارفع الدمبل بلف المعصم للأعلى حتى انقباض البايسبس بالكامل، ثم أنزله ببطء.',
    tips: 'لا تحرك الكوعين للأمام أثناء الرفع للحفاظ على التوتر في العضلة.',
  },
  {
    title: 'البلانك الثابت للبطن والوسط (Forearm Plank)',
    muscleGroup: 'core',
    difficulty: 'beginner',
    equipment: 'بساط تمرين (Mat)',
    setsReps: '3 مجموعات × 45–60 ثانية',
    videoUrl: 'https://www.youtube.com/watch?v=pSHjTRCQxIw',
    instructions:
      'ارتكز على الساعدين وأطراف الأصابع بحيث يكون الجسم في خط مستقيم من الرأس حتى الكعبين مع شد البطن والأرداف.',
    tips: 'تجنب هبوط أسفل الظهر وتنفس بشكل منتظم طوال الثبات.',
  },
  {
    title: 'الرفعة الميتة بالبار (Conventional Deadlift)',
    muscleGroup: 'full_body',
    difficulty: 'advanced',
    equipment: 'بار أولمبي وأوزان',
    setsReps: '4 مجموعات × 5–6 تكرارات',
    videoUrl: 'https://www.youtube.com/watch?v=op9kVnSso6Q',
    instructions:
      'قف والبار فوق منتصف القدم، اثنِ الركبتين وأمسك البار بظهر مستقيم تماماً، ثم ادفع الأرض بقدميك لرفع الوزن قريباً من الساقين.',
    tips: 'سخّن جيداً قبل الأوزان العالية وتوقف فوراً إذا تقوّس أسفل الظهر.',
  },
  {
    title: 'أساسيات لكمات الملاكمة (Jab - Cross Combo)',
    muscleGroup: 'combat',
    difficulty: 'beginner',
    equipment: 'قفازات ملاكمة وكيس ملاكمة أو تمرين ظل',
    setsReps: '4 جولات × 2 دقيقة (راحة 45 ثانية)',
    videoUrl: 'https://www.youtube.com/watch?v=kKDHdsTUR0s',
    instructions:
      'قف بوضعية الحماية مع رفع اليدين قرب الذقن. نفّذ لكمة جاب سريعة باليد الأمامية متبوعة بكروس قوية مع تدوير الحوض والقدم الخلفية.',
    tips: 'أعد اليد مباشرة للدفاع بعد كل لكمة وحافظ على حركة القدمين خفيفة.',
  },
];

/**
 * User-initiated starter library seed (strictly <= 8 docs, Admin/Coach only, never runs automatically).
 */
export async function seedStarterExercises(
  actor: UserAccount
): Promise<{ count: number; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'coach') {
    throw new Error('إضافة التمارين الأساسية متاحة لمدير النظام والمدربين فقط.');
  }

  const batch = writeBatch(db);
  for (const ex of STARTER_EXERCISES) {
    const ref = doc(collection(db, 'exercises'));
    const parsed = parseVideoEmbed(ex.videoUrl);
    batch.set(ref, {
      id: ref.id,
      title: ex.title,
      titleLower: normalizeSearchText(ex.title),
      muscleGroup: ex.muscleGroup,
      sportId: '',
      sportName: '',
      difficulty: ex.difficulty,
      equipment: ex.equipment,
      setsReps: ex.setsReps,
      videoUrl: ex.videoUrl,
      thumbnailUrl: parsed.autoThumbnailUrl || '',
      instructions: ex.instructions,
      tips: ex.tips,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
      createdByName: actor.fullName || actor.username,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'EXERCISE_CREATED',
    targetUid: 'starter_pack',
    targetLabel: `${STARTER_EXERCISES.length} تمارين أساسية`,
    details: `إضافة حزمة البداية (${STARTER_EXERCISES.length} تمارين أساسية بالفيديو) إلى مكتبة التمارين.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    'exercises'
  );
  return { count: STARTER_EXERCISES.length, queuedOffline };
}
