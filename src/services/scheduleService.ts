import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type DocumentSnapshot,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import {
  CLASS_VALIDATION_LIMITS,
  WEEKDAY_LABEL_MAP,
  WEEKDAY_OPTIONS,
  type BookingStatus,
  type ClassBooking,
  type GymClass,
  type SportActivity,
} from '../types/gym';
import { getCairoTodayKey, normalizeSearchText } from '../utils/validation';
import { buildNotificationDocData } from '../utils/notificationHelpers';

// ============================================================================
// Africa/Cairo Date & Time Helpers (Saturday = 0 .. Friday = 6, DST-safe)
// ============================================================================

export interface CairoWeekDayInfo {
  dayOfWeek: number; // 0 = Saturday .. 6 = Friday
  dateKey: string; // YYYY-MM-DD
  labelAr: string;
  shortAr: string;
  shortDateAr: string; // e.g. "15 ديسمبر"
  isToday: boolean;
}

const SHORT_WEEKDAY_TO_INDEX: Record<string, number> = {
  Sat: 0,
  Sun: 1,
  Mon: 2,
  Tue: 3,
  Wed: 4,
  Thu: 5,
  Fri: 6,
};

function addCalendarDaysUtc(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function diffCalendarDaysUtc(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map((n) => Number.parseInt(n, 10));
  const [y2, m2, d2] = toKey.split('-').map((n) => Number.parseInt(n, 10));
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

function formatShortArabicDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(dt);
}

export function getCairoNowParts(now: Date = new Date()): {
  todayKey: string;
  dayOfWeek: number;
  minutesSinceMidnight: number;
} {
  const todayKey = getCairoTodayKey(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sat';
  let hour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
  if (hour === 24) hour = 0;
  const minute = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);

  return {
    todayKey,
    dayOfWeek: SHORT_WEEKDAY_TO_INDEX[weekdayStr] ?? 0,
    minutesSinceMidnight: hour * 60 + minute,
  };
}

/**
 * Returns the 7 days (Saturday .. Friday) for the current Cairo week + weekOffset.
 */
export function getCairoWeekDays(weekOffset = 0): CairoWeekDayInfo[] {
  const { todayKey, dayOfWeek } = getCairoNowParts();
  const saturdayKey = addCalendarDaysUtc(todayKey, -dayOfWeek + weekOffset * 7);

  return WEEKDAY_OPTIONS.map((opt) => {
    const dateKey = addCalendarDaysUtc(saturdayKey, opt.day);
    return {
      dayOfWeek: opt.day,
      dateKey,
      labelAr: opt.labelAr,
      shortAr: opt.shortAr,
      shortDateAr: formatShortArabicDate(dateKey),
      isToday: dateKey === todayKey,
    };
  });
}

export function parseTimeToMinutes(hhmm: string): number {
  const trimmed = hhmm.trim();
  if (!CLASS_VALIDATION_LIMITS.timeRegex.test(trimmed)) {
    return Number.NaN;
  }
  const [hStr, mStr] = trimmed.split(':');
  return Number.parseInt(hStr, 10) * 60 + Number.parseInt(mStr, 10);
}

export function formatTime12Ar(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr, 10);
  if (Number.isNaN(h)) return hhmm;
  const period = h < 12 ? 'ص' : 'م';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || '00'} ${period}`;
}

export function getHoursUntilSessionCairo(sessionDate: string, startTime: string): number {
  const { todayKey, minutesSinceMidnight } = getCairoNowParts();
  const startMinutes = parseTimeToMinutes(startTime);
  if (Number.isNaN(startMinutes)) return 0;
  const diffDays = diffCalendarDaysUtc(todayKey, sessionDate);
  return diffDays * 24 + (startMinutes - minutesSinceMidnight) / 60;
}

// ============================================================================
// Mappers & Conflict Detection
// ============================================================================

function mapClassDoc(snap: DocumentSnapshot): GymClass {
  const data = snap.data() as Omit<GymClass, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapBookingDoc(snap: DocumentSnapshot): ClassBooking {
  const data = snap.data() as Omit<ClassBooking, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function assertScheduleManagerRole(actor: UserAccount): 'admin' | 'staff' {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('إدارة الجدول الأسبوعي متاحة لمدير النظام وموظف الاستقبال فقط.');
  }
  return actor.role;
}

export interface ScheduleConflict {
  type: 'coach' | 'room';
  conflictingClass: GymClass;
  message: string;
}

/**
 * Checks whether a candidate class slot overlaps with any existing active class
 * for the same coach OR the same room on the same dayOfWeek.
 */
export function detectScheduleConflicts(
  candidate: {
    dayOfWeek: number;
    startMinutes: number;
    endMinutes: number;
    coachId: string;
    room: string;
    active: boolean;
  },
  existingClasses: GymClass[],
  excludeClassId?: string
): ScheduleConflict[] {
  if (!candidate.active) return [];

  const normRoom = normalizeSearchText(candidate.room);
  const conflicts: ScheduleConflict[] = [];

  for (const other of existingClasses) {
    if (!other.active) continue;
    if (excludeClassId && other.id === excludeClassId) continue;
    if (other.dayOfWeek !== candidate.dayOfWeek) continue;

    const overlaps =
      candidate.startMinutes < other.endMinutes && candidate.endMinutes > other.startMinutes;
    if (!overlaps) continue;

    const timeRange = `${formatTime12Ar(other.startTime)} - ${formatTime12Ar(other.endTime)}`;
    const dayLabel = WEEKDAY_LABEL_MAP[other.dayOfWeek] ?? '';

    if (other.coachId === candidate.coachId) {
      conflicts.push({
        type: 'coach',
        conflictingClass: other,
        message: `تعارض في جدول المدرب (${other.coachName}): لديه حصة "${other.title}" يوم ${dayLabel} (${timeRange}).`,
      });
    }

    if (normalizeSearchText(other.room) === normRoom) {
      conflicts.push({
        type: 'room',
        conflictingClass: other,
        message: `تعارض في القاعة/المنطقة (${other.room}): محجوزة لحصة "${other.title}" يوم ${dayLabel} (${timeRange}).`,
      });
    }
  }

  return conflicts;
}

// ============================================================================
// Classes CRUD
// ============================================================================

export async function listWeeklyClasses(
  viewer: UserAccount,
  includeArchived = false
): Promise<GymClass[]> {
  const constraints: QueryConstraint[] = [];
  // Strictly obey firestore.rules: Trainees may ONLY list active == true classes
  if (viewer.role === 'trainee' || !includeArchived) {
    constraints.push(where('active', '==', true));
  }
  constraints.push(limit(300));

  try {
    const snap = await getDocs(query(collection(db, 'classes'), ...constraints));
    const items = snap.docs.map(mapClassDoc);
    items.sort((a, b) => {
      if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
      if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
      return a.title.localeCompare(b.title, 'ar');
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'classes');
  }
}

export interface UpsertGymClassInput {
  title: string;
  sport: SportActivity;
  coachId: string;
  coachName: string;
  room: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  capacity: number;
  recurringWeekly: boolean;
  active: boolean;
  notes?: string;
}

function validateClassInput(input: UpsertGymClassInput) {
  const title = input.title.trim();
  const room = input.room.trim();
  const coachName = input.coachName.trim();
  const notes = (input.notes || '').trim();
  const dayOfWeek = Math.trunc(input.dayOfWeek);
  const startTime = input.startTime.trim();
  const endTime = input.endTime.trim();
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);
  const capacity = Math.trunc(input.capacity);

  if (
    title.length < CLASS_VALIDATION_LIMITS.titleMin ||
    title.length > CLASS_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('اسم الحصة يجب أن يكون بين 2 و100 حرف.');
  }
  if (!input.sport?.id) {
    throw new Error('يرجى اختيار النشاط الرياضي.');
  }
  if (!input.coachId || coachName.length < 2) {
    throw new Error('يرجى اختيار المدرب المسؤول عن الحصة.');
  }
  if (
    room.length < CLASS_VALIDATION_LIMITS.roomMin ||
    room.length > CLASS_VALIDATION_LIMITS.roomMax
  ) {
    throw new Error('يرجى تحديد القاعة أو منطقة التدريب (من 1 إلى 80 حرفاً).');
  }
  if (!Number.isFinite(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw new Error('يوم الأسبوع غير صالح.');
  }
  if (Number.isNaN(startMinutes) || Number.isNaN(endMinutes)) {
    throw new Error('يرجى إدخال وقت البداية والنهاية بصيغة صحيحة (HH:MM).');
  }
  if (endMinutes <= startMinutes) {
    throw new Error('وقت نهاية الحصة يجب أن يكون بعد وقت البداية.');
  }
  if (
    !Number.isFinite(capacity) ||
    capacity < CLASS_VALIDATION_LIMITS.capacityMin ||
    capacity > CLASS_VALIDATION_LIMITS.capacityMax
  ) {
    throw new Error('السعة القصوى للحصة يجب أن تكون بين 1 و200 متدرب.');
  }
  if (notes.length > CLASS_VALIDATION_LIMITS.notesMax) {
    throw new Error('ملاحظات الحصة يجب ألا تتجاوز 300 حرف.');
  }

  return {
    title,
    sportId: input.sport.id,
    sportName: input.sport.name,
    sportColor: input.sport.color || '#C9A84C',
    coachId: input.coachId,
    coachName,
    room,
    dayOfWeek,
    startTime,
    endTime,
    startMinutes,
    endMinutes,
    capacity,
    recurringWeekly: Boolean(input.recurringWeekly),
    active: Boolean(input.active),
    notes,
  };
}

async function fetchActiveClassesOnDay(dayOfWeek: number): Promise<GymClass[]> {
  const snap = await getDocs(
    query(collection(db, 'classes'), where('dayOfWeek', '==', dayOfWeek), limit(150))
  );
  return snap.docs.map(mapClassDoc).filter((c) => c.active);
}

async function computeClampedActiveClasses(delta: number): Promise<number> {
  const snap = await getDoc(doc(db, 'summary', 'operations')).catch(() => null);
  const current = snap && snap.exists() ? Number(snap.data()?.activeClasses ?? 0) : 0;
  return Math.max(0, current + delta);
}

export async function createGymClass(
  actor: UserAccount,
  input: UpsertGymClassInput
): Promise<{ classId: string; queuedOffline: boolean }> {
  const actorRole = assertScheduleManagerRole(actor);
  const clean = validateClassInput(input);

  // Strict server-checked conflict blocking for active classes
  if (clean.active) {
    const sameDayClasses = await fetchActiveClassesOnDay(clean.dayOfWeek);
    const conflicts = detectScheduleConflicts(clean, sameDayClasses);
    if (conflicts.length > 0) {
      throw new Error(conflicts[0].message);
    }
  }

  const classRef = doc(collection(db, 'classes'));
  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.set(classRef, {
    id: classRef.id,
    title: clean.title,
    sportId: clean.sportId,
    sportName: clean.sportName,
    sportColor: clean.sportColor,
    coachId: clean.coachId,
    coachName: clean.coachName,
    room: clean.room,
    dayOfWeek: clean.dayOfWeek,
    startTime: clean.startTime,
    endTime: clean.endTime,
    startMinutes: clean.startMinutes,
    endMinutes: clean.endMinutes,
    capacity: clean.capacity,
    bookedCount: 0,
    waitlistCount: 0,
    recurringWeekly: clean.recurringWeekly,
    active: clean.active,
    notes: clean.notes,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  });

  if (clean.active) {
    batch.set(
      doc(db, 'summary', 'operations'),
      {
        activeClasses: increment(1),
        updatedAt: now,
      },
      { merge: true }
    );
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'CLASS_CREATED',
    targetUid: classRef.id,
    targetLabel: clean.title,
    details: `تمت إضافة حصة "${clean.title}" (${clean.sportName}) يوم ${WEEKDAY_LABEL_MAP[clean.dayOfWeek]} الساعة ${clean.startTime}-${clean.endTime} مع كابتن ${clean.coachName} في ${clean.room}.`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `classes/${classRef.id}`
  );
  return { classId: classRef.id, queuedOffline };
}

export async function updateGymClass(
  actor: UserAccount,
  existing: GymClass,
  input: UpsertGymClassInput
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertScheduleManagerRole(actor);
  const clean = validateClassInput(input);

  if (clean.active) {
    const sameDayClasses = await fetchActiveClassesOnDay(clean.dayOfWeek);
    const conflicts = detectScheduleConflicts(clean, sameDayClasses, existing.id);
    if (conflicts.length > 0) {
      throw new Error(conflicts[0].message);
    }
  }

  const activeDelta = (clean.active ? 1 : 0) - (existing.active ? 1 : 0);
  const nextActiveClasses =
    activeDelta !== 0 ? await computeClampedActiveClasses(activeDelta) : null;

  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.update(doc(db, 'classes', existing.id), {
    title: clean.title,
    sportId: clean.sportId,
    sportName: clean.sportName,
    sportColor: clean.sportColor,
    coachId: clean.coachId,
    coachName: clean.coachName,
    room: clean.room,
    dayOfWeek: clean.dayOfWeek,
    startTime: clean.startTime,
    endTime: clean.endTime,
    startMinutes: clean.startMinutes,
    endMinutes: clean.endMinutes,
    capacity: clean.capacity,
    recurringWeekly: clean.recurringWeekly,
    active: clean.active,
    notes: clean.notes,
    updatedAt: now,
  });

  if (nextActiveClasses !== null) {
    batch.set(
      doc(db, 'summary', 'operations'),
      {
        activeClasses: nextActiveClasses,
        updatedAt: now,
      },
      { merge: true }
    );
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: !clean.active && existing.active ? 'CLASS_ARCHIVED' : 'CLASS_UPDATED',
    targetUid: existing.id,
    targetLabel: clean.title,
    details: `تم تعديل حصة "${clean.title}" يوم ${WEEKDAY_LABEL_MAP[clean.dayOfWeek]} (${clean.startTime}-${clean.endTime}) مع كابتن ${clean.coachName}.`,
    createdAt: now,
  });

  // Notify upcoming booked/waitlisted trainees & coach of class schedule change
  try {
    const todayKey = getCairoTodayKey();
    const upcomingSnap = await getDocs(
      query(collection(db, 'bookings'), where('classId', '==', existing.id), limit(80))
    );
    const recipientIds = new Set<string>();
    upcomingSnap.docs.forEach((docSnap) => {
      const b = docSnap.data() as ClassBooking;
      if (
        (b.status === 'booked' || b.status === 'waitlisted') &&
        b.sessionDate >= todayKey &&
        b.memberId
      ) {
        recipientIds.add(b.memberId);
      }
    });
    const classWasArchived = !clean.active && existing.active;
    const notifTitle = classWasArchived
      ? `تم إلغاء / أرشفة حصة "${clean.title}"`
      : `تحديث موعد حصة "${clean.title}"`;
    const notifBody = classWasArchived
      ? `تنبيه: تم إيقاف حصة "${clean.title}" (${WEEKDAY_LABEL_MAP[clean.dayOfWeek]} ${formatTime12Ar(clean.startTime)}) من الجدول.`
      : `تم تحديث حصة "${clean.title}" لتصبح يوم ${WEEKDAY_LABEL_MAP[clean.dayOfWeek]} من ${formatTime12Ar(clean.startTime)} إلى ${formatTime12Ar(clean.endTime)} في ${clean.room} مع كابتن ${clean.coachName}.`;

    Array.from(recipientIds)
      .slice(0, 60)
      .forEach((uid) => {
        const nRef = doc(collection(db, 'notifications'));
        batch.set(
          nRef,
          buildNotificationDocData({
            id: nRef.id,
            recipientUid: uid,
            recipientRole: 'trainee',
            sender: actor,
            type: 'class_change',
            title: notifTitle,
            body: notifBody,
            linkTab: 'schedule',
            timestamp: now,
          })
        );
      });

    if (clean.coachId && clean.coachId !== actor.uid) {
      const cRef = doc(collection(db, 'notifications'));
      batch.set(
        cRef,
        buildNotificationDocData({
          id: cRef.id,
          recipientUid: clean.coachId,
          recipientRole: 'coach',
          sender: actor,
          type: 'class_change',
          title: notifTitle,
          body: notifBody,
          linkTab: 'schedule',
          timestamp: now,
        })
      );
    }
  } catch {
    // Non-blocking fallback if offline
  }

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `classes/${existing.id}`);
}

export async function toggleGymClassActive(
  actor: UserAccount,
  gymClass: GymClass,
  nextActive: boolean
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertScheduleManagerRole(actor);
  if (gymClass.active === nextActive) return { queuedOffline: false };

  // Re-activating must also pass conflict check!
  if (nextActive) {
    const sameDayClasses = await fetchActiveClassesOnDay(gymClass.dayOfWeek);
    const conflicts = detectScheduleConflicts(
      {
        dayOfWeek: gymClass.dayOfWeek,
        startMinutes: gymClass.startMinutes,
        endMinutes: gymClass.endMinutes,
        coachId: gymClass.coachId,
        room: gymClass.room,
        active: true,
      },
      sameDayClasses,
      gymClass.id
    );
    if (conflicts.length > 0) {
      throw new Error(conflicts[0].message);
    }
  }

  const nextActiveClasses = await computeClampedActiveClasses(nextActive ? 1 : -1);
  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.update(doc(db, 'classes', gymClass.id), {
    active: nextActive,
    updatedAt: now,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      activeClasses: nextActiveClasses,
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: nextActive ? 'CLASS_UPDATED' : 'CLASS_ARCHIVED',
    targetUid: gymClass.id,
    targetLabel: gymClass.title,
    details: nextActive
      ? `تمت استعادة وتفعيل حصة "${gymClass.title}" في الجدول الأسبوعي.`
      : `تمت أرشفة حصة "${gymClass.title}" من الجدول الأسبوعي.`,
    createdAt: now,
  });

  try {
    const todayKey = getCairoTodayKey();
    const upcomingSnap = await getDocs(
      query(collection(db, 'bookings'), where('classId', '==', gymClass.id), limit(80))
    );
    const recipientIds = new Set<string>();
    upcomingSnap.docs.forEach((docSnap) => {
      const b = docSnap.data() as ClassBooking;
      if (
        (b.status === 'booked' || b.status === 'waitlisted') &&
        b.sessionDate >= todayKey &&
        b.memberId
      ) {
        recipientIds.add(b.memberId);
      }
    });
    const notifTitle = nextActive
      ? `تم إعادة تفعيل حصة "${gymClass.title}"`
      : `تم إيقاف حصة "${gymClass.title}" مؤقتاً`;
    const notifBody = nextActive
      ? `حصة "${gymClass.title}" متاحة مجدداً في الجدول يوم ${WEEKDAY_LABEL_MAP[gymClass.dayOfWeek]} الساعة ${formatTime12Ar(gymClass.startTime)}.`
      : `تنبيه: تم تعليق/أرشفة حصة "${gymClass.title}" يوم ${WEEKDAY_LABEL_MAP[gymClass.dayOfWeek]} الساعة ${formatTime12Ar(gymClass.startTime)}.`;

    Array.from(recipientIds)
      .slice(0, 60)
      .forEach((uid) => {
        const nRef = doc(collection(db, 'notifications'));
        batch.set(
          nRef,
          buildNotificationDocData({
            id: nRef.id,
            recipientUid: uid,
            recipientRole: 'trainee',
            sender: actor,
            type: 'class_change',
            title: notifTitle,
            body: notifBody,
            linkTab: 'schedule',
            timestamp: now,
          })
        );
      });

    if (gymClass.coachId && gymClass.coachId !== actor.uid) {
      const cRef = doc(collection(db, 'notifications'));
      batch.set(
        cRef,
        buildNotificationDocData({
          id: cRef.id,
          recipientUid: gymClass.coachId,
          recipientRole: 'coach',
          sender: actor,
          type: 'class_change',
          title: notifTitle,
          body: notifBody,
          linkTab: 'schedule',
          timestamp: now,
        })
      );
    }
  } catch {
    // Non-blocking fallback
  }

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `classes/${gymClass.id}`);
}

// ============================================================================
// Class Bookings & Waitlist
// ============================================================================

/**
 * Lists bookings visible to the viewer for a given week date range (zero composite indexes).
 */
export async function listBookingsForWeek(
  viewer: UserAccount,
  weekStartKey: string,
  weekEndKey: string
): Promise<ClassBooking[]> {
  const constraints: QueryConstraint[] = [];
  if (viewer.role === 'trainee') {
    constraints.push(where('memberId', '==', getMemberIdForUser(viewer)));
  } else if (viewer.role === 'coach') {
    constraints.push(where('coachId', '==', getCoachIdForUser(viewer)));
  } else {
    // Admin / Staff: query by sessionDate range
    constraints.push(where('sessionDate', '>=', weekStartKey));
    constraints.push(where('sessionDate', '<=', weekEndKey));
  }
  constraints.push(limit(500));

  try {
    const snap = await getDocs(query(collection(db, 'bookings'), ...constraints));
    return snap.docs
      .map(mapBookingDoc)
      .filter((b) => b.sessionDate >= weekStartKey && b.sessionDate <= weekEndKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'bookings');
  }
}

/**
 * Lists all bookings for a specific (classId, sessionDate) obeying RBAC with zero composite indexes.
 */
export async function listBookingsForClassSession(
  viewer: UserAccount,
  classId: string,
  sessionDate: string
): Promise<ClassBooking[]> {
  const constraints: QueryConstraint[] = [];
  if (viewer.role === 'trainee') {
    constraints.push(where('memberId', '==', getMemberIdForUser(viewer)));
  } else if (viewer.role === 'coach') {
    constraints.push(where('coachId', '==', getCoachIdForUser(viewer)));
  } else {
    constraints.push(where('classId', '==', classId));
  }
  constraints.push(limit(300));

  try {
    const snap = await getDocs(query(collection(db, 'bookings'), ...constraints));
    const items = snap.docs
      .map(mapBookingDoc)
      .filter((b) => b.classId === classId && b.sessionDate === sessionDate);

    // Sort: attended/booked first, then waitlisted by position asc, then no_show/cancelled
    const rank: Record<BookingStatus, number> = {
      attended: 0,
      booked: 1,
      waitlisted: 2,
      no_show: 3,
      cancelled: 4,
    };
    items.sort((a, b) => {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      if (a.status === 'waitlisted' && b.status === 'waitlisted') {
        return a.waitlistPosition - b.waitlistPosition;
      }
      return a.memberName.localeCompare(b.memberName, 'ar');
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'bookings');
  }
}

/**
 * Books a class session (booked if seats remain, otherwise waitlisted).
 * Works for Trainees (booking for themselves) and Admin/Staff (booking for any member).
 */
export async function bookClassSession(
  actor: UserAccount,
  gymClass: GymClass,
  sessionDate: string,
  targetMember?: { id: string; fullName: string }
): Promise<{ status: 'booked' | 'waitlisted'; waitlistPosition: number; queuedOffline: boolean }> {
  const isAdminOrStaff = actor.role === 'admin' || actor.role === 'staff';
  if (!gymClass.active) {
    throw new Error('هذه الحصة غير نشطة حالياً ولا يمكن الحجز بها.');
  }

  const memberId =
    isAdminOrStaff && targetMember ? targetMember.id : getMemberIdForUser(actor);
  const memberName = (isAdminOrStaff && targetMember ? targetMember.fullName : actor.fullName).trim();

  if (!memberId || memberName.length < 2) {
    throw new Error('يرجى اختيار العضو المراد الحجز له.');
  }

  // Prevent booking sessions that already ended for trainees
  if (!isAdminOrStaff) {
    const hoursUntilStart = getHoursUntilSessionCairo(sessionDate, gymClass.startTime);
    if (hoursUntilStart < -0.5) {
      throw new Error('انتهى موعد هذه الحصة بالفعل. يمكنك الحجز في الأسبوع القادم.');
    }
  }

  // Duplicate active booking check (RBAC-compliant single-constraint query)
  const existingBookings = await listBookingsForClassSession(actor, gymClass.id, sessionDate);
  const alreadyActive = existingBookings.find(
    (b) => b.memberId === memberId && (b.status === 'booked' || b.status === 'waitlisted')
  );
  if (alreadyActive) {
    throw new Error(
      alreadyActive.status === 'booked'
        ? 'هذا العضو محجوز بالفعل في هذه الحصة.'
        : 'هذا العضو مسجّل بالفعل في قائمة الانتظار لهذه الحصة.'
    );
  }

  // Read fresh class counters for accurate seat/waitlist placement
  const classSnap = await getDoc(doc(db, 'classes', gymClass.id));
  if (!classSnap.exists()) {
    throw new Error('تعذر العثور على الحصة المطلوبة.');
  }
  const freshClass = mapClassDoc(classSnap);
  if (!freshClass.active) {
    throw new Error('هذه الحصة لم تعد متاحة للحجز.');
  }

  // For Admin/Staff we can compute exact live counts for this sessionDate from existingBookings;
  // for Trainee we rely on class counters bounded by ±1 per firestore.rules Tier 2.
  const activeBookedForDate = isAdminOrStaff
    ? existingBookings.filter((b) => b.status === 'booked').length
    : freshClass.bookedCount;
  const activeWaitlistForDate = isAdminOrStaff
    ? existingBookings.filter((b) => b.status === 'waitlisted').length
    : freshClass.waitlistCount;

  const willBeBooked = activeBookedForDate < freshClass.capacity;
  const nextStatus: 'booked' | 'waitlisted' = willBeBooked ? 'booked' : 'waitlisted';
  const nextWaitlistPos = willBeBooked ? 0 : Math.min(200, activeWaitlistForDate + 1);

  // Respect firestore.rules bounds (0..200) and Tier 2 ±1 delta for trainees
  const nextClassBookedCount = willBeBooked
    ? Math.min(200, freshClass.bookedCount + 1)
    : freshClass.bookedCount;
  const nextClassWaitlistCount = !willBeBooked
    ? Math.min(200, freshClass.waitlistCount + 1)
    : freshClass.waitlistCount;

  const bookingRef = doc(collection(db, 'bookings'));
  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.set(bookingRef, {
    id: bookingRef.id,
    classId: freshClass.id,
    classTitle: freshClass.title,
    sportId: freshClass.sportId,
    coachId: freshClass.coachId,
    sessionDate,
    memberId,
    memberName,
    status: nextStatus,
    waitlistPosition: nextWaitlistPos,
    cancelReason: '',
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  });

  batch.update(doc(db, 'classes', freshClass.id), {
    bookedCount: nextClassBookedCount,
    waitlistCount: nextClassWaitlistCount,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    action: 'BOOKING_CREATED',
    targetUid: bookingRef.id,
    targetLabel: `${memberName} — ${freshClass.title}`,
    details:
      nextStatus === 'booked'
        ? `تم تأكيد حجز حصة "${freshClass.title}" بتاريخ ${sessionDate}.`
        : `تم تسجيل "${memberName}" في قائمة الانتظار (#${nextWaitlistPos}) لحصة "${freshClass.title}" بتاريخ ${sessionDate}.`,
    createdAt: now,
  });

  // Operational rollups are Admin/Staff writable only
  if (isAdminOrStaff) {
    const todayKey = getCairoTodayKey();
    const monthKey = todayKey.slice(0, 7);
    batch.set(
      doc(db, 'reportsDaily', todayKey),
      {
        periodKey: todayKey,
        classBookings: increment(1),
        updatedAt: now,
      },
      { merge: true }
    );
    batch.set(
      doc(db, 'reportsMonthly', monthKey),
      {
        periodKey: monthKey,
        classBookings: increment(1),
        updatedAt: now,
      },
      { merge: true }
    );
  }

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `bookings/${bookingRef.id}`
  );
  return { status: nextStatus, waitlistPosition: nextWaitlistPos, queuedOffline };
}

