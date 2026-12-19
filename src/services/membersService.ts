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
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import {
  MEASUREMENT_VALIDATION_LIMITS,
  MEMBER_VALIDATION_LIMITS,
  type BodyMeasurement,
  type InstallmentRecord,
  type MemberGender,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type MemberSubscriptionStatus,
  type PaymentRecord,
} from '../types/gym';
import {
  EMAIL_LOGIN_SENTINEL_AUTH_EMAIL,
  generateInternalAuthEmail,
  getCairoTodayKey,
  hashPhoneLookup,
  hashUsernameLookup,
  isInternalAuthEmail,
  isValidEgyptianPhone,
  isValidEmail,
  isValidUsername,
  normalizeEgyptianPhone,
  normalizeSearchText,
  normalizeUsername,
  VALIDATION_LIMITS,
} from '../utils/validation';

export type MemberStatusFilter = 'all' | MemberSubscriptionStatus;

export interface PaginatedMembersResult {
  items: MemberProfile[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

function mapMemberDoc(snap: DocumentSnapshot): MemberProfile {
  const data = snap.data() as Omit<MemberProfile, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapMeasurementDoc(snap: DocumentSnapshot): BodyMeasurement {
  const data = snap.data() as Omit<BodyMeasurement, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function matchesMemberFilters(
  member: MemberProfile,
  viewer: UserAccount,
  filters: {
    statusFilter?: MemberStatusFilter;
    sportId?: string;
    coachId?: string;
  }
): boolean {
  if (member.archived === true) return false;
  if (viewer.role === 'coach' && member.assignedCoachId !== getCoachIdForUser(viewer)) return false;
  if (viewer.role === 'trainee' && member.id !== getMemberIdForUser(viewer) && member.userUid !== viewer.uid) {
    return false;
  }

  if (filters.statusFilter && filters.statusFilter !== 'all') {
    if (member.subscriptionStatus !== filters.statusFilter) return false;
  }
  if (filters.sportId && filters.sportId !== 'all') {
    if (!member.sportIds.includes(filters.sportId)) return false;
  }
  if (filters.coachId && filters.coachId !== 'all' && viewer.role !== 'coach') {
    if (filters.coachId === 'unassigned') {
      if (member.assignedCoachId !== '') return false;
    } else if (member.assignedCoachId !== filters.coachId) {
      return false;
    }
  }
  return true;
}

export async function getMemberById(memberId: string): Promise<MemberProfile | null> {
  const path = `members/${memberId}`;
  try {
    const snap = await getDoc(doc(db, 'members', memberId));
    if (!snap.exists()) return null;
    return mapMemberDoc(snap);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Lists members with pagination, status/sport/coach filters, strict RBAC, and zero composite indexes.
 */
export async function listMembersPaginated(
  viewer: UserAccount,
  options: {
    statusFilter?: MemberStatusFilter;
    sportId?: string;
    coachId?: string;
    pageSize?: number;
    cursor?: DocumentSnapshot | null;
  } = {}
): Promise<PaginatedMembersResult> {
  if (viewer.role === 'trainee') {
    const own = await getMemberById(getMemberIdForUser(viewer));
    return {
      items: own ? [own] : [],
      lastDoc: null,
      hasMore: false,
      fromCache: false,
      hasPendingWrites: Boolean(own?.pendingSync),
    };
  }

  const pageSize = options.pageSize ?? 20;
  const statusFilter: MemberStatusFilter = options.statusFilter ?? 'all';
  const sportId = options.sportId && options.sportId !== 'all' ? options.sportId : '';
  const coachId =
    viewer.role === 'coach'
      ? getCoachIdForUser(viewer)
      : options.coachId && options.coachId !== 'all'
        ? options.coachId
        : '';

  const activeFiltersCount = [
    statusFilter !== 'all',
    Boolean(sportId),
    viewer.role !== 'coach' && Boolean(coachId),
  ].filter(Boolean).length;

  const hasSecondaryFilters =
    (viewer.role === 'coach' && (statusFilter !== 'all' || Boolean(sportId))) ||
    (viewer.role !== 'coach' && activeFiltersCount > 1);

  const constraints: QueryConstraint[] = [];

  // Choose ONE primary Firestore constraint so zero composite indexes are needed
  if (viewer.role === 'coach') {
    constraints.push(where('assignedCoachId', '==', getCoachIdForUser(viewer)));
  } else if (sportId) {
    constraints.push(where('sportIds', 'array-contains', sportId));
  } else if (coachId === 'unassigned') {
    constraints.push(where('assignedCoachId', '==', ''));
  } else if (coachId) {
    constraints.push(where('assignedCoachId', '==', coachId));
  } else if (statusFilter !== 'all') {
    constraints.push(where('subscriptionStatus', '==', statusFilter));
  } else {
    constraints.push(orderBy('fullNameLower', 'asc'));
  }

  try {
    if (hasSecondaryFilters) {
      const collected: MemberProfile[] = [];
      let scanCursor = options.cursor ?? null;
      let fromCache = false;
      let hasPendingWrites = false;
      let exhausted = false;

      for (let round = 0; round < 5 && collected.length < pageSize + 1; round++) {
        const roundConstraints: QueryConstraint[] = [...constraints];
        if (scanCursor) roundConstraints.push(startAfter(scanCursor));
        roundConstraints.push(limit(50));

        const snap = await getDocs(query(collection(db, 'members'), ...roundConstraints));
        fromCache = fromCache || snap.metadata.fromCache;
        hasPendingWrites = hasPendingWrites || snap.metadata.hasPendingWrites;

        for (const docSnap of snap.docs) {
          const member = mapMemberDoc(docSnap);
          if (
            matchesMemberFilters(member, viewer, {
              statusFilter,
              sportId: sportId || 'all',
              coachId: coachId || 'all',
            })
          ) {
            collected.push(member);
          }
          scanCursor = docSnap;
          if (collected.length >= pageSize + 1) break;
        }

        if (snap.docs.length < 50) {
          exhausted = true;
          break;
        }
      }

      const hasMore = collected.length > pageSize && !exhausted;
      const items = hasMore ? collected.slice(0, pageSize) : collected;
      items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
      return {
        items,
        lastDoc: scanCursor,
        hasMore,
        fromCache,
        hasPendingWrites: hasPendingWrites || items.some((m) => m.pendingSync),
      };
    }

    if (options.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'members'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map(mapMemberDoc).filter((m) => m.archived !== true);

    if (viewer.role === 'coach' || statusFilter !== 'all' || sportId || coachId) {
      items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
    }

    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((m) => m.pendingSync),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'members');
  }
}

/**
 * Searches ALL authorized members in Firestore (not limited to loaded pages) via fullNameLower,
 * phone, and username prefix queries plus bounded substring fallback.
 */
export async function searchMembersGlobal(
  viewer: UserAccount,
  rawQuery: string,
  filters: {
    statusFilter?: MemberStatusFilter;
    sportId?: string;
    coachId?: string;
  } = {}
): Promise<MemberProfile[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed || viewer.role === 'trainee') return [];

  const normText = normalizeSearchText(trimmed);
  const normUser = normalizeUsername(trimmed);
  const normPhone = normalizeEgyptianPhone(trimmed);
  const isDigitsOnly = /^[0-9]+$/.test(normPhone) && normPhone.length >= 2;
  const membersRef = collection(db, 'members');

  try {
    if (viewer.role === 'admin' || viewer.role === 'staff') {
      const queries: Promise<MemberProfile[]>[] = [
        getDocs(
          query(
            membersRef,
            where('fullNameLower', '>=', normText),
            where('fullNameLower', '<=', `${normText}\uf8ff`),
            limit(30)
          )
        ).then((s) => s.docs.map(mapMemberDoc)),
      ];

      if (/^[a-z0-9._-]+$/.test(normUser)) {
        queries.push(
          getDocs(
            query(
              membersRef,
              where('username', '>=', normUser),
              where('username', '<=', `${normUser}\uf8ff`),
              limit(25)
            )
          ).then((s) => s.docs.map(mapMemberDoc))
        );
      }

      if (isDigitsOnly) {
        queries.push(
          getDocs(
            query(
              membersRef,
              where('phone', '>=', normPhone),
              where('phone', '<=', `${normPhone}\uf8ff`),
              limit(25)
            )
          ).then((s) => s.docs.map(mapMemberDoc))
        );
      }

      const batches = await Promise.all(queries);
      const map = new Map<string, MemberProfile>();
      for (const list of batches) {
        for (const m of list) {
          if (matchesMemberFilters(m, viewer, filters)) {
            map.set(m.id, m);
          }
        }
      }

      if (map.size > 0) {
        return Array.from(map.values()).sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
      }
    }

    // Bounded multi-page scan fallback for substring Arabic names / middle names / Coach RBAC
    const baseConstraints: QueryConstraint[] =
      viewer.role === 'coach'
        ? [where('assignedCoachId', '==', getCoachIdForUser(viewer))]
        : filters.coachId && filters.coachId !== 'all'
          ? [where('assignedCoachId', '==', filters.coachId === 'unassigned' ? '' : filters.coachId)]
          : filters.statusFilter && filters.statusFilter !== 'all'
            ? [where('subscriptionStatus', '==', filters.statusFilter)]
            : [];

    const results: MemberProfile[] = [];
    let scanCursor: DocumentSnapshot | null = null;

    for (let page = 0; page < 5; page++) {
      const pageConstraints: QueryConstraint[] = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(membersRef, ...pageConstraints));
      for (const docSnap of snap.docs) {
        const m = mapMemberDoc(docSnap);
        if (!matchesMemberFilters(m, viewer, filters)) continue;
        const hay = `${m.fullNameLower} ${m.username} ${m.phone} ${normalizeSearchText(m.goal)}`;
        if (
          hay.includes(normText) ||
          m.username.includes(normUser) ||
          (isDigitsOnly && m.phone.includes(normPhone))
        ) {
          results.push(m);
        }
      }

      if (snap.docs.length < 50 || results.length >= 40) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }

    return results.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'members');
  }
}

/**
 * Lists existing trainee user accounts that do NOT yet have a /members/{uid} profile,
 * so Admin/Staff can link a member profile to an existing trainee account without duplicates.
 */
export async function listUnlinkedTraineeAccounts(): Promise<UserAccount[]> {
  try {
    const [traineeUsersSnap, existingMembersSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), where('role', '==', 'trainee'), limit(150))),
      getDocs(query(collection(db, 'members'), limit(300))),
    ]);

