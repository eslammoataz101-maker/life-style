import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  type DocumentReference,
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
  resolveSystemSettings,
  type SystemSettings,
  type UserAccount,
} from '../types/auth';
import {
  ATTENDANCE_CODE_LIMITS,
  ATTENDANCE_CORRECTION_TYPE_LABELS_AR,
  ATTENDANCE_METHOD_LABELS_AR,
  ATTENDANCE_VALIDATION_LIMITS,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type AttendanceCodeState,
  type AttendanceCorrectionRecord,
  type AttendanceCorrectionType,
  type AttendanceMethod,
  type AttendanceRecord,
  type AttendanceSubjectRole,
  type BodyMeasurement,
  type CheckInAlertTier,
  type ClassBooking,
  type DeliveredClassRecord,
  type GymClass,
  type InstallmentRecord,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type MemberSubscriptionStatus,
  type OpenVisitRecord,
  type PaymentRecord,
  type ReceptionQrState,
  type SportActivity,
  type WorkoutCompletionRecord,
  type WorkoutPlan,
} from '../types/gym';
import {
  getCairoTodayKey,
  normalizeSearchText,
  sha256Hex,
  toWesternDigits,
} from '../utils/validation';
import { getCairoNowParts, listWeeklyClasses } from './scheduleService';
import {
  addDaysToDateKey,
  computeSubscriptionStatus,
} from './subscriptionsService';
import {
  getGymCrowdSummary,
  prepareGymCrowdNextDoc,
} from './communityService';
import {
  listMemberInstallmentsReadOnly,
  listMemberMeasurements,
  listMemberSubscriptionsReadOnly,
} from './membersService';
import { listSportsForSelection } from './sportsService';
import {
  awardPointsForVerifiedAttendance,
  type AwardAttendancePointsResult,
} from './pointsService';

export const QR_PAYLOAD_PREFIX = ATTENDANCE_CODE_LIMITS.codePrefix;
export const PERSONAL_QR_PREFIX = ATTENDANCE_CODE_LIMITS.personalQrPrefix;

export const KIOSK_CODE_EXPIRED_MESSAGE =
  'الكود منتهي، امسح الكود الحالي من شاشة الاستقبال';

const PERSONAL_QR_SALT = 'LSG_PERSONAL_QR_2026_V1';

export type CheckInDiagnosticStatus = 'ok' | 'fail' | 'skip';

function extractFirebaseErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code?: unknown }).code || '').toLowerCase();
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const lowered = msg.toLowerCase();
  if (lowered.includes('permission-denied') || lowered.includes('insufficient permissions')) {
    return 'permission-denied';
  }
  if (lowered.includes('unauthenticated')) return 'unauthenticated';
  if (lowered.includes('unavailable') || lowered.includes('offline')) return 'unavailable';
  if (lowered.includes('deadline-exceeded') || lowered.includes('timeout')) return 'deadline-exceeded';
  if (lowered.includes('not-found')) return 'not-found';
  if (lowered.includes('failed-precondition')) return 'failed-precondition';
  return '';
}

function isPermissionDeniedError(err: unknown): boolean {
  return extractFirebaseErrorCode(err) === 'permission-denied';
}

function hasArabicText(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

/**
 * Maps any Firestore/network/runtime error during self check-in/out into clear Arabic.
 * Guarantees raw Firebase text (e.g. "Missing or insufficient permissions") is NEVER shown to users.
 */
export function mapSelfCheckInErrorToArabic(
  err: unknown,
  context: 'checkin' | 'checkout' | 'shift' = 'checkin'
): string {
  const code = extractFirebaseErrorCode(err);
  if (code === 'permission-denied') {
    if (context === 'checkout') {
      return KIOSK_CODE_EXPIRED_MESSAGE;
    }
    return KIOSK_CODE_EXPIRED_MESSAGE;
  }
  if (code === 'unauthenticated') {
    return 'انتهت جلسة تسجيل الدخول. يرجى تسجيل الدخول مرة أخرى ثم المحاولة.';
  }
  if (code === 'unavailable') {
    return 'تعذر الاتصال بالخادم حالياً. تأكد من الإنترنت وحاول مرة أخرى.';
  }
  if (code === 'deadline-exceeded') {
    return 'انتهى وقت الاتصال بالخادم. حاول مرة أخرى بعد لحظات.';
  }
  if (code === 'failed-precondition') {
    return 'تعذر إتمام العملية بسبب تعارض في حالة البيانات. أعد تحديث الصفحة وحاول مرة أخرى.';
  }

  const rawMsg = err instanceof Error ? err.message.trim() : '';
  if (
    rawMsg &&
    hasArabicText(rawMsg) &&
    !/firebase|firestore|permission|insufficient|missing or/i.test(rawMsg)
  ) {
    return rawMsg;
  }

  return context === 'checkout'
    ? 'تعذر تسجيل الانصراف حالياً. يرجى إعادة المسح من شاشة الاستقبال أو مراجعة الموظف.'
    : 'تعذر تسجيل الحضور حالياً. يرجى إعادة المسح من شاشة الاستقبال أو مراجعة الموظف.';
}

/**
 * Admin-controlled diagnostic step logger (enabled via SystemSettings.checkInDiagnosticsEnabled).
 * Never logs secrets, QR codes, PINs, tokens, phones, or passwords.
 */
function logCheckInDiagnostic(
  enabled: boolean,
  step: string,
  status: CheckInDiagnosticStatus,
  detail?: Record<string, string | number | boolean | null | undefined>
): void {
  if (!enabled || typeof console === 'undefined') return;
  const entry = {
    ts: new Date().toISOString(),
    step,
    status,
    ...(detail ?? {}),
  };
  if (status === 'fail') {
    console.error('[LSG CheckIn Diagnostic]', entry);
  } else if (status === 'skip') {
    console.warn('[LSG CheckIn Diagnostic]', entry);
  } else {
    console.info('[LSG CheckIn Diagnostic]', entry);
  }
}

async function getDocFresh(ref: DocumentReference): Promise<DocumentSnapshot> {
  try {
    return await getDocFromServer(ref);
  } catch (err) {
    const code = extractFirebaseErrorCode(err);
    if (code === 'permission-denied' || code === 'unauthenticated') {
      throw err;
    }
    return getDoc(ref);
  }
}

async function checkKioskStatusPreflight(diagnosticsEnabled: boolean): Promise<'active' | 'missing' | 'unknown'> {
  try {
    const snap = await getDocFromServer(doc(db, 'summary', 'kioskStatus'));
    if (!snap.exists()) {
      logCheckInDiagnostic(diagnosticsEnabled, 'kiosk_status', 'skip', {
        path: 'summary/kioskStatus',
        reason: 'doc_missing_legacy',
      });
      return 'missing';
    }
    const data = snap.data() as { active?: unknown; expiresAt?: Timestamp | null };
    const expiresMs =
      data.expiresAt && typeof data.expiresAt.toMillis === 'function'
        ? data.expiresAt.toMillis()
        : 0;
    if (data.active !== true || expiresMs <= Date.now()) {
      logCheckInDiagnostic(diagnosticsEnabled, 'kiosk_status', 'fail', {
        path: 'summary/kioskStatus',
        active: Boolean(data.active),
        expired: expiresMs <= Date.now(),
      });
      throw new Error(KIOSK_CODE_EXPIRED_MESSAGE);
    }
    logCheckInDiagnostic(diagnosticsEnabled, 'kiosk_status', 'ok', {
      path: 'summary/kioskStatus',
    });
    return 'active';
  } catch (err) {
    if (err instanceof Error && err.message === KIOSK_CODE_EXPIRED_MESSAGE) {
      throw err;
    }
    logCheckInDiagnostic(diagnosticsEnabled, 'kiosk_status', 'skip', {
      path: 'summary/kioskStatus',
      errorCode: extractFirebaseErrorCode(err) || 'read_skipped',
    });
    return 'unknown';
  }
}

export function getCairoCurrentHour(date: Date = new Date()): number {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    hour12: false,
  }).format(date);
  const parsed = Number.parseInt(hourStr, 10);
  if (!Number.isFinite(parsed)) return 12;
  return parsed === 24 ? 0 : Math.min(23, Math.max(0, parsed));
}

export function getCairoCurrentMinutes(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const rawHour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '12', 10);
  const rawMin = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
  const hour = Number.isFinite(rawHour) ? (rawHour === 24 ? 0 : Math.min(23, Math.max(0, rawHour))) : 12;
  const min = Number.isFinite(rawMin) ? Math.min(59, Math.max(0, rawMin)) : 0;
  return hour * 60 + min;
}

export function parseAutoCloseMinutes(autoCloseTime?: string): number {
  const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec((autoCloseTime || '').trim());
  if (!match) return 23 * 60 + 59;
  return Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10);
}

export function isOpenVisitStaleForAutoClose(
  visit: OpenVisitRecord,
  todayKey: string = getCairoTodayKey(),
  nowMinutes: number = getCairoCurrentMinutes(),
  autoCloseMinutes: number = 23 * 60 + 59
): boolean {
  if (visit.status !== 'open') return false;
  if (visit.checkInDate < todayKey) return true;
  if (visit.checkInDate === todayKey && nowMinutes >= autoCloseMinutes) {
    return visit.checkInHour * 60 < autoCloseMinutes;
  }
  return false;
}

/**
 * Finds today's 'booked' classes for the member where check-in time is within
 * [startMinutes - 90, endMinutes + 30] (Africa/Cairo), so they are marked 'attended'
 * atomically inside the check-in batch.
 */
async function findEligibleTodayBookedClasses(
  memberId: string,
  todayKey: string,
  nowMinutes: number
): Promise<{ bookingIds: string[]; classTitles: string[] }> {
  try {
    const snap = await getDocs(
      query(collection(db, 'bookings'), where('memberId', '==', memberId), limit(30))
    );
    const candidates = snap.docs
      .map((d) => ({ ...(d.data() as ClassBooking), id: d.id }))
      .filter((b) => b.sessionDate === todayKey && b.status === 'booked');

    if (candidates.length === 0) {
      return { bookingIds: [], classTitles: [] };
    }

    const classSnaps = await Promise.all(
      candidates.map((b) => getDoc(doc(db, 'classes', b.classId)).catch(() => null))
    );

    const bookingIds: string[] = [];
    const classTitles: string[] = [];

    candidates.forEach((b, idx) => {
      const cSnap = classSnaps[idx];
      if (!cSnap || !cSnap.exists()) return;
      const cls = cSnap.data() as GymClass;
      if (nowMinutes >= cls.startMinutes - 90 && nowMinutes <= cls.endMinutes + 30) {
        bookingIds.push(b.id);
        classTitles.push(b.classTitle);
      }
    });

    return { bookingIds, classTitles };
  } catch {
    return { bookingIds: [], classTitles: [] };
  }
}

function generateSecureToken(bytesCount = 12): string {
  const bytes = new Uint8Array(bytesCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSixDigitPin(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const val = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return String(val % 1000000).padStart(6, '0');
}

export function extractQrCodeValue(rawInput: string): string {
  const trimmed = toWesternDigits(rawInput).trim();
  if (trimmed.toUpperCase().startsWith(QR_PAYLOAD_PREFIX)) {
    return trimmed.slice(QR_PAYLOAD_PREFIX.length).trim();
  }
  return trimmed;
}

// ============================================================================
// 0. Personal Trainee Short-Lived Signed QR (Zero PII: only memberId + expiry + sig)
// ============================================================================

async function signPersonalQr(memberId: string, expEpochSec: number, nonce: string): Promise<string> {
  const digest = await sha256Hex(`${PERSONAL_QR_SALT}:${memberId}:${expEpochSec}:${nonce}`);
  return digest.slice(0, 16);
}

/**
 * Generates a short-lived signed QR string containing ONLY memberId + expiry + nonce + signature.
 * Contains zero PII (no phone, email, name, or balance).
 */
export async function createPersonalMemberQrPayload(
  memberId: string,
  ttlSeconds: number = ATTENDANCE_VALIDATION_LIMITS.personalQrTtlSeconds
): Promise<{ payload: string; expiresAtMs: number }> {
  const cleanId = memberId.trim();
  if (!cleanId) {
    throw new Error('معرّف العضو غير صالح.');
  }
  const expEpochSec = Math.floor(Date.now() / 1000) + Math.max(30, Math.min(180, ttlSeconds));
  const nonce = generateSecureToken(4);
  const sig = await signPersonalQr(cleanId, expEpochSec, nonce);
  return {
    payload: `${PERSONAL_QR_PREFIX}${cleanId}:${expEpochSec}:${nonce}:${sig}`,
    expiresAtMs: expEpochSec * 1000,
  };
}

export interface ParsedPersonalQr {
  valid: boolean;
  expired: boolean;
  memberId: string;
  errorMessage?: string;
}

export async function verifyPersonalMemberQrPayload(
  rawPayload: string
): Promise<ParsedPersonalQr> {
  const trimmed = toWesternDigits(rawPayload).trim();
  if (!trimmed.toUpperCase().startsWith(PERSONAL_QR_PREFIX)) {
    return {
      valid: false,
      expired: false,
      memberId: '',
      errorMessage: 'هذا الكود ليس بطاقة QR شخصية صالحة لعضو في لايف ستايل جيم.',
    };
  }

  const body = trimmed.slice(PERSONAL_QR_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 4) {
    return {
      valid: false,
      expired: false,
      memberId: '',
      errorMessage: 'صيغة كود العضو غير مكتملة أو تالفة.',
    };
  }

  const [memberId, expRaw, nonce, sig] = parts;
  const expEpochSec = Number.parseInt(expRaw, 10);
  if (!memberId || !/^[a-zA-Z0-9_-]{1,128}$/.test(memberId) || !Number.isFinite(expEpochSec) || !nonce || !sig) {
    return {
      valid: false,
      expired: false,
      memberId: '',
      errorMessage: 'بيانات كود العضو غير صالحة.',
    };
  }

  const expectedSig = await signPersonalQr(memberId, expEpochSec, nonce);
  if (sig.toLowerCase() !== expectedSig.toLowerCase()) {
    return {
      valid: false,
      expired: false,
      memberId: '',
      errorMessage: 'توقيع كود العضو غير مطابق. اطلب من المتدرب تحديث بطاقة QR من هاتفه.',
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec > expEpochSec) {
    return {
      valid: false,
      expired: true,
      memberId,
      errorMessage: 'انتهت صلاحية كود العضو الشخصي. اطلب من المتدرب فتح الرمز المحدّث.',
    };
  }

  return {
    valid: true,
    expired: false,
    memberId,
  };
}

// ============================================================================
// 0b. Optional Soft Geofence Verification (Admin Toggle in SystemSettings)
// ============================================================================

function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface GeofenceCheckResult {
  checked: boolean;
  withinRange: boolean;
  distanceMeters: number;
  errorMessage?: string;
}

export async function verifySoftGeofence(
  settingsInput?: SystemSettings | null
): Promise<GeofenceCheckResult> {
  const s = resolveSystemSettings(settingsInput);
  if (!s.geofenceEnabled) {
    return { checked: false, withinRange: true, distanceMeters: -1 };
  }

  if (
    !Number.isFinite(s.gymLatitude) ||
    !Number.isFinite(s.gymLongitude) ||
    (s.gymLatitude === 0 && s.gymLongitude === 0)
  ) {
    // Coordinates not configured yet — skip gracefully
    return { checked: false, withinRange: true, distanceMeters: -1 };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      checked: false,
      withinRange: false,
      distanceMeters: -1,
      errorMessage:
        'متصفحك لا يدعم تحديد الموقع الجغرافي المطلوب لتسجيل الحضور داخل النادي.',
    };
  }

  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 30000,
    });
  }).catch((err: unknown) => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? Number((err as { code?: unknown }).code)
        : 0;
    if (code === 1) {
      throw new Error(
        'تم رفض إذن الموقع الجغرافي (GPS). يرجى تفعيل الموقع للتحقق من تواجدك داخل النادي أو مراجعة الاستقبال.'
      );
    }
    throw new Error(
      'تعذر تحديد موقعك الحالي (GPS). تأكد من تشغيل خدمة الموقع والمحاولة مجدداً.'
    );
  });

  const dist = haversineDistanceMeters(
    position.coords.latitude,
    position.coords.longitude,
    s.gymLatitude,
    s.gymLongitude
  );
  const radius = Math.max(30, s.geofenceRadiusMeters || 150);

  if (dist > radius) {
    return {
      checked: true,
      withinRange: false,
      distanceMeters: dist,
      errorMessage: `أنت خارج النطاق الجغرافي المسموح للنادي (${dist} متر عن المقر، الحد المسموح ${radius} متر).`,
    };
  }

  return {
    checked: true,
    withinRange: true,
    distanceMeters: dist,
  };
}

