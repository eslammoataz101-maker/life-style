import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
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
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import {
  POINTS_VALIDATION_LIMITS,
  REWARD_TYPE_LABELS_AR,
  resolvePointsSettings,
  type MemberPointsSummary,
  type PointsLedgerEntry,
  type PointsSettings,
  type RewardItem,
  type RewardRedemptionRecord,
  type RewardRedemptionStatus,
  type RewardType,
  type VoucherRecord,
  type VoucherStatus,
} from '../types/gym';
import { buildNotificationDocData } from '../utils/notificationHelpers';
import { getCairoTodayKey } from '../utils/validation';
import { getPointsSettings } from './pointsService';
import { addDaysToDateKey, diffDaysBetweenKeys } from './subscriptionsService';

function assertActiveAdmin(actor: UserAccount): void {
  if (!actor.active) {
    throw new Error('حسابك غير مفعّل.');
  }
  if (actor.role !== 'admin') {
    throw new Error('هذه العملية متاحة لمدير النظام فقط.');
  }
}

function assertActiveAdminOrStaff(actor: UserAccount): 'admin' | 'staff' {
  if (!actor.active) {
    throw new Error('حسابك غير مفعّل.');
  }
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('هذه العملية متاحة للإدارة أو موظفي الاستقبال فقط.');
  }
  return actor.role;
}

function assertActiveUser(actor: UserAccount): void {
  if (!actor.active) {
    throw new Error('حسابك غير مفعّل.');
  }
}

function assertIntRange(value: number, min: number, max: number, labelAr: string): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`${labelAr} يجب أن يكون عدداً صحيحاً بين ${min} و ${max}.`);
  }
  return num;
}

function mapRewardDoc(snap: DocumentSnapshot): RewardItem {
  const data = snap.data() as Omit<RewardItem, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapRedemptionDoc(snap: DocumentSnapshot): RewardRedemptionRecord {
  const data = snap.data() as Omit<RewardRedemptionRecord, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapVoucherDoc(snap: DocumentSnapshot): VoucherRecord {
  const data = snap.data() as Omit<VoucherRecord, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateVoucherCode(): string {
  const part = (len: number): string => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += CODE_ALPHABET.charAt(Math.floor(Math.random() * CODE_ALPHABET.length));
    }
    return out;
  };
  return `LSG-${part(4)}-${part(4)}`;
}

export function formatRewardBenefitAr(
  reward: Pick<RewardItem, 'type' | 'discountValue'> | { rewardType: RewardType; discountValue: number }
): string {
  const type = 'type' in reward ? reward.type : reward.rewardType;
  if (type === 'discount_percent') {
    return `خصم ${reward.discountValue}% على الاشتراك`;
  }
  if (type === 'discount_amount') {
    return `خصم ${reward.discountValue} ج.م على الاشتراك`;
  }
  return REWARD_TYPE_LABELS_AR[type];
}

export function isVoucherUsableToday(
  voucher: Pick<VoucherRecord, 'status' | 'expiresAt'>,
  todayKey = getCairoTodayKey()
): boolean {
  return voucher.status === 'active' && voucher.expiresAt >= todayKey;
}

// ============================================================================
// 1. Rewards Catalog (/rewards)
// ============================================================================

export async function listRewards(
  viewer: UserAccount,
  options: { includeInactive?: boolean } = {}
): Promise<RewardItem[]> {
  assertActiveUser(viewer);
  const isAdminOrStaff = viewer.role === 'admin' || viewer.role === 'staff';
  const includeInactive = Boolean(isAdminOrStaff && options.includeInactive);

  const constraints: QueryConstraint[] = [];
  if (!includeInactive) {
    // Non-admin/staff rules require resource.data.active == true in list queries
    constraints.push(where('active', '==', true));
  }
  constraints.push(limit(120));

  try {
    const snap = await getDocs(query(collection(db, 'rewards'), ...constraints));
    const items = snap.docs.map(mapRewardDoc);
    items.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return a.pointsCost - b.pointsCost;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rewards');
  }
}

export interface RewardFormInput {
  name: string;
  description: string;
  pointsCost: number;
  type: RewardType;
  discountValue: number;
  estimatedCostEgp: number;
  monthlyLimit: number;
  stockRemaining: number;
  expiryDays: number;
  active: boolean;
}

function sanitizeRewardInput(input: RewardFormInput) {
  const name = input.name.trim();
  if (
    name.length < POINTS_VALIDATION_LIMITS.rewardNameMin ||
    name.length > POINTS_VALIDATION_LIMITS.rewardNameMax
  ) {
    throw new Error(
      `اسم المكافأة يجب أن يكون بين ${POINTS_VALIDATION_LIMITS.rewardNameMin} و ${POINTS_VALIDATION_LIMITS.rewardNameMax} حرف.`
    );
  }
  const description = input.description.trim();
  if (description.length > POINTS_VALIDATION_LIMITS.rewardDescMax) {
    throw new Error(`وصف المكافأة يجب ألا يتجاوز ${POINTS_VALIDATION_LIMITS.rewardDescMax} حرف.`);
  }
  const pointsCost = assertIntRange(
    input.pointsCost,
    1,
    POINTS_VALIDATION_LIMITS.rewardCostMax,
    'تكلفة النقاط'
  );
  let discountValue = assertIntRange(input.discountValue, 0, 100000, 'قيمة الخصم');
  if (input.type === 'discount_percent') {
    discountValue = assertIntRange(input.discountValue, 1, 100, 'نسبة الخصم (%)');
  } else if (input.type === 'discount_amount') {
    discountValue = assertIntRange(input.discountValue, 1, 100000, 'قيمة الخصم (ج.م)');
  } else {
    discountValue = 0;
  }
  const estimatedCostEgp = assertIntRange(
    input.estimatedCostEgp,
    0,
    100000,
    'التكلفة التقديرية (ج.م)'
  );
  const monthlyLimit = assertIntRange(
    input.monthlyLimit,
    0,
    100,
    'الحد الشهري لكل متدرب'
  );
  const stockRemaining = assertIntRange(
    input.stockRemaining,
    -1,
    100000,
    'المخزون المتاح (-1 لغير محدود)'
  );
  const expiryDays = assertIntRange(
    input.expiryDays,
    1,
    POINTS_VALIDATION_LIMITS.voucherExpiryDaysMax,
    'صلاحية القسيمة بالأيام'
  );

  return {
    name,
    description,
    pointsCost,
    type: input.type,
    discountValue,
    estimatedCostEgp,
    monthlyLimit,
    stockRemaining,
    expiryDays,
    active: Boolean(input.active),
  };
}

export async function createReward(
  admin: UserAccount,
  input: RewardFormInput
): Promise<{ rewardId: string; queuedOffline: boolean }> {
  assertActiveAdmin(admin);
  const clean = sanitizeRewardInput(input);

  const rewardRef = doc(collection(db, 'rewards'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(rewardRef, {
    id: rewardRef.id,
    ...clean,
    createdAt: now,
    updatedAt: now,
    createdBy: admin.uid,
    createdByName: admin.fullName || admin.username,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName,
    actorRole: 'admin',
    action: 'REWARD_CREATED',
    targetUid: rewardRef.id,
    targetLabel: clean.name,
    details: `إضافة مكافأة "${clean.name}" بتكلفة ${clean.pointsCost} نقطة (${REWARD_TYPE_LABELS_AR[clean.type]}).`,
    createdAt: now,
  });

  const res = await commitBatchWithSyncState(batch, OperationType.CREATE, `rewards/${rewardRef.id}`);
  return { rewardId: rewardRef.id, queuedOffline: res.queuedOffline };
}

export async function updateReward(
  admin: UserAccount,
  reward: RewardItem,
  input: RewardFormInput
): Promise<{ queuedOffline: boolean }> {
  assertActiveAdmin(admin);
  const clean = sanitizeRewardInput(input);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'rewards', reward.id), {
    ...clean,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName,
    actorRole: 'admin',
    action: 'REWARD_UPDATED',
    targetUid: reward.id,
    targetLabel: clean.name,
    details: `تحديث مكافأة "${clean.name}" — التكلفة ${clean.pointsCost} نقطة، المخزون ${clean.stockRemaining === -1 ? 'غير محدود' : clean.stockRemaining}.`,
    createdAt: now,
  });

  const res = await commitBatchWithSyncState(batch, OperationType.UPDATE, `rewards/${reward.id}`);
  return { queuedOffline: res.queuedOffline };
}

export async function toggleRewardActive(
  admin: UserAccount,
  reward: RewardItem,
  active: boolean
): Promise<{ queuedOffline: boolean }> {
  assertActiveAdmin(admin);

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'rewards', reward.id), {
    active,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName,
    actorRole: 'admin',
    action: active ? 'REWARD_UPDATED' : 'REWARD_ARCHIVED',
    targetUid: reward.id,
    targetLabel: reward.name,
    details: active ? `إعادة تفعيل مكافأة "${reward.name}".` : `أرشفة مكافأة "${reward.name}".`,
    createdAt: now,
  });

  const res = await commitBatchWithSyncState(batch, OperationType.UPDATE, `rewards/${reward.id}`);
  return { queuedOffline: res.queuedOffline };
}

