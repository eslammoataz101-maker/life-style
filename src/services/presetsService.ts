import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_ROLE_PRESETS,
  diffPermissions,
  PERMISSION_BY_ID,
  sanitizePermissionsForRole,
  type AssignablePermissionRole,
  type PermissionsMap,
  type RolePreset,
} from '../config/permissions';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { UserAccount } from '../types/auth';

const PRESETS_COLLECTION = 'rolePresets';

function sortPresets(presets: RolePreset[]): RolePreset[] {
  return [...presets].sort((a, b) => {
    // System presets first, then staff before coach, then Arabic name
    if (Boolean(a.isSystem) !== Boolean(b.isSystem)) {
      return a.isSystem ? -1 : 1;
    }
    if (a.targetRole !== b.targetRole) {
      return a.targetRole === 'staff' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'ar');
  });
}

function makePresetId(name: string): string {
  const safeSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  const rand = Math.random().toString(36).slice(2, 8);
  return `preset_${safeSlug || 'custom'}_${rand}`;
}

/**
 * Loads all permission presets from `/rolePresets`.
 * Merges built-in Arabic defaults if any system preset has not yet been seeded
 * so admins/delegates always have ready templates immediately.
 */
export async function listRolePresets(): Promise<RolePreset[]> {
  try {
    const snap = await getDocs(collection(db, PRESETS_COLLECTION));
    const remoteById = new Map<string, RolePreset>();
    for (const d of snap.docs) {
      const data = d.data() as RolePreset;
      remoteById.set(d.id, {
        ...data,
        id: d.id,
        permissions: sanitizePermissionsForRole(data.targetRole, data.permissions),
      });
    }

    for (const def of DEFAULT_ROLE_PRESETS) {
      if (!remoteById.has(def.id)) {
        remoteById.set(def.id, {
          ...def,
          permissions: { ...def.permissions },
        });
      }
    }

    return sortPresets(Array.from(remoteById.values()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, PRESETS_COLLECTION);
  }
}

/**
 * Seeds missing default system presets into `/rolePresets` (admin-only).
 */
export async function seedDefaultPresetsIfMissing(adminProfile: UserAccount): Promise<number> {
  if (adminProfile.role !== 'admin') return 0;

  try {
    const snap = await getDocs(collection(db, PRESETS_COLLECTION));
    const existingIds = new Set(snap.docs.map((d) => d.id));
    const missing = DEFAULT_ROLE_PRESETS.filter((p) => !existingIds.has(p.id));
    if (missing.length === 0) return 0;

    const batch = writeBatch(db);
    const now = serverTimestamp();

    for (const preset of missing) {
      batch.set(doc(db, PRESETS_COLLECTION, preset.id), {
        id: preset.id,
        name: preset.name,
        description: preset.description,
        targetRole: preset.targetRole,
        permissions: sanitizePermissionsForRole(preset.targetRole, preset.permissions),
        isSystem: true,
        createdAt: now,
        updatedAt: now,
        createdBy: adminProfile.uid,
      });
    }

    await batch.commit();
    return missing.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, PRESETS_COLLECTION);
  }
}

export interface SaveRolePresetInput {
  id?: string;
  name: string;
  description: string;
  targetRole: AssignablePermissionRole;
  permissions: PermissionsMap;
  isSystem?: boolean;
}

/**
 * Creates or updates a permission preset in `/rolePresets`.
 * Editing a preset NEVER silently changes existing users — apply explicitly via `reapplyPresetToUser`.
 */
