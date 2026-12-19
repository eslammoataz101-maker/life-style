import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Edit3,
  Gift,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Tag,
  Ticket,
  X,
  XCircle,
} from 'lucide-react';
import { getMemberIdForUser, type UserAccount } from '../types/auth';
import {
  POINTS_VALIDATION_LIMITS,
  REWARD_REDEMPTION_STATUS_LABELS_AR,
  REWARD_TYPE_LABELS_AR,
  VOUCHER_STATUS_LABELS_AR,
  resolvePointsSettings,
  type MemberPointsSummary,
  type PointsSettings,
  type RewardItem,
  type RewardRedemptionRecord,
  type RewardRedemptionStatus,
  type RewardType,
  type VoucherRecord,
  type VoucherStatus,
} from '../types/gym';
import { getMemberPointsSummary, getPointsSettings } from '../services/pointsService';
import {
  approveRewardRedemption,
  createReward,
  dispatchExpiringVoucherAlerts,
  ensureExpiringVoucherNotificationsForTrainee,
  expireOrVoidVoucherAdminOnly,
  findVoucherByCode,
  formatRewardBenefitAr,
  fulfillNonDiscountVoucher,
  isVoucherExpiringSoon,
  isVoucherUsableToday,
  listRewardRedemptions,
  listRewards,
  listVouchers,
  rejectRewardRedemption,
  requestRewardRedemption,
  toggleRewardActive,
  updateReward,
  type RewardFormInput,
} from '../services/rewardsService';
import { diffDaysBetweenKeys } from '../services/subscriptionsService';
import {
  formatCairoDateTime,
  formatEGP,
  getCairoTodayKey,
  toWesternDigits,
} from '../utils/validation';

interface RewardsViewProps {
  currentUser: UserAccount;
  onDataChanged?: () => void;
}

const REWARD_TYPES: RewardType[] = [
  'free_session',
  'discount_percent',
  'discount_amount',
  'product',
  'custom',
];

function getRedemptionStatusBadge(status: RewardRedemptionStatus): string {
  switch (status) {
    case 'approved':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
    case 'used':
      return 'border-sky-500/40 bg-sky-500/10 text-sky-300';
    case 'rejected':
      return 'border-[#A52A2A]/60 bg-[#A52A2A]/15 text-red-200';
    case 'expired':
      return 'border-zinc-700 bg-zinc-900 text-zinc-400';
    default:
      return 'border-amber-500/40 bg-amber-500/10 text-amber-200';
  }
}

function getVoucherStatusBadge(status: VoucherStatus, isExpiredDate: boolean): string {
  if (status === 'active' && isExpiredDate) {
    return 'border-zinc-700 bg-zinc-900 text-zinc-400';
  }
  switch (status) {
    case 'active':
      return 'border-emerald-500/45 bg-emerald-500/10 text-emerald-300';
    case 'used':
      return 'border-sky-500/40 bg-sky-500/10 text-sky-300';
    case 'voided':
      return 'border-[#A52A2A]/60 bg-[#A52A2A]/15 text-red-200';
    default:
      return 'border-zinc-700 bg-zinc-900 text-zinc-400';
  }
}