// ============================================================================
// 2. Trainee Redemption Request & Atomic Points Reservation
// ============================================================================

export async function requestRewardRedemption(
  trainee: UserAccount,
  reward: RewardItem
): Promise<{ redemptionId: string; newBalance: number }> {
  assertActiveUser(trainee);

  if (!reward.active) {
    throw new Error('هذه المكافأة غير متاحة حالياً.');
  }
  if (reward.stockRemaining === 0) {
    throw new Error('نفد المخزون المتاح لهذه المكافأة حالياً.');
  }

  const todayKey = getCairoTodayKey();
  const monthKey = todayKey.slice(0, 7);
  const memberId = getMemberIdForUser(trainee);

  // Enforce monthly per-member redemption limit before transaction
  if (reward.monthlyLimit > 0) {
    try {
      const existingSnap = await getDocs(
        query(
          collection(db, 'rewardRedemptions'),
          where('memberId', '==', memberId),
          where('monthKey', '==', monthKey),
          limit(100)
        )
      );
      const countForRewardThisMonth = existingSnap.docs.filter((d) => {
        const rd = d.data() as RewardRedemptionRecord;
        return rd.rewardId === reward.id && rd.status !== 'rejected' && rd.status !== 'expired';
      }).length;
      if (countForRewardThisMonth >= reward.monthlyLimit) {
        throw new Error(
          `وصلت إلى الحد الأقصى الشهري (${reward.monthlyLimit}) لاستبدال مكافأة "${reward.name}".`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('الحد الأقصى الشهري')) {
        throw err;
      }
      handleFirestoreError(err, OperationType.LIST, 'rewardRedemptions');
    }
  }

  const rewardRef = doc(db, 'rewards', reward.id);
  const summaryRef = doc(db, 'memberPointsSummary', memberId);
  const redemptionRef = doc(collection(db, 'rewardRedemptions'));
  const ledgerId = `redeem_${redemptionRef.id}`;
  const ledgerRef = doc(db, 'pointsLedger', ledgerId);
  const auditRef = doc(collection(db, 'auditLogs'));

  try {
    const newBalance = await runTransaction(db, async (tx) => {
      const [rewSnap, sumSnap] = await Promise.all([tx.get(rewardRef), tx.get(summaryRef)]);
      if (!rewSnap.exists()) {
        throw new Error('المكافأة غير موجودة.');
      }
      const liveReward = rewSnap.data() as RewardItem;
      if (!liveReward.active) {
        throw new Error('تم إيقاف هذه المكافأة ولا يمكن استبدالها الآن.');
      }
      if (liveReward.stockRemaining === 0) {
        throw new Error('نفد المخزون المتاح لهذه المكافأة حالياً.');
      }
      if (!sumSnap.exists()) {
        throw new Error('رصيد نقاطك الحالي هو 0 نقطة ولا يكفي لاستبدال هذه المكافأة.');
      }
      const liveSummary = sumSnap.data() as MemberPointsSummary;
      if (liveSummary.balance < liveReward.pointsCost) {
        throw new Error(
          `رصيدك المتاح (${liveSummary.balance} نقطة) أقل من تكلفة المكافأة (${liveReward.pointsCost} نقطة).`
        );
      }

      const nextBalance = liveSummary.balance - liveReward.pointsCost;
      const now = serverTimestamp();

      tx.set(redemptionRef, {
        id: redemptionRef.id,
        memberId,
        memberName: trainee.fullName || trainee.username,
        rewardId: liveReward.id,
        rewardName: liveReward.name,
        rewardType: liveReward.type,
        pointsCost: liveReward.pointsCost,
        discountValue: liveReward.discountValue,
        estimatedCostEgp: liveReward.estimatedCostEgp,
        monthKey,
        status: 'pending',
        statusReason: '',
        voucherId: '',
        voucherCode: '',
        handledBy: '',
        handledByName: '',
        handledAt: null,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(ledgerRef, {
        id: ledgerId,
        memberId,
        memberName: trainee.fullName || trainee.username,
        type: 'redeem_reserve',
        points: -liveReward.pointsCost,
        reason: `طلب استبدال مكافأة: ${liveReward.name}`.slice(0, 300),
        attendanceId: '',
        rewardId: liveReward.id,
        redemptionId: redemptionRef.id,
        monthKey,
        dateKey: todayKey,
        awardedBy: trainee.uid,
        awardedByRole: trainee.role,
        createdAt: now,
      });

      tx.update(summaryRef, {
        balance: nextBalance,
        lastLedgerId: ledgerId,
        updatedAt: now,
        updatedBy: trainee.uid,
      });

      tx.set(auditRef, {
        actorUid: trainee.uid,
        actorName: trainee.fullName || trainee.username,
        actorRole: trainee.role,
        action: 'REWARD_REQUESTED',
        targetUid: redemptionRef.id,
        targetLabel: `${trainee.fullName} — ${liveReward.name}`,
        details: `حجز ${liveReward.pointsCost} نقطة لطلب استبدال "${liveReward.name}".`,
        createdAt: now,
      });

      return nextBalance;
    });

    return { redemptionId: redemptionRef.id, newBalance };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('رصيد') ||
        err.message.includes('المكافأة') ||
        err.message.includes('المخزون'))
    ) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('unavailable')) {
      throw new Error('استبدال النقاط يتطلب اتصالاً نشطاً بالإنترنت لمنع تكرار الخصم.');
    }
    handleFirestoreError(err, OperationType.WRITE, 'rewardRedemptions');
  }
}

