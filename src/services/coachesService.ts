import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  setPersistence,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type DocumentSnapshot,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  firebaseConfig,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  COACH_VALIDATION_LIMITS,
  type CoachCompensation,
  type CoachProfile,
  type CoachSalaryType,
  type GymClass,
  type MemberProfile,
} from '../types/gym';
import {
  EMAIL_LOGIN_SENTINEL_AUTH_EMAIL,
  generateInternalAuthEmail,
  hashPhoneLookup,
  hashUsernameLookup,
  isValidEgyptianPhone,
  isValidEmail,
  isValidUsername,
  normalizeEgyptianPhone,
  normalizeSearchText,
  normalizeUsername,
  VALIDATION_LIMITS,
} from '../utils/validation';

export type CoachStatusFilter = 'all' | 'active' | 'inactive';

export interface PaginatedCoachesResult {
  items: CoachProfile[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export interface CoachCompensationInput {
  salaryType: CoachSalaryType;
  amountEgp: number;
  baseSalaryEgp?: number;
  commissionBasis?: 'member' | 'session';
  notes?: string;
}

export interface CreateCoachProfileInput {
  accountMode: 'link_existing' | 'create_new';
  /** Required when accountMode === 'link_existing' */
  existingCoach?: UserAccount;
  /** Required when accountMode === 'create_new' (Admin only) */
  username?: string;
  password?: string;
  recoveryEmail?: string;
  mustChangePassword?: boolean;
  /** Operational profile fields */
  fullName: string;
  phone: string;
  photoUrl: string;
  sportIds: string[];
  sportNames: string[];
  workingDays: number[];
  workingHours: string;
  bio: string;
  active: boolean;
  /** Strictly Admin-only optional initial compensation */
  compensation?: CoachCompensationInput | null;
}

export interface UpdateCoachProfileInput {
  fullName: string;
  phone: string;
  photoUrl: string;
  sportIds: string[];
  sportNames: string[];
  workingDays: number[];
  workingHours: string;
  bio: string;
  active: boolean;
  assignedTraineesCount?: number;
  /** Strictly Admin-only optional compensation upsert */
  compensation?: CoachCompensationInput | null;
}

const VALID_SALARY_TYPES = new Set<CoachSalaryType>([
  'fixed',
  'commission_per_member',
  'commission_per_session',
  'mixed',
]);

function assertCoachManagerRole(actor: UserAccount): 'admin' | 'staff' {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('صلاحية إدارة ملفات المدربين متاحة لمدير النظام وموظف الاستقبال فقط.');
  }
  return actor.role;
}

function mapCoachDoc(snap: DocumentSnapshot): CoachProfile {
  const data = snap.data() as Omit<CoachProfile, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    userUid: data.userUid || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapCompensationDoc(snap: DocumentSnapshot): CoachCompensation {
  const data = snap.data() as Omit<CoachCompensation, 'pendingSync'>;
  return {
    ...data,
    coachId: data.coachId || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function validateCoachOperationalFields(input: {
  fullName: string;
  phone: string;
  photoUrl: string;
  sportIds: string[];
  sportNames: string[];
  workingDays: number[];
  workingHours: string;
  bio: string;
}) {
  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  const phone = normalizeEgyptianPhone(input.phone);
  const photoUrl = (input.photoUrl || '').trim();
  const workingHours = (input.workingHours || '').trim();
  const bio = (input.bio || '').trim();

  if (
    fullName.length < COACH_VALIDATION_LIMITS.fullNameMin ||
    fullName.length > COACH_VALIDATION_LIMITS.fullNameMax
  ) {
    throw new Error('يرجى إدخال اسم المدرب الكامل بشكل صحيح (من 2 إلى 100 حرف).');
  }
  if (!isValidEgyptianPhone(phone)) {
    throw new Error('يرجى إدخال رقم موبايل مصري صحيح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015).');
  }
  if (photoUrl.length > VALIDATION_LIMITS.photoUrlMax) {
    throw new Error('حجم الصورة يتجاوز الحد المسموح به.');
  }
  if (input.sportIds.length !== input.sportNames.length) {
    throw new Error('تعذر مطابقة قائمة الأنشطة المختارة. يرجى المحاولة مرة أخرى.');
  }
  if (input.sportIds.length > COACH_VALIDATION_LIMITS.maxSports) {
    throw new Error('الحد الأقصى للأنشطة المرتبطة بالمدرب هو 20 نشاطاً.');
  }

  // Deduplicate & sort working days (0 = Saturday .. 6 = Friday)
  const uniqueDays = Array.from(
    new Set(
      input.workingDays
        .map((d) => Math.trunc(d))
        .filter((d) => Number.isFinite(d) && d >= 0 && d <= 6)
    )
  ).sort((a, b) => a - b);

  if (uniqueDays.length > COACH_VALIDATION_LIMITS.maxWorkingDays) {
    throw new Error('عدد أيام العمل غير صالح.');
  }
  if (workingHours.length > COACH_VALIDATION_LIMITS.workingHoursMax) {
    throw new Error('نص ساعات العمل يجب ألا يتجاوز 120 حرفاً.');
  }
  if (bio.length > COACH_VALIDATION_LIMITS.bioMax) {
    throw new Error('النبذة التعريفية يجب ألا تتجاوز 400 حرف.');
  }

  return {
    fullName,
    fullNameLower,
    phone,
    photoUrl,
    sportIds: input.sportIds,
    sportNames: input.sportNames,
    workingDays: uniqueDays,
    workingHours,
    bio,
  };
}

function validateCompensationInput(comp: CoachCompensationInput) {
  if (!VALID_SALARY_TYPES.has(comp.salaryType)) {
    throw new Error('نوع الراتب أو العمولة غير صالح.');
  }
  const amountEgp = Math.round(comp.amountEgp);
  if (
    !Number.isFinite(amountEgp) ||
    amountEgp < COACH_VALIDATION_LIMITS.amountEgpMin ||
    amountEgp > COACH_VALIDATION_LIMITS.amountEgpMax
  ) {
    throw new Error('قيمة الراتب/العمولة يجب أن تكون عدداً صحيحاً بين 0 و500,000 ج.م.');
  }
  const baseSalaryEgp = Math.round(comp.baseSalaryEgp ?? 0);
  if (
    !Number.isFinite(baseSalaryEgp) ||
    baseSalaryEgp < 0 ||
    baseSalaryEgp > COACH_VALIDATION_LIMITS.amountEgpMax
  ) {
    throw new Error('الراتب الأساسي يجب أن يكون عدداً صحيحاً بين 0 و500,000 ج.م.');
  }
  const commissionBasis: 'member' | 'session' =
    comp.salaryType === 'commission_per_member'
      ? 'member'
      : comp.commissionBasis === 'member'
        ? 'member'
        : 'session';
  const notes = (comp.notes || '').trim();
  if (notes.length > COACH_VALIDATION_LIMITS.compensationNotesMax) {
    throw new Error('ملاحظات الراتب/العمولة يجب ألا تتجاوز 300 حرف.');
  }
  return {
    salaryType: comp.salaryType,
    amountEgp,
    baseSalaryEgp: comp.salaryType === 'mixed' ? baseSalaryEgp : comp.salaryType === 'fixed' ? amountEgp : 0,
    commissionBasis,
    notes,
  };
}

function matchesCoachFilters(
  coach: CoachProfile,
  viewer: UserAccount,
  filters: {
    statusFilter?: CoachStatusFilter;
    sportId?: string;
  }
): boolean {
  if (viewer.role === 'trainee' && !coach.active) return false;
  if (filters.statusFilter === 'active' && !coach.active) return false;
  if (filters.statusFilter === 'inactive' && coach.active) return false;
  if (filters.sportId && filters.sportId !== 'all') {
    if (!coach.sportIds.includes(filters.sportId)) return false;
  }
  return true;
}

export async function getCoachProfileById(coachId: string): Promise<CoachProfile | null> {
  const path = `coaches/${coachId}`;
  try {
    const snap = await getDoc(doc(db, 'coaches', coachId));
    if (!snap.exists()) return null;
    return mapCoachDoc(snap);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Lists coach profiles with pagination, status/sport filters, and zero composite indexes.
 */
export async function listCoachesPaginated(
  viewer: UserAccount,
  options: {
    statusFilter?: CoachStatusFilter;
    sportId?: string;
    pageSize?: number;
    cursor?: DocumentSnapshot | null;
  } = {}
): Promise<PaginatedCoachesResult> {
  const pageSize = options.pageSize ?? 20;
  const statusFilter: CoachStatusFilter = options.statusFilter ?? 'all';
  const sportId = options.sportId && options.sportId !== 'all' ? options.sportId : '';

  const constraints: QueryConstraint[] = [];
  let usedPrimaryFilter = false;

  if (viewer.role === 'trainee') {
    constraints.push(where('active', '==', true));
    usedPrimaryFilter = true;
  } else if (sportId) {
    constraints.push(where('sportIds', 'array-contains', sportId));
    usedPrimaryFilter = true;
  } else if (statusFilter === 'active') {
    constraints.push(where('active', '==', true));
    usedPrimaryFilter = true;
  } else if (statusFilter === 'inactive') {
    constraints.push(where('active', '==', false));
    usedPrimaryFilter = true;
  } else {
    constraints.push(orderBy('fullNameLower', 'asc'));
  }

  const hasSecondaryFilter = Boolean(sportId) && statusFilter !== 'all';
  const fetchSize = hasSecondaryFilter ? Math.min(pageSize * 3, 100) : pageSize;

  if (options.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(fetchSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'coaches'), ...constraints));
    const hasMore = snap.docs.length > fetchSize;
    const sliced = hasMore ? snap.docs.slice(0, fetchSize) : snap.docs;
    let items = sliced.map(mapCoachDoc);

    if (hasSecondaryFilter || viewer.role === 'trainee') {
      items = items.filter((c) => matchesCoachFilters(c, viewer, { statusFilter, sportId }));
    }
    if (usedPrimaryFilter) {
      items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
    }

    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((i) => i.pendingSync),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'coaches');
  }
}

/**
 * Searches ALL coaches in Firestore (not limited to loaded pages) by normalized fullNameLower prefix,
 * phone exact match, or fallback scan — zero composite indexes required.
 */
export async function searchCoachesGlobal(
  viewer: UserAccount,
  rawQuery: string,
  options: {
    statusFilter?: CoachStatusFilter;
    sportId?: string;
  } = {}
): Promise<CoachProfile[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const norm = normalizeSearchText(trimmed);
  const normalizedPhone = normalizeEgyptianPhone(trimmed);
  const coachesRef = collection(db, 'coaches');
  const results = new Map<string, CoachProfile>();

  try {
    const queries: Promise<void>[] = [];

    // 1. Prefix search on fullNameLower (Admin/Staff/Coach can query unfiltered collection)
    if (viewer.role !== 'trainee') {
      queries.push(
        getDocs(
          query(
            coachesRef,
            orderBy('fullNameLower'),
            where('fullNameLower', '>=', norm),
            where('fullNameLower', '<=', `${norm}\uf8ff`),
            limit(40)
          )
        ).then((snap) => {
          snap.docs.forEach((d) => {
            const c = mapCoachDoc(d);
            if (matchesCoachFilters(c, viewer, options)) {
              results.set(c.id, c);
            }
          });
        })
      );
    }

    // 2. Exact phone match if input looks like an Egyptian phone
    if (isValidEgyptianPhone(normalizedPhone) && viewer.role !== 'trainee') {
      queries.push(
        getDocs(query(coachesRef, where('phone', '==', normalizedPhone), limit(10))).then(
          (snap) => {
            snap.docs.forEach((d) => {
              const c = mapCoachDoc(d);
              if (matchesCoachFilters(c, viewer, options)) {
                results.set(c.id, c);
              }
            });
          }
        )
      );
    }

    await Promise.all(queries);

    // 3. Fallback substring / sport / phone-partial scan if prefix query found nothing
    if (results.size === 0) {
      const scanQuery =
        viewer.role === 'trainee'
          ? query(coachesRef, where('active', '==', true), limit(200))
          : query(coachesRef, limit(200));
      const snap = await getDocs(scanQuery);
      const digitsOnly = trimmed.replace(/[^0-9]/g, '');
      snap.docs.forEach((d) => {
        const c = mapCoachDoc(d);
        if (!matchesCoachFilters(c, viewer, options)) return;
        const nameHit = c.fullNameLower.includes(norm);
        const phoneHit = digitsOnly.length >= 3 && c.phone.includes(digitsOnly);
        const sportHit = c.sportNames.some((s) => normalizeSearchText(s).includes(norm));
        if (nameHit || phoneHit || sportHit) {
          results.set(c.id, c);
        }
      });
    }

    return Array.from(results.values()).sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'coaches');
  }
}

/**
 * Lists active coach user accounts (/users where role == 'coach') that do NOT yet have
 * an operational profile in /coaches/{uid}.
 */
export async function listUnlinkedCoachAccounts(): Promise<UserAccount[]> {
  try {
    const [usersSnap, coachesSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), where('role', '==', 'coach'), limit(200))),
      getDocs(query(collection(db, 'coaches'), limit(300))),
    ]);

    const linkedIds = new Set<string>();
    coachesSnap.docs.forEach((d) => {
      linkedIds.add(d.id);
      const userUid = (d.data() as { userUid?: string }).userUid;
      if (userUid) linkedIds.add(userUid);
    });
    const unlinked = usersSnap.docs
      .map((d) => d.data() as UserAccount)
      .filter((u) => u.active && !u.coachId && !linkedIds.has(u.uid));

    unlinked.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
    return unlinked;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

