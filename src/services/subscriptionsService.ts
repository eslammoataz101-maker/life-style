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
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import { hasPermission } from '../config/permissions';
import {
  PAYMENT_METHOD_LABELS_AR,
  SUBSCRIPTION_VALIDATION_LIMITS,
  type ManagedIncomeCategory,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type MemberSubscriptionStatus,
  type OperationsSummary,
  type PaymentKind,
  type PaymentMethod,
  type PaymentRecord,
  type SubscriptionPlan,
  type VoucherRecord,
} from '../types/gym';
import {
  formatEGP,
  getCairoTodayKey,
  normalizeSearchText,
} from '../utils/validation';
import { buildNotificationDocData } from '../utils/notificationHelpers';
import { allocateReceiptNumber, getFinanceSettings } from './financeConfigService';
import { getOperationsSummary } from './sportsService';

export type SubscriptionStatusFilter =
  | 'all'
  | 'active'
  | 'expiring'
  | 'expired'
  | 'frozen'
  | 'cancelled'
  | 'with_debt';

export type PaymentStatusFilter = 'all' | 'completed' | 'voided';
export type PaymentMethodFilter = 'all' | PaymentMethod;
export type PaymentKindFilter = 'all' | PaymentKind;

export interface PaginatedSubscriptionsResult {
  items: MemberSubscriptionRecord[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export interface PaginatedPaymentsResult {
  items: PaymentRecord[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Policy: LIFE STYLE GYM stores all money values strictly as integer EGP (no floats).
 */
function roundEgp(value: number): number {
  return Math.round(value);
}

function buildReversalReceiptNumber(originalReceipt: string): string {
  const clean = originalReceipt
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 34);
  const suffix = clean.length >= 4 ? clean : `VOID-${Date.now().toString(36).toUpperCase()}`;
  return `REV-${suffix}`.slice(0, 40);
}

function parseDateKeyUtc(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const baseMs = parseDateKeyUtc(dateKey);
  const next = new Date(baseMs + Math.round(days) * DAY_MS);
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, '0');
  const d = String(next.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDaysBetweenKeys(fromKey: string, toKey: string): number {
  return Math.round((parseDateKeyUtc(toKey) - parseDateKeyUtc(fromKey)) / DAY_MS);
}

/**
 * Computes consistent subscription status across the entire app:
 * - cancelled -> cancelled
 * - frozen (or frozenAt set) -> frozen
 * - duration: < 0 days -> expired, <= 7 days -> expiring, else active
 * - sessions: <= 0 remaining OR < 0 days -> expired, <= 2 remaining OR <= 7 days -> expiring, else active
 */
export function computeSubscriptionStatus(
  sub: Pick<
    MemberSubscriptionRecord,
    'type' | 'endDate' | 'totalSessions' | 'usedSessions' | 'status' | 'frozenAt'
  >,
  todayKey: string = getCairoTodayKey()
): Exclude<MemberSubscriptionStatus, 'none'> {
  if (sub.status === 'cancelled') return 'cancelled';
  if (sub.status === 'frozen' || Boolean(sub.frozenAt)) return 'frozen';

  const daysLeft = diffDaysBetweenKeys(todayKey, sub.endDate);
  if (sub.type === 'sessions') {
    const remaining = Math.max(0, sub.totalSessions - sub.usedSessions);
    if (remaining <= 0 || daysLeft < 0) return 'expired';
    if (
      remaining <= SUBSCRIPTION_VALIDATION_LIMITS.expiringSessionsThreshold ||
      daysLeft <= SUBSCRIPTION_VALIDATION_LIMITS.expiringDaysThreshold
    ) {
      return 'expiring';
    }
    return 'active';
  }

  if (daysLeft < 0) return 'expired';
  if (daysLeft <= SUBSCRIPTION_VALIDATION_LIMITS.expiringDaysThreshold) return 'expiring';
  return 'active';
}

export function generateReceiptNumber(dateKey: string = getCairoTodayKey()): string {
  const compact = dateKey.replace(/-/g, '');
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  const rand = ((bytes[0] << 8) | bytes[1]) % 9000 + 1000;
  return `LSG-${compact}-${rand}`;
}

function financeFieldForMethod(
  method: PaymentMethod
): 'cashEgp' | 'vodafoneCashEgp' | 'instapayEgp' | 'cardEgp' {
  switch (method) {
    case 'cash':
      return 'cashEgp';
    case 'vodafone_cash':
      return 'vodafoneCashEgp';
    case 'instapay':
      return 'instapayEgp';
    case 'card':
      return 'cardEgp';
  }
}

function opsBucketFieldForStatus(
  status: MemberSubscriptionStatus
): 'activeMembers' | 'expiringMembers' | 'expiredMembers' | 'frozenMembers' | null {
  switch (status) {
    case 'active':
      return 'activeMembers';
    case 'expiring':
      return 'expiringMembers';
    case 'expired':
      return 'expiredMembers';
    case 'frozen':
      return 'frozenMembers';
    default:
      return null;
  }
}

function isOperationalActiveStatus(status: MemberSubscriptionStatus): boolean {
  return status === 'active' || status === 'expiring';
}

/**
 * Builds clamped summary/operations increments so no counter can ever drop below 0
 * (strictly satisfying firestore.rules >= 0 invariants).
 */
function buildOperationsStatusUpdate(
  currentSummary: OperationsSummary | null,
  prevStatus: MemberSubscriptionStatus,
  nextStatus: MemberSubscriptionStatus,
  activeSubsDelta: number
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  const prevField = opsBucketFieldForStatus(prevStatus);
  const nextField = opsBucketFieldForStatus(nextStatus);

  if (prevField !== nextField) {
    if (prevField && (currentSummary?.[prevField] ?? 0) > 0) {
      payload[prevField] = increment(-1);
    }
    if (nextField) {
      payload[nextField] = increment(1);
    }
  }

  if (activeSubsDelta > 0) {
    payload.activeSubscriptions = increment(activeSubsDelta);
  } else if (activeSubsDelta < 0 && (currentSummary?.activeSubscriptions ?? 0) > 0) {
    payload.activeSubscriptions = increment(
      Math.max(activeSubsDelta, -(currentSummary?.activeSubscriptions ?? 0))
    );
  }

  return payload;
}

function assertSubscriptionManager(actor: UserAccount): 'admin' | 'staff' {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('إدارة الاشتراكات والمدفوعات متاحة لمدير النظام وموظفي الاستقبال فقط.');
  }
  return actor.role;
}

function mapSubscriptionDoc(
  snap: DocumentSnapshot,
  todayKey: string
): MemberSubscriptionRecord {
  const data = snap.data() as Omit<MemberSubscriptionRecord, 'pendingSync'>;
  const computedStatus = computeSubscriptionStatus(data, todayKey);
  return {
    ...data,
    id: data.id || snap.id,
    status: computedStatus,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapPaymentDoc(snap: DocumentSnapshot): PaymentRecord {
  const data = snap.data() as Omit<PaymentRecord, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

export async function listSubscriptionsPaginated(
  viewer: UserAccount,
  options: {
    statusFilter?: SubscriptionStatusFilter;
    pageSize?: number;
    cursor?: DocumentSnapshot | null;
  } = {}
): Promise<PaginatedSubscriptionsResult> {
  const pageSize = options.pageSize ?? 20;
  const statusFilter = options.statusFilter ?? 'all';
  const todayKey = getCairoTodayKey();

  const constraints: QueryConstraint[] = [];
  if (viewer.role === 'coach') {
    constraints.push(where('assignedCoachId', '==', getCoachIdForUser(viewer)));
  } else if (viewer.role === 'trainee') {
    constraints.push(where('memberId', '==', getMemberIdForUser(viewer)));
  } else {
    constraints.push(orderBy('createdAt', 'desc'));
  }

  const needsClientFilter = statusFilter !== 'all';

  try {
    if (needsClientFilter) {
      const collected: MemberSubscriptionRecord[] = [];
      let scanCursor = options.cursor ?? null;
      let fromCache = false;
      let hasPendingWrites = false;
      let exhausted = false;

      for (let round = 0; round < 5 && collected.length < pageSize + 1; round++) {
        const roundConstraints: QueryConstraint[] = [...constraints];
        if (scanCursor) roundConstraints.push(startAfter(scanCursor));
        roundConstraints.push(limit(50));

        const snap = await getDocs(query(collection(db, 'subscriptions'), ...roundConstraints));
        fromCache = fromCache || snap.metadata.fromCache;
        hasPendingWrites = hasPendingWrites || snap.metadata.hasPendingWrites;

        for (const docSnap of snap.docs) {
          const sub = mapSubscriptionDoc(docSnap, todayKey);
          const match =
            statusFilter === 'with_debt'
              ? sub.remainingAmountEgp > 0 && sub.status !== 'cancelled'
              : sub.status === statusFilter;
          if (match) collected.push(sub);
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
      return {
        items,
        lastDoc: scanCursor,
        hasMore,
        fromCache,
        hasPendingWrites: hasPendingWrites || items.some((i) => i.pendingSync),
      };
    }

    if (options.cursor) constraints.push(startAfter(options.cursor));
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'subscriptions'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map((d) => mapSubscriptionDoc(d, todayKey));

    if (viewer.role === 'coach' || viewer.role === 'trainee') {
      items.sort((a, b) => b.startDate.localeCompare(a.startDate));
    }

    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((i) => i.pendingSync),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptions');
  }
}

export async function searchSubscriptionsGlobal(
  viewer: UserAccount,
  rawQuery: string,
  statusFilter: SubscriptionStatusFilter = 'all'
): Promise<MemberSubscriptionRecord[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const norm = normalizeSearchText(trimmed);
  const todayKey = getCairoTodayKey();

  const baseConstraints: QueryConstraint[] =
    viewer.role === 'coach'
      ? [where('assignedCoachId', '==', getCoachIdForUser(viewer))]
      : viewer.role === 'trainee'
        ? [where('memberId', '==', getMemberIdForUser(viewer))]
        : [orderBy('createdAt', 'desc')];

  try {
    const results: MemberSubscriptionRecord[] = [];
    let scanCursor: DocumentSnapshot | null = null;

    for (let page = 0; page < 5; page++) {
      const pageConstraints: QueryConstraint[] = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(collection(db, 'subscriptions'), ...pageConstraints));
      for (const docSnap of snap.docs) {
        const sub = mapSubscriptionDoc(docSnap, todayKey);
        if (
          statusFilter === 'with_debt' &&
          !(sub.remainingAmountEgp > 0 && sub.status !== 'cancelled')
        ) {
          continue;
        }
        if (statusFilter !== 'all' && statusFilter !== 'with_debt' && sub.status !== statusFilter) {
          continue;
        }
        const hay = normalizeSearchText(
          `${sub.memberName} ${sub.planName} ${sub.sportNames.join(' ')} ${sub.notes}`
        );
        if (hay.includes(norm)) {
          results.push(sub);
        }
      }

      if (snap.docs.length < 50 || results.length >= 40) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }

    return results;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptions');
  }
}

export interface PaymentsQueryOptions {
  statusFilter?: PaymentStatusFilter;
  methodFilter?: PaymentMethodFilter;
  kindFilter?: PaymentKindFilter;
  dateFrom?: string;
  dateTo?: string;
  recordedByFilter?: string;
  subscriptionIdFilter?: string;
  memberIdFilter?: string;
  pageSize?: number;
  cursor?: DocumentSnapshot | null;
}

function matchesPaymentFilters(
  p: PaymentRecord,
  options: Omit<PaymentsQueryOptions, 'pageSize' | 'cursor'>,
  searchNorm = ''
): boolean {
  const effectiveKind: PaymentKind = p.kind ?? (p.subscriptionId ? 'subscription' : 'other');
  if (options.statusFilter && options.statusFilter !== 'all' && p.status !== options.statusFilter) {
    return false;
  }
  if (options.methodFilter && options.methodFilter !== 'all' && p.method !== options.methodFilter) {
    return false;
  }
  if (options.kindFilter && options.kindFilter !== 'all' && effectiveKind !== options.kindFilter) {
    return false;
  }
  if (options.dateFrom && p.paymentDate < options.dateFrom) {
    return false;
  }
  if (options.dateTo && p.paymentDate > options.dateTo) {
    return false;
  }
  if (options.recordedByFilter && options.recordedByFilter !== 'all' && p.createdBy !== options.recordedByFilter) {
    return false;
  }
  if (options.subscriptionIdFilter && p.subscriptionId !== options.subscriptionIdFilter) {
    return false;
  }
  if (options.memberIdFilter && p.memberId !== options.memberIdFilter) {
    return false;
  }
  if (searchNorm) {
    const hay = normalizeSearchText(
      `${p.memberName} ${p.receiptNumber} ${p.referenceNumber ?? ''} ${p.categoryName ?? ''} ${p.recordedByName ?? ''} ${p.subscriptionId} ${p.notes} ${p.paymentDate}`
    );
    if (!hay.includes(searchNorm)) return false;
  }
  return true;
}

export async function listPaymentsPaginated(
  viewer: UserAccount,
  options: PaymentsQueryOptions = {}
): Promise<PaginatedPaymentsResult> {
  if (viewer.role === 'coach') {
    return { items: [], lastDoc: null, hasMore: false, fromCache: false, hasPendingWrites: false };
  }

  const pageSize = options.pageSize ?? 20;
  const statusFilter = options.statusFilter ?? 'all';
  const methodFilter = options.methodFilter ?? 'all';
  const kindFilter = options.kindFilter ?? 'all';
  const recordedByFilter =
    viewer.role === 'staff' && options.recordedByFilter === 'own'
      ? viewer.uid
      : options.recordedByFilter ?? 'all';

  const constraints: QueryConstraint[] =
    viewer.role === 'trainee'
      ? [where('memberId', '==', getMemberIdForUser(viewer))]
      : [orderBy('createdAt', 'desc')];

  const needsClientFilter =
    statusFilter !== 'all' ||
    methodFilter !== 'all' ||
    kindFilter !== 'all' ||
    Boolean(options.dateFrom) ||
    Boolean(options.dateTo) ||
    recordedByFilter !== 'all' ||
    Boolean(options.subscriptionIdFilter) ||
    Boolean(options.memberIdFilter);

  const filterCfg: Omit<PaymentsQueryOptions, 'pageSize' | 'cursor'> = {
    statusFilter,
    methodFilter,
    kindFilter,
    dateFrom: options.dateFrom,
    dateTo: options.dateTo,
    recordedByFilter,
    subscriptionIdFilter: options.subscriptionIdFilter,
    memberIdFilter: options.memberIdFilter,
  };

  try {
    if (needsClientFilter) {
      const collected: PaymentRecord[] = [];
      let scanCursor = options.cursor ?? null;
      let fromCache = false;
      let hasPendingWrites = false;
      let exhausted = false;

      for (let round = 0; round < 6 && collected.length < pageSize + 1; round++) {
        const roundConstraints: QueryConstraint[] = [...constraints];
        if (scanCursor) roundConstraints.push(startAfter(scanCursor));
        roundConstraints.push(limit(50));

        const snap = await getDocs(query(collection(db, 'payments'), ...roundConstraints));
        fromCache = fromCache || snap.metadata.fromCache;
        hasPendingWrites = hasPendingWrites || snap.metadata.hasPendingWrites;

        for (const docSnap of snap.docs) {
          const p = mapPaymentDoc(docSnap);
          if (matchesPaymentFilters(p, filterCfg)) collected.push(p);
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
      return {
        items,
        lastDoc: scanCursor,
        hasMore,
        fromCache,
        hasPendingWrites: hasPendingWrites || items.some((i) => i.pendingSync),
      };
    }

    if (options.cursor) constraints.push(startAfter(options.cursor));
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'payments'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const sliced = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = sliced.map(mapPaymentDoc);

    if (viewer.role === 'trainee') {
      items.sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
    }

    return {
      items,
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites: snap.metadata.hasPendingWrites || items.some((i) => i.pendingSync),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payments');
  }
}

export async function searchPaymentsGlobal(
  viewer: UserAccount,
  rawQuery: string,
  options: Omit<PaymentsQueryOptions, 'pageSize' | 'cursor'> = {}
): Promise<PaymentRecord[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed || viewer.role === 'coach') return [];

  const norm = normalizeSearchText(trimmed);
  const filterCfg: Omit<PaymentsQueryOptions, 'pageSize' | 'cursor'> = {
    ...options,
    recordedByFilter:
      viewer.role === 'staff' && options.recordedByFilter === 'own'
        ? viewer.uid
        : options.recordedByFilter,
  };

  const baseConstraints: QueryConstraint[] =
    viewer.role === 'trainee'
      ? [where('memberId', '==', getMemberIdForUser(viewer))]
      : [orderBy('createdAt', 'desc')];

  try {
    const results: PaymentRecord[] = [];
    let scanCursor: DocumentSnapshot | null = null;

    for (let page = 0; page < 6; page++) {
      const pageConstraints: QueryConstraint[] = [...baseConstraints];
      if (scanCursor) pageConstraints.push(startAfter(scanCursor));
      pageConstraints.push(limit(50));

      const snap = await getDocs(query(collection(db, 'payments'), ...pageConstraints));
      for (const docSnap of snap.docs) {
        const p = mapPaymentDoc(docSnap);
        if (matchesPaymentFilters(p, filterCfg, norm)) {
          results.push(p);
        }
      }

      if (snap.docs.length < 50 || results.length >= 60) break;
      scanCursor = snap.docs[snap.docs.length - 1];
    }

    return results;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payments');
  }
}

export interface CreateSubscriptionInput {
  mode: 'new' | 'renewal' | 'upgrade';
  member: MemberProfile;
  plan: SubscriptionPlan;
  startDate: string;
  discountType: 'none' | 'amount' | 'percent';
  discountValue: number;
  paidNowEgp: number;
  paymentMethod: PaymentMethod;
  notes: string;
  previousSubscription?: MemberSubscriptionRecord | null;
  appliedVoucher?: VoucherRecord | null;
}

/**
 * Subscribe, Renew, or Upgrade a member atomically:
 * - Creates /subscriptions/{subId}
 * - Optionally cancels previous subscription when upgrading
 * - Optionally consumes an active discount voucher + marks its redemption used
 * - Records initial /payments/{paymentId} if paidNowEgp > 0 (never records fake 0 EGP payments)
 * - Updates /members/{memberId} cached subscription status, dates, sessions, debt & sports
 * - Updates /summary/operations, /summary/finance, /reportsDaily, /reportsMonthly, /financeDaily, /financeMonthly
 * - Logs immutable /auditLogs entries
 */
export async function createOrRenewOrUpgradeSubscription(
  actor: UserAccount,
  input: CreateSubscriptionInput
): Promise<{ subscriptionId: string; receiptNumber: string | null }> {
  const actorRole = assertSubscriptionManager(actor);

  const startDate = input.startDate.trim() || getCairoTodayKey();
  if (!DATE_KEY_REGEX.test(startDate)) {
    throw new Error('صيغة تاريخ بداية الاشتراك غير صالحة.');
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);

  let liveVoucher: VoucherRecord | null = null;
  if (input.appliedVoucher) {
    const voucherSnap = await getDoc(doc(db, 'vouchers', input.appliedVoucher.id));
    if (!voucherSnap.exists()) {
      throw new Error('القسيمة المختارة غير موجودة.');
    }
    const vData = voucherSnap.data() as VoucherRecord;
    if (vData.memberId !== input.member.id) {
      throw new Error('هذه القسيمة تخص عضواً آخر ولا يمكن استخدامها لهذا الاشتراك.');
    }
    if (vData.status !== 'active') {
      throw new Error('هذه القسيمة تم استخدامها أو إلغاؤها مسبقاً.');
    }
    if (vData.expiresAt < todayKey) {
      throw new Error(`انتهت صلاحية هذه القسيمة بتاريخ ${vData.expiresAt}.`);
    }
    if (vData.rewardType !== 'discount_percent' && vData.rewardType !== 'discount_amount') {
      throw new Error('هذه القسيمة ليست قسيمة خصم اشتراك؛ تُسلّم مباشرة من قسم المكافآت.');
    }
    liveVoucher = vData;
  }

  const basePriceEgp = roundEgp(input.plan.priceEgp);
  const effectiveDiscountType: 'none' | 'amount' | 'percent' = liveVoucher
    ? liveVoucher.rewardType === 'discount_percent'
      ? 'percent'
      : 'amount'
    : input.discountType;

  const rawDiscountVal = liveVoucher
    ? liveVoucher.discountValue
    : Number.isFinite(input.discountValue)
      ? Math.max(0, input.discountValue)
      : 0;

  let discountAmountEgp = 0;
  let discountValue = 0;
  if (effectiveDiscountType === 'amount') {
    if (!liveVoucher && rawDiscountVal > basePriceEgp) {
      throw new Error('قيمة الخصم لا يمكن أن تتجاوز سعر الباقة.');
    }
    discountValue = roundEgp(rawDiscountVal);
    discountAmountEgp = Math.min(basePriceEgp, discountValue);
  } else if (effectiveDiscountType === 'percent') {
    if (rawDiscountVal > 100) {
      throw new Error('نسبة الخصم يجب أن تكون بين 0% و100%.');
    }
    discountValue = roundEgp(rawDiscountVal);
    discountAmountEgp = Math.min(basePriceEgp, roundEgp((basePriceEgp * discountValue) / 100));
  }

  const finalPriceEgp = Math.max(0, roundEgp(basePriceEgp - discountAmountEgp));
  const paidAmountEgp = roundEgp(Number.isFinite(input.paidNowEgp) ? input.paidNowEgp : 0);

  if (paidAmountEgp < 0 || paidAmountEgp > finalPriceEgp) {
    throw new Error('المبلغ المدفوع الآن يجب أن يكون بين 0 وسعر الباقة بعد الخصم.');
  }

  const remainingAmountEgp = Math.max(0, roundEgp(finalPriceEgp - paidAmountEgp));
  const rawNotes = input.notes.trim();
  const voucherRefTag = liveVoucher
    ? ` [قسيمة: ${liveVoucher.code} · طلب #${liveVoucher.redemptionId}]`
    : '';
  const combinedNotes = `${rawNotes}${voucherRefTag}`.trim().slice(0, SUBSCRIPTION_VALIDATION_LIMITS.maxNotes);
  if (rawNotes.length > SUBSCRIPTION_VALIDATION_LIMITS.maxNotes) {
    throw new Error('الملاحظات يجب ألا تتجاوز 500 حرف.');
  }

  const durationForEnd =
    input.plan.type === 'duration'
      ? Math.max(1, input.plan.durationDays)
      : input.plan.durationDays > 0
        ? input.plan.durationDays
        : 365;
  const endDate = addDaysToDateKey(startDate, durationForEnd);
  const totalSessions = input.plan.type === 'sessions' ? input.plan.sessionCount : 0;

  const computedStatus = computeSubscriptionStatus(
    {
      type: input.plan.type,
      endDate,
      totalSessions,
      usedSessions: 0,
      status: 'active',
      frozenAt: '',
    },
    todayKey
  );

  // Read operations summary (1 tiny doc) to guarantee non-negative decrements
  const opsSummary = await getOperationsSummary().catch(() => null);

  const subRef = doc(collection(db, 'subscriptions'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  const upgradingSub =
    input.mode === 'upgrade' &&
    input.previousSubscription &&
    input.previousSubscription.status !== 'cancelled'
      ? input.previousSubscription
      : null;

  const cancelledUpgradeDebt = upgradingSub ? upgradingSub.remainingAmountEgp : 0;

  batch.set(subRef, {
    id: subRef.id,
    memberId: input.member.id,
    memberName: input.member.fullName,
    assignedCoachId: input.member.assignedCoachId,
    planId: input.plan.id,
    planName: input.plan.name,
    sportIds: input.plan.sportIds,
    sportNames: input.plan.sportNames,
    type: input.plan.type,
    startDate,
    endDate,
    originalEndDate: endDate,
    totalSessions,
    usedSessions: 0,
    basePriceEgp,
    discountType: effectiveDiscountType,
    discountValue,
    discountAmountEgp,
    finalPriceEgp,
    paidAmountEgp,
    remainingAmountEgp,
    allowedFreezeDays: input.plan.allowedFreezeDays,
    usedFreezeDays: 0,
    frozenAt: '',
    status: computedStatus,
    cancelReason: '',
    notes: combinedNotes,
    upgradedFromId: upgradingSub ? upgradingSub.id : '',
    ...(liveVoucher
      ? {
          voucherId: liveVoucher.id,
          voucherCode: liveVoucher.code,
          redemptionId: liveVoucher.redemptionId,
        }
      : {}),
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  });

  if (upgradingSub) {
    batch.update(doc(db, 'subscriptions', upgradingSub.id), {
      status: 'cancelled',
      frozenAt: '',
      remainingAmountEgp: 0,
      cancelReason: `تمت الترقية إلى باقة "${input.plan.name}"`,
      updatedAt: now,
    });
  }

  let receiptNumber: string | null = null;
  let paymentDocId = '';
  if (paidAmountEgp > 0) {
    const allocated = await allocateReceiptNumber();
    receiptNumber = allocated.receiptNumber;
    const payRef = doc(collection(db, 'payments'));
    paymentDocId = payRef.id;
    const modeLabel =
      input.mode === 'renewal'
        ? 'تجديد اشتراك'
        : input.mode === 'upgrade'
          ? 'ترقية اشتراك'
          : 'اشتراك جديد';
    const paymentNote = combinedNotes
      ? `${modeLabel}: ${input.plan.name} — ${combinedNotes}`.slice(0, SUBSCRIPTION_VALIDATION_LIMITS.maxPaymentNotes)
      : `${modeLabel}: ${input.plan.name}`;

    batch.set(payRef, {
      id: payRef.id,
      subscriptionId: subRef.id,
      memberId: input.member.id,
      memberName: input.member.fullName,
      amountEgp: paidAmountEgp,
      method: input.paymentMethod,
      paymentDate: todayKey,
      receiptNumber,
      notes: paymentNote,
      status: 'completed',
      voidReason: '',
      voidedAt: null,
      voidedBy: '',
      kind: 'subscription',
      categoryId: '',
      categoryName: input.plan.name.slice(0, 80),
      recordedByName: actor.fullName || actor.username,
      createdAt: now,
      createdBy: actor.uid,
    });

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole,
      action: 'PAYMENT_RECORDED',
      targetUid: payRef.id,
      targetLabel: `${input.member.fullName} (${receiptNumber})`,
      details: `تحصيل مبلغ ${formatEGP(paidAmountEgp)} (${PAYMENT_METHOD_LABELS_AR[input.paymentMethod]}) عن باقة "${input.plan.name}".`,
      createdAt: now,
    });
  }

  const mergedSportIds = Array.from(
    new Set([...input.member.sportIds, ...input.plan.sportIds])
  ).slice(0, 20);
  const netDebtDelta = roundEgp(remainingAmountEgp - cancelledUpgradeDebt);
  const nextMemberDebt = Math.max(0, roundEgp(input.member.totalDebtEgp + netDebtDelta));

  batch.update(doc(db, 'members', input.member.id), {
    activeSubscriptionId: subRef.id,
    subscriptionStatus: computedStatus,
    subscriptionEndDate: endDate,
    remainingSessions: totalSessions,
    totalDebtEgp: nextMemberDebt,
    sportIds: mergedSportIds,
    updatedAt: now,
  });

  // Update summary/operations
  const wasActiveSub = upgradingSub ? isOperationalActiveStatus(upgradingSub.status) : false;
  const isNowActiveSub = isOperationalActiveStatus(computedStatus);
  const activeSubsDelta = (isNowActiveSub ? 1 : 0) - (wasActiveSub ? 1 : 0);

  const opsDelta = buildOperationsStatusUpdate(
    opsSummary,
    input.member.subscriptionStatus,
    computedStatus,
    activeSubsDelta
  );
  batch.set(
    doc(db, 'summary', 'operations'),
    { ...opsDelta, updatedAt: now },
    { merge: true }
  );

  // Update operational daily & monthly rollups
  const opRollupPayload: Record<string, unknown> = {
    updatedAt: now,
  };
  if (input.mode === 'renewal') {
    opRollupPayload.renewals = increment(1);
  } else {
    opRollupPayload.newSubscriptions = increment(1);
  }
  if (paidAmountEgp > 0) {
    opRollupPayload.paymentsCount = increment(1);
  }
  batch.set(
    doc(db, 'reportsDaily', todayKey),
    { periodKey: todayKey, ...opRollupPayload },
    { merge: true }
  );
  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    { periodKey: monthKey, ...opRollupPayload },
    { merge: true }
  );

  // Update financial summary & rollups (Staff writes via increment without reading!)
  if (paidAmountEgp > 0 || netDebtDelta !== 0) {
    const finSummaryPayload: Record<string, unknown> = { updatedAt: now };
    if (paidAmountEgp > 0) finSummaryPayload.totalRevenueEgp = increment(paidAmountEgp);
    if (netDebtDelta !== 0) finSummaryPayload.totalDebtEgp = increment(netDebtDelta);
    batch.set(doc(db, 'summary', 'finance'), finSummaryPayload, { merge: true });
  }

  if (paidAmountEgp > 0 || discountAmountEgp > 0 || netDebtDelta !== 0) {
    const finRollupPayload: Record<string, unknown> = { updatedAt: now };
    if (paidAmountEgp > 0) {
      finRollupPayload.revenueEgp = increment(paidAmountEgp);
      finRollupPayload[financeFieldForMethod(input.paymentMethod)] = increment(paidAmountEgp);
    }
    if (discountAmountEgp > 0) {
      finRollupPayload.discountsEgp = increment(discountAmountEgp);
    }
    if (netDebtDelta !== 0) {
      finRollupPayload.debtsAddedEgp = increment(netDebtDelta);
    }
    batch.set(
      doc(db, 'financeDaily', todayKey),
      { periodKey: todayKey, ...finRollupPayload },
      { merge: true }
    );
    batch.set(
      doc(db, 'financeMonthly', monthKey),
      { periodKey: monthKey, ...finRollupPayload },
      { merge: true }
    );
  }

  const auditAction =
    input.mode === 'renewal'
      ? 'SUBSCRIPTION_RENEWED'
      : input.mode === 'upgrade'
        ? 'SUBSCRIPTION_UPGRADED'
        : 'SUBSCRIPTION_CREATED';

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: auditAction,
    targetUid: subRef.id,
    targetLabel: `${input.member.fullName} — ${input.plan.name}`,
    details: `اشتراك من ${startDate} إلى ${endDate} | الصافي ${formatEGP(finalPriceEgp)} | المدفوع ${formatEGP(paidAmountEgp)} | المتبقي ${formatEGP(remainingAmountEgp)}${liveVoucher ? ` | قسيمة ${liveVoucher.code}` : ''}.`,
    createdAt: now,
  });

  if (liveVoucher) {
    batch.update(doc(db, 'vouchers', liveVoucher.id), {
      status: 'used',
      usedAt: now,
      usedSubscriptionId: subRef.id,
      usedPaymentId: paymentDocId,
      usedBy: actor.uid,
      updatedAt: now,
    });
    if (liveVoucher.redemptionId) {
      batch.update(doc(db, 'rewardRedemptions', liveVoucher.redemptionId), {
        status: 'used',
        updatedAt: now,
      });
    }
    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: actor.uid,
      actorName: actor.fullName,
      actorRole,
      action: 'VOUCHER_REDEEMED',
      targetUid: liveVoucher.id,
      targetLabel: `${input.member.fullName} (${liveVoucher.code})`,
      details: `تطبيق قسيمة خصم "${liveVoucher.rewardName}" (${liveVoucher.code}) بقيمة ${formatEGP(discountAmountEgp)} على باقة "${input.plan.name}" (مرجع الطلب: ${liveVoucher.redemptionId}).`,
      createdAt: now,
    });
  }

  if (input.member.userUid) {
    if (remainingAmountEgp > 0) {
      const debtNotifRef = doc(collection(db, 'notifications'));
      batch.set(
        debtNotifRef,
        buildNotificationDocData({
          id: debtNotifRef.id,
          recipientUid: input.member.userUid,
          recipientRole: 'trainee',
          sender: actor,
          type: 'debt_due',
          title: `رصيد متبقٍ على اشتراك "${input.plan.name}"`,
          body: `تم تفعيل اشتراكك بنجاح. المبلغ المدفوع ${formatEGP(paidAmountEgp)} والمتبقي المستحق ${formatEGP(remainingAmountEgp)}.`,
          linkTab: 'overview',
          timestamp: now,
        })
      );
    } else if (computedStatus === 'expiring') {
      const expNotifRef = doc(collection(db, 'notifications'));
      batch.set(
        expNotifRef,
        buildNotificationDocData({
          id: expNotifRef.id,
          recipientUid: input.member.userUid,
          recipientRole: 'trainee',
          sender: actor,
          type: 'subscription_expiring',
          title: `اشتراكك "${input.plan.name}" قصير المدة`,
          body: `تم تفعيل اشتراكك وينتهي بتاريخ ${endDate}. راجع تفاصيل اشتراكك من بوابتك.`,
          linkTab: 'overview',
          timestamp: now,
        })
      );
    }
  }

  await commitBatchWithSyncState(batch, OperationType.CREATE, `subscriptions/${subRef.id}`);
  return { subscriptionId: subRef.id, receiptNumber };
}

/**
 * Freezes an active/expiring subscription if remaining freeze days are available.
 */
export async function freezeSubscription(
  actor: UserAccount,
  sub: MemberSubscriptionRecord,
  note: string = ''
): Promise<void> {
  const actorRole = assertSubscriptionManager(actor);
  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);

  if (sub.status === 'cancelled') {
    throw new Error('لا يمكن تجميد اشتراك ملغي.');
  }
  if (sub.status === 'frozen' || sub.frozenAt) {
    throw new Error('هذا الاشتراك مجمّد بالفعل.');
  }
  if (sub.allowedFreezeDays <= sub.usedFreezeDays) {
    throw new Error('استنفد هذا الاشتراك الحد الأقصى لأيام التجميد المسموحة.');
  }

  const [opsSummary, memberSnap] = await Promise.all([
    getOperationsSummary().catch(() => null),
    getDoc(doc(db, 'members', sub.memberId)),
  ]);

  const batch = writeBatch(db);
  const now = serverTimestamp();
  const mergedNotes = note.trim()
    ? `${sub.notes ? `${sub.notes}\n` : ''}تجميد (${todayKey}): ${note.trim()}`.slice(
        0,
        SUBSCRIPTION_VALIDATION_LIMITS.maxNotes
      )
    : sub.notes;

  batch.update(doc(db, 'subscriptions', sub.id), {
    status: 'frozen',
    frozenAt: todayKey,
    notes: mergedNotes,
    updatedAt: now,
  });

  if (memberSnap.exists()) {
    const memberData = memberSnap.data() as MemberProfile;
    if (memberData.activeSubscriptionId === sub.id || !memberData.activeSubscriptionId) {
      batch.update(doc(db, 'members', sub.memberId), {
        subscriptionStatus: 'frozen',
        updatedAt: now,
      });
    }
  }

  const opsDelta = buildOperationsStatusUpdate(
    opsSummary,
    sub.status,
    'frozen',
    isOperationalActiveStatus(sub.status) ? -1 : 0
  );
  batch.set(
    doc(db, 'summary', 'operations'),
    { ...opsDelta, updatedAt: now },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsDaily', todayKey),
    { periodKey: todayKey, freezes: increment(1), updatedAt: now },
    { merge: true }
  );
  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    { periodKey: monthKey, freezes: increment(1), updatedAt: now },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'SUBSCRIPTION_FROZEN',
    targetUid: sub.id,
    targetLabel: `${sub.memberName} — ${sub.planName}`,
    details: `تم تجميد الاشتراك اعتباراً من ${todayKey}.${note.trim() ? ` (${note.trim()})` : ''}`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `subscriptions/${sub.id}`);
}

/**
 * Unfreezes a frozen subscription and automatically extends endDate by the freeze days.
 */
export async function unfreezeSubscription(
  actor: UserAccount,
  sub: MemberSubscriptionRecord,
  overrideExtendDays?: number
): Promise<{ extendedDays: number; newEndDate: string }> {
  const actorRole = assertSubscriptionManager(actor);
  const todayKey = getCairoTodayKey();

  if (sub.status !== 'frozen' && !sub.frozenAt) {
    throw new Error('هذا الاشتراك غير مجمّد حالياً.');
  }

  const remainingAllowed = Math.max(0, sub.allowedFreezeDays - sub.usedFreezeDays);
  const elapsed = sub.frozenAt ? Math.max(0, diffDaysBetweenKeys(sub.frozenAt, todayKey)) : 0;
  const requestedDays =
    typeof overrideExtendDays === 'number' && Number.isFinite(overrideExtendDays)
      ? Math.max(0, Math.round(overrideExtendDays))
      : elapsed;
  const extendDays = Math.min(remainingAllowed, requestedDays);

  const newEndDate = extendDays > 0 ? addDaysToDateKey(sub.endDate, extendDays) : sub.endDate;
  const nextUsedFreeze = Math.min(365, sub.usedFreezeDays + extendDays);
  const nextStatus = computeSubscriptionStatus(
    {
      ...sub,
      endDate: newEndDate,
      frozenAt: '',
      status: 'active',
    },
    todayKey
  );

  const [opsSummary, memberSnap] = await Promise.all([
    getOperationsSummary().catch(() => null),
    getDoc(doc(db, 'members', sub.memberId)),
  ]);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'subscriptions', sub.id), {
    status: nextStatus,
    frozenAt: '',
    endDate: newEndDate,
    usedFreezeDays: nextUsedFreeze,
    updatedAt: now,
  });