export const RewardsView: React.FC<RewardsViewProps> = ({ currentUser, onDataChanged }) => {
  const isAdmin = currentUser.role === 'admin';
  const isStaff = currentUser.role === 'staff';
  const isManager = isAdmin || isStaff;

  const [activeSubTab, setActiveSubTab] = useState<'primary' | 'secondary' | 'tertiary'>('primary');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [rewards, setRewards] = useState<RewardItem[]>([]);
  const [redemptions, setRedemptions] = useState<RewardRedemptionRecord[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRecord[]>([]);
  const [pointsSummary, setPointsSummary] = useState<MemberPointsSummary | null>(null);
  const [pointsSettings, setPointsSettings] = useState<PointsSettings | null>(null);

  // Filters
  const [queueFilter, setQueueFilter] = useState<RewardRedemptionStatus | 'all'>('all');
  const [voucherFilter, setVoucherFilter] = useState<VoucherStatus | 'all'>('all');
  const [voucherSearch, setVoucherSearch] = useState('');

  // Reception Counter Voucher Code Verification (Admin / Staff)
  const [counterCodeInput, setCounterCodeInput] = useState('');
  const [counterLookupBusy, setCounterLookupBusy] = useState(false);
  const [counterVoucher, setCounterVoucher] = useState<VoucherRecord | null>(null);
  const [counterFulfillBusy, setCounterFulfillBusy] = useState(false);

  // Copy feedback for voucher code
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Trainee Confirm Redeem Modal
  const [redeemTarget, setRedeemTarget] = useState<RewardItem | null>(null);
  const [redeemSubmitting, setRedeemSubmitting] = useState(false);

  // Admin Create/Edit Reward Modal
  const [rewardModalOpen, setRewardModalOpen] = useState(false);
  const [editingReward, setEditingReward] = useState<RewardItem | null>(null);
  const [rewardForm, setRewardForm] = useState<{
    name: string;
    description: string;
    pointsCost: string;
    type: RewardType;
    discountValue: string;
    estimatedCostEgp: string;
    monthlyLimit: string;
    stockRemaining: string;
    expiryDays: string;
    active: boolean;
  }>({
    name: '',
    description: '',
    pointsCost: '150',
    type: 'free_session',
    discountValue: '0',
    estimatedCostEgp: '100',
    monthlyLimit: '1',
    stockRemaining: '-1',
    expiryDays: '30',
    active: true,
  });
  const [rewardSaving, setRewardSaving] = useState(false);
  const [rewardFormError, setRewardFormError] = useState<string | null>(null);

  // Archive Confirmation Modal
  const [archiveTarget, setArchiveTarget] = useState<RewardItem | null>(null);
  const [archiving, setArchiving] = useState(false);

  // Approve / Reject Redemption Modal
  const [decisionTarget, setDecisionTarget] = useState<{
    mode: 'approve' | 'reject';
    redemption: RewardRedemptionRecord;
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const [dispatchingExpiry, setDispatchingExpiry] = useState(false);

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 5500);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rewList, redList, vouList, cfg, sumRes] = await Promise.all([
        listRewards(currentUser, { includeInactive: isManager }),
        listRewardRedemptions(currentUser, { maxItems: 180 }),
        listVouchers(currentUser, { maxItems: 180 }),
        getPointsSettings().catch(() => null),
        !isManager
          ? getMemberPointsSummary(currentUser, getMemberIdForUser(currentUser)).catch(() => ({
              summary: null,
              fromCache: false,
            }))
          : Promise.resolve({ summary: null, fromCache: false }),
      ]);
      setRewards(rewList);
      setRedemptions(redList);
      setVouchers(vouList);
      setPointsSettings(cfg);
      setPointsSummary(sumRes.summary);
      if (!isManager && vouList.length > 0) {
        void ensureExpiringVoucherNotificationsForTrainee(currentUser, vouList).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات المكافآت والقسائم.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isManager]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (rewardModalOpen && !rewardSaving) setRewardModalOpen(false);
      if (redeemTarget && !redeemSubmitting) setRedeemTarget(null);
      if (decisionTarget && !decisionBusy) setDecisionTarget(null);
      if (archiveTarget && !archiving) setArchiveTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    rewardModalOpen,
    rewardSaving,
    redeemTarget,
    redeemSubmitting,
    decisionTarget,
    decisionBusy,
    archiveTarget,
    archiving,
  ]);

  const todayKey = getCairoTodayKey();
  const cfg = useMemo(() => resolvePointsSettings(pointsSettings), [pointsSettings]);
  const myBalance = pointsSummary?.balance ?? 0;

  const pendingCount = useMemo(
    () => redemptions.filter((r) => r.status === 'pending').length,
    [redemptions]
  );

  const expiringVouchersCount = useMemo(
    () => vouchers.filter((v) => isVoucherExpiringSoon(v, todayKey) !== null).length,
    [vouchers, todayKey]
  );

  const handleDispatchExpiryAlerts = async () => {
    if (dispatchingExpiry || !isManager) return;
    setDispatchingExpiry(true);
    setError(null);
    try {
      const res = await dispatchExpiringVoucherAlerts(currentUser, vouchers);
      showNotice(`تم إرسال ${res.sentCount} إشعاراً داخل التطبيق لقرب انتهاء القسائم.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال تنبيهات القسائم.');
    } finally {
      setDispatchingExpiry(false);
    }
  };

  const usableVouchersCount = useMemo(
    () => vouchers.filter((v) => isVoucherUsableToday(v, todayKey)).length,
    [vouchers, todayKey]
  );

  const filteredRedemptions = useMemo(() => {
    if (queueFilter === 'all') return redemptions;
    return redemptions.filter((r) => r.status === queueFilter);
  }, [redemptions, queueFilter]);

  const filteredVouchers = useMemo(() => {
    const q = voucherSearch.trim().toUpperCase();
    return vouchers.filter((v) => {
      const isDateExpired = v.status === 'active' && v.expiresAt < todayKey;
      if (voucherFilter !== 'all') {
        if (voucherFilter === 'expired') {
          if (v.status !== 'expired' && !isDateExpired) return false;
        } else if (voucherFilter === 'active') {
          if (!isVoucherUsableToday(v, todayKey)) return false;
        } else if (v.status !== voucherFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        v.code.toUpperCase().includes(q) ||
        v.memberName.toUpperCase().includes(q) ||
        v.rewardName.toUpperCase().includes(q)
      );
    });
  }, [vouchers, voucherFilter, voucherSearch, todayKey]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 2000);
    } catch {
      showNotice(`رمز القسيمة: ${code}`);
    }
  };

  // ==================== Admin Reward Catalog Actions ====================

  const openCreateRewardModal = () => {
    setEditingReward(null);
    setRewardForm({
      name: '',
      description: '',
      pointsCost: '150',
      type: 'free_session',
      discountValue: '0',
      estimatedCostEgp: '100',
      monthlyLimit: '1',
      stockRemaining: '-1',
      expiryDays: '30',
      active: true,
    });
    setRewardFormError(null);
    setRewardModalOpen(true);
  };

  const openEditRewardModal = (rew: RewardItem) => {
    setEditingReward(rew);
    setRewardForm({
      name: rew.name,
      description: rew.description,
      pointsCost: String(rew.pointsCost),
      type: rew.type,
      discountValue: String(rew.discountValue),
      estimatedCostEgp: String(rew.estimatedCostEgp),
      monthlyLimit: String(rew.monthlyLimit),
      stockRemaining: String(rew.stockRemaining),
      expiryDays: String(rew.expiryDays),
      active: rew.active,
    });
    setRewardFormError(null);
    setRewardModalOpen(true);
  };

  const handleSaveReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || rewardSaving) return;
    setRewardFormError(null);

    const parseIntVal = (raw: string, fallback: number) => {
      const cleaned = toWesternDigits(raw).trim();
      if (cleaned === '') return fallback;
      const n = Number.parseInt(cleaned, 10);
      return Number.isInteger(n) ? n : Number.NaN;
    };

    const payload: RewardFormInput = {
      name: rewardForm.name,
      description: rewardForm.description,
      pointsCost: parseIntVal(rewardForm.pointsCost, 0),
      type: rewardForm.type,
      discountValue:
        rewardForm.type === 'discount_percent' || rewardForm.type === 'discount_amount'
          ? parseIntVal(rewardForm.discountValue, 0)
          : 0,
      estimatedCostEgp: parseIntVal(rewardForm.estimatedCostEgp, 0),
      monthlyLimit: parseIntVal(rewardForm.monthlyLimit, 0),
      stockRemaining: parseIntVal(rewardForm.stockRemaining, -1),
      expiryDays: parseIntVal(rewardForm.expiryDays, 30),
      active: rewardForm.active,
    };

    setRewardSaving(true);
    try {
      if (editingReward) {
        await updateReward(currentUser, editingReward, payload);
        showNotice(`تم تحديث المكافأة "${payload.name}" بنجاح.`);
      } else {
        await createReward(currentUser, payload);
        showNotice(`تمت إضافة المكافأة "${payload.name}" إلى الكتالوج.`);
      }
      setRewardModalOpen(false);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setRewardFormError(err instanceof Error ? err.message : 'تعذر حفظ المكافأة.');
    } finally {
      setRewardSaving(false);
    }
  };

  const handleConfirmArchiveToggle = async () => {
    if (!isAdmin || !archiveTarget || archiving) return;
    setArchiving(true);
    try {
      const nextActive = !archiveTarget.active;
      await toggleRewardActive(currentUser, archiveTarget, nextActive);
      showNotice(
        nextActive
          ? `تمت إعادة تفعيل المكافأة "${archiveTarget.name}".`
          : `تمت أرشفة المكافأة "${archiveTarget.name}" بنجاح.`
      );
      setArchiveTarget(null);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة المكافأة.');
    } finally {
      setArchiving(false);
    }
  };

  // ==================== Trainee Redeem Action ====================

  const handleConfirmRedeem = async () => {
    if (!redeemTarget || redeemSubmitting) return;
    setRedeemSubmitting(true);
    setError(null);
    try {
      const res = await requestRewardRedemption(currentUser, redeemTarget);
      showNotice(
        `تم إرسال طلب استبدال "${redeemTarget.name}" بنجاح وحجز ${redeemTarget.pointsCost} نقطة (رصيدك المتاح الآن: ${res.newBalance} نقطة).`
      );
      setRedeemTarget(null);
      setActiveSubTab('tertiary');
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال طلب الاستبدال.');
      setRedeemTarget(null);
    } finally {
      setRedeemSubmitting(false);
    }
  };

  // ==================== Staff/Admin Queue Decision ====================

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isManager || !decisionTarget || decisionBusy) return;
    setDecisionError(null);
    setDecisionBusy(true);

    try {
      if (decisionTarget.mode === 'approve') {
        const res = await approveRewardRedemption(
          currentUser,
          decisionTarget.redemption,
          decisionNote
        );
        showNotice(
          `تم اعتماد المكافأة وإصدار القسيمة ${res.voucherCode} (سارية حتى ${res.expiresAt}).`
        );
      } else {
        const res = await rejectRewardRedemption(
          currentUser,
          decisionTarget.redemption,
          decisionNote
        );
        showNotice(
          `تم رفض الطلب ورد ${decisionTarget.redemption.pointsCost} نقطة إلى رصيد العضو (الرصيد الآن: ${res.newBalance} نقطة).`
        );
      }
      setDecisionTarget(null);
      setDecisionNote('');
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : 'تعذر تنفيذ القرار.');
    } finally {
      setDecisionBusy(false);
    }
  };

  // ==================== Reception Counter Voucher Check & Fulfill ====================

  const handleCounterLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isManager || counterLookupBusy) return;
    const clean = counterCodeInput.trim().toUpperCase();
    if (!clean) return;
    setCounterLookupBusy(true);
    setError(null);
    setCounterVoucher(null);
    try {
      const found = await findVoucherByCode(currentUser, clean);
      if (!found) {
        setError(`لا توجد قسيمة مطابقة للرمز "${clean}".`);
      } else {
        setCounterVoucher(found);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فحص القسيمة.');
    } finally {
      setCounterLookupBusy(false);
    }
  };

  const handleFulfillVoucher = async (voucher: VoucherRecord) => {
    if (!isManager || counterFulfillBusy) return;
    setCounterFulfillBusy(true);
    setError(null);
    try {
      await fulfillNonDiscountVoucher(currentUser, voucher);
      showNotice(`تم تسليم المكافأة وتفعيل القسيمة ${voucher.code} كمستخدمة بنجاح.`);
      if (counterVoucher?.id === voucher.id) {
        setCounterVoucher({ ...voucher, status: 'used' });
      }
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسليم القسيمة.');
    } finally {
      setCounterFulfillBusy(false);
    }
  };

  const handleAdminVoucherStatus = async (
    voucher: VoucherRecord,
    targetStatus: 'expired' | 'voided'
  ) => {
    if (!isAdmin) return;
    setError(null);
    try {
      await expireOrVoidVoucherAdminOnly(currentUser, voucher, targetStatus);
      showNotice(
        targetStatus === 'expired'
          ? `تم تحديث حالة القسيمة ${voucher.code} إلى منتهية الصلاحية.`
          : `تم إلغاء القسيمة ${voucher.code}.`
      );
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث حالة القسيمة.');
    }
  };

  const managerTabs: Array<{ id: 'primary' | 'secondary' | 'tertiary'; label: string; count?: number }> =
    isManager
      ? [
          { id: 'primary', label: 'طلبات الاستبدال', count: pendingCount },
          { id: 'secondary', label: 'كتالوج المكافآت', count: rewards.length },
          { id: 'tertiary', label: 'القسائم الصادرة', count: vouchers.length },
        ]
      : [
          { id: 'primary', label: 'استبدال النقاط', count: rewards.filter((r) => r.active).length },
          { id: 'secondary', label: 'قسائمي', count: usableVouchersCount },
          { id: 'tertiary', label: 'سجل طلباتي', count: redemptions.length },
        ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-[#C9A84C]/35 bg-gradient-to-br from-[#C9A84C]/12 via-[#0B0B0D] to-[#08080A] p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#C9A84C]/40 bg-black">
              <Gift className="h-5 w-5 text-[#C9A84C]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-black text-white">
                المكافآت والقسائم
              </h1>
              <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                {isManager
                  ? 'إدارة كتالوج المكافآت، مراجعة طلبات الاستبدال، وإصدار قسائم الخصم والهدايا المرتبطة بالمالية.'
                  : 'استبدل نقاط حضورك بمكافآت النادي وقسائم الخصم على الاشتراكات.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isManager && (
              <div className="rounded-xl border border-[#C9A84C]/45 bg-black/80 px-3.5 py-2 flex items-center gap-2">
                <Coins className="w-4 h-4 text-[#C9A84C]" />
                <div className="text-xs">
                  <span className="text-zinc-400">رصيدك المتاح: </span>
                  <strong className="text-[#C9A84C] font-black tabular-nums">
                    {myBalance} نقطة
                  </strong>
                </div>
              </div>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={openCreateRewardModal}
                className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة مكافأة</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void loadAll()}
              aria-label="تحديث بيانات المكافآت"
              className="min-h-[42px] min-w-[42px] rounded-xl border border-zinc-800 bg-black text-zinc-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Staff Approval Limit Info */}
        {isStaff && (
          <div className="mt-4 rounded-xl border border-zinc-800 bg-black/70 px-3.5 py-2.5 flex items-center gap-2 text-xs text-zinc-300">
            <ShieldAlert className="w-4 h-4 text-[#C9A84C] shrink-0" />
            <span>
              سقف اعتماد موظف الاستقبال:{' '}
              <strong className="text-[#C9A84C] tabular-nums">
                {cfg.staffMaxRewardApprovePoints} نقطة
              </strong>
              . أي طلب بقيمة أعلى يُحوَّل لمدير النظام للاعتماد أو الرفض.
            </span>
          </div>
        )}
      </section>

      {/* Reception Counter Voucher Lookup (Admin & Staff) */}
      {isManager && (
        <section className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#C9A84C]" />
              <h2 className="text-xs sm:text-sm font-bold text-white">
                فحص وتسليم قسيمة بالرمز عند الاستقبال
              </h2>
            </div>
            <span className="text-[11px] text-zinc-400">
              قسائم الخصم تُطبق داخل شاشة «الاشتراكات»، والهدايا والحصص تُسلّم هنا.
            </span>
          </div>

          <form onSubmit={handleCounterLookup} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              dir="ltr"
              value={counterCodeInput}
              onChange={(e) => setCounterCodeInput(e.target.value.toUpperCase())}
              placeholder="LSG-XXXX-YYYY"
              className="flex-1 min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white font-mono-num uppercase placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
            <button
              type="submit"
              disabled={counterLookupBusy || !counterCodeInput.trim()}
              className="min-h-[42px] rounded-lg bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-40 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              {counterLookupBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>فحص القسيمة</span>
            </button>
          </form>

          {counterVoucher && (
            <div className="rounded-xl border border-[#C9A84C]/40 bg-black p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-num font-black text-sm text-[#C9A84C]" dir="ltr">
                    {counterVoucher.code}
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${getVoucherStatusBadge(
                      counterVoucher.status,
                      counterVoucher.status === 'active' && counterVoucher.expiresAt < todayKey
                    )}`}
                  >
                    {counterVoucher.status === 'active' && counterVoucher.expiresAt < todayKey
                      ? 'منتهية الصلاحية'
                      : VOUCHER_STATUS_LABELS_AR[counterVoucher.status]}
                  </span>
                </div>
                <p className="font-bold text-white">
                  {counterVoucher.memberName} — {counterVoucher.rewardName}
                </p>
                <p className="text-zinc-400">
                  {formatRewardBenefitAr(counterVoucher)} · صالحة حتى{' '}
                  <span className="font-mono-num" dir="ltr">
                    {counterVoucher.expiresAt}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isVoucherUsableToday(counterVoucher, todayKey) &&
                  (counterVoucher.rewardType === 'discount_percent' ||
                  counterVoucher.rewardType === 'discount_amount' ? (
                    <span className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-200">
                      قسيمة خصم — طبّقها عند تسجيل الاشتراك
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={counterFulfillBusy}
                      onClick={() => void handleFulfillVoucher(counterVoucher)}
                      className="min-h-[38px] rounded-lg bg-emerald-500 px-3.5 text-xs font-extrabold text-black hover:bg-emerald-400 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{counterFulfillBusy ? 'جارٍ التسليم...' : 'تسليم وتفعيل كمستخدمة'}</span>
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => setCounterVoucher(null)}
                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Alerts */}
      {toast && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A] bg-[#A52A2A]/15 px-4 py-3 text-xs sm:text-sm text-red-200 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Sub-Tabs */}
      <nav
        aria-label="أقسام المكافآت"
        className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-zinc-900 bg-[#0b0b0d] p-1.5"
      >
        {managerTabs.map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`min-h-[40px] rounded-lg px-3.5 py-2 text-xs font-extrabold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active ? 'bg-[#C9A84C] text-black' : 'text-zinc-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                    active ? 'bg-black/20 text-black' : 'bg-zinc-900 text-[#C9A84C]'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-xl border border-zinc-900 bg-[#0b0b0d]" />
          ))}
        </div>
      ) : isManager ? (
        /* ================= ADMIN / STAFF VIEWS ================= */
        activeSubTab === 'primary' ? (
          /* 1. Redemption Queue */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'pending', label: 'قيد المراجعة' },
                  { id: 'approved', label: 'معتمدة' },
                  { id: 'used', label: 'مستخدمة' },
                  { id: 'rejected', label: 'مرفوضة' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQueueFilter(f.id)}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs font-bold cursor-pointer ${
                    queueFilter === f.id
                      ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                      : 'border-zinc-800 bg-[#0b0b0d] text-zinc-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredRedemptions.length === 0 ? (
              <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
                <Clock className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-sm font-bold text-white">لا توجد طلبات استبدال في هذا الفلتر</p>
                <p className="text-xs text-zinc-400">
                  تظهر هنا طلبات المتدربين لاستبدال نقاط الحضور بالمكافآت فور إرسالها.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredRedemptions.map((red) => {
                  const exceedsStaffCap =
                    isStaff && red.pointsCost > cfg.staffMaxRewardApprovePoints;
                  return (
                    <article
                      key={red.id}
                      className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-extrabold text-white">{red.memberName}</h3>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${getRedemptionStatusBadge(
                              red.status
                            )}`}
                          >
                            {REWARD_REDEMPTION_STATUS_LABELS_AR[red.status]}
                          </span>
                          <span className="rounded-md bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-[10px] font-bold text-[#C9A84C] tabular-nums">
                            {red.pointsCost} نقطة
                          </span>
                        </div>

                        <p className="text-xs sm:text-sm font-semibold text-zinc-200">
                          {red.rewardName} ·{' '}
                          <span className="text-[#C9A84C]">
                            {formatRewardBenefitAr({
                              rewardType: red.rewardType,
                              discountValue: red.discountValue,
                            })}
                          </span>
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                          <span>تاريخ الطلب: {formatCairoDateTime(red.createdAt)}</span>
                          <span>التكلفة التقديرية: {formatEGP(red.estimatedCostEgp)}</span>
                          {red.voucherCode && (
                            <span className="font-mono-num text-emerald-300 font-bold" dir="ltr">
                              قسيمة: {red.voucherCode}
                            </span>
                          )}
                          {red.handledByName && (
                            <span>بواسطة: {red.handledByName}</span>
                          )}
                        </div>

                        {red.statusReason && (
                          <p className="text-xs text-zinc-300 bg-black/70 border border-zinc-900 rounded-lg px-2.5 py-1.5">
                            ملاحظة/السبب: {red.statusReason}
                          </p>
                        )}
                      </div>

                      {red.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {exceedsStaffCap ? (
                            <span className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-200">
                              يتجاوز سقف الموظف ({cfg.staffMaxRewardApprovePoints} نقطة) — يتطلب مدير النظام
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setDecisionTarget({ mode: 'approve', redemption: red });
                                  setDecisionNote('');
                                  setDecisionError(null);
                                }}
                                className="min-h-[40px] rounded-lg bg-emerald-500 px-3.5 text-xs font-extrabold text-black hover:bg-emerald-400 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                                <span>اعتماد وإصدار قسيمة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDecisionTarget({ mode: 'reject', redemption: red });
                                  setDecisionNote('');
                                  setDecisionError(null);
                                }}
                                className="min-h-[40px] rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 px-3.5 text-xs font-bold text-red-200 hover:bg-[#A52A2A]/30 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <XCircle className="w-4 h-4" />
                                <span>رفض ورد النقاط</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : activeSubTab === 'secondary' ? (
          /* 2. Admin / Staff Rewards Catalog */
          rewards.length === 0 ? (
            <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-3">
              <Gift className="w-9 h-9 text-[#C9A84C] mx-auto" />
              <p className="text-sm font-bold text-white">كتالوج المكافآت فارغ حالياً</p>
              <p className="text-xs text-zinc-400">
                أضف مكافآت مثل حصة مجانية، خصم نسبة % على التجديد، خصم مبلغ ثابت، أو مشروب من الكافتيريا.
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={openCreateRewardModal}
                  className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة أول مكافأة</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {rewards.map((rew) => (
                <article
                  key={rew.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                    rew.active
                      ? 'border-zinc-800 bg-[#0b0b0d]'
                      : 'border-zinc-900 bg-[#070709] opacity-75'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block rounded-md border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2 py-0.5 text-[10px] font-bold text-[#f3dfb0]">
                          {REWARD_TYPE_LABELS_AR[rew.type]}
                        </span>
                        <h3 className="text-sm sm:text-base font-extrabold text-white mt-1.5">
                          {rew.name}
                        </h3>
                      </div>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                          rew.active
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {rew.active ? 'مفعّلة' : 'مؤرشفة'}
                      </span>
                    </div>

                    {rew.description && (
                      <p className="text-xs text-zinc-400 leading-relaxed">{rew.description}</p>
                    )}

                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-zinc-900 bg-black p-2.5 text-[11px]">
                      <div>
                        <span className="text-zinc-500 block">التكلفة بالنقاط</span>
                        <strong className="text-[#C9A84C] font-black tabular-nums">
                          {rew.pointsCost} نقطة
                        </strong>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">المخزون المتاح</span>
                        <strong
                          className={`font-bold tabular-nums ${
                            rew.stockRemaining === 0 ? 'text-[#e05252]' : 'text-white'
                          }`}
                        >
                          {rew.stockRemaining === -1
                            ? 'غير محدود'
                            : rew.stockRemaining === 0
                              ? 'نفد المخزون'
                              : `${rew.stockRemaining} قطعة`}
                        </strong>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">الحد الشهري للعضو</span>
                        <strong className="text-zinc-200 tabular-nums">
                          {rew.monthlyLimit === 0 ? 'بدون حد' : `${rew.monthlyLimit} / شهر`}
                        </strong>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">التكلفة التقديرية</span>
                        <strong className="text-zinc-200 tabular-nums">
                          {formatEGP(rew.estimatedCostEgp)}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center gap-2 pt-2 border-t border-zinc-900">
                      <button
                        type="button"
                        onClick={() => openEditRewardModal(rew)}
                        className="flex-1 min-h-[38px] rounded-lg border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setArchiveTarget(rew)}
                        className={`min-h-[38px] px-3 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          rew.active
                            ? 'border-zinc-800 bg-black text-zinc-400 hover:text-amber-300'
                            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        {rew.active ? (
                          <>
                            <Archive className="w-3.5 h-3.5" />
                            <span>أرشفة</span>
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>تفعيل</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )
        ) : (
          /* 3. Issued Vouchers */
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'active', label: 'سارية' },
                    { id: 'used', label: 'مستخدمة' },
                    { id: 'expired', label: 'منتهية' },
                    { id: 'voided', label: 'ملغاة' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setVoucherFilter(f.id)}
                    className={`min-h-[36px] rounded-lg border px-3 text-xs font-bold cursor-pointer ${
                      voucherFilter === f.id
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                        : 'border-zinc-800 bg-[#0b0b0d] text-zinc-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {expiringVouchersCount > 0 && (
                  <button
                    type="button"
                    disabled={dispatchingExpiry}
                    onClick={() => void handleDispatchExpiryAlerts()}
                    className="min-h-[38px] rounded-lg border border-amber-500/45 bg-amber-500/15 px-3 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {dispatchingExpiry ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BellRing className="w-3.5 h-3.5" />
                    )}
                    <span>تنبيه قرب انتهاء ({expiringVouchersCount})</span>
                  </button>
                )}

                <div className="relative sm:w-64">
                  <Search className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={voucherSearch}
                    onChange={(e) => setVoucherSearch(e.target.value)}
                    placeholder="بحث بالرمز أو اسم العضو..."
                    className="w-full min-h-[38px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-9 pl-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {filteredVouchers.length === 0 ? (
              <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
                <Ticket className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-sm font-bold text-white">لا توجد قسائم مطابقة</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredVouchers.map((v) => {
                  const dateExpired = v.status === 'active' && v.expiresAt < todayKey;
                  const usable = isVoucherUsableToday(v, todayKey);
                  const isDiscount =
                    v.rewardType === 'discount_percent' || v.rewardType === 'discount_amount';
                  return (
                    <article
                      key={v.id}
                      className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-black text-sm text-[#C9A84C]" dir="ltr">
                              {v.code}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${getVoucherStatusBadge(
                                v.status,
                                dateExpired
                              )}`}
                            >
                              {dateExpired ? 'منتهية الصلاحية' : VOUCHER_STATUS_LABELS_AR[v.status]}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-white mt-1 truncate">
                            {v.memberName} — {v.rewardName}
                          </p>
                          <p className="text-xs text-zinc-400">
                            {formatRewardBenefitAr(v)} · انتهاء:{' '}
                            <span className="font-mono-num" dir="ltr">
                              {v.expiresAt}
                            </span>
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleCopyCode(v.code)}
                          aria-label={`نسخ رمز ${v.code}`}
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-zinc-800 bg-black text-zinc-400 hover:text-white inline-flex items-center justify-center cursor-pointer shrink-0"
                        >
                          {copiedCode === v.code ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-900 text-[11px] text-zinc-400">
                        <span>طلب #{v.redemptionId.slice(0, 8)}</span>
                        {v.usedSubscriptionId && (
                          <span className="text-sky-300 font-semibold">
                            {v.usedSubscriptionId === 'direct_fulfillment'
                              ? 'تم التسليم بالاستقبال'
                              : `اشتراك #${v.usedSubscriptionId.slice(0, 8)}`}
                          </span>
                        )}
                      </div>

                      {usable && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {!isDiscount && (
                            <button
                              type="button"
                              disabled={counterFulfillBusy}
                              onClick={() => void handleFulfillVoucher(v)}
                              className="min-h-[36px] rounded-lg bg-emerald-500 px-3 text-xs font-extrabold text-black hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                            >
                              تسليم وتفعيل كمستخدمة
                            </button>
                          )}
                          {isAdmin && dateExpired && (
                            <button
                              type="button"
                              onClick={() => void handleAdminVoucherStatus(v, 'expired')}
                              className="min-h-[36px] rounded-lg border border-zinc-700 bg-black px-3 text-xs font-bold text-zinc-300 cursor-pointer"
                            >
                              تعليم كمنتهية
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleAdminVoucherStatus(v, 'voided')}
                              className="min-h-[36px] rounded-lg border border-[#A52A2A]/60 bg-[#A52A2A]/10 px-3 text-xs font-bold text-red-200 hover:bg-[#A52A2A]/25 cursor-pointer"
                            >
                              إلغاء القسيمة
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : /* ================= TRAINEE PORTAL REWARDS ================= */
      activeSubTab === 'primary' ? (
        /* 1. Browse & Redeem Active Rewards */
        rewards.filter((r) => r.active).length === 0 ? (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
            <Gift className="w-9 h-9 text-[#C9A84C] mx-auto" />
            <p className="text-sm font-bold text-white">لا توجد مكافآت متاحة للاستبدال حالياً</p>
            <p className="text-xs text-zinc-400">
              واصل تسجيل حضورك المنتظم لجمع النقاط وستظهر هنا مكافآت النادي المتاحة.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {rewards
              .filter((r) => r.active)
              .map((rew) => {
                const outOfStock = rew.stockRemaining === 0;
                const affordable = myBalance >= rew.pointsCost;
                const missingPoints = Math.max(0, rew.pointsCost - myBalance);

                return (
                  <article
                    key={rew.id}
                    className="rounded-2xl border border-zinc-800 bg-[#0b0b0d] p-4 flex flex-col justify-between gap-4 hover:border-[#C9A84C]/50 transition-colors"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2 py-0.5 text-[10px] font-bold text-[#f3dfb0]">
                          <Tag className="w-3 h-3" />
                          <span>{REWARD_TYPE_LABELS_AR[rew.type]}</span>
                        </span>
                        <span className="rounded-lg bg-black border border-[#C9A84C]/40 px-2.5 py-1 text-xs font-black text-[#C9A84C] tabular-nums shrink-0">
                          {rew.pointsCost} نقطة
                        </span>
                      </div>

                      <h3 className="text-base font-extrabold text-white">{rew.name}</h3>
                      {rew.description && (
                        <p className="text-xs text-zinc-400 leading-relaxed">{rew.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 pt-1">
                        <span>صلاحية القسيمة: {rew.expiryDays} يوم</span>
                        {rew.monthlyLimit > 0 && (
                          <span>· الحد: {rew.monthlyLimit} شهرياً</span>
                        )}
                        {rew.stockRemaining > 0 && (
                          <span className="text-amber-300">· متبقي {rew.stockRemaining}</span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={outOfStock || !affordable}
                      onClick={() => setRedeemTarget(rew)}
                      className={`min-h-[42px] w-full rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors ${
                        outOfStock || !affordable
                          ? 'bg-zinc-900 text-zinc-500 border border-zinc-800 cursor-not-allowed'
                          : 'bg-[#C9A84C] text-black hover:bg-[#d8b95c] cursor-pointer'
                      }`}
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {outOfStock
                          ? 'نفد المخزون مؤقتاً'
                          : !affordable
                            ? `ينقصك ${missingPoints} نقطة`
                            : 'استبدال الآن'}
                      </span>
                    </button>
                  </article>
                );
              })}
          </div>
        )
      ) : activeSubTab === 'secondary' ? (
        /* 2. Trainee My Vouchers */
        vouchers.length === 0 ? (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
            <Ticket className="w-9 h-9 text-zinc-600 mx-auto" />
            <p className="text-sm font-bold text-white">لا توجد لديك قسائم بعد</p>
            <p className="text-xs text-zinc-400">
              عند اعتماد الإدارة لطلب استبدال المكافأة، ستظهر قسيمتك الخاصة هنا للاستخدام لمرة واحدة.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {vouchers.map((v) => {
              const dateExpired = v.status === 'active' && v.expiresAt < todayKey;
              const usable = isVoucherUsableToday(v, todayKey);
              const daysLeft = usable ? Math.max(0, diffDaysBetweenKeys(todayKey, v.expiresAt)) : 0;
              const expiringSoon = usable && daysLeft <= 3;

              return (
                <article
                  key={v.id}
                  className={`rounded-2xl border p-4 space-y-3 ${
                    usable
                      ? 'border-[#C9A84C]/50 bg-gradient-to-br from-[#C9A84C]/12 via-[#0B0B0D] to-[#08080A]'
                      : 'border-zinc-900 bg-[#0b0b0d] opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-bold ${getVoucherStatusBadge(
                          v.status,
                          dateExpired
                        )}`}
                      >
                        {dateExpired ? 'منتهية الصلاحية' : VOUCHER_STATUS_LABELS_AR[v.status]}
                      </span>
                      <h3 className="text-base font-extrabold text-white mt-1.5">
                        {v.rewardName}
                      </h3>
                      <p className="text-xs text-[#C9A84C] font-semibold">
                        {formatRewardBenefitAr(v)}
                      </p>
                    </div>

                    {expiringSoon && (
                      <span className="rounded-md border border-amber-500/45 bg-amber-500/15 px-2 py-1 text-[10px] font-extrabold text-amber-200 shrink-0">
                        تنتهي خلال {daysLeft === 0 ? 'اليوم' : `${daysLeft} أيام`}
                      </span>
                    )}
                  </div>

                  <div className="rounded-xl border border-zinc-800 bg-black/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] text-zinc-500 block">رمز القسيمة (للاستخدام مرة واحدة)</span>
                      <strong className="font-mono-num text-base font-black text-white tracking-wider" dir="ltr">
                        {v.code}
                      </strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(v.code)}
                      className="min-h-[36px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedCode === v.code ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-300">تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span>
                      صالحة حتى:{' '}
                      <strong className="text-zinc-200 font-mono-num" dir="ltr">
                        {v.expiresAt}
                      </strong>
                    </span>
                    <span>
                      {v.rewardType === 'discount_percent' || v.rewardType === 'discount_amount'
                        ? 'أبرز الرمز للاستقبال عند تجديد الاشتراك'
                        : 'أبرز الرمز للاستقبال لاستلام المكافأة'}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : /* 3. Trainee My Redemptions History */
      redemptions.length === 0 ? (
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
          <Clock className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-bold text-white">لم ترسل أي طلبات استبدال بعد</p>
        </div>
      ) : (
        <div className="space-y-3">
          {redemptions.map((red) => (
            <article
              key={red.id}
              className="rounded-xl border border-zinc-800 bg-[#0b0b0d] p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-extrabold text-white">{red.rewardName}</h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${getRedemptionStatusBadge(
                      red.status
                    )}`}
                  >
                    {REWARD_REDEMPTION_STATUS_LABELS_AR[red.status]}
                  </span>
                </div>
                <span className="text-xs font-black text-[#C9A84C] tabular-nums">
                  -{red.pointsCost} نقطة
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                <span>التاريخ: {formatCairoDateTime(red.createdAt)}</span>
                {red.voucherCode && (
                  <span className="font-mono-num font-bold text-emerald-300" dir="ltr">
                    رمز القسيمة: {red.voucherCode}
                  </span>
                )}
              </div>

              {red.statusReason && (
                <p className="text-xs text-zinc-300 bg-black/70 border border-zinc-900 rounded-lg px-2.5 py-1.5">
                  {red.status === 'rejected' ? 'سبب الرفض (تم رد النقاط): ' : 'ملاحظة: '}
                  {red.statusReason}
                </p>
              )}
            </article>
          ))}
        </div>
      )}

      {/* ================= MODAL: Trainee Confirm Redeem ================= */}
      {redeemTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-redeem-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
          onClick={(e) => {
            if (e.target === e.currentTarget && !redeemSubmitting) setRedeemTarget(null);
          }}
        >
          <div className="min-h-full flex items-center justify-center">
            <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#0b0b0d] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 id="confirm-redeem-title" className="text-base font-extrabold text-white">
                  تأكيد طلب استبدال المكافأة
                </h2>
                <button
                  type="button"
                  disabled={redeemSubmitting}
                  onClick={() => setRedeemTarget(null)}
                  className="min-h-[36px] min-w-[36px] rounded-lg text-zinc-400 hover:text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-black p-3.5 space-y-2 text-xs">
                <p className="font-extrabold text-white text-sm">{redeemTarget.name}</p>
                <p className="text-[#C9A84C]">{formatRewardBenefitAr(redeemTarget)}</p>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-zinc-900 tabular-nums">
                  <div>
                    <span className="text-zinc-500 block">رصيدك الحالي</span>
                    <strong className="text-white">{myBalance}</strong>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">التكلفة</span>
                    <strong className="text-[#e05252]">-{redeemTarget.pointsCost}</strong>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">المتبقي</span>
                    <strong className="text-emerald-400">
                      {Math.max(0, myBalance - redeemTarget.pointsCost)}
                    </strong>
                  </div>
                </div>
              </div>

              <p className="text-xs text-zinc-400 leading-relaxed">
                سيتم حجز النقاط وإرسال الطلب للمراجعة. في حال رفض الطلب تُرد النقاط كاملة إلى رصيدك تلقائياً.
              </p>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={redeemSubmitting}
                  onClick={() => setRedeemTarget(null)}
                  className="min-h-[40px] rounded-lg border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={redeemSubmitting}
                  onClick={() => void handleConfirmRedeem()}
                  className="min-h-[40px] rounded-lg bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {redeemSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>{redeemSubmitting ? 'جارٍ الإرسال...' : 'تأكيد الاستبدال'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL: Approve / Reject Redemption ================= */}
      {decisionTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-modal-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
        >
          <div className="min-h-full flex items-center justify-center">
            <form
              onSubmit={handleDecisionSubmit}
              className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#0b0b0d] p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 id="decision-modal-title" className="text-base font-extrabold text-white">
                  {decisionTarget.mode === 'approve'
                    ? 'اعتماد طلب الاستبدال وإصدار قسيمة'
                    : 'رفض الطلب ورد النقاط'}
                </h2>
                <button
                  type="button"
                  disabled={decisionBusy}
                  onClick={() => setDecisionTarget(null)}
                  className="min-h-[36px] min-w-[36px] rounded-lg text-zinc-400 hover:text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {decisionError && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200"
                >
                  {decisionError}
                </div>
              )}

              <div className="rounded-xl border border-zinc-800 bg-black p-3.5 text-xs space-y-1">
                <p className="font-extrabold text-white">
                  {decisionTarget.redemption.memberName} — {decisionTarget.redemption.rewardName}
                </p>
                <p className="text-[#C9A84C] font-bold">
                  {decisionTarget.redemption.pointsCost} نقطة ·{' '}
                  {formatRewardBenefitAr({
                    rewardType: decisionTarget.redemption.rewardType,
                    discountValue: decisionTarget.redemption.discountValue,
                  })}
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="decision-note" className="block text-xs font-bold text-zinc-300">
                  {decisionTarget.mode === 'approve'
                    ? 'ملاحظة للعضو (اختياري)'
                    : 'سبب الرفض (إلزامي — 3 أحرف على الأقل)'}
                </label>
                <textarea
                  id="decision-note"
                  rows={3}
                  required={decisionTarget.mode === 'reject'}
                  maxLength={POINTS_VALIDATION_LIMITS.reasonMax}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder={
                    decisionTarget.mode === 'approve'
                      ? 'مثال: مبروك! يمكنك إبراز القسيمة للاستقبال.'
                      : 'مثال: نفد هذا الصنف مؤقتاً وتمت إعادة نقاطك كاملة.'
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={decisionBusy}
                  onClick={() => setDecisionTarget(null)}
                  className="min-h-[40px] rounded-lg border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={decisionBusy}
                  className={`min-h-[40px] rounded-lg px-4 text-xs font-extrabold disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer ${
                    decisionTarget.mode === 'approve'
                      ? 'bg-emerald-500 text-black hover:bg-emerald-400'
                      : 'bg-[#A52A2A] text-white hover:bg-[#b83232]'
                  }`}
                >
                  {decisionBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {decisionTarget.mode === 'approve'
                      ? 'اعتماد وإصدار القسيمة'
                      : 'تأكيد الرفض ورد النقاط'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: Admin Create / Edit Reward ================= */}
      {rewardModalOpen && isAdmin && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reward-form-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-8">
            <form
              onSubmit={handleSaveReward}
              className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
                <h2 id="reward-form-title" className="text-base font-extrabold text-white">
                  {editingReward ? 'تعديل مكافأة في الكتالوج' : 'إضافة مكافأة جديدة'}
                </h2>
                <button
                  type="button"
                  disabled={rewardSaving}
                  onClick={() => setRewardModalOpen(false)}
                  className="min-h-[36px] min-w-[36px] rounded-lg text-zinc-400 hover:text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {rewardFormError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200"
                  >
                    {rewardFormError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 space-y-1">
                    <label htmlFor="rew-name" className="block text-xs font-bold text-zinc-300">
                      اسم المكافأة <span className="text-[#e05252]">*</span>
                    </label>
                    <input
                      id="rew-name"
                      type="text"
                      required
                      maxLength={POINTS_VALIDATION_LIMITS.rewardNameMax}
                      value={rewardForm.name}
                      onChange={(e) => setRewardForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="مثال: خصم 15% على التجديد الشهري"
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="rew-type" className="block text-xs font-bold text-zinc-300">
                      نوع المكافأة
                    </label>
                    <select
                      id="rew-type"
                      value={rewardForm.type}
                      onChange={(e) =>
                        setRewardForm((f) => ({
                          ...f,
                          type: e.target.value as RewardType,
                          discountValue:
                            e.target.value === 'discount_percent'
                              ? '15'
                              : e.target.value === 'discount_amount'
                                ? '100'
                                : '0',
                        }))
                      }
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                    >
                      {REWARD_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {REWARD_TYPE_LABELS_AR[t]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="rew-cost" className="block text-xs font-bold text-zinc-300">
                      التكلفة بالنقاط <span className="text-[#e05252]">*</span>
                    </label>
                    <input
                      id="rew-cost"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      required
                      value={rewardForm.pointsCost}
                      onChange={(e) => setRewardForm((f) => ({ ...f, pointsCost: e.target.value }))}
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  {(rewardForm.type === 'discount_percent' ||
                    rewardForm.type === 'discount_amount') && (
                    <div className="space-y-1">
                      <label htmlFor="rew-disc" className="block text-xs font-bold text-zinc-300">
                        {rewardForm.type === 'discount_percent'
                          ? 'نسبة الخصم (%) *'
                          : 'مبلغ الخصم (ج.م) *'}
                      </label>
                      <input
                        id="rew-disc"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        required
                        value={rewardForm.discountValue}
                        onChange={(e) =>
                          setRewardForm((f) => ({ ...f, discountValue: e.target.value }))
                        }
                        className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label htmlFor="rew-egp" className="block text-xs font-bold text-zinc-300">
                      التكلفة التقديرية للنادي (ج.م)
                    </label>
                    <input
                      id="rew-egp"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={rewardForm.estimatedCostEgp}
                      onChange={(e) =>
                        setRewardForm((f) => ({ ...f, estimatedCostEgp: e.target.value }))
                      }
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="rew-stock" className="block text-xs font-bold text-zinc-300">
                      المخزون (-1 لغير محدود)
                    </label>
                    <input
                      id="rew-stock"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={rewardForm.stockRemaining}
                      onChange={(e) =>
                        setRewardForm((f) => ({ ...f, stockRemaining: e.target.value }))
                      }
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="rew-limit" className="block text-xs font-bold text-zinc-300">
                      الحد الشهري للعضو (0 = بدون حد)
                    </label>
                    <input
                      id="rew-limit"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={rewardForm.monthlyLimit}
                      onChange={(e) =>
                        setRewardForm((f) => ({ ...f, monthlyLimit: e.target.value }))
                      }
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="rew-exp" className="block text-xs font-bold text-zinc-300">
                      صلاحية القسيمة (أيام)
                    </label>
                    <input
                      id="rew-exp"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={rewardForm.expiryDays}
                      onChange={(e) =>
                        setRewardForm((f) => ({ ...f, expiryDays: e.target.value }))
                      }
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label htmlFor="rew-desc" className="block text-xs font-bold text-zinc-300">
                      وصف المكافأة وشروطها (اختياري)
                    </label>
                    <textarea
                      id="rew-desc"
                      rows={2}
                      maxLength={POINTS_VALIDATION_LIMITS.rewardDescMax}
                      value={rewardForm.description}
                      onChange={(e) =>
                        setRewardForm((f) => ({ ...f, description: e.target.value }))
                      }
                      className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none resize-none"
                    />
                  </div>

                  <label className="sm:col-span-2 flex items-center gap-2 text-xs font-bold text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rewardForm.active}
                      onChange={(e) => setRewardForm((f) => ({ ...f, active: e.target.checked }))}
                      className="w-4 h-4 accent-[#C9A84C]"
                    />
                    <span>مفعّلة ومتاحة للمتدربين في الكتالوج</span>
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-900">
                  <button
                    type="button"
                    disabled={rewardSaving}
                    onClick={() => setRewardModalOpen(false)}
                    className="min-h-[42px] rounded-lg border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={rewardSaving}
                    className="min-h-[42px] rounded-lg bg-[#C9A84C] px-5 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {rewardSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{editingReward ? 'حفظ التعديلات' : 'إضافة المكافأة'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: Confirm Archive / Activate Reward ================= */}
      {archiveTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-rew-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
        >
          <div className="min-h-full flex items-center justify-center">
            <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#0b0b0d] p-5 space-y-4">
              <h2 id="archive-rew-title" className="text-base font-extrabold text-white">
                {archiveTarget.active ? 'أرشفة المكافأة؟' : 'إعادة تفعيل المكافأة؟'}
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400">
                {archiveTarget.active
                  ? `سيتم إخفاء "${archiveTarget.name}" من بوابة المتدربين دون حذف الطلبات أو القسائم السابقة.`
                  : `ستظهر "${archiveTarget.name}" مجدداً للمتدربين في الكتالوج.`}
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => setArchiveTarget(null)}
                  className="min-h-[40px] rounded-lg border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => void handleConfirmArchiveToggle()}
                  className="min-h-[40px] rounded-lg bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50 cursor-pointer"
                >
                  {archiving ? 'جارٍ التحديث...' : 'تأكيد'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
