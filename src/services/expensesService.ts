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
  EXPENSE_CATEGORY_LABELS_AR,
  FINANCE_VALIDATION_LIMITS,
  PAYMENT_METHOD_LABELS_AR,
  type ExpenseRecord,
  type ManagedExpenseCategory,
  type PaymentMethod,
} from '../types/gym';
import {
  formatEGP,
  getCairoTodayKey,
  normalizeSearchText,
} from '../utils/validation';
import {
  getFinanceSettings,
  listExpenseCategories,
} from './financeConfigService';

const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const MONTH_KEY_REGEX = /^[0-9]{4}-[0-9]{2}$/;
const VALID_METHODS = new Set<PaymentMethod>(['cash', 'vodafone_cash', 'instapay', 'card']);
const DATA_URL_PHOTO_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function assertAdminOrStaff(actor: UserAccount): void {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('إدارة المصروفات متاحة لمدير النظام وموظف الاستقبال فقط.');
  }
}

function assertAdminOnly(actor: UserAccount, actionLabel: string): void {
  if (actor.role !== 'admin') {
    throw new Error(`صلاحية ${actionLabel} مقتصرة على مدير النظام فقط.`);
  }
}

function timestampToMs(ts: ExpenseRecord['createdAt']): number {
  if (!ts) return Date.now();
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  return 0;
}

export function resolveExpenseCategoryLabel(expense: Pick<ExpenseRecord, 'category' | 'categoryName'>): string {
  if (expense.categoryName && expense.categoryName.trim()) {
    return expense.categoryName.trim();
  }
  const legacyMap = EXPENSE_CATEGORY_LABELS_AR as Record<string, string>;
  return legacyMap[expense.category] || expense.category || 'مصروفات أخرى';
}

// ============================================================================
// 1. List Expenses (Admin: Full Paginated/Filtered; Staff: Own Expenses ONLY)
// ============================================================================

export interface ManagedExpenseFilters {
  category?: string; // 'all' or category code
  method?: 'all' | PaymentMethod;
  status?: 'all' | 'completed' | 'pending' | 'voided';
  dateFrom?: string;
  dateTo?: string;
  recordedBy?: string; // Admin-only filter
  search?: string;
  pageSize?: number;
  cursor?: DocumentSnapshot | null;
}

