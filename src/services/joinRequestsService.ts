import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type DocumentSnapshot,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/firestore';
import { hasPermission } from '../config/permissions';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  SYSTEM_SETTINGS_DEFAULTS,
  type PublicGymProfile,
  type UserAccount,
} from '../types/auth';
import {
  JOIN_REQUEST_GOAL_LABELS_AR,
  JOIN_REQUEST_TIME_LABELS_AR,
  JOIN_REQUEST_VALIDATION_LIMITS,
  type JoinRequestAgeGroup,
  type JoinRequestGender,
  type JoinRequestGoal,
  type JoinRequestPreferredTime,
  type JoinRequestRecord,
  type JoinRequestStatus,
  type SportActivity,
} from '../types/gym';
import {
  getCairoTodayKey,
  hashPhoneLookup,
  isValidEgyptianPhone,
  normalizeEgyptianPhone,
  normalizeSearchText,
  parseLocalizedInt,
} from '../utils/validation';

const COOLDOWN_STORAGE_KEY = 'lsg_join_cooldown_v1';

const VALID_GOALS = new Set<JoinRequestGoal>([
  'weight_loss',
  'muscle_gain',
  'fitness',
  'rehab',
  'other',
]);

const VALID_TIMES = new Set<JoinRequestPreferredTime>([
  'morning',
  'afternoon',
  'evening',
]);

const VALID_GENDERS = new Set<JoinRequestGender>(['', 'male', 'female']);

const VALID_AGE_GROUPS = new Set<JoinRequestAgeGroup>([
  '',
  'under_18',
  '18_24',
  '25_34',
  '35_44',
  '45_plus',
]);

export type PublicSportOption = Pick<
  SportActivity,
  'id' | 'name' | 'color' | 'icon' | 'description'
>;

export interface PublicJoinConfig {
  profile: PublicGymProfile;
  sports: PublicSportOption[];
  fromCache: boolean;
}

export interface SubmitJoinRequestInput {
  fullName: string;
  phone: string;
  ageGroup: JoinRequestAgeGroup;
  birthYearRaw: string;
  gender: JoinRequestGender;
  goal: JoinRequestGoal;
  selectedSports: { id: string; name: string }[];
  preferredTime: JoinRequestPreferredTime;
  notes: string;
  consentGiven: boolean;
  honeypot: string;
  fillDurationMs: number;
}

export interface SubmitJoinRequestResult {
  status: 'created' | 'duplicate_pending' | 'cooldown_duplicate';
  requestId?: string;
  submittedDate: string;
  normalizedPhone: string;
}

function buildFallbackPublicProfile(): PublicGymProfile {
  return {
    gymName: 'LIFE STYLE GYM',
    gymNameEn: 'LIFE STYLE GYM',
    phone: '',
    address: '',
    workingHours: '',
    joinFormEnabled: SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled,
    joinFormWelcomeText: SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText,
    updatedAt: null,
  };
}

function readDailyCooldownMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(COOLDOWN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

function saveDailyCooldownEntry(phoneKey: string, dateKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readDailyCooldownMap();
    const pruned: Record<string, string> = {};
    for (const [key, val] of Object.entries(existing)) {
      if (val === dateKey) {
        pruned[key] = val;
      }
    }
    pruned[phoneKey] = dateKey;
    window.localStorage.setItem(COOLDOWN_STORAGE_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore private-mode / storage quota errors gracefully
  }
}

export async function getPublicGymProfile(): Promise<PublicGymProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'system', 'publicProfile'));
    if (!snap.exists()) return null;
    const raw = snap.data() as Partial<PublicGymProfile>;
    const fallback = buildFallbackPublicProfile();
    return {
      gymName: raw.gymName || fallback.gymName,
      gymNameEn: raw.gymNameEn || fallback.gymNameEn,
      phone: raw.phone || '',
      address: raw.address || '',
      workingHours: raw.workingHours || '',
      joinFormEnabled:
        typeof raw.joinFormEnabled === 'boolean' ? raw.joinFormEnabled : fallback.joinFormEnabled,
      joinFormWelcomeText:
        raw.joinFormWelcomeText !== undefined && raw.joinFormWelcomeText !== ''
          ? raw.joinFormWelcomeText
          : fallback.joinFormWelcomeText,
      updatedAt: raw.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}

