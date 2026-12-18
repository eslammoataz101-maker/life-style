import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  Calendar,
  CheckCircle2,
  CreditCard,
  Gift,
  Percent,
  RefreshCw,
  Search,
  Ticket,
  User,
  X,
} from 'lucide-react';
import {
  listMembersPaginated,
  searchMembersGlobal,
} from '../services/membersService';
import { listActivePlansForSelection } from '../services/plansService';
import {
  findVoucherByCode,
  formatRewardBenefitAr,
  listVouchers,
} from '../services/rewardsService';
import {
  addDaysToDateKey,
  computeSubscriptionStatus,
  createOrRenewOrUpgradeSubscription,
} from '../services/subscriptionsService';
import type { UserAccount } from '../types/auth';
import {
  PAYMENT_METHOD_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  SUBSCRIPTION_VALIDATION_LIMITS,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type PaymentMethod,
  type SubscriptionPlan,
  type VoucherRecord,
} from '../types/gym';
import {
  formatEGP,
  getCairoTodayKey,
  parseLocalizedFloat,
  translateFirebaseAuthError,
} from '../utils/validation';
import { getSubscriptionStatusColor } from './MemberProfileView';

interface SubscriptionModalProps {
  actorProfile: UserAccount;
  mode: 'new' | 'renewal' | 'upgrade';
  initialMember?: MemberProfile | null;
  previousSubscription?: MemberSubscriptionRecord | null;
  onClose: () => void;
  onSaved: (info: { queuedOffline: boolean; receiptNumber: string | null }) => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'vodafone_cash', 'instapay', 'card'];