    const linkedIds = new Set(existingMembersSnap.docs.map((d) => d.id));
    const unlinked = traineeUsersSnap.docs
      .map((d) => d.data() as UserAccount)
      .filter((u) => u.active && !linkedIds.has(u.uid));

    unlinked.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
    return unlinked;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export interface InitialMeasurementInput {
  weightKg: number;
  heightCm: number;
  bodyFatPct: number;
  waistCm?: number;
  chestCm?: number;
  armCm?: number;
  notes?: string;
}

export interface CreateMemberInput {
  accountMode: 'link_existing' | 'create_new';
  existingTrainee?: UserAccount | null;
  // Required when accountMode === 'create_new'
  username?: string;
  password?: string;
  recoveryEmail?: string;
  mustChangePassword?: boolean;
  // Member profile fields
  fullName: string;
  phone: string;
  photoUrl: string;
  birthDate: string;
  gender: MemberGender;
  goal: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  healthNotes: string;
  coachNotes: string;
  startDate: string;
  assignedCoachId: string;
  assignedCoachName: string;
  sportIds: string[];
  initialMeasurement?: InitialMeasurementInput | null;
}

function assertMemberManagerRole(actor: UserAccount): 'admin' | 'staff' {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('هذه العملية متاحة لمدير النظام وموظفي الاستقبال فقط.');
  }
  return actor.role;
}

