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
import { getCoachIdForUser, type UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  COACH_VALIDATION_LIMITS,
  PAYMENT_METHOD_LABELS_AR,
  type AttendanceRecord,
  type CoachCompensation,
  type CoachProfile,
  type CoachSalaryType,
  type DeliveredClassRecord,
  type EmployeeAdvance,
  type GymClass,
  type MemberProfile,
  type PaymentMethod,
  type PayrollItem,
  type PayrollRun,
} from '../types/gym';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import { allocateReceiptNumber } from './financeConfigService';
import { getCurrentCairoMonthKey } from './financeService';
import { getCairoNowParts } from './scheduleService';

const MONTH_KEY_REGEX = /^[0-9]{4}-[0-9]{2}$/;
const DATE_KEY_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const VALID_METHODS = new Set<PaymentMethod>(['cash', 'vodafone_cash', 'instapay', 'card']);
const VALID_SALARY_TYPES = new Set<CoachSalaryType>([
  'fixed',
  'commission_per_member',
  'commission_per_session',
  'mixed',
]);

function toIntEgp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value);
}

function assertAdminOnly(actor: UserAccount, featureLabel: string): void {
  if (actor.role !== 'admin') {
    throw new Error(`صلاحية ${featureLabel} مقتصرة على مدير النظام فقط.`);
  }
}

function assertAdminOrStaff(actor: UserAccount): void {
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('هذه العملية متاحة لمدير النظام وموظف الاستقبال فقط.');
  }
}

// ============================================================================
// 1. Coach & Staff Compensation Profiles (Admin-Only)
// ============================================================================

export interface EmployeePayrollCandidate {
  uid: string;
  fullName: string;
  role: 'coach' | 'staff';
  phone: string;
  active: boolean;
  activeAssignedMembersCount: number;
  deliveredSessionsCount: number;
  compensation: CoachCompensation | null;
  scheduledAdvanceDeductionEgp: number;
  totalRemainingAdvanceEgp: number;
}

export interface UpsertEmployeeCompensationInput {
  employeeUid: string;
  employeeName: string;
  employeeRole: 'coach' | 'staff';
  salaryType: CoachSalaryType;
  amountEgp: number; // fixed monthly salary OR per-unit rate (and commission rate for mixed)
  baseSalaryEgp?: number; // fixed monthly base when salaryType === 'mixed'
  commissionBasis?: 'member' | 'session'; // unit basis when salaryType === 'mixed'
  notes?: string;
}

export async function upsertEmployeeCompensationAdminOnly(
  actor: UserAccount,
  input: UpsertEmployeeCompensationInput
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إدارة رواتب الموظفين والمدربين');

  const employeeUid = input.employeeUid.trim();
  const employeeName = input.employeeName.trim();
  const employeeRole = input.employeeRole;
  const notes = (input.notes || '').trim();

  if (!employeeUid || employeeName.length < 2) {
    throw new Error('يرجى اختيار موظف أو مدرب صالح.');
  }
  if (employeeRole !== 'coach' && employeeRole !== 'staff') {
    throw new Error('دور الموظف غير صالح للرواتب.');
  }
  if (!VALID_SALARY_TYPES.has(input.salaryType)) {
    throw new Error('نوع الراتب أو العمولة غير صالح.');
  }
  if (notes.length > COACH_VALIDATION_LIMITS.compensationNotesMax) {
    throw new Error('الملاحظات طويلة جداً (الحد الأقصى 300 حرف).');
  }

  const amountEgp = toIntEgp(input.amountEgp);
  const baseSalaryEgp = toIntEgp(input.baseSalaryEgp ?? 0);
  const commissionBasis: 'member' | 'session' =
    input.salaryType === 'commission_per_member'
      ? 'member'
      : input.salaryType === 'commission_per_session'
        ? 'session'
        : input.commissionBasis === 'member'
          ? 'member'
          : 'session';

  if (amountEgp < 0 || amountEgp > COACH_VALIDATION_LIMITS.amountEgpMax) {
    throw new Error('قيمة الراتب أو العمولة يجب أن تكون عدداً صحيحاً بين 0 و 500,000 ج.م.');
  }
  if (baseSalaryEgp < 0 || baseSalaryEgp > COACH_VALIDATION_LIMITS.amountEgpMax) {
    throw new Error('الراتب الأساسي الثابت يجب أن يكون عدداً صحيحاً بين 0 و 500,000 ج.م.');
  }
  if (input.salaryType === 'mixed' && baseSalaryEgp <= 0 && amountEgp <= 0) {
    throw new Error('في النظام المختلط، يرجى إدخال الراتب الأساسي أو قيمة العمولة.');
  }

  const payload: Record<string, unknown> = {
    coachId: employeeUid,
    salaryType: input.salaryType,
    amountEgp,
    baseSalaryEgp: input.salaryType === 'mixed' ? baseSalaryEgp : input.salaryType === 'fixed' ? amountEgp : 0,
    commissionBasis,
    employeeRole,
    employeeName,
    notes,
    updatedAt: serverTimestamp(),
    updatedBy: actor.uid,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'coachCompensation', employeeUid), payload);

  const summaryDetail =
    input.salaryType === 'mixed'
      ? `راتب ثابت ${formatEGP(baseSalaryEgp)} + عمولة ${formatEGP(amountEgp)}/${commissionBasis === 'member' ? 'متدرب' : 'حصة'}`
      : `${COACH_SALARY_TYPE_LABELS_AR[input.salaryType]} بقيمة ${formatEGP(amountEgp)}`;

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'COACH_COMPENSATION_UPDATED',
    targetUid: employeeUid,
    targetLabel: `${employeeName} (${employeeRole === 'coach' ? 'مدرب' : 'موظف'})`,
    details: `تم تحديد نظام الراتب: ${summaryDetail}.`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `coachCompensation/${employeeUid}`
  );
}

// ============================================================================
// 2. Delivered Classes / Sessions Collection & Phase 4 Attendance Hook
// ============================================================================

export interface RecordDeliveredClassInput {
  coachId: string;
  coachName: string;
  classId?: string;
  classTitle: string;
  sessionDate?: string;
  sessionsCount?: number;
  source?: 'manual' | 'attendance';
  attendanceId?: string;
  notes?: string;
}

/**
 * Clean Phase 4 Attendance integration hook & manual entry for delivered coaching sessions.
 * Pre-aggregates into monthly payroll commission units automatically.
 */
