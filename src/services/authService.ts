import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  inMemoryPersistence,
  reauthenticateWithCredential,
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
  SYSTEM_SETTINGS_DEFAULTS,
  type AccountsSummary,
  type AuditAction,
  type AuditLogEntry,
  type SystemSettings,
  type UserAccount,
  type UserRole,
} from '../types/auth';
import {
  generateInternalAuthEmail,
  hashPhoneLookup,
  hashUsernameLookup,
  isValidEgyptianPhone,
  isValidEmail,
  isValidUsername,
  normalizeEgyptianPhone,
  normalizeSearchText,
  normalizeUsername,
  toWesternDigits,
  VALIDATION_LIMITS,
} from '../utils/validation';

const FUNCTIONS_BASE_URL = (import.meta.env.VITE_FUNCTIONS_BASE_URL || '').trim().replace(/\/+$/, '');

export function hasCloudFunctionsConfigured(): boolean {
  return FUNCTIONS_BASE_URL.startsWith('https://');
}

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

  // SECURITY: Always use an opaque non-PII authEmail. Never expose recoveryEmail in loginIndex.
  const authEmail = generateInternalAuthEmail();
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
    authEmail,
    lookupType: 'username',
    updatedAt: now,
  });

  batch.set(doc(db, 'loginIndex', pHash), {
    authEmail,
    lookupType: 'phone',
    updatedAt: now,
  });

  batch.set(doc(db, 'summary', 'accounts'), {
    totalUsers: 1,
    activeAdmins: 1,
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
 * Logs in a user by Username or Egyptian Phone + Password.
 * Resolves via SHA-256 hashed /loginIndex/{hash} -> strictly opaque internal authEmail (zero PII).
 */
export async function loginWithIdentifier(identifier: string, password: string): Promise<UserAccount> {
  const raw = identifier.trim();
  if (!raw || !password) {
    throw new Error('يرجى إدخال اسم المستخدم أو رقم الهاتف وكلمة المرور.');
  }

  const normalizedPhone = normalizeEgyptianPhone(raw);
  const isPhone = isValidEgyptianPhone(normalizedPhone);
  const lookupHash = isPhone
    ? await hashPhoneLookup(normalizedPhone)
    : await hashUsernameLookup(raw);

  let resolvedAuthEmail = '';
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
  password: string;
  recoveryEmail?: string;
  assignedCoachId?: string;
  mustChangePassword?: boolean;
  notes?: string;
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

  // SECURITY: Strictly opaque internal authEmail — recoveryEmail is stored privately on /users/{uid} only.
  const authEmail = generateInternalAuthEmail();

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

  batch.set(doc(db, 'users', newUid), {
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
    mustChangePassword: Boolean(input.mustChangePassword),
    leaderboardOptIn: false,
    notes,
    createdAt: now,
    updatedAt: now,
    createdBy: adminProfile.uid,
  });

  if (input.role === 'admin') {
    batch.set(doc(db, 'admins', newUid), {
      uid: newUid,
      active: true,
      createdAt: now,
      createdBy: adminProfile.uid,
    });
  }

  batch.set(doc(db, 'loginIndex', uHash), {
    authEmail,
    lookupType: 'username',
    updatedAt: now,
  });

  batch.set(doc(db, 'loginIndex', pHash), {
    authEmail,
    lookupType: 'phone',
    updatedAt: now,
  });

  batch.update(doc(db, 'summary', 'accounts'), {
    totalUsers: increment(1),
    [summaryFieldForRole(input.role)]: increment(1),
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'USER_CREATED',
    targetUid: newUid,
    targetLabel: `${fullName} (${username})`,
    details: `تم إنشاء حساب بدور (${input.role}) وهاتف ${phone}.`,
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
  const fullName = input.fullName.trim();
  const fullNameLower = normalizeSearchText(fullName);
  const username = normalizeUsername(input.username);
  const phone = normalizeEgyptianPhone(input.phone);
  const recoveryEmail = input.recoveryEmail.trim().toLowerCase();
  const assignedCoachId = input.role === 'trainee' ? input.assignedCoachId.trim() : '';
  const notes = input.notes.trim();

  if (targetUser.uid === adminProfile.uid && input.role !== 'admin') {
    throw new Error('لا يمكنك تخفيض صلاحيتك الخاصة كمدير للنظام.');
  }
  if (fullName.length < VALIDATION_LIMITS.fullNameMin || fullName.length > VALIDATION_LIMITS.fullNameMax) {
    throw new Error('يرجى إدخال الاسم الكامل (من 2 إلى 100 حرف).');
  }
  if (!isValidUsername(username)) {
    throw new Error('اسم المستخدم غير صالح.');
  }
  if (!isValidEgyptianPhone(phone)) {
    throw new Error('رقم الهاتف المصري غير صالح.');
  }
  if (recoveryEmail && !isValidEmail(recoveryEmail)) {
    throw new Error('صيغة البريد الإلكتروني غير صالحة.');
  }

  const usernameChanged = username !== targetUser.username;
  const phoneChanged = phone !== targetUser.phone;
  const roleChanged = input.role !== targetUser.role;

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
    username,
    phone,
    recoveryEmail,
    notes,
    updatedAt: now,
  };

  if (targetUser.uid !== adminProfile.uid) {
    updatePayload.role = input.role;
    updatePayload.assignedCoachId = assignedCoachId;
    updatePayload.mustChangePassword = input.mustChangePassword;
  }

  batch.update(doc(db, 'users', targetUser.uid), updatePayload);

  if (usernameChanged) {
    batch.delete(doc(db, 'loginIndex', oldUHash));
    batch.set(doc(db, 'loginIndex', newUHash), {
      authEmail: targetUser.authEmail,
      lookupType: 'username',
      updatedAt: now,
    });
  }

  if (phoneChanged) {
    batch.delete(doc(db, 'loginIndex', oldPHash));
    batch.set(doc(db, 'loginIndex', newPHash), {
      authEmail: targetUser.authEmail,
      lookupType: 'phone',
      updatedAt: now,
    });
  }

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
      batch.update(doc(db, 'summary', 'accounts'), {
        [summaryFieldForRole(targetUser.role)]: increment(-1),
        [summaryFieldForRole(input.role)]: increment(1),
        updatedAt: now,
      });
    }
  }

  const auditAction: AuditAction = roleChanged ? 'ROLE_CHANGED' : 'USER_UPDATED';
  const auditDetails = roleChanged
    ? `تم تغيير الصلاحية من (${targetUser.role}) إلى (${input.role}) وتحديث البيانات.`
    : `تم تحديث بيانات الحساب (${fullName}).`;

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: auditAction,
    targetUid: targetUser.uid,
    targetLabel: `${fullName} (${username})`,
    details: auditDetails,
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
  batch.update(doc(db, 'summary', 'accounts'), {
    [roleCounter]: increment(nextActive ? 1 : -1),
    disabledUsers: increment(nextActive ? -1 : 1),
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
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
 * Calls the deployed Firebase Cloud Function to directly reset another user's password
 * (requires Blaze plan + VITE_FUNCTIONS_BASE_URL configured).
 */
export async function adminResetPasswordViaFunction(
  targetUid: string,
  newPassword: string
): Promise<void> {
  if (!hasCloudFunctionsConfigured()) {
    throw new Error('لم يتم ربط عنوان دوال الخادم (VITE_FUNCTIONS_BASE_URL) بعد.');
  }
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('يرجى تسجيل الدخول أولاً.');
  const idToken = await currentUser.getIdToken();

  const res = await fetch(`${FUNCTIONS_BASE_URL}/adminResetPassword`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ targetUid, newPassword }),
  });

  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'تعذر تنفيذ إعادة تعيين كلمة المرور عبر الخادم.');
  }
}

