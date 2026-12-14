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
import type {
  AccountsSummary,
  AuditAction,
  AuditLogEntry,
  SystemSettings,
  UserAccount,
  UserRole,
} from '../types/auth';
import {
  generateInternalAuthEmail,
  hashPhoneLookup,
  hashUsernameLookup,
  isInternalAuthEmail,
  isValidEgyptianPhone,
  isValidEmail,
  isValidUsername,
  normalizeEgyptianPhone,
  normalizeUsername,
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
 * Atomically locks /system/setup in Firestore Security Rules so public signup can never occur again.
 */
export async function bootstrapFirstAdmin(input: FirstAdminSetupInput): Promise<void> {
  const fullName = input.fullName.trim();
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

  // If the admin provides a real recovery email, use it as Firebase Auth email so real password reset emails work!
  // Otherwise use an opaque internal auth email.
  const authEmail = recoveryEmail || generateInternalAuthEmail();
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
    updatedAt: now,
    updatedBy: uid,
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
 * Logs in a user by Username, Egyptian Phone, or Email + Password.
 * Resolves username/phone via SHA-256 hashed /loginIndex/{hash} single-doc lookup.
 */
export async function loginWithIdentifier(identifier: string, password: string): Promise<UserAccount> {
  const raw = identifier.trim();
  if (!raw || !password) {
    throw new Error('يرجى إدخال اسم المستخدم أو رقم الهاتف وكلمة المرور.');
  }

  let resolvedAuthEmail: string | null = null;

  if (raw.includes('@') && isValidEmail(raw)) {
    resolvedAuthEmail = raw.toLowerCase();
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
 */
export async function createAccountAsAdmin(
  adminProfile: UserAccount,
  input: CreateAccountInput
): Promise<string> {
  const fullName = input.fullName.trim();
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

  // Verify uniqueness before creating the Firebase Auth user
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

  // Use recoveryEmail as Auth email when provided so official reset emails work; else opaque internal email
  const authEmail = recoveryEmail || generateInternalAuthEmail();

  // Isolated secondary app — guarantees primary Admin session stays intact!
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

  const auditRef = doc(collection(db, 'auditLogs'));
  batch.set(auditRef, {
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
    username,
    phone,
    recoveryEmail,
    mustChangePassword: input.mustChangePassword,
    notes,
    updatedAt: now,
  };

  if (targetUser.uid !== adminProfile.uid) {
    updatePayload.role = input.role;
    updatePayload.assignedCoachId = assignedCoachId;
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

export async function forcePasswordChangeNextLogin(
  adminProfile: UserAccount,
  targetUser: UserAccount
): Promise<void> {
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'users', targetUser.uid), {
    mustChangePassword: true,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'PASSWORD_CHANGE_FORCED',
    targetUid: targetUser.uid,
    targetLabel: `${targetUser.fullName} (${targetUser.username})`,
    details: 'تم تفعيل إلزام المستخدم بتغيير كلمة المرور عند تسجيل الدخول القادم.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function sendAccountPasswordResetEmail(
  adminProfile: UserAccount,
  targetUser: UserAccount
): Promise<void> {
  if (isInternalAuthEmail(targetUser.authEmail)) {
    throw new Error(
      'هذا الحساب مسجل ببريد داخلي تلقائي ولا يملك بريداً إلكترونياً حقيقياً. يتطلب تعيين كلمة مرور جديدة مباشرة دالة خادم (Cloud Function).'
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
    details: `تم إرسال رابط إعادة تعيين كلمة المرور إلى ${targetUser.authEmail}.`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'auditLogs');
  }
}

export async function changeOwnPassword(
  userProfile: UserAccount,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('يرجى تسجيل الدخول أولاً.');
  }
  if (newPassword.length < VALIDATION_LIMITS.passwordMin) {
    throw new Error('كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.');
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
    details: 'قام المستخدم بتغيير كلمة المرور الخاصة به بنجاح.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${userProfile.uid}`);
  }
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

export async function updateSystemSettings(
  adminProfile: UserAccount,
  updates: Pick<SystemSettings, 'gymName' | 'gymNameEn' | 'phone' | 'address' | 'workingHours'>
): Promise<void> {
  const gymName = updates.gymName.trim();
  const gymNameEn = updates.gymNameEn.trim();
  const phone = updates.phone.trim();
  const address = updates.address.trim();
  const workingHours = updates.workingHours.trim();

  if (gymName.length < 2 || gymNameEn.length < 2) {
    throw new Error('يرجى إدخال اسم النادي بالعربية والإنجليزية.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'system', 'settings'), {
    gymName,
    gymNameEn,
    phone,
    address,
    workingHours,
    updatedAt: now,
    updatedBy: adminProfile.uid,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'SETTINGS_UPDATED',
    targetUid: 'settings',
    targetLabel: gymName,
    details: 'تم تحديث إعدادات النادي الأساسية.',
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

/**
 * Paginated, rule-compliant user listing to minimize Firestore reads.
 */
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

export async function listCoachesForSelection(): Promise<UserAccount[]> {
  try {
    const q = query(
      collection(db, 'users'),
      where('role', '==', 'coach'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as UserAccount)
      .filter((u) => u.active);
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