export const SubscriptionModal: React.FC<SubscriptionModalProps> = ({
  actorProfile,
  mode,
  initialMember = null,
  previousSubscription = null,
  onClose,
  onSaved,
}) => {
  const todayKey = getCairoTodayKey();

  const defaultStartDate = useMemo(() => {
    if (
      mode === 'renewal' &&
      previousSubscription &&
      previousSubscription.endDate >= todayKey &&
      previousSubscription.status !== 'cancelled'
    ) {
      return addDaysToDateKey(previousSubscription.endDate, 1);
    }
    return todayKey;
  }, [mode, previousSubscription, todayKey]);

  const [selectedMember, setSelectedMember] = useState<MemberProfile | null>(initialMember);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberOptions, setMemberOptions] = useState<MemberProfile[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(!initialMember);

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [selectedPlanId, setSelectedPlanId] = useState(
    mode === 'renewal' && previousSubscription ? previousSubscription.planId : ''
  );

  const [startDate, setStartDate] = useState(defaultStartDate);
  const [discountType, setDiscountType] = useState<'none' | 'amount' | 'percent'>('none');
  const [discountValueRaw, setDiscountValueRaw] = useState('');
  const [memberVouchers, setMemberVouchers] = useState<VoucherRecord[]>([]);
  const [loadingVouchers, setLoadingVouchers] = useState(false);
  const [appliedVoucher, setAppliedVoucher] = useState<VoucherRecord | null>(null);
  const [voucherCodeInput, setVoucherCodeInput] = useState('');
  const [voucherLookupBusy, setVoucherLookupBusy] = useState(false);
  const [voucherLookupError, setVoucherLookupError] = useState<string | null>(null);
  const [paidNowRaw, setPaidNowRaw] = useState('');
  const [paidTouched, setPaidTouched] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  // Load active plans once
  useEffect(() => {
    let mounted = true;
    void listActivePlansForSelection()
      .then((list) => {
        if (!mounted) return;
        setPlans(list);
        if (!selectedPlanId && list.length > 0) {
          const initialMatch =
            mode === 'renewal' && previousSubscription
              ? list.find((p) => p.id === previousSubscription.planId)
              : null;
          setSelectedPlanId(initialMatch ? initialMatch.id : list[0].id);
        }
      })
      .catch(() => {
        if (mounted) setPlans([]);
      })
      .finally(() => {
        if (mounted) setLoadingPlans(false);
      });
    return () => {
      mounted = false;
    };
  }, [mode, previousSubscription, selectedPlanId]);

  // Load / search members when member is not pre-locked
  useEffect(() => {
    if (initialMember) return;
    let cancelled = false;
    const trimmed = memberSearch.trim();
    const timer = window.setTimeout(() => {
      setLoadingMembers(true);
      const task = trimmed
        ? searchMembersGlobal(actorProfile, trimmed)
        : listMembersPaginated(actorProfile, { pageSize: 25 }).then((r) => r.items);

      void task
        .then((items) => {
          if (!cancelled) setMemberOptions(items);
        })
        .catch(() => {
          if (!cancelled) setMemberOptions([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingMembers(false);
        });
    }, trimmed ? 300 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [actorProfile, initialMember, memberSearch]);

  // Load active discount vouchers whenever selectedMember changes
  useEffect(() => {
    setAppliedVoucher(null);
    setVoucherCodeInput('');
    setVoucherLookupError(null);
    if (!selectedMember) {
      setMemberVouchers([]);
      return;
    }
    let cancelled = false;
    setLoadingVouchers(true);
    void listVouchers(actorProfile, { memberId: selectedMember.id, status: 'active' })
      .then((list) => {
        if (cancelled) return;
        const usable = list.filter(
          (v) =>
            v.status === 'active' &&
            v.expiresAt >= todayKey &&
            (v.rewardType === 'discount_percent' || v.rewardType === 'discount_amount')
        );
        setMemberVouchers(usable);
      })
      .catch(() => {
        if (!cancelled) setMemberVouchers([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingVouchers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [actorProfile, selectedMember, todayKey]);

  const applyVoucherSelection = (voucher: VoucherRecord | null) => {
    setVoucherLookupError(null);
    if (!voucher) {
      setAppliedVoucher(null);
      setDiscountType('none');
      setDiscountValueRaw('');
      setPaidTouched(false);
      return;
    }
    setAppliedVoucher(voucher);
    setDiscountType(voucher.rewardType === 'discount_percent' ? 'percent' : 'amount');
    setDiscountValueRaw(String(voucher.discountValue));
    setPaidTouched(false);
  };

  const handleLookupVoucherCode = async () => {
    if (!selectedMember) {
      setVoucherLookupError('اختر العضو أولاً قبل تطبيق رمز القسيمة.');
      return;
    }
    const clean = voucherCodeInput.trim().toUpperCase();
    if (!clean) {
      setVoucherLookupError('أدخل رمز القسيمة (مثال: LSG-XXXX-YYYY).');
      return;
    }
    setVoucherLookupBusy(true);
    setVoucherLookupError(null);
    try {
      const found = await findVoucherByCode(actorProfile, clean);
      if (!found) {
        setVoucherLookupError('لم يتم العثور على قسيمة بهذا الرمز.');
        return;
      }
      if (found.memberId !== selectedMember.id) {
        setVoucherLookupError(`هذه القسيمة مخصصة للعضو "${found.memberName}" وليس للعضو المحدد.`);
        return;
      }
      if (found.status !== 'active') {
        setVoucherLookupError('هذه القسيمة مستخدمة أو منتهية أو ملغاة بالفعل.');
        return;
      }
      if (found.expiresAt < todayKey) {
        setVoucherLookupError(`انتهت صلاحية هذه القسيمة بتاريخ ${found.expiresAt}.`);
        return;
      }
      if (found.rewardType !== 'discount_percent' && found.rewardType !== 'discount_amount') {
        setVoucherLookupError('هذه القسيمة خاصة بمكافأة عينية أو حصة مجانية ولا تُطبّق كخصم اشتراك.');
        return;
      }
      applyVoucherSelection(found);
      setVoucherCodeInput('');
    } catch (err) {
      setVoucherLookupError(err instanceof Error ? err.message : 'تعذر التحقق من القسيمة.');
    } finally {
      setVoucherLookupBusy(false);
    }
  };

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || null,
    [plans, selectedPlanId]
  );

  // Live financial & date calculations
  const preview = useMemo(() => {
    const basePrice = selectedPlan ? selectedPlan.priceEgp : 0;
    const parsedDisc = discountValueRaw.trim() ? parseLocalizedFloat(discountValueRaw) : 0;
    const validDisc = Number.isFinite(parsedDisc) && parsedDisc > 0 ? parsedDisc : 0;

    let discountAmount = 0;
    if (discountType === 'amount') {
      discountAmount = Math.min(basePrice, Math.round(validDisc * 100) / 100);
    } else if (discountType === 'percent') {
      const pct = Math.min(100, validDisc);
      discountAmount = Math.round(((basePrice * pct) / 100) * 100) / 100;
    }

    const finalPrice = Math.max(0, Math.round((basePrice - discountAmount) * 100) / 100);
    const parsedPaid = paidTouched
      ? paidNowRaw.trim() === ''
        ? 0
        : parseLocalizedFloat(paidNowRaw)
      : finalPrice;
    const paidNow =
      Number.isFinite(parsedPaid) && parsedPaid >= 0
        ? Math.round(parsedPaid * 100) / 100
        : 0;
    const remaining = Math.max(0, Math.round((finalPrice - Math.min(finalPrice, paidNow)) * 100) / 100);

    const days = selectedPlan
      ? selectedPlan.type === 'duration'
        ? Math.max(1, selectedPlan.durationDays)
        : selectedPlan.durationDays > 0
          ? selectedPlan.durationDays
          : 365
      : 30;
    const endDate = startDate ? addDaysToDateKey(startDate, days) : '';
    const status =
      selectedPlan && endDate
        ? computeSubscriptionStatus(
            {
              type: selectedPlan.type,
              endDate,
              totalSessions: selectedPlan.type === 'sessions' ? selectedPlan.sessionCount : 0,
              usedSessions: 0,
              status: 'active',
              frozenAt: '',
            },
            todayKey
          )
        : 'active';

    return {
      basePrice,
      discountAmount,
      finalPrice,
      paidNow,
      remaining,
      endDate,
      status,
    };
  }, [selectedPlan, discountType, discountValueRaw, paidNowRaw, paidTouched, startDate, todayKey]);

  // Keep default paidNow synced with finalPrice until user edits it
  useEffect(() => {
    if (!paidTouched && selectedPlan) {
      setPaidNowRaw(String(preview.finalPrice));
    }
  }, [paidTouched, selectedPlan, preview.finalPrice]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedMember) {
      setError('يرجى اختيار العضو أولاً.');
      return;
    }
    if (!selectedPlan) {
      setError('يرجى اختيار باقة اشتراك صالحة.');
      return;
    }

    const parsedDisc =
      discountType === 'none' || !discountValueRaw.trim()
        ? 0
        : parseLocalizedFloat(discountValueRaw);
    if (!Number.isFinite(parsedDisc) || parsedDisc < 0) {
      setError('قيمة الخصم المدخلة غير صالحة.');
      return;
    }
    if (discountType === 'percent' && parsedDisc > 100) {
      setError('نسبة الخصم لا يمكن أن تتجاوز 100%.');
      return;
    }
    if (!appliedVoucher && discountType === 'amount' && parsedDisc > selectedPlan.priceEgp) {
      setError('مبلغ الخصم لا يمكن أن يتجاوز سعر الباقة.');
      return;
    }

    const parsedPaid = paidNowRaw.trim() === '' ? 0 : parseLocalizedFloat(paidNowRaw);
    if (!Number.isFinite(parsedPaid) || parsedPaid < 0 || parsedPaid > preview.finalPrice) {
      setError(`المبلغ المدفوع الآن يجب أن يكون بين 0 و${formatEGP(preview.finalPrice)}.`);
      return;
    }

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const result = await createOrRenewOrUpgradeSubscription(actorProfile, {
        mode,
        member: selectedMember,
        plan: selectedPlan,
        startDate,
        discountType,
        discountValue: parsedDisc,
        paidNowEgp: parsedPaid,
        paymentMethod,
        notes,
        previousSubscription,
        appliedVoucher,
      });
      onSaved({ queuedOffline, receiptNumber: result.receiptNumber });
      onClose();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const titleText =
    mode === 'renewal'
      ? 'تجديد اشتراك عضو'
      : mode === 'upgrade'
        ? 'ترقية اشتراك عضو'
        : 'تسجيل اشتراك جديد';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sub-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-3 sm:py-8">
        <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg border border-[#C9A84C]/30 bg-[#C9A84C]/10 flex items-center justify-center shrink-0">
                {mode === 'upgrade' ? (
                  <ArrowUpCircle className="w-4 h-4 text-[#C9A84C]" />
                ) : mode === 'renewal' ? (
                  <RefreshCw className="w-4 h-4 text-[#C9A84C]" />
                ) : (
                  <Ticket className="w-4 h-4 text-[#C9A84C]" />
                )}
              </div>
              <div className="min-w-0">
                <h2 id="sub-modal-title" className="text-base sm:text-lg font-bold text-white truncate">
                  {titleText}
                </h2>
                <p className="text-xs text-zinc-400 truncate">
                  {mode === 'upgrade' && previousSubscription
                    ? `سيتم إلغاء الباقة الحالية (${previousSubscription.planName}) وتفعيل الباقة الجديدة فوراً.`
                    : 'اختر الباقة وتاريخ البداية والخصم والدفعة المحصّلة لتحديث الاشتراك وسجل المدفوعات.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Member Selection */}
            <div className="space-y-2">
              <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[#C9A84C]" />
                <span>
                  العضو <span className="text-[#e05252]">*</span>
                </span>
              </span>

              {initialMember ? (
                <div className="rounded-lg border border-zinc-800 bg-black px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{initialMember.fullName}</p>
                    <p className="text-xs text-zinc-400 font-mono-num" dir="ltr">
                      {initialMember.phone}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-bold shrink-0 ${getSubscriptionStatusColor(
                      initialMember.subscriptionStatus
                    )}`}
                  >
                    {SUBSCRIPTION_STATUS_LABELS_AR[initialMember.subscriptionStatus]}
                  </span>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="ابحث عن عضو بالاسم أو رقم الموبايل..."
                      className="w-full min-h-[42px] rounded-lg border border-zinc-800 bg-black pr-9 pl-3 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  {loadingMembers ? (
                    <div className="h-11 rounded-lg bg-zinc-900 animate-pulse" />
                  ) : memberOptions.length === 0 ? (
                    <p className="text-xs text-zinc-400 rounded-lg border border-zinc-900 bg-black p-3">
                      لا يوجد أعضاء مطابقون. تأكد من تسجيل العضو في قسم «الأعضاء» أولاً.
                    </p>
                  ) : (
                    <select
                      aria-label="اختيار العضو"
                      required
                      value={selectedMember?.id ?? ''}
                      onChange={(e) => {
                        const found = memberOptions.find((m) => m.id === e.target.value) || null;
                        setSelectedMember(found);
                      }}
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                    >
                      <option value="">— اختر عضواً —</option>
                      {memberOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName} ({m.phone}) — {SUBSCRIPTION_STATUS_LABELS_AR[m.subscriptionStatus]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* Plan & Start Date */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2 space-y-1.5">
                <label htmlFor="sub-plan" className="block text-xs font-semibold text-zinc-300">
                  باقة الاشتراك <span className="text-[#e05252]">*</span>
                </label>
                {loadingPlans ? (
                  <div className="h-11 rounded-lg bg-zinc-900 animate-pulse" />
                ) : plans.length === 0 ? (
                  <div className="rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3 text-xs text-[#f3dfb0]">
                    لا توجد باقات نشطة حالياً. يرجى إنشاء باقة من قسم «الباقات» أولاً.
                  </div>
                ) : (
                  <select
                    id="sub-plan"
                    required
                    value={selectedPlanId}
                    onChange={(e) => {
                      setSelectedPlanId(e.target.value);
                      setPaidTouched(false);
                    }}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    {plans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.name} — {formatEGP(plan.priceEgp)} (
                        {plan.type === 'duration'
                          ? `${plan.durationDays} يوم`
                          : `${plan.sessionCount} حصة`}
                        )
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sub-start-date"
                  className="text-xs font-semibold text-zinc-300 flex items-center gap-1"
                >
                  <Calendar className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>تاريخ البداية</span>
                </label>
                <input
                  id="sub-start-date"
                  type="date"
                  dir="ltr"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            {/* Reward Discount Voucher Integration */}
            {selectedMember && (
              <div className="rounded-xl border border-[#C9A84C]/30 bg-black/70 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#C9A84C] inline-flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5" />
                    <span>قسائم خصم المكافآت ({memberVouchers.length} سارية للعضو)</span>
                  </span>
                  {appliedVoucher && (
                    <button
                      type="button"
                      onClick={() => applyVoucherSelection(null)}
                      className="text-[11px] font-bold text-[#e05252] hover:underline cursor-pointer"
                    >
                      إزالة القسيمة
                    </button>
                  )}
                </div>

                {appliedVoucher ? (
                  <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">
                          {appliedVoucher.rewardName} · {formatRewardBenefitAr(appliedVoucher)}
                        </p>
                        <p className="text-[11px] text-emerald-200 font-mono-num" dir="ltr">
                          {appliedVoucher.code} · صالح حتى {appliedVoucher.expiresAt}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-zinc-300 bg-black/60 px-2 py-1 rounded">
                      مرجع طلب #{appliedVoucher.redemptionId.slice(0, 8)}
                    </span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      aria-label="اختيار قسيمة خصم للعضو"
                      disabled={loadingVouchers || memberVouchers.length === 0}
                      value=""
                      onChange={(e) => {
                        const found = memberVouchers.find((v) => v.id === e.target.value) || null;
                        if (found) applyVoucherSelection(found);
                      }}
                      className="min-h-[40px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-50"
                    >
                      <option value="">
                        {loadingVouchers
                          ? 'جارٍ البحث عن قسائم العضو...'
                          : memberVouchers.length > 0
                            ? '— اختر قسيمة سارية —'
                            : 'لا توجد قسائم خصم سارية حالياً'}
                      </option>
                      {memberVouchers.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.code} — {formatRewardBenefitAr(v)} (حتى {v.expiresAt})
                        </option>
                      ))}
                    </select>

                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        dir="ltr"
                        value={voucherCodeInput}
                        onChange={(e) => setVoucherCodeInput(e.target.value.toUpperCase())}
                        placeholder="أو أدخل رمز القسيمة LSG-..."
                        className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs text-white font-mono-num uppercase placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={voucherLookupBusy || !voucherCodeInput.trim()}
                        onClick={() => void handleLookupVoucherCode()}
                        className="min-h-[40px] px-3 rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/15 text-xs font-bold text-[#f3dfb0] hover:bg-[#C9A84C]/25 disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        {voucherLookupBusy ? 'فحص...' : 'تطبيق'}
                      </button>
                    </div>
                  </div>
                )}

                {voucherLookupError && (
                  <p className="text-[11px] text-[#e05252] font-semibold">{voucherLookupError}</p>
                )}
              </div>
            )}

            {/* Discount Section */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1">
                  <Percent className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>نوع الخصم {appliedVoucher ? '(مقفول بالقسيمة)' : ''}</span>
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'none', label: 'بدون' },
                      { value: 'amount', label: 'مبلغ ج.م' },
                      { value: 'percent', label: 'نسبة %' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={Boolean(appliedVoucher)}
                      onClick={() => {
                        setDiscountType(opt.value);
                        if (opt.value === 'none') setDiscountValueRaw('');
                        setPaidTouched(false);
                      }}
                      className={`min-h-[42px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        discountType === opt.value
                          ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#f3dfb0]'
                          : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sub-discount-val" className="block text-xs font-semibold text-zinc-300">
                  {discountType === 'percent'
                    ? 'نسبة الخصم (%)'
                    : discountType === 'amount'
                      ? 'قيمة الخصم (ج.م)'
                      : 'قيمة الخصم'}
                </label>
                <input
                  id="sub-discount-val"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  disabled={discountType === 'none' || Boolean(appliedVoucher)}
                  value={discountValueRaw}
                  onChange={(e) => {
                    setDiscountValueRaw(e.target.value);
                    setPaidTouched(false);
                  }}
                  placeholder={discountType === 'percent' ? '10' : '100'}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none disabled:opacity-40"
                />
              </div>
            </div>

            {/* Amount Paid Now & Payment Method */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="sub-paid-now" className="block text-xs font-semibold text-zinc-300">
                    المبلغ المدفوع الآن (ج.م)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPaidTouched(true);
                      setPaidNowRaw(String(preview.finalPrice));
                    }}
                    className="text-[11px] text-[#C9A84C] hover:underline cursor-pointer"
                  >
                    كامل المبلغ
                  </button>
                </div>
                <input
                  id="sub-paid-now"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={paidNowRaw}
                  onChange={(e) => {
                    setPaidTouched(true);
                    setPaidNowRaw(e.target.value);
                  }}
                  placeholder="0"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sub-pay-method"
                  className="text-xs font-semibold text-zinc-300 flex items-center gap-1"
                >
                  <CreditCard className="w-3.5 h-3.5 text-[#C9A84C]" />
                  <span>طريقة الدفع</span>
                </label>
                <select
                  id="sub-pay-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS_AR[m]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Auto-Computed Summary Card */}
            {selectedPlan && (
              <section className="rounded-xl border border-zinc-800 bg-black p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-900">
                  <span className="text-zinc-400">
                    الانتهاء التلقائي:{' '}
                    <strong className="text-white font-mono-num">{preview.endDate}</strong>
                  </span>
                  <span className={`font-bold ${getSubscriptionStatusColor(preview.status)}`}>
                    الحالة: {SUBSCRIPTION_STATUS_LABELS_AR[preview.status]}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div>
                    <p className="text-zinc-500">سعر الباقة</p>
                    <p className="font-bold text-zinc-200">{formatEGP(preview.basePrice)}</p>
                  </div>
                  <div>
                    <p className="text-zinc-500">بعد الخصم</p>
                    <p className="font-extrabold text-[#C9A84C]">{formatEGP(preview.finalPrice)}</p>
                  </div>
                  <div>
                    <p className="text-zinc-500">المدفوع الآن</p>
                    <p className="font-bold text-emerald-400">{formatEGP(preview.paidNow)}</p>
                  </div>
                  <div>
                    <p className="text-zinc-500">المتبقي (مديونية)</p>
                    <p
                      className={`font-extrabold ${
                        preview.remaining > 0 ? 'text-[#e05252]' : 'text-zinc-300'
                      }`}
                    >
                      {formatEGP(preview.remaining)}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* Notes */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="sub-notes" className="block text-xs font-semibold text-zinc-300">
                  ملاحظات (اختياري)
                </label>
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {notes.length}/{SUBSCRIPTION_VALIDATION_LIMITS.maxNotes}
                </span>
              </div>
              <textarea
                id="sub-notes"
                rows={2}
                maxLength={SUBSCRIPTION_VALIDATION_LIMITS.maxNotes}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: عرض خاص / رقم مرجع تحويل إنستا باي أو فودافون كاش..."
                className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
              />
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-zinc-900">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || !selectedPlan || !selectedMember}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ التسجيل...' : 'تأكيد وحفظ الاشتراك'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