/**
 * Cancels a booking.
 * - Enforces bookingCancelHoursBefore cutoff for Trainees.
 * - When Admin/Staff cancels a 'booked' spot, automatically promotes the #1 waitlisted member in the same atomic batch!
 */
export async function cancelClassBooking(
  actor: UserAccount,
  gymClass: GymClass,
  booking: ClassBooking,
  cancelReason: string,
  cancelHoursCutoff: number = CLASS_VALIDATION_LIMITS.defaultBookingCancelHours
): Promise<{ promotedMemberName: string | null; queuedOffline: boolean }> {
  const isAdminOrStaff = actor.role === 'admin' || actor.role === 'staff';
  if (!isAdminOrStaff && booking.memberId !== getMemberIdForUser(actor)) {
    throw new Error('يمكنك إلغاء حجوزاتك الخاصة فقط.');
  }
  if (booking.status === 'cancelled') {
    throw new Error('هذا الحجز ملغي بالفعل.');
  }

  const cleanReason = cancelReason.trim().slice(0, CLASS_VALIDATION_LIMITS.cancelReasonMax);

  // Enforce cancellation window for Trainees
  if (!isAdminOrStaff && cancelHoursCutoff > 0) {
    const hoursRemaining = getHoursUntilSessionCairo(booking.sessionDate, gymClass.startTime);
    if (hoursRemaining < cancelHoursCutoff) {
      throw new Error(
        hoursRemaining <= 0
          ? 'لا يمكن إلغاء الحجز بعد بدء موعد الحصة.'
          : `لا يمكن إلغاء الحجز قبل موعد الحصة بأقل من ${cancelHoursCutoff} ساعة. يرجى التواصل مع الاستقبال.`
      );
    }
  }

  const classSnap = await getDoc(doc(db, 'classes', gymClass.id));
  const freshClass = classSnap.exists() ? mapClassDoc(classSnap) : gymClass;

  const now = serverTimestamp();
  const batch = writeBatch(db);
  let promotedMemberName: string | null = null;

  if (!isAdminOrStaff) {
    // Trainee Tier 2: touch ONLY ['status', 'cancelReason', 'updatedAt'] on own booking
    batch.update(doc(db, 'bookings', booking.id), {
      status: 'cancelled',
      cancelReason: cleanReason,
      updatedAt: now,
    });

    const nextBooked =
      booking.status === 'booked' ? Math.max(0, freshClass.bookedCount - 1) : freshClass.bookedCount;
    const nextWaitlist =
      booking.status === 'waitlisted'
        ? Math.max(0, freshClass.waitlistCount - 1)
        : freshClass.waitlistCount;

    batch.update(doc(db, 'classes', freshClass.id), {
      bookedCount: nextBooked,
      waitlistCount: nextWaitlist,
      updatedAt: now,
    });
  } else {
    // Admin/Staff: cancel AND auto-promote #1 waitlisted member if a confirmed seat freed up
    const sessionBookings = await listBookingsForClassSession(
      actor,
      freshClass.id,
      booking.sessionDate
    );
    const waitlistedQueue = sessionBookings
      .filter((b) => b.id !== booking.id && b.status === 'waitlisted')
      .sort((a, b) => a.waitlistPosition - b.waitlistPosition);

    batch.update(doc(db, 'bookings', booking.id), {
      status: 'cancelled',
      waitlistPosition: 0,
      cancelReason: cleanReason,
      updatedAt: now,
    });

    let nextBooked = freshClass.bookedCount;
    let nextWaitlist = freshClass.waitlistCount;

    if (booking.status === 'booked') {
      if (waitlistedQueue.length > 0) {
        const promoted = waitlistedQueue[0];
        promotedMemberName = promoted.memberName;
        batch.update(doc(db, 'bookings', promoted.id), {
          status: 'booked',
          waitlistPosition: 0,
          cancelReason: '',
          updatedAt: now,
        });
        // Renumber remaining waitlisted members
        waitlistedQueue.slice(1).forEach((wb, idx) => {
          const newPos = idx + 1;
          if (wb.waitlistPosition !== newPos) {
            batch.update(doc(db, 'bookings', wb.id), {
              waitlistPosition: newPos,
              updatedAt: now,
            });
          }
        });
        nextWaitlist = Math.max(0, freshClass.waitlistCount - 1);

        // Notify promoted trainee of confirmed booking (resolve active userUid if login was reissued)
        if (promoted.memberId) {
          let promotedRecipientUid = promoted.memberId;
          try {
            const promotedMemberSnap = await getDoc(doc(db, 'members', promoted.memberId));
            if (promotedMemberSnap.exists()) {
              const userUid = String(promotedMemberSnap.data()?.userUid || '').trim();
              if (userUid) promotedRecipientUid = userUid;
            }
          } catch {
            // Fall back to memberId
          }
          const promoNotifRef = doc(collection(db, 'notifications'));
          batch.set(
            promoNotifRef,
            buildNotificationDocData({
              id: promoNotifRef.id,
              recipientUid: promotedRecipientUid,
              recipientRole: 'trainee',
              sender: actor,
              type: 'class_change',
              title: `تم تأكيد مقعدك في حصة "${freshClass.title}"`,
              body: `خبر سار! تمت ترقية حجزك من قائمة الانتظار إلى حجز مؤكد لحصة "${freshClass.title}" بتاريخ ${booking.sessionDate} الساعة ${formatTime12Ar(freshClass.startTime)}.`,
              linkTab: 'schedule',
              timestamp: now,
            })
          );
        }
      } else {
        nextBooked = Math.max(0, freshClass.bookedCount - 1);
      }
    } else {
      // Cancelled from waitlist: decrement waitlistCount and renumber queue
      nextWaitlist = Math.max(0, freshClass.waitlistCount - 1);
      waitlistedQueue.forEach((wb, idx) => {
        const newPos = idx + 1;
        if (wb.waitlistPosition !== newPos) {
          batch.update(doc(db, 'bookings', wb.id), {
            waitlistPosition: newPos,
            updatedAt: now,
          });
        }
      });
    }

    batch.update(doc(db, 'classes', freshClass.id), {
      bookedCount: nextBooked,
      waitlistCount: nextWaitlist,
      updatedAt: now,
    });

    if (booking.memberId && booking.memberId !== actor.uid) {
      let cancelRecipientUid = booking.memberId;
      try {
        const memberSnap = await getDoc(doc(db, 'members', booking.memberId));
        if (memberSnap.exists()) {
          const userUid = String(memberSnap.data()?.userUid || '').trim();
          if (userUid) cancelRecipientUid = userUid;
        }
      } catch {
        // Fall back to memberId
      }
      if (cancelRecipientUid !== actor.uid) {
        const cancelNotifRef = doc(collection(db, 'notifications'));
        batch.set(
          cancelNotifRef,
          buildNotificationDocData({
            id: cancelNotifRef.id,
            recipientUid: cancelRecipientUid,
            recipientRole: 'trainee',
            sender: actor,
            type: 'class_change',
            title: `تم إلغاء حجز حصة "${freshClass.title}"`,
            body: `تم إلغاء حجزك لحصة "${freshClass.title}" بتاريخ ${booking.sessionDate}${cleanReason ? ` (السبب: ${cleanReason})` : ''}.`,
            linkTab: 'schedule',
            timestamp: now,
          })
        );
      }
    }
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    action: 'BOOKING_CANCELLED',
    targetUid: booking.id,
    targetLabel: `${booking.memberName} — ${freshClass.title}`,
    details: promotedMemberName
      ? `تم إلغاء حجز "${booking.memberName}" وترقية "${promotedMemberName}" تلقائياً من قائمة الانتظار.`
      : `تم إلغاء حجز "${booking.memberName}" لحصة "${freshClass.title}" بتاريخ ${booking.sessionDate}${cleanReason ? ` (${cleanReason})` : ''}.`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `bookings/${booking.id}`
  );
  return { promotedMemberName, queuedOffline };
}