// ============================================================================
// 1. Rotating Attendance Kiosk Code (attendanceCodes/current — Admin & Staff ONLY)
// ============================================================================

export async function getAttendanceCodeState(
  actor: UserAccount
): Promise<AttendanceCodeState | null> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'attendanceCodes', 'current'));
    if (!snap.exists()) return null;
    return snap.data() as AttendanceCodeState;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'attendanceCodes/current');
    throw error;
  }
}

export async function rotateAttendanceCode(
  actor: UserAccount,
  options: { logAudit?: boolean; refreshIntervalSeconds?: number } = {}
): Promise<AttendanceCodeState> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('توليد رمز الكيوسك متاح لمدير النظام وموظف الاستقبال فقط.');
  }

  const requestedInterval = Math.round(
    options.refreshIntervalSeconds ?? ATTENDANCE_CODE_LIMITS.defaultRefreshSeconds
  );
  const refreshIntervalSeconds = Math.min(
    ATTENDANCE_CODE_LIMITS.maxRefreshSeconds,
    Math.max(ATTENDANCE_CODE_LIMITS.minRefreshSeconds, requestedInterval)
  );
  const lifetimeSeconds = refreshIntervalSeconds + ATTENDANCE_CODE_LIMITS.graceSeconds;

  const code = generateSecureToken();
  const pinCode = generateSixDigitPin();
  const expiresAtDate = new Date(Date.now() + lifetimeSeconds * 1000);
  const expiresAtTs = Timestamp.fromDate(expiresAtDate);
  const rotatedByName = actor.fullName || actor.username;

  const batch = writeBatch(db);
  batch.set(doc(db, 'attendanceCodes', 'current'), {
    code,
    pinCode,
    active: true,
    refreshIntervalSeconds,
    rotatedAt: serverTimestamp(),
    expiresAt: expiresAtTs,
    rotatedBy: actor.uid,
    rotatedByName,
  });

  batch.set(doc(db, 'receptionQr', 'current'), {
    token: code,
    pinCode,
    active: true,
    rotatedAt: serverTimestamp(),
    expiresAt: expiresAtTs,
    rotatedBy: actor.uid,
    rotatedByName,
  });

  // Zero-secret public status doc (NO code/pinCode) for friendly expired-code pre-flight check
  batch.set(doc(db, 'summary', 'kioskStatus'), {
    active: true,
    expiresAt: expiresAtTs,
    updatedAt: serverTimestamp(),
  });

  if (options.logAudit) {
    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: rotatedByName,
      actorRole: actor.role,
      action: 'RECEPTION_QR_ROTATED',
      targetUid: 'current',
      targetLabel: `كود الكيوسك (${pinCode})`,
      details: `توليد رمز حضور دوّار جديد (تجديد كل ${refreshIntervalSeconds} ثانية + مهلة ${ATTENDANCE_CODE_LIMITS.graceSeconds} ثانية).`,
      createdAt: serverTimestamp(),
    });
  }

  await commitBatchWithSyncState(batch, OperationType.WRITE, 'attendanceCodes/current');

  return {
    code,
    pinCode,
    active: true,
    refreshIntervalSeconds,
    rotatedAt: Timestamp.now(),
    expiresAt: expiresAtTs,
    rotatedBy: actor.uid,
    rotatedByName,
  };
}

export async function getReceptionQrState(
  actor: UserAccount
): Promise<ReceptionQrState | null> {
  const codeState = await getAttendanceCodeState(actor);
  if (codeState) {
    return {
      token: codeState.code,
      pinCode: codeState.pinCode,
      active: codeState.active,
      rotatedAt: codeState.rotatedAt,
      expiresAt: codeState.expiresAt,
      rotatedBy: codeState.rotatedBy,
      rotatedByName: codeState.rotatedByName,
    };
  }
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, 'receptionQr', 'current'));
    if (!snap.exists()) return null;
    return snap.data() as ReceptionQrState;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'receptionQr/current');
    throw error;
  }
}

export async function rotateReceptionQr(
  actor: UserAccount,
  options: { logAudit?: boolean; refreshIntervalSeconds?: number } = {}
): Promise<ReceptionQrState> {
  const next = await rotateAttendanceCode(actor, options);
  return {
    token: next.code,
    pinCode: next.pinCode,
    active: next.active,
    rotatedAt: next.rotatedAt,
    expiresAt: next.expiresAt,
    rotatedBy: next.rotatedBy,
    rotatedByName: next.rotatedByName,
  };
}

// ============================================================================
// 2. Open Visits Lock & Check-In Eligibility Inspection
// ============================================================================

export async function getOpenVisitForMember(
  memberId: string
): Promise<OpenVisitRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'openVisits', memberId));
    if (!snap.exists()) return null;
    return {
      ...(snap.data() as OpenVisitRecord),
      pendingSync: snap.metadata.hasPendingWrites,
    };
  } catch {
    return null;
  }
}

export async function listOpenVisits(
  actor: UserAccount
): Promise<OpenVisitRecord[]> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    return [];
  }
  try {
    const snap = await getDocs(
      query(collection(db, 'openVisits'), where('status', '==', 'open'), limit(300))
    );
    return snap.docs.map((d) => ({
      ...(d.data() as OpenVisitRecord),
      pendingSync: d.metadata.hasPendingWrites,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'openVisits');
    throw error;
  }
}

export interface CheckInEligibility {
  member: MemberProfile;
  subscription: MemberSubscriptionRecord | null;
  openVisit: OpenVisitRecord | null;
  hasOpenVisit: boolean;
  nextVisitSeq: number;
  liveStatus: MemberSubscriptionStatus;
  alertTier: CheckInAlertTier;
  expiredCheckInMode: 'block' | 'allow_with_warning';
  canEnterNormally: boolean;
  isWarning: boolean;
  warningMessage: string;
  blockReason: string;
  willDeductSession: boolean;
  remainingSessionsBefore: number;
  alreadyCheckedInToday: boolean;
  primarySportId: string;
  primarySportName: string;
}

export async function inspectMemberCheckInEligibility(
  member: MemberProfile,
  settingsInput?: SystemSettings | null
): Promise<CheckInEligibility> {
  const resolvedSettings = resolveSystemSettings(settingsInput);
  const todayKey = getCairoTodayKey();

  const [subSnap, openVisit] = await Promise.all([
    member.activeSubscriptionId
      ? getDoc(doc(db, 'subscriptions', member.activeSubscriptionId)).catch(() => null)
      : Promise.resolve(null),
    getOpenVisitForMember(member.id),
  ]);

  let subscription: MemberSubscriptionRecord | null = null;
  if (subSnap && subSnap.exists()) {
    subscription = {
      ...(subSnap.data() as MemberSubscriptionRecord),
      id: subSnap.id,
    };
  }

  const liveStatus: MemberSubscriptionStatus = subscription
    ? computeSubscriptionStatus(subscription, todayKey)
    : member.subscriptionStatus;

  const remainingSessionsBefore = subscription
    ? subscription.type === 'sessions'
      ? Math.max(0, subscription.totalSessions - subscription.usedSessions)
      : 0
    : Math.max(0, member.remainingSessions || 0);

  const willDeductSession = Boolean(
    subscription && subscription.type === 'sessions' && remainingSessionsBefore > 0
  );

  const hasOpenVisit = Boolean(openVisit && openVisit.status === 'open');
  const nextVisitSeq = (openVisit?.visitSeq ?? 0) + 1;
  const alreadyCheckedInToday = member.lastAttendanceAt === todayKey;

  let primarySportId = subscription?.sportIds?.[0] ?? member.sportIds?.[0] ?? '';
  if (primarySportId && !/^[a-zA-Z0-9_-]+$/.test(primarySportId)) {
    primarySportId = '';
  }
  const primarySportName = subscription?.sportNames?.[0] ?? '';

  let canEnterNormally = true;
  let isWarning = false;
  let warningMessage = '';
  let blockReason = '';
  let alertTier: CheckInAlertTier = 'green';

  if (!member.active) {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'ملف العضو معطّل حالياً.';
  } else if (liveStatus === 'none') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'العضو ليس لديه اشتراك ساري حالياً.';
  } else if (liveStatus === 'expired') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason =
      subscription?.type === 'sessions' && remainingSessionsBefore <= 0
        ? 'انتهى رصيد حصص الاشتراك بالكامل (0 حصة متبقية).'
        : `انتهى اشتراك العضو بتاريخ ${subscription?.endDate || member.subscriptionEndDate}.`;
  } else if (liveStatus === 'frozen') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'اشتراك العضو مجمّد حالياً. يجب فك التجميد قبل تسجيل الحضور.';
  } else if (liveStatus === 'cancelled') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'اشتراك العضو ملغي ولا يسمح بالدخول.';
  } else if (liveStatus === 'expiring') {
    isWarning = true;
    alertTier = 'yellow';
    warningMessage =
      subscription?.type === 'sessions'
        ? `تنبيه: اشتراك العضو قارب على الانتهاء (${remainingSessionsBefore} حصة متبقية).`
        : `تنبيه: اشتراك العضو قارب على الانتهاء بتاريخ ${subscription?.endDate || member.subscriptionEndDate}.`;
  }

  if (canEnterNormally && member.totalDebtEgp > 0) {
    isWarning = true;
    alertTier = 'yellow';
    warningMessage = warningMessage
      ? `${warningMessage} • عليه مديونية متبقية ${member.totalDebtEgp} ج.م.`
      : `تنبيه: على العضو مديونية متبقية بقيمة ${member.totalDebtEgp} ج.م.`;
  }

  return {
    member,
    subscription,
    openVisit,
    hasOpenVisit,
    nextVisitSeq,
    liveStatus,
    alertTier,
    expiredCheckInMode: resolvedSettings.expiredCheckInMode,
    canEnterNormally,
    isWarning,
    warningMessage,
    blockReason,
    willDeductSession,
    remainingSessionsBefore,
    alreadyCheckedInToday,
    primarySportId,
    primarySportName,
  };
}

function buildAttendanceSummaryPatch(
  periodKey: string,
  method: AttendanceMethod,
  checkInHour: number,
  sportId: string
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    periodKey,
    totalCheckIns: increment(1),
    hourCounts: { [String(checkInHour)]: increment(1) },
    updatedAt: serverTimestamp(),
  };

  if (method === 'qr') {
    patch.qrCheckIns = increment(1);
  } else if (method === 'personal_qr') {
    patch.personalQrCheckIns = increment(1);
  } else {
    patch.manualCheckIns = increment(1);
  }

  if (sportId && /^[a-zA-Z0-9_-]+$/.test(sportId)) {
    patch.sportCounts = { [sportId]: increment(1) };
  }

  return patch;
}

export interface ManualCheckInInput {
  member: MemberProfile;
  method?: 'manual' | 'personal_qr';
  overrideExpired?: boolean;
  overrideReason?: string;
  settings?: SystemSettings | null;
}

/**
 * Admin & Staff Reception Check-in (via search or scanning Trainee's personal QR).
 * Respects single open visit lock, deterministic IDs, expiredCheckInMode, exact -1 session deduction,
 * attendanceDaily/Monthly summary updates, and flags offline queues cleanly.
 */
