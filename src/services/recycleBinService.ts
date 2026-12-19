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
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { hasPermission, isSuperAdminUser } from '../config/permissions';
import { ROLE_LABELS_AR, type AccountsSummary, type UserAccount } from '../types/auth';
import {
  EMAIL_LOGIN_SENTINEL_AUTH_EMAIL,
  hashPhoneLookup,
  hashUsernameLookup,
} from '../utils/validation';

export const RECYCLE_BIN_RETENTION_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type RecycleEntityType =
  | 'members'
  | 'users'
  | 'plans'
  | 'sports'
  | 'classes'
  | 'rewards'
  | 'announcements'
  | 'joinRequests'
  | 'exercises'
  | 'planTemplates';

export interface RecycleEntityMeta {
  type: RecycleEntityType;
  labelAr: string;
  collectionName: string;
}

export const RECYCLE_ENTITY_LIST: readonly RecycleEntityMeta[] = [
  { type: 'members', labelAr: 'الأعضاء', collectionName: 'members' },
  { type: 'users', labelAr: 'الحسابات', collectionName: 'users' },
  { type: 'plans', labelAr: 'الباقات', collectionName: 'plans' },
  { type: 'sports', labelAr: 'الأنشطة', collectionName: 'sports' },
  { type: 'classes', labelAr: 'الحصص', collectionName: 'classes' },
  { type: 'rewards', labelAr: 'المكافآت', collectionName: 'rewards' },
  { type: 'announcements', labelAr: 'الإعلانات', collectionName: 'announcements' },
  { type: 'joinRequests', labelAr: 'طلبات الانضمام', collectionName: 'joinRequests' },
  { type: 'exercises', labelAr: 'التمارين', collectionName: 'exercises' },
  { type: 'planTemplates', labelAr: 'قوالب التدريب', collectionName: 'planTemplates' },
] as const;

export const RECYCLE_ENTITY_META: Record<RecycleEntityType, RecycleEntityMeta> =
  RECYCLE_ENTITY_LIST.reduce(
    (acc, item) => {
      acc[item.type] = item;
      return acc;
    },
    {} as Record<RecycleEntityType, RecycleEntityMeta>
  );

export interface RecycleBinItem {
  id: string;
  entityType: RecycleEntityType;
  entityLabelAr: string;
  title: string;
  subtitle: string;
  archivedAtMs: number | null;
  archivedBy: string;
  archiveReason: string;
  daysElapsed: number;
  daysRemaining: number;
  eligibleForPermanentDelete: boolean;
  canRestore: boolean;
  raw?: Record<string, unknown>;
}

function toTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as Timestamp).toMillis;
    if (typeof fn === 'function') return fn.call(value);
  }
  return null;
}

function validateArchiveReason(raw: string): string {
  const clean = raw.trim();
  if (clean.length < 3 || clean.length > 300) {
    throw new Error('يرجى كتابة سبب الأرشفة (بين 3 و300 حرف).');
  }
  return clean;
}

export function canViewRecycleEntity(
  actor: UserAccount | null | undefined,
  type: RecycleEntityType
): boolean {
  if (!actor || !actor.active || actor.archived === true) return false;
  if (actor.role === 'admin') return true;
  if (actor.role !== 'staff') return false;
  switch (type) {
    case 'members':
      return hasPermission(actor, 'members.archive') || hasPermission(actor, 'members.view');
    case 'users':
      return hasPermission(actor, 'users.manage');
    case 'plans':
      return hasPermission(actor, 'plans.manage');
    case 'sports':
      return hasPermission(actor, 'sports.manage');
    case 'classes':
      return hasPermission(actor, 'schedule.manage');
    case 'rewards':
      return hasPermission(actor, 'rewards.approve');
    case 'announcements':
      return hasPermission(actor, 'announcements.manage');
    case 'joinRequests':
      return hasPermission(actor, 'joinRequests.manage');
    case 'exercises':
      return hasPermission(actor, 'sports.manage') || hasPermission(actor, 'schedule.manage');
    case 'planTemplates':
      return hasPermission(actor, 'members.view') || hasPermission(actor, 'schedule.manage');
    default:
      return false;
  }
}

export function canManageRecycleEntity(
  actor: UserAccount | null | undefined,
  type: RecycleEntityType
): boolean {
  if (!actor || !actor.active || actor.archived === true) return false;
  if (actor.role === 'admin') return true;
  if (actor.role !== 'staff') return false;
  switch (type) {
    case 'members':
      return hasPermission(actor, 'members.archive');
    case 'users':
      return hasPermission(actor, 'users.manage');
    case 'plans':
      return hasPermission(actor, 'plans.manage');
    case 'sports':
      return hasPermission(actor, 'sports.manage');
    case 'classes':
      return hasPermission(actor, 'schedule.manage');
    case 'rewards':
      return false; // Rewards catalog writes are strictly Admin-only in Firestore rules
    case 'announcements':
      return hasPermission(actor, 'announcements.manage');
    case 'joinRequests':
      return hasPermission(actor, 'joinRequests.manage') && hasPermission(actor, 'members.archive');
    case 'exercises':
      return hasPermission(actor, 'sports.manage');
    case 'planTemplates':
      return false; // Non-coach template edits are strictly Admin-only in Firestore rules
    default:
      return false;
  }
}