function validateMemberCommonFields(input: {
  fullName: string;
  phone: string;
  photoUrl: string;
  birthDate: string;
  gender: MemberGender;
  goal: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  healthNotes: string;
  coachNotes: string;
  startDate: string;
  assignedCoachId: string;
  assignedCoachName: string;
  sportIds: string[];
}) {
  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  const phone = normalizeEgyptianPhone(input.phone);
  const photoUrl = input.photoUrl.trim();
  const birthDate = input.birthDate.trim();
  const goal = input.goal.trim();
  const emergencyContactName = input.emergencyContactName.trim();
  const emergencyContactPhone = input.emergencyContactPhone.trim()
    ? normalizeEgyptianPhone(input.emergencyContactPhone)
    : '';
  const healthNotes = input.healthNotes.trim();
  const coachNotes = input.coachNotes.trim();
  const startDate = input.startDate.trim() || getCairoTodayKey();
  const assignedCoachId = input.assignedCoachId.trim();
  const assignedCoachName = assignedCoachId ? input.assignedCoachName.trim() : '';
  const sportIds = Array.from(new Set(input.sportIds.map((s) => s.trim()).filter(Boolean)));

  if (
    fullName.length < MEMBER_VALIDATION_LIMITS.fullNameMin ||
    fullName.length > MEMBER_VALIDATION_LIMITS.fullNameMax
  ) {
    throw new Error('الاسم الكامل للعضو يجب أن يكون بين حرفين و100 حرف.');
  }
  if (!isValidEgyptianPhone(phone)) {
    throw new Error('رقم الهاتف المصري غير صالح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015).');
  }
  if (photoUrl.length > VALIDATION_LIMITS.photoUrlMax) {
    throw new Error('حجم الصورة الشخصية يتجاوز الحد المسموح.');
  }
  if (birthDate && !MEMBER_VALIDATION_LIMITS.dateRegex.test(birthDate)) {
    throw new Error('صيغة تاريخ الميلاد غير صالحة.');
  }
  if (!['male', 'female', 'unspecified'].includes(input.gender)) {
    throw new Error('يرجى اختيار النوع بشكل صحيح.');
  }
  if (goal.length > MEMBER_VALIDATION_LIMITS.goalMax) {
    throw new Error('الهدف التدريبي يجب ألا يتجاوز 150 حرفاً.');
  }
  if (emergencyContactName.length > MEMBER_VALIDATION_LIMITS.emergencyNameMax) {
    throw new Error('اسم جهة الطوارئ يجب ألا يتجاوز 100 حرف.');
  }
  if (emergencyContactPhone && !isValidEgyptianPhone(emergencyContactPhone)) {
    throw new Error('رقم هاتف الطوارئ يجب أن يكون رقماً مصرياً صحيحاً (11 رقماً).');
  }
  if (healthNotes.length > MEMBER_VALIDATION_LIMITS.healthNotesMax) {
    throw new Error('الملاحظات الصحية يجب ألا تتجاوز 600 حرف.');
  }
  if (coachNotes.length > MEMBER_VALIDATION_LIMITS.coachNotesMax) {
    throw new Error('ملاحظات المدرب يجب ألا تتجاوز 1000 حرف.');
  }
  if (!MEMBER_VALIDATION_LIMITS.dateRegex.test(startDate)) {
    throw new Error('صيغة تاريخ الانضمام غير صالحة.');
  }
  if (sportIds.length > MEMBER_VALIDATION_LIMITS.maxSports) {
    throw new Error('الحد الأقصى للأنشطة المرتبطة بالعضو هو 20 نشاطاً.');
  }

  return {
    fullName,
    fullNameLower,
    phone,
    photoUrl,
    birthDate,
    gender: input.gender,
    goal,
    emergencyContactName,
    emergencyContactPhone,
    healthNotes,
    coachNotes,
    startDate,
    assignedCoachId,
    assignedCoachName,
    sportIds,
  };
}