export async function recordManualCheckIn(
  actor: UserAccount,
  input: ManualCheckInInput
): Promise<{
  record: AttendanceRecord;
  queuedOffline: boolean;
  eligibility: CheckInEligibility;
  autoAttendedClassTitles: string[];
}> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تسجيل حضور الاستقبال متاح لمدير النظام وموظف الاستقبال فقط.');
  }

  const eligibility = await inspectMemberCheckInEligibility(input.member, input.settings);
  if (eligibility.hasOpenVisit) {
    throw new Error(
      `العضو ${input.member.fullName} مسجّل دخوله حالياً بالفعل (زيارة مفتوحة). يرجى تسجيل خروجه أولاً قبل إعادة تسجيل الدخول.`
    );
  }

  const method: 'manual' | 'personal_qr' = input.method ?? 'manual';
  const overrideExpired = Boolean(input.overrideExpired);
  let overrideReason = (input.overrideReason ?? '').trim();

  if (!eligibility.canEnterNormally) {
    if (!overrideExpired) {
      throw new Error(eligibility.blockReason || 'لا يمكن تسجيل حضور هذا العضو حالياً.');
    }
    if (
      overrideReason.length < ATTENDANCE_VALIDATION_LIMITS.overrideReasonMin ||
      overrideReason.length > ATTENDANCE_VALIDATION_LIMITS.overrideReasonMax
    ) {
      if (eligibility.expiredCheckInMode === 'allow_with_warning') {
        overrideReason = 'دخول مسموح مع تحذير حسب إعدادات النادي';
      } else {
        throw new Error('يرجى كتابة سبب الاستثناء (3 أحرف على الأقل) للسماح بالدخول الاستثنائي.');
      }
    }
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const checkInHour = getCairoCurrentHour();
  const nowMinutes = getCairoCurrentMinutes();
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  const [existingCrowd, autoBooked] = await Promise.all([
    getGymCrowdSummary().catch(() => null),
    findEligibleTodayBookedClasses(input.member.id, todayKey, nowMinutes),
  ]);
  const nextCrowd = prepareGymCrowdNextDoc(existingCrowd, checkInHour, todayKey);

  const visitSeq = eligibility.nextVisitSeq;
  const deterministicId = `${input.member.id}_${todayKey}_v${visitSeq}`;
  const attendanceRef = doc(db, 'attendance', deterministicId);
  const openVisitRef = doc(db, 'openVisits', input.member.id);

  let sessionDeducted = false;
  let remainingSessionsAfter = eligibility.remainingSessionsBefore;
  let nextSubStatus: MemberSubscriptionStatus = eligibility.liveStatus;

  const batch = writeBatch(db);

  if (
    eligibility.subscription &&
    eligibility.subscription.type === 'sessions' &&
    eligibility.subscription.status !== 'cancelled' &&
    eligibility.remainingSessionsBefore > 0
  ) {
    const nextUsed = eligibility.subscription.usedSessions + 1;
    remainingSessionsAfter = Math.max(0, eligibility.subscription.totalSessions - nextUsed);
    sessionDeducted = true;
    nextSubStatus = computeSubscriptionStatus(
      {
        ...eligibility.subscription,
        usedSessions: nextUsed,
      },
      todayKey
    );

    batch.update(doc(db, 'subscriptions', eligibility.subscription.id), {
      usedSessions: nextUsed,
      status: nextSubStatus,
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'members', input.member.id), {
    attendanceCount: (input.member.attendanceCount || 0) + 1,
    lastAttendanceAt: todayKey,
    remainingSessions: remainingSessionsAfter,
    subscriptionStatus: nextSubStatus,
    updatedAt: serverTimestamp(),
  });

  const actorName = actor.fullName || actor.username;
  const isOverrideApplied = !eligibility.canEnterNormally && overrideExpired;

  const openVisitPayload = {
    memberId: input.member.id,
    subjectName: input.member.fullName,
    subjectRole: 'trainee' as const,
    sportId: eligibility.primarySportId,
    sportName: eligibility.primarySportName,
    activeAttendanceId: deterministicId,
    visitSeq,
    status: 'open' as const,
    checkInDate: todayKey,
    checkInHour,
    checkedInAt: serverTimestamp(),
    checkOutAt: null,
    lastQrCode: '',
    updatedAt: serverTimestamp(),
  };
  batch.set(openVisitRef, openVisitPayload);

  const payload = {
    id: deterministicId,
    memberId: input.member.id,
    memberName: input.member.fullName,
    memberPhone: input.member.phone || '',
    assignedCoachId: input.member.assignedCoachId || '',
    subscriptionId: eligibility.subscription?.id ?? '',
    subscriptionPlanName: eligibility.subscription?.planName ?? '',
    subscriptionStatusAtCheckIn: eligibility.liveStatus,
    sessionDeducted,
    remainingSessionsAfter,
    checkInDate: todayKey,
    checkInHour,
    method,
    qrToken: '',
    overrideExpired: isOverrideApplied,
    overrideReason: isOverrideApplied ? overrideReason : '',
    overrideApprovedBy: isOverrideApplied ? actor.uid : '',
    overrideApprovedByName: isOverrideApplied ? actorName : '',
    visitSeq,
    visitStatus: 'open' as const,
    checkOutAt: null,
    checkOutDate: '',
    checkOutMethod: '' as const,
    checkOutBy: '',
    checkOutByName: '',
    sportId: eligibility.primarySportId,
    sportName: eligibility.primarySportName,
    subjectRole: 'trainee' as const,
    geofenceChecked: false,
    geofenceDistanceMeters: -1,
    isOfflineQueued: isOffline,
    status: 'valid' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    recordedBy: actor.uid,
    recordedByName: actorName,
    createdAt: serverTimestamp(),
  };

  batch.set(attendanceRef, payload);

  batch.set(
    doc(db, 'reportsDaily', todayKey),
    {
      periodKey: todayKey,
      checkIns: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    {
      periodKey: monthKey,
      checkIns: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceDaily', todayKey),
    buildAttendanceSummaryPatch(todayKey, method, checkInHour, eligibility.primarySportId),
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceMonthly', monthKey),
    buildAttendanceSummaryPatch(monthKey, method, checkInHour, eligibility.primarySportId),
    { merge: true }
  );

  for (const bookingId of autoBooked.bookingIds) {
    batch.update(doc(db, 'bookings', bookingId), {
      status: 'attended',
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'summary', 'gymCrowd'), {
    ...nextCrowd,
    updatedAt: serverTimestamp(),
  });

  const sessionNote = sessionDeducted
    ? ` (خصم حصة — المتبقي: ${remainingSessionsAfter})`
    : '';
  const overrideNote = isOverrideApplied
    ? ` [استثناء بواسطة ${actorName}: ${overrideReason}]`
    : '';
  const offlineNote = isOffline ? ' [مؤجل بدون إنترنت]' : '';
  const bookedNote =
    autoBooked.classTitles.length > 0
      ? ` [تأكيد حصة محجوزة: ${autoBooked.classTitles.join('، ')}]`
      : '';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'ATTENDANCE_CHECKED_IN',
    targetUid: input.member.id,
    targetLabel: input.member.fullName,
    details: `${ATTENDANCE_METHOD_LABELS_AR[method]} للعضو ${input.member.fullName} — الحالة: ${SUBSCRIPTION_STATUS_LABELS_AR[eligibility.liveStatus]}${sessionNote}${overrideNote}${bookedNote}${offlineNote}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `attendance/${deterministicId}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      checkOutAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
    eligibility,
    autoAttendedClassTitles: autoBooked.classTitles,
  };
}

/**
 * Trainee Self-Check-In via live Rotating Kiosk QR or 6-digit PIN.
 * Strictly requires online connection (offline queue is prohibited for self-check-in),
 * respects optional soft geofence, blocks double check-in via /openVisits/{uid},
 * and deducts exactly 1 session inside the same atomic batch.
 */
export async function recordTraineeQrCheckIn(
  trainee: UserAccount,
  rawQrOrPin: string,
  settingsInput?: SystemSettings | null
): Promise<{
  record: AttendanceRecord;
  warningMessage: string;
  alertTier: CheckInAlertTier;
  eligibility: CheckInEligibility;
  autoAttendedClassTitles: string[];
}> {
  const resolvedSettings = resolveSystemSettings(settingsInput);
  const diag = Boolean(resolvedSettings.checkInDiagnosticsEnabled);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    logCheckInDiagnostic(diag, 'online_check', 'fail', { reason: 'offline' });
    throw new Error(
      'تسجيل الحضور الذاتي عبر QR يتطلب اتصالاً بالإنترنت للتحقق من الرمز الدوّار. إذا كان الإنترنت منقطعاً، يرجى التوجه لموظف الاستقبال لتسجيل دخولك.'
    );
  }
  logCheckInDiagnostic(diag, 'online_check', 'ok');

  const code = extractQrCodeValue(rawQrOrPin);
  if (code.length < 6 || code.length > 64) {
    logCheckInDiagnostic(diag, 'code_format', 'fail', { codeLength: code.length });
    throw new Error(
      'الرمز غير صالح. امسح كود QR الظاهر على شاشة الاستقبال أو أدخل الرمز المكوّن من 6 أرقام.'
    );
  }
  logCheckInDiagnostic(diag, 'code_format', 'ok', { codeLength: code.length });

  // Zero-secret pre-flight kiosk status check BEFORE any write batch
  await checkKioskStatusPreflight(diag);

  let geofence: GeofenceCheckResult;
  try {
    geofence = await verifySoftGeofence(settingsInput);
  } catch (err) {
    logCheckInDiagnostic(diag, 'geofence', 'fail', {
      errorCode: extractFirebaseErrorCode(err) || 'geo_error',
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'checkin'));
  }
  if (!geofence.withinRange) {
    logCheckInDiagnostic(diag, 'geofence', 'fail', {
      distanceMeters: geofence.distanceMeters,
    });
    throw new Error(
      geofence.errorMessage || 'تعذر تأكيد تواجدك داخل النطاق الجغرافي للنادي.'
    );
  }
  logCheckInDiagnostic(diag, 'geofence', 'ok', {
    checked: geofence.checked,
    distanceMeters: geofence.distanceMeters,
  });

  const memberId = getMemberIdForUser(trainee);
  if (!memberId) {
    logCheckInDiagnostic(diag, 'member_lookup', 'fail', { reason: 'empty_member_id' });
    throw new Error('حسابك غير مرتبط بملف عضو حالياً. يرجى مراجعة الاستقبال لربط حسابك.');
  }

  let memberSnap: DocumentSnapshot;
  try {
    memberSnap = await getDocFresh(doc(db, 'members', memberId));
  } catch (err) {
    logCheckInDiagnostic(diag, 'member_lookup', 'fail', {
      path: `members/${memberId}`,
      errorCode: extractFirebaseErrorCode(err) || 'read_error',
    });
    if (isPermissionDeniedError(err)) {
      throw new Error('حسابك غير مرتبط بملف عضو نشط حالياً. يرجى مراجعة الاستقبال.');
    }
    throw new Error(mapSelfCheckInErrorToArabic(err, 'checkin'));
  }

  if (!memberSnap.exists()) {
    logCheckInDiagnostic(diag, 'member_lookup', 'fail', {
      path: `members/${memberId}`,
      reason: 'member_doc_missing',
    });
    throw new Error('حسابك غير مرتبط بملف عضو حالياً. يرجى مراجعة الاستقبال لربط حسابك.');
  }
  const member: MemberProfile = {
    ...(memberSnap.data() as MemberProfile),
    id: memberSnap.id,
  };
  if (member.archived) {
    logCheckInDiagnostic(diag, 'member_lookup', 'fail', {
      path: `members/${memberId}`,
      reason: 'member_archived',
    });
    throw new Error('ملف عضويتك مؤرشف حالياً. يرجى مراجعة الاستقبال لتفعيله.');
  }
  if (!member.active) {
    logCheckInDiagnostic(diag, 'member_lookup', 'fail', {
      path: `members/${memberId}`,
      reason: 'member_inactive',
    });
    throw new Error('ملف عضويتك معطّل حالياً. يرجى مراجعة الاستقبال.');
  }
  logCheckInDiagnostic(diag, 'member_lookup', 'ok', {
    path: `members/${memberId}`,
    memberStatus: member.subscriptionStatus,
  });

  // Read openVisit and active subscription FRESH from server so stale cache never causes wrong visitSeq/counts
  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const checkInHour = getCairoCurrentHour();
  const nowMinutes = getCairoCurrentMinutes();

  let openVisit: OpenVisitRecord | null = null;
  try {
    const openSnap = await getDocFresh(doc(db, 'openVisits', member.id));
    if (openSnap.exists()) {
      openVisit = openSnap.data() as OpenVisitRecord;
    }
  } catch (err) {
    logCheckInDiagnostic(diag, 'open_visit_check', 'fail', {
      path: `openVisits/${member.id}`,
      errorCode: extractFirebaseErrorCode(err) || 'read_error',
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'checkin'));
  }

  if (openVisit && openVisit.status === 'open') {
    logCheckInDiagnostic(diag, 'open_visit_check', 'fail', {
      path: `openVisits/${member.id}`,
      reason: 'already_open',
      visitSeq: openVisit.visitSeq,
    });
    throw new Error(
      'لديك زيارة مفتوحة داخل الصالة حالياً بالفعل! إذا أنهيت تمرينك، يمكنك تسجيل الانصراف عبر QR الكيوسك.'
    );
  }
  logCheckInDiagnostic(diag, 'open_visit_check', 'ok', {
    path: `openVisits/${member.id}`,
    previousSeq: openVisit?.visitSeq ?? 0,
  });

  let subscription: MemberSubscriptionRecord | null = null;
  if (member.activeSubscriptionId) {
    try {
      const subSnap = await getDocFresh(doc(db, 'subscriptions', member.activeSubscriptionId));
      if (subSnap.exists()) {
        subscription = {
          ...(subSnap.data() as MemberSubscriptionRecord),
          id: subSnap.id,
        };
      }
    } catch (err) {
      logCheckInDiagnostic(diag, 'subscription_read', 'fail', {
        path: `subscriptions/${member.activeSubscriptionId}`,
        errorCode: extractFirebaseErrorCode(err) || 'read_error',
      });
      throw new Error(mapSelfCheckInErrorToArabic(err, 'checkin'));
    }
  }

  const liveStatus: MemberSubscriptionStatus = subscription
    ? computeSubscriptionStatus(subscription, todayKey)
    : member.subscriptionStatus;

  const remainingSessionsBefore = subscription
    ? subscription.type === 'sessions'
      ? Math.max(0, subscription.totalSessions - subscription.usedSessions)
      : 0
    : Math.max(0, member.remainingSessions || 0);

  const willDeductSession = Boolean(
    subscription && subscription.type === 'sessions' && remainingSessionsBefore > 0
  );

  const nextVisitSeq = (openVisit?.visitSeq ?? 0) + 1;
  const alreadyCheckedInToday = member.lastAttendanceAt === todayKey;

  let primarySportId = subscription?.sportIds?.[0] ?? member.sportIds?.[0] ?? '';
  if (primarySportId && !/^[a-zA-Z0-9_-]+$/.test(primarySportId)) {
    primarySportId = '';
  }
  const primarySportName = subscription?.sportNames?.[0] ?? '';

  let canEnterNormally = true;
  let isWarning = false;
  let warningMessage = '';
  let blockReason = '';
  let alertTier: CheckInAlertTier = 'green';

  if (liveStatus === 'none') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'لا يوجد اشتراك فعّال على حسابك حالياً. يرجى مراجعة الاستقبال للتفعيل.';
  } else if (liveStatus === 'expired') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason =
      subscription?.type === 'sessions' && remainingSessionsBefore <= 0
        ? 'انتهى رصيد حصص اشتراكك بالكامل (0 حصة متبقية). يرجى مراجعة الاستقبال للتجديد.'
        : `انتهت صلاحية اشتراكك${subscription?.endDate || member.subscriptionEndDate ? ` بتاريخ ${subscription?.endDate || member.subscriptionEndDate}` : ''}. يرجى مراجعة الاستقبال للتجديد.`;
  } else if (liveStatus === 'frozen') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'اشتراكك مجمّد حالياً. يرجى مراجعة الاستقبال لفك التجميد قبل تسجيل الحضور.';
  } else if (liveStatus === 'cancelled') {
    canEnterNormally = false;
    alertTier = 'red';
    blockReason = 'اشتراكك ملغي حالياً ولا يسمح بالدخول. يرجى مراجعة الاستقبال.';
  } else if (liveStatus === 'expiring') {
    isWarning = true;
    alertTier = 'yellow';
    warningMessage =
      subscription?.type === 'sessions'
        ? `تنبيه: اشتراكك قارب على الانتهاء (${remainingSessionsBefore} حصة متبقية).`
        : `تنبيه: اشتراكك قارب على الانتهاء بتاريخ ${subscription?.endDate || member.subscriptionEndDate}.`;
  }

  if (!canEnterNormally) {
    logCheckInDiagnostic(diag, 'eligibility', 'fail', {
      liveStatus,
      memberStatus: member.subscriptionStatus,
      hasSub: Boolean(subscription),
    });
    throw new Error(blockReason);
  }

  // Guard against stale denormalized member.subscriptionStatus / sub.status that Firestore rules enforce
  if (member.subscriptionStatus !== 'active' && member.subscriptionStatus !== 'expiring') {
    logCheckInDiagnostic(diag, 'eligibility', 'fail', {
      reason: 'member_status_stale',
      liveStatus,
      memberStatus: member.subscriptionStatus,
    });
    throw new Error(
      'حالة اشتراكك على ملف العضوية غير محدّثة. يرجى مراجعة الاستقبال لمزامنة الاشتراك ثم المحاولة.'
    );
  }

  if (
    subscription &&
    subscription.type === 'sessions' &&
    subscription.status !== 'active' &&
    subscription.status !== 'expiring'
  ) {
    logCheckInDiagnostic(diag, 'eligibility', 'fail', {
      reason: 'subscription_status_not_active',
      subStatus: subscription.status,
    });
    throw new Error('حالة باقة الحصص غير نشطة حالياً. يرجى مراجعة الاستقبال.');
  }

  if (canEnterNormally && member.totalDebtEgp > 0) {
    isWarning = true;
    alertTier = 'yellow';
    warningMessage = warningMessage
      ? `${warningMessage} • عليه مديونية متبقية ${member.totalDebtEgp} ج.م.`
      : `تنبيه: عليك مديونية متبقية بقيمة ${member.totalDebtEgp} ج.م.`;
  }

  const eligibility: CheckInEligibility = {
    member,
    subscription,
    openVisit,
    hasOpenVisit: false,
    nextVisitSeq,
    liveStatus,
    alertTier,
    expiredCheckInMode: resolvedSettings.expiredCheckInMode,
    canEnterNormally,
    isWarning,
    warningMessage,
    blockReason,
    willDeductSession,
    remainingSessionsBefore,
    alreadyCheckedInToday,
    primarySportId,
    primarySportName,
  };
  logCheckInDiagnostic(diag, 'eligibility', 'ok', {
    liveStatus,
    subType: subscription?.type ?? 'none',
    willDeductSession,
  });

  // Read summary/gymCrowd fresh from server — if transient read fails, skip updating gymCrowd
  // instead of sending stale defaults (capacity: 60 / manualOverrideCount: -1) that cause PERMISSION_DENIED.
  let shouldWriteCrowd = false;
  let existingCrowd: Awaited<ReturnType<typeof getGymCrowdSummary>> = null;
  const [crowdResult, autoBooked] = await Promise.all([
    getDocFromServer(doc(db, 'summary', 'gymCrowd'))
      .then((snap) => ({ ok: true as const, exists: snap.exists(), data: snap.exists() ? (snap.data() as Awaited<ReturnType<typeof getGymCrowdSummary>>) : null }))
      .catch((err) => ({ ok: false as const, errorCode: extractFirebaseErrorCode(err) })),
    findEligibleTodayBookedClasses(member.id, todayKey, nowMinutes),
  ]);

  if (crowdResult.ok) {
    shouldWriteCrowd = true;
    existingCrowd = crowdResult.data;
    logCheckInDiagnostic(diag, 'crowd_read', 'ok', {
      path: 'summary/gymCrowd',
      exists: crowdResult.exists,
    });
  } else {
    shouldWriteCrowd = false;
    logCheckInDiagnostic(diag, 'crowd_read', 'skip', {
      path: 'summary/gymCrowd',
      errorCode: crowdResult.errorCode || 'read_failed',
    });
  }

  const nextCrowd = shouldWriteCrowd
    ? prepareGymCrowdNextDoc(existingCrowd, checkInHour, todayKey, {
        preserveOverrideOnRollover: true,
      })
    : null;

  const visitSeq = eligibility.nextVisitSeq;
  const deterministicId = `${member.id}_${todayKey}_v${visitSeq}`;
  const attendanceRef = doc(db, 'attendance', deterministicId);
  const openVisitRef = doc(db, 'openVisits', member.id);

  let sessionDeducted = false;
  let remainingSessionsAfter = member.remainingSessions || 0;
  let nextSubStatus: MemberSubscriptionStatus = eligibility.liveStatus;

  const batch = writeBatch(db);
  const batchPaths: string[] = [];

  if (
    eligibility.subscription &&
    eligibility.subscription.type === 'sessions' &&
    eligibility.remainingSessionsBefore > 0
  ) {
    if ((member.remainingSessions || 0) < 1) {
      logCheckInDiagnostic(diag, 'session_sync_check', 'fail', {
        memberRemaining: member.remainingSessions || 0,
        subRemaining: eligibility.remainingSessionsBefore,
      });
      throw new Error(
        'رصيد حصص ملفك بحاجة لمزامنة مع اشتراكك. يرجى مراجعة الاستقبال لتسجيل الدخول.'
      );
    }
    const nextUsed = eligibility.subscription.usedSessions + 1;
    remainingSessionsAfter = Math.max(0, (member.remainingSessions || 0) - 1);
    sessionDeducted = true;
    nextSubStatus = computeSubscriptionStatus(
      {
        ...eligibility.subscription,
        usedSessions: nextUsed,
      },
      todayKey
    );

    batch.update(doc(db, 'subscriptions', eligibility.subscription.id), {
      usedSessions: nextUsed,
      status: nextSubStatus,
      updatedAt: serverTimestamp(),
    });
    batchPaths.push(`subscriptions/${eligibility.subscription.id}`);
  }

  batch.update(doc(db, 'members', member.id), {
    attendanceCount: (member.attendanceCount || 0) + 1,
    lastAttendanceAt: todayKey,
    remainingSessions: remainingSessionsAfter,
    subscriptionStatus: nextSubStatus,
    updatedAt: serverTimestamp(),
  });
  batchPaths.push(`members/${member.id}`);

  batch.set(openVisitRef, {
    memberId: member.id,
    subjectName: member.fullName,
    subjectRole: 'trainee' as const,
    sportId: eligibility.primarySportId,
    sportName: eligibility.primarySportName,
    activeAttendanceId: deterministicId,
    visitSeq,
    status: 'open' as const,
    checkInDate: todayKey,
    checkInHour,
    checkedInAt: serverTimestamp(),
    checkOutAt: null,
    lastQrCode: code,
    updatedAt: serverTimestamp(),
  });
  batchPaths.push(`openVisits/${member.id}`);

  const traineeName = trainee.fullName || trainee.username;
  const payload = {
    id: deterministicId,
    memberId: member.id,
    memberName: member.fullName,
    memberPhone: member.phone || '',
    assignedCoachId: member.assignedCoachId || '',
    subscriptionId: eligibility.subscription?.id ?? '',
    subscriptionPlanName: eligibility.subscription?.planName ?? '',
    subscriptionStatusAtCheckIn: eligibility.liveStatus,
    sessionDeducted,
    remainingSessionsAfter,
    checkInDate: todayKey,
    checkInHour,
    method: 'qr' as const,
    qrToken: code,
    overrideExpired: false,
    overrideReason: '',
    overrideApprovedBy: '',
    overrideApprovedByName: '',
    visitSeq,
    visitStatus: 'open' as const,
    checkOutAt: null,
    checkOutDate: '',
    checkOutMethod: '' as const,
    checkOutBy: '',
    checkOutByName: '',
    sportId: eligibility.primarySportId,
    sportName: eligibility.primarySportName,
    subjectRole: 'trainee' as const,
    geofenceChecked: geofence.checked,
    geofenceDistanceMeters: geofence.distanceMeters,
    isOfflineQueued: false,
    status: 'valid' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    recordedBy: trainee.uid,
    recordedByName: traineeName,
    createdAt: serverTimestamp(),
  };

  batch.set(attendanceRef, payload);
  batchPaths.push(`attendance/${deterministicId}`);

  batch.set(
    doc(db, 'attendanceDaily', todayKey),
    buildAttendanceSummaryPatch(todayKey, 'qr', checkInHour, eligibility.primarySportId),
    { merge: true }
  );
  batchPaths.push(`attendanceDaily/${todayKey}`);

  batch.set(
    doc(db, 'attendanceMonthly', monthKey),
    buildAttendanceSummaryPatch(monthKey, 'qr', checkInHour, eligibility.primarySportId),
    { merge: true }
  );
  batchPaths.push(`attendanceMonthly/${monthKey}`);

  for (const bookingId of autoBooked.bookingIds) {
    batch.update(doc(db, 'bookings', bookingId), {
      status: 'attended',
      updatedAt: serverTimestamp(),
    });
    batchPaths.push(`bookings/${bookingId}`);
  }

  if (nextCrowd) {
    batch.set(doc(db, 'summary', 'gymCrowd'), {
      ...nextCrowd,
      updatedAt: serverTimestamp(),
    });
    batchPaths.push('summary/gymCrowd');
  }

  const bookedNote =
    autoBooked.classTitles.length > 0
      ? ` • تأكيد حصة: ${autoBooked.classTitles.join('، ')}`
      : '';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: trainee.uid,
    actorName: traineeName,
    actorRole: trainee.role,
    action: 'ATTENDANCE_CHECKED_IN',
    targetUid: member.id,
    targetLabel: member.fullName,
    details: `تسجيل حضور ذاتي عبر QR الاستقبال${sessionDeducted ? ` (خصم حصة — المتبقي ${remainingSessionsAfter})` : ''}${bookedNote}`,
    createdAt: serverTimestamp(),
  });
  batchPaths.push('auditLogs/(new)');

  try {
    await batch.commit();
    logCheckInDiagnostic(diag, 'batch_commit', 'ok', {
      writes: batchPaths.length,
      attendanceId: deterministicId,
    });
  } catch (err) {
    logCheckInDiagnostic(diag, 'batch_commit', 'fail', {
      errorCode: extractFirebaseErrorCode(err) || 'commit_failed',
      paths: batchPaths.join(', '),
      sessionDeducted,
      hasCrowdWrite: Boolean(nextCrowd),
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'checkin'));
  }

  return {
    record: {
      ...payload,
      createdAt: null,
      checkOutAt: null,
    },
    warningMessage: eligibility.warningMessage,
    alertTier: eligibility.alertTier,
    eligibility,
    autoAttendedClassTitles: autoBooked.classTitles,
  };
}