export async function recordDeliveredClass(
  actor: UserAccount,
  input: RecordDeliveredClassInput
): Promise<{ record: DeliveredClassRecord; queuedOffline: boolean }> {
  assertAdminOrStaff(actor);

  const coachId = input.coachId.trim();
  const coachName = input.coachName.trim();
  const classId = (input.classId || '').trim();
  const classTitle = input.classTitle.trim();
  const sessionDate = (input.sessionDate || getCairoTodayKey()).trim();
  const monthKey = sessionDate.slice(0, 7);
  const sessionsCount = Math.trunc(input.sessionsCount ?? 1);
  const source: 'manual' | 'attendance' = input.source === 'attendance' ? 'attendance' : 'manual';
  const attendanceId = (input.attendanceId || '').trim();
  const notes = (input.notes || '').trim();

  if (!coachId || coachName.length < 2) {
    throw new Error('يرجى اختيار مدرب صالح.');
  }
  if (classTitle.length < 2 || classTitle.length > 100) {
    throw new Error('يرجى إدخال اسم الحصة أو الجلسة (من 2 إلى 100 حرف).');
  }
  if (!DATE_KEY_REGEX.test(sessionDate) || !MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('تاريخ تنفيذ الحصة غير صالح.');
  }
  if (!Number.isInteger(sessionsCount) || sessionsCount < 1 || sessionsCount > 50) {
    throw new Error('عدد الحصص يجب أن يكون رقماً صحيحاً بين 1 و 50.');
  }
  if (source === 'manual' && notes.length < 3) {
    throw new Error('يرجى كتابة سبب التعديل اليدوي للحصة (3 أحرف على الأقل).');
  }
  if (notes.length > 300) {
    throw new Error('الملاحظات أو سبب التعديل طويل جداً (الحد الأقصى 300 حرف).');
  }

  const deterministicId =
    source === 'attendance' && classId ? `${sessionDate}_${classId}_${coachId}` : '';
  const entryRef = deterministicId
    ? doc(db, 'deliveredClasses', deterministicId)
    : doc(collection(db, 'deliveredClasses'));
  const payload = {
    id: entryRef.id,
    coachId,
    coachName,
    classId,
    classTitle,
    sessionDate,
    monthKey,
    sessionsCount,
    source,
    attendanceId,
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
  batch.set(entryRef, payload);

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'CLASS_DELIVERED_LOGGED',
    targetUid: coachId,
    targetLabel: `${coachName} — ${classTitle}`,
    details: `${source === 'attendance' ? 'توثيق من الحضور' : 'تعديل يدوي'}: ${sessionsCount} حصة بتاريخ ${sessionDate}${notes ? ` — السبب/ملاحظة: ${notes}` : ''}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `deliveredClasses/${entryRef.id}`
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

function getDateKeyDayOfWeekCairo(dateKey: string): number {
  const parts = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  const utcDay = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0)).getUTCDay();
  return (utcDay + 1) % 7;
}

/**
 * Feeds monthly /deliveredClasses from verified coach attendance shifts + held weekly scheduled classes.
 * Uses deterministic doc IDs (${sessionDate}_${classId}_${coachId}) so no class is credited twice.
 */
export async function syncAttendanceDeliveredClassesForMonthAdminOnly(
  actor: UserAccount,
  monthKey: string = getCurrentCairoMonthKey()
): Promise<{ syncedCount: number; skippedExistingCount: number; checkedShiftsCount: number }> {
  assertAdminOnly(actor, 'مزامنة الحصص المنفّذة من سجل الحضور');
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('صيغة الشهر غير صالحة (YYYY-MM).');
  }

  const { todayKey, minutesSinceMidnight } = getCairoNowParts();
  const minDate = `${monthKey}-01`;
  const maxDate = `${monthKey}-31`;

  const [attSnap, classesSnap, existingDeliveredSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'attendance'),
        where('checkInDate', '>=', minDate),
        where('checkInDate', '<=', maxDate),
        limit(500)
      )
    ),
    getDocs(query(collection(db, 'classes'), where('active', '==', true), limit(300))),
    getDocs(query(collection(db, 'deliveredClasses'), where('monthKey', '==', monthKey), limit(500))),
  ]);

  const existingIds = new Set<string>(existingDeliveredSnap.docs.map((d) => d.id));
  const activeClasses = classesSnap.docs.map((d) => ({ ...(d.data() as GymClass), id: d.id }));

  // Map coachId::dateKey -> earliest valid coach shift attendance record
  const shiftMap = new Map<string, AttendanceRecord>();
  attSnap.docs.forEach((d) => {
    const rec = { ...(d.data() as AttendanceRecord), id: d.id };
    if (
      rec.status !== 'valid' ||
      rec.subjectRole !== 'coach' ||
      rec.checkInDate > todayKey
    ) {
      return;
    }
    const mapKey = `${rec.memberId}::${rec.checkInDate}`;
    const existing = shiftMap.get(mapKey);
    if (!existing || (rec.createdAt?.toMillis() ?? 0) < (existing.createdAt?.toMillis() ?? 0)) {
      shiftMap.set(mapKey, rec);
    }
  });

  interface PendingDelivered {
    id: string;
    coachId: string;
    coachName: string;
    classId: string;
    classTitle: string;
    sessionDate: string;
    attendanceId: string;
  }

  const toCreate: PendingDelivered[] = [];
  let skippedExistingCount = 0;

  shiftMap.forEach((attRec) => {
    const dayOfWeek = getDateKeyDayOfWeekCairo(attRec.checkInDate);
    const matchingClasses = activeClasses.filter(
      (c) =>
        c.coachId === attRec.memberId &&
        c.dayOfWeek === dayOfWeek &&
        (attRec.checkInDate < todayKey || minutesSinceMidnight >= c.startMinutes)
    );

    for (const cls of matchingClasses) {
      const detId = `${attRec.checkInDate}_${cls.id}_${attRec.memberId}`;
      if (existingIds.has(detId)) {
        skippedExistingCount += 1;
        continue;
      }
      existingIds.add(detId);
      toCreate.push({
        id: detId,
        coachId: attRec.memberId,
        coachName: attRec.memberName || cls.coachName,
        classId: cls.id,
        classTitle: cls.title,
        sessionDate: attRec.checkInDate,
        attendanceId: attRec.id,
      });
    }
  });

  if (toCreate.length === 0) {
    return {
      syncedCount: 0,
      skippedExistingCount,
      checkedShiftsCount: shiftMap.size,
    };
  }

  const actorName = actor.fullName || actor.username;
  const CHUNK = 150;
  for (let i = 0; i < toCreate.length; i += CHUNK) {
    const slice = toCreate.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const item of slice) {
      batch.set(doc(db, 'deliveredClasses', item.id), {
        id: item.id,
        coachId: item.coachId,
        coachName: item.coachName,
        classId: item.classId,
        classTitle: item.classTitle,
        sessionDate: item.sessionDate,
        monthKey,
        sessionsCount: 1,
        source: 'attendance',
        attendanceId: item.attendanceId,
        notes: 'توثيق تلقائي من حضور المدرب + حصة مجدولة',
        status: 'completed',
        voidReason: '',
        voidedAt: null,
        voidedBy: '',
        createdAt: serverTimestamp(),
        createdBy: actor.uid,
        createdByName: actorName,
      });
    }

    if (i === 0) {
      batch.set(doc(collection(db, 'auditLogs')), {
        actorUid: actor.uid,
        actorName,
        actorRole: 'admin',
        action: 'CLASS_DELIVERED_LOGGED',
        targetUid: monthKey,
        targetLabel: `مزامنة ${toCreate.length} حصة (${monthKey})`,
        details: `تغذية الحصص المنفّذة لشهر ${monthKey} من حضور المدربين والجدول (${toCreate.length} حصة جديدة، تخطي ${skippedExistingCount} موثّقة مسبقاً).`,
        createdAt: serverTimestamp(),
      });
    }

    await commitBatchWithSyncState(batch, OperationType.CREATE, `deliveredClasses/${monthKey}`);
  }

  return {
    syncedCount: toCreate.length,
    skippedExistingCount,
    checkedShiftsCount: shiftMap.size,
  };
}

export async function voidDeliveredClass(
  actor: UserAccount,
  record: DeliveredClassRecord,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إلغاء حصة منفّذة');
  if (record.status === 'voided') {
    throw new Error('هذا السجل ملغي بالفعل.');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3 || cleanReason.length > 300) {
    throw new Error('يرجى إدخال سبب الإلغاء (3 أحرف على الأقل).');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'deliveredClasses', record.id), {
    status: 'voided',
    voidReason: cleanReason,
    voidedAt: serverTimestamp(),
    voidedBy: actor.uid,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'CLASS_DELIVERED_VOIDED',
    targetUid: record.coachId,
    targetLabel: `${record.coachName} — ${record.classTitle}`,
    details: `إلغاء تسجيل ${record.sessionsCount} حصة بتاريخ ${record.sessionDate} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `deliveredClasses/${record.id}`
  );
}

