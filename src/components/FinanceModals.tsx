import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  CheckCircle2,
  Loader2,
  Receipt,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  EXPENSE_CATEGORY_LABELS_AR,
  FINANCE_VALIDATION_LIMITS,
  OTHER_INCOME_CATEGORY_LABELS_AR,
  PAYMENT_METHOD_LABELS_AR,
  type CoachSalaryType,
  type ExpenseCategory,
  type MemberSubscriptionRecord,
  type OtherIncomeCategory,
  type PaymentMethod,
} from '../types/gym';
import {
  computeDailyCashPreview,
  createCashClosing,
  recordCoachPayout,
  recordExpense,
  recordOtherIncome,
  type CoachPayrollSuggestion,
  type DailyCashPreview,
} from '../services/financeService';
import { addPartialPayment } from '../services/subscriptionsService';
import {
  formatEGP,
  getCairoTodayKey,
  parseLocalizedFloat,
  parseLocalizedInt,
} from '../utils/validation';

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'vodafone_cash', 'instapay', 'card'];
const INCOME_CATEGORIES: OtherIncomeCategory[] = [
  'day_pass',
  'pt_session',
  'supplements',
  'locker',
  'merchandise',
  'other',
];
const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'rent',
  'utilities',
  'maintenance',
  'equipment',
  'supplies',
  'marketing',
  'staff_salary',
  'other',
];

function useEscapeClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);
}

// ============================================================================
// 1. Record Other Income Modal (Admin & Staff)
// ============================================================================