function validateOptionalCircumference(raw: number | undefined, label: string): number | undefined {
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return undefined;
  const rounded = Math.round(raw * 10) / 10;
  if (
    rounded < MEASUREMENT_VALIDATION_LIMITS.circumferenceMin ||
    rounded > MEASUREMENT_VALIDATION_LIMITS.circumferenceMax
  ) {
    throw new Error(`${label} يجب أن يكون بين 0 و300 سم.`);
  }
  return rounded;
}

function validateMeasurementNumbers(m: InitialMeasurementInput) {
  const weightKg = Math.round(m.weightKg * 10) / 10;
  const heightCm = Number.isFinite(m.heightCm) ? Math.round(m.heightCm * 10) / 10 : 0;
  const bodyFatPct = Number.isFinite(m.bodyFatPct) ? Math.round(m.bodyFatPct * 10) / 10 : 0;
  const waistCm = validateOptionalCircumference(m.waistCm, 'محيط الخصر');
  const chestCm = validateOptionalCircumference(m.chestCm, 'محيط الصدر');
  const armCm = validateOptionalCircumference(m.armCm, 'محيط الذراع');
  const notes = (m.notes || '').trim();

  if (
    !Number.isFinite(weightKg) ||
    weightKg < MEASUREMENT_VALIDATION_LIMITS.weightMin ||
    weightKg > MEASUREMENT_VALIDATION_LIMITS.weightMax
  ) {
    throw new Error('الوزن يجب أن يكون بين 20 و400 كجم.');
  }
  if (
    !Number.isFinite(heightCm) ||
    heightCm < MEASUREMENT_VALIDATION_LIMITS.heightMin ||
    heightCm > MEASUREMENT_VALIDATION_LIMITS.heightMax
  ) {
    throw new Error('الطول يجب أن يكون بين 0 و260 سم.');
  }
  if (
    !Number.isFinite(bodyFatPct) ||
    bodyFatPct < MEASUREMENT_VALIDATION_LIMITS.bodyFatMin ||
    bodyFatPct > MEASUREMENT_VALIDATION_LIMITS.bodyFatMax
  ) {
    throw new Error('نسبة الدهون يجب أن تكون بين 0 و80%.');
  }
  if (notes.length > MEASUREMENT_VALIDATION_LIMITS.notesMax) {
    throw new Error('ملاحظات القياس يجب ألا تتجاوز 300 حرف.');
  }

  return { weightKg, heightCm, bodyFatPct, waistCm, chestCm, armCm, notes };
}

/**
 * Admin or Staff creates a Member profile — either linked to an existing trainee account
 * OR creating a brand-new trainee Firebase Auth account simultaneously via an isolated
 * secondary Firebase App (so Admin/Staff is NEVER logged out).
 */