export async function listDeliveredClassesForMonth(
  viewer: UserAccount,
  monthKey: string = getCurrentCairoMonthKey(),
  coachIdFilter?: string
): Promise<{ items: DeliveredClassRecord[]; fromCache: boolean }> {
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('صيغة الشهر غير صالحة (YYYY-MM).');
  }
  if (viewer.role !== 'admin' && viewer.role !== 'staff' && viewer.role !== 'coach') {
    return { items: [], fromCache: false };
  }

  try {
    // Single-field queries only (zero composite indexes!)
    const q =
      viewer.role === 'coach'
        ? query(
            collection(db, 'deliveredClasses'),
            where('coachId', '==', getCoachIdForUser(viewer)),
            limit(150)
          )
        : query(collection(db, 'deliveredClasses'), where('monthKey', '==', monthKey), limit(250));

    const snap = await getDocs(q);
    let items: DeliveredClassRecord[] = snap.docs
      .map((d) => ({
        ...(d.data() as DeliveredClassRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((item) => item.monthKey === monthKey);

    if (viewer.role !== 'coach' && coachIdFilter && coachIdFilter !== 'all') {
      items = items.filter((item) => item.coachId === coachIdFilter);
    }

    items.sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'deliveredClasses');
    throw error;
  }
}

export async function getCoachDeliveredClassesCountForMonth(
  viewer: UserAccount,
  monthKey: string,
  coachId: string
): Promise<number> {
  const { items } = await listDeliveredClassesForMonth(viewer, monthKey, coachId);
  return items.reduce(
    (sum, item) => (item.status === 'completed' ? sum + item.sessionsCount : sum),
    0
  );
}

// ============================================================================
// 3. Employee Advances (سلف) — Admin Full; Coach Own ONLY; Staff DENIED
// ============================================================================

export async function listAdvances(
  viewer: UserAccount,
  options: { employeeUid?: string } = {}
): Promise<{ items: EmployeeAdvance[]; fromCache: boolean }> {
  if (viewer.role !== 'admin' && viewer.role !== 'coach') {
    return { items: [], fromCache: false };
  }

  try {
    const q =
      viewer.role === 'coach'
        ? query(
            collection(db, 'advances'),
            where('employeeUid', '==', getCoachIdForUser(viewer)),
            limit(100)
          )
        : options.employeeUid && options.employeeUid !== 'all'
          ? query(collection(db, 'advances'), where('employeeUid', '==', options.employeeUid), limit(100))
          : query(collection(db, 'advances'), limit(200));

    const snap = await getDocs(q);
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as EmployeeAdvance),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => b.advanceDate.localeCompare(a.advanceDate));

    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'advances');
    throw error;
  }
}

export interface RecordAdvanceInput {
  employeeUid: string;
  employeeName: string;
  employeeRole: 'coach' | 'staff';
  amountEgp: number;
  monthlyDeductionEgp: number;
  advanceDate?: string;
  method: PaymentMethod;
  notes?: string;
}