export async function saveRolePreset(
  adminProfile: UserAccount,
  input: SaveRolePresetInput
): Promise<RolePreset> {
  if (adminProfile.role !== 'admin') {
    throw new Error('إدارة قوالب الصلاحيات متاحة لمدير النادي أو مدير النظام فقط.');
  }

  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 80) {
    throw new Error('يرجى إدخال اسم القالب (من 2 إلى 80 حرفاً).');
  }
  if (description.length > 300) {
    throw new Error('وصف القالب يجب ألا يتجاوز 300 حرف.');
  }

  const cleanPerms = sanitizePermissionsForRole(input.targetRole, input.permissions);
  const presetId = input.id?.trim() || makePresetId(name);
  const presetRef = doc(db, PRESETS_COLLECTION, presetId);
  const existingSnap = await getDoc(presetRef);
  const now = serverTimestamp();
  const batch = writeBatch(db);

  if (existingSnap.exists()) {
    const existing = existingSnap.data() as RolePreset;
    batch.set(presetRef, {
      id: presetId,
      name,
      description,
      targetRole: input.targetRole,
      permissions: cleanPerms,
      isSystem: Boolean(existing.isSystem),
      createdAt: existing.createdAt ?? now,
      updatedAt: now,
      createdBy: existing.createdBy || adminProfile.uid,
    });
  } else {
    batch.set(presetRef, {
      id: presetId,
      name,
      description,
      targetRole: input.targetRole,
      permissions: cleanPerms,
      isSystem: Boolean(input.isSystem),
      createdAt: now,
      updatedAt: now,
      createdBy: adminProfile.uid,
    });
  }

  const isUpdate = existingSnap.exists();
  const enabledCount = Object.keys(cleanPerms).length;
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: adminProfile.role,
    action: isUpdate ? 'PRESET_UPDATED' : 'PRESET_CREATED',
    targetUid: presetId,
    targetLabel: name,
    details: `${isUpdate ? 'تم تعديل' : 'تم إنشاء'} قالب الصلاحيات (${name}) لدور ${
      input.targetRole === 'staff' ? 'موظف' : 'مدرب'
    } بعدد ${enabledCount} صلاحية (بدون تغيير الحسابات القائمة تلقائياً).`,
    createdAt: now,
  });

  try {
    await batch.commit();
    return {
      id: presetId,
      name,
      description,
      targetRole: input.targetRole,
      permissions: cleanPerms,
      isSystem: existingSnap.exists() ? Boolean((existingSnap.data() as RolePreset).isSystem) : Boolean(input.isSystem),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${PRESETS_COLLECTION}/${presetId}`);
  }
}

export async function deleteRolePreset(
  adminProfile: UserAccount,
  preset: RolePreset
): Promise<void> {
  if (adminProfile.role !== 'admin') {
    throw new Error('حذف قوالب الصلاحيات متاح لمدير النادي أو مدير النظام فقط.');
  }
  if (preset.isSystem) {
    throw new Error('لا يمكن حذف القوالب الأساسية للنظام، يمكنك تعديلها فقط.');
  }

  try {
    await deleteDoc(doc(db, PRESETS_COLLECTION, preset.id));

    const batch = writeBatch(db);
    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: adminProfile.uid,
      actorName: adminProfile.fullName,
      actorRole: adminProfile.role,
      action: 'PRESET_DELETED',
      targetUid: preset.id,
      targetLabel: preset.name,
      details: `تم حذف قالب الصلاحيات المخصص (${preset.name}). الحسابات الحالية تحتفظ بصلاحياتها المنسوخة.`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PRESETS_COLLECTION}/${preset.id}`);
  }
}

function summarizeDiffAr(before: PermissionsMap | undefined, after: PermissionsMap): string {
  const { added, removed } = diffPermissions(before, after);
  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(`إضافة: ${added.map((k) => PERMISSION_BY_ID[k].label).join('، ')}`);
  }
  if (removed.length > 0) {
    parts.push(`إزالة: ${removed.map((k) => PERMISSION_BY_ID[k].label).join('، ')}`);
  }
  return parts.length > 0 ? parts.join(' | ') : 'بدون تغييرات فعلية في مفاتيح الصلاحيات';
}

/**
 * Explicitly re-applies a preset's current permissions onto an existing staff/coach account.
 * Writes a `PRESET_REAPPLIED` audit log entry with before/after diff.
 */
export async function reapplyPresetToUser(
  actorProfile: UserAccount,
  targetUser: UserAccount,
  preset: RolePreset
): Promise<PermissionsMap> {
  if (targetUser.uid === actorProfile.uid) {
    throw new Error('لا يمكنك تعديل صلاحيات حسابك الخاص.');
  }
  if (targetUser.role !== 'staff' && targetUser.role !== 'coach') {
    throw new Error('يمكن تطبيق القوالب على حسابات الموظفين والمدربين فقط.');
  }

  const nextPerms = sanitizePermissionsForRole(targetUser.role, preset.permissions);
  const beforePerms = sanitizePermissionsForRole(targetUser.role, targetUser.permissions as PermissionsMap | undefined);
  const diffText = summarizeDiffAr(beforePerms, nextPerms).slice(0, 400);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'users', targetUser.uid), {
    permissions: nextPerms,
    presetId: preset.id,
    presetName: preset.name,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actorProfile.uid,
    actorName: actorProfile.fullName,
    actorRole: actorProfile.role,
    action: 'PRESET_REAPPLIED',
    targetUid: targetUser.uid,
    targetLabel: `${targetUser.fullName} (${targetUser.username})`,
    details: `إعادة تطبيق القالب "${preset.name}" — ${diffText}`.slice(0, 500),
    createdAt: now,
  });

  try {
    await batch.commit();
    return nextPerms;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}