export function canArchiveUserAccount(
  actor: UserAccount,
  target: UserAccount
): boolean {
  if (!actor.active || actor.archived === true) return false;
  if (target.uid === actor.uid) return false;
  if (target.archived === true) return false;
  if (isSuperAdminUser(actor)) return true;
  if (actor.role === 'admin') {
    return target.role !== 'admin' && target.superAdmin !== true;
  }
  if (actor.role === 'staff' && hasPermission(actor, 'users.manage')) {
    return target.role !== 'admin' && target.superAdmin !== true;
  }
  return false;
}

export function canRestoreUserAccount(
  actor: UserAccount,
  target: Partial<UserAccount> & { uid?: string; role?: string; superAdmin?: boolean }
): boolean {
  if (!actor.active || actor.archived === true) return false;
  if (target.uid === actor.uid) return false;
  if (isSuperAdminUser(actor)) return true;
  if (actor.role === 'admin') {
    return target.role !== 'admin' && target.superAdmin !== true;
  }
  if (actor.role === 'staff' && hasPermission(actor, 'users.manage')) {
    return target.role !== 'admin' && target.superAdmin !== true;
  }
  return false;
}

/**
 * Archives a user account (trainee / coach / staff / admin by superAdmin):
 * sets active=false, archived=true, archivedAt, archivedBy, archiveReason,
 * removes both loginIndex entries so login is immediately blocked,
 * and writes an immutable RECORD_ARCHIVED audit log entry.
 */
