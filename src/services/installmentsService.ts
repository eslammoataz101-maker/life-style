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
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { UserAccount } from '../types/auth';
import {
  PAYMENT_METHOD_LABELS_AR,
  SUBSCRIPTION_VALIDATION_LIMITS,
  type InstallmentRecord,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type PaymentMethod,
  type PaymentRecord,
} from '../types/gym';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import { allocateReceiptNumber, getFinanceSettings } from './financeConfigService';
import { diffDaysBetweenKeys } from './subscriptionsService';

const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function assertAdminOrStaff(actor: UserAccount): 'admin' | 'staff' {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('إدارة المديونيات والأقساط متاحة لمدير النظام وموظفي الاستقبال فقط.');
  }
  return actor.role;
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

export interface DebtWithInstallmentsItem {
  subscription: MemberSubscriptionRecord;
  memberPhone: string;
  memberCoachName: string;
  installments: InstallmentRecord[];
  activeInstallmentsCount: number;
  overdueInstallmentsCount: number;
  overdueAmountEgp: number;
  nextDueDate: string; // Earliest unpaid installment dueDate, or '' if unscheduled
  daysOverdue: number; // Positive if overdue installment exists, 0 otherwise
  debtAgeDays: number; // Days since subscription startDate
  hasSchedule: boolean;
}

export interface DebtsOverviewResult {
  items: DebtWithInstallmentsItem[];
  totalDebtEgp: number;
  totalOverdueEgp: number;
  overdueMembersCount: number;
  scheduledCount: number;
  fromCache: boolean;
}

/**
 * Loads all non-cancelled subscriptions with remainingAmountEgp > 0 together with
 * their installment schedules, member phones, debt age, and overdue calculations.
 * Zero composite indexes required.
 */