export interface PaginatedManagedExpensesResult {
  items: ExpenseRecord[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
}

function matchesExpenseFilters(item: ExpenseRecord, options: ManagedExpenseFilters, searchNorm: string): boolean {
  if (options.category && options.category !== 'all') {
    if (item.category !== options.category && item.categoryId !== options.category) {
      return false;
    }
  }
  if (options.method && options.method !== 'all' && item.method !== options.method) {
    return false;
  }
  if (options.status && options.status !== 'all' && item.status !== options.status) {
    return false;
  }
  if (options.dateFrom && item.expenseDate < options.dateFrom) {
    return false;
  }
  if (options.dateTo && item.expenseDate > options.dateTo) {
    return false;
  }
  if (options.recordedBy && options.recordedBy !== 'all' && item.createdBy !== options.recordedBy) {
    return false;
  }
  if (searchNorm) {
    const catLabel = normalizeSearchText(resolveExpenseCategoryLabel(item));
    const haystack = `${item.titleLower} ${normalizeSearchText(item.vendorName)} ${item.invoiceRef.toLowerCase()} ${catLabel} ${normalizeSearchText(item.createdByName)}`;
    if (!haystack.includes(searchNorm)) return false;
  }
  return true;
}

export async function listManagedExpenses(
  actor: UserAccount,
  options: ManagedExpenseFilters = {}
): Promise<PaginatedManagedExpensesResult> {
  assertAdminOrStaff(actor);
  const pageSize = options.pageSize ?? 25;
  const searchNorm = normalizeSearchText(options.search ?? '');

  try {
    // Staff strictly queries ONLY their own expenses (single-field where, zero composite index)
    if (actor.role === 'staff') {
      const snap = await getDocs(
        query(
          collection(db, 'expenses'),
          where('createdBy', '==', actor.uid),
          limit(250)
        )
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
        .filter((item) => matchesExpenseFilters(item, options, searchNorm))
        .sort((a, b) => {
          const dateCmp = b.expenseDate.localeCompare(a.expenseDate);
          if (dateCmp !== 0) return dateCmp;
          return timestampToMs(b.createdAt) - timestampToMs(a.createdAt);
        });

      return {
        items,
        lastDoc: null,
        hasMore: false,
        fromCache: snap.metadata.fromCache,
        hasPendingWrites,
      };
    }

    // Admin path
    const hasFilters =
      Boolean(searchNorm) ||
      Boolean(options.category && options.category !== 'all') ||
      Boolean(options.method && options.method !== 'all') ||
      Boolean(options.status && options.status !== 'all') ||
      Boolean(options.dateFrom) ||
      Boolean(options.dateTo) ||
      Boolean(options.recordedBy && options.recordedBy !== 'all');

    if (hasFilters) {
      const snap = await getDocs(
        query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(350))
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
        .filter((item) => matchesExpenseFilters(item, options, searchNorm));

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

export async function listPendingExpenses(
  admin: UserAccount
): Promise<{ items: ExpenseRecord[]; fromCache: boolean }> {
  assertAdminOnly(admin, 'عرض المصروفات المعلقة');
  try {
    const snap = await getDocs(
      query(collection(db, 'expenses'), where('status', '==', 'pending'), limit(150))
    );
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as ExpenseRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => {
        const dateCmp = a.expenseDate.localeCompare(b.expenseDate);
        if (dateCmp !== 0) return dateCmp;
        return timestampToMs(b.createdAt) - timestampToMs(a.createdAt);
      });
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'expenses');
    throw error;
  }
}

// ============================================================================
// 2. Record Managed Expense (Admin direct; Staff auto-completed <= limit, pending > limit)
// ============================================================================

export interface RecordManagedExpenseInput {
  title: string;
  categoryCode: string;
  categoryId?: string;
  categoryName: string;
  vendorName: string;
  invoiceRef: string;
  amountEgp: number; // Strict integer EGP
  method: PaymentMethod;
  expenseDate: string; // YYYY-MM-DD
  notes: string;
  receiptPhotoUrl?: string;
}

export async function recordManagedExpense(
  actor: UserAccount,
  input: RecordManagedExpenseInput
): Promise<{
  record: ExpenseRecord;
  pendingApproval: boolean;
  staffLimitEgp: number;
  queuedOffline: boolean;
}> {
  assertAdminOrStaff(actor);

  const title = input.title.trim();
  const titleLower = normalizeSearchText(title).slice(0, 140);
  const category = input.categoryCode.trim().toLowerCase().slice(0, 40) || 'other';
  const categoryId = (input.categoryId ?? '').trim().slice(0, 128);
  const categoryName = input.categoryName.trim().slice(0, 80) || resolveExpenseCategoryLabel({ category });
  const vendorName = input.vendorName.trim();
  const invoiceRef = input.invoiceRef.trim();
  const notes = input.notes.trim();
  const receiptPhotoUrl = (input.receiptPhotoUrl ?? '').trim();
  const amountEgp = Number(input.amountEgp);
  const expenseDate = input.expenseDate.trim() || getCairoTodayKey();

  if (
    title.length < FINANCE_VALIDATION_LIMITS.titleMin ||
    title.length > FINANCE_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('يرجى إدخال بيان واضح للمصروف (من 2 إلى 120 حرفاً).');
  }
  if (category.length < 2 || category.length > 40) {
    throw new Error('تصنيف المصروف غير صالح.');
  }
  if (vendorName.length > FINANCE_VALIDATION_LIMITS.customerOrVendorMax) {
    throw new Error('اسم المورّد أو الجهة طويل جداً (الحد الأقصى 100 حرف).');
  }
  if (invoiceRef.length > FINANCE_VALIDATION_LIMITS.invoiceRefMax) {
    throw new Error('رقم الفاتورة أو المرجع طويل جداً (الحد الأقصى 60 حرفاً).');
  }
  if (
    !Number.isInteger(amountEgp) ||
    amountEgp <= 0 ||
    amountEgp > FINANCE_VALIDATION_LIMITS.maxExpenseAmountEgp
  ) {
    throw new Error('مبلغ المصروف يجب أن يكون عدداً صحيحاً موجباً بالجنيه المصري (بدون كسور).');
  }
  if (!VALID_METHODS.has(input.method)) {
    throw new Error('طريقة الدفع غير صالحة.');
  }
  if (!DATE_KEY_REGEX.test(expenseDate)) {
    throw new Error('تاريخ المصروف غير صالح (YYYY-MM-DD).');
  }
  if (notes.length > FINANCE_VALIDATION_LIMITS.notesMax) {
    throw new Error('الملاحظات طويلة جداً (الحد الأقصى 400 حرف).');
  }
  if (receiptPhotoUrl) {
    if (receiptPhotoUrl.length > 45050 || !DATA_URL_PHOTO_REGEX.test(receiptPhotoUrl)) {
      throw new Error('صورة الفاتورة غير صالحة أو تتجاوز الحد المسموح.');
    }
  }

  const finSettings = await getFinanceSettings();
  const staffLimitEgp = finSettings.staffExpenseLimitEgp;
  const requiresApproval = actor.role === 'staff' && amountEgp > staffLimitEgp;
  const status: ExpenseRecord['status'] = requiresApproval ? 'pending' : 'completed';

  const expenseRef = doc(collection(db, 'expenses'));
  const monthKey = expenseDate.slice(0, 7);

  const payload = {
    id: expenseRef.id,
    title,
    titleLower,
    category,
    categoryId,
    categoryName,
    vendorName,
    invoiceRef,
    amountEgp,
    method: input.method,
    expenseDate,
    notes,
    receiptPhotoUrl,
    status,
    approvedAt: status === 'completed' ? serverTimestamp() : null,
    approvedBy: status === 'completed' ? actor.uid : '',
    isRecurringGenerated: false,
    recurringMonthKey: '',
    lockedByClosingId: '',
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    createdAt: serverTimestamp(),
    createdBy: actor.uid,
    createdByName: actor.fullName || actor.username,
  };

  const batch = writeBatch(db);
  batch.set(expenseRef, payload);

  // Only completed expenses impact financial rollups; pending expenses update rollups upon Admin approval
  if (status === 'completed') {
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
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'EXPENSE_RECORDED',
    targetUid: expenseRef.id,
    targetLabel: title,
    details: requiresApproval
      ? `طلب اعتماد مصروف (${categoryName}) بقيمة ${formatEGP(amountEgp)} عبر ${PAYMENT_METHOD_LABELS_AR[input.method]} — يتجاوز حد الموظف (${formatEGP(staffLimitEgp)}) وبانتظار موافقة المدير.`
      : `تسجيل مصروف (${categoryName}) بقيمة ${formatEGP(amountEgp)} عبر ${PAYMENT_METHOD_LABELS_AR[input.method]}${vendorName ? ` — المورّد: ${vendorName}` : ''}`,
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
      approvedAt: null,
      createdAt: null,
      pendingSync: queuedOffline,
    },
    pendingApproval: requiresApproval,
    staffLimitEgp,
    queuedOffline,
  };
}

// ============================================================================
// 3. Approve Pending Expense (Admin-Only — Atomically updates summaries + audit)
// ============================================================================

export async function approvePendingExpense(
  admin: UserAccount,
  expense: ExpenseRecord
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(admin, 'اعتماد المصروفات المعلقة');
  if (expense.status !== 'pending') {
    throw new Error('هذا المصروف ليس في حالة انتظار الاعتماد.');
  }

  const amountEgp = Math.round(expense.amountEgp);
  if (!Number.isInteger(amountEgp) || amountEgp <= 0) {
    throw new Error('مبلغ المصروف غير صالح.');
  }

  const expenseDate = expense.expenseDate || getCairoTodayKey();
  const monthKey = expenseDate.slice(0, 7);
  const catLabel = resolveExpenseCategoryLabel(expense);

  const batch = writeBatch(db);
  batch.update(doc(db, 'expenses', expense.id), {
    status: 'completed',
    approvedAt: serverTimestamp(),
    approvedBy: admin.uid,
  });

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
  if (expense.method === 'cash') {
    dailyRollup.expensesCashEgp = increment(amountEgp);
    monthlyRollup.expensesCashEgp = increment(amountEgp);
  }

  batch.set(doc(db, 'financeDaily', expenseDate), dailyRollup, { merge: true });
  batch.set(doc(db, 'financeMonthly', monthKey), monthlyRollup, { merge: true });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'EXPENSE_APPROVED',
    targetUid: expense.id,
    targetLabel: expense.title,
    details: `اعتماد وصرف مصروف (${catLabel}) بقيمة ${formatEGP(amountEgp)} عبر ${PAYMENT_METHOD_LABELS_AR[expense.method]}${expense.isRecurringGenerated ? ` — مصروف شهري متكرر (${expense.recurringMonthKey})` : ` — مسجّل بواسطة ${expense.createdByName}`}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `expenses/${expense.id}`);
}

// ============================================================================
// 4. Void / Reject Expense (Admin-Only, Mandatory Reason, Never Hard Delete)
// ============================================================================

export async function voidOrRejectExpense(
  admin: UserAccount,
  expense: ExpenseRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(admin, 'إلغاء أو رفض المصروفات');
  if (expense.status === 'voided') {
    throw new Error('هذا المصروف ملغي بالفعل.');
  }

  const cleanReason = reason.trim();
  if (
    cleanReason.length < FINANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > FINANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح للإلغاء أو الرفض (3 أحرف على الأقل).');
  }

  const wasCompleted = expense.status === 'completed';
  const amountEgp = Math.round(expense.amountEgp);
  const expenseDate = expense.expenseDate || getCairoTodayKey();
  const monthKey = expenseDate.slice(0, 7);

  const batch = writeBatch(db);
  batch.update(doc(db, 'expenses', expense.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: admin.uid,
  });

  // Only decrement financial summaries if the expense had already been approved/completed
  if (wasCompleted) {
    batch.set(
      doc(db, 'summary', 'finance'),
      {
        totalExpensesEgp: increment(-amountEgp),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    const dailyRollup: Record<string, unknown> = {
      periodKey: expenseDate,
      expensesEgp: increment(-amountEgp),
      updatedAt: serverTimestamp(),
    };
    const monthlyRollup: Record<string, unknown> = {
      periodKey: monthKey,
      expensesEgp: increment(-amountEgp),
      updatedAt: serverTimestamp(),
    };
    if (expense.method === 'cash') {
      dailyRollup.expensesCashEgp = increment(-amountEgp);
      monthlyRollup.expensesCashEgp = increment(-amountEgp);
    }

    batch.set(doc(db, 'financeDaily', expenseDate), dailyRollup, { merge: true });
    batch.set(doc(db, 'financeMonthly', monthKey), monthlyRollup, { merge: true });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'EXPENSE_VOIDED',
    targetUid: expense.id,
    targetLabel: expense.title,
    details: `${wasCompleted ? 'عكس مصروف معتمد' : 'رفض/إلغاء مصروف معلق'} بقيمة ${formatEGP(amountEgp)}${expense.lockedByClosingId ? ` (مقفل بتقفيل خزينة ${expense.lockedByClosingId})` : ''} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `expenses/${expense.id}`);
}

// ============================================================================
// 5. Auto-Generate Monthly Recurring Due Expenses (Admin-Only, Idempotent)
// ============================================================================

export interface RecurringGenerationResult {
  monthKey: string;
  generatedCount: number;
  generatedNames: string[];
  totalRecurringTemplates: number;
  queuedOffline: boolean;
}

export async function ensureRecurringExpensesForMonth(
  admin: UserAccount,
  monthKey: string
): Promise<RecurringGenerationResult> {
  assertAdminOnly(admin, 'توليد المصروفات الشهرية المتكررة');
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('صيغة الشهر غير صالحة (YYYY-MM).');
  }