/**
 * Admin/Staff manually promotes a waitlisted booking when a seat is open.
 */
export async function promoteWaitlistedBooking(
  actor: UserAccount,
  gymClass: GymClass,
  booking: ClassBooking
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertScheduleManagerRole(actor);
  if (booking.status !== 'waitlisted') {
    throw new Error('هذا الحجز ليس في قائمة الانتظار.');
  }

  const [classSnap, sessionBookings] = await Promise.all([
    getDoc(doc(db, 'classes', gymClass.id)),
    listBookingsForClassSession(actor, gymClass.id, booking.sessionDate),
  ]);
  const freshClass = classSnap.exists() ? mapClassDoc(classSnap) : gymClass;
  const bookedForSession = sessionBookings.filter((b) => b.status === 'booked').length;

  if (bookedForSession >= freshClass.capacity) {
    throw new Error('الحصة مكتملة العدد حالياً. قم بإلغاء أحد الحجوزات أو زيادة سعة الحصة أولاً.');
  }

  const remainingWaitlist = sessionBookings
    .filter((b) => b.id !== booking.id && b.status === 'waitlisted')
    .sort((a, b) => a.waitlistPosition - b.waitlistPosition);

  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.update(doc(db, 'bookings', booking.id), {
    status: 'booked',
    waitlistPosition: 0,
    cancelReason: '',
    updatedAt: now,
  });

  remainingWaitlist.forEach((wb, idx) => {
    const newPos = idx + 1;
    if (wb.waitlistPosition !== newPos) {
      batch.update(doc(db, 'bookings', wb.id), {
        waitlistPosition: newPos,
        updatedAt: now,
      });
    }
  });

  batch.update(doc(db, 'classes', freshClass.id), {
    bookedCount: Math.min(200, bookedForSession + 1),
    waitlistCount: remainingWaitlist.length,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'BOOKING_CREATED',
    targetUid: booking.id,
    targetLabel: `${booking.memberName} — ${freshClass.title}`,
    details: `تمت ترقية "${booking.memberName}" من قائمة الانتظار إلى حجز مؤكد لحصة "${freshClass.title}" (${booking.sessionDate}).`,
    createdAt: now,
  });

  if (booking.memberId) {
    const promoNotifRef = doc(collection(db, 'notifications'));
    batch.set(
      promoNotifRef,
      buildNotificationDocData({
        id: promoNotifRef.id,
        recipientUid: booking.memberId,
        recipientRole: 'trainee',
        sender: actor,
        type: 'class_change',
        title: `تم تأكيد مقعدك في حصة "${freshClass.title}"`,
        body: `تمت ترقيتك من قائمة الانتظار إلى حجز مؤكد لحصة "${freshClass.title}" بتاريخ ${booking.sessionDate} الساعة ${formatTime12Ar(freshClass.startTime)}.`,
        linkTab: 'schedule',
        timestamp: now,
      })
    );
  }

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `bookings/${booking.id}`);
}