/**
 * Counts members currently assigned to a given coach (used to initialize or reconcile assignedTraineesCount).
 */
export async function countCoachAssignedTrainees(coachId: string): Promise<number> {
  try {
    const snap = await getDocs(
      query(collection(db, 'members'), where('assignedCoachId', '==', coachId), limit(500))
    );
    return snap.size;
  } catch {
    return 0;
  }
}

/**
 * Lists assigned trainees for a specific coach (used on Coach Detail View).
 */
export async function listCoachAssignedTrainees(coachId: string): Promise<MemberProfile[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'members'), where('assignedCoachId', '==', coachId), limit(200))
    );
    const items = snap.docs.map((d) => {
      const data = d.data() as Omit<MemberProfile, 'pendingSync'>;
      return {
        ...data,
        id: data.id || d.id,
        pendingSync: d.metadata.hasPendingWrites,
      };
    });
    items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'members');
  }
}

/**
 * Lists weekly schedule classes assigned to a specific coach (read-only workload overview).
 */
export async function listCoachWeeklyClassesReadOnly(coachId: string): Promise<GymClass[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'classes'), where('coachId', '==', coachId), limit(100))
    );
    const items = snap.docs.map((d) => {
      const data = d.data() as Omit<GymClass, 'pendingSync'>;
      return {
        ...data,
        id: data.id || d.id,
        pendingSync: d.metadata.hasPendingWrites,
      };
    });
    items.sort((a, b) => {
      if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
      return a.startMinutes - b.startMinutes;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'classes');
  }
}