export async function listDebtsWithInstallments(
  actor: UserAccount
): Promise<DebtsOverviewResult> {
  assertAdminOrStaff(actor);
  const todayKey = getCairoTodayKey();

  try {
    const [subsSnap, instSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'subscriptions'), where('remainingAmountEgp', '>', 0), limit(250))
      ),
      getDocs(query(collection(db, 'installments'), limit(500))),
    ]);

    const subs = subsSnap.docs
      .map((d) => ({
        ...(d.data() as MemberSubscriptionRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((s) => s.status !== 'cancelled' && s.remainingAmountEgp > 0);

    const installmentsBySub = new Map<string, InstallmentRecord[]>();
    instSnap.docs.forEach((d) => {
      const inst: InstallmentRecord = {
        ...(d.data() as InstallmentRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      };
      if (inst.status === 'cancelled') return;
      const list = installmentsBySub.get(inst.subscriptionId) ?? [];
      list.push(inst);
      installmentsBySub.set(inst.subscriptionId, list);
    });

    installmentsBySub.forEach((list) => {
      list.sort(
        (a, b) =>
          a.installmentNumber - b.installmentNumber || a.dueDate.localeCompare(b.dueDate)
      );
    });

    const uniqueMemberIds = Array.from(new Set(subs.map((s) => s.memberId)));
    const memberMap = new Map<string, MemberProfile>();
    await Promise.all(
      uniqueMemberIds.slice(0, 80).map(async (mid) => {
        try {
          const mSnap = await getDoc(doc(db, 'members', mid));
          if (mSnap.exists()) {
            memberMap.set(mid, { ...(mSnap.data() as MemberProfile), id: mSnap.id });
          }
        } catch {
          // Non-fatal; display debt even if member profile lookup fails
        }
      })
    );

    let totalDebtEgp = 0;
    let totalOverdueEgp = 0;
    let overdueMembersCount = 0;
    let scheduledCount = 0;

    const items: DebtWithInstallmentsItem[] = subs.map((subscription) => {
      const m = memberMap.get(subscription.memberId);
      const installments = installmentsBySub.get(subscription.id) ?? [];
      const unpaid = installments.filter((i) => i.status === 'pending' || i.status === 'partial');
      const overdue = unpaid.filter((i) => i.dueDate < todayKey);

      const overdueAmountEgp = overdue.reduce(
        (sum, i) => sum + Math.max(0, i.amountEgp - i.paidAmountEgp),
        0
      );
      const earliestUnpaid = unpaid[0] ?? null;
      const nextDueDate = earliestUnpaid ? earliestUnpaid.dueDate : '';
      const daysOverdue =
        overdue.length > 0 ? Math.max(1, diffDaysBetweenKeys(overdue[0].dueDate, todayKey)) : 0;
      const debtAgeDays = Math.max(0, diffDaysBetweenKeys(subscription.startDate, todayKey));
      const hasSchedule = unpaid.length > 0;

      const remaining = Math.round(subscription.remainingAmountEgp);
      totalDebtEgp += remaining;
      totalOverdueEgp += overdueAmountEgp;
      if (overdue.length > 0) overdueMembersCount += 1;
      if (hasSchedule) scheduledCount += 1;

      return {
        subscription,
        memberPhone: m?.phone ?? installments[0]?.memberPhone ?? '',
        memberCoachName: m?.assignedCoachName ?? '',
        installments,
        activeInstallmentsCount: unpaid.length,
        overdueInstallmentsCount: overdue.length,
        overdueAmountEgp,
        nextDueDate,
        daysOverdue,
        debtAgeDays,
        hasSchedule,
      };
    });

    // Default sort: overdue first (longest overdue), then highest remaining balance
    items.sort(
      (a, b) =>
        b.daysOverdue - a.daysOverdue ||
        b.subscription.remainingAmountEgp - a.subscription.remainingAmountEgp
    );

    return {
      items,
      totalDebtEgp,
      totalOverdueEgp,
      overdueMembersCount,
      scheduledCount,
      fromCache: subsSnap.metadata.fromCache || instSnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'installments');
    throw error;
  }
}

export interface InstallmentDraftEntry {
  dueDate: string;
  amountEgp: number;
  notes?: string;
}

/**
 * Creates (or replaces unpaid pending) installment schedule for a subscription in ONE atomic batch.
 * Never hard-deletes old installments: marks replaced pending installments as 'cancelled'.
 */
export async function saveInstallmentSchedule(
  actor: UserAccount,
  input: {
    subscription: MemberSubscriptionRecord;
    memberPhone: string;
    existingInstallments: InstallmentRecord[];
    entries: InstallmentDraftEntry[];
  }
): Promise<{ createdCount: number; queuedOffline: boolean }> {
  const actorRole = assertAdminOrStaff(actor);
  const { subscription, entries } = input;

  if (subscription.status === 'cancelled') {
    throw new Error('لا يمكن إنشاء جدول أقساط لاشتراك ملغي.');
  }
  const remainingTarget = Math.round(subscription.remainingAmountEgp);
  if (remainingTarget <= 0) {
    throw new Error('هذا الاشتراك مسدّد بالكامل ولا يوجد عليه متبقي.');
  }
  if (entries.length === 0 || entries.length > 24) {
    throw new Error('عدد الأقساط يجب أن يكون بين قسط واحد و 24 قسطاً.');
  }

  let totalScheduled = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!DATE_KEY_REGEX.test(e.dueDate.trim())) {
      throw new Error(`تاريخ استحقاق القسط رقم ${i + 1} غير صالح.`);
    }
    if (!Number.isInteger(e.amountEgp) || e.amountEgp <= 0 || e.amountEgp > 500000) {
      throw new Error(`مبلغ القسط رقم ${i + 1} يجب أن يكون عدداً صحيحاً موجباً بالجنيه المصري.`);
    }
    totalScheduled += e.amountEgp;
  }

  if (totalScheduled > remainingTarget) {
    throw new Error(
      `مجموع الأقساط (${formatEGP(totalScheduled)}) يتجاوز المتبقي على الاشتراك (${formatEGP(remainingTarget)}).`
    );
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  // Cancel any existing purely pending installments (preserve paid & partial history!)
  const maxExistingNumber = input.existingInstallments.reduce(
    (max, i) => Math.max(max, i.installmentNumber),
    0
  );
  input.existingInstallments.forEach((oldInst) => {
    if (oldInst.status === 'pending' && oldInst.paidAmountEgp === 0) {
      batch.update(doc(db, 'installments', oldInst.id), {
        status: 'cancelled',
        notes: 'تم استبداله بجدول أقساط جديد',
        updatedAt: now,
      });
    }
  });

  const startNumber = input.existingInstallments.some((i) => i.status === 'paid' || i.status === 'partial')
    ? maxExistingNumber + 1
    : 1;

  entries.forEach((entry, idx) => {
    const instRef = doc(collection(db, 'installments'));
    batch.set(instRef, {
      id: instRef.id,
      subscriptionId: subscription.id,
      memberId: subscription.memberId,
      memberName: subscription.memberName.slice(0, 100),
      memberPhone: (input.memberPhone || '').slice(0, 20),
      installmentNumber: Math.min(60, startNumber + idx),
      dueDate: entry.dueDate.trim(),
      amountEgp: entry.amountEgp,
      paidAmountEgp: 0,
      status: 'pending',
      paymentId: '',
      notes: (entry.notes ?? '').trim().slice(0, 300),
      createdAt: now,
      updatedAt: now,
      createdBy: actor.uid,
    });
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: (actor.fullName || actor.username).slice(0, 100),
    actorRole,
    action: 'INSTALLMENT_SAVED',
    targetUid: subscription.id,
    targetLabel: `${subscription.memberName} — ${subscription.planName}`,
    details: `إنشاء جدول أقساط من ${entries.length} قسط بإجمالي ${formatEGP(totalScheduled)} لمتبقي اشتراك "${subscription.planName}".`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `installments/${subscription.id}`
  );
  return { createdCount: entries.length, queuedOffline };
}

/**
 * Cancels a single pending installment without hard-deleting.
 */
export async function cancelPendingInstallment(
  actor: UserAccount,
  installment: InstallmentRecord
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertAdminOrStaff(actor);
  if (installment.status !== 'pending' || installment.paidAmountEgp > 0) {
    throw new Error('يمكن إلغاء الأقساط غير المسدّدة فقط.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'installments', installment.id), {
    status: 'cancelled',
    notes: installment.notes ? `${installment.notes} (ملغي)`.slice(0, 300) : 'تم إلغاء القسط',
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: (actor.fullName || actor.username).slice(0, 100),
    actorRole,
    action: 'INSTALLMENT_SAVED',
    targetUid: installment.id,
    targetLabel: `${installment.memberName} — قسط #${installment.installmentNumber}`,
    details: `إلغاء القسط رقم ${installment.installmentNumber} المستحق بتاريخ ${installment.dueDate} بقيمة ${formatEGP(installment.amountEgp)}.`,
    createdAt: now,
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `installments/${installment.id}`);
}

export interface RecordInstallmentPaymentInput {
  subscription: MemberSubscriptionRecord;
  installment?: InstallmentRecord | null;
  amountEgp: number;
  method: PaymentMethod;
  referenceNumber: string;
  paymentDate: string;
  notes: string;
}

/**
 * Atomically records a debt / installment payment in /payments (single source of truth),
 * marks the installment paid/partial (if linked), updates subscription & member debt,
 * updates financial summaries & rollups, and writes an immutable audit log entry.
 */
export async function recordInstallmentPayment(
  actor: UserAccount,
  input: RecordInstallmentPaymentInput
): Promise<{
  payment: PaymentRecord;
  receiptNumber: string;
  remainingDebtEgp: number;
  queuedOffline: boolean;
}> {
  const actorRole = assertAdminOrStaff(actor);
  const { subscription, installment } = input;

  if (subscription.status === 'cancelled') {
    throw new Error('لا يمكن تسجيل سداد لاشتراك ملغي.');
  }

  const amountEgp = Number(input.amountEgp);
  const currentRemaining = Math.round(subscription.remainingAmountEgp);
  if (!Number.isInteger(amountEgp) || amountEgp <= 0 || amountEgp > 500000) {
    throw new Error('المبلغ يجب أن يكون عدداً صحيحاً موجباً بالجنيه المصري.');
  }
  if (amountEgp > currentRemaining) {
    throw new Error(
      `المبلغ المدخل (${formatEGP(amountEgp)}) يتجاوز المتبقي على الاشتراك (${formatEGP(currentRemaining)}).`
    );
  }

  const paymentDate = input.paymentDate.trim() || getCairoTodayKey();
  if (!DATE_KEY_REGEX.test(paymentDate)) {
    throw new Error('تاريخ السداد غير صالح.');
  }

  const referenceNumber = input.referenceNumber.trim().slice(0, 80);
  const finSettings = await getFinanceSettings().catch(() => null);
  const requireRef = finSettings ? finSettings.requireReferenceForNonCash : true;
  if (input.method !== 'cash') {
    if (requireRef && referenceNumber.length < 2) {
      throw new Error(
        `الرقم المرجعي إلزامي عند الدفع بـ ${PAYMENT_METHOD_LABELS_AR[input.method]}.`
      );
    }
    if (!requireRef && referenceNumber.length > 0 && referenceNumber.length < 2) {
      throw new Error('الرقم المرجعي يجب أن يكون حرفين على الأقل أو يُترك فارغاً.');
    }
  }

  const { receiptNumber } = await allocateReceiptNumber(finSettings?.receiptPrefix);
  const memberSnap = await getDoc(doc(db, 'members', subscription.memberId));

  const monthKey = paymentDate.slice(0, 7);
  const payRef = doc(collection(db, 'payments'));
  const batch = writeBatch(db);
  const now = serverTimestamp();
  const recordedByName = (actor.fullName || actor.username).slice(0, 100);

  const defaultNote = installment
    ? `سداد قسط #${installment.installmentNumber} (استحقاق ${installment.dueDate}) — ${subscription.planName}`
    : `سداد مديونية اشتراك — ${subscription.planName}`;
  const notes = input.notes.trim()
    ? `${defaultNote}: ${input.notes.trim()}`.slice(0, SUBSCRIPTION_VALIDATION_LIMITS.maxPaymentNotes)
    : defaultNote.slice(0, SUBSCRIPTION_VALIDATION_LIMITS.maxPaymentNotes);

  const paymentDoc: Record<string, unknown> = {
    id: payRef.id,
    subscriptionId: subscription.id,
    memberId: subscription.memberId,
    memberName: subscription.memberName,
    amountEgp,
    method: input.method,
    paymentDate,
    receiptNumber,
    notes,
    status: 'completed',
    voidReason: '',
    voidedAt: null,
    voidedBy: '',
    kind: 'subscription',
    categoryId: '',
    categoryName: subscription.planName.slice(0, 80),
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

  // Update linked installment if provided
  if (installment) {
    const remainingOnInst = Math.max(0, installment.amountEgp - installment.paidAmountEgp);
    const appliedToInst = Math.min(amountEgp, remainingOnInst);
    const nextInstPaid = installment.paidAmountEgp + appliedToInst;
    const nextStatus = nextInstPaid >= installment.amountEgp ? 'paid' : 'partial';

    batch.update(doc(db, 'installments', installment.id), {
      paidAmountEgp: nextInstPaid,
      status: nextStatus,
      paymentId: payRef.id,
      updatedAt: now,
    });
  }

  // Update subscription paid & remaining
  const nextSubPaid = Math.round(subscription.paidAmountEgp) + amountEgp;
  const nextSubRemaining = Math.max(0, currentRemaining - amountEgp);
  batch.update(doc(db, 'subscriptions', subscription.id), {
    paidAmountEgp: nextSubPaid,
    remainingAmountEgp: nextSubRemaining,
    updatedAt: now,
  });

  // Update member totalDebtEgp
  if (memberSnap.exists()) {
    const memberData = memberSnap.data() as MemberProfile;
    batch.update(doc(db, 'members', subscription.memberId), {
      totalDebtEgp: Math.max(0, Math.round(memberData.totalDebtEgp) - amountEgp),
      updatedAt: now,
    });
  }

  // Update finance summaries & daily/monthly rollups
  batch.set(
    doc(db, 'summary', 'finance'),
    {
      totalRevenueEgp: increment(amountEgp),
      totalDebtEgp: increment(-amountEgp),
      updatedAt: now,
    },
    { merge: true }
  );

  const methodField = financeFieldForMethod(input.method);
  const finRollup = {
    revenueEgp: increment(amountEgp),
    [methodField]: increment(amountEgp),
    debtsCollectedEgp: increment(amountEgp),
    updatedAt: now,
  };
  batch.set(
    doc(db, 'financeDaily', paymentDate),
    { periodKey: paymentDate, ...finRollup },
    { merge: true }
  );
  batch.set(
    doc(db, 'financeMonthly', monthKey),
    { periodKey: monthKey, ...finRollup },
    { merge: true }
  );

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
    action: 'PAYMENT_RECORDED',
    targetUid: payRef.id,
    targetLabel: `${subscription.memberName} (${receiptNumber})`,
    details: `${installment ? `تحصيل القسط #${installment.installmentNumber}` : 'سداد مديونية'} بمبلغ ${formatEGP(amountEgp)} (${PAYMENT_METHOD_LABELS_AR[input.method]}) لاشتراك "${subscription.planName}". المتبقي بعد السداد: ${formatEGP(nextSubRemaining)}.`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `payments/${payRef.id}`
  );

  return {
    payment: {
      id: payRef.id,
      subscriptionId: subscription.id,
      memberId: subscription.memberId,
      memberName: subscription.memberName,
      amountEgp,
      method: input.method,
      paymentDate,
      receiptNumber,
      notes,
      status: 'completed',
      voidReason: '',
      voidedAt: null,
      voidedBy: '',
      kind: 'subscription',
      categoryId: '',
      categoryName: subscription.planName,
      referenceNumber: input.method === 'cash' ? '' : referenceNumber,
      recordedByName,
      createdAt: null,
      createdBy: actor.uid,
      pendingSync: queuedOffline,
    },
    receiptNumber,
    remainingDebtEgp: nextSubRemaining,
    queuedOffline,
  };
}