/**
 * Allows the class Coach (own classes only) or Admin/Staff to mark a 'booked' participant
 * as 'attended' or 'no_show', logging BOOKING_ATTENDANCE_MARKED.
 */
export async function markClassBookingAttendanceByCoachOrStaff(
  actor: UserAccount,
  gymClass: GymClass,
  booking: ClassBooking,
  nextStatus: 'attended' | 'no_show'
): Promise<{ queuedOffline: boolean }> {
  const isAdminOrStaff = actor.role === 'admin' || actor.role === 'staff';
  const isOwningCoach =
    actor.role === 'coach' &&
    gymClass.coachId === getCoachIdForUser(actor) &&
    booking.coachId === getCoachIdForUser(actor);

  if (!isAdminOrStaff && !isOwningCoach) {
    throw new Error('تحديث حضور الحصة متاح لمدرب الحصة أو الإدارة والاستقبال فقط.');
  }
  if (booking.status !== 'booked') {
    throw new Error('يمكن تسجيل الحضور أو التغيب للحجوزات المؤكدة فقط.');
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.update(doc(db, 'bookings', booking.id), {
    status: nextStatus,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'BOOKING_ATTENDANCE_MARKED',
    targetUid: booking.id,
    targetLabel: `${booking.memberName} — ${gymClass.title}`,
    details:
      nextStatus === 'attended'
        ? `تسجيل حضور المتدرب "${booking.memberName}" في حصة "${gymClass.title}" (${booking.sessionDate}).`
        : `تسجيل تغيب المتدرب "${booking.memberName}" عن حصة "${gymClass.title}" (${booking.sessionDate}).`,
    createdAt: now,
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `bookings/${booking.id}`);
}