export async function createMemberWithOptionalAccount(
  actor: UserAccount,
  input: CreateMemberInput
): Promise<string> {
  const actorRole = assertMemberManagerRole(actor);
  const clean = validateMemberCommonFields(input);
  const initialMeasurement = input.initialMeasurement
    ? validateMeasurementNumbers(input.initialMeasurement)
    : null;

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);

  let targetUid = '';
  let username = '';
  let createdNewAuthAccount = false;
  let authEmail = '';
  let loginIndexAuthEmail = '';
  let uHash = '';
  let pHash = '';
  let recoveryEmail = '';
  let effectivePhone = clean.phone;

  if (input.accountMode === 'link_existing') {
    if (!input.existingTrainee) {
      throw new Error('يرجى اختيار حساب متدرب قائم لربطه بملف العضوية.');
    }
    if (input.existingTrainee.role !== 'trainee') {
      throw new Error('يمكن ربط ملف العضوية بحساب متدرب (Trainee) فقط.');
    }
    targetUid = getMemberIdForUser(input.existingTrainee);
    username = input.existingTrainee.username;
    // Keep linked account's canonical login phone unless Admin explicitly swaps it later
    effectivePhone = input.existingTrainee.phone;

    const existingMember = await getMemberById(targetUid);
    if (existingMember) {
      throw new Error('هذا الحساب مرتبط بالفعل بملف عضو قائم في النظام.');
    }
  } else {
    // Creating a new trainee account simultaneously requires an active internet connection for Firebase Auth
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('إنشاء حساب متدرب جديد يتطلب اتصالاً بالإنترنت. يرجى إعادة المحاولة عند عودة الشبكة.');
    }

    username = normalizeUsername(input.username || '');
    const password = input.password || '';
    recoveryEmail = (input.recoveryEmail || '').trim().toLowerCase();

    if (!isValidUsername(username)) {
      throw new Error('اسم المستخدم غير صالح (3-32 حرفاً إنجليزياً أو أرقاماً أو . _ - فقط).');
    }
    if (password.length < VALIDATION_LIMITS.passwordMin || password.length > VALIDATION_LIMITS.passwordMax) {
      throw new Error('كلمة المرور يجب أن تكون بين 8 و72 حرفاً.');
    }
    if (recoveryEmail && !isValidEmail(recoveryEmail)) {
      throw new Error('صيغة البريد الإلكتروني للاسترداد غير صحيحة.');
    }

    [uHash, pHash] = await Promise.all([
      hashUsernameLookup(username),
      hashPhoneLookup(effectivePhone),
    ]);

    const [existingU, existingP] = await Promise.all([
      getDoc(doc(db, 'loginIndex', uHash)),
      getDoc(doc(db, 'loginIndex', pHash)),
    ]);
    if (existingU.exists()) {
      throw new Error('اسم المستخدم مسجل بالفعل لحساب آخر.');
    }
    if (existingP.exists()) {
      throw new Error('رقم الهاتف مسجل بالفعل لحساب آخر.');
    }

    authEmail = recoveryEmail ? recoveryEmail : generateInternalAuthEmail();
    loginIndexAuthEmail = recoveryEmail ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL : authEmail;
    const secondaryAppName = `lsg-member-creator-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
    const secondaryAuth = getAuth(secondaryApp);

    try {
      await setPersistence(secondaryAuth, inMemoryPersistence);
      const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, password);
      targetUid = cred.user.uid;
      createdNewAuthAccount = true;
    } finally {
      await signOut(secondaryAuth).catch(() => undefined);
      await deleteApp(secondaryApp).catch(() => undefined);
    }
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  if (createdNewAuthAccount) {
    batch.set(doc(db, 'users', targetUid), {
      uid: targetUid,
      username,
      phone: effectivePhone,
      fullName: clean.fullName,
      fullNameLower: clean.fullNameLower,
      role: 'trainee',
      active: true,
      authEmail,
      recoveryEmail,
      photoUrl: clean.photoUrl,
      assignedCoachId: clean.assignedCoachId,
      mustChangePassword: input.mustChangePassword !== undefined ? Boolean(input.mustChangePassword) : true,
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
      activeTrainees: increment(1),
      updatedAt: now,
    });

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole,
      action: 'USER_CREATED',
      targetUid,
      targetLabel: `${clean.fullName} (${username})`,
      details: `تم إنشاء حساب متدرب جديد تلقائياً مع ملف العضوية (${effectivePhone}).`,
      createdAt: now,
    });
  } else {
    // Sync operational link fields on existing trainee /users/{uid} doc
    batch.update(doc(db, 'users', targetUid), {
      fullName: clean.fullName,
      fullNameLower: clean.fullNameLower,
      photoUrl: clean.photoUrl,
      assignedCoachId: clean.assignedCoachId,
      updatedAt: now,
    });
  }

  batch.set(doc(db, 'members', targetUid), {
    id: targetUid,
    userUid: targetUid,
    fullName: clean.fullName,
    fullNameLower: clean.fullNameLower,
    phone: effectivePhone,
    username,
    photoUrl: clean.photoUrl,
    birthDate: clean.birthDate,
    gender: clean.gender,
    goal: clean.goal,
    emergencyContactName: clean.emergencyContactName,
    emergencyContactPhone: clean.emergencyContactPhone,
    healthNotes: clean.healthNotes,
    coachNotes: clean.coachNotes,
    startDate: clean.startDate,
    assignedCoachId: clean.assignedCoachId,
    assignedCoachName: clean.assignedCoachName,
    sportIds: clean.sportIds,
    activeSubscriptionId: '',
    subscriptionStatus: 'none',
    subscriptionEndDate: '',
    remainingSessions: 0,
    totalDebtEgp: 0,
    attendanceCount: 0,
    lastAttendanceAt: '',
    latestWeightKg: initialMeasurement ? initialMeasurement.weightKg : 0,
    latestHeightCm: initialMeasurement ? initialMeasurement.heightCm : 0,
    latestBodyFatPct: initialMeasurement ? initialMeasurement.bodyFatPct : 0,
    active: true,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      totalMembers: increment(1),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsDaily', todayKey),
    {
      periodKey: todayKey,
      newMembers: increment(1),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    {
      periodKey: monthKey,
      newMembers: increment(1),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'MEMBER_CREATED',
    targetUid,
    targetLabel: `${clean.fullName} (${effectivePhone})`,
    details: createdNewAuthAccount
      ? `تم إنشاء ملف عضو جديد وحساب دخول مرتبط باسم المستخدم (${username}).`
      : `تم إنشاء ملف عضو وربطه بحساب المتدرب القائم (${username}).`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.CREATE, `members/${targetUid}`);

  // Master Gate on /members/{id}/measurements checks exists(/members/{id}) BEFORE batch commit,
  // so record the optional initial measurement right after the parent member document exists.
  if (initialMeasurement) {
    await recordMemberMeasurement(actor, targetUid, clean.fullName, {
      recordedDate: clean.startDate,
      weightKg: initialMeasurement.weightKg,
      heightCm: initialMeasurement.heightCm,
      bodyFatPct: initialMeasurement.bodyFatPct,
      notes: initialMeasurement.notes || 'قياسات أولية عند التسجيل',
    });
  }

  return targetUid;
}

export interface UpdateMemberInput {
  fullName: string;
  phone: string;
  photoUrl: string;
  birthDate: string;
  gender: MemberGender;
  goal: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  healthNotes: string;
  coachNotes: string;
  startDate: string;
  assignedCoachId: string;
  assignedCoachName: string;
  sportIds: string[];
  active: boolean;
}

/**
 * Admin or Staff updates a Member profile and syncs operational fields on /users/{uid}.
 * Only Admin may swap the login phone in /loginIndex.
 */
export async function updateMemberProfile(
  actor: UserAccount,
  existingMember: MemberProfile,
  input: UpdateMemberInput
): Promise<void> {
  const actorRole = assertMemberManagerRole(actor);
  const clean = validateMemberCommonFields(input);

  const phoneChanged = clean.phone !== existingMember.phone;
  if (phoneChanged && actorRole !== 'admin') {
    throw new Error('تعديل رقم الهاتف المسجل للدخول متاح لمدير النظام فقط.');
  }

  let oldPHash = '';
  let newPHash = '';
  let authEmailForSwap = '';

  if (phoneChanged && actorRole === 'admin') {
    [oldPHash, newPHash] = await Promise.all([
      hashPhoneLookup(existingMember.phone),
      hashPhoneLookup(clean.phone),
    ]);
    const existingPhoneIndex = await getDoc(doc(db, 'loginIndex', newPHash));
    if (existingPhoneIndex.exists()) {
      throw new Error('رقم الهاتف الجديد مسجل بالفعل لحساب آخر.');
    }
    const userSnap = await getDoc(doc(db, 'users', existingMember.userUid));
    if (userSnap.exists()) {
      authEmailForSwap = String(userSnap.data().authEmail || '');
    }
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'members', existingMember.id), {
    fullName: clean.fullName,
    fullNameLower: clean.fullNameLower,
    phone: clean.phone,
    photoUrl: clean.photoUrl,
    birthDate: clean.birthDate,
    gender: clean.gender,
    goal: clean.goal,
    emergencyContactName: clean.emergencyContactName,
    emergencyContactPhone: clean.emergencyContactPhone,
    healthNotes: clean.healthNotes,
    coachNotes: clean.coachNotes,
    startDate: clean.startDate,
    assignedCoachId: clean.assignedCoachId,
    assignedCoachName: clean.assignedCoachName,
    sportIds: clean.sportIds,
    active: input.active,
    updatedAt: now,
  });

  const userUpdates: Record<string, unknown> = {
    fullName: clean.fullName,
    fullNameLower: clean.fullNameLower,
    photoUrl: clean.photoUrl,
    assignedCoachId: clean.assignedCoachId,
    updatedAt: now,
  };
  if (phoneChanged && actorRole === 'admin') {
    userUpdates.phone = clean.phone;
  }

  batch.update(doc(db, 'users', existingMember.userUid), userUpdates);

  if (phoneChanged && actorRole === 'admin' && authEmailForSwap) {
    const indexAuthEmail = isInternalAuthEmail(authEmailForSwap)
      ? authEmailForSwap
      : EMAIL_LOGIN_SENTINEL_AUTH_EMAIL;
    batch.delete(doc(db, 'loginIndex', oldPHash));
    batch.set(doc(db, 'loginIndex', newPHash), {
      authEmail: indexAuthEmail,
      lookupType: 'phone',
      updatedAt: now,
    });
  }

  const activeChanged = input.active !== existingMember.active;
  const auditAction = activeChanged
    ? input.active
      ? 'MEMBER_ENABLED'
      : 'MEMBER_DISABLED'
    : 'MEMBER_UPDATED';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: auditAction,
    targetUid: existingMember.id,
    targetLabel: `${clean.fullName} (${clean.phone})`,
    details: activeChanged
      ? input.active
        ? `تمت إعادة تفعيل ملف العضو "${clean.fullName}".`
        : `تم أرشفة/تعطيل ملف العضو "${clean.fullName}".`
      : `تم تحديث بيانات ملف العضو "${clean.fullName}".`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `members/${existingMember.id}`);
}

/**
 * Updates coachNotes on a member profile (allowed for Admin, Staff, and the Assigned Coach).
 */
export async function updateMemberCoachNotes(
  actor: UserAccount,
  member: MemberProfile,
  rawNotes: string
): Promise<void> {
  if (
    actor.role !== 'admin' &&
    actor.role !== 'staff' &&
    !(actor.role === 'coach' && member.assignedCoachId === getCoachIdForUser(actor))
  ) {
    throw new Error('غير مصرح لك بتعديل ملاحظات المدرب لهذا العضو.');
  }

  const coachNotes = rawNotes.trim();
  if (coachNotes.length > MEMBER_VALIDATION_LIMITS.coachNotesMax) {
    throw new Error('ملاحظات المدرب يجب ألا تتجاوز 1000 حرف.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'members', member.id), {
    coachNotes,
    updatedAt: now,
  });

  // Match firestore.rules audit action whitelist per role
  const action = actor.role === 'staff' ? 'MEMBER_UPDATED' : 'COACH_NOTE_UPDATED';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    action,
    targetUid: member.id,
    targetLabel: member.fullName,
    details: 'تم تحديث ملاحظات المدرب والتوصيات التدريبية للعضو.',
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `members/${member.id}`);
}

/**
 * Trainee updates their own profile photo on both /users/{uid} and /members/{uid}.
 */
export async function updateOwnMemberPhoto(
  trainee: UserAccount,
  photoUrl: string
): Promise<void> {
  if (photoUrl.length > VALIDATION_LIMITS.photoUrlMax) {
    throw new Error('حجم الصورة يتجاوز الحد المسموح.');
  }

  const memberId = getMemberIdForUser(trainee);
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'users', trainee.uid), {
    photoUrl,
    updatedAt: now,
  });
  batch.update(doc(db, 'members', memberId), {
    photoUrl,
    updatedAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `members/${memberId}`);
}

/**
 * Lists body measurements history for a member (honoring RBAC Master Gate where memberId == memberId).
 */
export async function listMemberMeasurements(memberId: string): Promise<BodyMeasurement[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'members', memberId, 'measurements'),
        where('memberId', '==', memberId),
        limit(60)
      )
    );
    const items = snap.docs.map(mapMeasurementDoc);
    items.sort((a, b) => {
      const dateCmp = a.recordedDate.localeCompare(b.recordedDate);
      if (dateCmp !== 0) return dateCmp;
      const tA = a.createdAt?.toMillis() ?? 0;
      const tB = b.createdAt?.toMillis() ?? 0;
      return tA - tB;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `members/${memberId}/measurements`);
  }
}

export interface RecordMeasurementInput {
  recordedDate: string;
  weightKg: number;
  heightCm: number;
  bodyFatPct: number;
  waistCm?: number;
  chestCm?: number;
  armCm?: number;
  notes: string;
}

/**
 * Records a new body measurement in /members/{memberId}/measurements/{id} (append-only),
 * updates latest snapshot fields on /members/{memberId}, and logs MEASUREMENT_RECORDED.
 * Permitted for Admin, Staff, Assigned Coach, and the Trainee themselves.
 */
export async function recordMemberMeasurement(
  actor: UserAccount,
  memberId: string,
  memberName: string,
  input: RecordMeasurementInput
): Promise<string> {
  const isTraineeSelf = actor.role === 'trainee' && getMemberIdForUser(actor) === memberId;
  if (actor.role !== 'admin' && actor.role !== 'staff' && actor.role !== 'coach' && !isTraineeSelf) {
    throw new Error('تسجيل القياسات البدنية متاح للإدارة والموظفين والمدرب المعيّن أو المتدرب لنفسه فقط.');
  }

  const recordedDate = input.recordedDate.trim() || getCairoTodayKey();
  if (!MEMBER_VALIDATION_LIMITS.dateRegex.test(recordedDate)) {
    throw new Error('صيغة تاريخ القياس غير صالحة.');
  }

  const clean = validateMeasurementNumbers(input);
  const measurementRef = doc(collection(db, 'members', memberId, 'measurements'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  const measurementDoc: Record<string, unknown> = {
    id: measurementRef.id,
    memberId,
    recordedDate,
    weightKg: clean.weightKg,
    heightCm: clean.heightCm,
    bodyFatPct: clean.bodyFatPct,
    notes: clean.notes,
    recordedBy: actor.uid,
    recordedByRole: actor.role,
    createdAt: now,
  };
  if (clean.waistCm !== undefined) measurementDoc.waistCm = clean.waistCm;
  if (clean.chestCm !== undefined) measurementDoc.chestCm = clean.chestCm;
  if (clean.armCm !== undefined) measurementDoc.armCm = clean.armCm;

  batch.set(measurementRef, measurementDoc);

  // Only touches fields permitted across Admin/Staff Tier 1, Coach Tier 2, and Trainee Tier 3
  const memberSnapshotUpdate: Record<string, unknown> = {
    latestWeightKg: clean.weightKg,
    updatedAt: now,
  };
  if (clean.heightCm > 0) {
    memberSnapshotUpdate.latestHeightCm = clean.heightCm;
  }
  if (clean.bodyFatPct > 0) {
    memberSnapshotUpdate.latestBodyFatPct = clean.bodyFatPct;
  }

  batch.update(doc(db, 'members', memberId), memberSnapshotUpdate);

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'MEASUREMENT_RECORDED',
    targetUid: memberId,
    targetLabel: memberName,
    details: `تم تسجيل قياس جديد (${recordedDate}): الوزن ${clean.weightKg} كجم${
      clean.bodyFatPct > 0 ? `، الدهون ${clean.bodyFatPct}%` : ''
    }${clean.waistCm ? `، الخصر ${clean.waistCm} سم` : ''}.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `members/${memberId}/measurements/${measurementRef.id}`
  );
  return measurementRef.id;
}

