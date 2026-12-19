import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  inMemoryPersistence,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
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
import { auth, db, firebaseConfig, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  canGrantPermissionMap,
  diffPermissions,
  hasPermission,
  isSuperAdminUser,
  PERMISSION_BY_ID,
  sanitizePermissionsForRole,
  type PermissionsMap,
} from '../config/permissions';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  ROLE_LABELS_AR,
  SYSTEM_SETTINGS_DEFAULTS,
  type AccountsSummary,
  type AuditAction,
  type AuditLogEntry,
  type SystemSettings,
  type UserAccount,
  type UserRole,
} from '../types/auth';
import {
  EMAIL_LOGIN_SENTINEL_AUTH_EMAIL,
  generateInternalAuthEmail,
  hashPhoneLookup,
  hashUsernameLookup,
  isInternalAuthEmail,
  isValidEgyptianPhone,
  isValidEmail,
  isValidUsername,
  normalizeEgyptianPhone,
  normalizeSearchText,
  normalizeUsername,
  toWesternDigits,
  VALIDATION_LIMITS,
} from '../utils/validation';

function summaryFieldForRole(role: UserRole): keyof Pick<
  AccountsSummary,
  'activeAdmins' | 'activeStaff' | 'activeCoaches' | 'activeTrainees'
> {
  switch (role) {
    case 'admin':
      return 'activeAdmins';
    case 'staff':
      return 'activeStaff';
    case 'coach':
      return 'activeCoaches';
    case 'trainee':
      return 'activeTrainees';
  }
}

