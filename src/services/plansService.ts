import {
  collection,
  doc,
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
  PLAN_VALIDATION_LIMITS,
  type PlanType,
  type SubscriptionPlan,
} from '../types/gym';
import { formatEGP, normalizeSearchText } from '../utils/validation';

export type PlanStatusFilter = 'all' | 'active' | 'archived';
export type PlanTypeFilter = 'all' | PlanType;

export interface PaginatedPlansResult {
  items: SubscriptionPlan[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

function mapPlanDoc(snap: DocumentSnapshot): SubscriptionPlan {
  const data = snap.data() as Omit<SubscriptionPlan, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function matchesSecondaryFilters(
  plan: SubscriptionPlan,
  viewer: UserAccount,
  filters: {
    statusFilter?: PlanStatusFilter;
    sportId?: string;
    planType?: PlanTypeFilter;
  }
): boolean {
  if (viewer.role === 'trainee' && !plan.active) return false;
  if (filters.statusFilter === 'active' && !plan.active) return false;
  if (filters.statusFilter === 'archived' && plan.active) return false;
  if (filters.sportId && filters.sportId !== 'all' && !plan.sportIds.includes(filters.sportId)) {
    return false;
  }
  if (filters.planType && filters.planType !== 'all' && plan.type !== filters.planType) {
    return false;
  }
  return true;
}

/**
 * Lists subscription plans with pagination, optional filters (status, sport, type),
 * strict RBAC compliance, and zero composite indexes required.
 */
export async function listPlansPaginated(
  viewer: UserAccount,
  options: {
    statusFilter?: PlanStatusFilter;
    sportId?: string;
    planType?: PlanTypeFilter;
    pageSize?: number;
    cursor?: DocumentSnapshot | null;
  } = {}
): Promise<PaginatedPlansResult> {
  const pageSize = options.pageSize ?? 20;
  const statusFilter: PlanStatusFilter =
    viewer.role === 'trainee' ? 'active' : (options.statusFilter ?? 'all');
  const sportId = options.sportId && options.sportId !== 'all' ? options.sportId : '';
  const planType = options.planType && options.planType !== 'all' ? options.planType : '';

  const hasSecondaryFilters =
    (viewer.role === 'trainee' && Boolean(sportId || planType)) ||
    (viewer.role !== 'trainee' &&
      [statusFilter !== 'all', Boolean(sportId), Boolean(planType)].filter(Boolean).length > 1);

  const constraints: QueryConstraint[] = [];

  // Choose ONE primary Firestore constraint so zero composite indexes are ever needed
  if (viewer.role === 'trainee') {
    // Strictly required by firestore.rules: trainees can ONLY query active == true
    constraints.push(where('active', '==', true));
  } else if (sportId) {
    constraints.push(where('sportIds', 'array-contains', sportId));
  } else if (statusFilter === 'active') {
    constraints.push(where('active', '==', true));
  } else if (statusFilter === 'archived') {
    constraints.push(where('active', '==', false));
  } else if (planType) {
    constraints.push(where('type', '==', planType));
  } else {
    constraints.push(orderBy('nameLower', 'asc'));
  }

  try {
    if (hasSecondaryFilters) {
      // Bounded scan when combining multiple filters client-side (still zero composite indexes)
      const collected: SubscriptionPlan[] = [];
      let scanCursor = options.cursor ?? null;
      let fromCache = false;
      let hasPendingWrites = false;
      let exhausted = false;

      for (let round = 0; round < 5 && collected.length < pageSize + 1; round++) {
        const roundConstraints: QueryConstraint[] = [...constraints];
        if (scanCursor) roundConstraints.push(startAfter(scanCursor));
        roundConstraints.push(limit(50));

        const snap = await getDocs(query(collection(db, 'plans'), ...roundConstraints));
        fromCache = fromCache || snap.metadata.fromCache;
        hasPendingWrites = hasPendingWrites || snap.metadata.hasPendingWrites;

        for (const docSnap of snap.docs) {
          const plan = mapPlanDoc(docSnap);
          if (
            matchesSecondaryFilters(plan, viewer, {
              statusFilter,
              sportId,
              planType: planType || 'all',
            })
          ) {
            collected.push(plan);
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
      items.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      return {
        items,
        lastDoc: scanCursor,
        hasMore,
        fromCache,
        hasPendingWrites: hasPendingWrites || items.some((p) => p.pendingSync),
      };
    }

    if (options.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'plans'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map(mapPlanDoc);

    if (viewer.role === 'trainee' || statusFilter !== 'all' || sportId || planType) {
      items.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    }

    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((p) => p.pendingSync),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'plans');
  }
}

/**
 * Searches ALL plans in Firestore (not limited to loaded pages) using nameLower prefix query
 * plus bounded substring fallback over plan name, sport names, and description.
 */
export async function searchPlansGlobal(
  viewer: UserAccount,
  rawQuery: string,
  filters: {
    statusFilter?: PlanStatusFilter;
    sportId?: string;
    planType?: PlanTypeFilter;
  } = {}
): Promise<SubscriptionPlan[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const norm = normalizeSearchText(trimmed);
  const plansRef = collection(db, 'plans');
  const effectiveFilters = {
    statusFilter: viewer.role === 'trainee' ? ('active' as PlanStatusFilter) : filters.statusFilter,
    sportId: filters.sportId,
    planType: filters.planType,
  };

  try {
    if (viewer.role !== 'trainee') {
      const prefixSnap = await getDocs(
        query(
          plansRef,
          where('nameLower', '>=', norm),
          where('nameLower', '<=', `${norm}\uf8ff`),
          limit(30)
        )
      );
      const map = new Map<string, SubscriptionPlan>();
      for (const docSnap of prefixSnap.docs) {
        const plan = mapPlanDoc(docSnap);
        if (matchesSecondaryFilters(plan, viewer, effectiveFilters)) {
          map.set(plan.id, plan);
        }
      }
      if (map.size > 0) {
        return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      }
    }

    const baseConstraints: QueryConstraint[] =
      viewer.role === 'trainee' || effectiveFilters.statusFilter === 'active'
        ? [where('active', '==', true)]
        : effectiveFilters.statusFilter === 'archived'
          ? [where('active', '==', false)]
          : [];

    const results: SubscriptionPlan[] = [];
    let scanCursor: DocumentSnapshot | null = null;
    for (let page = 0; page < 4; page++) {
      const pageConstraints: QueryConstraint[] = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(plansRef, ...pageConstraints));
      for (const docSnap of snap.docs) {
        const plan = mapPlanDoc(docSnap);
        if (!matchesSecondaryFilters(plan, viewer, effectiveFilters)) continue;
        const hay = `${plan.nameLower} ${normalizeSearchText(plan.description)} ${plan.sportNames
          .map(normalizeSearchText)
          .join(' ')}`;
        if (hay.includes(norm)) {
          results.push(plan);
        }
      }
      if (snap.docs.length < 50 || results.length >= 40) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }

    return results.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'plans');
  }
}

/**
 * Fetches active plans for selectors (e.g., subscribing a member in Step 4).
 */
export async function listActivePlansForSelection(): Promise<SubscriptionPlan[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'plans'), where('active', '==', true), limit(100))
    );
    const items = snap.docs.map(mapPlanDoc);
    items.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'plans');
  }
}