/**
 * Updates fitness goal and/or target weight (Admin, Staff, Assigned Coach, or Trainee self).
 */
export async function updateMemberFitnessGoal(
  actor: UserAccount,
  memberId: string,
  input: { goal?: string; goalWeightKg: number }
): Promise<{ queuedOffline: boolean }> {
  const isTraineeSelf = actor.role === 'trainee' && getMemberIdForUser(actor) === memberId;
  if (actor.role !== 'admin' && actor.role !== 'staff' && actor.role !== 'coach' && !isTraineeSelf) {
    throw new Error('لا تملك صلاحية تعديل الهدف التدريبي لهذا العضو.');
  }

  const goalWeightKg = Number.isFinite(input.goalWeightKg)
    ? Math.round(input.goalWeightKg * 10) / 10
    : 0;
  if (goalWeightKg < 0 || goalWeightKg > MEASUREMENT_VALIDATION_LIMITS.weightMax) {
    throw new Error('الوزن المستهدف يجب أن يكون بين 0 و400 كجم.');
  }

  const payload: Record<string, unknown> = {
    goalWeightKg,
    updatedAt: serverTimestamp(),
  };

  // Note: Coach Tier 2 rule permits goalWeightKg (not goal), while Trainee Tier 3 & Admin/Staff allow goal & goalWeightKg.
  if (actor.role !== 'coach' && input.goal !== undefined) {
    const cleanGoal = input.goal.trim();
    if (cleanGoal.length > MEMBER_VALIDATION_LIMITS.goalMax) {
      throw new Error('الهدف التدريبي يجب ألا يتجاوز 150 حرفاً.');
    }
    payload.goal = cleanGoal;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'members', memberId), payload);
  return commitBatchWithSyncState(batch, OperationType.UPDATE, `members/${memberId}`);
}