export async function archiveUserAccount(
  actor: UserAccount,
  target: UserAccount,
  rawReason: string
): Promise<void> {
  if (!canArchiveUserAccount(actor, target)) {
    throw new Error('لا تملك صلاحية أرشفة هذا الحساب.');
  }
  const reason = validateArchiveReason(rawReason);

  const summaryRef = doc(db, 'summary', 'accounts');
  if (target.role === 'admin' && target.active) {
    const summarySnap = await getDoc(summaryRef);
    const summary = summarySnap.exists() ? (summarySnap.data() as AccountsSummary) : null;
    if (summary && summary.activeAdmins <= 1) {
      throw new Error('لا يمكن أرشفة آخر حساب مدير نشط في النظام.');
    }
    if (target.superAdmin === true && summary && (summary.activeSuperAdmins ?? 1) <= 1) {
      throw new Error('لا يمكن أرشفة آخر حساب مدير نظام (Super Admin) نشط.');
    }
  }

  const [uHash, pHash] = await Promise.all([
    hashUsernameLookup(target.username),
    hashPhoneLookup(target.phone),
  ]);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'users', target.uid), {
    active: false,
    archived: true,
    archivedAt: now,
    archivedBy: actor.uid,
    archiveReason: reason,
    updatedAt: now,
  });

  batch.delete(doc(db, 'loginIndex', uHash));
  batch.delete(doc(db, 'loginIndex', pHash));

  if (target.role === 'admin' && target.active) {
    batch.update(summaryRef, {
      activeAdmins: increment(-1),
      ...(target.superAdmin === true ? { activeSuperAdmins: increment(-1) } : {}),
      updatedAt: now,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    action: 'RECORD_ARCHIVED',
    targetUid: target.uid,
    targetLabel: `${target.fullName} (${ROLE_LABELS_AR[target.role]})`,
    details: `أرشفة حساب ونقله إلى سلة المحذوفات وإيقاف تسجيل الدخول. السبب: ${reason}`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${target.uid}`);
  }
}

/**
 * Archives a member profile (and linked trainee account + loginIndex if actor has users.manage/admin).
 */
export async function archiveMemberToRecycleBin(
  actor: UserAccount,
  memberId: string,
  memberName: string,
  linkedUserUid: string,
  rawReason: string
): Promise<void> {
  if (!canManageRecycleEntity(actor, 'members')) {
    throw new Error('لا تملك صلاحية أرشفة الأعضاء.');
  }
  const reason = validateArchiveReason(rawReason);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'members', memberId), {
    active: false,
    archived: true,
    archivedAt: now,
    archivedBy: actor.uid,
    archiveReason: reason,
    updatedAt: now,
  });

  let accountAlsoArchived = false;
  if (
    linkedUserUid &&
    linkedUserUid !== actor.uid &&
    (actor.role === 'admin' || hasPermission(actor, 'users.manage'))
  ) {
    const userSnap = await getDoc(doc(db, 'users', linkedUserUid));
    if (userSnap.exists()) {
      const targetUser = userSnap.data() as UserAccount;
      if (targetUser.role === 'trainee' && targetUser.archived !== true) {
        const [uHash, pHash] = await Promise.all([
          hashUsernameLookup(targetUser.username),
          hashPhoneLookup(targetUser.phone),
        ]);
        batch.update(doc(db, 'users', linkedUserUid), {
          active: false,
          archived: true,
          archivedAt: now,
          archivedBy: actor.uid,
          archiveReason: reason,
          updatedAt: now,
        });
        batch.delete(doc(db, 'loginIndex', uHash));
        batch.delete(doc(db, 'loginIndex', pHash));
        accountAlsoArchived = true;
      }
    }
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    action: 'RECORD_ARCHIVED',
    targetUid: memberId,
    targetLabel: memberName,
    details: accountAlsoArchived
      ? `أرشفة ملف عضو وحسابه المرتبط ونقلهما لسلة المحذوفات. السبب: ${reason}`
      : `أرشفة ملف عضو ونقله لسلة المحذوفات. السبب: ${reason}`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `members/${memberId}`);
  }
}

/**
 * Restores an archived item from the Recycle Bin.
 * For user accounts: checks loginIndex collisions, restores active=true, and recreates both loginIndex hashes.
 * For members: restores active=true and also restores the linked trainee account if it was archived.
 */
export async function restoreEntityRecord(
  actor: UserAccount,
  entityType: RecycleEntityType,
  id: string,
  title: string
): Promise<void> {
  if (!canManageRecycleEntity(actor, entityType)) {
    throw new Error('لا تملك صلاحية استرجاع هذا السجل.');
  }

  const meta = RECYCLE_ENTITY_META[entityType];
  const ref = doc(db, meta.collectionName, id);
  const now = serverTimestamp();

  try {
    if (entityType === 'users') {
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error('الحساب غير موجود.');
      const user = snap.data() as UserAccount;
      if (!canRestoreUserAccount(actor, user)) {
        throw new Error('لا تملك صلاحية استرجاع هذا الحساب.');
      }
      if (user.anonymized === true) {
        throw new Error('لا يمكن استرجاع حساب تمت إخفاء هويته نهائياً.');
      }

      const [uHash, pHash] = await Promise.all([
        hashUsernameLookup(user.username),
        hashPhoneLookup(user.phone),
      ]);
      const [uIdxSnap, pIdxSnap] = await Promise.all([
        getDoc(doc(db, 'loginIndex', uHash)),
        getDoc(doc(db, 'loginIndex', pHash)),
      ]);
      if (uIdxSnap.exists()) {
        throw new Error(
          `اسم المستخدم "${user.username}" مستخدم حالياً في حساب آخر. عدّل اسم المستخدم قبل الاسترجاع.`
        );
      }
      if (pIdxSnap.exists()) {
        throw new Error(
          `رقم الموبايل "${user.phone}" مستخدم حالياً في حساب آخر. عدّل الرقم قبل الاسترجاع.`
        );
      }

      const loginIndexAuthEmail = user.recoveryEmail
        ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL
        : user.authEmail;

      const batch = writeBatch(db);
      batch.update(ref, {
        active: true,
        archived: false,
        archivedAt: null,
        archivedBy: '',
        archiveReason: '',
        updatedAt: now,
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
      if (user.role === 'admin' && !user.active) {
        batch.update(doc(db, 'summary', 'accounts'), {
          activeAdmins: increment(1),
          ...(user.superAdmin === true ? { activeSuperAdmins: increment(1) } : {}),
          updatedAt: now,
        });
      }
      batch.set(doc(collection(db, 'auditLogs')), {
        actorUid: actor.uid,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'RECORD_RESTORED',
        targetUid: id,
        targetLabel: title,
        details: `استرجاع حساب (${ROLE_LABELS_AR[user.role]}) من سلة المحذوفات وإعادة تفعيل تسجيل الدخول.`,
        createdAt: now,
      });
      await batch.commit();
      return;
    }

    if (entityType === 'members') {
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error('ملف العضو غير موجود.');
      const member = snap.data() as Record<string, unknown>;
      const linkedUid = typeof member.userUid === 'string' ? member.userUid : '';

      const batch = writeBatch(db);
      batch.update(ref, {
        active: true,
        archived: false,
        archivedAt: null,
        archivedBy: '',
        archiveReason: '',
        updatedAt: now,
      });

      let accountRestored = false;
      if (
        linkedUid &&
        (actor.role === 'admin' || hasPermission(actor, 'users.manage'))
      ) {
        const userSnap = await getDoc(doc(db, 'users', linkedUid));
        if (userSnap.exists()) {
          const u = userSnap.data() as UserAccount;
          if (u.role === 'trainee' && u.archived === true && u.anonymized !== true) {
            const [uHash, pHash] = await Promise.all([
              hashUsernameLookup(u.username),
              hashPhoneLookup(u.phone),
            ]);
            const [uIdxSnap, pIdxSnap] = await Promise.all([
              getDoc(doc(db, 'loginIndex', uHash)),
              getDoc(doc(db, 'loginIndex', pHash)),
            ]);
            if (!uIdxSnap.exists() && !pIdxSnap.exists()) {
              const loginIndexAuthEmail = u.recoveryEmail
                ? EMAIL_LOGIN_SENTINEL_AUTH_EMAIL
                : u.authEmail;
              batch.update(doc(db, 'users', linkedUid), {
                active: true,
                archived: false,
                archivedAt: null,
                archivedBy: '',
                archiveReason: '',
                updatedAt: now,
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
              accountRestored = true;
            }
          }
        }
      }

      batch.set(doc(collection(db, 'auditLogs')), {
        actorUid: actor.uid,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'RECORD_RESTORED',
        targetUid: id,
        targetLabel: title,
        details: accountRestored
          ? 'استرجاع ملف العضو وحسابه المرتبط من سلة المحذوفات.'
          : 'استرجاع ملف العضو من سلة المحذوفات.',
        createdAt: now,
      });
      await batch.commit();
      return;
    }

    if (entityType === 'joinRequests') {
      const batch = writeBatch(db);
      batch.update(ref, {
        status: 'contacted',
        statusReason: 'تم الاسترجاع من سلة المحذوفات',
        archivedAt: null,
        archivedBy: '',
        updatedAt: now,
        updatedBy: actor.uid,
      });
      batch.set(doc(collection(db, 'auditLogs')), {
        actorUid: actor.uid,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'RECORD_RESTORED',
        targetUid: id,
        targetLabel: title,
        details: 'استرجاع طلب انضمام من سلة المحذوفات.',
        createdAt: now,
      });
      await batch.commit();
      return;
    }

    // Standard active/archived collections: plans, sports, classes, rewards, announcements, exercises, planTemplates
    const batch = writeBatch(db);
    batch.update(ref, {
      active: true,
      archived: false,
      archivedAt: null,
      archivedBy: '',
      archiveReason: '',
      updatedAt: now,
    });
    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'RECORD_RESTORED',
      targetUid: id,
      targetLabel: title,
      details: `استرجاع سجل (${meta.labelAr}) من سلة المحذوفات.`,
      createdAt: now,
    });
    await batch.commit();
  } catch (error) {
    if (error instanceof Error && !('code' in error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `${meta.collectionName}/${id}`);
  }
}

function buildRecycleItem(
  actor: UserAccount,
  type: RecycleEntityType,
  id: string,
  data: Record<string, unknown>,
  nowMs: number
): RecycleBinItem {
  const meta = RECYCLE_ENTITY_META[type];
  const archivedAtMs = toTimestampMs(data.archivedAt) ?? toTimestampMs(data.updatedAt);
  const daysElapsed =
    archivedAtMs !== null ? Math.max(0, Math.floor((nowMs - archivedAtMs) / MS_PER_DAY)) : 0;
  const daysRemaining = Math.max(0, RECYCLE_BIN_RETENTION_DAYS - daysElapsed);

  let title = id;
  let subtitle = '';
  let canRestore = canManageRecycleEntity(actor, type);

  switch (type) {
    case 'members':
      title = String(data.fullName || id);
      subtitle = String(data.phone || '');
      break;
    case 'users': {
      const role = String(data.role || 'trainee') as UserAccount['role'];
      title = String(data.fullName || data.username || id);
      subtitle = `${ROLE_LABELS_AR[role] ?? role}${data.phone ? ` · ${String(data.phone)}` : ''}`;
      canRestore =
        canRestore &&
        data.anonymized !== true &&
        canRestoreUserAccount(actor, {
          uid: id,
          role,
          superAdmin: data.superAdmin === true,
        });
      break;
    }
    case 'plans':
      title = String(data.name || id);
      subtitle = data.priceEgp !== undefined ? `${String(data.priceEgp)} ج.م` : '';
      break;
    case 'sports':
      title = String(data.name || id);
      subtitle = String(data.description || '').slice(0, 60);
      break;
    case 'classes':
      title = String(data.title || id);
      subtitle = [data.sportName, data.coachName].filter(Boolean).join(' · ');
      break;
    case 'rewards':
      title = String(data.name || id);
      subtitle = data.pointsCost !== undefined ? `${String(data.pointsCost)} نقطة` : '';
      break;
    case 'announcements':
      title = String(data.title || id);
      subtitle = String(data.body || '').slice(0, 60);
      break;
    case 'joinRequests':
      title = String(data.fullName || id);
      subtitle = String(data.phone || '');
      break;
    case 'exercises':
      title = String(data.title || id);
      subtitle = String(data.sportName || data.muscleGroup || '');
      break;
    case 'planTemplates':
      title = String(data.title || id);
      subtitle = String(data.coachName || data.goal || '');
      break;
  }

  return {
    id,
    entityType: type,
    entityLabelAr: meta.labelAr,
    title,
    subtitle,
    archivedAtMs,
    archivedBy: String(data.archivedBy || ''),
    archiveReason: String(data.archiveReason || data.statusReason || ''),
    daysElapsed,
    daysRemaining,
    eligibleForPermanentDelete: daysElapsed >= RECYCLE_BIN_RETENTION_DAYS,
    canRestore,
    raw: data,
  };
}

/**
 * Loads archived records across all authorized collections (or a single filtered entity type).
 * Shows both newly archived items (`archived == true`) and legacy soft-archived items (`active == false` / `status == 'archived'`).
 */
export async function listRecycleBinItems(
  actor: UserAccount,
  filterType: RecycleEntityType | 'all' = 'all'
): Promise<RecycleBinItem[]> {
  const typesToLoad = (
    filterType === 'all' ? RECYCLE_ENTITY_LIST.map((e) => e.type) : [filterType]
  ).filter((type) => canViewRecycleEntity(actor, type));

  if (typesToLoad.length === 0) return [];

  const nowMs = Date.now();
  const results = await Promise.all(
    typesToLoad.map(async (type) => {
      const meta = RECYCLE_ENTITY_META[type];
      try {
        let q;
        if (type === 'joinRequests') {
          q = query(
            collection(db, meta.collectionName),
            where('status', '==', 'archived'),
            limit(120)
          );
        } else if (type === 'users') {
          if (actor.role === 'admin') {
            q = query(
              collection(db, meta.collectionName),
              where('archived', '==', true),
              limit(120)
            );
          } else {
            q = query(
              collection(db, meta.collectionName),
              where('role', 'in', ['trainee', 'coach', 'staff']),
              limit(200)
            );
          }
        } else if (type === 'members') {
          q = query(
            collection(db, meta.collectionName),
            where('archived', '==', true),
            limit(120)
          );
        } else {
          q = query(
            collection(db, meta.collectionName),
            where('active', '==', false),
            limit(120)
          );
        }

        const snap = await getDocs(q);
        return snap.docs
          .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
          .filter(({ data }) => {
            if (type === 'users') return data.archived === true;
            if (type === 'joinRequests') return data.status === 'archived';
            if (type === 'members') return data.archived === true;
            return data.active === false || data.archived === true;
          })
          .map(({ id, data }) => buildRecycleItem(actor, type, id, data, nowMs));
      } catch (err) {
        // Skip collections that return permission-denied so one restricted entity never breaks the whole bin
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (code === 'permission-denied') return [];
        handleFirestoreError(err, OperationType.LIST, meta.collectionName);
        return [];
      }
    })
  );

  return results
    .flat()
    .sort((a, b) => (b.archivedAtMs ?? 0) - (a.archivedAtMs ?? 0));
}

// ============================================================================
// Step (e): Permanent Delete (Dependency Check) + Anonymize (SuperAdmin Only)
// ============================================================================

export interface DependencyBlocker {
  key: string;
  labelAr: string;
  detailAr: string;
}

export interface DependencyCheckResult {
  blocked: boolean;
  blockers: DependencyBlocker[];
  checkedAtMs: number;
}

const CRITICAL_AUDIT_ACTIONS = new Set([
  'PAYMENT_RECORDED',
  'PAYMENT_VOIDED',
  'SUBSCRIPTION_CREATED',
  'SUBSCRIPTION_RENEWED',
  'SUBSCRIPTION_UPGRADED',
  'SUBSCRIPTION_CANCELLED',
  'SUBSCRIPTION_FROZEN',
  'PAYROLL_GENERATED',
  'PAYROLL_PAID',
  'PAYROLL_VOIDED',
  'ADVANCE_RECORDED',
  'ADVANCE_VOIDED',
  'COACH_PAYOUT_RECORDED',
  'COACH_PAYOUT_VOIDED',
  'EXPENSE_RECORDED',
  'EXPENSE_APPROVED',
  'EXPENSE_VOIDED',
  'POINTS_ADJUSTED',
  'REWARD_APPROVED',
  'VOUCHER_REDEEMED',
  'SUPERADMIN_CHANGED',
  'LOGIN_REISSUED',
]);

async function hasAnyDoc(collectionName: string, field: string, op: '==' | 'array-contains', value: string): Promise<boolean> {
  if (!value) return false;
  const snap = await getDocs(
    query(collection(db, collectionName), where(field, op, value), limit(1))
  );
  return !snap.empty;
}

async function hasCriticalAuditRef(targetId: string): Promise<boolean> {
  if (!targetId) return false;
  const snap = await getDocs(
    query(collection(db, 'auditLogs'), where('targetUid', '==', targetId), limit(50))
  );
  return snap.docs.some((d) => {
    const action = String(d.data()?.action ?? '');
    return CRITICAL_AUDIT_ACTIONS.has(action);
  });
}

/**
 * Checks whether an archived Recycle Bin item has any financial, attendance,
 * points, payroll, booking, subscription, or audit-critical references.
 */
export async function checkPermanentDeleteDependencies(
  actor: UserAccount,
  item: RecycleBinItem
): Promise<DependencyCheckResult> {
  if (!isSuperAdminUser(actor)) {
    throw new Error('فحص التبعيات والحذف النهائي متاح لمدير النظام (Super Admin) فقط.');
  }

  const blockers: DependencyBlocker[] = [];
  const raw = item.raw ?? {};

  try {
    if (item.entityType === 'members' || item.entityType === 'users') {
      const isUser = item.entityType === 'users';
      const memberId = isUser
        ? String(raw.memberId || item.id)
        : item.id;
      const userUid = isUser
        ? item.id
        : String(raw.userUid || '');
      const coachId = isUser
        ? String(raw.coachId || item.id)
        : '';

      const checks = await Promise.all([
        hasAnyDoc('payments', 'memberId', '==', memberId),
        hasAnyDoc('subscriptions', 'memberId', '==', memberId),
        hasAnyDoc('attendance', 'memberId', '==', memberId),
        hasAnyDoc('pointsLedger', 'memberId', '==', memberId),
        hasAnyDoc('rewardRedemptions', 'memberId', '==', memberId),
        hasAnyDoc('vouchers', 'memberId', '==', memberId),
        hasAnyDoc('bookings', 'memberId', '==', memberId),
        userUid ? hasAnyDoc('payrollItems', 'employeeUid', '==', userUid) : Promise.resolve(false),
        userUid ? hasAnyDoc('advances', 'employeeUid', '==', userUid) : Promise.resolve(false),
        coachId ? hasAnyDoc('coachPayouts', 'coachId', '==', coachId) : Promise.resolve(false),
        coachId ? hasAnyDoc('deliveredClasses', 'coachId', '==', coachId) : Promise.resolve(false),
        hasCriticalAuditRef(item.id),
      ]);

      const labels: Array<[boolean, string, string, string]> = [
        [checks[0], 'payments', 'مدفوعات مسجلة', 'توجد إيصالات أو مدفوعات مرتبطة بهذا العضو/الحساب.'],
        [checks[1], 'subscriptions', 'اشتراكات مسجلة', 'توجد اشتراكات تاريخية أو حالية مرتبطة بهذا السجل.'],
        [checks[2], 'attendance', 'سجلات حضور', 'توجد بصمات أو زيارات حضور مسجلة في التاريخ.'],
        [checks[3], 'pointsLedger', 'حركات نقاط', 'توجد قيود في سجل النقاط مرتبطة بهذا العضو.'],
        [checks[4], 'rewardRedemptions', 'طلبات مكافآت', 'توجد طلبات استبدال مكافآت مرتبطة بهذا العضو.'],
        [checks[5], 'vouchers', 'قسائم مكافآت', 'توجد قسائم (Vouchers) صادرة لهذا العضو.'],
        [checks[6], 'bookings', 'حجوزات حصص', 'توجد حجوزات حصص مرتبطة بهذا العضو.'],
        [checks[7], 'payrollItems', 'بنود رواتب', 'توجد مسيرات رواتب مرتبطة بهذا الحساب.'],
        [checks[8], 'advances', 'سلف مالية', 'توجد سلف مالية مسجلة على هذا الحساب.'],
        [checks[9], 'coachPayouts', 'صرف مستحقات مدرب', 'توجد دفعات عمولات أو رواتب مدرب مسجلة.'],
        [checks[10], 'deliveredClasses', 'حصص منفّذة للمدرب', 'توجد سجلات حصص تدريبية منفّذة مرتبطة بهذا المدرب.'],
        [checks[11], 'auditLogs', 'سجل تدقيق حرج', 'توجد أحداث مالية أو أمنية حرجة موثقة في سجل التدقيق لهذا السجل.'],
      ];

      for (const [hit, key, labelAr, detailAr] of labels) {
        if (hit) blockers.push({ key, labelAr, detailAr });
      }
    } else if (item.entityType === 'sports') {
      const [hasSubs, hasPlans, hasClasses] = await Promise.all([
        hasAnyDoc('subscriptions', 'sportIds', 'array-contains', item.id),
        hasAnyDoc('plans', 'sportIds', 'array-contains', item.id),
        hasAnyDoc('classes', 'sportId', '==', item.id),
      ]);
      if (hasSubs) {
        blockers.push({
          key: 'subscriptions',
          labelAr: 'اشتراكات مرتبطة بالنشاط',
          detailAr: 'توجد اشتراكات مسجلة تحتوي على هذا النشاط.',
        });
      }
      if (hasPlans) {
        blockers.push({
          key: 'plans',
          labelAr: 'باقات مرتبطة بالنشاط',
          detailAr: 'توجد باقات اشتراك تستخدم هذا النشاط.',
        });
      }
      if (hasClasses) {
        blockers.push({
          key: 'classes',
          labelAr: 'حصص مرتبطة بالنشاط',
          detailAr: 'توجد حصص في الجدول مرتبطة بهذا النشاط.',
        });
      }
    } else if (item.entityType === 'plans') {
      const hasSubs = await hasAnyDoc('subscriptions', 'planId', '==', item.id);
      if (hasSubs) {
        blockers.push({
          key: 'subscriptions',
          labelAr: 'اشتراكات مرتبطة بالباقة',
          detailAr: 'توجد اشتراكات تاريخية أو حالية أُنشئت باستخدام هذه الباقة.',
        });
      }
    } else if (item.entityType === 'classes') {
      const hasBookings = await hasAnyDoc('bookings', 'classId', '==', item.id);
      if (hasBookings) {
        blockers.push({
          key: 'bookings',
          labelAr: 'حجوزات مرتبطة بالحصة',
          detailAr: 'توجد حجوزات أعضاء مسجلة على هذه الحصة.',
        });
      }
    } else if (item.entityType === 'rewards') {
      const hasRedemptions = await hasAnyDoc('rewardRedemptions', 'rewardId', '==', item.id);
      if (hasRedemptions) {
        blockers.push({
          key: 'rewardRedemptions',
          labelAr: 'طلبات استبدال مرتبطة بالمكافأة',
          detailAr: 'توجد عمليات استبدال مسجلة لهذه المكافأة.',
        });
      }
    } else if (item.entityType === 'joinRequests') {
      const convertedMemberId = String(raw.convertedMemberId || '');
      if (convertedMemberId) {
        blockers.push({
          key: 'convertedMember',
          labelAr: 'طلب محوّل إلى عضو',
          detailAr: 'تم تحويل هذا الطلب إلى ملف عضو فعلي ولا يمكن حذفه نهائياً.',
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, RECYCLE_ENTITY_META[item.entityType].collectionName);
  }

  return {
    blocked: blockers.length > 0,
    blockers,
    checkedAtMs: Date.now(),
  };
}

/**
 * Permanently deletes an archived Recycle Bin record (strictly superAdmin-only).
 * Enforces exact name match, mandatory reason, 30-day retention or explicit override,
 * and fresh dependency check blocking deletion if any linked records exist.
 */
export async function permanentlyDeleteFromRecycleBin(
  actor: UserAccount,
  item: RecycleBinItem,
  typedName: string,
  rawReason: string,
  overrideRetention: boolean
): Promise<void> {
  if (!isSuperAdminUser(actor)) {
    throw new Error('الحذف النهائي متاح لمدير النظام (Super Admin) فقط.');
  }
  if (typedName.trim() !== item.title.trim()) {
    throw new Error('الاسم المكتوب غير مطابق تماماً لاسم العنصر.');
  }
  const reason = validateArchiveReason(rawReason);
  if (!item.eligibleForPermanentDelete && !overrideRetention) {
    throw new Error(
      `لم تمر مهلة الـ ${RECYCLE_BIN_RETENTION_DAYS} يوماً بعد. فعّل خيار التجاوز إذا أردت الحذف قبل موعده.`
    );
  }
  if (item.entityType === 'users' && item.id === actor.uid) {
    throw new Error('لا يمكن حذف حسابك الشخصي نهائياً.');
  }

  const depCheck = await checkPermanentDeleteDependencies(actor, item);
  if (depCheck.blocked) {
    const names = depCheck.blockers.map((b) => b.labelAr).join('، ');
    throw new Error(`لا يمكن الحذف النهائي لوجود سجلات مرتبطة: ${names}.`);
  }

  const meta = RECYCLE_ENTITY_META[item.entityType];
  const ref = doc(db, meta.collectionName, item.id);
  const now = serverTimestamp();

  try {
    const batch = writeBatch(db);

    if (item.entityType === 'users') {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const u = snap.data() as UserAccount;
        if (u.archived !== true) {
          throw new Error('الحساب ليس في سلة المحذوفات حالياً.');
        }
        if (u.role === 'admin' || u.superAdmin === true) {
          const sumSnap = await getDoc(doc(db, 'summary', 'accounts'));
          const summary = sumSnap.exists() ? (sumSnap.data() as AccountsSummary) : null;
          if (summary && summary.activeAdmins <= 1 && u.role === 'admin') {
            throw new Error('لا يمكن حذف آخر مدير في النظام.');
          }
          if (summary && (summary.activeSuperAdmins ?? 0) <= 1 && u.superAdmin === true) {
            throw new Error('لا يمكن حذف آخر مدير نظام (Super Admin).');
          }
        }
        if (u.username) batch.delete(doc(db, 'loginIndex', await hashUsernameLookup(u.username)));
        if (u.phone) batch.delete(doc(db, 'loginIndex', await hashPhoneLookup(u.phone)));
      }
    }

    batch.delete(ref);
    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'RECORD_PURGED',
      targetUid: item.id,
      targetLabel: `${item.title} (${meta.labelAr})`,
      details: `${overrideRetention && !item.eligibleForPermanentDelete ? '[تجاوز مهلة 30 يوم] ' : ''}حذف نهائي من سلة المحذوفات بعد اجتياز فحص التبعيات. السبب: ${reason}`,
      createdAt: now,
    });

    await batch.commit();
  } catch (error) {
    if (error instanceof Error && !('code' in error)) throw error;
    handleFirestoreError(error, OperationType.DELETE, `${meta.collectionName}/${item.id}`);
  }
}

/**
 * Permanently anonymizes PII on a member or user account while preserving all
 * financial books, subscriptions, attendance, points, payroll, and audit history.
 * Strictly superAdmin-only. Also deletes loginIndex hashes so login stays blocked.
 */
export async function anonymizeAccountOrMember(
  actor: UserAccount,
  item: RecycleBinItem,
  typedName: string,
  rawReason: string
): Promise<void> {
  if (!isSuperAdminUser(actor)) {
    throw new Error('إخفاء البيانات الشخصية (Anonymize) متاح لمدير النظام (Super Admin) فقط.');
  }
  if (item.entityType !== 'users' && item.entityType !== 'members') {
    throw new Error('إخفاء الهوية متاح لحسابات المستخدمين وملفات الأعضاء فقط.');
  }
  if (item.entityType === 'users' && item.id === actor.uid) {
    throw new Error('لا يمكن إخفاء بيانات حسابك الشخصي.');
  }
  if (typedName.trim() !== item.title.trim()) {
    throw new Error('الاسم المكتوب غير مطابق تماماً لاسم السجل.');
  }
  const reason = validateArchiveReason(rawReason);

  const shortTag = item.id.slice(0, 6).toUpperCase();
  const anonName = item.entityType === 'members' ? `عضو مجهول ${shortTag}` : `مستخدم مجهول ${shortTag}`;
  const anonPhone = '01000000000';
  const now = serverTimestamp();

  try {
    const batch = writeBatch(db);
    const meta = RECYCLE_ENTITY_META[item.entityType];

    if (item.entityType === 'users') {
      const userSnap = await getDoc(doc(db, 'users', item.id));
      if (!userSnap.exists()) throw new Error('الحساب غير موجود.');
      const u = userSnap.data() as UserAccount;
      if (u.username) batch.delete(doc(db, 'loginIndex', await hashUsernameLookup(u.username)));
      if (u.phone) batch.delete(doc(db, 'loginIndex', await hashPhoneLookup(u.phone)));

      batch.update(doc(db, 'users', item.id), {
        fullName: anonName,
        fullNameLower: anonName.toLowerCase(),
        phone: anonPhone,
        recoveryEmail: '',
        photoUrl: '',
        notes: '',
        active: false,
        archived: true,
        anonymized: true,
        anonymizedAt: now,
        anonymizedBy: actor.uid,
        archiveReason: reason,
        updatedAt: now,
      });

      const linkedMemberId = u.memberId || item.id;
      const memberSnap = await getDoc(doc(db, 'members', linkedMemberId));
      if (memberSnap.exists()) {
        batch.update(doc(db, 'members', linkedMemberId), {
          fullName: `عضو مجهول ${shortTag}`,
          fullNameLower: `عضو مجهول ${shortTag}`.toLowerCase(),
          phone: anonPhone,
          photoUrl: '',
          birthDate: '',
          emergencyContactName: '',
          emergencyContactPhone: '',
          healthNotes: '',
          coachNotes: '',
          active: false,
          archived: true,
          anonymized: true,
          anonymizedAt: now,
          anonymizedBy: actor.uid,
          archiveReason: reason,
          updatedAt: now,
        });
      }
    } else {
      const memberSnap = await getDoc(doc(db, 'members', item.id));
      if (!memberSnap.exists()) throw new Error('ملف العضو غير موجود.');
      const m = memberSnap.data() as Record<string, unknown>;
      batch.update(doc(db, 'members', item.id), {
        fullName: anonName,
        fullNameLower: anonName.toLowerCase(),
        phone: anonPhone,
        photoUrl: '',
        birthDate: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
        healthNotes: '',
        coachNotes: '',
        active: false,
        archived: true,
        anonymized: true,
        anonymizedAt: now,
        anonymizedBy: actor.uid,
        archiveReason: reason,
        updatedAt: now,
      });

      const linkedUid = typeof m.userUid === 'string' ? m.userUid : '';
      if (linkedUid && linkedUid !== actor.uid) {
        const userSnap = await getDoc(doc(db, 'users', linkedUid));
        if (userSnap.exists()) {
          const u = userSnap.data() as UserAccount;
          if (u.role === 'trainee') {
            if (u.username) batch.delete(doc(db, 'loginIndex', await hashUsernameLookup(u.username)));
            if (u.phone) batch.delete(doc(db, 'loginIndex', await hashPhoneLookup(u.phone)));
            batch.update(doc(db, 'users', linkedUid), {
              fullName: `مستخدم مجهول ${shortTag}`,
              fullNameLower: `مستخدم مجهول ${shortTag}`.toLowerCase(),
              phone: anonPhone,
              recoveryEmail: '',
              photoUrl: '',
              notes: '',
              active: false,
              archived: true,
              anonymized: true,
              anonymizedAt: now,
              anonymizedBy: actor.uid,
              archiveReason: reason,
              updatedAt: now,
            });
          }
        }
      }
    }

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'RECORD_ANONYMIZED',
      targetUid: item.id,
      targetLabel: `${item.title} (${meta.labelAr}) -> ${anonName}`,
      details: `إخفاء البيانات الشخصية مع الحفاظ على السجلات المالية والتاريخية والتدقيق. السبب: ${reason}`,
      createdAt: now,
    });

    await batch.commit();
  } catch (error) {
    if (error instanceof Error && !('code' in error)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `${RECYCLE_ENTITY_META[item.entityType].collectionName}/${item.id}`);
  }
}