/**
 * Employee (Coach / Staff) Self-Check-In for their shift via live Rotating Kiosk QR or 6-digit PIN.
 * Strictly requires online connection, optional soft geofence, single open visit lock, and zero subscription deduction.
 */
export async function recordEmployeeShiftQrCheckIn(
  employee: UserAccount,
  rawQrOrPin: string,
  settingsInput?: SystemSettings | null
): Promise<{
  record: AttendanceRecord;
  warningMessage: string;
  alertTier: CheckInAlertTier;
}> {
  if (employee.role !== 'coach' && employee.role !== 'staff') {
    throw new Error('تسجيل حضور الوردية متاح للمدربين وموظفي الاستقبال فقط.');
  }
  if (!employee.active) {
    throw new Error('حسابك معطّل حالياً ولا يمكن تسجيل حضور الوردية.');
  }
  const resolvedSettings = resolveSystemSettings(settingsInput);
  const diag = Boolean(resolvedSettings.checkInDiagnosticsEnabled);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    logCheckInDiagnostic(diag, 'shift_online_check', 'fail', { reason: 'offline' });
    throw new Error(
      'تسجيل حضور الوردية الذاتي عبر QR يتطلب اتصالاً بالإنترنت للتحقق من الرمز الدوّار. عند انقطاع الشبكة يمكن لمدير النظام أو موظف الاستقبال تسجيلك يدوياً.'
    );
  }

  const code = extractQrCodeValue(rawQrOrPin);
  if (code.length < 6 || code.length > 64) {
    logCheckInDiagnostic(diag, 'shift_code_format', 'fail', { codeLength: code.length });
    throw new Error(
      'الرمز غير صالح. امسح كود QR الظاهر على شاشة الاستقبال أو أدخل الرمز المكوّن من 6 أرقام.'
    );
  }

  await checkKioskStatusPreflight(diag);

  const geofence = await verifySoftGeofence(settingsInput);
  if (!geofence.withinRange) {
    logCheckInDiagnostic(diag, 'shift_geofence', 'fail', {
      distanceMeters: geofence.distanceMeters,
    });
    throw new Error(
      geofence.errorMessage || 'تعذر تأكيد تواجدك داخل النطاق الجغرافي للنادي.'
    );
  }

  let existingOpen: OpenVisitRecord | null = null;
  try {
    const openSnap = await getDocFresh(doc(db, 'openVisits', employee.uid));
    if (openSnap.exists()) {
      existingOpen = openSnap.data() as OpenVisitRecord;
    }
  } catch (err) {
    logCheckInDiagnostic(diag, 'shift_open_visit_check', 'fail', {
      path: `openVisits/${employee.uid}`,
      errorCode: extractFirebaseErrorCode(err) || 'read_error',
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'shift'));
  }

  if (existingOpen && existingOpen.status === 'open') {
    logCheckInDiagnostic(diag, 'shift_open_visit_check', 'fail', {
      path: `openVisits/${employee.uid}`,
      reason: 'already_open',
      visitSeq: existingOpen.visitSeq,
    });
    throw new Error(
      'ورديتك مسجّلة دخول حالياً بالفعل! يمكنك تسجيل الانصراف عبر QR الكيوسك عند انتهاء الوردية.'
    );
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const checkInHour = getCairoCurrentHour();
  const visitSeq = (existingOpen?.visitSeq ?? 0) + 1;
  const deterministicId = `${employee.uid}_${todayKey}_v${visitSeq}`;
  const employeeName = employee.fullName || employee.username;
  const roleLabel = employee.role === 'coach' ? 'المدرب' : 'موظف الاستقبال';

  const batch = writeBatch(db);

  batch.set(doc(db, 'openVisits', employee.uid), {
    memberId: employee.uid,
    subjectName: employeeName,
    subjectRole: employee.role,
    sportId: '',
    sportName: employee.role === 'coach' ? 'وردية تدريب' : 'وردية استقبال',
    activeAttendanceId: deterministicId,
    visitSeq,
    status: 'open' as const,
    checkInDate: todayKey,
    checkInHour,
    checkedInAt: serverTimestamp(),
    checkOutAt: null,
    lastQrCode: code,
    updatedAt: serverTimestamp(),
  });

  const payload = {
    id: deterministicId,
    memberId: employee.uid,
    memberName: employeeName,
    memberPhone: employee.phone || '',
    assignedCoachId: '',
    subscriptionId: '',
    subscriptionPlanName: employee.role === 'coach' ? 'وردية مدرب' : 'وردية استقبال',
    subscriptionStatusAtCheckIn: 'active' as const,
    sessionDeducted: false,
    remainingSessionsAfter: 0,
    checkInDate: todayKey,
    checkInHour,
    method: 'qr' as const,
    qrToken: code,
    overrideExpired: false,
    overrideReason: '',
    overrideApprovedBy: '',
    overrideApprovedByName: '',
    visitSeq,
    visitStatus: 'open' as const,
    checkOutAt: null,
    checkOutDate: '',
    checkOutMethod: '' as const,
    checkOutBy: '',
    checkOutByName: '',
    sportId: '',
    sportName: employee.role === 'coach' ? 'وردية تدريب' : 'وردية استقبال',
    subjectRole: employee.role,
    geofenceChecked: geofence.checked,
    geofenceDistanceMeters: geofence.distanceMeters,
    isOfflineQueued: false,
    status: 'valid' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    recordedBy: employee.uid,
    recordedByName: employeeName,
    createdAt: serverTimestamp(),
  };

  batch.set(doc(db, 'attendance', deterministicId), payload);

  batch.set(
    doc(db, 'attendanceDaily', todayKey),
    buildAttendanceSummaryPatch(todayKey, 'qr', checkInHour, ''),
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceMonthly', monthKey),
    buildAttendanceSummaryPatch(monthKey, 'qr', checkInHour, ''),
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: employee.uid,
    actorName: employeeName,
    actorRole: employee.role,
    action: 'ATTENDANCE_CHECKED_IN',
    targetUid: employee.uid,
    targetLabel: employeeName,
    details: `تسجيل حضور وردية ${roleLabel} ذاتياً عبر QR الاستقبال.`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    logCheckInDiagnostic(diag, 'shift_batch_commit', 'ok', {
      attendanceId: deterministicId,
    });
  } catch (err) {
    logCheckInDiagnostic(diag, 'shift_batch_commit', 'fail', {
      errorCode: extractFirebaseErrorCode(err) || 'commit_failed',
      attendanceId: deterministicId,
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'shift'));
  }

  return {
    record: {
      ...payload,
      createdAt: null,
      checkOutAt: null,
    },
    warningMessage: '',
    alertTier: 'green',
  };
}

