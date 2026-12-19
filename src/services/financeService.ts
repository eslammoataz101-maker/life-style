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
import { hasPermission } from '../config/permissions';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  EXPENSE_CATEGORY_LABELS_AR,
  FINANCE_VALIDATION_LIMITS,
  OTHER_INCOME_CATEGORY_LABELS_AR,
  PAYMENT_METHOD_LABELS_AR,
  type CashClosingRecord,
  type CoachCompensation,
  type CoachPayoutRecord,
  type CoachProfile,
  type CoachSalaryType,
  type ExpenseCategory,
  type ExpenseRecord,
  type GymClass,
  type InstallmentRecord,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type OtherIncomeCategory,
  type OtherIncomeRecord,
  type PaymentMethod,
  type PaymentRecord,
  type PayrollItem,
  type PayrollRun,
} from '../types/gym';
import {
  formatEGP,
  getCairoTodayKey,
  normalizeSearchText,
} from '../utils/validation';
import {
  addDaysToDateKey,
  diffDaysBetweenKeys,
  generateReceiptNumber,
} from './subscriptionsService';

const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MONTH_KEY_REGEX = /^[0-9]{4}-[0-9]{2}$/;

const VALID_METHODS = new Set<PaymentMethod>(['cash', 'vodafone_cash', 'instapay', 'card']);
const VALID_INCOME_CATEGORIES = new Set<OtherIncomeCategory>([
  'day_pass',
  'pt_session',
  'supplements',
  'locker',
  'merchandise',
  'other',
]);
const VALID_EXPENSE_CATEGORIES = new Set<ExpenseCategory>([
  'rent',
  'utilities',
  'maintenance',
  'equipment',
  'supplies',
  'marketing',
  'staff_salary',
  'other',
]);
const VALID_SALARY_TYPES = new Set<CoachSalaryType>([
  'fixed',
  'commission_per_member',
  'commission_per_session',
  'mixed',
]);

function roundEgp(value: number): number {
  return Math.round(value);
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

function assertAdminOrStaff(actor: UserAccount): void {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('الوصول للإدارة المالية متاح لمدير النظام وموظف الاستقبال فقط.');
  }
}

function assertAdminOnly(actor: UserAccount, featureLabel: string): void {
  if (actor.role !== 'admin') {
    throw new Error(`صلاحية ${featureLabel} مقتصرة على مدير النظام فقط.`);
  }
}

export function getCurrentCairoMonthKey(): string {
  return getCairoTodayKey().slice(0, 7);
}

// ============================================================================
// 1. Other Income (Admin & Staff — Append-Only, Void-Only)
// ============================================================================

export interface OtherIncomeFilters {
  category?: 'all' | OtherIncomeCategory;
  method?: 'all' | PaymentMethod;
  status?: 'all' | 'completed' | 'voided';
  search?: string;
  pageSize?: number;
  cursor?: DocumentSnapshot | null;
}

