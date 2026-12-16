import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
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
  CASH_CLOSING_SHIFT_LABELS_AR,
  FINANCE_VALIDATION_LIMITS,
  type CashClosingRecord,
  type CashClosingShiftCode,
  type ExpenseRecord,
  type PaymentMethod,
  type PaymentRecord,
} from '../types/gym';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import { getFinanceSettings } from './financeConfigService';

const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const VALID_SHIFT_CODES = new Set<CashClosingShiftCode>(['morning', 'evening', 'full_day']);

function assertAdminOrStaff(actor: UserAccount): void {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('تقفيل الخزينة متاح لمدير النظام وموظف الاستقبال فقط.');
  }
}

function assertAdminOnly(actor: UserAccount, actionLabel: string): void {
  if (actor.role !== 'admin') {
    throw new Error(`صلاحية ${actionLabel} مقتصرة على مدير النظام فقط.`);
  }
}

function tsToMs(ts: CashClosingRecord['createdAt']): number {
  if (!ts) return Date.now();
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  return 0;
}

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
}

export interface ShiftCashPreview {
  closingDate: string;
  shiftCode: CashClosingShiftCode;
  shiftLabel: string;
  scope: 'all' | 'own';
  openingBalanceEgp: number;
  previousClosingId: string;
  previousClosingMeta: {
    closingDate: string;
    shiftLabel: string;
    closedByName: string;
    actualDrawerCashEgp: number;
  } | null;
  paymentsCount: number; // Subscription payments count
  otherIncomeCount: number; // Non-subscription payments count (from unified /payments)
  cashExpensesCount: number;
  expectedCashEgp: number;
  expectedVodafoneCashEgp: number;
  expectedInstapayEgp: number;
  expectedCardEgp: number;
  totalDigitalEgp: number;
  totalIntakeEgp: number;
  cashOutEgp: number;
  expectedDrawerCashEgp: number;
  unlockedCashPaymentIds: string[];
  unlockedCashExpenseIds: string[];
  alreadyClosedRecord: CashClosingRecord | null;
  existingIdsForSlot: string[];
  fromCache: boolean;
}