  const [{ items: activeCategories }, existingSnap] = await Promise.all([
    listExpenseCategories(admin, { includeArchived: false }),
    getDocs(
      query(
        collection(db, 'expenses'),
        where('recurringMonthKey', '==', monthKey),
        limit(100)
      )
    ),
  ]);

  const recurringTemplates: ManagedExpenseCategory[] = activeCategories.filter(
    (c) => c.active && c.isRecurring && Number.isInteger(c.recurringAmountEgp) && c.recurringAmountEgp > 0
  );

  if (recurringTemplates.length === 0) {
    return {
      monthKey,
      generatedCount: 0,
      generatedNames: [],
      totalRecurringTemplates: 0,
      queuedOffline: false,
    };
  }

  const existingIds = new Set<string>();
  const existingCategoryIds = new Set<string>();
  existingSnap.docs.forEach((d) => {
    existingIds.add(d.id);
    const data = d.data() as Partial<ExpenseRecord>;
    if (data.categoryId) existingCategoryIds.add(data.categoryId);
  });

  const toCreate: { docId: string; cat: ManagedExpenseCategory }[] = [];
  for (const cat of recurringTemplates) {
    const safeCatSlug = cat.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const docId = `rec_${monthKey}_${safeCatSlug}`;
    if (existingIds.has(docId) || existingCategoryIds.has(cat.id)) {
      continue;
    }
    toCreate.push({ docId, cat });
  }