export interface PaginatedOtherIncomeResult {
  items: OtherIncomeRecord[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export async function listOtherIncomePaginated(
  actor: UserAccount,
  options: OtherIncomeFilters = {}
): Promise<PaginatedOtherIncomeResult> {
  assertAdminOrStaff(actor);
  const pageSize = options.pageSize ?? 25;
  const searchNorm = normalizeSearchText(options.search ?? '');
  const hasFilters =
    Boolean(searchNorm) ||
    (options.category && options.category !== 'all') ||
    (options.method && options.method !== 'all') ||
    (options.status && options.status !== 'all');

  try {
    if (hasFilters) {
      // Single-field orderBy scan (bounded) so we need zero composite indexes and search across all entries
      const snap = await getDocs(
        query(collection(db, 'otherIncome'), orderBy('createdAt', 'desc'), limit(250))
      );
      let hasPendingWrites = false;
      const items = snap.docs
        .map((d) => {
          if (d.metadata.hasPendingWrites) hasPendingWrites = true;
          return {
            ...(d.data() as OtherIncomeRecord),
            id: d.id,
            pendingSync: d.metadata.hasPendingWrites,
          };
        })
        .filter((item) => {
          if (options.category && options.category !== 'all' && item.category !== options.category) {
            return false;
          }
          if (options.method && options.method !== 'all' && item.method !== options.method) {
            return false;
          }
          if (options.status && options.status !== 'all' && item.status !== options.status) {
            return false;
          }
          if (searchNorm) {
            const haystack = `${item.titleLower} ${normalizeSearchText(item.customerName)} ${item.receiptNumber.toLowerCase()}`;
            if (!haystack.includes(searchNorm)) return false;
          }
          return true;
        });

      return {
        items,
        lastDoc: null,
        hasMore: false,
        fromCache: snap.metadata.fromCache,
        hasPendingWrites,
      };
    }

    const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')];
    if (options.cursor) constraints.push(startAfter(options.cursor));
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'otherIncome'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    let hasPendingWrites = false;
    const items = docs.map((d) => {
      if (d.metadata.hasPendingWrites) hasPendingWrites = true;
      return {
        ...(d.data() as OtherIncomeRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      };
    });

    return {
      items,
      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'otherIncome');
    throw error;
  }
}

export interface RecordOtherIncomeInput {
  title: string;
  category: OtherIncomeCategory;
  customerName: string;
  amountEgp: number;
  method: PaymentMethod;
  incomeDate: string;
  notes: string;
}

export async function recordOtherIncome(
  actor: UserAccount,
  input: RecordOtherIncomeInput
): Promise<{ record: OtherIncomeRecord; queuedOffline: boolean }> {
  assertAdminOrStaff(actor);

  const title = input.title.trim();
  const titleLower = normalizeSearchText(title);
  const customerName = input.customerName.trim();
  const notes = input.notes.trim();
  const amountEgp = roundEgp(input.amountEgp);
  const incomeDate = input.incomeDate.trim() || getCairoTodayKey();

  if (
    title.length < FINANCE_VALIDATION_LIMITS.titleMin ||
    title.length > FINANCE_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('يرجى إدخال وصف واضح للإيراد (من 2 إلى 120 حرفاً).');
  }
  if (!VALID_INCOME_CATEGORIES.has(input.category)) {
    throw new Error('تصنيف الإيراد غير صالح.');
  }
  if (customerName.length > FINANCE_VALIDATION_LIMITS.customerOrVendorMax) {
    throw new Error('اسم العميل طويل جداً (الحد الأقصى 100 حرف).');
  }
  if (!Number.isFinite(amountEgp) || amountEgp <= 0 || amountEgp > FINANCE_VALIDATION_LIMITS.maxIncomeAmountEgp) {
    throw new Error('يرجى إدخال مبلغ صحيح أكبر من صفر.');
  }
  if (!VALID_METHODS.has(input.method)) {
    throw new Error('طريقة الدفع غير صالحة.');
  }
  if (!DATE_KEY_REGEX.test(incomeDate)) {
    throw new Error('تاريخ الإيراد غير صالح (YYYY-MM-DD).');
  }
  if (notes.length > FINANCE_VALIDATION_LIMITS.notesMax) {
    throw new Error('الملاحظات طويلة جداً (الحد الأقصى 400 حرف).');
  }

  const incomeRef = doc(collection(db, 'otherIncome'));
  const receiptNumber = generateReceiptNumber(incomeDate);
  const monthKey = incomeDate.slice(0, 7);
  const methodField = financeFieldForMethod(input.method);

  const payload = {
    id: incomeRef.id,
    title,
    titleLower,
    category: input.category,
    customerName,
    amountEgp,
    method: input.method,
    incomeDate,
    receiptNumber,
    notes,
    status: 'completed' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    createdAt: serverTimestamp(),
    createdBy: actor.uid,
    createdByName: actor.fullName || actor.username,
  };

  const batch = writeBatch(db);
  batch.set(incomeRef, payload);

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalRevenueEgp: increment(amountEgp),
      totalOtherIncomeEgp: increment(amountEgp),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'financeDaily', incomeDate),
    {
      periodKey: incomeDate,
      revenueEgp: increment(amountEgp),
      otherIncomeEgp: increment(amountEgp),
      [methodField]: increment(amountEgp),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'financeMonthly', monthKey),
    {
      periodKey: monthKey,
      revenueEgp: increment(amountEgp),
      otherIncomeEgp: increment(amountEgp),
      [methodField]: increment(amountEgp),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsDaily', incomeDate),
    {
      periodKey: incomeDate,
      paymentsCount: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'reportsMonthly', monthKey),
    {
      periodKey: monthKey,
      paymentsCount: increment(1),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'INCOME_RECORDED',
    targetUid: incomeRef.id,
    targetLabel: `${title} (${receiptNumber})`,
    details: `تسجيل إيراد إضافي (${OTHER_INCOME_CATEGORY_LABELS_AR[input.category]}) بقيمة ${formatEGP(amountEgp)} عبر ${PAYMENT_METHOD_LABELS_AR[input.method]}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `otherIncome/${incomeRef.id}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function voidOtherIncome(
  actor: UserAccount,
  record: OtherIncomeRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOrStaff(actor);
  if (record.status === 'voided') {
    throw new Error('هذا الإيراد ملغي بالفعل ولا يمكن إلغاؤه مرة أخرى.');
  }
  const cleanReason = reason.trim();
  if (
    cleanReason.length < FINANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > FINANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح للإلغاء (3 أحرف على الأقل).');
  }

  const incomeDate = record.incomeDate || getCairoTodayKey();
  const monthKey = incomeDate.slice(0, 7);
  const methodField = financeFieldForMethod(record.method);
  const amount = roundEgp(record.amountEgp);

  const batch = writeBatch(db);
  batch.update(doc(db, 'otherIncome', record.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: actor.uid,
  });

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalRevenueEgp: increment(-amount),
      totalOtherIncomeEgp: increment(-amount),
      totalVoidedEgp: increment(amount),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'financeDaily', incomeDate),
    {
      periodKey: incomeDate,
      revenueEgp: increment(-amount),
      otherIncomeEgp: increment(-amount),
      [methodField]: increment(-amount),
      voidedEgp: increment(amount),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(
    doc(db, 'financeMonthly', monthKey),
    {
      periodKey: monthKey,
      revenueEgp: increment(-amount),
      otherIncomeEgp: increment(-amount),
      [methodField]: increment(-amount),
      voidedEgp: increment(amount),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'INCOME_VOIDED',
    targetUid: record.id,
    targetLabel: `${record.title} (${record.receiptNumber})`,
    details: `عكس إيراد إضافي بقيمة ${formatEGP(amount)} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `otherIncome/${record.id}`);
}

// ============================================================================
// 2. Expenses (STRICTLY ADMIN-ONLY — Append-Only, Void-Only)
// ============================================================================

export interface ExpenseFilters {
  category?: 'all' | ExpenseCategory;
  method?: 'all' | PaymentMethod;
  status?: 'all' | 'completed' | 'voided';
  search?: string;
  pageSize?: number;
  cursor?: DocumentSnapshot | null;
}

export interface PaginatedExpensesResult {
  items: ExpenseRecord[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export async function listExpensesPaginated(
  actor: UserAccount,
  options: ExpenseFilters = {}
): Promise<PaginatedExpensesResult> {
  assertAdminOnly(actor, 'عرض المصروفات');
  const pageSize = options.pageSize ?? 25;
  const searchNorm = normalizeSearchText(options.search ?? '');
  const hasFilters =
    Boolean(searchNorm) ||
    (options.category && options.category !== 'all') ||
    (options.method && options.method !== 'all') ||
    (options.status && options.status !== 'all');

  try {
    if (hasFilters) {
      const snap = await getDocs(
        query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(250))
      );
      let hasPendingWrites = false;
      const items = snap.docs
        .map((d) => {
          if (d.metadata.hasPendingWrites) hasPendingWrites = true;
          return {
            ...(d.data() as ExpenseRecord),
            id: d.id,
            pendingSync: d.metadata.hasPendingWrites,
          };
        })
        .filter((item) => {
          if (options.category && options.category !== 'all' && item.category !== options.category) {
            return false;
          }
          if (options.method && options.method !== 'all' && item.method !== options.method) {
            return false;
          }
          if (options.status && options.status !== 'all' && item.status !== options.status) {
            return false;
          }
          if (searchNorm) {
            const haystack = `${item.titleLower} ${normalizeSearchText(item.vendorName)} ${item.invoiceRef.toLowerCase()}`;
            if (!haystack.includes(searchNorm)) return false;
          }
          return true;
        });

      return {
        items,
        lastDoc: null,
        hasMore: false,
        fromCache: snap.metadata.fromCache,
        hasPendingWrites,
      };
    }

    const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')];
    if (options.cursor) constraints.push(startAfter(options.cursor));
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'expenses'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    let hasPendingWrites = false;
    const items = docs.map((d) => {
      if (d.metadata.hasPendingWrites) hasPendingWrites = true;
      return {
        ...(d.data() as ExpenseRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      };
    });

    return {
      items,
      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
      fromCache: snap.metadata.fromCache,
      hasPendingWrites,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'expenses');
    throw error;
  }
}

export interface RecordExpenseInput {
  title: string;
  category: ExpenseCategory;
  vendorName: string;
  invoiceRef: string;
  amountEgp: number;
  method: PaymentMethod;
  expenseDate: string;
  notes: string;
}

export async function recordExpense(
  actor: UserAccount,
  input: RecordExpenseInput
): Promise<{ record: ExpenseRecord; queuedOffline: boolean }> {
  assertAdminOnly(actor, 'تسجيل المصروفات');

  const title = input.title.trim();
  const titleLower = normalizeSearchText(title);
  const vendorName = input.vendorName.trim();
  const invoiceRef = input.invoiceRef.trim();
  const notes = input.notes.trim();
  const amountEgp = roundEgp(input.amountEgp);
  const expenseDate = input.expenseDate.trim() || getCairoTodayKey();

  if (
    title.length < FINANCE_VALIDATION_LIMITS.titleMin ||
    title.length > FINANCE_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('يرجى إدخال بيان واضح للمصروف (من 2 إلى 120 حرفاً).');
  }
  if (!VALID_EXPENSE_CATEGORIES.has(input.category)) {
    throw new Error('تصنيف المصروف غير صالح.');
  }
  if (vendorName.length > FINANCE_VALIDATION_LIMITS.customerOrVendorMax) {
    throw new Error('اسم المورّد أو الجهة طويل جداً.');
  }
  if (invoiceRef.length > FINANCE_VALIDATION_LIMITS.invoiceRefMax) {
    throw new Error('رقم الفاتورة/المرجع طويل جداً.');
  }
  if (
    !Number.isFinite(amountEgp) ||
    amountEgp <= 0 ||
    amountEgp > FINANCE_VALIDATION_LIMITS.maxExpenseAmountEgp
  ) {
    throw new Error('يرجى إدخال مبلغ مصروف صحيح أكبر من صفر.');
  }
  if (!VALID_METHODS.has(input.method)) {
    throw new Error('طريقة الصرف غير صالحة.');
  }
  if (!DATE_KEY_REGEX.test(expenseDate)) {
    throw new Error('تاريخ المصروف غير صالح.');
  }
  if (notes.length > FINANCE_VALIDATION_LIMITS.notesMax) {
    throw new Error('الملاحظات طويلة جداً (الحد الأقصى 400 حرف).');
  }

  const expenseRef = doc(collection(db, 'expenses'));
  const monthKey = expenseDate.slice(0, 7);

  const payload = {
    id: expenseRef.id,
    title,
    titleLower,
    category: input.category,
    vendorName,
    invoiceRef,
    amountEgp,
    method: input.method,
    expenseDate,
    notes,
    status: 'completed' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    createdAt: serverTimestamp(),
    createdBy: actor.uid,
    createdByName: actor.fullName || actor.username,
  };

  const batch = writeBatch(db);
  batch.set(expenseRef, payload);

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalExpensesEgp: increment(amountEgp),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const dailyRollup: Record<string, unknown> = {
    periodKey: expenseDate,
    expensesEgp: increment(amountEgp),
    updatedAt: serverTimestamp(),
  };
  const monthlyRollup: Record<string, unknown> = {
    periodKey: monthKey,
    expensesEgp: increment(amountEgp),
    updatedAt: serverTimestamp(),
  };
  if (input.method === 'cash') {
    dailyRollup.expensesCashEgp = increment(amountEgp);
    monthlyRollup.expensesCashEgp = increment(amountEgp);
  }

  batch.set(doc(db, 'financeDaily', expenseDate), dailyRollup, { merge: true });
  batch.set(doc(db, 'financeMonthly', monthKey), monthlyRollup, { merge: true });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'EXPENSE_RECORDED',
    targetUid: expenseRef.id,
    targetLabel: title,
    details: `تسجيل مصروف (${EXPENSE_CATEGORY_LABELS_AR[input.category]}) بقيمة ${formatEGP(amountEgp)} عبر ${PAYMENT_METHOD_LABELS_AR[input.method]}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `expenses/${expenseRef.id}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function voidExpense(
  actor: UserAccount,
  record: ExpenseRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إلغاء المصروفات');
  if (record.status === 'voided') {
    throw new Error('هذا المصروف ملغي بالفعل.');
  }
  const cleanReason = reason.trim();
  if (
    cleanReason.length < FINANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > FINANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح لإلغاء المصروف (3 أحرف على الأقل).');
  }

  const expenseDate = record.expenseDate || getCairoTodayKey();
  const monthKey = expenseDate.slice(0, 7);
  const amount = roundEgp(record.amountEgp);

  const batch = writeBatch(db);
  batch.update(doc(db, 'expenses', record.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: actor.uid,
  });

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalExpensesEgp: increment(-amount),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const dailyRollup: Record<string, unknown> = {
    periodKey: expenseDate,
    expensesEgp: increment(-amount),
    updatedAt: serverTimestamp(),
  };
  const monthlyRollup: Record<string, unknown> = {
    periodKey: monthKey,
    expensesEgp: increment(-amount),
    updatedAt: serverTimestamp(),
  };
  if (record.method === 'cash') {
    dailyRollup.expensesCashEgp = increment(-amount);
    monthlyRollup.expensesCashEgp = increment(-amount);
  }

  batch.set(doc(db, 'financeDaily', expenseDate), dailyRollup, { merge: true });
  batch.set(doc(db, 'financeMonthly', monthKey), monthlyRollup, { merge: true });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'EXPENSE_VOIDED',
    targetUid: record.id,
    targetLabel: record.title,
    details: `عكس مصروف بقيمة ${formatEGP(amount)} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `expenses/${record.id}`);
}

// ============================================================================
// 3. Coach Salaries & Commissions Payouts (STRICTLY ADMIN-ONLY)
// ============================================================================

export interface CoachPayrollSuggestion {
  coach: CoachProfile;
  compensation: CoachCompensation | null;
  weeklyClassesCount: number;
  suggestedUnitsCount: number;
  suggestedBaseAmountEgp: number;
  paidThisMonthEgp: number;
  payoutsCountThisMonth: number;
}

export async function loadCoachPayrollPreview(
  actor: UserAccount,
  monthKey: string = getCurrentCairoMonthKey()
): Promise<{
  suggestions: CoachPayrollSuggestion[];
  payouts: CoachPayoutRecord[];
  fromCache: boolean;
}> {
  assertAdminOnly(actor, 'رواتب وعمولات المدربين');
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('صيغة الشهر غير صالحة (YYYY-MM).');
  }

  try {
    const [coachesSnap, compSnap, classesSnap, payoutsSnap] = await Promise.all([
      getDocs(query(collection(db, 'coaches'), limit(150))),
      getDocs(query(collection(db, 'coachCompensation'), limit(150))),
      getDocs(query(collection(db, 'classes'), where('active', '==', true), limit(250))),
      getDocs(query(collection(db, 'coachPayouts'), orderBy('createdAt', 'desc'), limit(200))),
    ]);

    const compByCoach = new Map<string, CoachCompensation>();
    compSnap.docs.forEach((d) => {
      const c = d.data() as CoachCompensation;
      compByCoach.set(d.id, c);
    });

    const weeklyClassesByCoach = new Map<string, number>();
    classesSnap.docs.forEach((d) => {
      const cls = d.data() as GymClass;
      weeklyClassesByCoach.set(cls.coachId, (weeklyClassesByCoach.get(cls.coachId) ?? 0) + 1);
    });

    const payouts: CoachPayoutRecord[] = payoutsSnap.docs.map((d) => ({
      ...(d.data() as CoachPayoutRecord),
      id: d.id,
      pendingSync: d.metadata.hasPendingWrites,
    }));

    const paidByCoachForMonth = new Map<string, { total: number; count: number }>();
    payouts.forEach((p) => {
      if (p.monthKey === monthKey && p.status === 'paid') {
        const cur = paidByCoachForMonth.get(p.coachId) ?? { total: 0, count: 0 };
        cur.total = roundEgp(cur.total + p.netAmountEgp);
        cur.count += 1;
        paidByCoachForMonth.set(p.coachId, cur);
      }
    });

    const coaches: CoachProfile[] = coachesSnap.docs
      .map((d) => ({ ...(d.data() as CoachProfile), id: d.id }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));

    const suggestions: CoachPayrollSuggestion[] = coaches.map((coach) => {
      const compensation = compByCoach.get(coach.id) ?? null;
      const weeklyClassesCount = weeklyClassesByCoach.get(coach.id) ?? 0;
      let suggestedUnitsCount = 1;
      let suggestedBaseAmountEgp = 0;

      if (compensation) {
        if (compensation.salaryType === 'fixed') {
          suggestedUnitsCount = 1;
          suggestedBaseAmountEgp = roundEgp(compensation.amountEgp);
        } else if (compensation.salaryType === 'commission_per_member') {
          suggestedUnitsCount = Math.max(0, coach.assignedTraineesCount || 0);
          suggestedBaseAmountEgp = roundEgp(compensation.amountEgp * suggestedUnitsCount);
        } else if (compensation.salaryType === 'commission_per_session') {
          suggestedUnitsCount = weeklyClassesCount * 4;
          suggestedBaseAmountEgp = roundEgp(compensation.amountEgp * suggestedUnitsCount);
        } else {
          const basis = compensation.commissionBasis === 'member' ? 'member' : 'session';
          suggestedUnitsCount =
            basis === 'member'
              ? Math.max(0, coach.assignedTraineesCount || 0)
              : weeklyClassesCount * 4;
          suggestedBaseAmountEgp = roundEgp(
            (compensation.baseSalaryEgp ?? 0) + compensation.amountEgp * suggestedUnitsCount
          );
        }
      }

      const monthPaid = paidByCoachForMonth.get(coach.id) ?? { total: 0, count: 0 };
      return {
        coach,
        compensation,
        weeklyClassesCount,
        suggestedUnitsCount,
        suggestedBaseAmountEgp,
        paidThisMonthEgp: monthPaid.total,
        payoutsCountThisMonth: monthPaid.count,
      };
    });

    return {
      suggestions,
      payouts,
      fromCache: coachesSnap.metadata.fromCache || payoutsSnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'coachPayouts');
    throw error;
  }
}

export interface RecordCoachPayoutInput {
  coachId: string;
  coachName: string;
  monthKey: string;
  salaryType: CoachSalaryType;
  baseSalaryEgp?: number;
  unitRateEgp: number;
  unitsCount: number;
  bonusEgp: number;
  deductionEgp: number;
  method: PaymentMethod;
  payoutDate: string;
  notes: string;
}

export async function recordCoachPayout(
  actor: UserAccount,
  input: RecordCoachPayoutInput
): Promise<{ record: CoachPayoutRecord; queuedOffline: boolean }> {
  assertAdminOnly(actor, 'صرف رواتب وعمولات المدربين');

  const coachId = input.coachId.trim();
  const coachName = input.coachName.trim();
  const monthKey = input.monthKey.trim();
  const payoutDate = input.payoutDate.trim() || getCairoTodayKey();
  const notes = input.notes.trim();

  if (!coachId || coachName.length < 2) {
    throw new Error('يرجى اختيار مدرب صالح.');
  }
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('صيغة شهر الصرف غير صالحة (YYYY-MM).');
  }
  if (!VALID_SALARY_TYPES.has(input.salaryType)) {
    throw new Error('نوع الراتب غير صالح.');
  }
  if (!VALID_METHODS.has(input.method)) {
    throw new Error('طريقة الدفع غير صالحة.');
  }
  if (!DATE_KEY_REGEX.test(payoutDate)) {
    throw new Error('تاريخ الصرف غير صالح.');
  }
  if (notes.length > FINANCE_VALIDATION_LIMITS.notesMax) {
    throw new Error('الملاحظات طويلة جداً.');
  }

  const unitRateEgp = roundEgp(Math.max(0, input.unitRateEgp));
  const unitsCount = Math.max(0, Math.round(input.unitsCount));
  const fixedBaseEgp =
    input.salaryType === 'fixed'
      ? unitRateEgp
      : input.salaryType === 'mixed'
        ? roundEgp(Math.max(0, input.baseSalaryEgp ?? 0))
        : 0;
  const baseAmountEgp =
    input.salaryType === 'fixed'
      ? unitRateEgp
      : input.salaryType === 'mixed'
        ? roundEgp(fixedBaseEgp + unitRateEgp * unitsCount)
        : roundEgp(unitRateEgp * unitsCount);
  const bonusEgp = roundEgp(Math.max(0, input.bonusEgp));
  const deductionEgp = roundEgp(Math.max(0, input.deductionEgp));
  const netAmountEgp = roundEgp(baseAmountEgp + bonusEgp - deductionEgp);

  if (!Number.isFinite(netAmountEgp) || netAmountEgp <= 0 || netAmountEgp > FINANCE_VALIDATION_LIMITS.maxPayoutAmountEgp) {
    throw new Error('صافي المبلغ المستحق يجب أن يكون أكبر من صفر.');
  }

  const payoutRef = doc(collection(db, 'coachPayouts'));
  const receiptNumber = `PAY-${payoutDate.replace(/-/g, '')}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const payoutMonthKey = payoutDate.slice(0, 7);

  const payload = {
    id: payoutRef.id,
    coachId,
    coachName,
    monthKey,
    salaryType: input.salaryType,
    unitRateEgp,
    unitsCount,
    baseAmountEgp,
    bonusEgp,
    deductionEgp,
    netAmountEgp,
    method: input.method,
    payoutDate,
    receiptNumber,
    notes,
    status: 'paid' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    createdAt: serverTimestamp(),
    createdBy: actor.uid,
    createdByName: actor.fullName || actor.username,
  };

  const batch = writeBatch(db);
  batch.set(payoutRef, payload);

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalCoachPayoutsEgp: increment(netAmountEgp),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const dailyRollup: Record<string, unknown> = {
    periodKey: payoutDate,
    coachPayoutsEgp: increment(netAmountEgp),
    updatedAt: serverTimestamp(),
  };
  const monthlyRollup: Record<string, unknown> = {
    periodKey: payoutMonthKey,
    coachPayoutsEgp: increment(netAmountEgp),
    updatedAt: serverTimestamp(),
  };
  if (input.method === 'cash') {
    dailyRollup.coachPayoutsCashEgp = increment(netAmountEgp);
    monthlyRollup.coachPayoutsCashEgp = increment(netAmountEgp);
  }

  batch.set(doc(db, 'financeDaily', payoutDate), dailyRollup, { merge: true });
  batch.set(doc(db, 'financeMonthly', payoutMonthKey), monthlyRollup, { merge: true });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'COACH_PAYOUT_RECORDED',
    targetUid: coachId,
    targetLabel: `${coachName} (${monthKey})`,
    details: `صرف ${COACH_SALARY_TYPE_LABELS_AR[input.salaryType]} للمدرب ${coachName} عن شهر ${monthKey} بقيمة صافية ${formatEGP(netAmountEgp)} عبر ${PAYMENT_METHOD_LABELS_AR[input.method]}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `coachPayouts/${payoutRef.id}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function voidCoachPayout(
  actor: UserAccount,
  record: CoachPayoutRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إلغاء صرف رواتب المدربين');
  if (record.status === 'voided') {
    throw new Error('هذه الدفعة ملغاة بالفعل.');
  }
  const cleanReason = reason.trim();
  if (
    cleanReason.length < FINANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > FINANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح للإلغاء (3 أحرف على الأقل).');
  }

  const payoutDate = record.payoutDate || getCairoTodayKey();
  const payoutMonthKey = payoutDate.slice(0, 7);
  const amount = roundEgp(record.netAmountEgp);

  const batch = writeBatch(db);
  batch.update(doc(db, 'coachPayouts', record.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: actor.uid,
  });

  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalCoachPayoutsEgp: increment(-amount),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  const dailyRollup: Record<string, unknown> = {
    periodKey: payoutDate,
    coachPayoutsEgp: increment(-amount),
    updatedAt: serverTimestamp(),
  };
  const monthlyRollup: Record<string, unknown> = {
    periodKey: payoutMonthKey,
    coachPayoutsEgp: increment(-amount),
    updatedAt: serverTimestamp(),
  };
  if (record.method === 'cash') {
    dailyRollup.coachPayoutsCashEgp = increment(-amount);
    monthlyRollup.coachPayoutsCashEgp = increment(-amount);
  }

  batch.set(doc(db, 'financeDaily', payoutDate), dailyRollup, { merge: true });
  batch.set(doc(db, 'financeMonthly', payoutMonthKey), monthlyRollup, { merge: true });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'COACH_PAYOUT_VOIDED',
    targetUid: record.coachId,
    targetLabel: `${record.coachName} (${record.monthKey})`,
    details: `عكس صرف راتب/عمولة للمدرب ${record.coachName} بقيمة ${formatEGP(amount)} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `coachPayouts/${record.id}`);
}

// ============================================================================
// 4. Member Debts Ledger (Admin & Staff)
// ============================================================================

export interface DebtSubscriptionItem {
  subscription: MemberSubscriptionRecord;
  memberPhone: string;
  memberCoachName: string;
}

export async function listDebtsOverview(
  actor: UserAccount
): Promise<{
  items: DebtSubscriptionItem[];
  totalDebtEgp: number;
  fromCache: boolean;
}> {
  assertAdminOrStaff(actor);
  try {
    const subsSnap = await getDocs(
      query(
        collection(db, 'subscriptions'),
        where('remainingAmountEgp', '>', 0),
        limit(200)
      )
    );

    const subs = subsSnap.docs
      .map((d) => ({
        ...(d.data() as MemberSubscriptionRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((s) => s.status !== 'cancelled' && s.remainingAmountEgp > 0)
      .sort((a, b) => b.remainingAmountEgp - a.remainingAmountEgp);

    const uniqueMemberIds = Array.from(new Set(subs.map((s) => s.memberId)));
    const memberMap = new Map<string, MemberProfile>();

    await Promise.all(
      uniqueMemberIds.slice(0, 60).map(async (mid) => {
        try {
          const mSnap = await getDoc(doc(db, 'members', mid));
          if (mSnap.exists()) {
            memberMap.set(mid, { ...(mSnap.data() as MemberProfile), id: mSnap.id });
          }
        } catch {
          // Ignore single member lookup failure; subscription still displays
        }
      })
    );

    const items: DebtSubscriptionItem[] = subs.map((subscription) => {
      const m = memberMap.get(subscription.memberId);
      return {
        subscription,
        memberPhone: m?.phone ?? '',
        memberCoachName: m?.assignedCoachName ?? '',
      };
    });

    const totalDebtEgp = roundEgp(
      items.reduce((sum, item) => sum + item.subscription.remainingAmountEgp, 0)
    );

    return {
      items,
      totalDebtEgp,
      fromCache: subsSnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subscriptions');
    throw error;
  }
}

// ============================================================================
// 5. Daily Cash Closing (Admin & Staff create/read; Admin-only Void)
// ============================================================================

export interface DailyCashPreview {
  closingDate: string;
  paymentsCount: number;
  otherIncomeCount: number;
  expectedCashEgp: number;
  expectedVodafoneCashEgp: number;
  expectedInstapayEgp: number;
  expectedCardEgp: number;
  totalDigitalEgp: number;
  totalIntakeEgp: number;
  cashOutEgp: number;
  expectedDrawerCashEgp: number;
  includesAdminCashOut: boolean;
}

export async function computeDailyCashPreview(
  actor: UserAccount,
  dateKey: string = getCairoTodayKey()
): Promise<DailyCashPreview> {
  assertAdminOrStaff(actor);
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new Error('تاريخ التقفيل غير صالح (YYYY-MM-DD).');
  }

  try {
    const [paymentsSnap, otherSnap] = await Promise.all([
      getDocs(query(collection(db, 'payments'), where('paymentDate', '==', dateKey), limit(300))),
      getDocs(query(collection(db, 'otherIncome'), where('incomeDate', '==', dateKey), limit(300))),
    ]);

    let paymentsCount = 0;
    let otherIncomeCount = 0;
    let expectedCashEgp = 0;
    let expectedVodafoneCashEgp = 0;
    let expectedInstapayEgp = 0;
    let expectedCardEgp = 0;

    const addMethod = (method: PaymentMethod, amount: number) => {
      if (method === 'cash') expectedCashEgp += amount;
      else if (method === 'vodafone_cash') expectedVodafoneCashEgp += amount;
      else if (method === 'instapay') expectedInstapayEgp += amount;
      else if (method === 'card') expectedCardEgp += amount;
    };

    paymentsSnap.docs.forEach((d) => {
      const p = d.data() as PaymentRecord;
      if (p.status !== 'completed') return;
      paymentsCount += 1;
      addMethod(p.method, p.amountEgp);
    });

    otherSnap.docs.forEach((d) => {
      const inc = d.data() as OtherIncomeRecord;
      if (inc.status !== 'completed') return;
      otherIncomeCount += 1;
      addMethod(inc.method, inc.amountEgp);
    });

    let cashOutEgp = 0;
    const isAdmin = actor.role === 'admin';
    if (isAdmin) {
      const [expSnap, paySnap] = await Promise.all([
        getDocs(query(collection(db, 'expenses'), where('expenseDate', '==', dateKey), limit(200))),
        getDocs(query(collection(db, 'coachPayouts'), where('payoutDate', '==', dateKey), limit(200))),
      ]);
      expSnap.docs.forEach((d) => {
        const exp = d.data() as ExpenseRecord;
        if (exp.status === 'completed' && exp.method === 'cash') {
          cashOutEgp += exp.amountEgp;
        }
      });
      paySnap.docs.forEach((d) => {
        const pay = d.data() as CoachPayoutRecord;
        if (pay.status === 'paid' && pay.method === 'cash') {
          cashOutEgp += pay.netAmountEgp;
        }
      });
    }

    expectedCashEgp = roundEgp(expectedCashEgp);
    expectedVodafoneCashEgp = roundEgp(expectedVodafoneCashEgp);
    expectedInstapayEgp = roundEgp(expectedInstapayEgp);
    expectedCardEgp = roundEgp(expectedCardEgp);
    cashOutEgp = roundEgp(cashOutEgp);
    const totalDigitalEgp = roundEgp(expectedVodafoneCashEgp + expectedInstapayEgp + expectedCardEgp);
    const totalIntakeEgp = roundEgp(expectedCashEgp + totalDigitalEgp);
    const expectedDrawerCashEgp = roundEgp(expectedCashEgp - cashOutEgp);

    return {
      closingDate: dateKey,
      paymentsCount,
      otherIncomeCount,
      expectedCashEgp,
      expectedVodafoneCashEgp,
      expectedInstapayEgp,
      expectedCardEgp,
      totalDigitalEgp,
      totalIntakeEgp,
      cashOutEgp,
      expectedDrawerCashEgp,
      includesAdminCashOut: isAdmin,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cashClosings');
    throw error;
  }
}

export async function listCashClosings(
  actor: UserAccount,
  maxItems = 50
): Promise<{ items: CashClosingRecord[]; fromCache: boolean }> {
  assertAdminOrStaff(actor);
  try {
    const constraints: QueryConstraint[] =
      actor.role === 'admin'
        ? [orderBy('createdAt', 'desc'), limit(maxItems)]
        : [where('closedBy', '==', actor.uid), limit(maxItems)];
    const snap = await getDocs(query(collection(db, 'cashClosings'), ...constraints));
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as CashClosingRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.toMillis() : Date.now();
        const tb = b.createdAt ? b.createdAt.toMillis() : Date.now();
        return tb - ta;
      });
    return {
      items,
      fromCache: snap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cashClosings');
    throw error;
  }
}

export interface CreateCashClosingInput {
  preview: DailyCashPreview;
  shiftLabel: string;
  actualDrawerCashEgp: number;
  notes: string;
}

export async function createCashClosing(
  actor: UserAccount,
  input: CreateCashClosingInput
): Promise<{ record: CashClosingRecord; queuedOffline: boolean }> {
  assertAdminOrStaff(actor);

  const shiftLabel = input.shiftLabel.trim();
  const notes = input.notes.trim();
  const actualDrawerCashEgp = roundEgp(input.actualDrawerCashEgp);

  if (
    shiftLabel.length < FINANCE_VALIDATION_LIMITS.shiftLabelMin ||
    shiftLabel.length > FINANCE_VALIDATION_LIMITS.shiftLabelMax
  ) {
    throw new Error('يرجى تحديد الوردية أو تسمية التقفيل (مثال: وردية مسائية أو اليوم كامل).');
  }
  if (!Number.isFinite(actualDrawerCashEgp) || actualDrawerCashEgp < 0 || actualDrawerCashEgp > 5000000) {
    throw new Error('يرجى إدخال الرصيد الفعلي في الدرج (رقم غير سالب).');
  }
  if (notes.length > FINANCE_VALIDATION_LIMITS.notesMax) {
    throw new Error('الملاحظات طويلة جداً.');
  }

  const varianceEgp = roundEgp(actualDrawerCashEgp - input.preview.expectedDrawerCashEgp);
  const closingRef = doc(collection(db, 'cashClosings'));

  const payload = {
    id: closingRef.id,
    closingDate: input.preview.closingDate,
    shiftLabel,
    paymentsCount: input.preview.paymentsCount,
    otherIncomeCount: input.preview.otherIncomeCount,
    expectedCashEgp: input.preview.expectedCashEgp,
    expectedVodafoneCashEgp: input.preview.expectedVodafoneCashEgp,
    expectedInstapayEgp: input.preview.expectedInstapayEgp,
    expectedCardEgp: input.preview.expectedCardEgp,
    cashOutEgp: input.preview.cashOutEgp,
    expectedDrawerCashEgp: input.preview.expectedDrawerCashEgp,
    actualDrawerCashEgp,
    varianceEgp,
    notes,
    status: 'closed' as const,
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    closedBy: actor.uid,
    closedByName: actor.fullName || actor.username,
    createdAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(closingRef, payload);

  const varianceText =
    varianceEgp === 0
      ? 'مطابق تماماً'
      : varianceEgp > 0
        ? `زيادة ${formatEGP(varianceEgp)}`
        : `عجز ${formatEGP(Math.abs(varianceEgp))}`;

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'CASH_CLOSING_CREATED',
    targetUid: closingRef.id,
    targetLabel: `${input.preview.closingDate} — ${shiftLabel}`,
    details: `تقفيل خزينة يوم ${input.preview.closingDate} (${shiftLabel}): الفعلي ${formatEGP(actualDrawerCashEgp)} مقابل المتوقع ${formatEGP(input.preview.expectedDrawerCashEgp)} (${varianceText})`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `cashClosings/${closingRef.id}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function voidCashClosing(
  actor: UserAccount,
  record: CashClosingRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إلغاء تقفيل الخزينة');
  if (record.status === 'voided') {
    throw new Error('سجل التقفيل هذا ملغي بالفعل.');
  }
  const cleanReason = reason.trim();
  if (
    cleanReason.length < FINANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > FINANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح لإلغاء التقفيل (3 أحرف على الأقل).');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'cashClosings', record.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: actor.uid,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'CASH_CLOSING_VOIDED',
    targetUid: record.id,
    targetLabel: `${record.closingDate} — ${record.shiftLabel}`,
    details: `إلغاء سجل تقفيل خزينة يوم ${record.closingDate} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `cashClosings/${record.id}`);
}

// ============================================================================
// 6. Profit & Loss Report, Month-End Checklist & Admin Summary Rebuild
// ============================================================================

export interface DailyProfitPoint {
  dateKey: string;
  revenueEgp: number;
  outflowEgp: number;
  netProfitEgp: number;
}

export interface MonthlyProfitPoint {
  monthKey: string;
  revenueEgp: number;
  expensesEgp: number;
  payrollEgp: number;
  outflowEgp: number;
  netProfitEgp: number;
}

export interface CategoryBreakdownItem {
  key: string;
  labelAr: string;
  amountEgp: number;
  count: number;
  pct: number;
}

export interface PeriodComparisonMetrics {
  prevStartDate: string;
  prevEndDate: string;
  prevGrossRevenueEgp: number;
  revenueChangePct: number | null;
  prevTotalOutflowEgp: number;
  outflowChangePct: number | null;
  prevNetProfitEgp: number;
  netProfitChangePct: number | null;
}

export interface ProfitLossReportData {
  startDate: string;
  endDate: string;
  generatedAtCairo: string;
  subscriptionRevenueEgp: number;
  otherIncomeEgp: number;
  grossRevenueEgp: number;
  expensesEgp: number;
  coachPayoutsEgp: number;
  totalOutflowEgp: number;
  netProfitEgp: number;
  profitMarginPct: number;
  voidedEgp: number;
  discountsEgp: number;
  outstandingDebtEgp: number;
  activeMembersCount: number;
  averageRevenuePerMemberEgp: number;
  comparison: PeriodComparisonMetrics;
  byMethod: Record<PaymentMethod, number>;
  expensesByCategory: CategoryBreakdownItem[];
  otherIncomeByCategory: CategoryBreakdownItem[];
  dailySeries: DailyProfitPoint[];
  monthlySeries: MonthlyProfitPoint[];
  fromCache: boolean;
}

export interface MonthEndChecklistStatus {
  monthKey: string;
  todayKey: string;
  pendingExpensesCount: number;
  payrollRunExists: boolean;
  payrollRunStatus: 'missing' | 'draft' | 'finalized';
  draftPayrollItemsCount: number;
  paidPayrollItemsCount: number;
  overdueInstallmentsCount: number;
  todayClosingsCount: number;
  readyForMonthEnd: boolean;
}

export interface RebuildSummariesResult {
  paymentsScanned: number;
  legacyOtherIncomeScanned: number;
  expensesScanned: number;
  payrollItemsScanned: number;
  legacyPayoutsScanned: number;
  subscriptionsScanned: number;
  dailyDocsUpdated: number;
  monthlyDocsUpdated: number;
  totalRevenueEgp: number;
  totalOtherIncomeEgp: number;
  totalExpensesEgp: number;
  totalCoachPayoutsEgp: number;
  totalVoidedEgp: number;
  totalDebtEgp: number;
  queuedOffline: boolean;
}

interface FinanceRollupDoc {
  periodKey: string;
  revenueEgp?: number;
  otherIncomeEgp?: number;
  expensesEgp?: number;
  expensesCashEgp?: number;
  coachPayoutsEgp?: number;
  coachPayoutsCashEgp?: number;
  cashEgp?: number;
  vodafoneCashEgp?: number;
  instapayEgp?: number;
  cardEgp?: number;
  voidedEgp?: number;
  discountsEgp?: number;
  debtsAddedEgp?: number;
  debtsCollectedEgp?: number;
}

function calcPercentChange(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

function buildPreviousDateRange(startDate: string, endDate: string): { prevStart: string; prevEnd: string } {
  const spanDays = Math.max(1, diffDaysBetweenKeys(startDate, endDate) + 1);
  const prevEnd = addDaysToDateKey(startDate, -1);
  const prevStart = addDaysToDateKey(prevEnd, -(spanDays - 1));
  return { prevStart, prevEnd };
}

export async function loadProfitLossReport(
  actor: UserAccount,
  startDate: string,
  endDate: string
): Promise<ProfitLossReportData> {
  if (!hasPermission(actor, 'reports.financial')) {
    throw new Error('لا تملك صلاحية عرض تقارير الأرباح والخسائر.');
  }

  const spanDays = Math.max(1, diffDaysBetweenKeys(startDate, endDate) + 1);
  const startMonth = startDate.slice(0, 7);
  const endMonth = endDate.slice(0, 7);
  const { prevStart, prevEnd } = buildPreviousDateRange(startDate, endDate);
  const prevStartMonth = prevStart.slice(0, 7);
  const prevEndMonth = prevEnd.slice(0, 7);

  try {
    const [
      dailySnap,
      monthlySnap,
      prevDailySnap,
      summarySnap,
      opsSummarySnap,
      expensesSnap,
      paymentsSnap,
      legacyOtherSnap,
    ] = await Promise.all([
      getDocs(
        query(
          collection(db, 'financeDaily'),
          where('periodKey', '>=', startDate),
          where('periodKey', '<=', endDate),
          orderBy('periodKey', 'asc'),
          limit(400)
        )
      ),
      getDocs(
        query(
          collection(db, 'financeMonthly'),
          where('periodKey', '>=', startMonth),
          where('periodKey', '<=', endMonth),
          orderBy('periodKey', 'asc'),
          limit(60)
        )
      ),
      spanDays <= 380
        ? getDocs(
            query(
              collection(db, 'financeDaily'),
              where('periodKey', '>=', prevStart),
              where('periodKey', '<=', prevEnd),
              limit(400)
            )
          )
        : getDocs(
            query(
              collection(db, 'financeMonthly'),
              where('periodKey', '>=', prevStartMonth),
              where('periodKey', '<=', prevEndMonth),
              limit(60)
            )
          ),
      getDoc(doc(db, 'summary', 'finance')),
      getDoc(doc(db, 'summary', 'operations')),
      getDocs(
        query(
          collection(db, 'expenses'),
          where('expenseDate', '>=', startDate),
          where('expenseDate', '<=', endDate),
          limit(500)
        )
      ),
      getDocs(
        query(
          collection(db, 'payments'),
          where('paymentDate', '>=', startDate),
          where('paymentDate', '<=', endDate),
          limit(500)
        )
      ),
      getDocs(
        query(
          collection(db, 'otherIncome'),
          where('incomeDate', '>=', startDate),
          where('incomeDate', '<=', endDate),
          limit(300)
        )
      ),
    ]);

    const dailySeries: DailyProfitPoint[] = [];
    const monthlySeries: MonthlyProfitPoint[] = [];

    monthlySnap.docs.forEach((d) => {
      const row = d.data() as FinanceRollupDoc;
      const rev = Math.max(0, row.revenueEgp ?? 0);
      const exp = Math.max(0, row.expensesEgp ?? 0);
      const pay = Math.max(0, row.coachPayoutsEgp ?? 0);
      const outflow = roundEgp(exp + pay);
      monthlySeries.push({
        monthKey: row.periodKey,
        revenueEgp: roundEgp(rev),
        expensesEgp: roundEgp(exp),
        payrollEgp: roundEgp(pay),
        outflowEgp: outflow,
        netProfitEgp: roundEgp(rev - outflow),
      });
    });

    dailySnap.docs.forEach((d) => {
      const row = d.data() as FinanceRollupDoc;
      const rev = Math.max(0, row.revenueEgp ?? 0);
      const exp = Math.max(0, row.expensesEgp ?? 0);
      const pay = Math.max(0, row.coachPayoutsEgp ?? 0);
      const outflow = roundEgp(exp + pay);
      dailySeries.push({
        dateKey: row.periodKey,
        revenueEgp: roundEgp(rev),
        outflowEgp: outflow,
        netProfitEgp: roundEgp(rev - outflow),
      });
    });

    // Use daily rollups when bounded cleanly; fall back to monthly rollups for multi-year custom spans
    const sourceRows: FinanceRollupDoc[] =
      spanDays > 380 || dailySnap.docs.length >= 400
        ? monthlySnap.docs.map((d) => d.data() as FinanceRollupDoc)
        : dailySnap.docs.map((d) => d.data() as FinanceRollupDoc);

    let grossRevenueEgp = 0;
    let otherIncomeEgp = 0;
    let expensesEgp = 0;
    let coachPayoutsEgp = 0;
    let voidedEgp = 0;
    let discountsEgp = 0;
    const byMethod: Record<PaymentMethod, number> = {
      cash: 0,
      vodafone_cash: 0,
      instapay: 0,
      card: 0,
    };

    sourceRows.forEach((row) => {
      grossRevenueEgp += Math.max(0, row.revenueEgp ?? 0);
      otherIncomeEgp += Math.max(0, row.otherIncomeEgp ?? 0);
      expensesEgp += Math.max(0, row.expensesEgp ?? 0);
      coachPayoutsEgp += Math.max(0, row.coachPayoutsEgp ?? 0);
      voidedEgp += Math.max(0, row.voidedEgp ?? 0);
      discountsEgp += Math.max(0, row.discountsEgp ?? 0);
      byMethod.cash += Math.max(0, row.cashEgp ?? 0);
      byMethod.vodafone_cash += Math.max(0, row.vodafoneCashEgp ?? 0);
      byMethod.instapay += Math.max(0, row.instapayEgp ?? 0);
      byMethod.card += Math.max(0, row.cardEgp ?? 0);
    });

    grossRevenueEgp = roundEgp(grossRevenueEgp);
    otherIncomeEgp = roundEgp(otherIncomeEgp);
    const subscriptionRevenueEgp = roundEgp(Math.max(0, grossRevenueEgp - otherIncomeEgp));
    expensesEgp = roundEgp(expensesEgp);
    coachPayoutsEgp = roundEgp(coachPayoutsEgp);
    const totalOutflowEgp = roundEgp(expensesEgp + coachPayoutsEgp);
    const netProfitEgp = roundEgp(grossRevenueEgp - totalOutflowEgp);
    const profitMarginPct =
      grossRevenueEgp > 0 ? Math.round((netProfitEgp / grossRevenueEgp) * 1000) / 10 : 0;

    // Previous period aggregation for % change comparison
    let prevGrossRevenueEgp = 0;
    let prevTotalOutflowEgp = 0;
    prevDailySnap.docs.forEach((d) => {
      const row = d.data() as FinanceRollupDoc;
      prevGrossRevenueEgp += Math.max(0, row.revenueEgp ?? 0);
      prevTotalOutflowEgp += Math.max(0, row.expensesEgp ?? 0) + Math.max(0, row.coachPayoutsEgp ?? 0);
    });
    prevGrossRevenueEgp = roundEgp(prevGrossRevenueEgp);
    prevTotalOutflowEgp = roundEgp(prevTotalOutflowEgp);
    const prevNetProfitEgp = roundEgp(prevGrossRevenueEgp - prevTotalOutflowEgp);

    const comparison: PeriodComparisonMetrics = {
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      prevGrossRevenueEgp,
      revenueChangePct: calcPercentChange(grossRevenueEgp, prevGrossRevenueEgp),
      prevTotalOutflowEgp,
      outflowChangePct: calcPercentChange(totalOutflowEgp, prevTotalOutflowEgp),
      prevNetProfitEgp,
      netProfitChangePct: calcPercentChange(netProfitEgp, prevNetProfitEgp),
    };

    // Expense category breakdown
    const expCatMap = new Map<string, { labelAr: string; amount: number; count: number }>();
    expensesSnap.docs.forEach((d) => {
      const e = d.data() as ExpenseRecord;
      if (e.status !== 'completed') return;
      const key = e.category || 'other';
      const fallbackLabel =
        (EXPENSE_CATEGORY_LABELS_AR as Record<string, string>)[key] || key;
      const cur = expCatMap.get(key) ?? {
        labelAr: e.categoryName || fallbackLabel,
        amount: 0,
        count: 0,
      };
      cur.amount = Math.round(cur.amount + e.amountEgp);
      cur.count += 1;
      expCatMap.set(key, cur);
    });

    const expTotalForPct = Array.from(expCatMap.values()).reduce((s, v) => s + v.amount, 0);
    const expensesByCategory: CategoryBreakdownItem[] = Array.from(expCatMap.entries())
      .map(([cat, v]) => ({
        key: cat,
        labelAr: v.labelAr,
        amountEgp: v.amount,
        count: v.count,
        pct: expTotalForPct > 0 ? Math.round((v.amount / expTotalForPct) * 100) : 0,
      }))
      .sort((a, b) => b.amountEgp - a.amountEgp);

    // Other income category breakdown (merges unified /payments kind=='other' + legacy /otherIncome)
    const incCatMap = new Map<string, { labelAr: string; amount: number; count: number }>();
    paymentsSnap.docs.forEach((d) => {
      const p = d.data() as PaymentRecord;
      if (p.status !== 'completed' || p.kind !== 'other' || p.amountEgp <= 0) return;
      const key = p.categoryId || p.categoryName || 'other';
      const labelAr = p.categoryName || 'إيرادات أخرى';
      const cur = incCatMap.get(key) ?? { labelAr, amount: 0, count: 0 };
      cur.amount = roundEgp(cur.amount + p.amountEgp);
      cur.count += 1;
      incCatMap.set(key, cur);
    });
    legacyOtherSnap.docs.forEach((d) => {
      const inc = d.data() as OtherIncomeRecord;
      if (inc.status !== 'completed') return;
      const key = `legacy_${inc.category}`;
      const cur = incCatMap.get(key) ?? {
        labelAr: OTHER_INCOME_CATEGORY_LABELS_AR[inc.category] || 'إيرادات أخرى',
        amount: 0,
        count: 0,
      };
      cur.amount = roundEgp(cur.amount + inc.amountEgp);
      cur.count += 1;
      incCatMap.set(key, cur);
    });

    const incTotalForPct = Array.from(incCatMap.values()).reduce((s, v) => s + v.amount, 0);
    const otherIncomeByCategory: CategoryBreakdownItem[] = Array.from(incCatMap.entries())
      .map(([cat, v]) => ({
        key: cat,
        labelAr: v.labelAr,
        amountEgp: v.amount,
        count: v.count,
        pct: incTotalForPct > 0 ? Math.round((v.amount / incTotalForPct) * 100) : 0,
      }))
      .sort((a, b) => b.amountEgp - a.amountEgp);

    const summaryData = summarySnap.exists()
      ? (summarySnap.data() as { totalDebtEgp?: number })
      : null;
    const outstandingDebtEgp = roundEgp(Math.max(0, summaryData?.totalDebtEgp ?? 0));

    const opsData = opsSummarySnap.exists()
      ? (opsSummarySnap.data() as { activeMembers?: number; expiringMembers?: number })
      : null;
    const activeMembersCount = Math.max(
      0,
      Math.round((opsData?.activeMembers ?? 0) + (opsData?.expiringMembers ?? 0))
    );
    const averageRevenuePerMemberEgp =
      activeMembersCount > 0 ? roundEgp(grossRevenueEgp / activeMembersCount) : 0;

    const generatedAtCairo = new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

    return {
      startDate,
      endDate,
      generatedAtCairo,
      subscriptionRevenueEgp,
      otherIncomeEgp,
      grossRevenueEgp,
      expensesEgp,
      coachPayoutsEgp,
      totalOutflowEgp,
      netProfitEgp,
      profitMarginPct,
      voidedEgp: roundEgp(voidedEgp),
      discountsEgp: roundEgp(discountsEgp),
      outstandingDebtEgp,
      activeMembersCount,
      averageRevenuePerMemberEgp,
      comparison,
      byMethod: {
        cash: roundEgp(byMethod.cash),
        vodafone_cash: roundEgp(byMethod.vodafone_cash),
        instapay: roundEgp(byMethod.instapay),
        card: roundEgp(byMethod.card),
      },
      expensesByCategory,
      otherIncomeByCategory,
      dailySeries,
      monthlySeries,
      fromCache: dailySnap.metadata.fromCache || monthlySnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'financeDaily');
    throw error;
  }
}

export async function loadMonthEndChecklistAdminOnly(
  actor: UserAccount,
  monthKey: string = getCurrentCairoMonthKey()
): Promise<MonthEndChecklistStatus> {
  assertAdminOnly(actor, 'قائمة مراجعة إغلاق الشهر');
  const todayKey = getCairoTodayKey();

  try {
    const [pendingExpSnap, runSnap, payrollItemsSnap, installmentsSnap, closingsSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'expenses'), where('status', '==', 'pending'), limit(100))),
        getDoc(doc(db, 'payrollRuns', monthKey)),
        getDocs(query(collection(db, 'payrollItems'), where('monthKey', '==', monthKey), limit(200))),
        getDocs(
          query(
            collection(db, 'installments'),
            where('status', 'in', ['pending', 'partial']),
            limit(300)
          )
        ),
        getDocs(query(collection(db, 'cashClosings'), where('closingDate', '==', todayKey), limit(50))),
      ]);

    const pendingExpensesCount = pendingExpSnap.size;
    const runData = runSnap.exists() ? (runSnap.data() as PayrollRun) : null;
    const payrollRunExists = Boolean(runData);
    const payrollRunStatus: MonthEndChecklistStatus['payrollRunStatus'] = runData
      ? runData.status
      : 'missing';

    let draftPayrollItemsCount = 0;
    let paidPayrollItemsCount = 0;
    payrollItemsSnap.docs.forEach((d) => {
      const item = d.data() as PayrollItem;
      if (item.status === 'draft') draftPayrollItemsCount += 1;
      else if (item.status === 'paid') paidPayrollItemsCount += 1;
    });

    let overdueInstallmentsCount = 0;
    installmentsSnap.docs.forEach((d) => {
      const inst = d.data() as InstallmentRecord;
      if (inst.dueDate && inst.dueDate < todayKey && inst.amountEgp > inst.paidAmountEgp) {
        overdueInstallmentsCount += 1;
      }
    });

    let todayClosingsCount = 0;
    closingsSnap.docs.forEach((d) => {
      const c = d.data() as CashClosingRecord;
      if (c.status === 'closed') todayClosingsCount += 1;
    });

    const readyForMonthEnd =
      pendingExpensesCount === 0 &&
      payrollRunExists &&
      draftPayrollItemsCount === 0 &&
      todayClosingsCount > 0;

    return {
      monthKey,
      todayKey,
      pendingExpensesCount,
      payrollRunExists,
      payrollRunStatus,
      draftPayrollItemsCount,
      paidPayrollItemsCount,
      overdueInstallmentsCount,
      todayClosingsCount,
      readyForMonthEnd,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'expenses');
    throw error;
  }
}

interface RebuiltBucket {
  periodKey: string;
  revenueEgp: number;
  otherIncomeEgp: number;
  expensesEgp: number;
  expensesCashEgp: number;
  coachPayoutsEgp: number;
  coachPayoutsCashEgp: number;
  cashEgp: number;
  vodafoneCashEgp: number;
  instapayEgp: number;
  cardEgp: number;
  voidedEgp: number;
  discountsEgp: number;
  debtsAddedEgp: number;
  debtsCollectedEgp: number;
}

function emptyRollupBucket(periodKey: string): RebuiltBucket {
  return {
    periodKey,
    revenueEgp: 0,
    otherIncomeEgp: 0,
    expensesEgp: 0,
    expensesCashEgp: 0,
    coachPayoutsEgp: 0,
    coachPayoutsCashEgp: 0,
    cashEgp: 0,
    vodafoneCashEgp: 0,
    instapayEgp: 0,
    cardEgp: 0,
    voidedEgp: 0,
    discountsEgp: 0,
    debtsAddedEgp: 0,
    debtsCollectedEgp: 0,
  };
}

function getOrCreateBucket(map: Map<string, RebuiltBucket>, key: string): RebuiltBucket {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = emptyRollupBucket(key);
    map.set(key, bucket);
  }
  return bucket;
}

async function fetchBoundedCollection<T>(colName: string, maxTotal = 5000): Promise<T[]> {
  const results: T[] = [];
  let cursor: DocumentSnapshot | null = null;
  while (results.length < maxTotal) {
    const pageConstraints: QueryConstraint[] = cursor
      ? [startAfter(cursor), limit(500)]
      : [limit(500)];
    const snap = await getDocs(query(collection(db, colName), ...pageConstraints));
    snap.docs.forEach((d) => {
      results.push({ ...(d.data() as Record<string, unknown>), id: d.id } as T);
    });
    if (snap.docs.length < 500) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return results;
}

/**
 * Strictly Admin-only full rebuild of pre-aggregated financial summaries
 * (/summary/finance, /financeDaily/*, /financeMonthly/*) from canonical source records.
 * Chunks atomic writes (<= 400 ops/batch) and logs FINANCE_SUMMARIES_REBUILT to /auditLogs.
 */
export async function rebuildFinanceSummariesAdminOnly(
  actor: UserAccount,
  onProgress?: (stepLabel: string, pct: number) => void
): Promise<RebuildSummariesResult> {
  assertAdminOnly(actor, 'إعادة بناء الملخصات المالية');
  const todayKey = getCairoTodayKey();

  try {
    onProgress?.('جاري قراءة سجلات المدفوعات والمصروفات والرواتب...', 15);
    const [
      payments,
      legacyOtherIncome,
      expenses,
      payrollItems,
      legacyPayouts,
      subscriptions,
      compensations,
      existingDailySnap,
      existingMonthlySnap,
    ] = await Promise.all([
      fetchBoundedCollection<PaymentRecord>('payments'),
      fetchBoundedCollection<OtherIncomeRecord>('otherIncome'),
      fetchBoundedCollection<ExpenseRecord>('expenses'),
      fetchBoundedCollection<PayrollItem>('payrollItems'),
      fetchBoundedCollection<CoachPayoutRecord>('coachPayouts'),
      fetchBoundedCollection<MemberSubscriptionRecord>('subscriptions'),
      fetchBoundedCollection<CoachCompensation>('coachCompensation', 500),
      getDocs(query(collection(db, 'financeDaily'), limit(2500))),
      getDocs(query(collection(db, 'financeMonthly'), limit(500))),
    ]);

    onProgress?.('جاري تجميع الأرقام اليومية والشهرية بدقة...', 45);

    const dailyMap = new Map<string, RebuiltBucket>();
    const monthlyMap = new Map<string, RebuiltBucket>();

    let totalRevenueEgp = 0;
    let totalOtherIncomeEgp = 0;
    let totalExpensesEgp = 0;
    let totalCoachPayoutsEgp = 0;
    let totalVoidedEgp = 0;
    let totalDebtEgp = 0;
    let totalCoachPayrollEgp = 0;

    // 1. Canonical /payments ledger
    for (const p of payments) {
      if (p.kind === 'reversal' || p.amountEgp < 0) {
        // Reversal entries represent voided original payments whose voidedEgp is tallied below.
        continue;
      }
      const amt = Math.max(0, roundEgp(p.amountEgp));
      const dateKey = DATE_KEY_REGEX.test(p.paymentDate) ? p.paymentDate : todayKey;
      const monthKey = dateKey.slice(0, 7);
      const dBucket = getOrCreateBucket(dailyMap, dateKey);
      const mBucket = getOrCreateBucket(monthlyMap, monthKey);

      if (p.status === 'voided') {
        dBucket.voidedEgp += amt;
        mBucket.voidedEgp += amt;
        totalVoidedEgp += amt;
        continue;
      }

      if (p.status !== 'completed' || amt <= 0) continue;

      const methodKey = VALID_METHODS.has(p.method) ? p.method : 'cash';
      const methodField = financeFieldForMethod(methodKey);

      dBucket.revenueEgp += amt;
      mBucket.revenueEgp += amt;
      dBucket[methodField] += amt;
      mBucket[methodField] += amt;
      totalRevenueEgp += amt;

      if (p.kind === 'other') {
        dBucket.otherIncomeEgp += amt;
        mBucket.otherIncomeEgp += amt;
        totalOtherIncomeEgp += amt;
      }

      if (
        p.notes?.includes('سداد متبقي') ||
        p.notes?.includes('قسط') ||
        p.notes?.includes('سداد قسط')
      ) {
        dBucket.debtsCollectedEgp += amt;
        mBucket.debtsCollectedEgp += amt;
      }
    }

    // 2. Legacy Phase 2 /otherIncome ledger
    for (const inc of legacyOtherIncome) {
      const amt = Math.max(0, roundEgp(inc.amountEgp));
      const dateKey = DATE_KEY_REGEX.test(inc.incomeDate) ? inc.incomeDate : todayKey;
      const monthKey = dateKey.slice(0, 7);
      const dBucket = getOrCreateBucket(dailyMap, dateKey);
      const mBucket = getOrCreateBucket(monthlyMap, monthKey);

      if (inc.status === 'voided') {
        dBucket.voidedEgp += amt;
        mBucket.voidedEgp += amt;
        totalVoidedEgp += amt;
        continue;
      }
      if (inc.status !== 'completed' || amt <= 0) continue;

      const methodKey = VALID_METHODS.has(inc.method) ? inc.method : 'cash';
      const methodField = financeFieldForMethod(methodKey);

      dBucket.revenueEgp += amt;
      mBucket.revenueEgp += amt;
      dBucket.otherIncomeEgp += amt;
      mBucket.otherIncomeEgp += amt;
      dBucket[methodField] += amt;
      mBucket[methodField] += amt;
      totalRevenueEgp += amt;
      totalOtherIncomeEgp += amt;
    }

    // 3. /expenses ledger (ONLY approved/completed expenses affect P&L)
    for (const exp of expenses) {
      if (exp.status !== 'completed') continue;
      const amt = Math.max(0, roundEgp(exp.amountEgp));
      if (amt <= 0) continue;
      const dateKey = DATE_KEY_REGEX.test(exp.expenseDate) ? exp.expenseDate : todayKey;
      const monthKey = dateKey.slice(0, 7);
      const dBucket = getOrCreateBucket(dailyMap, dateKey);
      const mBucket = getOrCreateBucket(monthlyMap, monthKey);

      dBucket.expensesEgp += amt;
      mBucket.expensesEgp += amt;
      totalExpensesEgp += amt;

      if (exp.method === 'cash') {
        dBucket.expensesCashEgp += amt;
        mBucket.expensesCashEgp += amt;
      }
    }

    // 4a. Phase 3 /payrollItems (ONLY paid items)
    for (const item of payrollItems) {
      if (item.status !== 'paid') continue;
      const amt = Math.max(0, roundEgp(item.netAmountEgp));
      if (amt <= 0) continue;
      const dateKey = DATE_KEY_REGEX.test(item.paidDate)
        ? item.paidDate
        : MONTH_KEY_REGEX.test(item.monthKey)
          ? `${item.monthKey}-01`
          : todayKey;
      const monthKey = dateKey.slice(0, 7);
      const dBucket = getOrCreateBucket(dailyMap, dateKey);
      const mBucket = getOrCreateBucket(monthlyMap, monthKey);

      dBucket.coachPayoutsEgp += amt;
      mBucket.coachPayoutsEgp += amt;
      totalCoachPayoutsEgp += amt;

      if (item.paymentMethod === 'cash') {
        dBucket.coachPayoutsCashEgp += amt;
        mBucket.coachPayoutsCashEgp += amt;
      }
    }

    // 4b. Legacy Phase 2 /coachPayouts (ONLY paid items)
    for (const pay of legacyPayouts) {
      if (pay.status !== 'paid') continue;
      const amt = Math.max(0, roundEgp(pay.netAmountEgp));
      if (amt <= 0) continue;
      const dateKey = DATE_KEY_REGEX.test(pay.payoutDate)
        ? pay.payoutDate
        : MONTH_KEY_REGEX.test(pay.monthKey)
          ? `${pay.monthKey}-01`
          : todayKey;
      const monthKey = dateKey.slice(0, 7);
      const dBucket = getOrCreateBucket(dailyMap, dateKey);
      const mBucket = getOrCreateBucket(monthlyMap, monthKey);

      dBucket.coachPayoutsEgp += amt;
      mBucket.coachPayoutsEgp += amt;
      totalCoachPayoutsEgp += amt;

      if (pay.method === 'cash') {
        dBucket.coachPayoutsCashEgp += amt;
        mBucket.coachPayoutsCashEgp += amt;
      }
    }

    // 5. /subscriptions (discounts, outstanding debt)
    for (const sub of subscriptions) {
      if (sub.status === 'cancelled') continue;
      const rem = Math.max(0, roundEgp(sub.remainingAmountEgp));
      const disc = Math.max(0, roundEgp(sub.discountAmountEgp));
      totalDebtEgp += rem;

      const dateKey = DATE_KEY_REGEX.test(sub.startDate) ? sub.startDate : todayKey;
      const monthKey = dateKey.slice(0, 7);
      if (disc > 0 || rem > 0) {
        const dBucket = getOrCreateBucket(dailyMap, dateKey);
        const mBucket = getOrCreateBucket(monthlyMap, monthKey);
        dBucket.discountsEgp += disc;
        mBucket.discountsEgp += disc;
        dBucket.debtsAddedEgp += rem;
        mBucket.debtsAddedEgp += rem;
      }
    }

    // 6. Coach baseline fixed payroll snapshot
    for (const comp of compensations) {
      if (comp.salaryType === 'fixed') {
        totalCoachPayrollEgp += Math.max(0, roundEgp(comp.amountEgp));
      } else if (comp.salaryType === 'mixed') {
        totalCoachPayrollEgp += Math.max(0, roundEgp(comp.baseSalaryEgp ?? 0));
      }
    }

    // Ensure stale daily/monthly docs that now have 0 activity get reset cleanly (delete is disallowed)
    existingDailySnap.docs.forEach((d) => {
      if (DATE_KEY_REGEX.test(d.id) && !dailyMap.has(d.id)) {
        dailyMap.set(d.id, emptyRollupBucket(d.id));
      }
    });
    existingMonthlySnap.docs.forEach((d) => {
      if (MONTH_KEY_REGEX.test(d.id) && !monthlyMap.has(d.id)) {
        monthlyMap.set(d.id, emptyRollupBucket(d.id));
      }
    });

    type WriteTask = { path: 'summary/finance' | 'financeDaily' | 'financeMonthly'; id: string; data: Record<string, unknown> };
    const tasks: WriteTask[] = [
      {
        path: 'summary/finance',
        id: 'finance',
        data: {
          totalRevenueEgp: roundEgp(totalRevenueEgp),
          totalOtherIncomeEgp: roundEgp(totalOtherIncomeEgp),
          totalExpensesEgp: roundEgp(totalExpensesEgp),
          totalCoachPayoutsEgp: roundEgp(totalCoachPayoutsEgp),
          totalVoidedEgp: roundEgp(totalVoidedEgp),
          totalDebtEgp: roundEgp(totalDebtEgp),
          totalCoachPayrollEgp: roundEgp(totalCoachPayrollEgp),
        },
      },
    ];

    for (const [dateKey, b] of dailyMap.entries()) {
      if (!DATE_KEY_REGEX.test(dateKey)) continue;
      tasks.push({ path: 'financeDaily', id: dateKey, data: { ...b } });
    }
    for (const [monthKey, b] of monthlyMap.entries()) {
      if (!MONTH_KEY_REGEX.test(monthKey)) continue;
      tasks.push({ path: 'financeMonthly', id: monthKey, data: { ...b } });
    }

    const chunkSize = 380;
    const totalChunks = Math.max(1, Math.ceil(tasks.length / chunkSize));
    let anyQueuedOffline = false;

    for (let i = 0; i < totalChunks; i++) {
      const slice = tasks.slice(i * chunkSize, (i + 1) * chunkSize);
      const pct = Math.min(95, 55 + Math.round(((i + 1) / totalChunks) * 40));
      onProgress?.(`جاري حفظ الملخصات المالية (دفعة ${i + 1} من ${totalChunks})...`, pct);

      const batch = writeBatch(db);
      const now = serverTimestamp();

      for (const task of slice) {
        if (task.path === 'summary/finance') {
          batch.set(doc(db, 'summary', 'finance'), { ...task.data, updatedAt: now });
        } else {
          batch.set(doc(db, task.path, task.id), { ...task.data, updatedAt: now });
        }
      }

      if (i === totalChunks - 1) {
        batch.set(doc(collection(db, 'auditLogs')), {
          actorUid: actor.uid,
          actorName: actor.fullName || actor.username,
          actorRole: 'admin',
          action: 'FINANCE_SUMMARIES_REBUILT',
          targetUid: 'finance',
          targetLabel: 'summary/finance & rollups',
          details: `إعادة بناء الملخصات المالية من السجلات المصدرية (${payments.length} دفعة، ${expenses.length} مصروف، ${payrollItems.length + legacyPayouts.length} راتب) -> إجمالي الإيراد ${formatEGP(totalRevenueEgp)}، المصروفات ${formatEGP(totalExpensesEgp)}، الرواتب ${formatEGP(totalCoachPayoutsEgp)}.`,
          createdAt: now,
        });
      }

      const { queuedOffline } = await commitBatchWithSyncState(
        batch,
        OperationType.WRITE,
        'summary/finance'
      );
      if (queuedOffline) anyQueuedOffline = true;
    }

    onProgress?.('اكتملت إعادة بناء الملخصات المالية بنجاح.', 100);

    return {
      paymentsScanned: payments.length,
      legacyOtherIncomeScanned: legacyOtherIncome.length,
      expensesScanned: expenses.length,
      payrollItemsScanned: payrollItems.length,
      legacyPayoutsScanned: legacyPayouts.length,
      subscriptionsScanned: subscriptions.length,
      dailyDocsUpdated: dailyMap.size,
      monthlyDocsUpdated: monthlyMap.size,
      totalRevenueEgp: roundEgp(totalRevenueEgp),
      totalOtherIncomeEgp: roundEgp(totalOtherIncomeEgp),
      totalExpensesEgp: roundEgp(totalExpensesEgp),
      totalCoachPayoutsEgp: roundEgp(totalCoachPayoutsEgp),
      totalVoidedEgp: roundEgp(totalVoidedEgp),
      totalDebtEgp: roundEgp(totalDebtEgp),
      queuedOffline: anyQueuedOffline,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'summary/finance');
    throw error;
  }
}