export async function computeShiftCashPreview(
  actor: UserAccount,
  options: {
    dateKey?: string;
    shiftCode?: CashClosingShiftCode;
    adminScope?: 'all' | 'own';
  } = {}
): Promise<ShiftCashPreview> {
  assertAdminOrStaff(actor);
  const dateKey = (options.dateKey || getCairoTodayKey()).trim();
  const shiftCode: CashClosingShiftCode =
    options.shiftCode && VALID_SHIFT_CODES.has(options.shiftCode)
      ? options.shiftCode
      : actor.role === 'admin'
        ? 'full_day'
        : 'morning';
  const shiftLabel = CASH_CLOSING_SHIFT_LABELS_AR[shiftCode];
  const scope: 'all' | 'own' = actor.role === 'admin' ? (options.adminScope ?? 'all') : 'own';

  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new Error('تاريخ التقفيل غير صالح (YYYY-MM-DD).');
  }

  try {
    const paymentsQuery =
      scope === 'own'
        ? query(collection(db, 'payments'), where('createdBy', '==', actor.uid), limit(400))
        : query(collection(db, 'payments'), where('paymentDate', '==', dateKey), limit(400));

    const expensesQuery =
      scope === 'own'
        ? query(collection(db, 'expenses'), where('createdBy', '==', actor.uid), limit(300))
        : query(collection(db, 'expenses'), where('expenseDate', '==', dateKey), limit(300));

    const closingsQuery =
      actor.role === 'admin'
        ? query(collection(db, 'cashClosings'), orderBy('createdAt', 'desc'), limit(80))
        : query(collection(db, 'cashClosings'), where('closedBy', '==', actor.uid), limit(80));

    const [paymentsSnap, expensesSnap, closingsSnap, finSettings] = await Promise.all([
      getDocs(paymentsQuery),
      getDocs(expensesQuery),
      getDocs(closingsQuery),
      getFinanceSettings(),
    ]);

    let paymentsCount = 0;
    let otherIncomeCount = 0;
    let expectedCashEgp = 0;
    let expectedVodafoneCashEgp = 0;
    let expectedInstapayEgp = 0;
    let expectedCardEgp = 0;
    const unlockedCashPaymentIds: string[] = [];

    const addByMethod = (method: PaymentMethod, amount: number) => {
      if (method === 'cash') expectedCashEgp += amount;
      else if (method === 'vodafone_cash') expectedVodafoneCashEgp += amount;
      else if (method === 'instapay') expectedInstapayEgp += amount;
      else if (method === 'card') expectedCardEgp += amount;
    };

    paymentsSnap.docs.forEach((d) => {
      const p = d.data() as PaymentRecord;
      if (p.paymentDate !== dateKey) return;
      if (p.status !== 'completed') return;
      if (p.kind === 'reversal' || p.amountEgp <= 0) return;
      if (scope === 'own' && p.createdBy !== actor.uid) return;
      // Skip cash payments already locked in a finalized closing
      if (p.method === 'cash' && p.lockedByClosingId) return;

      const amt = Math.round(p.amountEgp);
      if (p.kind === 'other') otherIncomeCount += 1;
      else paymentsCount += 1;

      addByMethod(p.method, amt);
      if (p.method === 'cash' && Number.isInteger(p.amountEgp)) {
        unlockedCashPaymentIds.push(d.id);
      }
    });

    let cashOutEgp = 0;
    let cashExpensesCount = 0;
    const unlockedCashExpenseIds: string[] = [];

    expensesSnap.docs.forEach((d) => {
      const exp = d.data() as ExpenseRecord;
      if (exp.expenseDate !== dateKey) return;
      if (exp.status !== 'completed') return;
      if (exp.method !== 'cash') return;
      if (scope === 'own' && exp.createdBy !== actor.uid) return;
      if (exp.lockedByClosingId) return;

      const amt = Math.round(exp.amountEgp);
      cashOutEgp += amt;
      cashExpensesCount += 1;
      if (Number.isInteger(exp.amountEgp)) {
        unlockedCashExpenseIds.push(d.id);
      }
    });

    const closingsList: CashClosingRecord[] = closingsSnap.docs
      .map((d) => ({
        ...(d.data() as CashClosingRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => tsToMs(b.createdAt) - tsToMs(a.createdAt));

    // Carry over opening balance from most recent active (non-voided) closing
    const previousClosed = closingsList.find((c) => c.status === 'closed') ?? null;
    const openingBalanceEgp = previousClosed
      ? Math.max(0, Math.round(previousClosed.actualDrawerCashEgp))
      : Math.max(0, Math.round(finSettings.defaultOpeningBalanceEgp || 0));

    // Detect if this exact (dateKey, shiftCode, closedBy) slot already has an active closing
    const baseSlotPrefix = `close_${dateKey}_${shiftCode}_${sanitizeIdPart(actor.uid)}`;
    const existingIdsForSlot: string[] = [];
    let alreadyClosedRecord: CashClosingRecord | null = null;

    for (const c of closingsList) {
      if (c.id === baseSlotPrefix || c.id.startsWith(`${baseSlotPrefix}_r`)) {
        existingIdsForSlot.push(c.id);
      }
      const sameShift =
        c.closingDate === dateKey &&
        c.closedBy === actor.uid &&
        (c.shiftCode === shiftCode || (!c.shiftCode && c.shiftLabel === shiftLabel));
      if (sameShift && c.status === 'closed' && !alreadyClosedRecord) {
        alreadyClosedRecord = c;
      }
    }

    expectedCashEgp = Math.round(expectedCashEgp);
    expectedVodafoneCashEgp = Math.round(expectedVodafoneCashEgp);
    expectedInstapayEgp = Math.round(expectedInstapayEgp);
    expectedCardEgp = Math.round(expectedCardEgp);
    cashOutEgp = Math.round(cashOutEgp);
    const totalDigitalEgp = expectedVodafoneCashEgp + expectedInstapayEgp + expectedCardEgp;
    const totalIntakeEgp = expectedCashEgp + totalDigitalEgp;
    const expectedDrawerCashEgp = openingBalanceEgp + expectedCashEgp - cashOutEgp;

    return {
      closingDate: dateKey,
      shiftCode,
      shiftLabel,
      scope,
      openingBalanceEgp,
      previousClosingId: previousClosed?.id ?? '',
      previousClosingMeta: previousClosed
        ? {
            closingDate: previousClosed.closingDate,
            shiftLabel: previousClosed.shiftLabel,
            closedByName: previousClosed.closedByName,
            actualDrawerCashEgp: Math.round(previousClosed.actualDrawerCashEgp),
          }
        : null,
      paymentsCount,
      otherIncomeCount,
      cashExpensesCount,
      expectedCashEgp,
      expectedVodafoneCashEgp,
      expectedInstapayEgp,
      expectedCardEgp,
      totalDigitalEgp,
      totalIntakeEgp,
      cashOutEgp,
      expectedDrawerCashEgp,
      unlockedCashPaymentIds,
      unlockedCashExpenseIds,
      alreadyClosedRecord,
      existingIdsForSlot,
      fromCache: paymentsSnap.metadata.fromCache || closingsSnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cashClosings');
    throw error;
  }
}

export interface CreateShiftCashClosingInput {
  preview: ShiftCashPreview;
  actualDrawerCashEgp: number; // Strict integer EGP
  notes: string;
}

export async function createShiftCashClosing(
  actor: UserAccount,
  input: CreateShiftCashClosingInput
): Promise<{ record: CashClosingRecord; queuedOffline: boolean }> {
  assertAdminOrStaff(actor);

  const { preview } = input;
  if (preview.alreadyClosedRecord) {
    throw new Error(
      `تم تقفيل ${preview.shiftLabel} ليوم ${preview.closingDate} مسبقاً ولا يمكن تقفيل نفس الفترة مرتين.`
    );
  }

  const actualDrawerCashEgp = Number(input.actualDrawerCashEgp);
  const notes = input.notes.trim();

  if (
    !Number.isInteger(actualDrawerCashEgp) ||
    actualDrawerCashEgp < 0 ||
    actualDrawerCashEgp > 5000000
  ) {
    throw new Error('المبلغ الفعلي المعدود في الدرج يجب أن يكون عدداً صحيحاً غير سالب بالجنيه المصري.');
  }

  const openingBalanceEgp = Math.round(preview.openingBalanceEgp);
  const expectedCashEgp = Math.round(preview.expectedCashEgp);
  const cashOutEgp = Math.round(preview.cashOutEgp);
  const expectedDrawerCashEgp = openingBalanceEgp + expectedCashEgp - cashOutEgp;
  const varianceEgp = actualDrawerCashEgp - expectedDrawerCashEgp;

  if (varianceEgp !== 0 && notes.length < 3) {
    throw new Error(
      'يوجد فرق (زيادة أو عجز) في الدرج؛ يرجى كتابة سبب وملاحظة واضحة (3 أحرف على الأقل) قبل التقفيل.'
    );
  }
  if (notes.length > FINANCE_VALIDATION_LIMITS.notesMax) {
    throw new Error('الملاحظات طويلة جداً (الحد الأقصى 400 حرف).');
  }

  // Deterministic slot ID guarantees Firestore itself rejects duplicate period closings!
  // If a prior closing in this slot was voided by Admin, advance to _r2, _r3, etc.
  const baseId = `close_${preview.closingDate}_${preview.shiftCode}_${sanitizeIdPart(actor.uid)}`;
  let closingId = baseId;
  if (preview.existingIdsForSlot.includes(closingId)) {
    let rev = 2;
    while (preview.existingIdsForSlot.includes(`${baseId}_r${rev}`)) {
      rev += 1;
    }
    closingId = `${baseId}_r${rev}`;
  }

  // Cap single batch safely within Firestore 500-op limit (leave room for closing doc + audit doc)
  const paymentIdsToLock = preview.unlockedCashPaymentIds.slice(0, 220);
  const expenseIdsToLock = preview.unlockedCashExpenseIds.slice(0, 220);

  const closingRef = doc(db, 'cashClosings', closingId);
  const payload = {
    id: closingId,
    closingDate: preview.closingDate,
    shiftCode: preview.shiftCode,
    shiftLabel: preview.shiftLabel,
    openingBalanceEgp,
    previousClosingId: preview.previousClosingId,
    paymentsCount: preview.paymentsCount,
    otherIncomeCount: preview.otherIncomeCount,
    lockedPaymentsCount: paymentIdsToLock.length,
    lockedExpensesCount: expenseIdsToLock.length,
    expectedCashEgp,
    expectedVodafoneCashEgp: Math.round(preview.expectedVodafoneCashEgp),
    expectedInstapayEgp: Math.round(preview.expectedInstapayEgp),
    expectedCardEgp: Math.round(preview.expectedCardEgp),
    cashOutEgp,
    expectedDrawerCashEgp,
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

  for (const pid of paymentIdsToLock) {
    batch.update(doc(db, 'payments', pid), {
      lockedByClosingId: closingId,
    });
  }

  for (const eid of expenseIdsToLock) {
    batch.update(doc(db, 'expenses', eid), {
      lockedByClosingId: closingId,
    });
  }

  const varianceLabel =
    varianceEgp === 0
      ? 'مطابق تماماً'
      : varianceEgp > 0
        ? `زيادة +${formatEGP(varianceEgp)}`
        : `عجز -${formatEGP(Math.abs(varianceEgp))}`;

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'CASH_CLOSING_CREATED',
    targetUid: closingId,
    targetLabel: `${preview.closingDate} — ${preview.shiftLabel}`,
    details: `تقفيل خزينة نهائي: افتتاحي ${formatEGP(openingBalanceEgp)} + كاش ${formatEGP(expectedCashEgp)} − مصروفات كاش ${formatEGP(cashOutEgp)} = متوقع ${formatEGP(expectedDrawerCashEgp)} | فعلي ${formatEGP(actualDrawerCashEgp)} (${varianceLabel}) — تم قفل ${paymentIdsToLock.length} دفعة و ${expenseIdsToLock.length} مصروف.${notes ? ` ملاحظة: ${notes}` : ''}`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `cashClosings/${closingId}`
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

export interface StaffDiscrepancySummary {
  staffUid: string;
  staffName: string;
  closingsCount: number;
  exactMatchesCount: number;
  discrepanciesCount: number;
  totalSurplusEgp: number;
  totalShortageEgp: number;
  netVarianceEgp: number;
  lastClosingDate: string;
}

export async function listShiftCashClosings(
  actor: UserAccount,
  maxItems = 100
): Promise<{
  items: CashClosingRecord[];
  staffDiscrepancies: StaffDiscrepancySummary[];
  fromCache: boolean;
}> {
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
      .sort((a, b) => tsToMs(b.createdAt) - tsToMs(a.createdAt));

    const staffDiscrepancies: StaffDiscrepancySummary[] = [];
    if (actor.role === 'admin') {
      const byStaff = new Map<string, StaffDiscrepancySummary>();
      for (const c of items) {
        if (c.status !== 'closed') continue;
        const cur = byStaff.get(c.closedBy) ?? {
          staffUid: c.closedBy,
          staffName: c.closedByName || 'موظف',
          closingsCount: 0,
          exactMatchesCount: 0,
          discrepanciesCount: 0,
          totalSurplusEgp: 0,
          totalShortageEgp: 0,
          netVarianceEgp: 0,
          lastClosingDate: c.closingDate,
        };
        cur.closingsCount += 1;
        const v = Math.round(c.varianceEgp);
        if (v === 0) {
          cur.exactMatchesCount += 1;
        } else {
          cur.discrepanciesCount += 1;
          if (v > 0) cur.totalSurplusEgp += v;
          else cur.totalShortageEgp += Math.abs(v);
        }
        cur.netVarianceEgp += v;
        if (c.closingDate > cur.lastClosingDate) {
          cur.lastClosingDate = c.closingDate;
        }
        byStaff.set(c.closedBy, cur);
      }
      staffDiscrepancies.push(
        ...Array.from(byStaff.values()).sort(
          (a, b) => Math.abs(b.netVarianceEgp) - Math.abs(a.netVarianceEgp) || b.closingsCount - a.closingsCount
        )
      );
    }

    return {
      items,
      staffDiscrepancies,
      fromCache: snap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cashClosings');
    throw error;
  }
}

export async function voidShiftCashClosing(
  admin: UserAccount,
  closing: CashClosingRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(admin, 'إلغاء تقفيل الخزينة');
  if (closing.status === 'voided') {
    throw new Error('سجل التقفيل ملغي بالفعل.');
  }
  const cleanReason = reason.trim();
  if (
    cleanReason.length < FINANCE_VALIDATION_LIMITS.voidReasonMin ||
    cleanReason.length > FINANCE_VALIDATION_LIMITS.voidReasonMax
  ) {
    throw new Error('يرجى كتابة سبب واضح لإلغاء التقفيل (3 أحرف على الأقل).');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'cashClosings', closing.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: admin.uid,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'CASH_CLOSING_VOIDED',
    targetUid: closing.id,
    targetLabel: `${closing.closingDate} — ${closing.shiftLabel}`,
    details: `إلغاء سجل تقفيل خزينة (${closing.closedByName}) — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `cashClosings/${closing.id}`);
}