export interface PlanUpsertInput {
  name: string;
  sports: { id: string; name: string }[];
  type: PlanType;
  durationDays: number;
  sessionCount: number;
  priceEgp: number;
  allowedFreezeDays: number;
  description: string;
  active?: boolean;
}

function validatePlanInput(input: PlanUpsertInput) {
  const name = input.name.trim();
  const nameLower = normalizeSearchText(name);
  const description = input.description.trim();

  if (name.length < PLAN_VALIDATION_LIMITS.nameMin || name.length > PLAN_VALIDATION_LIMITS.nameMax) {
    throw new Error('اسم الباقة يجب أن يكون بين حرفين و100 حرف.');
  }

  const dedupedSports = Array.from(
    new Map(
      input.sports
        .map((s) => ({ id: s.id.trim(), name: s.name.trim() }))
        .filter((s) => s.id.length > 0 && s.name.length > 0)
        .map((s) => [s.id, s])
    ).values()
  );

  if (
    dedupedSports.length < PLAN_VALIDATION_LIMITS.minSports ||
    dedupedSports.length > PLAN_VALIDATION_LIMITS.maxSports
  ) {
    throw new Error('يجب اختيار نشاط رياضي واحد على الأقل (بحد أقصى 20 نشاطاً).');
  }

  if (input.type !== 'duration' && input.type !== 'sessions') {
    throw new Error('نوع الباقة المختار غير صالح.');
  }

  const durationDays =
    input.type === 'duration'
      ? Math.round(input.durationDays)
      : Number.isFinite(input.durationDays)
        ? Math.round(input.durationDays)
        : 0;
  const sessionCount = input.type === 'sessions' ? Math.round(input.sessionCount) : 0;

  if (
    !Number.isFinite(durationDays) ||
    durationDays < PLAN_VALIDATION_LIMITS.durationDaysMin ||
    durationDays > PLAN_VALIDATION_LIMITS.durationDaysMax
  ) {
    throw new Error('مدة الباقة يجب أن تكون بين 0 و1095 يوماً.');
  }
  if (input.type === 'duration' && durationDays < 1) {
    throw new Error('مدة الباقة يجب أن تكون يوماً واحداً على الأقل.');
  }

  if (
    !Number.isFinite(sessionCount) ||
    sessionCount < PLAN_VALIDATION_LIMITS.sessionCountMin ||
    sessionCount > PLAN_VALIDATION_LIMITS.sessionCountMax
  ) {
    throw new Error('عدد الحصص يجب أن يكون بين 0 و500 حصة.');
  }
  if (input.type === 'sessions' && sessionCount < 1) {
    throw new Error('عدد الحصص يجب أن يكون حصة واحدة على الأقل.');
  }

  const priceEgp = Math.round(input.priceEgp * 100) / 100;
  if (
    !Number.isFinite(priceEgp) ||
    priceEgp < PLAN_VALIDATION_LIMITS.priceEgpMin ||
    priceEgp > PLAN_VALIDATION_LIMITS.priceEgpMax
  ) {
    throw new Error('سعر الباقة يجب أن يكون بين 0 و500,000 جنيه مصري.');
  }

  const allowedFreezeDays = Math.round(input.allowedFreezeDays);
  if (
    !Number.isFinite(allowedFreezeDays) ||
    allowedFreezeDays < PLAN_VALIDATION_LIMITS.allowedFreezeDaysMin ||
    allowedFreezeDays > PLAN_VALIDATION_LIMITS.allowedFreezeDaysMax
  ) {
    throw new Error('أيام التجميد المسموحة يجب أن تكون بين 0 و180 يوماً.');
  }

  if (description.length > PLAN_VALIDATION_LIMITS.descriptionMax) {
    throw new Error('وصف الباقة يجب ألا يتجاوز 400 حرف.');
  }

  return {
    name,
    nameLower,
    sportIds: dedupedSports.map((s) => s.id),
    sportNames: dedupedSports.map((s) => s.name),
    type: input.type,
    durationDays,
    sessionCount,
    priceEgp,
    allowedFreezeDays,
    description,
  };
}