export async function getPublicJoinConfig(): Promise<PublicJoinConfig> {
  const [profileRes, sportsRes] = await Promise.allSettled([
    getPublicGymProfile(),
    getDocs(query(collection(db, 'sports'), where('active', '==', true), limit(50))),
  ]);

  const profile =
    profileRes.status === 'fulfilled' && profileRes.value
      ? profileRes.value
      : buildFallbackPublicProfile();

  let sports: PublicSportOption[] = [];
  let fromCache = false;
  if (sportsRes.status === 'fulfilled') {
    fromCache = sportsRes.value.metadata.fromCache;
    sports = sportsRes.value.docs
      .map((d) => {
        const data = d.data() as SportActivity;
        return {
          id: data.id || d.id,
          name: data.name,
          color: data.color || '#C9A84C',
          icon: data.icon || 'dumbbell',
          description: data.description || '',
        };
      })
      .filter((s) => Boolean(s.id && s.name));
    sports.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }

  return {
    profile,
    sports,
    fromCache,
  };
}

export async function submitPublicJoinRequest(
  input: SubmitJoinRequestInput
): Promise<SubmitJoinRequestResult> {
  // 1. Anti-bot checks (honeypot & minimum fill duration)
  if ((input.honeypot || '').trim().length > 0) {
    throw new Error('تعذر التحقق من صحة الطلب. يرجى تحديث الصفحة والمحاولة مرة أخرى.');
  }
  if (
    !Number.isFinite(input.fillDurationMs) ||
    input.fillDurationMs < JOIN_REQUEST_VALIDATION_LIMITS.minFillTimeMs
  ) {
    throw new Error('يرجى التمهل قليلاً ومراجعة بياناتك قبل إرسال الطلب.');
  }

  // 2. Strict field sanitization & validation synchronized with firestore.rules
  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  if (
    fullName.length < JOIN_REQUEST_VALIDATION_LIMITS.minNameLength ||
    fullName.length > JOIN_REQUEST_VALIDATION_LIMITS.maxNameLength ||
    fullNameLower.length < JOIN_REQUEST_VALIDATION_LIMITS.minNameLength ||
    fullNameLower.length > 120
  ) {
    throw new Error('يرجى إدخال الاسم الكامل بشكل صحيح (من حرفين إلى 100 حرف).');
  }

  const normalizedPhone = normalizeEgyptianPhone(input.phone);
  if (!isValidEgyptianPhone(normalizedPhone)) {
    throw new Error(
      'يرجى إدخال رقم موبايل مصري صحيح مكوّن من 11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015.'
    );
  }

  if (!VALID_AGE_GROUPS.has(input.ageGroup)) {
    throw new Error('الفئة العمرية المختارة غير صالحة.');
  }

  let birthYear = 0;
  const trimmedYear = input.birthYearRaw.trim();
  if (trimmedYear !== '') {
    const parsedYear = parseLocalizedInt(trimmedYear);
    if (
      !Number.isInteger(parsedYear) ||
      parsedYear < JOIN_REQUEST_VALIDATION_LIMITS.minBirthYear ||
      parsedYear > JOIN_REQUEST_VALIDATION_LIMITS.maxBirthYear
    ) {
      throw new Error(
        `سنة الميلاد يجب أن تكون رقماً صحيحاً بين ${JOIN_REQUEST_VALIDATION_LIMITS.minBirthYear} و${JOIN_REQUEST_VALIDATION_LIMITS.maxBirthYear}.`
      );
    }
    birthYear = parsedYear;
  }

  if (!VALID_GENDERS.has(input.gender)) {
    throw new Error('القيمة المختارة للنوع غير صالحة.');
  }

  if (!VALID_GOALS.has(input.goal)) {
    throw new Error('يرجى اختيار الهدف الرياضي الأساسي.');
  }

  if (!VALID_TIMES.has(input.preferredTime)) {
    throw new Error('يرجى اختيار الوقت المفضل للتمرين.');
  }

  const notes = input.notes.trim();
  if (notes.length > JOIN_REQUEST_VALIDATION_LIMITS.maxNotesLength) {
    throw new Error(
      `الملاحظات الإضافية يجب ألا تتجاوز ${JOIN_REQUEST_VALIDATION_LIMITS.maxNotesLength} حرفاً.`
    );
  }

  if (input.consentGiven !== true) {
    throw new Error('يجب الموافقة على التواصل معك وحفظ بياناتك للمتابعة.');
  }

  const dedupedSportsMap = new Map<string, string>();
  for (const sport of input.selectedSports) {
    const cleanId = sport.id.trim();
    const cleanName = sport.name.trim().slice(0, 80);
    if (cleanId && cleanName && /^[A-Za-z0-9_-]{1,128}$/.test(cleanId)) {
      dedupedSportsMap.set(cleanId, cleanName);
    }
    if (dedupedSportsMap.size >= JOIN_REQUEST_VALIDATION_LIMITS.maxSportsSelected) {
      break;
    }
  }
  const preferredSportIds = Array.from(dedupedSportsMap.keys());
  const preferredSportNames = Array.from(dedupedSportsMap.values());

  // 3. Offline guard for unauthenticated lead submission
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'أنت غير متصل بالإنترنت حالياً. يرجى الاتصال بالإنترنت لإرسال الطلب، أو التواصل معنا مباشرة عبر الهاتف أو واتساب.'
    );
  }

  // 4. Deterministic phone-hash ID + local daily cooldown guard
  const phoneHash = await hashPhoneLookup(normalizedPhone);
  const requestId = `lead_${phoneHash.slice(0, 32)}`;
  const submittedDate = getCairoTodayKey();
  const cooldownKey = phoneHash.slice(0, 16);

  const cooldownMap = readDailyCooldownMap();
  if (cooldownMap[cooldownKey] === submittedDate) {
    return {
      status: 'cooldown_duplicate',
      submittedDate,
      normalizedPhone,
    };
  }

  // 5. Strict 31-key payload matching firestore.rules `isValidJoinRequest`
  const now = serverTimestamp();
  const payload = {
    id: requestId,
    phoneHash,
    fullName,
    fullNameLower,
    phone: normalizedPhone,
    ageGroup: input.ageGroup,
    birthYear,
    gender: input.gender,
    goal: input.goal,
    preferredSportIds,
    preferredSportNames,
    preferredTime: input.preferredTime,
    notes,
    consentGiven: true,
    consentTimestamp: now,
    source: 'public_join_form' as const,
    submittedDate,
    status: 'new' as const,
    assignedStaffUid: '',
    assignedStaffName: '',
    staffNotes: '',
    statusReason: '',
    convertedMemberId: '',
    convertedAt: null,
    flaggedForDeletion: false,
    flaggedReason: '',
    archivedAt: null,
    archivedBy: '',
    createdAt: now,
    updatedAt: now,
    updatedBy: '',
  };

  try {
    await setDoc(doc(db, 'joinRequests', requestId), payload);
    saveDailyCooldownEntry(cooldownKey, submittedDate);
    return {
      status: 'created',
      requestId,
      submittedDate,
      normalizedPhone,
    };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const msg = err instanceof Error ? err.message : String(err);

    if (
      code === 'permission-denied' ||
      code === 'already-exists' ||
      msg.includes('PERMISSION_DENIED') ||
      msg.includes('Missing or insufficient permissions')
    ) {
      // Check whether the form was disabled by Admin vs duplicate deterministic document ID
      const latestProfile = await getPublicGymProfile();
      if (latestProfile && latestProfile.joinFormEnabled === false) {
        throw new Error(
          'تم إيقاف استقبال طلبات الانضمام عبر النموذج مؤقتاً من قِبل الإدارة. يمكنك التواصل معنا مباشرة.'
        );
      }

      // NEVER reveal whether this phone belongs to an existing member
      saveDailyCooldownEntry(cooldownKey, submittedDate);
      return {
        status: 'duplicate_pending',
        submittedDate,
        normalizedPhone,
      };
    }

    if (code === 'unavailable' || msg.includes('offline') || msg.includes('network')) {
      throw new Error(
        'تعذر الاتصال بالخادم حالياً. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى.'
      );
    }

    throw new Error('حدث خطأ غير متوقع أثناء إرسال الطلب. يرجى المحاولة مرة أخرى.');
  }
}