export async function recordEmployeeAdvance(
  actor: UserAccount,
  input: RecordAdvanceInput
): Promise<{ record: EmployeeAdvance; queuedOffline: boolean }> {
  assertAdminOnly(actor, 'تسجيل سلف المدربين والموظفين');

  const employeeUid = input.employeeUid.trim();
  const employeeName = input.employeeName.trim();
  const employeeRole = input.employeeRole;
  const amountEgp = toIntEgp(input.amountEgp);
  const monthlyDeductionEgp = toIntEgp(input.monthlyDeductionEgp);
  const advanceDate = (input.advanceDate || getCairoTodayKey()).trim();
  const notes = (input.notes || '').trim();

  if (!employeeUid || employeeName.length < 2) {
    throw new Error('يرجى اختيار موظف أو مدرب صالح.');
  }
  if (employeeRole !== 'coach' && employeeRole !== 'staff') {
    throw new Error('دور الموظف غير صالح.');
  }
  if (amountEgp <= 0 || amountEgp > 500000) {
    throw new Error('قيمة السلفة يجب أن تكون رقماً صحيحاً بين 1 و 500,000 ج.م.');
  }
  if (monthlyDeductionEgp <= 0 || monthlyDeductionEgp > amountEgp) {
    throw new Error('قيمة القسط الشهري للسلفة يجب أن تكون بين 1 ج.م وإجمالي السلفة.');
  }
  if (!DATE_KEY_REGEX.test(advanceDate)) {
    throw new Error('تاريخ صرف السلفة غير صالح.');
  }
  if (!VALID_METHODS.has(input.method)) {
    throw new Error('طريقة صرف السلفة غير صالحة.');
  }
  if (notes.length > 300) {
    throw new Error('الملاحظات طويلة جداً (الحد الأقصى 300 حرف).');
  }

  const advRef = doc(collection(db, 'advances'));
  const payload = {
    id: advRef.id,
    employeeUid,
    employeeName,
    employeeRole,
    amountEgp,
    monthlyDeductionEgp,
    remainingEgp: amountEgp,
    advanceDate,
    method: input.method,
    notes,
    status: 'active' as const,
    voidReason: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor.uid,
  };

  const batch = writeBatch(db);
  batch.set(advRef, payload);

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'ADVANCE_RECORDED',
    targetUid: employeeUid,
    targetLabel: employeeName,
    details: `صرف سلفة بقيمة ${formatEGP(amountEgp)} (خصم شهري ${formatEGP(monthlyDeductionEgp)}) عبر ${PAYMENT_METHOD_LABELS_AR[input.method]} بتاريخ ${advanceDate}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `advances/${advRef.id}`
  );

  return {
    record: {
      ...payload,
      createdAt: null,
      updatedAt: null,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function voidEmployeeAdvance(
  actor: UserAccount,
  advance: EmployeeAdvance,
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إلغاء سلفة موظف');
  if (advance.status === 'voided') {
    throw new Error('هذه السلفة ملغاة بالفعل.');
  }
  if (advance.remainingEgp < advance.amountEgp) {
    throw new Error(
      'تم خصم جزء من هذه السلفة في كشف راتب مدفوع بالفعل. يجب عكس كشف الراتب المرتبط أولاً قبل إلغاء السلفة.'
    );
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3 || cleanReason.length > 300) {
    throw new Error('يرجى إدخال سبب الإلغاء (3 أحرف على الأقل).');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'advances', advance.id), {
    status: 'voided',
    voidReason: cleanReason,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'ADVANCE_VOIDED',
    targetUid: advance.employeeUid,
    targetLabel: advance.employeeName,
    details: `عكس سلفة بقيمة ${formatEGP(advance.amountEgp)} — السبب: ${cleanReason}`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `advances/${advance.id}`);
}

export function computeScheduledAdvanceDeduction(
  advances: EmployeeAdvance[],
  employeeUid: string,
  maxDeductibleEgp: number
): number {
  const scheduled = advances
    .filter((a) => a.employeeUid === employeeUid && a.status === 'active' && a.remainingEgp > 0)
    .reduce((sum, a) => sum + Math.min(a.remainingEgp, a.monthlyDeductionEgp), 0);
  return Math.max(0, Math.min(toIntEgp(scheduled), Math.max(0, toIntEgp(maxDeductibleEgp))));
}

// ============================================================================
// 4. Monthly Payroll Run & Per-Person Payroll Items (STRICTLY ADMIN-ONLY)
// ============================================================================

export interface LoadedPayrollWorkspace {
  monthKey: string;
  run: PayrollRun | null;
  items: PayrollItem[];
  employees: EmployeePayrollCandidate[];
  advances: EmployeeAdvance[];
  deliveredClasses: DeliveredClassRecord[];
  fromCache: boolean;
}

export async function loadPayrollWorkspaceAdminOnly(
  actor: UserAccount,
  monthKey: string = getCurrentCairoMonthKey()
): Promise<LoadedPayrollWorkspace> {
  assertAdminOnly(actor, 'مسير الرواتب الشهرية');
  if (!MONTH_KEY_REGEX.test(monthKey)) {
    throw new Error('صيغة الشهر غير صالحة (YYYY-MM).');
  }

  try {
    const [
      coachUsersSnap,
      staffUsersSnap,
      coachesSnap,
      compSnap,
      membersSnap,
      deliveredSnap,
      advancesSnap,
      runSnap,
      itemsSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'users'), where('role', '==', 'coach'), limit(150))),
      getDocs(query(collection(db, 'users'), where('role', '==', 'staff'), limit(150))),
      getDocs(query(collection(db, 'coaches'), limit(150))),
      getDocs(query(collection(db, 'coachCompensation'), limit(200))),
      getDocs(query(collection(db, 'members'), where('active', '==', true), limit(500))),
      getDocs(query(collection(db, 'deliveredClasses'), where('monthKey', '==', monthKey), limit(250))),
      getDocs(query(collection(db, 'advances'), limit(200))),
      getDoc(doc(db, 'payrollRuns', monthKey)),
      getDocs(query(collection(db, 'payrollItems'), where('monthKey', '==', monthKey), limit(250))),
    ]);

    const coachProfilesMap = new Map<string, CoachProfile>();
    coachesSnap.docs.forEach((d) => {
      coachProfilesMap.set(d.id, { ...(d.data() as CoachProfile), id: d.id });
    });

    const compMap = new Map<string, CoachCompensation>();
    compSnap.docs.forEach((d) => {
      compMap.set(d.id, { ...(d.data() as CoachCompensation), coachId: d.id });
    });

    const activeMembersByCoach = new Map<string, number>();
    membersSnap.docs.forEach((d) => {
      const m = d.data() as MemberProfile;
      if (
        m.assignedCoachId &&
        (m.subscriptionStatus === 'active' || m.subscriptionStatus === 'expiring')
      ) {
        activeMembersByCoach.set(
          m.assignedCoachId,
          (activeMembersByCoach.get(m.assignedCoachId) ?? 0) + 1
        );
      }
    });

    const deliveredClasses: DeliveredClassRecord[] = deliveredSnap.docs
      .map((d) => ({
        ...(d.data() as DeliveredClassRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));

    const deliveredCountByCoach = new Map<string, number>();
    deliveredClasses.forEach((dc) => {
      if (dc.status === 'completed') {
        deliveredCountByCoach.set(
          dc.coachId,
          (deliveredCountByCoach.get(dc.coachId) ?? 0) + dc.sessionsCount
        );
      }
    });

    const advances: EmployeeAdvance[] = advancesSnap.docs
      .map((d) => ({
        ...(d.data() as EmployeeAdvance),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => b.advanceDate.localeCompare(a.advanceDate));

    const employeeMap = new Map<string, EmployeePayrollCandidate>();

    const registerUser = (u: UserAccount, role: 'coach' | 'staff') => {
      const entityId = role === 'coach' ? getCoachIdForUser(u) : u.uid;
      const coachProf = role === 'coach' ? coachProfilesMap.get(entityId) : undefined;
      const comp = compMap.get(entityId) ?? null;
      const activeAssignedMembersCount =
        role === 'coach'
          ? activeMembersByCoach.get(entityId) ?? 0
          : 0;
      const deliveredSessionsCount = role === 'coach' ? deliveredCountByCoach.get(entityId) ?? 0 : 0;

      const empAdvances = advances.filter(
        (a) => a.employeeUid === entityId && a.status === 'active' && a.remainingEgp > 0
      );
      const totalRemainingAdvanceEgp = empAdvances.reduce((s, a) => s + a.remainingEgp, 0);
      const scheduledAdvanceDeductionEgp = empAdvances.reduce(
        (s, a) => s + Math.min(a.remainingEgp, a.monthlyDeductionEgp),
        0
      );

      employeeMap.set(entityId, {
        uid: entityId,
        fullName: coachProf?.fullName || u.fullName || u.username,
        role,
        phone: coachProf?.phone || u.phone || '',
        active: u.active && (coachProf ? coachProf.active : true),
        activeAssignedMembersCount,
        deliveredSessionsCount,
        compensation: comp,
        scheduledAdvanceDeductionEgp,
        totalRemainingAdvanceEgp,
      });
    };

    coachUsersSnap.docs.forEach((d) => registerUser(d.data() as UserAccount, 'coach'));
    staffUsersSnap.docs.forEach((d) => registerUser(d.data() as UserAccount, 'staff'));

    // Also include any operational coach profiles that might exist directly in /coaches
    coachProfilesMap.forEach((cp, id) => {
      if (!employeeMap.has(id)) {
        const comp = compMap.get(id) ?? null;
        const empAdvances = advances.filter(
          (a) => a.employeeUid === id && a.status === 'active' && a.remainingEgp > 0
        );
        employeeMap.set(id, {
          uid: id,
          fullName: cp.fullName,
          role: 'coach',
          phone: cp.phone,
          active: cp.active,
          activeAssignedMembersCount: activeMembersByCoach.get(id) ?? 0,
          deliveredSessionsCount: deliveredCountByCoach.get(id) ?? 0,
          compensation: comp,
          scheduledAdvanceDeductionEgp: empAdvances.reduce(
            (s, a) => s + Math.min(a.remainingEgp, a.monthlyDeductionEgp),
            0
          ),
          totalRemainingAdvanceEgp: empAdvances.reduce((s, a) => s + a.remainingEgp, 0),
        });
      }
    });

    const employees = Array.from(employeeMap.values()).sort((a, b) => {
      if (a.role !== b.role) return a.role === 'coach' ? -1 : 1;
      return a.fullName.localeCompare(b.fullName, 'ar');
    });

    const run: PayrollRun | null = runSnap.exists()
      ? ({ ...(runSnap.data() as PayrollRun), id: runSnap.id } as PayrollRun)
      : null;

    const items: PayrollItem[] = itemsSnap.docs
      .map((d) => ({
        ...(d.data() as PayrollItem),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'ar'));

    return {
      monthKey,
      run,
      items,
      employees,
      advances,
      deliveredClasses,
      fromCache: itemsSnap.metadata.fromCache || compSnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payrollRuns');
    throw error;
  }
}

function computeEmployeeBreakdown(
  emp: EmployeePayrollCandidate,
  advances: EmployeeAdvance[],
  bonusEgp = 0,
  deductionEgp = 0
): {
  salaryType: CoachSalaryType;
  commissionBasis: 'member' | 'session' | 'none';
  baseAmountEgp: number;
  commissionUnits: number;
  commissionRateEgp: number;
  commissionTotalEgp: number;
  advanceDeductionEgp: number;
  netAmountEgp: number;
} {
  const comp = emp.compensation;
  const salaryType: CoachSalaryType = comp?.salaryType ?? 'fixed';

  let commissionBasis: 'member' | 'session' | 'none' = 'none';
  let baseAmountEgp = 0;
  let commissionUnits = 0;
  let commissionRateEgp = 0;

  if (comp) {
    if (comp.salaryType === 'fixed') {
      baseAmountEgp = toIntEgp(comp.amountEgp);
    } else if (comp.salaryType === 'commission_per_member') {
      commissionBasis = 'member';
      commissionUnits = emp.activeAssignedMembersCount;
      commissionRateEgp = toIntEgp(comp.amountEgp);
    } else if (comp.salaryType === 'commission_per_session') {
      commissionBasis = 'session';
      commissionUnits = emp.deliveredSessionsCount;
      commissionRateEgp = toIntEgp(comp.amountEgp);
    } else {
      // 'mixed': monthly fixed baseSalaryEgp + commission per member or session
      baseAmountEgp = toIntEgp(comp.baseSalaryEgp ?? 0);
      commissionBasis = comp.commissionBasis === 'member' ? 'member' : 'session';
      commissionUnits =
        commissionBasis === 'member' ? emp.activeAssignedMembersCount : emp.deliveredSessionsCount;
      commissionRateEgp = toIntEgp(comp.amountEgp);
    }
  }

  const commissionTotalEgp = toIntEgp(commissionUnits * commissionRateEgp);
  const maxBeforeAdvance = Math.max(
    0,
    baseAmountEgp + commissionTotalEgp + toIntEgp(bonusEgp) - toIntEgp(deductionEgp)
  );
  const advanceDeductionEgp = computeScheduledAdvanceDeduction(advances, emp.uid, maxBeforeAdvance);
  const netAmountEgp = Math.max(0, maxBeforeAdvance - advanceDeductionEgp);

  return {
    salaryType,
    commissionBasis,
    baseAmountEgp,
    commissionUnits,
    commissionRateEgp,
    commissionTotalEgp,
    advanceDeductionEgp,
    netAmountEgp,
  };
}

/**
 * Generates or refreshes the monthly payroll run (/payrollRuns/{YYYY-MM}) and its
 * per-employee /payrollItems documents, keeping any already paid/voided items immutable.
 */
export async function generateOrRefreshPayrollRunAdminOnly(
  actor: UserAccount,
  workspace: LoadedPayrollWorkspace,
  notes = ''
): Promise<{ generatedCount: number; queuedOffline: boolean }> {
  assertAdminOnly(actor, 'إصدار وتحديث مسير الرواتب');

  const { monthKey, run, items, employees, advances } = workspace;
  const existingItemByEmployee = new Map<string, PayrollItem>();
  items.forEach((it) => existingItemByEmployee.set(it.employeeUid, it));

  const eligibleEmployees = employees.filter(
    (emp) => emp.active || emp.compensation !== null || existingItemByEmployee.has(emp.uid)
  );

  if (eligibleEmployees.length === 0) {
    throw new Error('لا يوجد مدربون أو موظفون نشطون لإنشاء مسير الرواتب.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  let totalNetEgp = 0;
  let totalPaidEgp = 0;
  let activeItemsCount = 0;
  let paidCount = 0;
  let generatedCount = 0;

  for (const emp of eligibleEmployees) {
    const itemId = `${monthKey}_${emp.uid}`;
    const existing = existingItemByEmployee.get(emp.uid);

    if (existing && (existing.status === 'paid' || existing.status === 'voided')) {
      if (existing.status === 'paid') {
        totalNetEgp += existing.netAmountEgp;
        totalPaidEgp += existing.netAmountEgp;
        activeItemsCount += 1;
        paidCount += 1;
      }
      continue;
    }

    const preserveBonus = existing?.bonusEgp ?? 0;
    const preserveDeduction = existing?.deductionEgp ?? 0;
    const preserveReason =
      preserveBonus > 0 || preserveDeduction > 0
        ? existing?.adjustmentReason?.trim().length && existing.adjustmentReason.trim().length >= 3
          ? existing.adjustmentReason.trim()
          : 'تعديل مسير سابق'
        : existing?.adjustmentReason ?? '';

    const breakdown = computeEmployeeBreakdown(emp, advances, preserveBonus, preserveDeduction);

    // Skip employees with 0 salary, no compensation, and no existing draft unless they have a balance
    if (!emp.compensation && !existing && breakdown.netAmountEgp === 0 && emp.totalRemainingAdvanceEgp === 0) {
      continue;
    }

    totalNetEgp += breakdown.netAmountEgp;
    activeItemsCount += 1;
    generatedCount += 1;

    if (existing) {
      batch.update(doc(db, 'payrollItems', existing.id), {
        salaryType: breakdown.salaryType,
        commissionBasis: breakdown.commissionBasis,
        baseAmountEgp: breakdown.baseAmountEgp,
        commissionUnits: breakdown.commissionUnits,
        commissionRateEgp: breakdown.commissionRateEgp,
        commissionTotalEgp: breakdown.commissionTotalEgp,
        bonusEgp: preserveBonus,
        deductionEgp: preserveDeduction,
        advanceDeductionEgp: breakdown.advanceDeductionEgp,
        adjustmentReason: preserveReason,
        netAmountEgp: breakdown.netAmountEgp,
        updatedAt: now,
      });
    } else {
      batch.set(doc(db, 'payrollItems', itemId), {
        id: itemId,
        runId: monthKey,
        monthKey,
        employeeUid: emp.uid,
        employeeName: emp.fullName,
        employeeRole: emp.role,
        salaryType: breakdown.salaryType,
        commissionBasis: breakdown.commissionBasis,
        baseAmountEgp: breakdown.baseAmountEgp,
        commissionUnits: breakdown.commissionUnits,
        commissionRateEgp: breakdown.commissionRateEgp,
        commissionTotalEgp: breakdown.commissionTotalEgp,
        bonusEgp: 0,
        deductionEgp: 0,
        advanceDeductionEgp: breakdown.advanceDeductionEgp,
        adjustmentReason: '',
        netAmountEgp: breakdown.netAmountEgp,
        status: 'draft',
        paymentMethod: 'cash',
        paidDate: '',
        receiptNumber: '',
        voidReason: '',
        createdAt: now,
        updatedAt: now,
        createdBy: actor.uid,
      });
    }
  }

  const nextRunStatus: 'draft' | 'finalized' =
    activeItemsCount > 0 && paidCount === activeItemsCount ? 'finalized' : 'draft';
  const cleanNotes = notes.trim().slice(0, 400);

  if (run) {
    batch.update(doc(db, 'payrollRuns', monthKey), {
      status: nextRunStatus,
      totalNetEgp: toIntEgp(totalNetEgp),
      totalPaidEgp: toIntEgp(totalPaidEgp),
      itemsCount: activeItemsCount,
      notes: cleanNotes || run.notes || '',
      updatedAt: now,
    });
  } else {
    batch.set(doc(db, 'payrollRuns', monthKey), {
      id: monthKey,
      monthKey,
      status: nextRunStatus,
      totalNetEgp: toIntEgp(totalNetEgp),
      totalPaidEgp: toIntEgp(totalPaidEgp),
      itemsCount: activeItemsCount,
      notes: cleanNotes,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'PAYROLL_RUN_CREATED',
    targetUid: monthKey,
    targetLabel: `مسير رواتب ${monthKey}`,
    details: `${run ? 'تحديث' : 'إصدار'} مسير رواتب شهر ${monthKey} (${activeItemsCount} بنود، الصافي الإجمالي ${formatEGP(totalNetEgp)}).`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    `payrollRuns/${monthKey}`
  );
  return { generatedCount, queuedOffline };
}

export interface UpdatePayrollAdjustmentInput {
  bonusEgp: number;
  deductionEgp: number;
  advanceDeductionEgp: number;
  adjustmentReason: string;
  commissionUnits?: number;
}

export async function updatePayrollItemAdjustmentAdminOnly(
  actor: UserAccount,
  item: PayrollItem,
  run: PayrollRun,
  allItems: PayrollItem[],
  maxAdvanceRemainingEgp: number,
  input: UpdatePayrollAdjustmentInput
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'تعديل بنود كشف الراتب');
  if (item.status !== 'draft') {
    throw new Error('لا يمكن تعديل بند راتب بعد صرفه أو إلغائه.');
  }

  const bonusEgp = toIntEgp(input.bonusEgp);
  const deductionEgp = toIntEgp(input.deductionEgp);
  const advanceDeductionEgp = toIntEgp(input.advanceDeductionEgp);
  const adjustmentReason = input.adjustmentReason.trim();
  const commissionUnits =
    typeof input.commissionUnits === 'number' && Number.isFinite(input.commissionUnits)
      ? Math.max(0, Math.min(5000, Math.trunc(input.commissionUnits)))
      : item.commissionUnits;

  if (bonusEgp < 0 || bonusEgp > 500000) {
    throw new Error('المكافأة يجب أن تكون رقماً صحيحاً غير سالب.');
  }
  if (deductionEgp < 0 || deductionEgp > 500000) {
    throw new Error('الخصم يجب أن يكون رقماً صحيحاً غير سالب.');
  }
  if (advanceDeductionEgp < 0 || advanceDeductionEgp > maxAdvanceRemainingEgp) {
    throw new Error(`خصم السلفة لا يمكن أن يتجاوز رصيد السلف المتبقي (${formatEGP(maxAdvanceRemainingEgp)}).`);
  }
  if ((bonusEgp > 0 || deductionEgp > 0) && adjustmentReason.length < 3) {
    throw new Error('يرجى كتابة سبب واضح للمكافأة أو الخصم (3 أحرف على الأقل).');
  }

  const commissionTotalEgp = toIntEgp(commissionUnits * item.commissionRateEgp);
  const netAmountEgp =
    item.baseAmountEgp + commissionTotalEgp + bonusEgp - deductionEgp - advanceDeductionEgp;

  if (netAmountEgp < 0 || netAmountEgp > 1000000) {
    throw new Error('صافي الراتب لا يمكن أن يكون سالباً. راجع الخصومات أو قسط السلفة.');
  }

  const nextTotalNetEgp = allItems.reduce((sum, cur) => {
    if (cur.status === 'voided') return sum;
    if (cur.id === item.id) return sum + netAmountEgp;
    return sum + cur.netAmountEgp;
  }, 0);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'payrollItems', item.id), {
    commissionUnits,
    commissionTotalEgp,
    bonusEgp,
    deductionEgp,
    advanceDeductionEgp,
    adjustmentReason,
    netAmountEgp,
    updatedAt: now,
  });

  batch.update(doc(db, 'payrollRuns', run.id), {
    totalNetEgp: toIntEgp(nextTotalNetEgp),
    updatedAt: now,
  });

  return commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `payrollItems/${item.id}`
  );
}

export interface MarkPayrollItemPaidInput {
  paymentMethod: PaymentMethod;
  paidDate: string;
}

export async function markPayrollItemPaidAdminOnly(
  actor: UserAccount,
  item: PayrollItem,
  run: PayrollRun,
  allItems: PayrollItem[],
  employeeAdvances: EmployeeAdvance[],
  input: MarkPayrollItemPaidInput
): Promise<{ receiptNumber: string; queuedOffline: boolean }> {
  assertAdminOnly(actor, 'صرف مستحقات الرواتب');
  if (item.status !== 'draft') {
    throw new Error('هذا البند مدفوع أو ملغي بالفعل.');
  }
  if (!VALID_METHODS.has(input.paymentMethod)) {
    throw new Error('طريقة الدفع غير صالحة.');
  }
  const paidDate = (input.paidDate || getCairoTodayKey()).trim();
  if (!DATE_KEY_REGEX.test(paidDate)) {
    throw new Error('تاريخ الصرف غير صالح.');
  }

  // Verify active advance balance still covers advanceDeductionEgp
  const activeAdvances = employeeAdvances
    .filter((a) => a.employeeUid === item.employeeUid && a.status === 'active' && a.remainingEgp > 0)
    .sort((a, b) => a.advanceDate.localeCompare(b.advanceDate));
  const totalRemaining = activeAdvances.reduce((s, a) => s + a.remainingEgp, 0);
  if (item.advanceDeductionEgp > totalRemaining) {
    throw new Error('رصيد السلف القائم تغير وأصبح أقل من قيمة الخصم المجدولة. يرجى تحديث المسير.');
  }

  const { receiptNumber } = await allocateReceiptNumber();
  const paidMonthKey = paidDate.slice(0, 7);
  const netAmountEgp = toIntEgp(item.netAmountEgp);

  const nonVoidedItems = allItems.filter((i) => i.status !== 'voided');
  const nextTotalPaidEgp = nonVoidedItems.reduce(
    (sum, i) => (i.id === item.id || i.status === 'paid' ? sum + i.netAmountEgp : sum),
    0
  );
  const allNonVoidedPaid = nonVoidedItems.every((i) => i.id === item.id || i.status === 'paid');

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'payrollItems', item.id), {
    status: 'paid',
    paymentMethod: input.paymentMethod,
    paidDate,
    receiptNumber,
    updatedAt: now,
  });

  // Apply automatic advance deduction FIFO across active advances
  let remainingToDeduct = item.advanceDeductionEgp;
  for (const adv of activeAdvances) {
    if (remainingToDeduct <= 0) break;
    const applied = Math.min(adv.remainingEgp, remainingToDeduct);
    const nextRem = adv.remainingEgp - applied;
    batch.update(doc(db, 'advances', adv.id), {
      remainingEgp: nextRem,
      status: nextRem === 0 ? 'settled' : 'active',
      updatedAt: now,
    });
    remainingToDeduct -= applied;
  }

  batch.update(doc(db, 'payrollRuns', run.id), {
    totalPaidEgp: toIntEgp(nextTotalPaidEgp),
    status: allNonVoidedPaid ? 'finalized' : 'draft',
    updatedAt: now,
  });

  if (netAmountEgp > 0) {
    batch.set(
      doc(db, 'summary', 'finance'),
      {
        totalCoachPayoutsEgp: increment(netAmountEgp),
        updatedAt: now,
      },
      { merge: true }
    );

    const dailyRollup: Record<string, unknown> = {
      periodKey: paidDate,
      coachPayoutsEgp: increment(netAmountEgp),
      updatedAt: now,
    };
    const monthlyRollup: Record<string, unknown> = {
      periodKey: paidMonthKey,
      coachPayoutsEgp: increment(netAmountEgp),
      updatedAt: now,
    };
    if (input.paymentMethod === 'cash') {
      dailyRollup.coachPayoutsCashEgp = increment(netAmountEgp);
      monthlyRollup.coachPayoutsCashEgp = increment(netAmountEgp);
    }

    batch.set(doc(db, 'financeDaily', paidDate), dailyRollup, { merge: true });
    batch.set(doc(db, 'financeMonthly', paidMonthKey), monthlyRollup, { merge: true });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'COACH_PAYOUT_RECORDED',
    targetUid: item.employeeUid,
    targetLabel: `${item.employeeName} (${item.monthKey})`,
    details: `صرف راتب ${item.employeeName} عن شهر ${item.monthKey} — صافي ${formatEGP(netAmountEgp)} (خصم سلف ${formatEGP(item.advanceDeductionEgp)}) عبر ${PAYMENT_METHOD_LABELS_AR[input.paymentMethod]} — إيصال ${receiptNumber}`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `payrollItems/${item.id}`
  );

  return { receiptNumber, queuedOffline };
}

export async function voidPayrollItemAdminOnly(
  actor: UserAccount,
  item: PayrollItem,
  run: PayrollRun,
  allItems: PayrollItem[],
  employeeAdvances: EmployeeAdvance[],
  reason: string
): Promise<{ queuedOffline: boolean }> {
  assertAdminOnly(actor, 'عكس وإلغاء بند راتب');
  if (item.status === 'voided') {
    throw new Error('هذا البند ملغي بالفعل.');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3 || cleanReason.length > 300) {
    throw new Error('يرجى إدخال سبب الإلغاء (3 أحرف على الأقل).');
  }

  const wasPaid = item.status === 'paid';
  const netAmountEgp = toIntEgp(item.netAmountEgp);
  const paidDate = item.paidDate || getCairoTodayKey();
  const paidMonthKey = paidDate.slice(0, 7);

  const remainingNonVoided = allItems.filter((i) => i.id !== item.id && i.status !== 'voided');
  const nextTotalNetEgp = remainingNonVoided.reduce((s, i) => s + i.netAmountEgp, 0);
  const nextTotalPaidEgp = remainingNonVoided.reduce(
    (s, i) => (i.status === 'paid' ? s + i.netAmountEgp : s),
    0
  );

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'payrollItems', item.id), {
    status: 'voided',
    voidReason: cleanReason,
    updatedAt: now,
  });

  if (wasPaid && item.advanceDeductionEgp > 0) {
    // Restore deducted amount to settled/active advances LIFO
    let toRestore = item.advanceDeductionEgp;
    const paidOffAdvances = employeeAdvances
      .filter((a) => a.employeeUid === item.employeeUid && a.status !== 'voided' && a.remainingEgp < a.amountEgp)
      .sort((a, b) => b.advanceDate.localeCompare(a.advanceDate));

    for (const adv of paidOffAdvances) {
      if (toRestore <= 0) break;
      const maxRestore = adv.amountEgp - adv.remainingEgp;
      const restored = Math.min(maxRestore, toRestore);
      batch.update(doc(db, 'advances', adv.id), {
        remainingEgp: adv.remainingEgp + restored,
        status: 'active',
        updatedAt: now,
      });
      toRestore -= restored;
    }
  }

  batch.update(doc(db, 'payrollRuns', run.id), {
    status: 'draft',
    totalNetEgp: toIntEgp(nextTotalNetEgp),
    totalPaidEgp: toIntEgp(nextTotalPaidEgp),
    itemsCount: remainingNonVoided.length,
    updatedAt: now,
  });

  if (wasPaid && netAmountEgp > 0) {
    batch.set(
      doc(db, 'summary', 'finance'),
      {
        totalCoachPayoutsEgp: increment(-netAmountEgp),
        updatedAt: now,
      },
      { merge: true }
    );

    const dailyRollup: Record<string, unknown> = {
      periodKey: paidDate,
      coachPayoutsEgp: increment(-netAmountEgp),
      updatedAt: now,
    };
    const monthlyRollup: Record<string, unknown> = {
      periodKey: paidMonthKey,
      coachPayoutsEgp: increment(-netAmountEgp),
      updatedAt: now,
    };
    if (item.paymentMethod === 'cash') {
      dailyRollup.coachPayoutsCashEgp = increment(-netAmountEgp);
      monthlyRollup.coachPayoutsCashEgp = increment(-netAmountEgp);
    }

    batch.set(doc(db, 'financeDaily', paidDate), dailyRollup, { merge: true });
    batch.set(doc(db, 'financeMonthly', paidMonthKey), monthlyRollup, { merge: true });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: 'admin',
    action: 'COACH_PAYOUT_VOIDED',
    targetUid: item.employeeUid,
    targetLabel: `${item.employeeName} (${item.monthKey})`,
    details: `عكس ${wasPaid ? 'صرف ' : ''}بند راتب ${item.employeeName} عن ${item.monthKey} (${formatEGP(netAmountEgp)}) — السبب: ${cleanReason}`,
    createdAt: now,
  });

  return commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `payrollItems/${item.id}`
  );
}

// ============================================================================
// 5. Coach Own Earnings Statement (STRICTLY Coach Reads Own ONLY)
// ============================================================================

export interface CoachOwnEarningsData {
  statements: PayrollItem[];
  advances: EmployeeAdvance[];
  deliveredClasses: DeliveredClassRecord[];
  fromCache: boolean;
}

export async function loadCoachOwnEarningsStatement(
  coachUser: UserAccount
): Promise<CoachOwnEarningsData> {
  if (coachUser.role !== 'coach') {
    throw new Error('هذه الصفحة مخصصة لعرض كشف مستحقات المدرب الخاصة فقط.');
  }

  const coachEntityId = getCoachIdForUser(coachUser);
  try {
    const [itemsSnap, advancesSnap, deliveredSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'payrollItems'), where('employeeUid', '==', coachEntityId), limit(60))
      ),
      getDocs(
        query(collection(db, 'advances'), where('employeeUid', '==', coachEntityId), limit(60))
      ),
      getDocs(
        query(collection(db, 'deliveredClasses'), where('coachId', '==', coachEntityId), limit(120))
      ),
    ]);

    const statements: PayrollItem[] = itemsSnap.docs
      .map((d) => ({
        ...(d.data() as PayrollItem),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    const advances: EmployeeAdvance[] = advancesSnap.docs
      .map((d) => ({
        ...(d.data() as EmployeeAdvance),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => b.advanceDate.localeCompare(a.advanceDate));

    const deliveredClasses: DeliveredClassRecord[] = deliveredSnap.docs
      .map((d) => ({
        ...(d.data() as DeliveredClassRecord),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));

    return {
      statements,
      advances,
      deliveredClasses,
      fromCache: itemsSnap.metadata.fromCache || advancesSnap.metadata.fromCache,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `payrollItems/${coachUser.uid}`);
    throw error;
  }
}