/**
 * Read-only subscriptions history for a member (honoring Coach assignedCoachId & Trainee memberId rules).
 */
export async function listMemberSubscriptionsReadOnly(
  viewer: UserAccount,
  memberId: string
): Promise<MemberSubscriptionRecord[]> {
  const constraints: QueryConstraint[] = [where('memberId', '==', memberId)];
  if (viewer.role === 'coach') {
    constraints.push(where('assignedCoachId', '==', getCoachIdForUser(viewer)));
  }
  constraints.push(limit(30));

  try {
    const snap = await getDocs(query(collection(db, 'subscriptions'), ...constraints));
    const items = snap.docs.map((d) => ({
      ...(d.data() as Omit<MemberSubscriptionRecord, 'pendingSync'>),
      id: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }));
    items.sort((a, b) => b.startDate.localeCompare(a.startDate));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptions');
  }
}

/**
 * Read-only payments history for a member (Admin, Staff, and own Trainee — Coaches have no payment access).
 */
export async function listMemberPaymentsReadOnly(
  viewer: UserAccount,
  memberId: string
): Promise<PaymentRecord[]> {
  if (viewer.role === 'coach') return [];
  if (viewer.role === 'trainee' && getMemberIdForUser(viewer) !== memberId) return [];

  try {
    const snap = await getDocs(
      query(collection(db, 'payments'), where('memberId', '==', memberId), limit(40))
    );
    const items = snap.docs.map((d) => ({
      ...(d.data() as Omit<PaymentRecord, 'pendingSync'>),
      id: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }));
    items.sort((a, b) => {
      const dateCmp = b.paymentDate.localeCompare(a.paymentDate);
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0);
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payments');
  }
}

/**
 * Read-only installments schedule for a member (Admin, Staff, and own Trainee — Coaches have no finance access).
 */
export async function listMemberInstallmentsReadOnly(
  viewer: UserAccount,
  memberId: string
): Promise<InstallmentRecord[]> {
  if (viewer.role === 'coach') return [];
  if (viewer.role === 'trainee' && getMemberIdForUser(viewer) !== memberId) return [];

  try {
    const snap = await getDocs(
      query(collection(db, 'installments'), where('memberId', '==', memberId), limit(60))
    );
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as Omit<InstallmentRecord, 'pendingSync'>),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((i) => i.status !== 'cancelled');
    items.sort(
      (a, b) => a.dueDate.localeCompare(b.dueDate) || a.installmentNumber - b.installmentNumber
    );
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'installments');
  }
}

