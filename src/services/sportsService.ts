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
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { UserAccount } from '../types/auth';
import {
  SPORT_ICON_OPTIONS,
  SPORT_VALIDATION_LIMITS,
  type OperationsSummary,
  type SportActivity,
  type SportIconKey,
} from '../types/gym';
import { normalizeSearchText } from '../utils/validation';

export interface PaginatedSportsResult {
  items: SportActivity[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export type SportStatusFilter = 'all' | 'active' | 'archived';

const VALID_ICON_KEYS = new Set<string>(SPORT_ICON_OPTIONS.map((o) => o.key));

function mapSportDoc(snap: DocumentSnapshot): SportActivity {
  const data = snap.data() as Omit<SportActivity, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

export async function getOperationsSummary(): Promise<OperationsSummary | null> {
  const path = 'summary/operations';
  try {
    const snap = await getDoc(doc(db, 'summary', 'operations'));
    if (!snap.exists()) return null;
    return snap.data() as OperationsSummary;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listSportsPaginated(
  viewer: UserAccount,
  options: {
    statusFilter?: SportStatusFilter;
    pageSize?: number;
    cursor?: DocumentSnapshot | null;
  } = {}
): Promise<PaginatedSportsResult> {
  const pageSize = options.pageSize ?? 20;
  const constraints: QueryConstraint[] = [];

  // Strictly match firestore.rules: trainees may ONLY list active == true sports
  if (viewer.role === 'trainee') {
    constraints.push(where('active', '==', true));
  } else if (options.statusFilter === 'active') {
    constraints.push(where('active', '==', true));
  } else if (options.statusFilter === 'archived') {
    constraints.push(where('active', '==', false));
  } else {
    constraints.push(orderBy('nameLower', 'asc'));
  }

  if (options.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'sports'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map(mapSportDoc);
    // Keep consistent Arabic alphabetical sort when filtered by active (zero composite index needed)
    if (viewer.role === 'trainee' || options.statusFilter === 'active' || options.statusFilter === 'archived') {
      items.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    }
    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((i) => i.pendingSync),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'sports');
  }
}

/**
 * Fetches sports for dropdowns/multi-select pickers (Plans, Members, Coaches, Schedule)
 * with a single zero-composite-index query honoring RBAC.
 */
export async function listSportsForSelection(
  viewer: UserAccount,
  activeOnly = true
): Promise<SportActivity[]> {
  const constraints: QueryConstraint[] = [];
  if (viewer.role === 'trainee' || activeOnly) {
    constraints.push(where('active', '==', true));
  }
  constraints.push(limit(100));

  try {
    const snap = await getDocs(query(collection(db, 'sports'), ...constraints));
    const items = snap.docs.map(mapSportDoc);
    items.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'sports');
  }
}

/**
 * Searches ALL sports in Firestore (not limited to loaded pages) using the normalized nameLower field
 * with zero composite indexes required and full RBAC compliance.
 */
export async function searchSportsGlobal(
  viewer: UserAccount,
  rawQuery: string,
  statusFilter: SportStatusFilter = 'all'
): Promise<SportActivity[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const norm = normalizeSearchText(trimmed);
  const sportsRef = collection(db, 'sports');

  const matchesFilter = (sport: SportActivity) => {
    if (viewer.role === 'trainee' && !sport.active) return false;
    if (statusFilter === 'active' && !sport.active) return false;
    if (statusFilter === 'archived' && sport.active) return false;
    return true;
  };

  try {
    if (viewer.role !== 'trainee') {
      // Fast single-field prefix query over ALL sports via nameLower
      const prefixSnap = await getDocs(
        query(
          sportsRef,
          where('nameLower', '>=', norm),
          where('nameLower', '<=', `${norm}\uf8ff`),
          limit(30)
        )
      );
      const map = new Map<string, SportActivity>();
      for (const docSnap of prefixSnap.docs) {
        const sport = mapSportDoc(docSnap);
        if (matchesFilter(sport)) {
          map.set(sport.id, sport);
        }
      }
      if (map.size > 0) {
        return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      }
    }

    // Substring fallback (bounded multi-page scan) honoring RBAC constraints
    const baseConstraints: QueryConstraint[] =
      viewer.role === 'trainee' || statusFilter === 'active'
        ? [where('active', '==', true)]
        : statusFilter === 'archived'
          ? [where('active', '==', false)]
          : [];

    const results: SportActivity[] = [];
    let scanCursor: DocumentSnapshot | null = null;
    for (let page = 0; page < 4; page++) {
      const pageConstraints: QueryConstraint[] = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(sportsRef, ...pageConstraints));
      for (const docSnap of snap.docs) {
        const sport = mapSportDoc(docSnap);
        const hay = `${sport.nameLower} ${normalizeSearchText(sport.description)} ${sport.defaultCoachNames
          .map(normalizeSearchText)
          .join(' ')}`;
        if (matchesFilter(sport) && hay.includes(norm)) {
          results.push(sport);
        }
      }
      if (snap.docs.length < 50 || results.length >= 40) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }
    return results.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'sports');
  }
}

export interface SportUpsertInput {
  name: string;
  icon: SportIconKey;
  color: string;
  description: string;
  maxCapacity: number;
  defaultCoaches: { uid: string; fullName: string }[];
  active?: boolean;
}

function validateSportInput(input: SportUpsertInput) {
  const name = input.name.trim();
  const nameLower = normalizeSearchText(name);
  const description = input.description.trim();
  const color = input.color.trim();
  const maxCapacity = Math.round(input.maxCapacity);

  if (
    name.length < SPORT_VALIDATION_LIMITS.nameMin ||
    name.length > SPORT_VALIDATION_LIMITS.nameMax
  ) {
    throw new Error('اسم النشاط الرياضي يجب أن يكون بين حرفين و80 حرفاً.');
  }
  if (!VALID_ICON_KEYS.has(input.icon)) {
    throw new Error('الأيقونة المختارة غير صالحة.');
  }
  if (!SPORT_VALIDATION_LIMITS.hexColorRegex.test(color)) {
    throw new Error('لون النشاط المختار غير صالح.');
  }
  if (description.length > SPORT_VALIDATION_LIMITS.descriptionMax) {
    throw new Error('وصف النشاط يجب ألا يتجاوز 400 حرف.');
  }
  if (
    !Number.isFinite(maxCapacity) ||
    maxCapacity < SPORT_VALIDATION_LIMITS.maxCapacityMin ||
    maxCapacity > SPORT_VALIDATION_LIMITS.maxCapacityMax
  ) {
    throw new Error('السعة القصوى يجب أن تكون رقماً صحيحاً بين 1 و500 متدرب.');
  }
  if (input.defaultCoaches.length > SPORT_VALIDATION_LIMITS.maxCoaches) {
    throw new Error('الحد الأقصى للمدربين الافتراضيين هو 20 مدرباً.');
  }

  const dedupedCoaches = Array.from(
    new Map(input.defaultCoaches.map((c) => [c.uid, c])).values()
  );

  return {
    name,
    nameLower,
    icon: input.icon,
    color,
    description,
    maxCapacity,
    defaultCoachIds: dedupedCoaches.map((c) => c.uid),
    defaultCoachNames: dedupedCoaches.map((c) => c.fullName.trim()),
  };
}

/**
 * Admin creates a new Sport atomically with summary/operations increment + immutable audit log.
 */
export async function createSportAsAdmin(
  adminProfile: UserAccount,
  input: SportUpsertInput
): Promise<string> {
  const clean = validateSportInput(input);
  const isActive = input.active ?? true;

  const sportRef = doc(collection(db, 'sports'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(sportRef, {
    id: sportRef.id,
    name: clean.name,
    nameLower: clean.nameLower,
    icon: clean.icon,
    color: clean.color,
    description: clean.description,
    maxCapacity: clean.maxCapacity,
    defaultCoachIds: clean.defaultCoachIds,
    defaultCoachNames: clean.defaultCoachNames,
    active: isActive,
    createdAt: now,
    updatedAt: now,
    createdBy: adminProfile.uid,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      totalSports: increment(1),
      activeSports: increment(isActive ? 1 : 0),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'SPORT_CREATED',
    targetUid: sportRef.id,
    targetLabel: clean.name,
    details: `تمت إضافة نشاط "${clean.name}" بسعة قصوى ${clean.maxCapacity} ومدربين (${clean.defaultCoachNames.length}).`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.CREATE, `sports/${sportRef.id}`);
  return sportRef.id;
}

/**
 * Admin updates an existing Sport atomically with summary delta (if active changed) + audit log.
 */
export async function updateSportAsAdmin(
  adminProfile: UserAccount,
  existingSport: SportActivity,
  input: SportUpsertInput
): Promise<void> {
  const clean = validateSportInput(input);
  const nextActive = input.active ?? existingSport.active;
  const activeChanged = nextActive !== existingSport.active;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'sports', existingSport.id), {
    name: clean.name,
    nameLower: clean.nameLower,
    icon: clean.icon,
    color: clean.color,
    description: clean.description,
    maxCapacity: clean.maxCapacity,
    defaultCoachIds: clean.defaultCoachIds,
    defaultCoachNames: clean.defaultCoachNames,
    active: nextActive,
    updatedAt: now,
  });

  if (activeChanged) {
    batch.set(
      doc(db, 'summary', 'operations'),
      {
        activeSports: increment(nextActive ? 1 : -1),
        updatedAt: now,
      },
      { merge: true }
    );
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: 'SPORT_UPDATED',
    targetUid: existingSport.id,
    targetLabel: clean.name,
    details: `تم تحديث بيانات نشاط "${clean.name}" (السعة: ${clean.maxCapacity}).`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `sports/${existingSport.id}`);
}

/**
 * Admin archives or restores a Sport (no hard deletes). Updates summary/operations + audit log atomically.
 */
export async function toggleSportActiveAsAdmin(
  adminProfile: UserAccount,
  sport: SportActivity,
  nextActive: boolean
): Promise<void> {
  if (sport.active === nextActive) return;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'sports', sport.id), {
    active: nextActive,
    updatedAt: now,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      activeSports: increment(nextActive ? 1 : -1),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: adminProfile.uid,
    actorName: adminProfile.fullName,
    actorRole: 'admin',
    action: nextActive ? 'SPORT_RESTORED' : 'SPORT_ARCHIVED',
    targetUid: sport.id,
    targetLabel: sport.name,
    details: nextActive
      ? `تمت استعادة نشاط "${sport.name}" للأنشطة النشطة.`
      : `تمت أرشفة نشاط "${sport.name}" وإخفاؤه عن المتدربين دون حذف سجلاته.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `sports/${sport.id}`);
}