// ============================================================================
// Admin & Staff Lead Management Operations
// ============================================================================

export type JoinRequestStatusFilter = 'all' | 'flagged' | JoinRequestStatus;

export interface PaginatedJoinRequestsResult {
  items: JoinRequestRecord[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export interface JoinRequestStatusCounts {
  all: number;
  new: number;
  contacted: number;
  converted: number;
  rejected: number;
  archived: number;
  flagged: number;
}

function assertAdminOrStaff(actor: UserAccount): 'admin' | 'staff' {
  if (!actor.active) {
    throw new Error('حسابك غير مفعّل.');
  }
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('طلبات الانضمام متاحة لإدارة النادي وموظفي الاستقبال فقط.');
  }
  return actor.role;
}

function mapJoinRequestDoc(snap: DocumentSnapshot): JoinRequestRecord {
  const data = snap.data() as Omit<JoinRequestRecord, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

export function interpolateJoinReplyTemplate(
  template: string,
  req: JoinRequestRecord,
  gymName: string
): string {
  const base =
    template.trim() || SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateJoinReply;
  return base
    .replace(/\{name\}/g, req.fullName)
    .replace(/\{gym_name\}/g, gymName || 'LIFE STYLE GYM')
    .replace(/\{goal\}/g, JOIN_REQUEST_GOAL_LABELS_AR[req.goal] || req.goal)
    .replace(/\{time\}/g, JOIN_REQUEST_TIME_LABELS_AR[req.preferredTime] || req.preferredTime)
    .replace(/\{phone\}/g, req.phone);
}

/**
 * Returns the exact server count of unread/new join requests via getCountFromServer (1 aggregate read).
 */
export async function getNewJoinRequestsCount(viewer: UserAccount): Promise<number> {
  if (!viewer.active || (viewer.role !== 'admin' && viewer.role !== 'staff')) {
    return 0;
  }
  try {
    const snap = await getCountFromServer(
      query(collection(db, 'joinRequests'), where('status', '==', 'new'))
    );
    return snap.data().count;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'joinRequests');
  }
}

/**
 * Real-time listener for the count of unread ('new') join requests (Admin & Staff only).
 */
export function subscribeNewJoinRequestsCount(
  viewer: UserAccount,
  onCount: (count: number) => void
): Unsubscribe {
  if (!viewer.active || viewer.archived === true || !hasPermission(viewer, 'joinRequests.manage')) {
    onCount(0);
    return () => undefined;
  }

  const q = query(
    collection(db, 'joinRequests'),
    where('status', '==', 'new'),
    limit(100)
  );

  return onSnapshot(
    q,
    (snap) => {
      if (snap.size < 100) {
        onCount(snap.size);
        return;
      }
      void getCountFromServer(
        query(collection(db, 'joinRequests'), where('status', '==', 'new'))
      )
        .then((agg) => onCount(agg.data().count))
        .catch(() => onCount(snap.size));
    },
    () => {
      onCount(0);
    }
  );
}

/**
 * Fetches status breakdown counts for filter badges using aggregate queries (Admin & Staff only).
 */
export async function getJoinRequestsStatusCounts(
  viewer: UserAccount
): Promise<JoinRequestStatusCounts> {
  assertAdminOrStaff(viewer);
  const statuses: JoinRequestStatus[] = [
    'new',
    'contacted',
    'converted',
    'rejected',
    'archived',
  ];
  try {
    const [statusCounts, flaggedSnap] = await Promise.all([
      Promise.all(
        statuses.map(async (st) => {
          const snap = await getCountFromServer(
            query(collection(db, 'joinRequests'), where('status', '==', st))
          );
          return snap.data().count;
        })
      ),
      getCountFromServer(
        query(collection(db, 'joinRequests'), where('flaggedForDeletion', '==', true))
      ),
    ]);
    const result: JoinRequestStatusCounts = {
      new: statusCounts[0],
      contacted: statusCounts[1],
      converted: statusCounts[2],
      rejected: statusCounts[3],
      archived: statusCounts[4],
      all: statusCounts.reduce((sum, n) => sum + n, 0),
      flagged: flaggedSnap.data().count,
    };
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'joinRequests');
  }
}