/**
 * Self-Check-Out via live Rotating Kiosk QR or 6-digit PIN (works for Trainee, Coach & Staff).
 */
export async function recordSelfQrCheckOut(
  subject: UserAccount,
  rawQrOrPin: string,
  settingsInput?: SystemSettings | null
): Promise<{
  attendanceId: string;
  pointsAwarded?: AwardAttendancePointsResult | null;
}> {
  const resolvedSettings = resolveSystemSettings(settingsInput);
  const diag = Boolean(resolvedSettings.checkInDiagnosticsEnabled);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    logCheckInDiagnostic(diag, 'checkout_online_check', 'fail', { reason: 'offline' });
    throw new Error(
      'تسجيل الانصراف الذاتي عبر QR يتطلب اتصالاً بالإنترنت. يرجى مراجعة الاستقبال عند انقطاع الشبكة.'
    );
  }

  const code = extractQrCodeValue(rawQrOrPin);
  if (code.length < 6 || code.length > 64) {
    logCheckInDiagnostic(diag, 'checkout_code_format', 'fail', { codeLength: code.length });
    throw new Error(
      'الرمز غير صالح. امسح كود QR الظاهر على شاشة الاستقبال أو أدخل الرمز المكوّن من 6 أرقام لتسجيل الانصراف.'
    );
  }

  await checkKioskStatusPreflight(diag);

  const subjectEntityId =
    subject.role === 'trainee' ? getMemberIdForUser(subject) : subject.uid;
  let openVisit: OpenVisitRecord | null = null;
  try {
    const openSnap = await getDocFresh(doc(db, 'openVisits', subjectEntityId));
    if (openSnap.exists()) {
      openVisit = openSnap.data() as OpenVisitRecord;
    }
  } catch (err) {
    logCheckInDiagnostic(diag, 'checkout_open_visit_check', 'fail', {
      path: `openVisits/${subjectEntityId}`,
      errorCode: extractFirebaseErrorCode(err) || 'read_error',
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'checkout'));
  }

  if (!openVisit || openVisit.status !== 'open') {
    logCheckInDiagnostic(diag, 'checkout_open_visit_check', 'fail', {
      path: `openVisits/${subjectEntityId}`,
      reason: 'no_open_visit',
    });
    throw new Error(
      subject.role === 'trainee'
        ? 'لا توجد زيارة مفتوحة مسجّلة لك الآن في الصالة.'
        : 'لا توجد وردية مفتوحة مسجّلة لك حالياً.'
    );
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const actorName = subject.fullName || subject.username;

  const batch = writeBatch(db);

  batch.update(doc(db, 'openVisits', subjectEntityId), {
    status: 'closed',
    checkOutAt: serverTimestamp(),
    lastQrCode: code,
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'attendance', openVisit.activeAttendanceId), {
    visitStatus: 'closed',
    checkOutAt: serverTimestamp(),
    checkOutDate: todayKey,
    checkOutMethod: 'qr',
    checkOutBy: subject.uid,
    checkOutByName: actorName,
  });

  batch.set(
    doc(db, 'attendanceDaily', todayKey),
    {
      periodKey: todayKey,
      totalCheckOuts: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceMonthly', monthKey),
    {
      periodKey: monthKey,
      totalCheckOuts: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: subject.uid,
    actorName,
    actorRole: subject.role,
    action: 'ATTENDANCE_CHECKED_OUT',
    targetUid: subjectEntityId,
    targetLabel: openVisit.subjectName || actorName,
    details:
      subject.role === 'trainee'
        ? 'تسجيل انصراف ذاتي عبر QR الاستقبال.'
        : 'تسجيل انصراف وردية ذاتي عبر QR الاستقبال.',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    logCheckInDiagnostic(diag, 'checkout_batch_commit', 'ok', {
      attendanceId: openVisit.activeAttendanceId,
    });
  } catch (err) {
    logCheckInDiagnostic(diag, 'checkout_batch_commit', 'fail', {
      errorCode: extractFirebaseErrorCode(err) || 'commit_failed',
      attendanceId: openVisit.activeAttendanceId,
    });
    throw new Error(mapSelfCheckInErrorToArabic(err, 'checkout'));
  }

  let pointsAwarded: AwardAttendancePointsResult | null = null;
  if (subject.role === 'trainee') {
    pointsAwarded = await awardPointsForVerifiedAttendance(
      subject,
      openVisit.activeAttendanceId
    ).catch(() => null);
  }

  return { attendanceId: openVisit.activeAttendanceId, pointsAwarded };
}

export const recordTraineeQrCheckOut = recordSelfQrCheckOut;

// ============================================================================
// 2c. Staff-Assisted Coach & Staff Shift Check-In / Lookup
// ============================================================================

export async function listEmployeesForShiftDesk(
  actor: UserAccount
): Promise<UserAccount[]> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    return [];
  }
  try {
    const [coachesSnap, staffSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), where('role', '==', 'coach'), limit(150))),
      getDocs(query(collection(db, 'users'), where('role', '==', 'staff'), limit(150))),
    ]);
    return [...coachesSnap.docs, ...staffSnap.docs]
      .map((d) => ({ ...(d.data() as UserAccount), uid: d.id }))
      .filter((u) => u.active)
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'coach' ? -1 : 1;
        return a.fullName.localeCompare(b.fullName, 'ar');
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
    return [];
  }
}

export async function getEmployeeAccountById(
  uid: string
): Promise<UserAccount | null> {
  const cleanId = uid.trim();
  if (!cleanId) return null;
  try {
    const snap = await getDoc(doc(db, 'users', cleanId));
    if (!snap.exists()) return null;
    const data = { ...(snap.data() as UserAccount), uid: snap.id };
    if (data.role !== 'coach' && data.role !== 'staff') return null;
    return data;
  } catch {
    return null;
  }
}

export interface EmployeeShiftStatus {
  employee: UserAccount;
  openVisit: OpenVisitRecord | null;
  hasOpenVisit: boolean;
  nextVisitSeq: number;
}

export async function inspectEmployeeShiftStatus(
  employee: UserAccount
): Promise<EmployeeShiftStatus> {
  const openVisit = await getOpenVisitForMember(employee.uid);
  return {
    employee,
    openVisit,
    hasOpenVisit: Boolean(openVisit && openVisit.status === 'open'),
    nextVisitSeq: (openVisit?.visitSeq ?? 0) + 1,
  };
}