export async function checkSystemInitialized(): Promise<boolean> {
  const path = 'system/setup';
  try {
    const snap = await getDoc(doc(db, 'system', 'setup'));
    return snap.exists() && snap.data()?.initialized === true;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getSystemSettings(): Promise<SystemSettings | null> {
  const path = 'system/settings';
  try {
    const snap = await getDoc(doc(db, 'system', 'settings'));
    if (!snap.exists()) return null;
    return snap.data() as SystemSettings;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getAccountsSummary(): Promise<AccountsSummary | null> {
  const path = 'summary/accounts';
  try {
    const snap = await getDoc(doc(db, 'summary', 'accounts'));
    if (!snap.exists()) return null;
    return snap.data() as AccountsSummary;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface FirstAdminSetupInput {
  fullName: string;
  username: string;
  phone: string;
  recoveryEmail?: string;
  password: string;
  gymName?: string;
}

/**
 * One-time secure first-run bootstrap for the initial Admin account.
 * Always uses an opaque internal authEmail so personal recoveryEmail is NEVER placed in loginIndex.
 */
export async function bootstrapFirstAdmin(input: FirstAdminSetupInput): Promise<void> {
  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  const username = normalizeUsername(input.username);
  const phone = normalizeEgyptianPhone(input.phone);
  const recoveryEmail = (input.recoveryEmail || '').trim().toLowerCase();
  const gymName = (input.gymName || 'LIFE STYLE GYM').trim();

  if (fullName.length < VALIDATION_LIMITS.fullNameMin || fullName.length > VALIDATION_LIMITS.fullNameMax) {
    throw new Error('يرجى إدخال الاسم الكامل بشكل صحيح (من 2 إلى 100 حرف).');
  }
  if (!isValidUsername(username)) {
    throw new Error('اسم المستخدم يجب أن يكون بالإنجليزية (3-32 حرفاً، أحرف وأرقام و . _ - فقط).');
  }
  if (!isValidEgyptianPhone(phone)) {
    throw new Error('يرجى إدخال رقم موبايل مصري صحيح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015).');
  }
  if (recoveryEmail && !isValidEmail(recoveryEmail)) {
    throw new Error('صيغة البريد الإلكتروني للاسترداد غير صحيحة.');
  }
  if (input.password.length < VALIDATION_LIMITS.passwordMin) {
    throw new Error('كلمة المرور يجب أن لا تقل عن 8 أحرف.');
  }

  const alreadyInitialized = await checkSystemInitialized();
  if (alreadyInitialized) {
    throw new Error('تم تهيئة النظام بالفعل من قبل. يرجى تسجيل الدخول بحسابك.');
  }

  // If a real email is provided, register it in Firebase Auth for native sendPasswordResetEmail,
  // while keeping public /loginIndex strictly non-PII with an opaque sentinel.
  const authEmail = recoveryEmail ? recoveryEmail : generateInternalAuthEmail();
  const loginIndexAuthEmail = recoveryEmail ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL : authEmail;
  const cred = await createUserWithEmailAndPassword(auth, authEmail, input.password);
  const uid = cred.user.uid;

  const [uHash, pHash] = await Promise.all([
    hashUsernameLookup(username),
    hashPhoneLookup(phone),
  ]);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(doc(db, 'system', 'setup'), {
    initialized: true,
    firstAdminUid: uid,
    initializedAt: now,
  });

  batch.set(doc(db, 'system', 'settings'), {
    gymName,
    gymNameEn: 'LIFE STYLE GYM',
    phone,
    address: 'القاهرة، مصر',
    timezone: 'Africa/Cairo',
    currency: 'EGP',
    workingHours: 'يومياً من 7:00 صباحاً حتى 12:00 منتصف الليل',
    joinFormEnabled: SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled,
    joinFormWelcomeText: SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText,
    joinFormRetentionDays: SYSTEM_SETTINGS_DEFAULTS.joinFormRetentionDays,
    whatsappTemplateJoinReply: SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateJoinReply,
    updatedAt: now,
    updatedBy: uid,
  });

  batch.set(doc(db, 'system', 'publicProfile'), {
    gymName,
    gymNameEn: 'LIFE STYLE GYM',
    phone,
    address: 'القاهرة، مصر',
    workingHours: 'يومياً من 7:00 صباحاً حتى 12:00 منتصف الليل',
    joinFormEnabled: SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled,
    joinFormWelcomeText: SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText,
    updatedAt: now,
  });

  batch.set(doc(db, 'admins', uid), {
    uid,
    active: true,
    createdAt: now,
    createdBy: uid,
  });

  batch.set(doc(db, 'users', uid), {
    uid,
    username,
    phone,
    fullName,
    fullNameLower,
    role: 'admin',
    superAdmin: true,
    active: true,
    authEmail,
    recoveryEmail,
    photoUrl: '',
    assignedCoachId: '',
    mustChangePassword: false,
    leaderboardOptIn: false,
    notes: '',
    createdAt: now,
    updatedAt: now,
    createdBy: uid,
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

  batch.set(doc(db, 'summary', 'accounts'), {
    totalUsers: 1,
    activeAdmins: 1,
    activeSuperAdmins: 1,
    activeStaff: 0,
    activeCoaches: 0,
    activeTrainees: 0,
    disabledUsers: 0,
    updatedAt: now,
  });

  const auditRef = doc(collection(db, 'auditLogs'));
  batch.set(auditRef, {
    actorUid: uid,
    actorName: fullName,
    actorRole: 'admin',
    action: 'SYSTEM_INITIALIZED',
    targetUid: uid,
    targetLabel: `${fullName} (${username})`,
    details: 'تم إعداد النظام لأول مرة وإنشاء حساب المدير الرئيسي.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    await signOut(auth).catch(() => undefined);
    handleFirestoreError(error, OperationType.WRITE, 'system/setup');
  }
}

/**
 * Logs in a user by Email, Username, or Egyptian Phone + Password.
 * - Real email logins authenticate directly via Firebase Auth without touching /loginIndex.
 * - Username/phone logins resolve via SHA-256 hashed /loginIndex/{hash} -> opaque authEmail (zero PII).
 */
export async function loginWithIdentifier(identifier: string, password: string): Promise<UserAccount> {
  const raw = identifier.trim();
  if (!raw || !password) {
    throw new Error('يرجى إدخال اسم المستخدم أو رقم الهاتف أو البريد الإلكتروني وكلمة المرور.');
  }

  let resolvedAuthEmail = '';
  if (raw.includes('@')) {
    const cleanEmail = raw.toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      throw new Error('بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني وكلمة المرور.');
    }
    resolvedAuthEmail = cleanEmail;
  } else {
    const normalizedPhone = normalizeEgyptianPhone(raw);
    const isPhone = isValidEgyptianPhone(normalizedPhone);
    const lookupHash = isPhone
      ? await hashPhoneLookup(normalizedPhone)
      : await hashUsernameLookup(raw);

    const path = `loginIndex/${lookupHash}`;
    try {
      const snap = await getDoc(doc(db, 'loginIndex', lookupHash));
      if (snap.exists()) {
        resolvedAuthEmail = String(snap.data().authEmail || '');
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (!resolvedAuthEmail) {
      throw new Error('بيانات الدخول غير صحيحة. تأكد من اسم المستخدم أو رقم الهاتف وكلمة المرور.');
    }
    if (resolvedAuthEmail === EMAIL_LOGIN_SENTINEL_AUTH_EMAIL) {
      throw new Error(
        'تعذر الدخول بهذا المعرّف. إذا كان حسابك مرتبطاً ببريد إلكتروني حقيقي، يرجى تسجيل الدخول بالبريد الإلكتروني نفسه.'
      );
    }
  }

  const cred = await signInWithEmailAndPassword(auth, resolvedAuthEmail, password);
  const uid = cred.user.uid;

  const userPath = `users/${uid}`;
  let userSnap: DocumentSnapshot;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    await signOut(auth).catch(() => undefined);
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!userSnap.exists()) {
    await signOut(auth).catch(() => undefined);
    throw new Error('لم يتم العثور على صلاحية لهذا الحساب داخل النظام. يرجى مراجعة الإدارة.');
  }

  const account = userSnap.data() as UserAccount;
  if (!account.active) {
    await signOut(auth).catch(() => undefined);
    throw new Error('تم تعطيل هذا الحساب من قبل إدارة النادي. يرجى التواصل مع الإدارة.');
  }

  return account;
}

export interface CreateAccountInput {
  fullName: string;
  username: string;
  phone: string;
  role: UserRole;
  superAdmin?: boolean;
  permissions?: PermissionsMap;
  presetId?: string;
  presetName?: string;
  password: string;
  recoveryEmail?: string;
  assignedCoachId?: string;
  mustChangePassword?: boolean;
  notes?: string;
}

function buildPermissionDiffSummary(
  before: PermissionsMap | undefined,
  after: PermissionsMap | undefined
): string {
  const { added, removed } = diffPermissions(before, after);
  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(`إضافة: ${added.map((k) => PERMISSION_BY_ID[k].label).join('، ')}`);
  }
  if (removed.length > 0) {
    parts.push(`سحب: ${removed.map((k) => PERMISSION_BY_ID[k].label).join('، ')}`);
  }
  return parts.join(' | ');
}

/**
 * Admin creates a new account using an isolated secondary Firebase App instance
 * with inMemoryPersistence so the Admin session is NEVER interrupted or logged out.
 * Always stores an opaque internal authEmail in Firebase Auth & loginIndex.
 */
export async function createAccountAsAdmin(
  adminProfile: UserAccount,
  input: CreateAccountInput
): Promise<string> {
  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  const username = normalizeUsername(input.username);
  const phone = normalizeEgyptianPhone(input.phone);
  const recoveryEmail = (input.recoveryEmail || '').trim().toLowerCase();
  const assignedCoachId = input.role === 'trainee' ? (input.assignedCoachId || '').trim() : '';
  const notes = (input.notes || '').trim();

  const isActorSuperAdmin = isSuperAdminUser(adminProfile);
  const isActorAdmin = adminProfile.role === 'admin';
  const canManageUsers = isActorAdmin || hasPermission(adminProfile, 'users.manage');

  if (!canManageUsers) {
    throw new Error('ليست لديك صلاحية إنشاء حسابات.');
  }
  if (input.role === 'admin' && !isActorSuperAdmin) {
    throw new Error('إنشاء حساب مدير نادي أو مدير نظام متاح لمدير النظام فقط.');
  }

  const nextSuperAdmin = input.role === 'admin' && isActorSuperAdmin && Boolean(input.superAdmin);
  const cleanPermissions =
    input.role === 'staff' || input.role === 'coach'
      ? sanitizePermissionsForRole(input.role, input.permissions)
      : {};
  const presetId =
    input.role === 'staff' || input.role === 'coach' ? (input.presetId || '').trim() : '';
  const presetName =
    input.role === 'staff' || input.role === 'coach' ? (input.presetName || '').trim() : '';

  if (!isActorAdmin && !canGrantPermissionMap(adminProfile, {}, cleanPermissions)) {
    throw new Error('لا يمكنك منح صلاحية لا تملكها في حسابك.');
  }

  if (fullName.length < VALIDATION_LIMITS.fullNameMin || fullName.length > VALIDATION_LIMITS.fullNameMax) {
    throw new Error('يرجى إدخال الاسم الكامل (من 2 إلى 100 حرف).');
  }
  if (!isValidUsername(username)) {
    throw new Error('اسم المستخدم غير صالح (3-32 حرفاً إنجليزياً أو أرقاماً أو . _ - فقط).');
  }
  if (!isValidEgyptianPhone(phone)) {
    throw new Error('رقم الهاتف المصري غير صالح (11 رقماً يبدأ بـ 010/011/012/015).');
  }
  if (recoveryEmail && !isValidEmail(recoveryEmail)) {
    throw new Error('البريد الإلكتروني للاسترداد غير صالح.');
  }
  if (input.password.length < VALIDATION_LIMITS.passwordMin) {
    throw new Error('كلمة المرور يجب أن لا تقل عن 8 أحرف.');
  }

  const [uHash, pHash] = await Promise.all([
    hashUsernameLookup(username),
    hashPhoneLookup(phone),
  ]);

  try {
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
  } catch (error) {
    if (error instanceof Error && /[\u0600-\u06FF]/.test(error.message)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, 'loginIndex');
  }

  // Use real recoveryEmail in Firebase Auth when provided (so sendPasswordResetEmail works natively),
  // while NEVER placing personal emails inside public /loginIndex.
  const authEmail = recoveryEmail ? recoveryEmail : generateInternalAuthEmail();
  const loginIndexAuthEmail = recoveryEmail ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL : authEmail;
  const shouldForceChange =
    input.mustChangePassword !== undefined ? Boolean(input.mustChangePassword) : true;

  const secondaryAppName = `lsg-admin-creator-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);

  let newUid = '';
  try {
    await setPersistence(secondaryAuth, inMemoryPersistence);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, input.password);
    newUid = cred.user.uid;
  } finally {
    await signOut(secondaryAuth).catch(() => undefined);
    await deleteApp(secondaryApp).catch(() => undefined);
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  const newUserDoc: Record<string, unknown> = {
    uid: newUid,
    username,
    phone,
    fullName,
    fullNameLower,
    role: input.role,
    active: true,
    authEmail,
    recoveryEmail,
    photoUrl: '',
    assignedCoachId,
    mustChangePassword: shouldForceChange,
    leaderboardOptIn: false,
    notes,
    createdAt: now,
    updatedAt: now,
    createdBy: adminProfile.uid,
  };
  if (input.role === 'admin') {
    newUserDoc.superAdmin = nextSuperAdmin;
  }
  if (input.role === 'staff' || input.role === 'coach') {
    newUserDoc.permissions = cleanPermissions;
    newUserDoc.presetId = presetId;
    newUserDoc.presetName = presetName;
  }

  batch.set(doc(db, 'users', newUid), newUserDoc);

  if (input.role === 'admin') {
    batch.set(doc(db, 'admins', newUid), {
      uid: newUid,
      active: true,
      createdAt: now,
      createdBy: adminProfile.uid,
    });
  }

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

  const summaryUpdate: Record<string, unknown> = {
    totalUsers: increment(1),
    [summaryFieldForRole(input.role)]: increment(1),
    updatedAt: now,
  };
  if (nextSuperAdmin) {
    summaryUpdate.activeSuperAdmins = increment(1);
  }
  batch.update(doc(db, 'summary', 'accounts'), summaryUpdate);

  const permCount = Object.keys(cleanPermissions).length;
  const presetSuffix = presetName ? `، قالب: ${presetName}` : '';
  const permSuffix =
    input.role === 'staff' || input.role === 'coach'
      ? ` (${permCount} صلاحية مفعلة${presetSuffix})`
      : nextSuperAdmin
        ? ' (مدير النظام)'
        : '';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: adminProfile.role,
    action: 'USER_CREATED',
    targetUid: newUid,
    targetLabel: `${fullName} (${username})`,
    details: `تم إنشاء حساب بدور (${ROLE_LABELS_AR[input.role]})${permSuffix} وهاتف ${phone}.`.slice(0, 500),
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${newUid}`);
  }

  return newUid;
}

export interface UpdateAccountInput {
  fullName: string;
  username: string;
  phone: string;
  role: UserRole;
  superAdmin?: boolean;
  permissions?: PermissionsMap;
  presetId?: string;
  presetName?: string;
  recoveryEmail: string;
  assignedCoachId: string;
  mustChangePassword: boolean;
  notes: string;
}

export async function updateAccountAsAdmin(
  adminProfile: UserAccount,
  targetUser: UserAccount,
  input: UpdateAccountInput
): Promise<void> {
  const isSelf = targetUser.uid === adminProfile.uid;
  const isActorSuperAdmin = isSuperAdminUser(adminProfile);
  const isActorAdmin = adminProfile.role === 'admin';
  const canManageUsers = isActorAdmin || hasPermission(adminProfile, 'users.manage');

  if (!canManageUsers && !isSelf) {
    throw new Error('ليست لديك صلاحية تعديل هذا الحساب.');
  }
  if (!isSelf && targetUser.role === 'admin' && !isActorSuperAdmin) {
    throw new Error('تعديل حسابات المديرين متاح لمدير النظام فقط.');
  }
  if (!isSelf && input.role === 'admin' && !isActorSuperAdmin) {
    throw new Error('ترقية حساب إلى مدير نادي متاح لمدير النظام فقط.');
  }

  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  const username = normalizeUsername(input.username);
  const phone = normalizeEgyptianPhone(input.phone);
  const recoveryEmail = input.recoveryEmail.trim().toLowerCase();
  const assignedCoachId = input.role === 'trainee' ? input.assignedCoachId.trim() : '';
  const notes = input.notes.trim();

  if (isSelf && input.role !== targetUser.role) {
    throw new Error('لا يمكنك تعديل دورك أو صلاحياتك الخاصة.');
  }
  if (fullName.length < VALIDATION_LIMITS.fullNameMin || fullName.length > VALIDATION_LIMITS.fullNameMax) {
    throw new Error('يرجى إدخال الاسم الكامل (من 2 إلى 100 حرف).');
  }
  if (isActorAdmin && !isValidUsername(username)) {
    throw new Error('اسم المستخدم غير صالح.');
  }
  if (!isValidEgyptianPhone(phone)) {
    throw new Error('رقم الهاتف المصري غير صالح.');
  }
  if (recoveryEmail && !isValidEmail(recoveryEmail)) {
    throw new Error('صيغة البريد الإلكتروني غير صالحة.');
  }

  const usernameChanged = isActorAdmin && username !== targetUser.username;
  const phoneChanged = phone !== targetUser.phone;
  const roleChanged = !isSelf && input.role !== targetUser.role;

  const beforePerms =
    targetUser.role === 'staff' || targetUser.role === 'coach'
      ? sanitizePermissionsForRole(targetUser.role, targetUser.permissions as PermissionsMap | undefined)
      : {};
  const nextPerms =
    input.role === 'staff' || input.role === 'coach'
      ? sanitizePermissionsForRole(input.role, input.permissions)
      : {};
  const permsDiff = diffPermissions(beforePerms, nextPerms);
  const permsChanged =
    !isSelf &&
    (input.role === 'staff' || input.role === 'coach') &&
    (permsDiff.added.length > 0 || permsDiff.removed.length > 0 || !targetUser.permissions);

  if (!isSelf && !isActorAdmin && !canGrantPermissionMap(adminProfile, beforePerms, nextPerms)) {
    throw new Error('لا يمكنك منح صلاحية لا تملكها في حسابك.');
  }

  const prevSuperAdmin = targetUser.role === 'admin' && targetUser.superAdmin === true;
  const nextSuperAdmin =
    !isSelf && input.role === 'admin' && isActorSuperAdmin
      ? Boolean(input.superAdmin)
      : prevSuperAdmin;
  const superAdminChanged = !isSelf && isActorSuperAdmin && prevSuperAdmin !== nextSuperAdmin;

  const [oldUHash, newUHash, oldPHash, newPHash] = await Promise.all([
    hashUsernameLookup(targetUser.username),
    hashUsernameLookup(username),
    hashPhoneLookup(targetUser.phone),
    hashPhoneLookup(phone),
  ]);

  if (usernameChanged) {
    const existingU = await getDoc(doc(db, 'loginIndex', newUHash));
    if (existingU.exists()) {
      throw new Error('اسم المستخدم الجديد مستخدم بالفعل.');
    }
  }
  if (phoneChanged) {
    const existingP = await getDoc(doc(db, 'loginIndex', newPHash));
    if (existingP.exists()) {
      throw new Error('رقم الهاتف الجديد مسجل بالفعل لحساب آخر.');
    }
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  const updatePayload: Record<string, unknown> = {
    fullName,
    fullNameLower,
    phone,
    recoveryEmail,
    notes,
    updatedAt: now,
  };

  if (isActorAdmin) {
    updatePayload.username = username;
  }

  if (!isSelf) {
    updatePayload.role = input.role;
    updatePayload.assignedCoachId = assignedCoachId;
    if (isActorAdmin) {
      updatePayload.mustChangePassword = input.mustChangePassword;
    }
    if (input.role === 'staff' || input.role === 'coach') {
      updatePayload.permissions = nextPerms;
      updatePayload.presetId = (input.presetId || '').trim();
      updatePayload.presetName = (input.presetName || '').trim();
    } else {
      updatePayload.permissions = {};
      updatePayload.presetId = '';
      updatePayload.presetName = '';
    }
    if (isActorSuperAdmin) {
      updatePayload.superAdmin = input.role === 'admin' ? nextSuperAdmin : false;
    }
  }

  batch.update(doc(db, 'users', targetUser.uid), updatePayload);

  const indexAuthEmail = isInternalAuthEmail(targetUser.authEmail)
    ? targetUser.authEmail
    : EMAIL_LOGIN_SENTINEL_AUTH_EMAIL;

  if (usernameChanged) {
    batch.delete(doc(db, 'loginIndex', oldUHash));
    batch.set(doc(db, 'loginIndex', newUHash), {
      authEmail: indexAuthEmail,
      lookupType: 'username',
      updatedAt: now,
    });
  }

  if (phoneChanged) {
    batch.delete(doc(db, 'loginIndex', oldPHash));
    batch.set(doc(db, 'loginIndex', newPHash), {
      authEmail: indexAuthEmail,
      lookupType: 'phone',
      updatedAt: now,
    });
  }

  const summaryUpdate: Record<string, unknown> = { updatedAt: now };
  let shouldUpdateSummary = false;

  if (roleChanged) {
    if (input.role === 'admin') {
      batch.set(doc(db, 'admins', targetUser.uid), {
        uid: targetUser.uid,
        active: targetUser.active,
        createdAt: now,
        createdBy: adminProfile.uid,
      });
    } else if (targetUser.role === 'admin') {
      batch.delete(doc(db, 'admins', targetUser.uid));
    }

    if (targetUser.active) {
      summaryUpdate[summaryFieldForRole(targetUser.role)] = increment(-1);
      summaryUpdate[summaryFieldForRole(input.role)] = increment(1);
      shouldUpdateSummary = true;
    }
  }

  if (superAdminChanged && targetUser.active && targetUser.archived !== true) {
    summaryUpdate.activeSuperAdmins = increment(nextSuperAdmin ? 1 : -1);
    shouldUpdateSummary = true;
  }

  if (shouldUpdateSummary) {
    batch.update(doc(db, 'summary', 'accounts'), summaryUpdate);
  }

  const auditAction: AuditAction = superAdminChanged
    ? 'SUPERADMIN_CHANGED'
    : roleChanged
      ? 'ROLE_CHANGED'
      : permsChanged
        ? 'PERMISSIONS_UPDATED'
        : 'USER_UPDATED';

  const detailParts: string[] = [];
  if (superAdminChanged) {
    detailParts.push(
      nextSuperAdmin ? 'تم منح صلاحية مدير النظام.' : 'تم سحب صلاحية مدير النظام.'
    );
  }
  if (roleChanged) {
    detailParts.push(
      `تغيير الدور من (${ROLE_LABELS_AR[targetUser.role]}) إلى (${ROLE_LABELS_AR[input.role]}).`
    );
  }
  if (permsChanged) {
    const diffText = buildPermissionDiffSummary(beforePerms, nextPerms);
    detailParts.push(diffText ? `تحديث الصلاحيات — ${diffText}` : 'تثبيت خريطة الصلاحيات الصريحة.');
  }
  if (detailParts.length === 0) {
    detailParts.push(`تم تحديث بيانات الحساب (${fullName}).`);
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: adminProfile.role,
    action: auditAction,
    targetUid: targetUser.uid,
    targetLabel: `${fullName} (${username})`,
    details: detailParts.join(' | ').slice(0, 500),
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function toggleAccountActiveAsAdmin(
  adminProfile: UserAccount,
  targetUser: UserAccount,
  nextActive: boolean
): Promise<void> {
  if (targetUser.uid === adminProfile.uid) {
    throw new Error('لا يمكنك تعطيل حسابك الخاص.');
  }
  if (targetUser.role === 'admin' && !isSuperAdminUser(adminProfile)) {
    throw new Error('تعطيل أو تفعيل حساب مدير متاح لمدير النظام فقط.');
  }
  if (targetUser.active === nextActive) return;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'users', targetUser.uid), {
    active: nextActive,
    updatedAt: now,
  });

  if (targetUser.role === 'admin') {
    batch.update(doc(db, 'admins', targetUser.uid), {
      active: nextActive,
    });
  }

  const roleCounter = summaryFieldForRole(targetUser.role);
  const summaryUpdate: Record<string, unknown> = {
    [roleCounter]: increment(nextActive ? 1 : -1),
    disabledUsers: increment(nextActive ? -1 : 1),
    updatedAt: now,
  };
  if (targetUser.role === 'admin' && targetUser.superAdmin === true && targetUser.archived !== true) {
    summaryUpdate.activeSuperAdmins = increment(nextActive ? 1 : -1);
  }
  batch.update(doc(db, 'summary', 'accounts'), summaryUpdate);

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: adminProfile.role,
    action: nextActive ? 'USER_ENABLED' : 'USER_DISABLED',
    targetUid: targetUser.uid,
    targetLabel: `${targetUser.fullName} (${targetUser.username})`,
    details: nextActive ? 'تمت إعادة تفعيل الحساب.' : 'تم تعطيل الحساب ومنع دخوله فوراً.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function setMustChangePasswordAsAdmin(
  adminProfile: UserAccount,
  targetUser: UserAccount,
  required: boolean
): Promise<void> {
  if (targetUser.uid === adminProfile.uid) {
    throw new Error('لا يمكنك تعديل حالة تغيير كلمة المرور الإلزامي لحسابك الخاص مباشرة.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'users', targetUser.uid), {
    mustChangePassword: required,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: required ? 'PASSWORD_CHANGE_FORCED' : 'USER_UPDATED',
    targetUid: targetUser.uid,
    targetLabel: `${targetUser.fullName} (${targetUser.username})`,
    details: required
      ? 'تم تفعيل إلزام المستخدم بتغيير كلمة المرور عند تسجيل الدخول القادم.'
      : 'تم رفع قيد تغيير كلمة المرور الإلزامي بعد التحقق الإداري.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

/**
 * Sends a Firebase Auth password reset email without ever revealing whether an account exists.
 */
export async function requestPasswordResetByEmail(rawEmail: string): Promise<void> {
  const cleanEmail = rawEmail.trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) {
    throw new Error('يرجى إدخال صيغة بريد إلكتروني صحيحة.');
  }

  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    // Anti-enumeration: never expose whether an account exists for this email.
    if (code === 'auth/user-not-found') {
      return;
    }
    throw err;
  }
}

/**
 * Admin triggers sendPasswordResetEmail for a user with a real email registered in Firebase Auth,
 * and records PASSWORD_RESET_SENT in immutable /auditLogs.
 */
export async function sendPasswordResetEmailAsAdmin(
  adminProfile: UserAccount,
  targetUser: UserAccount
): Promise<void> {
  if (adminProfile.role !== 'admin') {
    throw new Error('هذه العملية متاحة لمدير النظام فقط.');
  }
  const email = (targetUser.recoveryEmail || '').trim().toLowerCase();
  if (!email || !isValidEmail(email)) {
    throw new Error('لا يوجد بريد إلكتروني حقيقي مسجل لهذا الحساب. استخدم "إصدار بيانات دخول جديدة" بدلاً من ذلك.');
  }
  if (isInternalAuthEmail(targetUser.authEmail)) {
    throw new Error(
      'هذا الحساب مُنشأ قديماً ببريد داخلي مشفر قبل دعم الاسترداد المباشر. استخدم "إصدار بيانات دخول جديدة" مع إدخال البريد الإلكتروني لتفعيل استلام رابط إعادة التعيين.'
    );
  }

  await sendPasswordResetEmail(auth, targetUser.authEmail);

  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'PASSWORD_RESET_SENT',
    targetUid: targetUser.uid,
    targetLabel: `${targetUser.fullName} (${targetUser.username})`,
    details: 'قام المدير بإرسال رابط إعادة تعيين كلمة المرور إلى البريد الإلكتروني المسجل.',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'auditLogs');
  }
}

export interface ReissueUserLoginInput {
  newPassword: string;
  newUsername?: string;
  newRecoveryEmail?: string;
  mustChangePassword?: boolean;
}

export interface ReissueUserLoginResult {
  newUid: string;
  oldUid: string;
  linkedMemberId: string;
  linkedCoachId: string;
  username: string;
}

/**
 * Spark-plan safe replacement for server Admin SDK password reset (primarily for users without a real email).
 * Creates a brand-new Firebase Auth account via an isolated secondary app, links the new /users/{newUid} doc
 * to the existing memberId / coachId (preserving 100% of payments, subscriptions, attendance, points, vouchers),
 * updates /loginIndex, disables the old /users/{oldUid} account, and logs LOGIN_REISSUED in /auditLogs.
 */
export async function reissueUserLoginAsAdmin(
  adminProfile: UserAccount,
  targetUser: UserAccount,
  input: ReissueUserLoginInput
): Promise<ReissueUserLoginResult> {
  if (adminProfile.role !== 'admin') {
    throw new Error('إصدار بيانات دخول جديدة متاح لمدير النظام فقط.');
  }
  if (targetUser.uid === adminProfile.uid) {
    throw new Error('لا يمكنك إعادة إصدار دخول لحسابك الحالي. يمكنك تغيير كلمة مرورك من شاشة الملف الشخصي.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('إصدار بيانات دخول جديدة يتطلب اتصالاً بالإنترنت.');
  }

  const newUsername = normalizeUsername(input.newUsername ?? targetUser.username);
  const newRecoveryEmail = (input.newRecoveryEmail ?? targetUser.recoveryEmail ?? '').trim().toLowerCase();
  const shouldForceChange =
    input.mustChangePassword !== undefined ? Boolean(input.mustChangePassword) : true;

  if (!isValidUsername(newUsername)) {
    throw new Error('اسم المستخدم غير صالح (3-32 حرفاً إنجليزياً أو أرقاماً أو . _ - فقط).');
  }
  if (newRecoveryEmail && !isValidEmail(newRecoveryEmail)) {
    throw new Error('صيغة البريد الإلكتروني غير صالحة.');
  }
  if (
    input.newPassword.length < VALIDATION_LIMITS.passwordMin ||
    input.newPassword.length > VALIDATION_LIMITS.passwordMax
  ) {
    throw new Error('كلمة المرور المؤقتة الجديدة يجب أن تكون بين 8 و72 حرفاً.');
  }

  const usernameChanged = newUsername !== targetUser.username;
  const [oldUHash, newUHash, pHash] = await Promise.all([
    hashUsernameLookup(targetUser.username),
    hashUsernameLookup(newUsername),
    hashPhoneLookup(targetUser.phone),
  ]);

  if (usernameChanged) {
    const existingU = await getDoc(doc(db, 'loginIndex', newUHash));
    if (existingU.exists()) {
      throw new Error('اسم المستخدم الجديد مسجل بالفعل لحساب آخر.');
    }
  }

  const linkedMemberId = targetUser.role === 'trainee' ? getMemberIdForUser(targetUser) : '';
  const linkedCoachId = targetUser.role === 'coach' ? getCoachIdForUser(targetUser) : '';

  const [memberSnap, coachSnap, adminSnap] = await Promise.all([
    linkedMemberId ? getDoc(doc(db, 'members', linkedMemberId)) : Promise.resolve(null),
    linkedCoachId ? getDoc(doc(db, 'coaches', linkedCoachId)) : Promise.resolve(null),
    targetUser.role === 'admin' ? getDoc(doc(db, 'admins', targetUser.uid)) : Promise.resolve(null),
  ]);

  if (newRecoveryEmail && newRecoveryEmail === targetUser.authEmail.toLowerCase()) {
    throw new Error(
      'هذا البريد الإلكتروني مرتبط بالفعل بالحساب السابق في Firebase Auth. استخدم "إرسال رابط إعادة تعيين الباسورد" أو أدخل بريداً بديلاً أو اتركه فارغاً.'
    );
  }

  const newAuthEmail = newRecoveryEmail ? newRecoveryEmail : generateInternalAuthEmail();
  const loginIndexAuthEmail = newRecoveryEmail ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL : newAuthEmail;

  const secondaryAppName = `lsg-reissue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);

  let newUid = '';
  try {
    await setPersistence(secondaryAuth, inMemoryPersistence);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, newAuthEmail, input.newPassword);
    newUid = cred.user.uid;
  } finally {
    await signOut(secondaryAuth).catch(() => undefined);
    await deleteApp(secondaryApp).catch(() => undefined);
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  const newUserDoc: Record<string, unknown> = {
    uid: newUid,
    username: newUsername,
    phone: targetUser.phone,
    fullName: targetUser.fullName,
    fullNameLower: targetUser.fullNameLower || normalizeSearchText(targetUser.fullName),
    role: targetUser.role,
    active: true,
    authEmail: newAuthEmail,
    recoveryEmail: newRecoveryEmail,
    photoUrl: targetUser.photoUrl || '',
    assignedCoachId: targetUser.role === 'trainee' ? targetUser.assignedCoachId || '' : '',
    mustChangePassword: shouldForceChange,
    leaderboardOptIn: Boolean(targetUser.leaderboardOptIn),
    notes: targetUser.notes || '',
    createdAt: now,
    updatedAt: now,
    createdBy: adminProfile.uid,
  };
  if (linkedMemberId) {
    newUserDoc.memberId = linkedMemberId;
  }
  if (linkedCoachId) {
    newUserDoc.coachId = linkedCoachId;
  }

  batch.set(doc(db, 'users', newUid), newUserDoc);

  // Disable old /users/{oldUid} doc and trace replacement cleanly
  batch.update(doc(db, 'users', targetUser.uid), {
    active: false,
    replacedByUid: newUid,
    updatedAt: now,
  });

  if (targetUser.role === 'admin') {
    batch.set(doc(db, 'admins', newUid), {
      uid: newUid,
      active: true,
      createdAt: now,
      createdBy: adminProfile.uid,
    });
    if (adminSnap?.exists()) {
      batch.update(doc(db, 'admins', targetUser.uid), { active: false });
    }
  }

  // Keep original /members/{memberId} ID intact — update ONLY active userUid/username link
  if (memberSnap?.exists()) {
    batch.update(doc(db, 'members', linkedMemberId), {
      userUid: newUid,
      username: newUsername,
      updatedAt: now,
    });
  }

  // Keep original /coaches/{coachId} ID intact — update ONLY active userUid link
  if (coachSnap?.exists()) {
    batch.update(doc(db, 'coaches', linkedCoachId), {
      userUid: newUid,
      updatedAt: now,
    });
  }

  if (usernameChanged) {
    batch.delete(doc(db, 'loginIndex', oldUHash));
  }
  batch.set(doc(db, 'loginIndex', newUHash), {
    authEmail: loginIndexAuthEmail,
    lookupType: 'username',
    updatedAt: now,
  });
  batch.set(doc(db, 'loginIndex', pHash), {
    authEmail: loginIndexAuthEmail,
    lookupType: 'phone',
    updatedAt: now,
  });

  // Update summary/accounts counters accurately (active user replaced vs inactive user replaced)
  if (targetUser.active) {
    batch.update(doc(db, 'summary', 'accounts'), {
      totalUsers: increment(1),
      disabledUsers: increment(1),
      updatedAt: now,
    });
  } else {
    batch.update(doc(db, 'summary', 'accounts'), {
      totalUsers: increment(1),
      [summaryFieldForRole(targetUser.role)]: increment(1),
      updatedAt: now,
    });
  }

  const preserveLabel = linkedMemberId
    ? `مع حفظ ملف العضو (${linkedMemberId}) وكامل سجلاته`
    : linkedCoachId
      ? `مع حفظ ملف المدرب (${linkedCoachId}) وكامل سجلاته`
      : '';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'LOGIN_REISSUED',
    targetUid: newUid,
    targetLabel: `${targetUser.fullName} (${newUsername})`,
    details: `تم إصدار بيانات دخول جديدة للحساب وتعطيل الحساب السابق (${targetUser.uid}) ${preserveLabel}.`.trim(),
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${newUid}`);
  }

  return {
    newUid,
    oldUid: targetUser.uid,
    linkedMemberId: memberSnap?.exists() ? linkedMemberId : '',
    linkedCoachId: coachSnap?.exists() ? linkedCoachId : '',
    username: newUsername,
  };
}

export interface PasswordChangeResult {
  clearedMandatoryFlag: boolean;
}

/**
 * Changes the signed-in user's own password completely client-side (Spark plan compatible):
 * 1. Re-authenticates with current password.
 * 2. Updates Firebase Auth password via updatePassword().
 * 3. If mustChangePassword was true, atomically sets mustChangePassword = false & passwordChangedAt = serverTimestamp()
 *    alongside an immutable PASSWORD_CHANGED entry in /auditLogs.
 */
export async function changeOwnPassword(
  userProfile: UserAccount,
  currentPassword: string,
  newPassword: string
): Promise<PasswordChangeResult> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('يرجى تسجيل الدخول أولاً.');
  }
  if (newPassword.length < VALIDATION_LIMITS.passwordMin || newPassword.length > VALIDATION_LIMITS.passwordMax) {
    throw new Error('كلمة المرور الجديدة يجب أن تكون بين 8 و72 حرفاً.');
  }
  if (currentPassword === newPassword) {
    throw new Error('كلمة المرور الجديدة يجب أن تختلف عن كلمة المرور الحالية.');
  }

  const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
  await reauthenticateWithCredential(currentUser, credential);
  await updatePassword(currentUser, newPassword);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  if (userProfile.mustChangePassword) {
    batch.update(doc(db, 'users', userProfile.uid), {
      mustChangePassword: false,
      passwordChangedAt: now,
      updatedAt: now,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: userProfile.uid,
    actorName: userProfile.fullName,
    actorRole: userProfile.role,
    action: 'PASSWORD_CHANGED',
    targetUid: userProfile.uid,
    targetLabel: `${userProfile.fullName} (${userProfile.username})`,
    details: userProfile.mustChangePassword
      ? 'قام المستخدم بتغيير كلمة المرور الإلزامية بنجاح.'
      : 'قام المستخدم بتغيير كلمة المرور الخاصة به بنجاح.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${userProfile.uid}`);
  }

  return {
    clearedMandatoryFlag: true,
  };
}

export async function updateOwnProfilePreferences(
  userProfile: UserAccount,
  updates: { photoUrl?: string; leaderboardOptIn?: boolean }
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.photoUrl === 'string') {
    payload.photoUrl = updates.photoUrl;
  }
  if (typeof updates.leaderboardOptIn === 'boolean') {
    payload.leaderboardOptIn = updates.leaderboardOptIn;
  }

  const path = `users/${userProfile.uid}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', userProfile.uid), payload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface UpdateSystemSettingsInput {
  gymName: string;
  gymNameEn: string;
  phone: string;
  address: string;
  workingHours: string;
  bookingCancelHoursBefore?: number;
  expiredCheckInMode?: 'block' | 'allow_with_warning';
  autoCloseVisitsTime?: string;
  gymCapacity?: number;
  crowdLowMaxPct?: number;
  crowdMediumMaxPct?: number;
  qrRefreshSeconds?: number;
  geofenceEnabled?: boolean;
  gymLatitude?: number;
  gymLongitude?: number;
  geofenceRadiusMeters?: number;
  whatsappTemplateExpiring?: string;
  whatsappTemplateDebt?: string;
  whatsappTemplateAbsent?: string;
  joinFormEnabled?: boolean;
  joinFormWelcomeText?: string;
  joinFormRetentionDays?: number;
  whatsappTemplateJoinReply?: string;
  checkInDiagnosticsEnabled?: boolean;
}

export async function updateSystemSettings(
  adminProfile: UserAccount,
  updates: UpdateSystemSettingsInput
): Promise<void> {
  if (adminProfile.role !== 'admin') {
    throw new Error('تحديث إعدادات النادي متاح لمدير النظام فقط.');
  }

  const gymName = updates.gymName.trim();
  const gymNameEn = updates.gymNameEn.trim();
  const phone = toWesternDigits(updates.phone).trim();
  const address = updates.address.trim();
  const workingHours = updates.workingHours.trim();

  if (gymName.length < 2 || gymNameEn.length < 2) {
    throw new Error('يرجى إدخال اسم النادي بالعربية والإنجليزية.');
  }
  if (!/^[0-9+\-\s]{11,15}$/.test(phone)) {
    throw new Error('يرجى إدخال رقم هاتف استقبال صحيح (11 إلى 15 رقماً).');
  }
  if (address.length > 300 || workingHours.length > 120) {
    throw new Error('طول العنوان أو مواعيد العمل يتجاوز الحد المسموح.');
  }

  const payload: Record<string, unknown> = {
    gymName,
    gymNameEn,
    phone,
    address,
    workingHours,
    updatedAt: serverTimestamp(),
    updatedBy: adminProfile.uid,
  };

  if (typeof updates.bookingCancelHoursBefore === 'number') {
    const rounded = Math.trunc(updates.bookingCancelHoursBefore);
    if (!Number.isFinite(rounded) || rounded < 0 || rounded > 72) {
      throw new Error('مهلة إلغاء حجز الحصة يجب أن تكون بين 0 و72 ساعة.');
    }
    payload.bookingCancelHoursBefore = rounded;
  }

  if (updates.expiredCheckInMode !== undefined) {
    if (
      updates.expiredCheckInMode !== 'block' &&
      updates.expiredCheckInMode !== 'allow_with_warning'
    ) {
      throw new Error('قيمة وضع الدخول للاشتراكات المنتهية غير صالحة.');
    }
    payload.expiredCheckInMode = updates.expiredCheckInMode;
  }

  if (updates.autoCloseVisitsTime !== undefined) {
    const cleanTime = toWesternDigits(updates.autoCloseVisitsTime).trim();
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(cleanTime)) {
      throw new Error('وقت الإغلاق التلقائي للزيارات يجب أن يكون بصيغة HH:MM (مثال 23:59).');
    }
    payload.autoCloseVisitsTime = cleanTime;
  }

  if (typeof updates.gymCapacity === 'number') {
    const cap = Math.trunc(updates.gymCapacity);
    if (!Number.isFinite(cap) || cap < 10 || cap > 1000) {
      throw new Error('السعة الاستيعابية للنادي يجب أن تكون بين 10 و1000 عضو.');
    }
    payload.gymCapacity = cap;
  }

  if (typeof updates.crowdLowMaxPct === 'number') {
    const low = Math.trunc(updates.crowdLowMaxPct);
    if (!Number.isFinite(low) || low < 10 || low > 80) {
      throw new Error('حد الازدحام المنخفض يجب أن يكون بين 10% و80%.');
    }
    payload.crowdLowMaxPct = low;
  }

  if (typeof updates.crowdMediumMaxPct === 'number') {
    const med = Math.trunc(updates.crowdMediumMaxPct);
    if (!Number.isFinite(med) || med < 20 || med > 95) {
      throw new Error('حد الازدحام المتوسط يجب أن يكون بين 20% و95%.');
    }
    const effectiveLow =
      typeof payload.crowdLowMaxPct === 'number' ? (payload.crowdLowMaxPct as number) : 40;
    if (med <= effectiveLow) {
      throw new Error('حد الازدحام المتوسط يجب أن يكون أكبر من حد الازدحام المنخفض.');
    }
    payload.crowdMediumMaxPct = med;
  }

  if (typeof updates.qrRefreshSeconds === 'number') {
    const qrSec = Math.trunc(updates.qrRefreshSeconds);
    if (!Number.isFinite(qrSec) || qrSec < 30 || qrSec > 180) {
      throw new Error('مدة تجديد رمز الكيوسك الدوّار يجب أن تكون بين 30 و180 ثانية.');
    }
    payload.qrRefreshSeconds = qrSec;
  }

  if (typeof updates.geofenceEnabled === 'boolean') {
    payload.geofenceEnabled = updates.geofenceEnabled;
  }

  if (typeof updates.gymLatitude === 'number') {
    if (!Number.isFinite(updates.gymLatitude) || updates.gymLatitude < -90 || updates.gymLatitude > 90) {
      throw new Error('خط العرض الجغرافي يجب أن يكون بين -90 و90.');
    }
    payload.gymLatitude = Number(updates.gymLatitude.toFixed(6));
  }

  if (typeof updates.gymLongitude === 'number') {
    if (!Number.isFinite(updates.gymLongitude) || updates.gymLongitude < -180 || updates.gymLongitude > 180) {
      throw new Error('خط الطول الجغرافي يجب أن يكون بين -180 و180.');
    }
    payload.gymLongitude = Number(updates.gymLongitude.toFixed(6));
  }

  if (typeof updates.geofenceRadiusMeters === 'number') {
    const rad = Math.trunc(updates.geofenceRadiusMeters);
    if (!Number.isFinite(rad) || rad < 25 || rad > 2000) {
      throw new Error('نصف القطر الجغرافي المسموح يجب أن يكون بين 25 و2000 متر.');
    }
    payload.geofenceRadiusMeters = rad;
  }

  const checkTemplate = (val: string | undefined, key: string, label: string) => {
    if (val === undefined) return;
    const trimmed = val.trim();
    if (trimmed.length > 500) {
      throw new Error(`${label} يجب أن لا يتجاوز 500 حرف.`);
    }
    payload[key] = trimmed;
  };
  checkTemplate(updates.whatsappTemplateExpiring, 'whatsappTemplateExpiring', 'قالب تنبيه انتهاء الاشتراك');
  checkTemplate(updates.whatsappTemplateDebt, 'whatsappTemplateDebt', 'قالب تذكير المديونية');
  checkTemplate(updates.whatsappTemplateAbsent, 'whatsappTemplateAbsent', 'قالب متابعة الغائبين');
  checkTemplate(updates.whatsappTemplateJoinReply, 'whatsappTemplateJoinReply', 'قالب الرد على طلبات الانضمام');

  if (typeof updates.joinFormEnabled === 'boolean') {
    payload.joinFormEnabled = updates.joinFormEnabled;
  }

  if (updates.joinFormWelcomeText !== undefined) {
    const trimmedWelcome = updates.joinFormWelcomeText.trim();
    if (trimmedWelcome.length > 500) {
      throw new Error('الرسالة الترحيبية لنموذج الانضمام يجب ألا تتجاوز 500 حرف.');
    }
    payload.joinFormWelcomeText = trimmedWelcome;
  }

  if (typeof updates.joinFormRetentionDays === 'number') {
    const days = Math.trunc(updates.joinFormRetentionDays);
    if (!Number.isFinite(days) || days < 7 || days > 365) {
      throw new Error('مدة الاحتفاظ بطلبات الانضمام يجب أن تكون بين 7 و365 يوماً.');
    }
    payload.joinFormRetentionDays = days;
  }

  if (typeof updates.checkInDiagnosticsEnabled === 'boolean') {
    payload.checkInDiagnosticsEnabled = updates.checkInDiagnosticsEnabled;
  }

  let effectiveJoinEnabled = updates.joinFormEnabled;
  let effectiveJoinWelcome = updates.joinFormWelcomeText?.trim();
  if (effectiveJoinEnabled === undefined || effectiveJoinWelcome === undefined) {
    try {
      const existingSnap = await getDoc(doc(db, 'system', 'settings'));
      const existingData = existingSnap.exists() ? (existingSnap.data() as SystemSettings) : null;
      if (effectiveJoinEnabled === undefined) {
        effectiveJoinEnabled =
          typeof existingData?.joinFormEnabled === 'boolean'
            ? existingData.joinFormEnabled
            : SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled;
      }
      if (effectiveJoinWelcome === undefined) {
        effectiveJoinWelcome =
          typeof existingData?.joinFormWelcomeText === 'string'
            ? existingData.joinFormWelcomeText
            : SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText;
      }
    } catch {
      effectiveJoinEnabled ??= SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled;
      effectiveJoinWelcome ??= SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText;
    }
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();
  payload.updatedAt = now;

  batch.update(doc(db, 'system', 'settings'), payload);
  batch.set(doc(db, 'system', 'publicProfile'), {
    gymName,
    gymNameEn,
    phone,
    address,
    workingHours,
    joinFormEnabled: effectiveJoinEnabled,
    joinFormWelcomeText: effectiveJoinWelcome,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'SETTINGS_UPDATED',
    targetUid: 'settings',
    targetLabel: gymName,
    details: 'تم تحديث إعدادات النادي وقواعد الحضور والكيوسك وقوالب الواتساب.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'system/settings');
  }
}

export interface PaginatedResult<T> {
  items: T[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}

export async function listUsersPaginated(
  viewer: UserAccount,
  options: { roleFilter?: UserRole | 'all'; pageSize?: number; cursor?: DocumentSnapshot | null } = {}
): Promise<PaginatedResult<UserAccount>> {
  const pageSize = options.pageSize ?? 20;
  const constraints: QueryConstraint[] = [];

  if (viewer.role === 'admin') {
    if (options.roleFilter && options.roleFilter !== 'all') {
      constraints.push(where('role', '==', options.roleFilter));
    }
  } else if (viewer.role === 'staff') {
    const canManageUsers = hasPermission(viewer, 'users.manage');
    const allowedRoles: UserRole[] = canManageUsers ? ['trainee', 'coach', 'staff'] : ['trainee', 'coach'];
    if (options.roleFilter && options.roleFilter !== 'all' && allowedRoles.includes(options.roleFilter)) {
      constraints.push(where('role', '==', options.roleFilter));
    } else {
      constraints.push(where('role', 'in', allowedRoles));
    }
  } else if (viewer.role === 'coach') {
    constraints.push(where('role', '==', 'trainee'));
    constraints.push(where('assignedCoachId', '==', getCoachIdForUser(viewer)));
  } else {
    return { items: [], lastDoc: null, hasMore: false };
  }

  if (options.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'users'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced
      .map((d) => d.data() as UserAccount)
      .filter((u) => u.archived !== true);
    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

/**
 * Global Firestore search across ALL authorized users (not limited to currently loaded page).
 * Uses zero-composite-index Firestore range/equality queries while strictly honoring RBAC rules.
 */
export async function searchUsersGlobal(
  viewer: UserAccount,
  rawQuery: string,
  roleFilter: UserRole | 'all' = 'all'
): Promise<UserAccount[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const normText = normalizeSearchText(trimmed);
  const normUser = normalizeUsername(trimmed);
  const normPhone = normalizeEgyptianPhone(trimmed);
  const isDigitsOnly = /^[0-9]+$/.test(normPhone) && normPhone.length >= 2;
  const usersRef = collection(db, 'users');

  const matchesViewerFilter = (u: UserAccount) => {
    if (u.archived === true) return false;
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    return true;
  };

  try {
    if (viewer.role === 'admin') {
      const queries: Promise<UserAccount[]>[] = [];

      // 1. Prefix search on normalized fullNameLower (auto single-field index)
      queries.push(
        getDocs(
          query(
            usersRef,
            where('fullNameLower', '>=', normText),
            where('fullNameLower', '<=', `${normText}\uf8ff`),
            limit(25)
          )
        ).then((s) => s.docs.map((d) => d.data() as UserAccount))
      );

      // 2. Prefix search on raw fullName (covers legacy docs created before fullNameLower)
      queries.push(
        getDocs(
          query(
            usersRef,
            where('fullName', '>=', trimmed),
            where('fullName', '<=', `${trimmed}\uf8ff`),
            limit(25)
          )
        ).then((s) => s.docs.map((d) => d.data() as UserAccount))
      );

      // 3. Prefix search on username
      if (/^[a-z0-9._-]+$/.test(normUser)) {
        queries.push(
          getDocs(
            query(
              usersRef,
              where('username', '>=', normUser),
              where('username', '<=', `${normUser}\uf8ff`),
              limit(25)
            )
          ).then((s) => s.docs.map((d) => d.data() as UserAccount))
        );
      }

      // 4. Prefix search on phone
      if (isDigitsOnly) {
        queries.push(
          getDocs(
            query(
              usersRef,
              where('phone', '>=', normPhone),
              where('phone', '<=', `${normPhone}\uf8ff`),
              limit(25)
            )
          ).then((s) => s.docs.map((d) => d.data() as UserAccount))
        );
      }

      const batches = await Promise.all(queries);
      const map = new Map<string, UserAccount>();
      for (const list of batches) {
        for (const u of list) {
          if (matchesViewerFilter(u)) {
            map.set(u.uid, u);
          }
        }
      }
      return Array.from(map.values());
    }

    // Staff & Coach: strictly enforce RBAC where clauses required by firestore.rules
    const staffCanManageUsers = viewer.role === 'staff' && hasPermission(viewer, 'users.manage');
    const staffAllowedRoles: UserRole[] = staffCanManageUsers
      ? ['trainee', 'coach', 'staff']
      : ['trainee', 'coach'];
    const baseConstraints: QueryConstraint[] =
      viewer.role === 'staff'
        ? roleFilter !== 'all' && staffAllowedRoles.includes(roleFilter)
          ? [where('role', '==', roleFilter)]
          : [where('role', 'in', staffAllowedRoles)]
        : viewer.role === 'coach'
          ? [where('role', '==', 'trainee'), where('assignedCoachId', '==', getCoachIdForUser(viewer))]
          : [];

    if (baseConstraints.length === 0) return [];

    // Fast exact lookup for phone or username via automatic index merge
    if (isValidEgyptianPhone(normPhone)) {
      const snap = await getDocs(
        query(usersRef, ...baseConstraints, where('phone', '==', normPhone), limit(10))
      );
      if (!snap.empty) {
        return snap.docs.map((d) => d.data() as UserAccount);
      }
    }

    // Bounded multi-page scan (up to 250 authorized docs) for substring/partial Arabic name/phone/username matches
    const results: UserAccount[] = [];
    let scanCursor: DocumentSnapshot | null = null;
    for (let page = 0; page < 5; page++) {
      const pageConstraints: QueryConstraint[] = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(usersRef, ...pageConstraints));
      for (const docSnap of snap.docs) {
        const u = docSnap.data() as UserAccount;
        const nameNorm = u.fullNameLower || normalizeSearchText(u.fullName);
        if (
          nameNorm.includes(normText) ||
          u.username.includes(normUser) ||
          (isDigitsOnly && u.phone.includes(normPhone))
        ) {
          results.push(u);
        }
      }
      if (snap.docs.length < 50 || results.length >= 40) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }
    return results;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function listCoachesForSelection(): Promise<UserAccount[]> {
  try {
    const q = query(collection(db, 'users'), where('role', '==', 'coach'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserAccount).filter((u) => u.active);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function listAuditLogsPaginated(
  options: { pageSize?: number; cursor?: DocumentSnapshot | null } = {}
): Promise<PaginatedResult<AuditLogEntry>> {
  const pageSize = options.pageSize ?? 25;
  const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')];
  if (options.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'auditLogs'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLogEntry, 'id'>),
    }));
    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}