  if (memberSnap.exists()) {
    const memberData = memberSnap.data() as MemberProfile;
    if (memberData.activeSubscriptionId === sub.id) {
      batch.update(doc(db, 'members', sub.memberId), {
        subscriptionStatus: nextStatus,
        subscriptionEndDate: newEndDate,
        updatedAt: now,
      });
    }
  }

  const opsDelta = buildOperationsStatusUpdate(
    opsSummary,
    'frozen',
    nextStatus,
    isOperationalActiveStatus(nextStatus) ? 1 : 0
  );
  batch.set(
    doc(db, 'summary', 'operations'),
    { ...opsDelta, updatedAt: now },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'SUBSCRIPTION_UNFROZEN',
    targetUid: sub.id,
    targetLabel: `${sub.memberName} — ${sub.planName}`,
    details: `تم فك تجميد الاشتراك وتمديد تاريخ الانتهاء بمقدار ${extendDays} يوم ليصبح ${newEndDate}.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `subscriptions/${sub.id}`);
  return { extendedDays: extendDays, newEndDate };
}

/**
 * Cancels a subscription permanently with a mandatory reason (terminal state in firestore.rules).
 */
export async function cancelSubscription(
  actor: UserAccount,
  sub: MemberSubscriptionRecord,
  rawReason: string
): Promise<void> {
  const actorRole = assertSubscriptionManager(actor);
  const cancelReason = rawReason.trim();
  if (
    cancelReason.length < SUBSCRIPTION_VALIDATION_LIMITS.cancelReasonMin ||
    cancelReason.length > SUBSCRIPTION_VALIDATION_LIMITS.cancelReasonMax
  ) {
    throw new Error('يرجى كتابة سبب الإلغاء (بين 3 و300 حرف).');
  }
  if (sub.status === 'cancelled') {
    throw new Error('هذا الاشتراك ملغي بالفعل.');
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);

  const [opsSummary, memberSnap] = await Promise.all([
    getOperationsSummary().catch(() => null),
    getDoc(doc(db, 'members', sub.memberId)),
  ]);

  const waivedDebt = sub.remainingAmountEgp;
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'subscriptions', sub.id), {
    status: 'cancelled',
    frozenAt: '',
    remainingAmountEgp: 0,
    cancelReason,
    updatedAt: now,
  });

  if (memberSnap.exists()) {
    const memberData = memberSnap.data() as MemberProfile;
    const memberUpdates: Record<string, unknown> = {
      totalDebtEgp: Math.max(0, roundEgp(memberData.totalDebtEgp - waivedDebt)),
      updatedAt: now,
    };
    if (memberData.activeSubscriptionId === sub.id) {
      memberUpdates.subscriptionStatus = 'cancelled';
    }
    batch.update(doc(db, 'members', sub.memberId), memberUpdates);
  }

  const opsDelta = buildOperationsStatusUpdate(
    opsSummary,
    sub.status,
    'cancelled',
    isOperationalActiveStatus(sub.status) ? -1 : 0
  );
  batch.set(
    doc(db, 'summary', 'operations'),
    { ...opsDelta, updatedAt: now },
    { merge: true }
  );

  if (waivedDebt > 0) {
    batch.set(
      doc(db, 'summary', 'finance'),
      { totalDebtEgp: increment(-waivedDebt), updatedAt: now },
      { merge: true }
    );
    batch.set(
      doc(db, 'financeDaily', todayKey),
      { periodKey: todayKey, debtsAddedEgp: increment(-waivedDebt), updatedAt: now },
      { merge: true }
    );
    batch.set(
      doc(db, 'financeMonthly', monthKey),
      { periodKey: monthKey, debtsAddedEgp: increment(-waivedDebt), updatedAt: now },
      { merge: true }
    );
  }

  batch.set(
    doc(db, 'reportsDaily', todayKey),
    { periodKey: todayKey, cancellations: increment(1), updatedAt: now },
    { merge: true }
  );
  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    { periodKey: monthKey, cancellations: increment(1), updatedAt: now },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'SUBSCRIPTION_CANCELLED',
    targetUid: sub.id,
    targetLabel: `${sub.memberName} — ${sub.planName}`,
    details: `تم إلغاء الاشتراك. السبب: ${cancelReason}`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.UPDATE, `subscriptions/${sub.id}`);
}

/**
 * Adds a subsequent partial/remaining payment to an existing subscription.
 */
export async function addPartialPayment(
  actor: UserAccount,
  sub: MemberSubscriptionRecord,
  input: {
    amountEgp: number;
    method: PaymentMethod;
    referenceNumber?: string;
    notes: string;
  }
): Promise<string> {
  const actorRole = assertSubscriptionManager(actor);
  if (sub.status === 'cancelled') {
    throw new Error('لا يمكن تسجيل دفعة على اشتراك ملغي.');
  }

  const amountEgp = roundEgp(input.amountEgp);
  if (!Number.isInteger(amountEgp) || amountEgp <= 0 || amountEgp > 500000) {
    throw new Error('يرجى إدخال مبلغ صحيح (عدد صحيح أكبر من صفر بالجنيه المصري).');
  }
  if (amountEgp > sub.remainingAmountEgp) {
    throw new Error(`المبلغ المدخل يتجاوز المتبقي على الاشتراك (${formatEGP(sub.remainingAmountEgp)}).`);
  }

  const refClean = (input.referenceNumber ?? '').trim().slice(0, 80);
  if (input.method !== 'cash' && refClean.length > 0 && refClean.length < 2) {
    throw new Error('الرقم المرجعي يجب أن يكون حرفين على الأقل.');
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const { receiptNumber } = await allocateReceiptNumber();
  const notes = input.notes.trim()
    ? `سداد متبقي (${sub.planName}): ${input.notes.trim()}`.slice(
        0,
        SUBSCRIPTION_VALIDATION_LIMITS.maxPaymentNotes
      )
    : `سداد متبقي اشتراك: ${sub.planName}`;

  const memberSnap = await getDoc(doc(db, 'members', sub.memberId));

  const payRef = doc(collection(db, 'payments'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  const paymentPayload: Record<string, unknown> = {
    id: payRef.id,
    subscriptionId: sub.id,
    memberId: sub.memberId,
    memberName: sub.memberName,
    amountEgp,
    method: input.method,
    paymentDate: todayKey,
    receiptNumber,
    notes,
    status: 'completed',
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    kind: 'subscription',
    categoryId: '',
    categoryName: sub.planName.slice(0, 80),
    recordedByName: actor.fullName || actor.username,
    createdAt: now,
    createdBy: actor.uid,
  };
  if (input.method === 'cash' || refClean.length >= 2) {
    paymentPayload.referenceNumber = input.method === 'cash' ? '' : refClean;
  }

  batch.set(payRef, paymentPayload);

  const nextPaid = roundEgp(sub.paidAmountEgp + amountEgp);
  const nextRemaining = Math.max(0, roundEgp(sub.remainingAmountEgp - amountEgp));

  batch.update(doc(db, 'subscriptions', sub.id), {
    paidAmountEgp: nextPaid,
    remainingAmountEgp: nextRemaining,
    updatedAt: now,
  });

  if (memberSnap.exists()) {
    const memberData = memberSnap.data() as MemberProfile;
    batch.update(doc(db, 'members', sub.memberId), {
      totalDebtEgp: Math.max(0, roundEgp(memberData.totalDebtEgp - amountEgp)),
      updatedAt: now,
    });
  }

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalRevenueEgp: increment(amountEgp),
      totalDebtEgp: increment(-amountEgp),
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsDaily', todayKey),
    { periodKey: todayKey, paymentsCount: increment(1), updatedAt: now },
    { merge: true }
  );
  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    { periodKey: monthKey, paymentsCount: increment(1), updatedAt: now },
    { merge: true }
  );

  const methodField = financeFieldForMethod(input.method);
  const finRollup = {
    revenueEgp: increment(amountEgp),
    [methodField]: increment(amountEgp),
    debtsCollectedEgp: increment(amountEgp),
    updatedAt: now,
  };
  batch.set(doc(db, 'financeDaily', todayKey), { periodKey: todayKey, ...finRollup }, { merge: true });
  batch.set(doc(db, 'financeMonthly', monthKey), { periodKey: monthKey, ...finRollup }, { merge: true });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole,
    action: 'PAYMENT_RECORDED',
    targetUid: payRef.id,
    targetLabel: `${sub.memberName} (${receiptNumber})`,
    details: `سداد دفعة متبقية بمبلغ ${formatEGP(amountEgp)} (${PAYMENT_METHOD_LABELS_AR[input.method]}) لاشتراك "${sub.planName}".`,
    createdAt: now,
  });

  if (sub.memberId) {
    const payNotifRef = doc(collection(db, 'notifications'));
    batch.set(
      payNotifRef,
      buildNotificationDocData({
        id: payNotifRef.id,
        recipientUid: sub.memberId,
        recipientRole: 'trainee',
        sender: actor,
        type: nextRemaining > 0 ? 'debt_due' : 'general',
        title:
          nextRemaining > 0
            ? `تم سداد دفعة (${formatEGP(amountEgp)}) — المتبقي ${formatEGP(nextRemaining)}`
            : `تم سداد كامل اشتراك "${sub.planName}"`,
        body:
          nextRemaining > 0
            ? `إيصال رقم ${receiptNumber}: تم تسجيل دفعة بقيمة ${formatEGP(amountEgp)} لاشتراك "${sub.planName}". الرصيد المتبقي حالياً ${formatEGP(nextRemaining)}.`
            : `إيصال رقم ${receiptNumber}: تم سداد دفعة بقيمة ${formatEGP(amountEgp)} واكتمل سداد باقة "${sub.planName}" بالكامل.`,
        linkTab: 'overview',
        timestamp: now,
      })
    );
  }

  await commitBatchWithSyncState(batch, OperationType.CREATE, `payments/${payRef.id}`);
  return receiptNumber;
}

export interface RecordUnifiedPaymentInput {
  kind: 'subscription' | 'other';
  member?: MemberProfile | null;
  customerName?: string;
  subscription?: MemberSubscriptionRecord | null;
  incomeCategory?: ManagedIncomeCategory | null;
  amountEgp: number;
  method: PaymentMethod;
  referenceNumber: string;
  paymentDate: string;
  notes: string;
}

/**
 * Phase 3 Single Source of Truth for ALL gym income (/payments):
 * - Subscription / Member payments (optional subscription link; reduces remaining debt when linked)
 * - Non-subscription income (drinks, supplements, day pass, registration fee, etc. via /incomeCategories)
 * Uses integer EGP, sequential transaction-safe yearly receipt numbers (with offline per-device fallback),
 * mandatory reference number for non-cash (configurable in FinanceSettings), and atomic batch updates
 * across /payments, /subscriptions, /members, /summary/finance, /financeDaily, /financeMonthly, /auditLogs.
 */
export async function recordUnifiedPayment(
  actor: UserAccount,
  input: RecordUnifiedPaymentInput
): Promise<{
  payment: PaymentRecord;
  receiptNumber: string;
  isOfflineProvisional: boolean;
  queuedOffline: boolean;
}> {
  const actorRole = assertSubscriptionManager(actor);

  const amountEgp = Number(input.amountEgp);
  if (!Number.isInteger(amountEgp) || amountEgp <= 0 || amountEgp > 500000) {
    throw new Error('المبلغ يجب أن يكون عدداً صحيحاً موجباً بالجنيه المصري (حتى 500,000 ج.م).');
  }

  const paymentDate = input.paymentDate.trim() || getCairoTodayKey();
  if (!DATE_KEY_REGEX.test(paymentDate)) {
    throw new Error('صيغة تاريخ الدفعة غير صالحة.');
  }

  const notes = input.notes.trim().slice(0, SUBSCRIPTION_VALIDATION_LIMITS.maxPaymentNotes);
  const referenceNumber = input.referenceNumber.trim().slice(0, 80);

  const finSettings = await getFinanceSettings().catch(() => null);
  const requireRef = finSettings ? finSettings.requireReferenceForNonCash : true;
  if (input.method !== 'cash') {
    if (requireRef && referenceNumber.length < 2) {
      throw new Error(
        `الرقم المرجعي إلزامي عند الدفع بـ ${PAYMENT_METHOD_LABELS_AR[input.method]} (حرفان أو رقمان على الأقل).`
      );
    }
    if (!requireRef && referenceNumber.length > 0 && referenceNumber.length < 2) {
      throw new Error('الرقم المرجعي يجب أن يكون حرفين على الأقل أو يُترك فارغاً.');
    }
  }

  const member = input.member ?? null;
  const sub = input.kind === 'subscription' ? (input.subscription ?? null) : null;
  const cat = input.kind === 'other' ? (input.incomeCategory ?? null) : null;

  if (input.kind === 'subscription' && !member) {
    throw new Error('يرجى اختيار العضو لتسجيل دفعة الاشتراك.');
  }
  if (input.kind === 'other' && !cat) {
    throw new Error('يرجى اختيار فئة الإيراد غير الاشتراك.');
  }
  if (sub) {
    if (sub.status === 'cancelled') {
      throw new Error('لا يمكن ربط الدفعة باشتراك ملغي.');
    }
    if (sub.remainingAmountEgp > 0 && amountEgp > sub.remainingAmountEgp) {
      throw new Error(
        `المبلغ المدخل (${formatEGP(amountEgp)}) يتجاوز الرصيد المتبقي على الاشتراك (${formatEGP(sub.remainingAmountEgp)}).`
      );
    }
  }

  const resolvedCustomerName = (
    member?.fullName ||
    input.customerName?.trim() ||
    'عميل نقدي'
  ).slice(0, 100);
  const categoryId = cat ? cat.id : '';
  const categoryName = cat
    ? cat.name.slice(0, 80)
    : sub
      ? sub.planName.slice(0, 80)
      : 'دفعة عضو';

  const { receiptNumber, isOfflineProvisional } = await allocateReceiptNumber(
    finSettings?.receiptPrefix
  );

  const monthKey = paymentDate.slice(0, 7);
  const payRef = doc(collection(db, 'payments'));
  const batch = writeBatch(db);
  const now = serverTimestamp();
  const recordedByName = (actor.fullName || actor.username).slice(0, 100);

  const paymentDoc: Record<string, unknown> = {
    id: payRef.id,
    subscriptionId: sub ? sub.id : '',
    memberId: member ? member.id : '',
    memberName: resolvedCustomerName,
    amountEgp,
    method: input.method,
    paymentDate,
    receiptNumber,
    notes,
    status: 'completed',
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    kind: input.kind,
    categoryId,
    categoryName,
    recordedByName,
    createdAt: now,
    createdBy: actor.uid,
  };
  if (input.method === 'cash') {
    paymentDoc.referenceNumber = '';
  } else if (referenceNumber.length >= 2) {
    paymentDoc.referenceNumber = referenceNumber;
  }

  batch.set(payRef, paymentDoc);

  let appliedDebtReduction = 0;
  if (sub && sub.remainingAmountEgp > 0) {
    appliedDebtReduction = Math.min(amountEgp, sub.remainingAmountEgp);
    batch.update(doc(db, 'subscriptions', sub.id), {
      paidAmountEgp: roundEgp(sub.paidAmountEgp + amountEgp),
      remainingAmountEgp: Math.max(0, roundEgp(sub.remainingAmountEgp - appliedDebtReduction)),
      updatedAt: now,
    });

    if (member) {
      batch.update(doc(db, 'members', member.id), {
        totalDebtEgp: Math.max(0, roundEgp(member.totalDebtEgp - appliedDebtReduction)),
        updatedAt: now,
      });
    }
  }

  // Update summary/finance
  const finSummaryPayload: Record<string, unknown> = {
    totalRevenueEgp: increment(amountEgp),
    updatedAt: now,
  };
  if (input.kind === 'other') {
    finSummaryPayload.totalOtherIncomeEgp = increment(amountEgp);
  }
  if (appliedDebtReduction > 0) {
    finSummaryPayload.totalDebtEgp = increment(-appliedDebtReduction);
  }
  batch.set(doc(db, 'summary', 'finance'), finSummaryPayload, { merge: true });

  // Update financeDaily & financeMonthly
  const methodField = financeFieldForMethod(input.method);
  const finRollup: Record<string, unknown> = {
    revenueEgp: increment(amountEgp),
    [methodField]: increment(amountEgp),
    updatedAt: now,
  };
  if (input.kind === 'other') {
    finRollup.otherIncomeEgp = increment(amountEgp);
  }
  if (appliedDebtReduction > 0) {
    finRollup.debtsCollectedEgp = increment(appliedDebtReduction);
  }
  batch.set(doc(db, 'financeDaily', paymentDate), { periodKey: paymentDate, ...finRollup }, { merge: true });
  batch.set(doc(db, 'financeMonthly', monthKey), { periodKey: monthKey, ...finRollup }, { merge: true });

  // Update reportsDaily & reportsMonthly
  batch.set(
    doc(db, 'reportsDaily', paymentDate),
    { periodKey: paymentDate, paymentsCount: increment(1), updatedAt: now },
    { merge: true }
  );
  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    { periodKey: monthKey, paymentsCount: increment(1), updatedAt: now },
    { merge: true }
  );

  // Audit Log
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: recordedByName,
    actorRole,
    action: input.kind === 'other' ? 'INCOME_RECORDED' : 'PAYMENT_RECORDED',
    targetUid: payRef.id,
    targetLabel: `${resolvedCustomerName} (${receiptNumber})`,
    details: `${input.kind === 'other' ? `تحصيل إيراد «${categoryName}»` : `تحصيل دفعة (${categoryName})`} بمبلغ ${formatEGP(amountEgp)} (${PAYMENT_METHOD_LABELS_AR[input.method]})${referenceNumber ? ` · مرجع: ${referenceNumber}` : ''}.`,
    createdAt: now,
  });

  if (member && member.userUid) {
    const nextRemainingAfterPay =
      sub && sub.remainingAmountEgp > 0
        ? Math.max(0, roundEgp(sub.remainingAmountEgp - appliedDebtReduction))
        : 0;
    const payNotifRef = doc(collection(db, 'notifications'));
    batch.set(
      payNotifRef,
      buildNotificationDocData({
        id: payNotifRef.id,
        recipientUid: member.userUid,
        recipientRole: 'trainee',
        sender: actor,
        type: nextRemainingAfterPay > 0 ? 'debt_due' : 'general',
        title: `إيصال دفع رقم ${receiptNumber} (${formatEGP(amountEgp)})`,
        body: sub
          ? `تم تسجيل دفعة بقيمة ${formatEGP(amountEgp)} لاشتراك "${sub.planName}".${
              nextRemainingAfterPay > 0
                ? ` المتبقي حالياً ${formatEGP(nextRemainingAfterPay)}.`
                : ' تم السداد بالكامل.'
            }`
          : `تم تسجيل دفعة بقيمة ${formatEGP(amountEgp)} (${categoryName}).`,
        linkTab: 'overview',
        timestamp: now,
      })
    );
  }

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `payments/${payRef.id}`
  );

  return {
    payment: {
      id: payRef.id,
      subscriptionId: sub ? sub.id : '',
      memberId: member ? member.id : '',
      memberName: resolvedCustomerName,
      amountEgp,
      method: input.method,
      paymentDate,
      receiptNumber,
      notes,
      status: 'completed',
      voidReason: '',
      voidedAt: null,
      voidedBy: '',
      kind: input.kind,
      categoryId,
      categoryName,
      referenceNumber: input.method === 'cash' ? '' : referenceNumber,
      recordedByName,
      createdAt: null,
      createdBy: actor.uid,
      pendingSync: queuedOffline,
    },
    receiptNumber,
    isOfflineProvisional,
    queuedOffline,
  };
}

/**
 * Append-only payment void (ADMIN ONLY — NEVER hard-deletes or modifies amount/method).
 * Permanently transitions payment from 'completed' -> 'voided' with mandatory reason,
 * appends an immutable negative reversal entry (`kind: 'reversal'`) in /payments,
 * restores unpaid balance on linked subscription & member profile, updates summaries,
 * and writes an immutable audit log entry — all in ONE atomic writeBatch.
 */
export async function voidPayment(
  actor: UserAccount,
  payment: PaymentRecord,
  rawReason: string
): Promise<{ reversalReceiptNumber: string; queuedOffline: boolean }> {
  if (!hasPermission(actor, 'payments.void')) {
    throw new Error('لا تملك صلاحية إبطال أو عكس المدفوعات.');
  }
  if (payment.kind === 'reversal' || payment.amountEgp < 0) {
    throw new Error('لا يمكن عكس قيد عكسي مرة أخرى.');
  }
  const voidReason = rawReason.trim();
  if (
    voidReason.length < SUBSCRIPTION_VALIDATION_LIMITS.voidReasonMin ||
    voidReason.length > SUBSCRIPTION_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب إلغاء الدفعة (بين 3 و300 حرف).');
  }
  if (payment.status !== 'completed') {
    throw new Error('هذه الدفعة ملغاة بالفعل.');
  }

  const todayKey = getCairoTodayKey();
  const originalDateKey = DATE_KEY_REGEX.test(payment.paymentDate) ? payment.paymentDate : todayKey;
  const originalMonthKey = originalDateKey.slice(0, 7);
  const absAmount = Math.abs(roundEgp(payment.amountEgp));

  const [subSnap, memberSnap] = await Promise.all([
    payment.subscriptionId
      ? getDoc(doc(db, 'subscriptions', payment.subscriptionId))
      : Promise.resolve(null),
    payment.memberId ? getDoc(doc(db, 'members', payment.memberId)) : Promise.resolve(null),
  ]);

  const batch = writeBatch(db);
  const now = serverTimestamp();
  const reversalRef = doc(collection(db, 'payments'));
  const reversalReceiptNumber = buildReversalReceiptNumber(payment.receiptNumber);
  const recordedByName = (actor.fullName || actor.username).slice(0, 100);

  // 1. Mark original payment voided (strictly allowed keys in firestore.rules)
  batch.update(doc(db, 'payments', payment.id), {
    status: 'voided',
    voidReason,
    voidedAt: now,
    voidedBy: actor.uid,
    reversalPaymentId: reversalRef.id,
  });

  // 2. Append immutable reversal ledger entry (negative integer EGP)
  batch.set(reversalRef, {
    id: reversalRef.id,
    subscriptionId: payment.subscriptionId || '',
    memberId: payment.memberId || '',
    memberName: payment.memberName,
    amountEgp: -absAmount,
    method: payment.method,
    paymentDate: todayKey,
    receiptNumber: reversalReceiptNumber,
    notes: `قيد عكسي للإيصال ${payment.receiptNumber} — السبب: ${voidReason}`.slice(
      0,
      SUBSCRIPTION_VALIDATION_LIMITS.maxPaymentNotes
    ),
    status: 'completed',
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    kind: 'reversal',
    categoryId: payment.categoryId || '',
    categoryName: payment.categoryName || 'قيد عكسي',
    referenceNumber: payment.referenceNumber || '',
    reversedPaymentId: payment.id,
    recordedByName,
    createdAt: now,
    createdBy: actor.uid,
  });

  // 3. Restore unpaid balance if linked to an active/non-cancelled subscription
  let restoredDebt = 0;
  if (subSnap && subSnap.exists()) {
    const subData = subSnap.data() as MemberSubscriptionRecord;
    if (subData.status !== 'cancelled') {
      const nextPaid = Math.max(0, roundEgp(subData.paidAmountEgp - absAmount));
      const nextRemaining = Math.min(
        roundEgp(subData.finalPriceEgp),
        roundEgp(subData.remainingAmountEgp + absAmount)
      );
      restoredDebt = roundEgp(nextRemaining - subData.remainingAmountEgp);

      batch.update(doc(db, 'subscriptions', subData.id), {
        paidAmountEgp: nextPaid,
        remainingAmountEgp: nextRemaining,
        updatedAt: now,
      });
    }
  }

  if (restoredDebt > 0 && memberSnap && memberSnap.exists()) {
    const memberData = memberSnap.data() as MemberProfile;
    batch.update(doc(db, 'members', payment.memberId), {
      totalDebtEgp: roundEgp(memberData.totalDebtEgp + restoredDebt),
      updatedAt: now,
    });
  }

  // 4. Update summaries atomically (matching original paymentDate so rebuilds match 100%)
  const methodField = financeFieldForMethod(payment.method);
  const finSummaryPayload: Record<string, unknown> = {
    totalRevenueEgp: increment(-absAmount),
    totalVoidedEgp: increment(absAmount),
    updatedAt: now,
  };
  if (payment.kind === 'other') {
    finSummaryPayload.totalOtherIncomeEgp = increment(-absAmount);
  }
  if (restoredDebt > 0) {
    finSummaryPayload.totalDebtEgp = increment(restoredDebt);
  }
  batch.set(doc(db, 'summary', 'finance'), finSummaryPayload, { merge: true });

  const finRollupPayload: Record<string, unknown> = {
    revenueEgp: increment(-absAmount),
    [methodField]: increment(-absAmount),
    voidedEgp: increment(absAmount),
    updatedAt: now,
  };
  if (payment.kind === 'other') {
    finRollupPayload.otherIncomeEgp = increment(-absAmount);
  }
  if (restoredDebt > 0) {
    finRollupPayload.debtsAddedEgp = increment(restoredDebt);
  }
  batch.set(
    doc(db, 'financeDaily', originalDateKey),
    { periodKey: originalDateKey, ...finRollupPayload },
    { merge: true }
  );
  batch.set(
    doc(db, 'financeMonthly', originalMonthKey),
    { periodKey: originalMonthKey, ...finRollupPayload },
    { merge: true }
  );

  // 5. Immutable audit log
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: recordedByName,
    actorRole: 'admin',
    action: 'PAYMENT_VOIDED',
    targetUid: payment.id,
    targetLabel: `${payment.memberName} (${payment.receiptNumber})`,
    details: `إبطال دفعة بمبلغ ${formatEGP(absAmount)} (إيصال ${payment.receiptNumber}) وإنشاء قيد عكسي (${reversalReceiptNumber}). السبب: ${voidReason}${payment.lockedByClosingId ? ' [بعد تقفيل الخزينة]' : ''}`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `payments/${payment.id}`
  );
  return { reversalReceiptNumber, queuedOffline };
}
