import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CreditCard,
  PauseCircle,
  PlayCircle,
  X,
  XCircle,
} from 'lucide-react';
import {
  addDaysToDateKey,
  addPartialPayment,
  cancelSubscription,
  diffDaysBetweenKeys,
  freezeSubscription,
  unfreezeSubscription,
  voidPayment,
} from '../services/subscriptionsService';
import type { UserAccount } from '../types/auth';
import {
  PAYMENT_METHOD_LABELS_AR,
  SUBSCRIPTION_VALIDATION_LIMITS,
  type MemberSubscriptionRecord,
  type PaymentMethod,
  type PaymentRecord,
} from '../types/gym';
import {
  formatEGP,
  getCairoTodayKey,
  parseLocalizedFloat,
  parseLocalizedInt,
  translateFirebaseAuthError,
} from '../utils/validation';

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'vodafone_cash', 'instapay', 'card'];

/* ============================================================================
 * 1. Freeze / Unfreeze Subscription Modal
 * ========================================================================== */
interface FreezeActionModalProps {
  actorProfile: UserAccount;
  subscription: MemberSubscriptionRecord;
  onClose: () => void;
  onDone: (message: string, queuedOffline: boolean) => void;
}

export const FreezeActionModal: React.FC<FreezeActionModalProps> = ({
  actorProfile,
  subscription,
  onClose,
  onDone,
}) => {
  const isFrozen = subscription.status === 'frozen' || Boolean(subscription.frozenAt);
  const todayKey = getCairoTodayKey();
  const remainingFreezeAllowed = Math.max(
    0,
    subscription.allowedFreezeDays - subscription.usedFreezeDays
  );
  const elapsedDays = subscription.frozenAt
    ? Math.max(0, diffDaysBetweenKeys(subscription.frozenAt, todayKey))
    : 0;
  const defaultExtendDays = Math.min(remainingFreezeAllowed, elapsedDays);

  const [note, setNote] = useState('');
  const [extendDaysRaw, setExtendDaysRaw] = useState(String(defaultExtendDays));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const parsedExtend = extendDaysRaw.trim() === '' ? 0 : parseLocalizedInt(extendDaysRaw);
  const clampedExtend = Number.isFinite(parsedExtend)
    ? Math.max(0, Math.min(remainingFreezeAllowed, parsedExtend))
    : 0;
  const previewNewEnd = addDaysToDateKey(subscription.endDate, clampedExtend);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      if (isFrozen) {
        if (!Number.isFinite(parsedExtend) || parsedExtend < 0 || parsedExtend > remainingFreezeAllowed) {
          setError(`أيام التمديد يجب أن تكون بين 0 و${remainingFreezeAllowed} يوم.`);
          setSubmitting(false);
          return;
        }
        const res = await unfreezeSubscription(actorProfile, subscription, parsedExtend);
        onDone(
          `تم فك تجميد الاشتراك وتمديده ${res.extendedDays} يوم حتى ${res.newEndDate}.`,
          queuedOffline
        );
      } else {
        await freezeSubscription(actorProfile, subscription, note);
        onDone(`تم تجميد اشتراك ${subscription.memberName} بنجاح.`, queuedOffline);
      }
      onClose();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="freeze-modal-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2.5">
              {isFrozen ? (
                <PlayCircle className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : (
                <PauseCircle className="w-5 h-5 text-sky-400 shrink-0" />
              )}
              <h3 id="freeze-modal-title" className="text-base font-bold text-white">
                {isFrozen ? 'فك تجميد الاشتراك وتمديده' : 'تجميد الاشتراك'}
              </h3>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-white">
                {subscription.memberName} — {subscription.planName}
              </p>
              <p className="text-zinc-400 tabular-nums">
                الرصيد المتاح للتجميد: <strong className="text-[#C9A84C]">{remainingFreezeAllowed} يوم</strong> (المستخدم: {subscription.usedFreezeDays} من {subscription.allowedFreezeDays})
              </p>
              {isFrozen && subscription.frozenAt && (
                <p className="text-sky-400 tabular-nums">
                  مجمّد منذ: {subscription.frozenAt} ({elapsedDays} يوم)
                </p>
              )}
            </div>

            {isFrozen ? (
              <div className="space-y-2">
                <label htmlFor="unfreeze-days" className="block text-xs font-semibold text-zinc-300">
                  عدد أيام التمديد (الحد الأقصى {remainingFreezeAllowed} يوم)
                </label>
                <input
                  id="unfreeze-days"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={extendDaysRaw}
                  onChange={(e) => setExtendDaysRaw(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                />
                <p className="text-xs text-emerald-400 tabular-nums">
                  تاريخ الانتهاء الجديد بعد التمديد: <strong className="font-mono-num">{previewNewEnd}</strong>
                </p>
              </div>
            ) : remainingFreezeAllowed <= 0 ? (
              <p className="text-xs text-[#e05252]">
                لا توجد أيام تجميد متبقية في هذه الباقة.
              </p>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor="freeze-note" className="block text-xs font-semibold text-zinc-300">
                  سبب أو ملاحظة التجميد (اختياري)
                </label>
                <input
                  id="freeze-note"
                  type="text"
                  maxLength={120}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="مثال: سفر / ظرف صحي / امتحانات"
                  className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || (!isFrozen && remainingFreezeAllowed <= 0)}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ التنفيذ...' : isFrozen ? 'تأكيد فك التجميد' : 'تأكيد التجميد'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Cancel Subscription Modal (Mandatory Reason)
 * ========================================================================== */
interface CancelSubscriptionModalProps {
  actorProfile: UserAccount;
  subscription: MemberSubscriptionRecord;
  onClose: () => void;
  onDone: (message: string, queuedOffline: boolean) => void;
}

export const CancelSubscriptionModal: React.FC<CancelSubscriptionModalProps> = ({
  actorProfile,
  subscription,
  onClose,
  onDone,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < SUBSCRIPTION_VALIDATION_LIMITS.cancelReasonMin) {
      setError('يرجى كتابة سبب واضح للإلغاء (3 أحرف على الأقل).');
      return;
    }

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      await cancelSubscription(actorProfile, subscription, reason);
      onDone(`تم إلغاء اشتراك ${subscription.memberName} وتوثيق السبب في سجل التدقيق.`, queuedOffline);
      onClose();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-sub-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2.5">
              <XCircle className="w-5 h-5 text-[#e05252] shrink-0" />
              <h3 id="cancel-sub-title" className="text-base font-bold text-white">
                تأكيد إلغاء الاشتراك
              </h3>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
              هل تريد إلغاء اشتراك «{subscription.planName}» للعضو «{subscription.memberName}»؟
              الاشتراك الملغي يُحفظ في السجل ولا يُحذف، ولا يمكن إعادة تفعيله لاحقاً
              {subscription.remainingAmountEgp > 0
                ? `، كما سيتم إسقاط المتبقي غير المسدد (${formatEGP(subscription.remainingAmountEgp)}).`
                : '.'}
            </p>

            <div className="space-y-1.5">
              <label htmlFor="cancel-reason" className="block text-xs font-semibold text-zinc-300">
                سبب الإلغاء <span className="text-[#e05252]">*</span>
              </label>
              <textarea
                id="cancel-reason"
                rows={3}
                required
                minLength={SUBSCRIPTION_VALIDATION_LIMITS.cancelReasonMin}
                maxLength={SUBSCRIPTION_VALIDATION_LIMITS.cancelReasonMax}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="مثال: طلب العضو إيقاف العضوية لانتقال السكن..."
                className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-lg bg-[#A52A2A] text-white font-bold text-sm hover:bg-[#bd3333] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'جارٍ الإلغاء...' : 'نعم، إلغاء الاشتراك'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Add Partial / Remaining Payment Modal
 * ========================================================================== */
interface PartialPaymentModalProps {
  actorProfile: UserAccount;
  subscription: MemberSubscriptionRecord;
  onClose: () => void;
  onDone: (message: string, queuedOffline: boolean) => void;
}

export const PartialPaymentModal: React.FC<PartialPaymentModalProps> = ({
  actorProfile,
  subscription,
  onClose,
  onDone,
}) => {
  const [amountRaw, setAmountRaw] = useState(String(subscription.remainingAmountEgp));
  const [method, setMethod] = useState<PaymentMethod>('cash');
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

  const parsedAmount = parseLocalizedFloat(amountRaw);
  const nextRemaining =
    Number.isFinite(parsedAmount) && parsedAmount >= 0
      ? Math.max(0, Math.round((subscription.remainingAmountEgp - parsedAmount) * 100) / 100)
      : subscription.remainingAmountEgp;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount <= 0 ||
      parsedAmount > subscription.remainingAmountEgp
    ) {
      setError(`المبلغ يجب أن يكون أكبر من صفر وألا يتجاوز ${formatEGP(subscription.remainingAmountEgp)}.`);
      return;
    }

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const receipt = await addPartialPayment(actorProfile, subscription, {
        amountEgp: parsedAmount,
        method,
        notes,
      });
      onDone(`تم تسجيل دفعة بمبلغ ${formatEGP(parsedAmount)} (إيصال ${receipt}).`, queuedOffline);
      onClose();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="partial-pay-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2.5">
              <CreditCard className="w-5 h-5 text-[#C9A84C] shrink-0" />
              <h3 id="partial-pay-title" className="text-base font-bold text-white">
                تحصيل دفعة متبقية
              </h3>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 text-xs space-y-1">
              <p className="font-bold text-white">
                {subscription.memberName} — {subscription.planName}
              </p>
              <p className="text-zinc-400 tabular-nums">
                المتبقي الحالي: <strong className="text-[#e05252]">{formatEGP(subscription.remainingAmountEgp)}</strong>
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="pp-amount" className="block text-xs font-semibold text-zinc-300">
                  المبلغ المحصّل (ج.م) <span className="text-[#e05252]">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setAmountRaw(String(subscription.remainingAmountEgp))}
                  className="text-[11px] text-[#C9A84C] hover:underline cursor-pointer"
                >
                  سداد المتبقي بالكامل
                </button>
              </div>
              <input
                id="pp-amount"
                type="text"
                inputMode="decimal"
                dir="ltr"
                required
                value={amountRaw}
                onChange={(e) => setAmountRaw(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
              <p className="text-[11px] text-zinc-400 tabular-nums">
                المتبقي بعد هذه الدفعة: <strong className="text-white">{formatEGP(nextRemaining)}</strong>
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pp-method" className="block text-xs font-semibold text-zinc-300">
                طريقة الدفع
              </label>
              <select
                id="pp-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pp-notes" className="block text-xs font-semibold text-zinc-300">
                ملاحظات (اختياري)
              </label>
              <input
                id="pp-notes"
                type="text"
                maxLength={200}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: رقم عملية التحويل..."
                className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'جارٍ التحصيل...' : 'تأكيد التحصيل'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Void Payment Modal (Append-Only Ledger — NEVER hard-deletes)
 * ========================================================================== */
interface VoidPaymentModalProps {
  actorProfile: UserAccount;
  payment: PaymentRecord;
  onClose: () => void;
  onDone: (message: string, queuedOffline: boolean) => void;
}

export const VoidPaymentModal: React.FC<VoidPaymentModalProps> = ({
  actorProfile,
  payment,
  onClose,
  onDone,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < SUBSCRIPTION_VALIDATION_LIMITS.voidReasonMin) {
      setError('يرجى كتابة سبب إبطال الدفعة (3 أحرف على الأقل).');
      return;
    }

    setSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      await voidPayment(actorProfile, payment, reason);
      onDone(
        `تم إبطال الإيصال (${payment.receiptNumber}) وتوثيق السبب دون حذف السجل.`,
        queuedOffline
      );
      onClose();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="void-pay-title"
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
    >
      <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2.5">
              <Ban className="w-5 h-5 text-[#e05252] shrink-0" />
              <h3 id="void-pay-title" className="text-base font-bold text-white">
                إبطال دفعة مالية (Void)
              </h3>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="rounded-lg border border-zinc-900 bg-black p-3.5 text-xs space-y-1">
              <p className="font-bold text-white">
                {payment.memberName} · <span className="font-mono-num text-[#C9A84C]">{payment.receiptNumber}</span>
              </p>
              <p className="text-zinc-300 tabular-nums">
                المبلغ: <strong>{formatEGP(payment.amountEgp)}</strong> ({PAYMENT_METHOD_LABELS_AR[payment.method]})
              </p>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              لا يتم حذف المدفوعات نهائياً حفاظاً على الأمان المالي. سيُعلَّم الإيصال كـ «مبطَل» بشكل دائم ويُعاد المبلغ كمتبقي على الاشتراك المرتبط.
            </p>

            <div className="space-y-1.5">
              <label htmlFor="void-reason" className="block text-xs font-semibold text-zinc-300">
                سبب الإبطال <span className="text-[#e05252]">*</span>
              </label>
              <textarea
                id="void-reason"
                rows={3}
                required
                minLength={SUBSCRIPTION_VALIDATION_LIMITS.voidReasonMin}
                maxLength={SUBSCRIPTION_VALIDATION_LIMITS.voidReasonMax}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="مثال: إدخال مكرر بالخطأ أو مبلغ غير صحيح..."
                className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-lg bg-[#A52A2A] text-white font-bold text-sm hover:bg-[#bd3333] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'جارٍ الإبطال...' : 'تأكيد إبطال الدفعة'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