/**
 * STRICTLY ADMIN-ONLY: Reads /coachCompensation/{coachId}.
 * Returns null immediately without querying Firestore for non-admin roles.
 */
export async function getCoachCompensationAdminOnly(
  viewer: UserAccount,
  coachId: string
): Promise<CoachCompensation | null> {
  if (viewer.role !== 'admin') return null;
  const path = `coachCompensation/${coachId}`;
  try {
    const snap = await getDoc(doc(db, 'coachCompensation', coachId));
    if (!snap.exists()) return null;
    return mapCompensationDoc(snap);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * STRICTLY ADMIN-ONLY: Lists all /coachCompensation documents keyed by coachId.
 * Returns empty map immediately without querying Firestore for non-admin roles.
 */
export async function listCoachCompensationsMapAdminOnly(
  viewer: UserAccount
): Promise<Record<string, CoachCompensation>> {
  if (viewer.role !== 'admin') return {};
  try {
    const snap = await getDocs(query(collection(db, 'coachCompensation'), limit(300)));
    const map: Record<string, CoachCompensation> = {};
    snap.docs.forEach((d) => {
      const comp = mapCompensationDoc(d);
      map[comp.coachId] = comp;
    });
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'coachCompensation');
  }
}

/**
 * Helper for Admin to keep summary/finance.totalCoachPayrollEgp clamped >= 0 when fixed salary changes.
 */
async function computeNextCoachPayrollTotal(
  prevComp: CoachCompensation | null,
  nextComp: { salaryType: CoachSalaryType; amountEgp: number; baseSalaryEgp?: number }
): Promise<number | null> {
  const prevFixed =
    prevComp?.salaryType === 'fixed'
      ? prevComp.amountEgp
      : prevComp?.salaryType === 'mixed'
        ? (prevComp.baseSalaryEgp ?? 0)
        : 0;
  const nextFixed =
    nextComp.salaryType === 'fixed'
      ? nextComp.amountEgp
      : nextComp.salaryType === 'mixed'
        ? (nextComp.baseSalaryEgp ?? 0)
        : 0;
  const delta = Math.round(nextFixed - prevFixed);
  if (delta === 0) return null;

  try {
    const financeSnap = await getDoc(doc(db, 'summary', 'finance'));
    const currentPayroll = financeSnap.exists()
      ? Number(financeSnap.data()?.totalCoachPayrollEgp ?? 0)
      : 0;
    return Math.max(0, Math.round(currentPayroll + delta));
  } catch {
    return null;
  }
}

/**
 * Creates a Coach operational profile — either linking an existing coach user account (Admin & Staff)
 * OR creating a brand-new coach Firebase Auth account + profile simultaneously (Admin ONLY,
 * via secondary in-memory Firebase App so Admin is NEVER logged out).
 */
export async function createCoachProfileWithOptionalAccount(
  actor: UserAccount,
  input: CreateCoachProfileInput
): Promise<{ coachId: string; queuedOffline: boolean }> {
  const actorRole = assertCoachManagerRole(actor);
  const clean = validateCoachOperationalFields(input);
  const cleanComp =
    actorRole === 'admin' && input.compensation
      ? validateCompensationInput(input.compensation)
      : null;

  let targetUid = '';
  let username = '';
  const effectivePhone = clean.phone;
  let createdNewAuthAccount = false;
  let authEmail = '';
  let loginIndexAuthEmail = '';
  let uHash = '';
  let pHash = '';
  let recoveryEmail = '';
  let initialTraineesCount = 0;

  if (input.accountMode === 'link_existing') {
    if (!input.existingCoach) {
      throw new Error('يرجى اختيار حساب مدرب قائم لربطه بملف التشغيل.');
    }
    if (input.existingCoach.role !== 'coach') {
      throw new Error('يمكن ربط ملف المدرب بحساب دوره "مدرب" (Coach) فقط.');
    }
    targetUid = input.existingCoach.uid;
    username = input.existingCoach.username;

    const existingProfile = await getCoachProfileById(targetUid);
    if (existingProfile) {
      throw new Error('هذا المدرب لديه ملف تشغيل مسجّل بالفعل في النظام.');
    }

    initialTraineesCount = await countCoachAssignedTrainees(targetUid);
  } else {
    if (actorRole !== 'admin') {
      throw new Error('إنشاء حساب مدرب جديد متاح لمدير النظام فقط.');
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('إنشاء حساب مدرب جديد يتطلب اتصالاً بالإنترنت. يرجى إعادة المحاولة عند عودة الشبكة.');
    }

    username = normalizeUsername(input.username || '');
    const password = input.password || '';
    recoveryEmail = (input.recoveryEmail || '').trim().toLowerCase();

    if (!isValidUsername(username)) {
      throw new Error('اسم المستخدم يجب أن يكون بالإنجليزية (3-32 حرفاً، أحرف وأرقام و . _ - فقط).');
    }
    if (password.length < VALIDATION_LIMITS.passwordMin || password.length > VALIDATION_LIMITS.passwordMax) {
      throw new Error('كلمة المرور يجب أن تكون بين 8 و72 حرفاً.');
    }
    if (recoveryEmail && !isValidEmail(recoveryEmail)) {
      throw new Error('صيغة بريد الاسترداد غير صحيحة.');
    }

    [uHash, pHash] = await Promise.all([
      hashUsernameLookup(username),
      hashPhoneLookup(effectivePhone),
    ]);

    // Check uniqueness BEFORE creating Firebase Auth user
    const [existingU, existingP] = await Promise.all([
      getDoc(doc(db, 'loginIndex', uHash)),
      getDoc(doc(db, 'loginIndex', pHash)),
    ]);
    if (existingU.exists()) {
      throw new Error('اسم المستخدم مسجّل بالفعل لحساب آخر.');
    }
    if (existingP.exists()) {
      throw new Error('رقم الهاتف مسجّل بالفعل لحساب آخر.');
    }

    // Store real email in Auth when provided so password reset emails work natively on Spark plan;
    // keep loginIndex non-PII using sentinel email for email-enabled accounts.
    authEmail = recoveryEmail || generateInternalAuthEmail();
    loginIndexAuthEmail = recoveryEmail ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL : authEmail;
    const secondaryName = `lsg-create-coach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const secondaryApp = initializeApp(firebaseConfig, secondaryName);
    const secondaryAuth = getAuth(secondaryApp);

    try {
      await setPersistence(secondaryAuth, inMemoryPersistence);
      const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, password);
      targetUid = cred.user.uid;
      createdNewAuthAccount = true;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        throw new Error('البريد الإلكتروني مستخدم بالفعل لحساب آخر. يرجى استخدام بريد آخر أو ترك الحقل فارغاً.');
      }
      throw err;
    } finally {
      await signOut(secondaryAuth).catch(() => undefined);
      await deleteApp(secondaryApp).catch(() => undefined);
    }
  }

  const nextPayroll =
    cleanComp && actorRole === 'admin'
      ? await computeNextCoachPayrollTotal(null, cleanComp)
      : null;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  if (createdNewAuthAccount) {
    batch.set(doc(db, 'users', targetUid), {
      uid: targetUid,
      username,
      phone: effectivePhone,
      fullName: clean.fullName,
      fullNameLower: clean.fullNameLower,
      role: 'coach',
      active: true,
      authEmail,
      recoveryEmail,
      photoUrl: clean.photoUrl,
      assignedCoachId: '',
      coachId: targetUid,
      mustChangePassword:
        input.mustChangePassword !== undefined ? Boolean(input.mustChangePassword) : true,
      leaderboardOptIn: false,
      notes: '',
      createdAt: now,
      updatedAt: now,
      createdBy: actor.uid,
    });

    batch.set(doc(db, 'loginIndex', uHash), {
      authEmail: loginIndexAuthEmail,
      lookupType: 'username',
      updatedAt: now,
    });

    batch.set(doc(db, 'loginIndex', pHash), {
      authEmail: loginIndexAuthEmail,
      lookupType: 'phone',
      updatedAt: now,
    });

    batch.update(doc(db, 'summary', 'accounts'), {
      totalUsers: increment(1),
      activeCoaches: increment(1),
      updatedAt: now,
    });

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: 'admin',
      action: 'USER_CREATED',
      targetUid,
      targetLabel: `${clean.fullName} (${username})`,
      details: `تم إنشاء حساب مدرب جديد تلقائياً مع ملف المدرب (${effectivePhone}).`,
      createdAt: now,
    });
  }

  batch.set(doc(db, 'coaches', targetUid), {
    id: targetUid,
    userUid: targetUid,
    fullName: clean.fullName,
    fullNameLower: clean.fullNameLower,
    phone: effectivePhone,
    photoUrl: clean.photoUrl,
    sportIds: clean.sportIds,
    sportNames: clean.sportNames,
    workingDays: clean.workingDays,
    workingHours: clean.workingHours,
    assignedTraineesCount: initialTraineesCount,
    bio: clean.bio,
    active: input.active,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      totalCoaches: increment(1),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'COACH_PROFILE_UPDATED',
    targetUid,
    targetLabel: clean.fullName,
    details: `تم إنشاء ملف المدرب (${clean.sportNames.join('، ') || 'بدون أنشطة محددة'}).`,
    createdAt: now,
  });

  if (cleanComp && actorRole === 'admin') {
    batch.set(doc(db, 'coachCompensation', targetUid), {
      coachId: targetUid,
      salaryType: cleanComp.salaryType,
      amountEgp: cleanComp.amountEgp,
      baseSalaryEgp: cleanComp.baseSalaryEgp,
      commissionBasis: cleanComp.commissionBasis,
      employeeRole: 'coach',
      employeeName: clean.fullName,
      notes: cleanComp.notes,
      updatedAt: now,
      updatedBy: actor.uid,
    });

    if (nextPayroll !== null) {
      batch.set(
        doc(db, 'summary', 'finance'),
        {
          totalCoachPayrollEgp: nextPayroll,
          updatedAt: now,
        },
        { merge: true }
      );
    }

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: 'admin',
      action: 'COACH_COMPENSATION_UPDATED',
      targetUid,
      targetLabel: clean.fullName,
      details: `تم تحديد ${COACH_SALARY_TYPE_LABELS_AR[cleanComp.salaryType]} بقيمة ${cleanComp.amountEgp} ج.م.`,
      createdAt: now,
    });
  }

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `coaches/${targetUid}`
  );
  return { coachId: targetUid, queuedOffline };
}

/**
 * Updates an existing coach's operational profile (Admin & Staff) and optionally
 * updates /coachCompensation/{coachId} when actor is Admin.
 */
export async function updateCoachProfile(
  actor: UserAccount,
  existingCoach: CoachProfile,
  input: UpdateCoachProfileInput
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertCoachManagerRole(actor);
  const clean = validateCoachOperationalFields(input);
  const cleanComp =
    actorRole === 'admin' && input.compensation
      ? validateCompensationInput(input.compensation)
      : null;

  let nextPayroll: number | null = null;
  if (cleanComp && actorRole === 'admin') {
    const prevComp = await getCoachCompensationAdminOnly(actor, existingCoach.id);
    nextPayroll = await computeNextCoachPayrollTotal(prevComp, cleanComp);
  }

  const assignedTraineesCount =
    typeof input.assignedTraineesCount === 'number' &&
    Number.isFinite(input.assignedTraineesCount) &&
    input.assignedTraineesCount >= 0
      ? Math.min(5000, Math.trunc(input.assignedTraineesCount))
      : existingCoach.assignedTraineesCount;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'coaches', existingCoach.id), {
    fullName: clean.fullName,
    fullNameLower: clean.fullNameLower,
    phone: clean.phone,
    photoUrl: clean.photoUrl,
    sportIds: clean.sportIds,
    sportNames: clean.sportNames,
    workingDays: clean.workingDays,
    workingHours: clean.workingHours,
    assignedTraineesCount,
    bio: clean.bio,
    active: input.active,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'COACH_PROFILE_UPDATED',
    targetUid: existingCoach.id,
    targetLabel: clean.fullName,
    details: `تم تحديث بيانات ملف المدرب (${clean.sportNames.join('، ') || 'بدون أنشطة محددة'}).`,
    createdAt: now,
  });

  if (cleanComp && actorRole === 'admin') {
    batch.set(doc(db, 'coachCompensation', existingCoach.id), {
      coachId: existingCoach.id,
      salaryType: cleanComp.salaryType,
      amountEgp: cleanComp.amountEgp,
      baseSalaryEgp: cleanComp.baseSalaryEgp,
      commissionBasis: cleanComp.commissionBasis,
      employeeRole: 'coach',
      employeeName: clean.fullName,
      notes: cleanComp.notes,
      updatedAt: now,
      updatedBy: actor.uid,
    });

    if (nextPayroll !== null) {
      batch.set(
        doc(db, 'summary', 'finance'),
        {
          totalCoachPayrollEgp: nextPayroll,
          updatedAt: now,
        },
        { merge: true }
      );
    }

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: 'admin',
      action: 'COACH_COMPENSATION_UPDATED',
      targetUid: existingCoach.id,
      targetLabel: clean.fullName,
      details: `تم تحديث ${COACH_SALARY_TYPE_LABELS_AR[cleanComp.salaryType]} إلى ${cleanComp.amountEgp} ج.م.`,
      createdAt: now,
    });
  }

  return commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `coaches/${existingCoach.id}`
  );
}

/**
 * Toggles a coach's active operational flag without deleting the record.
 */
export async function toggleCoachProfileActive(
  actor: UserAccount,
  coach: CoachProfile,
  nextActive: boolean
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertCoachManagerRole(actor);
  if (coach.active === nextActive) return { queuedOffline: false };

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'coaches', coach.id), {
    active: nextActive,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'COACH_PROFILE_UPDATED',
    targetUid: coach.id,
    targetLabel: coach.fullName,
    details: nextActive
      ? 'تم تفعيل ملف المدرب ضمن قائمة المدربين المتاحين.'
      : 'تم تعطيل ملف المدرب مؤقتاً من قائمة المدربين النشطين.',
    createdAt: now,
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `coaches/${coach.id}`);
}

/**
 * STRICTLY ADMIN-ONLY: Saves or updates salary/commission details for a coach in /coachCompensation/{coachId}.
 */
export async function upsertCoachCompensationAdminOnly(
  actor: UserAccount,
  coachId: string,
  coachName: string,
  input: CoachCompensationInput
): Promise<{ queuedOffline: boolean }> {
  if (actor.role !== 'admin') {
    throw new Error('تعديل رواتب وعمولات المدربين متاح لمدير النظام فقط.');
  }
  const cleanComp = validateCompensationInput(input);
  const prevComp = await getCoachCompensationAdminOnly(actor, coachId);
  const nextPayroll = await computeNextCoachPayrollTotal(prevComp, cleanComp);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(doc(db, 'coachCompensation', coachId), {
    coachId,
    salaryType: cleanComp.salaryType,
    amountEgp: cleanComp.amountEgp,
    baseSalaryEgp: cleanComp.baseSalaryEgp,
    commissionBasis: cleanComp.commissionBasis,
    employeeRole: 'coach',
    employeeName: coachName,
    notes: cleanComp.notes,
    updatedAt: now,
    updatedBy: actor.uid,
  });

  if (nextPayroll !== null) {
    batch.set(
      doc(db, 'summary', 'finance'),
      {
        totalCoachPayrollEgp: nextPayroll,
        updatedAt: now,
      },
      { merge: true }
    );
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: 'admin',
    action: 'COACH_COMPENSATION_UPDATED',
    targetUid: coachId,
    targetLabel: coachName,
    details: `تم حفظ ${COACH_SALARY_TYPE_LABELS_AR[cleanComp.salaryType]} بقيمة ${cleanComp.amountEgp} ج.م.`,
    createdAt: now,
  });

  return commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `coachCompensation/${coachId}`
  );
}

/**
 * Silently reconciles assignedTraineesCount on /coaches/{coachId} when live count differs.
 */
export async function syncCoachAssignedTraineesCount(
  actor: UserAccount,
  coach: CoachProfile,
  actualCount: number
): Promise<void> {
  if (actor.role !== 'admin' && actor.role !== 'staff') return;
  const clamped = Math.max(0, Math.min(5000, Math.trunc(actualCount)));
  if (coach.assignedTraineesCount === clamped) return;

  const batch = writeBatch(db);
  batch.update(doc(db, 'coaches', coach.id), {
    assignedTraineesCount: clamped,
    updatedAt: serverTimestamp(),
  });
  await commitBatchWithSyncState(batch, OperationType.UPDATE, `coaches/${coach.id}`).catch(
    () => undefined
  );
}