  if (toCreate.length === 0) {
    return {
      monthKey,
      generatedCount: 0,
      generatedNames: [],
      totalRecurringTemplates: recurringTemplates.length,
      queuedOffline: false,
    };
  }

  const batch = writeBatch(db);
  const generatedNames: string[] = [];

  for (const { docId, cat } of toCreate) {
    const dayNum = Math.min(28, Math.max(1, Math.round(cat.recurringDayOfMonth || 1)));
    const dueDate = `${monthKey}-${String(dayNum).padStart(2, '0')}`;
    const rawTitle = `${cat.name} — استحقاق ${monthKey}`;
    const title = rawTitle.slice(0, FINANCE_VALIDATION_LIMITS.titleMax);
    const titleLower = normalizeSearchText(title).slice(0, 140);
    const amountEgp = Math.round(cat.recurringAmountEgp);

    batch.set(doc(db, 'expenses', docId), {
      id: docId,
      title,
      titleLower,
      category: (cat.code || 'other').slice(0, 40),
      categoryId: cat.id.slice(0, 128),
      categoryName: cat.name.slice(0, 80),
      vendorName: (cat.defaultVendor || '').slice(0, FINANCE_VALIDATION_LIMITS.customerOrVendorMax),
      invoiceRef: `REC-${monthKey}`,
      amountEgp,
      method: 'cash',
      expenseDate: dueDate,
      notes: `مصروف شهري متكرر تم توليده تلقائياً لشهر ${monthKey} — يرجى المراجعة والاعتماد عند السداد.`,
      receiptPhotoUrl: '',
      status: 'pending',
      approvedAt: null,
      approvedBy: '',
      isRecurringGenerated: true,
      recurringMonthKey: monthKey,
      lockedByClosingId: '',
      voidReason: '',
      voidedAt: null,
      voidedBy: '',
      createdAt: serverTimestamp(),
      createdBy: admin.uid,
      createdByName: admin.fullName || admin.username,
    });
    generatedNames.push(cat.name);
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'EXPENSE_RECORDED',
    targetUid: `recurring_${monthKey}`,
    targetLabel: `مستحقات شهر ${monthKey} (${generatedNames.length})`,
    details: `توليد ${generatedNames.length} مصروف شهري متكرر مستحق لشهر ${monthKey} بحالة (بانتظار الاعتماد): ${generatedNames.join('، ')}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `expenses/recurring_${monthKey}`
  );

  return {
    monthKey,
    generatedCount: generatedNames.length,
    generatedNames,
    totalRecurringTemplates: recurringTemplates.length,
    queuedOffline,
  };
}