// ============================================================================
// 3. Redemption Queue & Approval / Rejection (Admin & Staff with value cap)
// ============================================================================

export async function listRewardRedemptions(
  viewer: UserAccount,
  options: { memberId?: string; status?: RewardRedemptionStatus | 'all'; maxItems?: number } = {}
): Promise<RewardRedemptionRecord[]> {
  assertActiveUser(viewer);
  const isAdminOrStaff = viewer.role === 'admin' || viewer.role === 'staff';
  const targetMemberId = isAdminOrStaff ? options.memberId : getMemberIdForUser(viewer);

  const constraints: QueryConstraint[] = [];
  if (targetMemberId) {
    constraints.push(where('memberId', '==', targetMemberId));
  }
  if (options.status && options.status !== 'all') {
    constraints.push(where('status', '==', options.status));
  }
  constraints.push(limit(options.maxItems ?? 150));

  try {
    const snap = await getDocs(query(collection(db, 'rewardRedemptions'), ...constraints));
    const items = snap.docs.map(mapRedemptionDoc);
    items.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      const aMs = a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rewardRedemptions');
  }
}

export async function approveRewardRedemption(
  actor: UserAccount,
  redemption: RewardRedemptionRecord,
  note = ''
): Promise<{
  voucherId: string;
  voucherCode: string;
  expiresAt: string;
  pointsSettings: PointsSettings;
}> {
  const actorRole = assertActiveAdminOrStaff(actor);
  if (redemption.status !== 'pending') {
    throw new Error('تم التعامل مع هذا الطلب مسبقاً ولا يمكن اعتماده مرة أخرى.');
  }

  const cleanNote = note.trim();
  if (cleanNote.length > 300) {
    throw new Error('الملاحظة يجب ألا تتجاوز 300 حرف.');
  }

  const settings = await getPointsSettings();
  const cfg = resolvePointsSettings(settings);
  if (actorRole === 'staff' && redemption.pointsCost > cfg.staffMaxRewardApprovePoints) {
    throw new Error(
      `قيمة هذه المكافأة (${redemption.pointsCost} نقطة) تتجاوز الحد المسموح للموظف (${cfg.staffMaxRewardApprovePoints} نقطة). يرجى تحويلها لمدير النظام.`
    );
  }

  const todayKey = getCairoTodayKey();
  const redemptionRef = doc(db, 'rewardRedemptions', redemption.id);
  const rewardRef = doc(db, 'rewards', redemption.rewardId);
  const memberSnap = await getDoc(doc(db, 'members', redemption.memberId)).catch(() => null);
  const recipientUid =
    memberSnap && memberSnap.exists()
      ? ((memberSnap.data() as { userUid?: string }).userUid || redemption.memberId)
      : redemption.memberId;
  const voucherRef = doc(collection(db, 'vouchers'));
  const auditRef = doc(collection(db, 'auditLogs'));
  const code = generateVoucherCode();

  try {
    const expiresAt = await runTransaction(db, async (tx) => {
      const [redSnap, rewSnap] = await Promise.all([tx.get(redemptionRef), tx.get(rewardRef)]);
      if (!redSnap.exists()) {
        throw new Error('طلب الاستبدال غير موجود.');
      }
      const liveRed = redSnap.data() as RewardRedemptionRecord;
      if (liveRed.status !== 'pending') {
        throw new Error('تمت مراجعة هذا الطلب بالفعل من قِبل مستخدم آخر.');
      }
      const liveReward = rewSnap.exists() ? (rewSnap.data() as RewardItem) : null;
      if (liveReward && liveReward.stockRemaining === 0) {
        throw new Error('نفد مخزون هذه المكافأة. يجب رفض الطلب لرد النقاط إلى المتدرب.');
      }

      const expiryDays = liveReward?.expiryDays ?? 30;
      const computedExpiresAt = addDaysToDateKey(todayKey, expiryDays);
      const now = serverTimestamp();

      tx.set(voucherRef, {
        id: voucherRef.id,
        code,
        redemptionId: liveRed.id,
        memberId: liveRed.memberId,
        memberName: liveRed.memberName,
        rewardId: liveRed.rewardId,
        rewardName: liveRed.rewardName,
        rewardType: liveRed.rewardType,
        discountValue: liveRed.discountValue,
        estimatedCostEgp: liveRed.estimatedCostEgp,
        status: 'active',
        expiresAt: computedExpiresAt,
        usedAt: null,
        usedSubscriptionId: '',
        usedPaymentId: '',
        usedBy: '',
        createdAt: now,
        updatedAt: now,
      });

      tx.update(redemptionRef, {
        status: 'approved',
        statusReason: cleanNote,
        voucherId: voucherRef.id,
        voucherCode: code,
        handledBy: actor.uid,
        handledByName: actor.fullName || actor.username,
        handledAt: now,
        updatedAt: now,
      });

      if (liveReward && liveReward.stockRemaining > 0) {
        tx.update(rewardRef, {
          stockRemaining: liveReward.stockRemaining - 1,
          updatedAt: now,
        });
      }

      const notifId = `notif_red_app_${liveRed.id}`;
      tx.set(
        doc(db, 'notifications', notifId),
        buildNotificationDocData({
          id: notifId,
          recipientUid,
          recipientRole: 'trainee',
          sender: actor,
          type: 'reward_status',
          title: `تمت الموافقة على مكافأة "${liveRed.rewardName}"`,
          body: `تم إصدار قسيمتك بكود (${code}) صالحة حتى ${computedExpiresAt}.${cleanNote ? ` ملاحظة: ${cleanNote}` : ''}`,
          linkTab: 'rewards',
          timestamp: now,
        })
      );

      tx.set(auditRef, {
        actorUid: actor.uid,
        actorName: actor.fullName || actor.username,
        actorRole,
        action: 'REWARD_APPROVED',
        targetUid: liveRed.id,
        targetLabel: `${liveRed.memberName} — ${liveRed.rewardName}`,
        details: `اعتماد طلب استبدال "${liveRed.rewardName}" وإصدار قسيمة ${code} صالحة حتى ${computedExpiresAt}.`,
        createdAt: now,
      });

      return computedExpiresAt;
    });

    return {
      voucherId: voucherRef.id,
      voucherCode: code,
      expiresAt,
      pointsSettings: settings,
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('طلب') || err.message.includes('مخزون') || err.message.includes('الحد'))
    ) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('unavailable')) {
      throw new Error('اعتماد الطلب يتطلب اتصالاً نشطاً بالإنترنت.');
    }
    handleFirestoreError(err, OperationType.WRITE, `rewardRedemptions/${redemption.id}`);
  }
}