export async function listJoinRequestsPaginated(
  viewer: UserAccount,
  options: {
    statusFilter?: JoinRequestStatusFilter;
    pageSize?: number;
    cursor?: DocumentSnapshot | null;
  } = {}
): Promise<PaginatedJoinRequestsResult> {
  assertAdminOrStaff(viewer);
  const pageSize = options.pageSize ?? 20;
  const statusFilter = options.statusFilter ?? 'all';
  const constraints: QueryConstraint[] = [];

  if (statusFilter === 'flagged') {
    constraints.push(where('flaggedForDeletion', '==', true));
  } else if (statusFilter !== 'all') {
    constraints.push(where('status', '==', statusFilter));
  } else {
    constraints.push(orderBy('createdAt', 'desc'));
  }

  if (options.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'joinRequests'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map(mapJoinRequestDoc);
    if (statusFilter !== 'all') {
      items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    }
    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((i) => i.pendingSync),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'joinRequests');
  }
}

export async function searchJoinRequestsGlobal(
  viewer: UserAccount,
  rawQuery: string,
  statusFilter: JoinRequestStatusFilter = 'all'
): Promise<JoinRequestRecord[]> {
  assertAdminOrStaff(viewer);
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const normText = normalizeSearchText(trimmed);
  const normPhone = normalizeEgyptianPhone(trimmed);
  const isDigits = /^[0-9]+$/.test(normPhone) && normPhone.length >= 3;
  const ref = collection(db, 'joinRequests');

  const matchesStatus = (item: JoinRequestRecord) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'flagged') return item.flaggedForDeletion;
    return item.status === statusFilter;
  };

  try {
    const queries: Promise<JoinRequestRecord[]>[] = [];

    if (normText.length >= 2) {
      queries.push(
        getDocs(
          query(
            ref,
            where('fullNameLower', '>=', normText),
            where('fullNameLower', '<=', `${normText}\uf8ff`),
            limit(25)
          )
        ).then((s) => s.docs.map(mapJoinRequestDoc))
      );
    }

    if (isDigits) {
      queries.push(
        getDocs(
          query(
            ref,
            where('phone', '>=', normPhone),
            where('phone', '<=', `${normPhone}\uf8ff`),
            limit(25)
          )
        ).then((s) => s.docs.map(mapJoinRequestDoc))
      );
    }

    const directBatches = await Promise.all(queries);
    const map = new Map<string, JoinRequestRecord>();
    for (const batch of directBatches) {
      for (const item of batch) {
        if (matchesStatus(item)) {
          map.set(item.id, item);
        }
      }
    }
    if (map.size > 0) {
      return Array.from(map.values()).sort(
        (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
      );
    }

    // Bounded substring scan fallback across up to 200 records
    const baseConstraints: QueryConstraint[] =
      statusFilter === 'flagged'
        ? [where('flaggedForDeletion', '==', true)]
        : statusFilter !== 'all'
          ? [where('status', '==', statusFilter)]
          : [orderBy('createdAt', 'desc')];

    const results: JoinRequestRecord[] = [];
    let scanCursor: DocumentSnapshot | null = null;
    for (let page = 0; page < 4; page++) {
      const pageConstraints = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(ref, ...pageConstraints));
      for (const docSnap of snap.docs) {
        const item = mapJoinRequestDoc(docSnap);
        const hay = `${item.fullNameLower} ${item.phone} ${normalizeSearchText(
          item.notes
        )} ${item.preferredSportNames.map(normalizeSearchText).join(' ')} ${normalizeSearchText(
          item.assignedStaffName
        )}`;
        if (matchesStatus(item) && (hay.includes(normText) || (isDigits && item.phone.includes(normPhone)))) {
          results.push(item);
        }
      }
      if (snap.docs.length < 50 || results.length >= 40) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }

    results.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'joinRequests');
  }
}