export async function recordStaffEmployeeShiftCheckIn(
  actor: UserAccount,
  input: { employee: UserAccount; method?: 'manual' | 'personal_qr' }
): Promise<{ record: AttendanceRecord; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تسجيل حضور ورديات الفريق متاح لمدير النظام وموظف الاستقبال فقط.');
  }
  const { employee } = input;
  if (employee.role !== 'coach' && employee.role !== 'staff') {
    throw new Error('يمكن تسجيل حضور الوردية لحسابات المدربين وموظفي الاستقبال فقط.');
  }
  if (!employee.active) {
    throw new Error(`حساب ${employee.fullName} معطّل حالياً ولا يمكن تسجيل حضوره.`);
  }

  const status = await inspectEmployeeShiftStatus(employee);
  if (status.hasOpenVisit) {
    throw new Error(
      `${employee.fullName} مسجّل دخوله في وردية مفتوحة بالفعل. يرجى تسجيل انصرافه أولاً.`
    );
  }

  const method: 'manual' | 'personal_qr' = input.method ?? 'manual';
  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const checkInHour = getCairoCurrentHour();
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  const visitSeq = status.nextVisitSeq;
  const deterministicId = `${employee.uid}_${todayKey}_v${visitSeq}`;
  const employeeName = employee.fullName || employee.username;
  const actorName = actor.fullName || actor.username;
  const shiftRole: 'coach' | 'staff' = employee.role;

  const batch = writeBatch(db);

  batch.set(doc(db, 'openVisits', employee.uid), {
    memberId: employee.uid,
    subjectName: employeeName,
    subjectRole: shiftRole,
    sportId: '',
    sportName: shiftRole === 'coach' ? 'وردية تدريب' : 'وردية استقبال',
    activeAttendanceId: deterministicId,
    visitSeq,
    status: 'open' as const,
    checkInDate: todayKey,
    checkInHour,
    checkedInAt: serverTimestamp(),
    checkOutAt: null,
    lastQrCode: '',
    updatedAt: serverTimestamp(),
  });

  const payload = {
    id: deterministicId,
    memberId: employee.uid,
    memberName: employeeName,
    memberPhone: employee.phone || '',
    assignedCoachId: '',
    subscriptionId: '',
    subscriptionPlanName: shiftRole === 'coach' ? 'وردية مدرب' : 'وردية استقبال',
    subscriptionStatusAtCheckIn: 'active' as const,
    sessionDeducted: false,
    remainingSessionsAfter: 0,
    checkInDate: todayKey,
    checkInHour,
    method,
    qrToken: '',
    overrideExpired: false,
    overrideReason: '',
    overrideApprovedBy: '',
    overrideApprovedByName: '',
    visitSeq,
    visitStatus: 'open' as const,
    checkOutAt: null,
    checkOutDate: '',
    checkOutMethod: '' as const,
    checkOutBy: '',
    checkOutByName: '',
    sportId: '',
    sportName: shiftRole === 'coach' ? 'وردية تدريب' : 'وردية استقبال',
    subjectRole: shiftRole,
    geofenceChecked: false,
    geofenceDistanceMeters: -1,
    isOfflineQueued: isOffline,
    status: 'valid' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    recordedBy: actor.uid,
    recordedByName: actorName,
    createdAt: serverTimestamp(),
  };

  batch.set(doc(db, 'attendance', deterministicId), payload);

  batch.set(
    doc(db, 'attendanceDaily', todayKey),
    buildAttendanceSummaryPatch(todayKey, method, checkInHour, ''),
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceMonthly', monthKey),
    buildAttendanceSummaryPatch(monthKey, method, checkInHour, ''),
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'ATTENDANCE_CHECKED_IN',
    targetUid: employee.uid,
    targetLabel: employeeName,
    details: `${ATTENDANCE_METHOD_LABELS_AR[method]} لوردية ${shiftRole === 'coach' ? 'المدرب' : 'الموظف'} ${employeeName}${isOffline ? ' [مؤجل بدون إنترنت]' : ''}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `attendance/${deterministicId}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      checkOutAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

/**
 * Staff/Admin Check-Out for any active open visit (supports offline queue).
 */
export async function recordStaffCheckOut(
  actor: UserAccount,
  openVisit: OpenVisitRecord
): Promise<{
  queuedOffline: boolean;
  pointsAwarded?: AwardAttendancePointsResult | null;
}> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تسجيل انصراف الأعضاء متاح لمدير النظام وموظف الاستقبال فقط.');
  }
  if (openVisit.status !== 'open') {
    throw new Error('هذه الزيارة مغلقة بالفعل.');
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const actorName = actor.fullName || actor.username;

  const batch = writeBatch(db);

  batch.update(doc(db, 'openVisits', openVisit.memberId), {
    status: 'closed',
    checkOutAt: serverTimestamp(),
    lastQrCode: '',
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'attendance', openVisit.activeAttendanceId), {
    visitStatus: 'closed',
    checkOutAt: serverTimestamp(),
    checkOutDate: todayKey,
    checkOutMethod: 'manual',
    checkOutBy: actor.uid,
    checkOutByName: actorName,
  });

  batch.set(
    doc(db, 'attendanceDaily', todayKey),
    {
      periodKey: todayKey,
      totalCheckOuts: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceMonthly', monthKey),
    {
      periodKey: monthKey,
      totalCheckOuts: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'ATTENDANCE_CHECKED_OUT',
    targetUid: openVisit.memberId,
    targetLabel: openVisit.subjectName,
    details: `تسجيل انصراف يدوي عبر الاستقبال للعضو ${openVisit.subjectName}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `openVisits/${openVisit.memberId}`
  );

  let pointsAwarded: AwardAttendancePointsResult | null = null;
  if (!queuedOffline && (openVisit.subjectRole || 'trainee') === 'trainee') {
    pointsAwarded = await awardPointsForVerifiedAttendance(
      actor,
      openVisit.activeAttendanceId
    ).catch(() => null);
  }

  return { queuedOffline, pointsAwarded };
}

/**
 * Admin & Staff Void Attendance (restores deducted session, decrements attendanceCount,
 * closes /openVisits lock if still open, and updates attendance summary counters).
 */
export async function voidAttendanceRecord(
  actor: UserAccount,
  record: AttendanceRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('إلغاء سجل الحضور متاح لمدير النظام وموظف الاستقبال فقط.');
  }
  if (record.status === 'voided') {
    throw new Error('سجل الحضور ملغي بالفعل.');
  }
  const cleanReason = reason.trim();
  if (
    cleanReason.length < ATTENDANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > ATTENDANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب الإلغاء (3 أحرف على الأقل).');
  }

  const [memberSnap, subSnap, openVisitSnap] = await Promise.all([
    getDoc(doc(db, 'members', record.memberId)),
    record.subscriptionId
      ? getDoc(doc(db, 'subscriptions', record.subscriptionId))
      : Promise.resolve(null),
    getOpenVisitForMember(record.memberId),
  ]);

  const batch = writeBatch(db);
  batch.update(doc(db, 'attendance', record.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: actor.uid,
  });

  // Release openVisit lock if this voided record is the currently open visit
  if (
    openVisitSnap &&
    openVisitSnap.status === 'open' &&
    openVisitSnap.activeAttendanceId === record.id
  ) {
    batch.update(doc(db, 'openVisits', record.memberId), {
      status: 'closed',
      checkOutAt: serverTimestamp(),
      lastQrCode: '',
      updatedAt: serverTimestamp(),
    });
  }

  const todayKey = getCairoTodayKey();
  const recordMonthKey = record.checkInDate.slice(0, 7);
  let restoredRemaining: number | null = null;
  let restoredStatus: MemberSubscriptionStatus | null = null;

  if (record.sessionDeducted && subSnap && subSnap.exists()) {
    const sub = { ...(subSnap.data() as MemberSubscriptionRecord), id: subSnap.id };
    if (sub.status !== 'cancelled' && sub.type === 'sessions' && sub.usedSessions > 0) {
      const nextUsed = Math.max(0, sub.usedSessions - 1);
      restoredRemaining = Math.max(0, sub.totalSessions - nextUsed);
      restoredStatus = computeSubscriptionStatus({ ...sub, usedSessions: nextUsed }, todayKey);
      batch.update(doc(db, 'subscriptions', sub.id), {
        usedSessions: nextUsed,
        status: restoredStatus,
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (memberSnap.exists()) {
    const m = memberSnap.data() as MemberProfile;
    const memberUpdate: Record<string, unknown> = {
      attendanceCount: Math.max(0, (m.attendanceCount || 0) - 1),
      updatedAt: serverTimestamp(),
    };
    if (restoredRemaining !== null) {
      memberUpdate.remainingSessions = restoredRemaining;
    }
    if (restoredStatus !== null) {
      memberUpdate.subscriptionStatus = restoredStatus;
    }
    batch.update(doc(db, 'members', record.memberId), memberUpdate);
  }

  batch.set(
    doc(db, 'attendanceDaily', record.checkInDate),
    {
      periodKey: record.checkInDate,
      voidedCount: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'attendanceMonthly', recordMonthKey),
    {
      periodKey: recordMonthKey,
      voidedCount: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'ATTENDANCE_VOIDED',
    targetUid: record.memberId,
    targetLabel: record.memberName,
    details: `عكس حضور يوم ${record.checkInDate}${record.sessionDeducted ? ' واسترداد الحصة المخصومة' : ''} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `attendance/${record.id}`);
}

// ============================================================================
// 2b. Auto-Close Forgotten Visits & Immutable Attendance Correction Records
// ============================================================================

export async function autoCloseForgottenVisits(
  actor: UserAccount,
  settingsInput?: SystemSettings | null
): Promise<{ closedCount: number; remainingOpenCount: number }> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('إغلاق الزيارات المنسية متاح لمدير النظام وموظف الاستقبال فقط.');
  }

  const resolved = resolveSystemSettings(settingsInput);
  const autoCloseMinutes = parseAutoCloseMinutes(resolved.autoCloseVisitsTime);
  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const nowMinutes = getCairoCurrentMinutes();

  const openVisits = await listOpenVisits(actor);
  const stale = openVisits.filter((v) =>
    isOpenVisitStaleForAutoClose(v, todayKey, nowMinutes, autoCloseMinutes)
  );

  if (stale.length === 0) {
    return { closedCount: 0, remainingOpenCount: openVisits.length };
  }

  const actorName = actor.fullName || actor.username;
  const CHUNK_SIZE = 150;
  for (let i = 0; i < stale.length; i += CHUNK_SIZE) {
    const chunk = stale.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const v of chunk) {
      batch.update(doc(db, 'openVisits', v.memberId), {
        status: 'auto_closed',
        checkOutAt: serverTimestamp(),
        lastQrCode: '',
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'attendance', v.activeAttendanceId), {
        visitStatus: 'auto_closed',
        checkOutAt: serverTimestamp(),
        checkOutDate: todayKey,
        checkOutMethod: 'auto',
        checkOutBy: actor.uid,
        checkOutByName: 'إغلاق تلقائي',
      });
    }

    batch.set(
      doc(db, 'attendanceDaily', todayKey),
      {
        periodKey: todayKey,
        autoClosedCount: increment(chunk.length),
        totalCheckOuts: increment(chunk.length),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    batch.set(
      doc(db, 'attendanceMonthly', monthKey),
      {
        periodKey: monthKey,
        autoClosedCount: increment(chunk.length),
        totalCheckOuts: increment(chunk.length),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    if (i === 0) {
      batch.set(doc(collection(db, 'auditLogs')), {
        actorUid: actor.uid,
        actorName,
        actorRole: actor.role,
        action: 'ATTENDANCE_CHECKED_OUT',
        targetUid: 'auto_close',
        targetLabel: `${stale.length} زيارة منسية`,
        details: `إغلاق تلقائي لعدد ${stale.length} زيارة مفتوحة متأخرة (وقت الإغلاق المحدد: ${resolved.autoCloseVisitsTime}).`,
        createdAt: serverTimestamp(),
      });
    }

    await commitBatchWithSyncState(batch, OperationType.UPDATE, 'openVisits');
  }

  return {
    closedCount: stale.length,
    remainingOpenCount: Math.max(0, openVisits.length - stale.length),
  };
}

export interface CreateAttendanceCorrectionInput {
  record: AttendanceRecord;
  correctionType: AttendanceCorrectionType;
  reason: string;
  newSummary?: string;
}

/**
 * Appends an immutable correction record referencing an original attendance entry.
 * Never edits or deletes original check-in fields (date, hour, memberId, method, createdAt).
 */
export async function createAttendanceCorrection(
  actor: UserAccount,
  input: CreateAttendanceCorrectionInput
): Promise<{ correction: AttendanceCorrectionRecord; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تسجيل تصحيحات الحضور متاح لمدير النظام وموظف الاستقبال فقط.');
  }

  const cleanReason = input.reason.trim();
  if (
    cleanReason.length < ATTENDANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > ATTENDANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب التصحيح (3 أحرف على الأقل وبحد أقصى 300 حرف).');
  }

  const { record, correctionType } = input;
  const actorName = actor.fullName || actor.username;
  const todayKey = getCairoTodayKey();
  const recordMonthKey = record.checkInDate.slice(0, 7);

  if (correctionType === 'void_mistake' && record.status === 'voided') {
    throw new Error('سجل الحضور ملغي بالفعل؛ يمكنك اختيار نوع تصحيح «ملاحظة إدارية».');
  }

  const [memberSnap, subSnap, openVisitSnap] = await Promise.all([
    correctionType === 'void_mistake'
      ? getDoc(doc(db, 'members', record.memberId))
      : Promise.resolve(null),
    correctionType === 'void_mistake' && record.subscriptionId
      ? getDoc(doc(db, 'subscriptions', record.subscriptionId))
      : Promise.resolve(null),
    correctionType === 'void_mistake' || correctionType === 'close_open_visit'
      ? getOpenVisitForMember(record.memberId)
      : Promise.resolve(null),
  ]);

  const isTargetVisitOpen = Boolean(
    openVisitSnap &&
      openVisitSnap.status === 'open' &&
      openVisitSnap.activeAttendanceId === record.id
  );

  if (
    correctionType === 'close_open_visit' &&
    record.visitStatus !== 'open' &&
    !isTargetVisitOpen
  ) {
    throw new Error('هذه الزيارة مغلقة بالفعل ولا تحتاج إلى إغلاق متأخر.');
  }

  const batch = writeBatch(db);
  const corrRef = doc(collection(db, 'attendanceCorrections'));

  let appliedVoid = false;
  let closedOpenVisit = false;
  let previousSummary = `حالة السجل: ${record.status === 'voided' ? 'ملغي' : 'مسجّل'} • الزيارة: ${record.visitStatus === 'open' ? 'مفتوحة' : record.visitStatus === 'auto_closed' ? 'إغلاق تلقائي' : 'مغلقة'}`;
  let newSummary = (input.newSummary ?? '').trim().slice(0, 300);

  if (correctionType === 'void_mistake' && record.status === 'valid') {
    appliedVoid = true;
    batch.update(doc(db, 'attendance', record.id), {
      status: 'voided',
      voidReason: cleanReason,
      voidedAt: serverTimestamp(),
      voidedBy: actor.uid,
    });

    if (isTargetVisitOpen) {
      closedOpenVisit = true;
      batch.update(doc(db, 'openVisits', record.memberId), {
        status: 'closed',
        checkOutAt: serverTimestamp(),
        lastQrCode: '',
        updatedAt: serverTimestamp(),
      });
    }

    let restoredRemaining: number | null = null;
    let restoredStatus: MemberSubscriptionStatus | null = null;
    if (record.sessionDeducted && subSnap && subSnap.exists()) {
      const sub = { ...(subSnap.data() as MemberSubscriptionRecord), id: subSnap.id };
      if (sub.status !== 'cancelled' && sub.type === 'sessions' && sub.usedSessions > 0) {
        const nextUsed = Math.max(0, sub.usedSessions - 1);
        restoredRemaining = Math.max(0, sub.totalSessions - nextUsed);
        restoredStatus = computeSubscriptionStatus({ ...sub, usedSessions: nextUsed }, todayKey);
        batch.update(doc(db, 'subscriptions', sub.id), {
          usedSessions: nextUsed,
          status: restoredStatus,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (memberSnap && memberSnap.exists()) {
      const m = memberSnap.data() as MemberProfile;
      const memberUpdate: Record<string, unknown> = {
        attendanceCount: Math.max(0, (m.attendanceCount || 0) - 1),
        updatedAt: serverTimestamp(),
      };
      if (restoredRemaining !== null) memberUpdate.remainingSessions = restoredRemaining;
      if (restoredStatus !== null) memberUpdate.subscriptionStatus = restoredStatus;
      batch.update(doc(db, 'members', record.memberId), memberUpdate);
    }

    batch.set(
      doc(db, 'attendanceDaily', record.checkInDate),
      { periodKey: record.checkInDate, voidedCount: increment(1), updatedAt: serverTimestamp() },
      { merge: true }
    );
    batch.set(
      doc(db, 'attendanceMonthly', recordMonthKey),
      { periodKey: recordMonthKey, voidedCount: increment(1), updatedAt: serverTimestamp() },
      { merge: true }
    );

    if (!newSummary) {
      newSummary = `تم عكس السجل إلى ملغي${record.sessionDeducted ? ' واسترداد 1 حصة للعضو' : ''}`;
    }
  } else if (correctionType === 'close_open_visit') {
    closedOpenVisit = true;
    if (isTargetVisitOpen) {
      batch.update(doc(db, 'openVisits', record.memberId), {
        status: 'closed',
        checkOutAt: serverTimestamp(),
        lastQrCode: '',
        updatedAt: serverTimestamp(),
      });
    }
    if (record.visitStatus === 'open' || !record.visitStatus) {
      batch.update(doc(db, 'attendance', record.id), {
        visitStatus: 'closed',
        checkOutAt: serverTimestamp(),
        checkOutDate: todayKey,
        checkOutMethod: 'manual',
        checkOutBy: actor.uid,
        checkOutByName: actorName,
      });
    }
    batch.set(
      doc(db, 'attendanceDaily', todayKey),
      { periodKey: todayKey, totalCheckOuts: increment(1), updatedAt: serverTimestamp() },
      { merge: true }
    );
    batch.set(
      doc(db, 'attendanceMonthly', todayKey.slice(0, 7)),
      { periodKey: todayKey.slice(0, 7), totalCheckOuts: increment(1), updatedAt: serverTimestamp() },
      { merge: true }
    );
    if (!newSummary) {
      newSummary = `تم إغلاق الزيارة المفتوحة بتاريخ ${todayKey} عبر تصحيح الاستقبال`;
    }
  } else {
    if (!newSummary) {
      newSummary = ATTENDANCE_CORRECTION_TYPE_LABELS_AR[correctionType];
    }
  }

  previousSummary = previousSummary.slice(0, 300);
  newSummary = newSummary.slice(0, 300);

  const corrPayload = {
    id: corrRef.id,
    attendanceId: record.id,
    memberId: record.memberId,
    memberName: record.memberName,
    checkInDate: record.checkInDate,
    correctionType,
    previousSummary,
    newSummary,
    reason: cleanReason,
    appliedVoid,
    closedOpenVisit,
    createdBy: actor.uid,
    createdByName: actorName,
    createdAt: serverTimestamp(),
  };

  batch.set(corrRef, corrPayload);

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'ATTENDANCE_CORRECTED',
    targetUid: record.memberId,
    targetLabel: `${record.memberName} (${record.checkInDate})`,
    details: `${ATTENDANCE_CORRECTION_TYPE_LABELS_AR[correctionType]} — ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `attendanceCorrections/${corrRef.id}`
  );

  return {
    correction: {
      ...corrPayload,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function listAttendanceCorrections(
  viewer: UserAccount,
  options: { attendanceId?: string; maxItems?: number } = {}
): Promise<AttendanceCorrectionRecord[]> {
  if (viewer.role !== 'admin' && viewer.role !== 'staff') {
    return [];
  }
  const maxItems = options.maxItems ?? 120;
  try {
    const constraints: QueryConstraint[] = options.attendanceId
      ? [where('attendanceId', '==', options.attendanceId), limit(50)]
      : [orderBy('createdAt', 'desc'), limit(maxItems)];
    const snap = await getDocs(query(collection(db, 'attendanceCorrections'), ...constraints));
    return snap.docs
      .map((d) => ({
        ...(d.data() as AttendanceCorrectionRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendanceCorrections');
    throw error;
  }
}

// ============================================================================
// 3. Attendance Queries & Streak Analytics (Zero Composite Indexes!)
// ============================================================================

export type AttendanceStatusFilter =
  | 'all'
  | 'valid'
  | 'voided'
  | 'override'
  | 'open'
  | 'closed'
  | 'auto_closed'
  | 'offline';

export async function listAttendanceRecords(
  viewer: UserAccount,
  options: {
    dateKey?: string; // legacy single date filter
    dateFrom?: string;
    dateTo?: string;
    method?: 'all' | 'qr' | 'personal_qr' | 'manual';
    sportId?: string;
    coachId?: string;
    subjectRole?: 'all' | AttendanceSubjectRole;
    onlyOwnShifts?: boolean;
    statusFilter?: AttendanceStatusFilter;
    search?: string;
    maxItems?: number;
  } = {}
): Promise<{ items: AttendanceRecord[]; fromCache: boolean }> {
  const maxItems = options.maxItems ?? 150;
  const searchNorm = normalizeSearchText(options.search ?? '');
  const dateFrom = options.dateFrom ?? (options.dateKey || '');
  const dateTo = options.dateTo ?? (options.dateKey || '');

  try {
    const docMap = new Map<string, AttendanceRecord>();
    let fromCache = false;

    if (viewer.role === 'trainee' || options.onlyOwnShifts) {
      const targetEntityId = options.onlyOwnShifts ? viewer.uid : getMemberIdForUser(viewer);
      const snap = await getDocs(
        query(collection(db, 'attendance'), where('memberId', '==', targetEntityId), limit(150))
      );
      fromCache = snap.metadata.fromCache;
      snap.docs.forEach((d) => {
        docMap.set(d.id, {
          ...(d.data() as AttendanceRecord),
          id: d.id,
          pendingSync: d.metadata.hasPendingWrites,
        });
      });
    } else if (viewer.role === 'coach') {
      const coachEntityId = getCoachIdForUser(viewer);
      const [traineesSnap, ownShiftSnap] = await Promise.all([
        getDocs(query(collection(db, 'attendance'), where('assignedCoachId', '==', coachEntityId), limit(150))),
        getDocs(query(collection(db, 'attendance'), where('memberId', '==', viewer.uid), limit(100))),
      ]);
      fromCache = traineesSnap.metadata.fromCache || ownShiftSnap.metadata.fromCache;
      [...traineesSnap.docs, ...ownShiftSnap.docs].forEach((d) => {
        if (!docMap.has(d.id)) {
          docMap.set(d.id, {
            ...(d.data() as AttendanceRecord),
            id: d.id,
            pendingSync: d.metadata.hasPendingWrites,
          });
        }
      });
    } else {
      let constraints: QueryConstraint[];
      if (dateFrom && dateTo && dateFrom === dateTo) {
        constraints = [where('checkInDate', '==', dateFrom), limit(250)];
      } else if (dateFrom && dateTo) {
        constraints = [
          where('checkInDate', '>=', dateFrom),
          where('checkInDate', '<=', dateTo),
          limit(300),
        ];
      } else if (dateFrom) {
        constraints = [where('checkInDate', '>=', dateFrom), limit(300)];
      } else if (dateTo) {
        constraints = [where('checkInDate', '<=', dateTo), limit(300)];
      } else {
        constraints = [orderBy('createdAt', 'desc'), limit(250)];
      }

      const snap = await getDocs(query(collection(db, 'attendance'), ...constraints));
      fromCache = snap.metadata.fromCache;
      snap.docs.forEach((d) => {
        docMap.set(d.id, {
          ...(d.data() as AttendanceRecord),
          id: d.id,
          pendingSync: d.metadata.hasPendingWrites,
        });
      });
    }

    const items = Array.from(docMap.values())
      .filter((r) => {
        if (dateFrom && r.checkInDate < dateFrom) return false;
        if (dateTo && r.checkInDate > dateTo) return false;
        if (options.method && options.method !== 'all' && r.method !== options.method) return false;
        if (options.sportId && options.sportId !== 'all' && (r.sportId || '') !== options.sportId) {
          return false;
        }
        if (
          options.coachId &&
          options.coachId !== 'all' &&
          (r.assignedCoachId || '') !== options.coachId
        ) {
          return false;
        }
        if (options.subjectRole && options.subjectRole !== 'all') {
          const recRole = r.subjectRole || 'trainee';
          if (recRole !== options.subjectRole) return false;
        }
        if (options.statusFilter && options.statusFilter !== 'all') {
          const sf = options.statusFilter;
          if (sf === 'valid' && r.status !== 'valid') return false;
          if (sf === 'voided' && r.status !== 'voided') return false;
          if (sf === 'override' && !r.overrideExpired) return false;
          if (sf === 'open' && !(r.status === 'valid' && r.visitStatus === 'open')) return false;
          if (sf === 'closed' && r.visitStatus !== 'closed') return false;
          if (sf === 'auto_closed' && r.visitStatus !== 'auto_closed') return false;
          if (sf === 'offline' && !r.isOfflineQueued && !r.pendingSync) return false;
        }
        if (searchNorm) {
          const hay = `${normalizeSearchText(r.memberName)} ${r.memberPhone} ${normalizeSearchText(
            r.sportName || ''
          )}`;
          if (!hay.includes(searchNorm)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = a.createdAt?.toMillis() ?? 0;
        const tb = b.createdAt?.toMillis() ?? 0;
        return tb - ta;
      })
      .slice(0, maxItems);

    return { items, fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance');
    throw error;
  }
}

export function computeAttendanceStreak(records: AttendanceRecord[]): {
  currentStreakDays: number;
  thisMonthCount: number;
  totalValidCount: number;
} {
  const valid = records.filter((r) => r.status === 'valid');
  const todayKey = getCairoTodayKey();
  const currentMonth = todayKey.slice(0, 7);

  const uniqueDates = Array.from(new Set(valid.map((r) => r.checkInDate))).sort().reverse();
  const dateSet = new Set(uniqueDates);

  let streak = 0;
  let cursor = dateSet.has(todayKey) ? todayKey : addDaysToDateKey(todayKey, -1);
  while (dateSet.has(cursor)) {
    streak += 1;
    cursor = addDaysToDateKey(cursor, -1);
  }

  const thisMonthCount = valid.filter((r) => r.checkInDate.startsWith(currentMonth)).length;

  return {
    currentStreakDays: streak,
    thisMonthCount,
    totalValidCount: valid.length,
  };
}

// ============================================================================
// 4. Coach Workout Plans & Trainee Portal Loader
// ============================================================================

export async function listWorkoutPlansForViewer(
  viewer: UserAccount,
  memberIdFilter?: string
): Promise<WorkoutPlan[]> {
  try {
    let constraints: QueryConstraint[];
    if (viewer.role === 'trainee') {
      constraints = [where('memberId', '==', getMemberIdForUser(viewer)), limit(30)];
    } else if (viewer.role === 'coach') {
      constraints = [where('coachId', '==', getCoachIdForUser(viewer)), limit(100)];
    } else if (memberIdFilter) {
      constraints = [where('memberId', '==', memberIdFilter), limit(50)];
    } else {
      constraints = [orderBy('updatedAt', 'desc'), limit(100)];
    }

    const snap = await getDocs(query(collection(db, 'workoutPlans'), ...constraints));
    return snap.docs
      .map((d) => ({
        ...(d.data() as WorkoutPlan),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((p) => (!memberIdFilter || p.memberId === memberIdFilter) && p.active)
      .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'workoutPlans');
    throw error;
  }
}

export interface SaveWorkoutPlanInput {
  id?: string;
  memberId: string;
  memberName: string;
  coachId: string;
  coachName: string;
  title: string;
  goal: string;
  scheduleSummary: string;
  instructions: string;
  dietNotes?: string;
  exercises: string[];
}

export async function saveWorkoutPlan(
  actor: UserAccount,
  input: SaveWorkoutPlanInput
): Promise<{ plan: WorkoutPlan; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'coach') {
    throw new Error('إضافة وتعديل خطط التمرين متاح للمدرب المعيّن ومدير النظام فقط.');
  }

  const title = input.title.trim();
  const goal = input.goal.trim();
  const scheduleSummary = input.scheduleSummary.trim();
  const instructions = input.instructions.trim();
  const dietNotes = (input.dietNotes || '').trim();
  const exercises = input.exercises
    .map((e) => e.trim())
    .filter(Boolean)
    .slice(0, ATTENDANCE_VALIDATION_LIMITS.maxExercises);

  if (
    title.length < ATTENDANCE_VALIDATION_LIMITS.workoutTitleMin ||
    title.length > ATTENDANCE_VALIDATION_LIMITS.workoutTitleMax
  ) {
    throw new Error('يرجى إدخال عنوان واضح لخطة التمرين (من 2 إلى 120 حرفاً).');
  }
  if (instructions.length > ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax) {
    throw new Error('تعليمات التمرين طويلة جداً (الحد الأقصى 2000 حرف).');
  }
  if (dietNotes.length > ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax) {
    throw new Error('ملاحظات النظام الغذائي طويلة جداً (الحد الأقصى 2000 حرف).');
  }

  const planRef = input.id ? doc(db, 'workoutPlans', input.id) : doc(collection(db, 'workoutPlans'));
  const batch = writeBatch(db);

  if (input.id) {
    batch.update(planRef, {
      title,
      goal,
      scheduleSummary,
      instructions,
      dietNotes,
      exercises,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(planRef, {
      id: planRef.id,
      memberId: input.memberId,
      memberName: input.memberName,
      coachId: input.coachId,
      coachName: input.coachName,
      title,
      goal,
      scheduleSummary,
      instructions,
      dietNotes,
      exercises,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'WORKOUT_PLAN_SAVED',
    targetUid: input.memberId,
    targetLabel: `${input.memberName} — ${title}`,
    details: `${input.id ? 'تحديث' : 'إنشاء'} خطة تمرين "${title}" للمتدرب ${input.memberName} (${exercises.length} تمرين).`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    input.id ? OperationType.UPDATE : OperationType.CREATE,
    `workoutPlans/${planRef.id}`
  );

  return {
    plan: {
      id: planRef.id,
      memberId: input.memberId,
      memberName: input.memberName,
      coachId: input.coachId,
      coachName: input.coachName,
      title,
      goal,
      scheduleSummary,
      instructions,
      dietNotes,
      exercises,
      active: true,
      createdAt: null,
      updatedAt: null,
      createdBy: actor.uid,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export function buildWorkoutCompletionId(memberId: string, planId: string, dateKey: string): string {
  return `${memberId}_${planId}_${dateKey}`;
}

export async function listWorkoutCompletionsForDate(
  viewer: UserAccount,
  memberId: string,
  dateKey: string = getCairoTodayKey()
): Promise<Record<string, number[]>> {
  if (viewer.role === 'trainee' && getMemberIdForUser(viewer) !== memberId) {
    return {};
  }
  try {
    const snap = await getDocs(
      query(collection(db, 'workoutCompletions'), where('memberId', '==', memberId), limit(120))
    );
    const map: Record<string, number[]> = {};
    snap.docs.forEach((d) => {
      const rec = d.data() as WorkoutCompletionRecord;
      if (rec.dateKey === dateKey && Array.isArray(rec.completedIndices)) {
        map[rec.planId] = rec.completedIndices.filter((n) => Number.isInteger(n) && n >= 0 && n < 40);
      }
    });
    return map;
  } catch {
    return {};
  }
}

export async function toggleWorkoutExerciseCompletion(
  actor: UserAccount,
  input: {
    memberId: string;
    planId: string;
    dateKey: string;
    exerciseIndex: number;
    currentIndices: number[];
  }
): Promise<{ completedIndices: number[]; queuedOffline: boolean }> {
  if (getMemberIdForUser(actor) !== input.memberId) {
    throw new Error('يمكن للمتدرب فقط تعليم تمارينه اليومية.');
  }
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.dateKey)) {
    throw new Error('صيغة التاريخ غير صالحة.');
  }
  if (!Number.isInteger(input.exerciseIndex) || input.exerciseIndex < 0 || input.exerciseIndex >= 40) {
    throw new Error('رقم التمرين غير صالح.');
  }

  const nextSet = new Set(
    input.currentIndices.filter((n) => Number.isInteger(n) && n >= 0 && n < 40)
  );
  if (nextSet.has(input.exerciseIndex)) {
    nextSet.delete(input.exerciseIndex);
  } else {
    nextSet.add(input.exerciseIndex);
  }
  const completedIndices = Array.from(nextSet).sort((a, b) => a - b).slice(0, 40);

  const completionId = buildWorkoutCompletionId(input.memberId, input.planId, input.dateKey);
  const compRef = doc(db, 'workoutCompletions', completionId);
  const existingSnap = await getDoc(compRef);
  const batch = writeBatch(db);

  if (existingSnap.exists()) {
    batch.update(compRef, {
      completedIndices,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(compRef, {
      id: completionId,
      memberId: input.memberId,
      planId: input.planId,
      dateKey: input.dateKey,
      completedIndices,
      updatedAt: serverTimestamp(),
    });
  }

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    existingSnap.exists() ? OperationType.UPDATE : OperationType.CREATE,
    `workoutCompletions/${completionId}`
  );

  return { completedIndices, queuedOffline };
}

export interface TraineePortalSnapshot {
  member: MemberProfile | null;
  activeSubscription: MemberSubscriptionRecord | null;
  allSubscriptions: MemberSubscriptionRecord[];
  openVisit: OpenVisitRecord | null;
  liveStatus: MemberSubscriptionStatus;
  recentPayments: PaymentRecord[];
  installments: InstallmentRecord[];
  upcomingBookings: ClassBooking[];
  todayClasses: GymClass[];
  sports: SportActivity[];
  measurements: BodyMeasurement[];
  attendanceHistory: AttendanceRecord[];
  streak: { currentStreakDays: number; thisMonthCount: number; totalValidCount: number };
  workoutPlans: WorkoutPlan[];
  todayCompletions: Record<string, number[]>;
  checkedInToday: boolean;
}

export async function loadTraineePortalData(
  trainee: UserAccount
): Promise<TraineePortalSnapshot> {
  const { todayKey, dayOfWeek } = getCairoNowParts();
  const memberId = getMemberIdForUser(trainee);

  const [
    memberSnap,
    openVisit,
    allSubscriptions,
    paymentsSnap,
    installments,
    bookingsSnap,
    allClasses,
    sports,
    measurements,
    attendanceRes,
    plans,
    todayCompletions,
  ] = await Promise.all([
    getDoc(doc(db, 'members', memberId)),
    getOpenVisitForMember(memberId),
    listMemberSubscriptionsReadOnly(trainee, memberId).catch(() => [] as MemberSubscriptionRecord[]),
    getDocs(query(collection(db, 'payments'), where('memberId', '==', memberId), limit(40))),
    listMemberInstallmentsReadOnly(trainee, memberId).catch(() => [] as InstallmentRecord[]),
    getDocs(query(collection(db, 'bookings'), where('memberId', '==', memberId), limit(40))),
    listWeeklyClasses(trainee, false).catch(() => [] as GymClass[]),
    listSportsForSelection(trainee, true).catch(() => [] as SportActivity[]),
    listMemberMeasurements(memberId).catch(() => [] as BodyMeasurement[]),
    listAttendanceRecords(trainee, { maxItems: 150 }),
    listWorkoutPlansForViewer(trainee),
    listWorkoutCompletionsForDate(trainee, memberId, todayKey),
  ]);

  const member = memberSnap.exists()
    ? ({ ...(memberSnap.data() as MemberProfile), id: memberSnap.id } as MemberProfile)
    : null;

  let activeSubscription: MemberSubscriptionRecord | null = null;
  if (member?.activeSubscriptionId) {
    activeSubscription =
      allSubscriptions.find((s) => s.id === member.activeSubscriptionId) ?? null;
    if (!activeSubscription) {
      try {
        const subSnap = await getDoc(doc(db, 'subscriptions', member.activeSubscriptionId));
        if (subSnap.exists()) {
          activeSubscription = {
            ...(subSnap.data() as MemberSubscriptionRecord),
            id: subSnap.id,
          };
        }
      } catch {
        activeSubscription = null;
      }
    }
  } else if (allSubscriptions.length > 0) {
    activeSubscription =
      allSubscriptions.find((s) => s.status === 'active' || s.status === 'expiring') ??
      allSubscriptions[0];
  }

  const liveStatus: MemberSubscriptionStatus = activeSubscription
    ? computeSubscriptionStatus(activeSubscription, todayKey)
    : member?.subscriptionStatus ?? 'none';

  const recentPayments: PaymentRecord[] = paymentsSnap.docs
    .map((d) => ({
      ...(d.data() as PaymentRecord),
      id: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }))
    .sort((a, b) => {
      const dateCmp = b.paymentDate.localeCompare(a.paymentDate);
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0);
    });

  const upcomingBookings: ClassBooking[] = bookingsSnap.docs
    .map((d) => ({
      ...(d.data() as ClassBooking),
      id: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }))
    .filter((b) => b.status !== 'cancelled' && b.sessionDate >= todayKey)
    .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))
    .slice(0, 12);

  const todayClasses: GymClass[] = allClasses
    .filter((c) => c.active && c.dayOfWeek === dayOfWeek)
    .sort((a, b) => a.startMinutes - b.startMinutes);

  const streak = computeAttendanceStreak(attendanceRes.items);
  const checkedInToday = attendanceRes.items.some(
    (r) => r.status === 'valid' && r.checkInDate === todayKey
  );

  return {
    member,
    activeSubscription,
    allSubscriptions,
    openVisit,
    liveStatus,
    recentPayments,
    installments,
    upcomingBookings,
    todayClasses,
    sports,
    measurements,
    attendanceHistory: attendanceRes.items,
    streak,
    workoutPlans: plans,
    todayCompletions,
    checkedInToday,
  };
}

// ============================================================================
// 5. Coach Shift Attendance + Held Scheduled Classes -> Payroll Feed
// ============================================================================

/**
 * Returns Cairo weekday index (0 = Saturday .. 6 = Friday) for a YYYY-MM-DD dateKey.
 */
export function getCairoDayOfWeekForDateKey(dateKey: string): number {
  const parts = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return getCairoNowParts().dayOfWeek;
  }
  const [y, m, d] = parts;
  const utcDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0=Sun..6=Sat
  return (utcDay + 1) % 7; // 0=Sat..6=Fri
}

export function buildAttendanceDeliveredClassId(
  sessionDate: string,
  classId: string,
  coachId: string
): string {
  return `${sessionDate}_${classId}_${coachId}`;
}

export interface CoachScheduledClassFeedItem {
  gymClass: GymClass;
  sessionDate: string;
  deliveredRecord: DeliveredClassRecord | null;
  canConfirm: boolean;
  statusLabelAr: string;
}

export interface CoachDayClassFeed {
  dateKey: string;
  validShiftRecord: AttendanceRecord | null;
  items: CoachScheduledClassFeedItem[];
}

export async function listCoachDayClassFeed(
  actor: UserAccount,
  dateKey: string = getCairoTodayKey()
): Promise<CoachDayClassFeed> {
  if (actor.role !== 'coach' && actor.role !== 'admin') {
    return { dateKey, validShiftRecord: null, items: [] };
  }

  const targetCoachId = actor.role === 'coach' ? getCoachIdForUser(actor) : actor.uid;
  const targetDayOfWeek = getCairoDayOfWeekForDateKey(dateKey);

  try {
    const [allClasses, attSnap, deliveredSnap] = await Promise.all([
      listWeeklyClasses(actor, false),
      getDocs(query(collection(db, 'attendance'), where('memberId', '==', actor.uid), limit(60))),
      getDocs(query(collection(db, 'deliveredClasses'), where('coachId', '==', targetCoachId), limit(100))),
    ]);

    const shiftRecords = attSnap.docs
      .map((d) => ({ ...(d.data() as AttendanceRecord), id: d.id }))
      .filter(
        (r) =>
          r.status === 'valid' &&
          r.checkInDate === dateKey &&
          r.subjectRole === 'coach'
      )
      .sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0));

    const validShiftRecord = shiftRecords[0] ?? null;

    const deliveredByClassId = new Map<string, DeliveredClassRecord>();
    deliveredSnap.docs.forEach((d) => {
      const rec = { ...(d.data() as DeliveredClassRecord), id: d.id };
      if (rec.sessionDate === dateKey && rec.classId) {
        deliveredByClassId.set(rec.classId, rec);
      }
    });

    const dayClasses = allClasses.filter(
      (c) => c.active && c.coachId === targetCoachId && c.dayOfWeek === targetDayOfWeek
    );

    const items: CoachScheduledClassFeedItem[] = dayClasses.map((gymClass) => {
      const deliveredRecord = deliveredByClassId.get(gymClass.id) ?? null;
      if (deliveredRecord) {
        return {
          gymClass,
          sessionDate: dateKey,
          deliveredRecord,
          canConfirm: false,
          statusLabelAr:
            deliveredRecord.status === 'voided'
              ? 'ملغاة إدارياً'
              : 'معتمدة في عمولات الرواتب ✓',
        };
      }
      if (!validShiftRecord) {
        return {
          gymClass,
          sessionDate: dateKey,
          deliveredRecord: null,
          canConfirm: false,
          statusLabelAr: 'يلزم تسجيل حضور الوردية أولاً',
        };
      }
      return {
        gymClass,
        sessionDate: dateKey,
        deliveredRecord: null,
        canConfirm: true,
        statusLabelAr: 'جاهزة للتوثيق في الرواتب',
      };
    });

    return { dateKey, validShiftRecord, items };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'deliveredClasses');
    throw error;
  }
}

export async function confirmAttendanceDeliveredClass(
  actor: UserAccount,
  input: {
    coachId: string;
    coachName: string;
    gymClass: GymClass;
    sessionDate: string;
    attendanceRecord: AttendanceRecord;
    notes?: string;
  }
): Promise<{ record: DeliveredClassRecord; queuedOffline: boolean }> {
  const actorCoachId = actor.role === 'coach' ? getCoachIdForUser(actor) : '';
  if (
    actor.role !== 'admin' &&
    actor.role !== 'staff' &&
    !(actor.role === 'coach' && (actor.uid === input.coachId || actorCoachId === input.coachId))
  ) {
    throw new Error('لا تملك صلاحية توثيق هذه الحصة.');
  }

  const { coachId, coachName, gymClass, sessionDate, attendanceRecord } = input;
  if (
    attendanceRecord.status !== 'valid' ||
    (attendanceRecord.memberId !== coachId && attendanceRecord.memberId !== actor.uid) ||
    attendanceRecord.checkInDate !== sessionDate ||
    attendanceRecord.subjectRole !== 'coach'
  ) {
    throw new Error('يجب وجود تسجيل حضور وردية صالح للمدرب في نفس تاريخ الحصة.');
  }
  if (gymClass.coachId !== coachId) {
    throw new Error('هذه الحصة غير مسندة لهذا المدرب.');
  }

  const deterministicId = buildAttendanceDeliveredClassId(sessionDate, gymClass.id, coachId);
  const existingSnap = await getDoc(doc(db, 'deliveredClasses', deterministicId));
  if (existingSnap.exists()) {
    throw new Error('تم توثيق تنفيذ هذه الحصة مسبقاً لهذا التاريخ.');
  }

  const cleanNotes =
    (input.notes || '').trim().slice(0, 300) || 'توثيق من حضور المدرب وتنفيذ الحصة';
  const monthKey = sessionDate.slice(0, 7);
  const actorName = actor.fullName || actor.username;

  const payload = {
    id: deterministicId,
    coachId,
    coachName,
    classId: gymClass.id,
    classTitle: gymClass.title,
    sessionDate,
    monthKey,
    sessionsCount: 1,
    source: 'attendance' as const,
    attendanceId: attendanceRecord.id,
    notes: cleanNotes,
    status: 'completed' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    createdAt: serverTimestamp(),
    createdBy: actor.uid,
    createdByName: actorName,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'deliveredClasses', deterministicId), payload);

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'CLASS_DELIVERED_LOGGED',
    targetUid: coachId,
    targetLabel: `${coachName} — ${gymClass.title}`,
    details: `توثيق حصة منفّذة من الحضور بتاريخ ${sessionDate} (سجل حضور #${attendanceRecord.id}).`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `deliveredClasses/${deterministicId}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