interface OtherIncomeModalProps {
  open: boolean;
  actor: UserAccount;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const OtherIncomeModal: React.FC<OtherIncomeModalProps> = ({
  open,
  actor,
  onClose,
  onSuccess,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<OtherIncomeCategory>('day_pass');
  const [customerName, setCustomerName] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [incomeDate, setIncomeDate] = useState(() => getCairoTodayKey());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeClose(open, onClose);

  useEffect(() => {
    if (open) {
      setTitle('');
      setCategory('day_pass');
      setCustomerName('');
      setAmountInput('');
      setMethod('cash');
      setIncomeDate(getCairoTodayKey());
      setNotes('');
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amountEgp = parseLocalizedFloat(amountInput);
    if (!Number.isFinite(amountEgp) || amountEgp <= 0) {
      setError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    setSubmitting(true);
    try {
      const { record, queuedOffline } = await recordOtherIncome(actor, {
        title,
        category,
        customerName,
        amountEgp,
        method,
        incomeDate,
        notes,
      });
      onSuccess(
        queuedOffline
          ? `تم تسجيل الإيراد (${record.receiptNumber}) محلياً وسيُزامن فور عودة الإنترنت.`
          : `تم تسجيل الإيراد بنجاح وإصدار إيصال رقم ${record.receiptNumber}.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الإيراد.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="other-income-modal-title"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-lg rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <h2 id="other-income-modal-title" className="text-base font-extrabold text-white">
                تسجيل إيراد إضافي
              </h2>
              <p className="text-xs text-zinc-400">دخول يومي، PT، مكملات، لوكر أو خدمات أخرى</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              التصنيف <span className="text-[#A52A2A]">*</span>
            </label>
            <select
              value={category}
              onChange={(e) => {
                const next = e.target.value as OtherIncomeCategory;
                setCategory(next);
                if (!title.trim()) {
                  setTitle(OTHER_INCOME_CATEGORY_LABELS_AR[next]);
                }
              }}
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            >
              {INCOME_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {OTHER_INCOME_CATEGORY_LABELS_AR[cat]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              وصف الإيراد <span className="text-[#A52A2A]">*</span>
            </label>
            <input
              type="text"
              required
              minLength={FINANCE_VALIDATION_LIMITS.titleMin}
              maxLength={FINANCE_VALIDATION_LIMITS.titleMax}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: تذكرة دخول يومي أو جلسة PT فردية"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المبلغ (ج.م) <span className="text-[#A52A2A]">*</span>
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="150"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm font-bold text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                طريقة الدفع <span className="text-[#A52A2A]">*</span>
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                اسم العميل (اختياري)
              </label>
              <input
                type="text"
                maxLength={FINANCE_VALIDATION_LIMITS.customerOrVendorMax}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="عميل نقدي"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                التاريخ
              </label>
              <input
                type="date"
                value={incomeDate}
                onChange={(e) => setIncomeDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              ملاحظات (اختياري)
            </label>
            <textarea
              rows={2}
              maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="أي تفاصيل إضافية..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Receipt className="h-4 w-4" />}
              حفظ وإصدار إيصال
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 2. Record Expense Modal (STRICTLY ADMIN-ONLY)
// ============================================================================

interface ExpenseModalProps {
  open: boolean;
  actor: UserAccount;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const ExpenseModal: React.FC<ExpenseModalProps> = ({
  open,
  actor,
  onClose,
  onSuccess,
}) => {
  const [category, setCategory] = useState<ExpenseCategory>('utilities');
  const [title, setTitle] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [expenseDate, setExpenseDate] = useState(() => getCairoTodayKey());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeClose(open, onClose);

  useEffect(() => {
    if (open) {
      setCategory('utilities');
      setTitle('');
      setVendorName('');
      setInvoiceRef('');
      setAmountInput('');
      setMethod('cash');
      setExpenseDate(getCairoTodayKey());
      setNotes('');
      setError(null);
    }
  }, [open]);

  if (!open || actor.role !== 'admin') return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amountEgp = parseLocalizedFloat(amountInput);
    if (!Number.isFinite(amountEgp) || amountEgp <= 0) {
      setError('يرجى إدخال مبلغ مصروف صحيح أكبر من صفر.');
      return;
    }
    setSubmitting(true);
    try {
      const { queuedOffline } = await recordExpense(actor, {
        title,
        category,
        vendorName,
        invoiceRef,
        amountEgp,
        method,
        expenseDate,
        notes,
      });
      onSuccess(
        queuedOffline
          ? 'تم حفظ المصروف محلياً وسيُزامن تلقائياً عند عودة الاتصال.'
          : 'تم تسجيل المصروف بنجاح وتحديث ملخص الأرباح.'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل المصروف.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="expense-modal-title"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-lg rounded-2xl border border-[#A52A2A]/45 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#A52A2A]/20 text-red-400">
              <TrendingDown className="h-5 w-5" />
            </div>
            <div>
              <h2 id="expense-modal-title" className="text-base font-extrabold text-white">
                تسجيل مصروف جديد
              </h2>
              <p className="text-xs text-zinc-400">مخصص لمدير النظام — يُسجل في دفتر المصروفات غير القابل للحذف</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                تصنيف المصروف <span className="text-[#A52A2A]">*</span>
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {EXPENSE_CATEGORY_LABELS_AR[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                تاريخ الصرف
              </label>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              بيان المصروف <span className="text-[#A52A2A]">*</span>
            </label>
            <input
              type="text"
              required
              minLength={FINANCE_VALIDATION_LIMITS.titleMin}
              maxLength={FINANCE_VALIDATION_LIMITS.titleMax}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: فاتورة كهرباء شهر مايو أو صيانة جهاز المشي"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المبلغ (ج.م) <span className="text-[#A52A2A]">*</span>
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="1500"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm font-bold text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                طريقة الصرف <span className="text-[#A52A2A]">*</span>
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المورّد / الجهة (اختياري)
              </label>
              <input
                type="text"
                maxLength={FINANCE_VALIDATION_LIMITS.customerOrVendorMax}
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="شركة الكهرباء / فني الصيانة"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                رقم الفاتورة / المرجع (اختياري)
              </label>
              <input
                type="text"
                maxLength={FINANCE_VALIDATION_LIMITS.invoiceRefMax}
                value={invoiceRef}
                onChange={(e) => setInvoiceRef(e.target.value)}
                placeholder="INV-2026-01"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              ملاحظات (اختياري)
            </label>
            <textarea
              rows={2}
              maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#A52A2A] px-5 py-2 text-sm font-extrabold text-white transition hover:bg-[#b83232] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <TrendingDown className="h-4 w-4" />}
              تأكيد تسجيل المصروف
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 3. Coach Salary / Commission Payout Modal (STRICTLY ADMIN-ONLY)
// ============================================================================

interface CoachPayoutModalProps {
  suggestion: CoachPayrollSuggestion | null;
  monthKey: string;
  actor: UserAccount;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const CoachPayoutModal: React.FC<CoachPayoutModalProps> = ({
  suggestion,
  monthKey,
  actor,
  onClose,
  onSuccess,
}) => {
  const [salaryType, setSalaryType] = useState<CoachSalaryType>('fixed');
  const [baseSalaryInput, setBaseSalaryInput] = useState('0');
  const [unitRateInput, setUnitRateInput] = useState('0');
  const [unitsCountInput, setUnitsCountInput] = useState('1');
  const [bonusInput, setBonusInput] = useState('0');
  const [deductionInput, setDeductionInput] = useState('0');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [payoutDate, setPayoutDate] = useState(() => getCairoTodayKey());
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeClose(Boolean(suggestion), onClose);

  useEffect(() => {
    if (!suggestion) return;
    setSalaryType(suggestion.compensation?.salaryType ?? 'fixed');
    setBaseSalaryInput(String(suggestion.compensation?.baseSalaryEgp ?? 0));
    setUnitRateInput(String(suggestion.compensation?.amountEgp ?? 0));
    setUnitsCountInput(String(suggestion.suggestedUnitsCount));
    setBonusInput('0');
    setDeductionInput('0');
    setMethod('cash');
    setPayoutDate(getCairoTodayKey());
    setNotes('');
    setError(null);
  }, [suggestion]);

  if (!suggestion || actor.role !== 'admin') return null;

  const fixedBase = Math.max(0, Math.round(parseLocalizedFloat(baseSalaryInput) || 0));
  const unitRate = Math.max(0, Math.round(parseLocalizedFloat(unitRateInput) || 0));
  const unitsCount = Math.max(0, parseLocalizedInt(unitsCountInput) || 0);
  const baseAmount =
    salaryType === 'fixed'
      ? unitRate
      : salaryType === 'mixed'
        ? fixedBase + unitRate * unitsCount
        : unitRate * unitsCount;
  const bonus = Math.max(0, Math.round(parseLocalizedFloat(bonusInput) || 0));
  const deduction = Math.max(0, Math.round(parseLocalizedFloat(deductionInput) || 0));
  const netAmount = Math.round(baseAmount + bonus - deduction);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (netAmount <= 0) {
      setError('صافي المبلغ المستحق يجب أن يكون أكبر من صفر.');
      return;
    }
    setSubmitting(true);
    try {
      const { record, queuedOffline } = await recordCoachPayout(actor, {
        coachId: suggestion.coach.id,
        coachName: suggestion.coach.fullName,
        monthKey,
        salaryType,
        baseSalaryEgp: salaryType === 'mixed' ? fixedBase : undefined,
        unitRateEgp: unitRate,
        unitsCount: salaryType === 'fixed' ? 1 : unitsCount,
        bonusEgp: bonus,
        deductionEgp: deduction,
        method,
        payoutDate,
        notes,
      });
      onSuccess(
        queuedOffline
          ? `تم تسجيل صرف مستحقات ${suggestion.coach.fullName} محلياً وسيُزامن لاحقاً.`
          : `تم صرف ${formatEGP(record.netAmountEgp)} للمدرب ${suggestion.coach.fullName} (${record.receiptNumber}).`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل صرف الراتب.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="coach-payout-modal-title"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-lg rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <Banknote className="h-5 w-5" />
            </div>
            <div>
              <h2 id="coach-payout-modal-title" className="text-base font-extrabold text-white">
                صرف راتب / عمولة: {suggestion.coach.fullName}
              </h2>
              <p className="text-xs text-zinc-400">
                عن شهر <span dir="ltr">{monthKey}</span>
                {suggestion.paidThisMonthEgp > 0
                  ? ` — سبق صرف ${formatEGP(suggestion.paidThisMonthEgp)} هذا الشهر`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">نوع الاحتساب</label>
              <select
                value={salaryType}
                onChange={(e) => setSalaryType(e.target.value as CoachSalaryType)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {(
                  ['fixed', 'commission_per_member', 'commission_per_session', 'mixed'] as CoachSalaryType[]
                ).map((t) => (
                  <option key={t} value={t}>
                    {COACH_SALARY_TYPE_LABELS_AR[t]}
                  </option>
                ))}
              </select>
            </div>

            {salaryType === 'mixed' && (
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  الراتب الأساسي الثابت (ج.م)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={baseSalaryInput}
                  onChange={(e) => setBaseSalaryInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm font-bold text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                {salaryType === 'fixed' ? 'الراتب الشهري (ج.م)' : 'قيمة الوحدة / العمولة (ج.م)'}
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={unitRateInput}
                onChange={(e) => setUnitRateInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm font-bold text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            {salaryType !== 'fixed' && (
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  {salaryType === 'commission_per_member' ||
                  (salaryType === 'mixed' && suggestion.compensation?.commissionBasis === 'member')
                    ? `عدد المتدربين (المعيّنون حالياً: ${suggestion.coach.assignedTraineesCount})`
                    : `عدد الحصص المنفّذة (الحصص الأسبوعية: ${suggestion.weeklyClassesCount})`}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={unitsCountInput}
                  onChange={(e) => setUnitsCountInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm font-bold text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                مكافأة / حافز إضافي (ج.م)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={bonusInput}
                onChange={(e) => setBonusInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-emerald-300 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                خصومات / سلف (ج.م)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={deductionInput}
                onChange={(e) => setDeductionInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-red-300 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 p-3.5">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span>الأساسي: {formatEGP(baseAmount)}</span>
              <span>
                +{formatEGP(bonus)} / -{formatEGP(deduction)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-sm font-bold text-[#C9A84C]">الصافي المستحق للصرف</span>
              <span className="text-xl font-black text-white">{formatEGP(Math.max(0, netAmount))}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">طريقة الصرف</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">تاريخ الصرف</label>
              <input
                type="date"
                value={payoutDate}
                onChange={(e) => setPayoutDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">ملاحظات</label>
            <textarea
              rows={2}
              maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="تفاصيل الصرف أو السلفة..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || netAmount <= 0}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              تأكيد صرف المستحقات
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 4. Daily Cash Closing Modal (Admin & Staff)
// ============================================================================

interface DailyCashClosingModalProps {
  open: boolean;
  actor: UserAccount;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const DailyCashClosingModal: React.FC<DailyCashClosingModalProps> = ({
  open,
  actor,
  onClose,
  onSuccess,
}) => {
  const [closingDate, setClosingDate] = useState(() => getCairoTodayKey());
  const [shiftLabel, setShiftLabel] = useState('اليوم كامل');
  const [preview, setPreview] = useState<DailyCashPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [actualCashInput, setActualCashInput] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);
    computeDailyCashPreview(actor, closingDate)
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
        setActualCashInput(String(Math.max(0, res.expectedDrawerCashEgp)));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'تعذر حساب حركة الخزينة.');
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, closingDate, actor]);

  if (!open) return null;

  const actualDrawerCash = parseLocalizedFloat(actualCashInput);
  const hasValidActual = Number.isFinite(actualDrawerCash) && actualDrawerCash >= 0;
  const variance =
    preview && hasValidActual
      ? Math.round((actualDrawerCash - preview.expectedDrawerCashEgp) * 100) / 100
      : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    setError(null);
    if (!hasValidActual) {
      setError('يرجى إدخال الرصيد النقدي الفعلي الموجود في الدرج.');
      return;
    }
    setSubmitting(true);
    try {
      const { queuedOffline } = await createCashClosing(actor, {
        preview,
        shiftLabel,
        actualDrawerCashEgp: actualDrawerCash,
        notes,
      });
      onSuccess(
        queuedOffline
          ? `تم حفظ تقفيل الخزينة ليوم ${closingDate} محلياً وسيُزامن عند عودة الاتصال.`
          : `تم اعتماد تقفيل الخزينة ليوم ${closingDate} بنجاح.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ تقفيل الخزينة.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-closing-modal-title"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-lg rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <Calculator className="h-5 w-5" />
            </div>
            <div>
              <h2 id="cash-closing-modal-title" className="text-base font-extrabold text-white">
                تقفيل الخزينة اليومي
              </h2>
              <p className="text-xs text-zinc-400">جرد النقدية ومطابقة الدرج مع عمليات النظام</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">تاريخ التقفيل</label>
              <input
                type="date"
                value={closingDate}
                onChange={(e) => setClosingDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">الوردية / التسمية</label>
              <select
                value={shiftLabel}
                onChange={(e) => setShiftLabel(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                <option value="اليوم كامل">اليوم كامل</option>
                <option value="وردية صباحية">وردية صباحية</option>
                <option value="وردية مسائية">وردية مسائية</option>
                <option value="تسليم عهدة">تسليم عهدة</option>
              </select>
            </div>
          </div>

          {loadingPreview ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-black/50 py-8 text-sm text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
              جاري احتساب حركات اليوم...
            </div>
          ) : preview ? (
            <div className="space-y-3 rounded-xl border border-white/10 bg-black/60 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>عمليات الاشتراكات: {preview.paymentsCount}</span>
                <span>إيرادات إضافية: {preview.otherIncomeCount}</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border border-white/10 bg-zinc-950 p-2.5">
                  <p className="text-zinc-400">نقدي (كاش) وارد</p>
                  <p className="mt-0.5 text-sm font-extrabold text-emerald-400">
                    {formatEGP(preview.expectedCashEgp)}
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-zinc-950 p-2.5">
                  <p className="text-zinc-400">فودافون كاش</p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    {formatEGP(preview.expectedVodafoneCashEgp)}
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-zinc-950 p-2.5">
                  <p className="text-zinc-400">إنستا باي</p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    {formatEGP(preview.expectedInstapayEgp)}
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-zinc-950 p-2.5">
                  <p className="text-zinc-400">بطاقة بنكية</p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    {formatEGP(preview.expectedCardEgp)}
                  </p>
                </div>
              </div>

              {preview.includesAdminCashOut && preview.cashOutEgp > 0 && (
                <div className="flex items-center justify-between rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs">
                  <span className="text-red-300">مصروفات ورواتب منصرفة نقداً</span>
                  <span className="font-extrabold text-red-300">-{formatEGP(preview.cashOutEgp)}</span>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-white/10 pt-2.5">
                <span className="text-xs font-bold text-[#C9A84C]">النقدي المتوقع في الدرج</span>
                <span className="text-lg font-black text-white">
                  {formatEGP(preview.expectedDrawerCashEgp)}
                </span>
              </div>
            </div>
          ) : null}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              النقدي الفعلي بعد الجرد (ج.م) <span className="text-[#A52A2A]">*</span>
            </label>
            <input
              type="text"
              inputMode="decimal"
              required
              value={actualCashInput}
              onChange={(e) => setActualCashInput(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-[#C9A84C]/40 bg-black px-3.5 py-2.5 text-base font-black text-white focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          {preview && hasValidActual && (
            <div
              className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm font-bold ${
                variance === 0
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : variance > 0
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                    : 'border-red-500/35 bg-red-500/10 text-red-300'
              }`}
            >
              <span>فرق الجرد (العجز / الزيادة)</span>
              <span>
                {variance === 0
                  ? 'مطابق تماماً (0 ج.م)'
                  : variance > 0
                    ? `زيادة +${formatEGP(variance)}`
                    : `عجز -${formatEGP(Math.abs(variance))}`}
              </span>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              ملاحظات التقفيل / سبب الفرق إن وجد
            </label>
            <textarea
              rows={2}
              maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات التسليم..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || loadingPreview || !preview}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              اعتماد وحفظ التقفيل
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 5. Collect Debt Payment Modal (reuses subscriptionsService.addPartialPayment)
// ============================================================================

interface DebtPaymentModalProps {
  subscription: MemberSubscriptionRecord | null;
  actor: UserAccount;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const DebtPaymentModal: React.FC<DebtPaymentModalProps> = ({
  subscription,
  actor,
  onClose,
  onSuccess,
}) => {
  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeClose(Boolean(subscription), onClose);

  useEffect(() => {
    if (!subscription) return;
    setAmountInput(String(subscription.remainingAmountEgp));
    setMethod('cash');
    setNotes('سداد مديونية اشتراك');
    setError(null);
  }, [subscription]);

  if (!subscription) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amountEgp = parseLocalizedFloat(amountInput);
    if (!Number.isFinite(amountEgp) || amountEgp <= 0) {
      setError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (amountEgp > subscription.remainingAmountEgp + 0.01) {
      setError(`المبلغ يتجاوز المديونية المتبقية (${formatEGP(subscription.remainingAmountEgp)}).`);
      return;
    }
    setSubmitting(true);
    try {
      const paymentId = await addPartialPayment(actor, subscription, {
        amountEgp,
        method,
        notes,
      });
      onSuccess(
        `تم تحصيل ${formatEGP(amountEgp)} من ${subscription.memberName} بنجاح (المرجع: ${paymentId.slice(0, 8)}).`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحصيل الدفعة.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="debt-payment-modal-title"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h2 id="debt-payment-modal-title" className="text-base font-extrabold text-white">
                تحصيل مديونية
              </h2>
              <p className="text-xs text-zinc-400">
                {subscription.memberName} — {subscription.planName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-5">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-sm">
            <span className="text-red-200">المبلغ المتبقي حالياً</span>
            <span className="font-black text-red-300">
              {formatEGP(subscription.remainingAmountEgp)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                المبلغ المحصّل الآن (ج.م)
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm font-bold text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">طريقة الدفع</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS_AR[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">ملاحظات</label>
            <input
              type="text"
              maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              تأكيد التحصيل
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 6. Reusable Void Confirmation Modal (Never Hard-Delete!)
// ============================================================================

interface FinanceVoidModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  amountLabel?: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

export const FinanceVoidModal: React.FC<FinanceVoidModalProps> = ({
  open,
  title,
  subtitle,
  amountLabel,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeClose(open, onClose);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < FINANCE_VALIDATION_LIMITS.voidReasonMin) {
      setError('يرجى كتابة سبب واضح للإلغاء (3 أحرف على الأقل).');
      return;
    }
    setSubmitting(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ عملية الإلغاء.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="finance-void-modal-title"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-md rounded-2xl border border-red-500/40 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-500/15 text-red-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="finance-void-modal-title" className="text-base font-extrabold text-white">
                {title}
              </h2>
              <p className="text-xs text-zinc-400">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-5">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
            لا يتم حذف السجلات المالية نهائياً للحفاظ على دقة المراجعة والتدقيق. سيتم عكس العملية
            وتسجيل السبب في سجل التدقيق الدائم.
            {amountLabel ? (
              <span className="mt-1 block font-extrabold text-white">القيمة: {amountLabel}</span>
            ) : null}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-zinc-300">
              سبب الإلغاء (إلزامي) <span className="text-[#A52A2A]">*</span>
            </label>
            <textarea
              rows={3}
              required
              minLength={FINANCE_VALIDATION_LIMITS.voidReasonMin}
              maxLength={FINANCE_VALIDATION_LIMITS.voidReasonMax}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: خطأ في المبلغ المدخل أو تكرار العملية..."
              className="w-full rounded-xl border border-white/15 bg-black px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-red-400 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-white/15 px-4 py-2 text-sm font-bold text-zinc-300 hover:bg-white/5"
            >
              تراجع
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#A52A2A] px-5 py-2 text-sm font-extrabold text-white transition hover:bg-[#b83232] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertTriangle className="h-4 w-4" />}
              تأكيد الإلغاء (Void)
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