function assertPlanManagerRole(actor: UserAccount): 'admin' | 'staff' {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('هذه العملية متاحة لمدير النظام وموظفي الاستقبال فقط.');
  }
  return actor.role;
}

/**
 * Admin or Staff creates a new Subscription Plan atomically with summary/operations + audit log.
 */
export async function createPlan(actor: UserAccount, input: PlanUpsertInput): Promise<string> {
  const actorRole = assertPlanManagerRole(actor);
  const clean = validatePlanInput(input);
  const isActive = input.active ?? true;

  const planRef = doc(collection(db, 'plans'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(planRef, {
    id: planRef.id,
    name: clean.name,
    nameLower: clean.nameLower,
    sportIds: clean.sportIds,
    sportNames: clean.sportNames,
    type: clean.type,
    durationDays: clean.durationDays,
    sessionCount: clean.sessionCount,
    priceEgp: clean.priceEgp,
    allowedFreezeDays: clean.allowedFreezeDays,
    description: clean.description,
    active: isActive,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      totalPlans: increment(1),
      activePlans: increment(isActive ? 1 : 0),
      updatedAt: now,
    },
    { merge: true }
  );

  const unitLabel =
    clean.type === 'duration'
      ? `${clean.durationDays} يوم`
      : `${clean.sessionCount} حصة${clean.durationDays > 0 ? ` (صلاحية ${clean.durationDays} يوم)` : ''}`;

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'PLAN_CREATED',
    targetUid: planRef.id,
    targetLabel: clean.name,
    details: `تم إنشاء باقة "${clean.name}" (${unitLabel}) بسعر ${formatEGP(clean.priceEgp)} وتشمل ${clean.sportNames.length} نشاط.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.CREATE, `plans/${planRef.id}`);
  return planRef.id;
}

/**
 * Admin or Staff updates an existing Subscription Plan atomically with summary delta + audit log.
 */
export async function updatePlan(
  actor: UserAccount,
  existingPlan: SubscriptionPlan,
  input: PlanUpsertInput
): Promise<void> {
  const actorRole = assertPlanManagerRole(actor);
  const clean = validatePlanInput(input);
  const nextActive = input.active ?? existingPlan.active;
  const activeChanged = nextActive !== existingPlan.active;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'plans', existingPlan.id), {
    name: clean.name,
    nameLower: clean.nameLower,
    sportIds: clean.sportIds,
    sportNames: clean.sportNames,
    type: clean.type,
    durationDays: clean.durationDays,
    sessionCount: clean.sessionCount,
    priceEgp: clean.priceEgp,
    allowedFreezeDays: clean.allowedFreezeDays,
    description: clean.description,
    active: nextActive,
    updatedAt: now,
  });

  if (activeChanged) {
    batch.set(
      doc(db, 'summary', 'operations'),
      {
        activePlans: increment(nextActive ? 1 : -1),
        updatedAt: now,
      },
      { merge: true }
    );
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'PLAN_UPDATED',
    targetUid: existingPlan.id,
    targetLabel: clean.name,
    details: `تم تحديث باقة "${clean.name}" بسعر ${formatEGP(clean.priceEgp)}.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `plans/${existingPlan.id}`);
}

/**
 * Admin or Staff archives or restores a Subscription Plan (no hard deletes).
 */
export async function togglePlanActive(
  actor: UserAccount,
  plan: SubscriptionPlan,
  nextActive: boolean
): Promise<void> {
  const actorRole = assertPlanManagerRole(actor);
  if (plan.active === nextActive) return;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'plans', plan.id), {
    active: nextActive,
    updatedAt: now,
  });

  batch.set(
    doc(db, 'summary', 'operations'),
    {
      activePlans: increment(nextActive ? 1 : -1),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: nextActive ? 'PLAN_RESTORED' : 'PLAN_ARCHIVED',
    targetUid: plan.id,
    targetLabel: plan.name,
    details: nextActive
      ? `تمت استعادة باقة "${plan.name}" للباقات النشطة.`
      : `تمت أرشفة باقة "${plan.name}" وإخفاؤها عن الاشتراكات الجديدة مع الاحتفاظ بسجلاتها.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `plans/${plan.id}`);
}