export async function rejectRewardRedemption(
  actor: UserAccount,
  redemption: RewardRedemptionRecord,
  reason: string
): Promise<{ newBalance: number }> {
  const actorRole = assertActiveAdminOrStaff(actor);
  if (redemption.status !== 'pending') {
    throw new Error('تم التعامل مع هذا الطلب مسبقاً.');
  }

  const cleanReason = reason.trim();
  if (cleanReason.length < POINTS_VALIDATION_LIMITS.reasonMin) {
    throw new Error(`يرجى كتابة سبب الرفض (${POINTS_VALIDATION_LIMITS.reasonMin} أحرف على الأقل).`);
  }
  if (cleanReason.length > POINTS_VALIDATION_LIMITS.reasonMax) {
    throw new Error(`سبب الرفض يجب ألا يتجاوز ${POINTS_VALIDATION_LIMITS.reasonMax} حرف.`);
  }

  const settings = await getPointsSettings();
  const cfg = resolvePointsSettings(settings);
  if (actorRole === 'staff' && redemption.pointsCost > cfg.staffMaxRewardApprovePoints) {
    throw new Error(
      `قيمة هذه المكافأة (${redemption.pointsCost} نقطة) تتجاوز الحد المسموح للموظف (${cfg.staffMaxRewardApprovePoints} نقطة).`
    );
  }

  const todayKey = getCairoTodayKey();
  const todayMonthKey = todayKey.slice(0, 7);
  const redemptionRef = doc(db, 'rewardRedemptions', redemption.id);
  const refundLedgerId = `refund_${redemption.id}`;
  const refundLedgerRef = doc(db, 'pointsLedger', refundLedgerId);
  const summaryRef = doc(db, 'memberPointsSummary', redemption.memberId);
  const memberSnap = await getDoc(doc(db, 'members', redemption.memberId)).catch(() => null);
  const recipientUid =
    memberSnap && memberSnap.exists()
      ? ((memberSnap.data() as { userUid?: string }).userUid || redemption.memberId)
      : redemption.memberId;
  const auditRef = doc(collection(db, 'auditLogs'));

  try {
    const newBalance = await runTransaction(db, async (tx) => {
      const [redSnap, sumSnap] = await Promise.all([tx.get(redemptionRef), tx.get(summaryRef)]);
      if (!redSnap.exists()) {
        throw new Error('طلب الاستبدال غير موجود.');
      }
      const liveRed = redSnap.data() as RewardRedemptionRecord;
      if (liveRed.status !== 'pending') {
        throw new Error('تم التعامل مع هذا الطلب بالفعل.');
      }
      if (!sumSnap.exists()) {
        throw new Error('تعذر العثور على ملخص نقاط المتدرب لرد النقاط.');
      }
      const liveSummary = sumSnap.data() as MemberPointsSummary;
      const nextBalance = liveSummary.balance + liveRed.pointsCost;
      const now = serverTimestamp();

      tx.update(redemptionRef, {
        status: 'rejected',
        statusReason: cleanReason,
        handledBy: actor.uid,
        handledByName: actor.fullName || actor.username,
        handledAt: now,
        updatedAt: now,
      });

      tx.set(refundLedgerRef, {
        id: refundLedgerId,
        memberId: liveRed.memberId,
        memberName: liveRed.memberName,
        type: 'redeem_refund',
        points: liveRed.pointsCost,
        reason: `رد نقاط طلب مرفوض (${liveRed.rewardName}): ${cleanReason}`.slice(0, 300),
        attendanceId: '',
        rewardId: liveRed.rewardId,
        redemptionId: liveRed.id,
        monthKey: todayMonthKey,
        dateKey: todayKey,
        awardedBy: actor.uid,
        awardedByRole: actorRole,
        createdAt: now,
      });

      tx.update(summaryRef, {
        balance: nextBalance,
        lastLedgerId: refundLedgerId,
        updatedAt: now,
        updatedBy: actor.uid,
      });

      const notifId = `notif_red_rej_${liveRed.id}`;
      tx.set(
        doc(db, 'notifications', notifId),
        buildNotificationDocData({
          id: notifId,
          recipientUid,
          recipientRole: 'trainee',
          sender: actor,
          type: 'reward_status',
          title: `تم رفض طلب مكافأة "${liveRed.rewardName}" ورد النقاط`,
          body: `تم رد ${liveRed.pointsCost} نقطة إلى رصيدك المتاح (${nextBalance} نقطة). السبب: ${cleanReason}`,
          linkTab: 'rewards',
          timestamp: now,
        })
      );

      tx.set(auditRef, {
        actorUid: actor.uid,
        actorName: actor.fullName || actor.username,
        actorRole,
        action: 'REWARD_REJECTED',
        targetUid: liveRed.id,
        targetLabel: `${liveRed.memberName} — ${liveRed.rewardName}`,
        details: `رفض طلب استبدال "${liveRed.rewardName}" ورد ${liveRed.pointsCost} نقطة. السبب: ${cleanReason}`,
        createdAt: now,
      });

      return nextBalance;
    });

    return { newBalance };
  } catch (err) {
    if (err instanceof Error && (err.message.includes('طلب') || err.message.includes('ملخص'))) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('unavailable')) {
      throw new Error('رفض الطلب ورد النقاط يتطلب اتصالاً نشطاً بالإنترنت.');
    }
    handleFirestoreError(err, OperationType.WRITE, `rewardRedemptions/${redemption.id}`);
  }
}