export interface PasswordChangeResult {
  clearedMandatoryFlag: boolean;
  requiresServerFunctionOrAdmin: boolean;
}

/**
 * Changes the signed-in user's own password.
 * - When mustChangePassword is true AND Cloud Functions are configured, calls
 *   /completeMandatoryPasswordChange so the server atomically verifies the real password change
 *   and clears mustChangePassword: false via Admin SDK (zero client bypass!).
 * - When Cloud Functions are not configured (Starter Tier), changes the password in Firebase Auth
 *   and records PASSWORD_CHANGED in /auditLogs, without attempting any insecure client write to
 *   mustChangePassword (which firestore.rules strictly blocks).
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

  // Server-verified mandatory password change path (Blaze Cloud Function)
  if (userProfile.mustChangePassword && hasCloudFunctionsConfigured()) {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${FUNCTIONS_BASE_URL}/completeMandatoryPasswordChange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(body.error || 'تعذر إتمام تغيير كلمة المرور عبر الخادم.');
    }
    return { clearedMandatoryFlag: true, requiresServerFunctionOrAdmin: false };
  }

  // Client-side Firebase Auth real password update + immutable audit log
  const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
  await reauthenticateWithCredential(currentUser, credential);
  await updatePassword(currentUser, newPassword);

  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: userProfile.uid,
    actorName: userProfile.fullName,
    actorRole: userProfile.role,
    action: 'PASSWORD_CHANGED',
    targetUid: userProfile.uid,
    targetLabel: `${userProfile.fullName} (${userProfile.username})`,
    details: 'قام المستخدم بتغيير كلمة المرور الخاصة به بنجاح.',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'auditLogs');
  }

  return {
    clearedMandatoryFlag: !userProfile.mustChangePassword,
    requiresServerFunctionOrAdmin: userProfile.mustChangePassword,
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
    if (options.roleFilter === 'trainee' || options.roleFilter === 'coach') {
      constraints.push(where('role', '==', options.roleFilter));
    } else {
      constraints.push(where('role', 'in', ['trainee', 'coach']));
    }
  } else if (viewer.role === 'coach') {
    constraints.push(where('role', '==', 'trainee'));
    constraints.push(where('assignedCoachId', '==', viewer.uid));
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
    const items = sliced.map((d) => d.data() as UserAccount);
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
    const baseConstraints: QueryConstraint[] =
      viewer.role === 'staff'
        ? roleFilter === 'trainee' || roleFilter === 'coach'
          ? [where('role', '==', roleFilter)]
          : [where('role', 'in', ['trainee', 'coach'])]
        : viewer.role === 'coach'
          ? [where('role', '==', 'trainee'), where('assignedCoachId', '==', viewer.uid)]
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