export async function listAssignableStaffForLeads(
  viewer: UserAccount
): Promise<Pick<UserAccount, 'uid' | 'fullName' | 'role'>[]> {
  const role = assertAdminOrStaff(viewer);
  try {
    // Honor firestore.rules on /users: staff can read staff/coach/trainee, NOT admin accounts
    const q =
      role === 'admin'
        ? query(collection(db, 'users'), where('role', 'in', ['admin', 'staff']), limit(50))
        : query(collection(db, 'users'), where('role', '==', 'staff'), limit(50));

    const snap = await getDocs(q);
    const items = snap.docs
      .map((d) => d.data() as UserAccount)
      .filter((u) => u.active)
      .map((u) => ({
        uid: u.uid,
        fullName: u.fullName,
        role: u.role,
      }));
    items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export interface UpdateJoinRequestInput {
  status: Exclude<JoinRequestStatus, 'converted'>;
  assignedStaffUid: string;
  assignedStaffName: string;
  staffNotes: string;
  statusReason: string;
}

export async function updateJoinRequestAsStaff(
  actor: UserAccount,
  existing: JoinRequestRecord,
  input: UpdateJoinRequestInput
): Promise<{ queuedOffline: boolean }> {
  const role = assertAdminOrStaff(actor);

  if (existing.status === 'archived') {
    throw new Error('هذا الطلب مؤرشف بالفعل ولا يمكن تعديل حالته.');
  }
  if (existing.status === 'converted') {
    throw new Error('تم تحويل هذا الطلب إلى عضو بالفعل.');
  }

  const staffNotes = input.staffNotes.trim();
  const statusReason = input.statusReason.trim();
  const assignedStaffUid = input.assignedStaffUid.trim();
  const assignedStaffName = assignedStaffUid ? input.assignedStaffName.trim() : '';

  if (staffNotes.length > JOIN_REQUEST_VALIDATION_LIMITS.maxStaffNotesLength) {
    throw new Error(
      `ملاحظات الموظف يجب ألا تتجاوز ${JOIN_REQUEST_VALIDATION_LIMITS.maxStaffNotesLength} حرفاً.`
    );
  }
  if (statusReason.length > JOIN_REQUEST_VALIDATION_LIMITS.maxStatusReasonLength) {
    throw new Error(
      `سبب الحالة يجب ألا يتجاوز ${JOIN_REQUEST_VALIDATION_LIMITS.maxStatusReasonLength} حرفاً.`
    );
  }

  if (input.status === 'rejected' && statusReason.length < 3) {
    throw new Error('يرجى كتابة سبب واضح عند رفض أو اعتذار الطلب (3 أحرف على الأقل).');
  }
  if (input.status === 'archived') {
    if (role !== 'admin') {
      throw new Error('أرشفة طلبات الانضمام متاحة لمدير النظام فقط.');
    }
    if (statusReason.length < 3) {
      throw new Error('يرجى كتابة سبب الأرشفة (3 أحرف على الأقل).');
    }
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);
  const reqRef = doc(db, 'joinRequests', existing.id);

  const updatePayload: Record<string, unknown> = {
    status: input.status,
    assignedStaffUid,
    assignedStaffName,
    staffNotes,
    statusReason,
    updatedAt: now,
    updatedBy: actor.uid,
  };

  if (input.status === 'archived') {
    updatePayload.archivedAt = now;
    updatePayload.archivedBy = actor.uid;
  }

  batch.update(reqRef, updatePayload);

  const isArchiving = input.status === 'archived';
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: role,
    action: isArchiving ? 'JOIN_REQUEST_ARCHIVED' : 'JOIN_REQUEST_UPDATED',
    targetUid: existing.id,
    targetLabel: `${existing.fullName} (${existing.phone})`,
    details: isArchiving
      ? `تمت أرشفة طلب الانضمام بسبب: ${statusReason}`
      : `تحديث حالة طلب الانضمام إلى (${input.status})${
          assignedStaffName ? ` · المسؤول: ${assignedStaffName}` : ''
        }${statusReason ? ` · السبب: ${statusReason}` : ''}.`,
    createdAt: now,
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `joinRequests/${existing.id}`);
}

/**
 * Links a Join Request to a newly created (or linked) Member profile and logs JOIN_REQUEST_CONVERTED.
 */
export async function markJoinRequestConverted(
  actor: UserAccount,
  existing: JoinRequestRecord,
  memberId: string
): Promise<{ queuedOffline: boolean }> {
  const role = assertAdminOrStaff(actor);
  const cleanMemberId = memberId.trim();
  if (!cleanMemberId || !/^[A-Za-z0-9_-]{1,128}$/.test(cleanMemberId)) {
    throw new Error('معرّف العضو الناتج غير صالح لربط الطلب.');
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);
  const reqRef = doc(db, 'joinRequests', existing.id);

  const assignedStaffUid = existing.assignedStaffUid || actor.uid;
  const assignedStaffName = existing.assignedStaffUid
    ? existing.assignedStaffName
    : actor.fullName;

  batch.update(reqRef, {
    status: 'converted',
    assignedStaffUid,
    assignedStaffName,
    statusReason: existing.statusReason || 'تم تحويل الطلب إلى عضو رسمي',
    convertedMemberId: cleanMemberId,
    convertedAt: now,
    updatedAt: now,
    updatedBy: actor.uid,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: role,
    action: 'JOIN_REQUEST_CONVERTED',
    targetUid: existing.id,
    targetLabel: `${existing.fullName} (${existing.phone})`,
    details: `تم تحويل طلب الانضمام إلى عضو رسمي بنجاح (معرّف العضو: ${cleanMemberId}).`,
    createdAt: now,
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `joinRequests/${existing.id}`);
}

// ============================================================================
// Lead Analytics & Non-Destructive Retention Auto-Flagging (Step 5)
// ============================================================================

function shiftDateKeyDays(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return dateKey;
  }
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getEgyptWeekStartKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return dateKey;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  const daysSinceSaturday = (dt.getUTCDay() + 1) % 7;
  return shiftDateKeyDays(dateKey, -daysSinceSaturday);
}

export interface JoinRequestsWeeklyPoint {
  weekStart: string;
  weekEnd: string;
  shortLabel: string;
  count: number;
  convertedCount: number;
}

export interface JoinRequestsGoalBreakdown {
  goal: JoinRequestGoal;
  labelAr: string;
  count: number;
  convertedCount: number;
  pct: number;
}

export interface JoinRequestsSportBreakdown {
  sportName: string;
  count: number;
  convertedCount: number;
  pct: number;
}

export interface JoinRequestsAnalytics {
  totalRequests: number;
  newCount: number;
  contactedCount: number;
  convertedCount: number;
  rejectedCount: number;
  archivedCount: number;
  flaggedCount: number;
  conversionRatePct: number;
  thisWeekCount: number;
  lastWeekCount: number;
  weeklySeries: JoinRequestsWeeklyPoint[];
  byGoal: JoinRequestsGoalBreakdown[];
  bySport: JoinRequestsSportBreakdown[];
  generatedAtCairo: string;
}

export async function getJoinRequestsAnalytics(
  viewer: UserAccount
): Promise<JoinRequestsAnalytics> {
  assertAdminOrStaff(viewer);

  const allItems: JoinRequestRecord[] = [];
  let scanCursor: DocumentSnapshot | null = null;

  try {
    for (let page = 0; page < 8; page++) {
      const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')];
      if (scanCursor) constraints.push(startAfter(scanCursor));
      constraints.push(limit(250));

      const snap = await getDocs(query(collection(db, 'joinRequests'), ...constraints));
      for (const d of snap.docs) {
        allItems.push(mapJoinRequestDoc(d));
      }
      if (snap.docs.length < 250) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'joinRequests');
  }

  const totalRequests = allItems.length;
  let newCount = 0;
  let contactedCount = 0;
  let convertedCount = 0;
  let rejectedCount = 0;
  let archivedCount = 0;
  let flaggedCount = 0;

  const todayKey = getCairoTodayKey();
  const currentWeekStart = getEgyptWeekStartKey(todayKey);

  // Build 8 consecutive Egypt weeks (Saturday -> Friday), oldest first
  const weeklyMap = new Map<string, JoinRequestsWeeklyPoint>();
  const weeklySeries: JoinRequestsWeeklyPoint[] = [];
  for (let offset = 7; offset >= 0; offset--) {
    const wStart = shiftDateKeyDays(currentWeekStart, -offset * 7);
    const wEnd = shiftDateKeyDays(wStart, 6);
    const pt: JoinRequestsWeeklyPoint = {
      weekStart: wStart,
      weekEnd: wEnd,
      shortLabel: wStart.slice(5), // MM-DD
      count: 0,
      convertedCount: 0,
    };
    weeklyMap.set(wStart, pt);
    weeklySeries.push(pt);
  }

  const goalCounters = new Map<
    JoinRequestGoal,
    { count: number; convertedCount: number }
  >([
    ['weight_loss', { count: 0, convertedCount: 0 }],
    ['muscle_gain', { count: 0, convertedCount: 0 }],
    ['fitness', { count: 0, convertedCount: 0 }],
    ['rehab', { count: 0, convertedCount: 0 }],
    ['other', { count: 0, convertedCount: 0 }],
  ]);

  const sportCounters = new Map<string, { count: number; convertedCount: number }>();

  for (const item of allItems) {
    if (item.status === 'new') newCount++;
    else if (item.status === 'contacted') contactedCount++;
    else if (item.status === 'converted') convertedCount++;
    else if (item.status === 'rejected') rejectedCount++;
    else if (item.status === 'archived') archivedCount++;

    if (item.flaggedForDeletion) flaggedCount++;

    if (item.submittedDate) {
      const weekKey = getEgyptWeekStartKey(item.submittedDate);
      const bucket = weeklyMap.get(weekKey);
      if (bucket) {
        bucket.count += 1;
        if (item.status === 'converted') {
          bucket.convertedCount += 1;
        }
      }
    }

    const goalEntry = goalCounters.get(item.goal) ?? { count: 0, convertedCount: 0 };
    goalEntry.count += 1;
    if (item.status === 'converted') goalEntry.convertedCount += 1;
    goalCounters.set(item.goal, goalEntry);

    const sports =
      item.preferredSportNames && item.preferredSportNames.length > 0
        ? Array.from(new Set(item.preferredSportNames.map((s) => s.trim()).filter(Boolean)))
        : ['لم يحدد نشاطاً'];

    for (const sName of sports) {
      const curr = sportCounters.get(sName) ?? { count: 0, convertedCount: 0 };
      curr.count += 1;
      if (item.status === 'converted') curr.convertedCount += 1;
      sportCounters.set(sName, curr);
    }
  }

  const conversionRatePct =
    totalRequests > 0 ? Math.round((convertedCount / totalRequests) * 1000) / 10 : 0;

  const thisWeekCount = weeklySeries[weeklySeries.length - 1]?.count ?? 0;
  const lastWeekCount = weeklySeries[weeklySeries.length - 2]?.count ?? 0;

  const byGoal: JoinRequestsGoalBreakdown[] = Array.from(goalCounters.entries())
    .map(([goal, stats]) => ({
      goal,
      labelAr: JOIN_REQUEST_GOAL_LABELS_AR[goal],
      count: stats.count,
      convertedCount: stats.convertedCount,
      pct: totalRequests > 0 ? Math.round((stats.count / totalRequests) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const bySport: JoinRequestsSportBreakdown[] = Array.from(sportCounters.entries())
    .map(([sportName, stats]) => ({
      sportName,
      count: stats.count,
      convertedCount: stats.convertedCount,
      pct: totalRequests > 0 ? Math.round((stats.count / totalRequests) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const generatedAtCairo = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  return {
    totalRequests,
    newCount,
    contactedCount,
    convertedCount,
    rejectedCount,
    archivedCount,
    flaggedCount,
    conversionRatePct,
    thisWeekCount,
    lastWeekCount,
    weeklySeries,
    byGoal,
    bySport,
    generatedAtCairo,
  };
}

export interface RetentionFlagResult {
  scannedCount: number;
  flaggedCount: number;
  cutoffDateKey: string;
  queuedOffline: boolean;
}

/**
 * Flags requests older than `retentionDays` for Admin review/archival (NEVER silently deletes).
 */
export async function flagStaleJoinRequestsForRetention(
  actor: UserAccount,
  retentionDays: number
): Promise<RetentionFlagResult> {
  if (!actor.active || actor.role !== 'admin') {
    throw new Error('فحص مدة الاحتفاظ وتمييز الطلبات متاح لمدير النظام فقط.');
  }
  const cleanDays = Math.trunc(retentionDays);
  if (!Number.isFinite(cleanDays) || cleanDays < 7 || cleanDays > 365) {
    throw new Error('مدة الاحتفاظ يجب أن تكون بين 7 و365 يوماً.');
  }

  const todayKey = getCairoTodayKey();
  const cutoffDateKey = shiftDateKeyDays(todayKey, -cleanDays);

  let docsSnap;
  try {
    docsSnap = await getDocs(
      query(collection(db, 'joinRequests'), orderBy('createdAt', 'asc'), limit(300))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'joinRequests');
  }

  const candidates = docsSnap.docs
    .map(mapJoinRequestDoc)
    .filter(
      (req) =>
        (req.status === 'new' || req.status === 'contacted' || req.status === 'rejected') &&
        !req.flaggedForDeletion &&
        Boolean(req.submittedDate) &&
        req.submittedDate <= cutoffDateKey
    )
    .slice(0, 100);

  if (candidates.length === 0) {
    return {
      scannedCount: docsSnap.size,
      flaggedCount: 0,
      cutoffDateKey,
      queuedOffline: false,
    };
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  for (const req of candidates) {
    const reason = `تجاوز مدة الاحتفاظ (${cleanDays} يوماً) منذ ${req.submittedDate} — مقترح للأرشفة من الإدارة`.slice(
      0,
      300
    );
    batch.update(doc(db, 'joinRequests', req.id), {
      flaggedForDeletion: true,
      flaggedReason: reason,
      updatedAt: now,
      updatedBy: actor.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: 'admin',
    action: 'JOIN_REQUEST_UPDATED',
    targetUid: 'retention_sweep',
    targetLabel: `فحص مدة الاحتفاظ (${cleanDays} يوماً)`,
    details: `تم تمييز ${candidates.length} طلب انضمام أقدم من ${cutoffDateKey} للمراجعة والأرشفة الإدارية (دون حذف صامت).`,
    createdAt: now,
  });

  const commitRes = await commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    'joinRequests'
  );

  return {
    scannedCount: docsSnap.size,
    flaggedCount: candidates.length,
    cutoffDateKey,
    queuedOffline: commitRes.queuedOffline,
  };
}