// ============================================================================
// 4. Vouchers Queries & Reception Counter Fulfillment
// ============================================================================

export async function listVouchers(
  viewer: UserAccount,
  options: { memberId?: string; status?: VoucherStatus | 'all'; maxItems?: number } = {}
): Promise<VoucherRecord[]> {
  assertActiveUser(viewer);
  const isAdminOrStaff = viewer.role === 'admin' || viewer.role === 'staff';
  const targetMemberId = isAdminOrStaff ? options.memberId : getMemberIdForUser(viewer);

  const constraints: QueryConstraint[] = [];
  if (targetMemberId) {
    constraints.push(where('memberId', '==', targetMemberId));
  }
  if (options.status && options.status !== 'all') {
    constraints.push(where('status', '==', options.status));
  }
  constraints.push(limit(options.maxItems ?? 150));

  try {
    const snap = await getDocs(query(collection(db, 'vouchers'), ...constraints));
    const items = snap.docs.map(mapVoucherDoc);
    items.sort((a, b) => {
      if (a.status === 'active' && b.status !== 'active') return -1;
      if (a.status !== 'active' && b.status === 'active') return 1;
      const aMs = a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'vouchers');
  }
}

export async function findVoucherByCode(
  actor: UserAccount,
  rawCode: string
): Promise<VoucherRecord | null> {
  assertActiveAdminOrStaff(actor);
  const code = rawCode.trim().toUpperCase();
  if (!code) return null;
  try {
    const snap = await getDocs(
      query(collection(db, 'vouchers'), where('code', '==', code), limit(1))
    );
    if (snap.empty) return null;
    return mapVoucherDoc(snap.docs[0]);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'vouchers');
  }
}

export async function getVoucherById(
  viewer: UserAccount,
  voucherId: string
): Promise<VoucherRecord | null> {
  assertActiveUser(viewer);
  try {
    const snap = await getDoc(doc(db, 'vouchers', voucherId));
    return snap.exists() ? mapVoucherDoc(snap) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `vouchers/${voucherId}`);
  }
}

/**
 * Fulfill a non-discount voucher (free session, product, custom) directly at Reception.
 * Discount vouchers MUST be consumed via SubscriptionModal so they are recorded in Finance.
 */
export async function fulfillNonDiscountVoucher(
  actor: UserAccount,
  voucher: VoucherRecord,
  note = ''
): Promise<void> {
  const actorRole = assertActiveAdminOrStaff(actor);
  if (voucher.rewardType === 'discount_percent' || voucher.rewardType === 'discount_amount') {
    throw new Error(
      'قسائم الخصم تُطبق حصرياً عند تسجيل أو تجديد الاشتراك حتى تُسجل تلقائياً في التقارير المالية.'
    );
  }

  const todayKey = getCairoTodayKey();
  const voucherRef = doc(db, 'vouchers', voucher.id);
  const redemptionRef = doc(db, 'rewardRedemptions', voucher.redemptionId);
  const auditRef = doc(collection(db, 'auditLogs'));
  const cleanNote = note.trim().slice(0, 200);

  try {
    await runTransaction(db, async (tx) => {
      const [vSnap, rSnap] = await Promise.all([tx.get(voucherRef), tx.get(redemptionRef)]);
      if (!vSnap.exists()) {
        throw new Error('القسيمة غير موجودة.');
      }
      const liveV = vSnap.data() as VoucherRecord;
      if (liveV.status !== 'active') {
        throw new Error('هذه القسيمة لم تعد سارية (مستخدمة أو منتهية أو ملغاة).');
      }
      if (liveV.expiresAt < todayKey) {
        throw new Error(`انتهت صلاحية هذه القسيمة بتاريخ ${liveV.expiresAt}.`);
      }

      const now = serverTimestamp();
      tx.update(voucherRef, {
        status: 'used',
        usedAt: now,
        usedSubscriptionId: 'direct_fulfillment',
        usedPaymentId: '',
        usedBy: actor.uid,
        updatedAt: now,
      });

      if (rSnap.exists() && (rSnap.data() as RewardRedemptionRecord).status === 'approved') {
        tx.update(redemptionRef, {
          status: 'used',
          updatedAt: now,
        });
      }

      tx.set(auditRef, {
        actorUid: actor.uid,
        actorName: actor.fullName || actor.username,
        actorRole,
        action: 'VOUCHER_REDEEMED',
        targetUid: liveV.id,
        targetLabel: `${liveV.memberName} (${liveV.code})`,
        details: `تسليم مكافأة "${liveV.rewardName}" باستخدام القسيمة ${liveV.code}${cleanNote ? ` — ${cleanNote}` : ''}.`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('القسيمة') || err.message.includes('صلاحية'))
    ) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('offline') || msg.toLowerCase().includes('unavailable')) {
      throw new Error('تفعيل القسيمة يتطلب اتصالاً نشطاً بالإنترنت لمنع التكرار.');
    }
    handleFirestoreError(err, OperationType.UPDATE, `vouchers/${voucher.id}`);
  }
}

export async function expireOrVoidVoucherAdminOnly(
  admin: UserAccount,
  voucher: VoucherRecord,
  targetStatus: 'expired' | 'voided'
): Promise<{ queuedOffline: boolean }> {
  assertActiveAdmin(admin);
  if (voucher.status !== 'active') {
    throw new Error('يمكن تحديث القسائم السارية فقط.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'vouchers', voucher.id), {
    status: targetStatus,
    updatedAt: now,
  });

  if (targetStatus === 'expired' && voucher.redemptionId) {
    batch.update(doc(db, 'rewardRedemptions', voucher.redemptionId), {
      status: 'expired',
      updatedAt: now,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: 'admin',
    action: 'REWARD_UPDATED',
    targetUid: voucher.id,
    targetLabel: `${voucher.memberName} (${voucher.code})`,
    details:
      targetStatus === 'expired'
        ? `تحديد القسيمة ${voucher.code} كمنتهية الصلاحية.`
        : `إلغاء القسيمة ${voucher.code} إدارياً.`,
    createdAt: now,
  });

  const res = await commitBatchWithSyncState(
    batch,
    OperationType.UPDATE,
    `vouchers/${voucher.id}`
  );
  return { queuedOffline: res.queuedOffline };
}

// ============================================================================
// 5. Voucher Expiry Notifications & Admin Monthly Reward Budget Report
// ============================================================================

export function isVoucherExpiringSoon(voucher: VoucherRecord, todayKey = getCairoTodayKey()): number | null {
  if (voucher.status !== 'active' || !voucher.expiresAt) return null;
  const daysLeft = diffDaysBetweenKeys(todayKey, voucher.expiresAt);
  if (daysLeft >= 0 && daysLeft <= 3) return daysLeft;
  return null;
}

/**
 * Ensures deterministic `voucher_expiring` in-app notifications exist for the trainee's
 * active vouchers expiring within 3 days. Uses a safe list query (no `getDoc` on missing docs).
 */
export async function ensureExpiringVoucherNotificationsForTrainee(
  trainee: UserAccount,
  vouchers: VoucherRecord[]
): Promise<number> {
  if (!trainee.active) return 0;
  const todayKey = getCairoTodayKey();
  const memberId = getMemberIdForUser(trainee);
  const candidates = vouchers
    .filter((v) => v.memberId === memberId && v.status === 'active')
    .map((v) => ({ voucher: v, daysLeft: isVoucherExpiringSoon(v, todayKey) }))
    .filter((item): item is { voucher: VoucherRecord; daysLeft: number } => item.daysLeft !== null)
    .slice(0, 5);

  if (candidates.length === 0) return 0;

  let existingIds = new Set<string>();
  try {
    const snap = await getDocs(
      query(
        collection(db, 'notifications'),
        where('recipientUid', '==', trainee.uid),
        limit(80)
      )
    );
    existingIds = new Set(snap.docs.map((d) => d.id));
  } catch {
    return 0;
  }

  let createdCount = 0;
  for (const { voucher, daysLeft } of candidates) {
    const notifId = `notif_vexp_${voucher.id}`;
    if (existingIds.has(notifId)) continue;
    const whenAr =
      daysLeft === 0
        ? 'تنتهي صلاحيتها اليوم'
        : daysLeft === 1
          ? 'تنتهي صلاحيتها غداً'
          : `تنتهي صلاحيتها خلال ${daysLeft} أيام`;

    try {
      await setDoc(
        doc(db, 'notifications', notifId),
        buildNotificationDocData({
          id: notifId,
          recipientUid: trainee.uid,
          recipientRole: trainee.role,
          sender: trainee,
          type: 'voucher_expiring',
          title: `تنبيه: قسيمة "${voucher.rewardName}" توشك على الانتهاء`,
          body: `القسيمة (${voucher.code}) ${whenAr} بتاريخ ${voucher.expiresAt}. سارع باستخدامها قبل انتهاء الصلاحية.`,
          linkTab: 'rewards',
          timestamp: serverTimestamp(),
        })
      );
      createdCount += 1;
    } catch {
      // Non-fatal if concurrent creation or offline
    }
  }
  return createdCount;
}

/**
 * Reception / Admin manual dispatch of expiring-soon voucher reminders for members.
 */
export async function dispatchExpiringVoucherAlerts(
  actor: UserAccount,
  vouchers: VoucherRecord[]
): Promise<{ sentCount: number }> {
  const actorRole = assertActiveAdminOrStaff(actor);
  const todayKey = getCairoTodayKey();
  const candidates = vouchers
    .filter((v) => v.status === 'active')
    .map((v) => ({ voucher: v, daysLeft: isVoucherExpiringSoon(v, todayKey) }))
    .filter((item): item is { voucher: VoucherRecord; daysLeft: number } => item.daysLeft !== null)
    .slice(0, 50);

  if (candidates.length === 0) {
    throw new Error('لا توجد قسائم فعّالة تنتهي صلاحيتها خلال الأيام الثلاثة القادمة.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  candidates.forEach(({ voucher, daysLeft }) => {
    const notifRef = doc(collection(db, 'notifications'));
    const whenAr =
      daysLeft === 0
        ? 'اليوم'
        : daysLeft === 1
          ? 'غداً'
          : `خلال ${daysLeft} أيام`;
    batch.set(
      notifRef,
      buildNotificationDocData({
        id: notifRef.id,
        recipientUid: voucher.memberId,
        recipientRole: 'trainee',
        sender: actor,
        type: 'voucher_expiring',
        title: `تذكير: قسيمة "${voucher.rewardName}" تنتهي ${whenAr}`,
        body: `قسيمتك (${voucher.code}) صالحة حتى ${voucher.expiresAt}. يمكنك الاستفادة منها الآن عبر النادي أو عند تجديد الاشتراك.`,
        linkTab: 'rewards',
        timestamp: now,
      })
    );
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole,
    action: 'ANNOUNCEMENT_CREATED',
    targetUid: 'vouchers_expiring',
    targetLabel: `تنبيهات ${candidates.length} قسيمة`,
    details: `إرسال ${candidates.length} تنبيه داخل التطبيق لقرب انتهاء صلاحية قسائم المكافآت.`,
    createdAt: now,
  });

  await commitBatchWithSyncState(batch, OperationType.WRITE, 'notifications');
  return { sentCount: candidates.length };
}

export interface RewardBudgetBreakdownRow {
  rewardId: string;
  rewardName: string;
  rewardType: RewardType;
  count: number;
  pointsSpent: number;
  estimatedCostEgp: number;
}

export interface MonthlyRewardBudgetReport {
  monthKey: string;
  pointsIssued: number;
  pointsIssuedFromVisits: number;
  pointsIssuedFromAdjustments: number;
  pointsRedeemedNet: number;
  pointsReservedPending: number;
  pointsRefunded: number;
  estimatedCostEgp: number;
  pendingEstimatedCostEgp: number;
  monthlyBudgetEgp: number;
  remainingBudgetEgp: number;
  budgetUtilizationPct: number;
  isBudgetExceeded: boolean;
  isApproachingBudget: boolean;
  approvedOrUsedCount: number;
  pendingCount: number;
  rejectedCount: number;
  expiredCount: number;
  topRewards: RewardBudgetBreakdownRow[];
}

/**
 * Admin-only monthly Reward Budget & Points Economy report.
 * Compares committed reward costs (approved + used) against monthlyRewardBudgetEgp.
 */
export async function getMonthlyRewardBudgetReport(
  admin: UserAccount,
  monthKey: string
): Promise<MonthlyRewardBudgetReport> {
  assertActiveAdmin(admin);
  const cleanMonth = monthKey.trim();
  if (!/^\d{4}-\d{2}$/.test(cleanMonth)) {
    throw new Error('صيغة الشهر غير صالحة (يجب أن تكون YYYY-MM).');
  }

  try {
    const [settings, ledgerSnap, redemptionsSnap] = await Promise.all([
      getPointsSettings(),
      getDocs(
        query(
          collection(db, 'pointsLedger'),
          where('monthKey', '==', cleanMonth),
          limit(1000)
        )
      ),
      getDocs(
        query(
          collection(db, 'rewardRedemptions'),
          where('monthKey', '==', cleanMonth),
          limit(500)
        )
      ),
    ]);

    const cfg = resolvePointsSettings(settings);
    let pointsIssued = 0;
    let pointsIssuedFromVisits = 0;
    let pointsIssuedFromAdjustments = 0;
    let pointsRefunded = 0;

    ledgerSnap.docs.forEach((d) => {
      const entry = d.data() as PointsLedgerEntry;
      if (entry.type === 'redeem_refund') {
        pointsRefunded += Math.max(0, entry.points);
        return;
      }
      if (entry.points > 0) {
        pointsIssued += entry.points;
        if (entry.type === 'admin_adjust') {
          pointsIssuedFromAdjustments += entry.points;
        } else {
          pointsIssuedFromVisits += entry.points;
        }
      }
    });

    let pointsRedeemedNet = 0;
    let pointsReservedPending = 0;
    let estimatedCostEgp = 0;
    let pendingEstimatedCostEgp = 0;
    let approvedOrUsedCount = 0;
    let pendingCount = 0;
    let rejectedCount = 0;
    let expiredCount = 0;

    const byReward = new Map<string, RewardBudgetBreakdownRow>();

    redemptionsSnap.docs.forEach((d) => {
      const red = d.data() as RewardRedemptionRecord;
      if (red.status === 'rejected') {
        rejectedCount += 1;
        return;
      }
      if (red.status === 'expired') {
        expiredCount += 1;
        return;
      }
      if (red.status === 'pending') {
        pendingCount += 1;
        pointsReservedPending += Math.max(0, red.pointsCost);
        pendingEstimatedCostEgp += Math.max(0, red.estimatedCostEgp || 0);
        return;
      }
      // approved or used -> committed cost against monthly budget
      approvedOrUsedCount += 1;
      pointsRedeemedNet += Math.max(0, red.pointsCost);
      const cost = Math.max(0, red.estimatedCostEgp || 0);
      estimatedCostEgp += cost;

      const existing = byReward.get(red.rewardId);
      if (existing) {
        existing.count += 1;
        existing.pointsSpent += Math.max(0, red.pointsCost);
        existing.estimatedCostEgp += cost;
      } else {
        byReward.set(red.rewardId, {
          rewardId: red.rewardId,
          rewardName: red.rewardName,
          rewardType: red.rewardType,
          count: 1,
          pointsSpent: Math.max(0, red.pointsCost),
          estimatedCostEgp: cost,
        });
      }
    });

    const monthlyBudgetEgp = Math.max(0, cfg.monthlyRewardBudgetEgp);
    const remainingBudgetEgp = Math.max(0, monthlyBudgetEgp - estimatedCostEgp);
    const budgetUtilizationPct =
      monthlyBudgetEgp > 0
        ? Math.round((estimatedCostEgp / monthlyBudgetEgp) * 100)
        : estimatedCostEgp > 0
          ? 100
          : 0;
    const isBudgetExceeded =
      monthlyBudgetEgp > 0 ? estimatedCostEgp > monthlyBudgetEgp : estimatedCostEgp > 0;
    const isApproachingBudget =
      !isBudgetExceeded && monthlyBudgetEgp > 0 && budgetUtilizationPct >= 80;

    const topRewards = Array.from(byReward.values()).sort(
      (a, b) => b.estimatedCostEgp - a.estimatedCostEgp || b.count - a.count
    );

    return {
      monthKey: cleanMonth,
      pointsIssued,
      pointsIssuedFromVisits,
      pointsIssuedFromAdjustments,
      pointsRedeemedNet,
      pointsReservedPending,
      pointsRefunded,
      estimatedCostEgp,
      pendingEstimatedCostEgp,
      monthlyBudgetEgp,
      remainingBudgetEgp,
      budgetUtilizationPct,
      isBudgetExceeded,
      isApproachingBudget,
      approvedOrUsedCount,
      pendingCount,
      rejectedCount,
      expiredCount,
      topRewards,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rewardRedemptions');
  }
}
