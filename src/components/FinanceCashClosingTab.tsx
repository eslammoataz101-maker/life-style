import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calculator,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  CASH_CLOSING_SHIFT_LABELS_AR,
  FINANCE_VALIDATION_LIMITS,
  type CashClosingRecord,
  type CashClosingShiftCode,
} from '../types/gym';
import {
  computeShiftCashPreview,
  createShiftCashClosing,
  listShiftCashClosings,
  voidShiftCashClosing,
  type ShiftCashPreview,
  type StaffDiscrepancySummary,
} from '../services/cashClosingService';
import {
  formatCairoDateTime,
  formatEGP,
  getCairoTodayKey,
  parseLocalizedInt,
  toWesternDigits,
} from '../utils/validation';

interface FinanceCashClosingTabProps {
  currentUser: UserAccount;
  focusClosingToken?: number;
  onSuccessToast: (message: string) => void;
}

const SHIFT_CODES: CashClosingShiftCode[] = ['morning', 'evening', 'full_day'];

export const FinanceCashClosingTab: React.FC<FinanceCashClosingTabProps> = ({
  currentUser,
  focusClosingToken = 0,
  onSuccessToast,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const workstationRef = useRef<HTMLDivElement | null>(null);

  // Active workstation controls
  const [dateKey, setDateKey] = useState<string>(() => getCairoTodayKey());
  const [shiftCode, setShiftCode] = useState<CashClosingShiftCode>(() =>
    isAdmin ? 'full_day' : 'morning'
  );
  const [adminScope, setAdminScope] = useState<'all' | 'own'>('all');

  // Preview state
  const [preview, setPreview] = useState<ShiftCashPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Counted cash form
  const [actualInput, setActualInput] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const busyRef = useRef(false);

  // History & Admin discrepancy state
  const [closings, setClosings] = useState<CashClosingRecord[]>([]);
  const [staffDiscrepancies, setStaffDiscrepancies] = useState<StaffDiscrepancySummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'closed' | 'voided'>('all');
  const [varianceFilter, setVarianceFilter] = useState<'all' | 'discrepancy' | 'exact'>('all');

  // Admin Void modal
  const [voidTarget, setVoidTarget] = useState<CashClosingRecord | null>(null);

  // Scroll to workstation if triggered from header button
  const lastFocusTokenRef = useRef(focusClosingToken);
  useEffect(() => {
    if (focusClosingToken > 0 && focusClosingToken !== lastFocusTokenRef.current) {
      lastFocusTokenRef.current = focusClosingToken;
      workstationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusClosingToken]);

  const loadPreview = useCallback(async () => {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const data = await computeShiftCashPreview(currentUser, {
        dateKey,
        shiftCode,
        adminScope: isAdmin ? adminScope : 'own',
      });
      setPreview(data);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'تعذر حساب بيانات تقفيل الخزينة.');
    } finally {
      setPreviewLoading(false);
    }
  }, [currentUser, dateKey, shiftCode, isAdmin, adminScope]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await listShiftCashClosings(currentUser, 100);
      setClosings(res.items);
      setStaffDiscrepancies(res.staffDiscrepancies);
      setFromCache(res.fromCache);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'تعذر تحميل سجل تقفيل الخزينة.');
    } finally {
      setHistoryLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const parsedActual = useMemo(() => parseLocalizedInt(actualInput), [actualInput]);
  const liveVariance = useMemo(() => {
    if (!preview || parsedActual === null) return null;
    return parsedActual - preview.expectedDrawerCashEgp;
  }, [preview, parsedActual]);

  const requiresNote = liveVariance !== null && liveVariance !== 0;

  const handleRequestClose = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!preview) return;
    if (preview.alreadyClosedRecord) {
      setFormError('تم تقفيل هذه الفترة مسبقاً ولا يمكن تقفيلها مرتين.');
      return;
    }
    if (parsedActual === null || parsedActual < 0) {
      setFormError('يرجى إدخال الرصيد الفعلي المعدود في الدرج (عدد صحيح بالجنيه المصري).');
      return;
    }
    if (liveVariance !== 0 && notes.trim().length < 3) {
      setFormError('يوجد فرق في الجرد — يرجى توضيح سبب الزيادة أو العجز في خانة الملاحظات (3 أحرف على الأقل).');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmClosing = async () => {
    if (!preview || parsedActual === null || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      const { record, queuedOffline } = await createShiftCashClosing(currentUser, {
        preview,
        actualDrawerCashEgp: parsedActual,
        notes,
      });
      setConfirmOpen(false);
      setActualInput('');
      setNotes('');
      const lockedTotal = (record.lockedPaymentsCount ?? 0) + (record.lockedExpensesCount ?? 0);
      onSuccessToast(
        queuedOffline
          ? `تم حفظ تقفيل ${record.shiftLabel} (${record.closingDate}) محلياً وبانتظار المزامنة.`
          : `تم تقفيل ${record.shiftLabel} (${record.closingDate}) نهائياً وقفل ${lockedTotal} حركة كاش، وترحيل ${formatEGP(record.actualDrawerCashEgp)} للوردية القادمة.`
      );
      await Promise.all([loadPreview(), loadHistory()]);
    } catch (err) {
      setConfirmOpen(false);
      setFormError(err instanceof Error ? err.message : 'تعذر تنفيذ تقفيل الخزينة.');
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const handleConfirmVoid = async (reason: string) => {
    if (!voidTarget) return;
    const { queuedOffline } = await voidShiftCashClosing(currentUser, voidTarget, reason);
    onSuccessToast(
      queuedOffline
        ? `تم إلغاء التقفيل محلياً وبانتظار المزامنة.`
        : `تم إلغاء تقفيل ${voidTarget.shiftLabel} (${voidTarget.closingDate}) وتوثيق السبب في سجل المراجعة.`
    );
    setVoidTarget(null);
    await Promise.all([loadPreview(), loadHistory()]);
  };

  const filteredClosings = useMemo(() => {
    return closings.filter((c) => {
      if (isAdmin && staffFilter !== 'all' && c.closedBy !== staffFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (varianceFilter === 'discrepancy' && c.varianceEgp === 0) return false;
      if (varianceFilter === 'exact' && c.varianceEgp !== 0) return false;
      return true;
    });
  }, [closings, isAdmin, staffFilter, statusFilter, varianceFilter]);

  const hasPendingWrites = useMemo(
    () => closings.some((c) => c.pendingSync),
    [closings]
  );

  return (
    <div className="space-y-5">
      {/* Offline / Pending Sync Notice */}
      {(fromCache || hasPendingWrites) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>
            {hasPendingWrites
              ? 'توجد عمليات تقفيل مسجلة محلياً بانتظار المزامنة فور عودة الاتصال.'
              : 'يتم عرض السجل من الذاكرة المحلية المؤقتة لحين استقرار الاتصال.'}
          </span>
          <span className="font-bold">بانتظار المزامنة</span>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 1. ACTIVE SHIFT / DAY CLOSING WORKSTATION                            */}
      {/* ==================================================================== */}
      <section
        ref={workstationRef}
        className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-black text-white">
              {isAdmin ? 'تقفيل الخزينة اليومي والورديات' : 'تقفيل ورديتي وتسليم الخزينة'}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              المتوقع = الرصيد الافتتاحي المرحّل + تحصيلات الكاش − مصروفات الكاش المعتمدة. التقفيل
              نهائي ويقفل عمليات الفترة ضد العكس إلا عبر المدير.
            </p>
          </div>
          <button
            type="button"
            disabled={previewLoading}
            onClick={() => {
              void loadPreview();
              void loadHistory();
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 self-start rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:bg-white/5 disabled:opacity-50 whitespace-nowrap sm:self-auto"
          >
            <RefreshCw className={`h-4 w-4 ${previewLoading ? 'animate-spin' : ''}`} />
            إعادة الاحتساب
          </button>
        </div>

        {/* Date + Shift + Admin Scope Controls */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="closing-date-input" className="mb-1 block text-xs font-bold text-zinc-300">
              تاريخ التقفيل
            </label>
            <input
              id="closing-date-input"
              type="date"
              value={dateKey}
              max={getCairoTodayKey()}
              onChange={(e) => {
                if (e.target.value) setDateKey(e.target.value);
              }}
              dir="ltr"
              className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-white tabular-nums focus:border-[#C9A84C] focus:outline-none"
            />
          </div>

          <div>
            <span className="mb-1 block text-xs font-bold text-zinc-300">الوردية / الفترة</span>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black p-1">
              {SHIFT_CODES.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setShiftCode(code)}
                  className={`min-h-[34px] rounded-lg px-2 text-xs font-bold transition-colors whitespace-nowrap ${
                    shiftCode === code
                      ? 'bg-[#C9A84C] text-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {CASH_CLOSING_SHIFT_LABELS_AR[code]}
                </button>
              ))}
            </div>
          </div>

          {isAdmin && (
            <div>
              <span className="mb-1 block text-xs font-bold text-zinc-300">نطاق الاحتساب (للمدير)</span>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black p-1">
                <button
                  type="button"
                  onClick={() => setAdminScope('all')}
                  className={`min-h-[34px] rounded-lg px-2 text-xs font-bold transition-colors whitespace-nowrap ${
                    adminScope === 'all'
                      ? 'bg-[#C9A84C] text-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  كامل الجيم (غير المقفل)
                </button>
                <button
                  type="button"
                  onClick={() => setAdminScope('own')}
                  className={`min-h-[34px] rounded-lg px-2 text-xs font-bold transition-colors whitespace-nowrap ${
                    adminScope === 'own'
                      ? 'bg-[#C9A84C] text-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  عملياتي فقط
                </button>
              </div>
            </div>
          )}
        </div>

        {previewError && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs font-bold text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{previewError}</span>
          </div>
        )}

        {previewLoading ? (
          <div className="mt-5 flex items-center justify-center gap-2 py-12 text-sm text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            جاري تجميع حركات الكاش والرصيد الافتتاحي المرحّل...
          </div>
        ) : preview ? (
          <div className="mt-5 space-y-5">
            {/* Duplicate Closing Guard Banner */}
            {preview.alreadyClosedRecord && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-emerald-100">
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-white">
                      تم تقفيل {preview.shiftLabel} ليوم{' '}
                      <span dir="ltr" className="tabular-nums">
                        {preview.closingDate}
                      </span>{' '}
                      نهائياً بالفعل
                    </p>
                    <p className="text-zinc-300">
                      لا يمكن تقفيل نفس الفترة مرتين. الفعلي المسلّم:{' '}
                      <strong className="text-[#C9A84C] tabular-nums">
                        {formatEGP(preview.alreadyClosedRecord.actualDrawerCashEgp)}
                      </strong>{' '}
                      · المتوقع:{' '}
                      <strong className="tabular-nums">
                        {formatEGP(preview.alreadyClosedRecord.expectedDrawerCashEgp)}
                      </strong>{' '}
                      · الفرق:{' '}
                      <strong className="tabular-nums">
                        {preview.alreadyClosedRecord.varianceEgp === 0
                          ? 'مطابق تماماً'
                          : preview.alreadyClosedRecord.varianceEgp > 0
                            ? `زيادة +${formatEGP(preview.alreadyClosedRecord.varianceEgp)}`
                            : `عجز -${formatEGP(Math.abs(preview.alreadyClosedRecord.varianceEgp))}`}
                      </strong>
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Cash Drawer Equation Breakdown */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
                <p className="text-xs font-bold text-zinc-400">1. الرصيد الافتتاحي المرحّل</p>
                <p className="mt-1 text-xl font-black text-white tabular-nums">
                  {formatEGP(preview.openingBalanceEgp)}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  {preview.previousClosingMeta
                    ? `مرحّل من ${preview.previousClosingMeta.shiftLabel} (${preview.previousClosingMeta.closingDate})`
                    : 'الرصيد الافتتاحي الافتراضي من الإعدادات'}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
                <p className="text-xs font-bold text-zinc-400">2. (+) تحصيلات الكاش غير المقفلة</p>
                <p className="mt-1 text-xl font-black text-emerald-400 tabular-nums">
                  +{formatEGP(preview.expectedCashEgp)}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">
                  {preview.unlockedCashPaymentIds.length} عملية كاش ستُقفل عند التقفيل
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/60 p-3.5">
                <p className="text-xs font-bold text-zinc-400">3. (−) مصروفات الكاش المعتمدة</p>
                <p className="mt-1 text-xl font-black text-red-400 tabular-nums">
                  -{formatEGP(preview.cashOutEgp)}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">
                  {preview.cashExpensesCount} مصروف كاش معتمد غير مقفل
                </p>
              </div>

              <div className="rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3.5">
                <p className="text-xs font-bold text-[#C9A84C]">4. (=) المتوقع في الدرج الآن</p>
                <p className="mt-1 text-2xl font-black text-white tabular-nums">
                  {formatEGP(preview.expectedDrawerCashEgp)}
                </p>
                <p className="mt-1 text-[11px] text-zinc-300 tabular-nums">
                  إجمالي عمليات الدفع: {preview.paymentsCount + preview.otherIncomeCount}
                </p>
              </div>
            </div>

            {/* Informational Digital Methods Strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-white/10 py-2.5 text-xs text-zinc-400 tabular-nums">
              <span className="font-bold text-zinc-300">التحصيلات الرقمية (خارج الدرج):</span>
              <span>فودافون كاش: {formatEGP(preview.expectedVodafoneCashEgp)}</span>
              <span aria-hidden="true">·</span>
              <span>إنستا باي: {formatEGP(preview.expectedInstapayEgp)}</span>
              <span aria-hidden="true">·</span>
              <span>بطاقة بنكية: {formatEGP(preview.expectedCardEgp)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-bold text-white">
                الإجمالي الرقمي: {formatEGP(preview.totalDigitalEgp)}
              </span>
            </div>

            {/* Counted Cash Input Form */}
            {!preview.alreadyClosedRecord && (
              <form onSubmit={handleRequestClose} className="space-y-4">
                {formError && (
                  <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs font-bold text-red-200">
                    {formError}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label
                        htmlFor="counted-cash-input"
                        className="text-xs font-bold text-zinc-200"
                      >
                        النقدي الفعلي بعد الجرد (ج.م صحيح) <span className="text-red-400">*</span>
                      </label>
                      {preview.expectedDrawerCashEgp >= 0 && (
                        <button
                          type="button"
                          onClick={() => setActualInput(String(preview.expectedDrawerCashEgp))}
                          className="text-[11px] font-bold text-[#C9A84C] hover:underline"
                        >
                          مطابقة المتوقع ({formatEGP(preview.expectedDrawerCashEgp)})
                        </button>
                      )}
                    </div>
                    <input
                      id="counted-cash-input"
                      type="text"
                      inputMode="numeric"
                      required
                      value={actualInput}
                      onChange={(e) =>
                        setActualInput(toWesternDigits(e.target.value).replace(/[^0-9]/g, ''))
                      }
                      placeholder="أدخل المبلغ الفعلي الموجود بالدرج..."
                      dir="ltr"
                      className="min-h-[46px] w-full rounded-xl border border-white/20 bg-black px-3.5 text-lg font-black text-[#C9A84C] tabular-nums placeholder-zinc-600 focus:border-[#C9A84C] focus:outline-none"
                    />

                    {/* Live Difference Feedback */}
                    {liveVariance !== null && (
                      <div
                        className={`mt-2.5 flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-extrabold ${
                          liveVariance === 0
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                            : liveVariance > 0
                              ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                              : 'border-red-500/40 bg-red-500/10 text-red-300'
                        }`}
                      >
                        <span>
                          {liveVariance === 0
                            ? 'الدرج مطابق تماماً للرصيد المتوقع'
                            : liveVariance > 0
                              ? 'يوجد زيادة في الدرج (مطلوب توضيح السبب)'
                              : 'يوجد عجز في الدرج (مطلوب توضيح السبب)'}
                        </span>
                        <span className="text-sm font-black tabular-nums">
                          {liveVariance === 0
                            ? '0 ج.م'
                            : liveVariance > 0
                              ? `+${formatEGP(liveVariance)}`
                              : `-${formatEGP(Math.abs(liveVariance))}`}
                        </span>
                      </div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="closing-notes-input" className="mb-1 block text-xs font-bold text-zinc-200">
                      ملاحظات التسليم{' '}
                      {requiresNote ? (
                        <span className="text-amber-400">(إلزامي لوجود فرق في الجرد *)</span>
                      ) : (
                        <span className="text-zinc-500">(اختياري)</span>
                      )}
                    </label>
                    <textarea
                      id="closing-notes-input"
                      rows={3}
                      required={requiresNote}
                      minLength={requiresNote ? 3 : 0}
                      maxLength={FINANCE_VALIDATION_LIMITS.notesMax}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={
                        requiresNote
                          ? 'اكتب سبب الزيادة أو العجز بوضوح (مثال: فكة متبقية أو خطأ في تسليم عميل)...'
                          : 'أي ملاحظات عند تسليم الوردية أو العهدة...'
                      }
                      className={`w-full rounded-xl border bg-black px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:outline-none ${
                        requiresNote
                          ? 'border-amber-500/50 focus:border-amber-400'
                          : 'border-white/15 focus:border-[#C9A84C]'
                      }`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
                  <p className="text-[11px] text-zinc-400">
                    سيتم ترحيل المبلغ الفعلي المعدود كرصيد افتتاحي تلقائي للتقفيل القادم.
                  </p>
                  <button
                    type="submit"
                    disabled={submitting || actualInput.trim() === ''}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#C9A84C] px-5 text-xs font-black text-black hover:bg-[#d8b95c] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Lock className="h-4 w-4" />
                    تقفيل الخزينة نهائياً
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : null}
      </section>

      {/* ==================================================================== */}
      {/* 2. ADMIN-ONLY PER-STAFF DISCREPANCY SUMMARY                          */}
      {/* ==================================================================== */}
      {isAdmin && staffDiscrepancies.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#C9A84C]" />
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  ملخص التقفيلات والفروقات حسب الموظف
                </h3>
                <p className="text-xs text-zinc-400">
                  اضغط على أي موظف لتصفية سجل التقفيلات أدناه على وردياته فقط.
                </p>
              </div>
            </div>
            {staffFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStaffFilter('all')}
                className="text-xs font-bold text-[#C9A84C] hover:underline"
              >
                عرض جميع الموظفين
              </button>
            )}
          </div>

          {/* Cards < lg */}
          <div className="mt-3 grid grid-cols-1 gap-2.5 lg:hidden">
            {staffDiscrepancies.map((st) => {
              const selected = staffFilter === st.staffUid;
              return (
                <button
                  key={st.staffUid}
                  type="button"
                  onClick={() => setStaffFilter(selected ? 'all' : st.staffUid)}
                  className={`w-full rounded-xl border p-3 text-right transition ${
                    selected
                      ? 'border-[#C9A84C] bg-[#C9A84C]/10'
                      : 'border-white/10 bg-black/50 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-white">{st.staffName}</span>
                    <span
                      className={`text-xs font-black tabular-nums ${
                        st.netVarianceEgp === 0
                          ? 'text-emerald-400'
                          : st.netVarianceEgp > 0
                            ? 'text-amber-300'
                            : 'text-red-400'
                      }`}
                    >
                      صافي الفرق:{' '}
                      {st.netVarianceEgp === 0
                        ? '0 ج.م'
                        : st.netVarianceEgp > 0
                          ? `+${formatEGP(st.netVarianceEgp)}`
                          : `-${formatEGP(Math.abs(st.netVarianceEgp))}`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400 tabular-nums">
                    <span>التقفيلات: {st.closingsCount}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-400">مطابق: {st.exactMatchesCount}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300">زيادة: +{formatEGP(st.totalSurplusEgp)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-red-400">عجز: -{formatEGP(st.totalShortageEgp)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Table lg+ */}
          <div className="mt-3 hidden overflow-x-auto lg:block">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-white/10 text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5 font-bold">الموظف</th>
                  <th className="px-3 py-2.5 font-bold">عدد التقفيلات</th>
                  <th className="px-3 py-2.5 font-bold">مطابق تماماً</th>
                  <th className="px-3 py-2.5 font-bold">بها فروقات</th>
                  <th className="px-3 py-2.5 font-bold">إجمالي الزيادة</th>
                  <th className="px-3 py-2.5 font-bold">إجمالي العجز</th>
                  <th className="px-3 py-2.5 font-bold">صافي الفرق التراكمي</th>
                  <th className="px-3 py-2.5 font-bold">آخر تقفيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 tabular-nums">
                {staffDiscrepancies.map((st) => {
                  const selected = staffFilter === st.staffUid;
                  return (
                    <tr
                      key={st.staffUid}
                      onClick={() => setStaffFilter(selected ? 'all' : st.staffUid)}
                      className={`cursor-pointer transition ${
                        selected ? 'bg-[#C9A84C]/10' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="px-3 py-2.5 font-extrabold text-white">{st.staffName}</td>
                      <td className="px-3 py-2.5 text-zinc-300">{st.closingsCount}</td>
                      <td className="px-3 py-2.5 text-emerald-400">{st.exactMatchesCount}</td>
                      <td className="px-3 py-2.5 text-amber-300">{st.discrepanciesCount}</td>
                      <td className="px-3 py-2.5 text-amber-300">+{formatEGP(st.totalSurplusEgp)}</td>
                      <td className="px-3 py-2.5 text-red-400">-{formatEGP(st.totalShortageEgp)}</td>
                      <td
                        className={`px-3 py-2.5 font-black ${
                          st.netVarianceEgp === 0
                            ? 'text-emerald-400'
                            : st.netVarianceEgp > 0
                              ? 'text-amber-300'
                              : 'text-red-400'
                        }`}
                      >
                        {st.netVarianceEgp === 0
                          ? 'مطابق (0 ج.م)'
                          : st.netVarianceEgp > 0
                            ? `+${formatEGP(st.netVarianceEgp)}`
                            : `-${formatEGP(Math.abs(st.netVarianceEgp))}`}
                      </td>
                      <td className="px-3 py-2.5 text-zinc-400" dir="ltr">
                        {st.lastClosingDate}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================================================================== */}
      {/* 3. CLOSINGS HISTORY                                                  */}
      {/* ==================================================================== */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              {isAdmin ? 'سجل تقفيلات الخزينة' : 'سجل تقفيلاتي السابقة'}
            </h3>
            <p className="text-xs text-zinc-400 tabular-nums">
              المعروض: {filteredClosings.length} من إجمالي {closings.length} سجل
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black p-1">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'discrepancy', label: 'فروقات فقط' },
                  { id: 'exact', label: 'مطابق فقط' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVarianceFilter(opt.id)}
                  className={`min-h-[32px] rounded-lg px-2.5 text-xs font-bold whitespace-nowrap ${
                    varianceFilter === opt.id
                      ? 'bg-[#C9A84C] text-black'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'closed' | 'voided')}
              className="min-h-[38px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
            >
              <option value="all">كل الحالات</option>
              <option value="closed">مقفل</option>
              <option value="voided">ملغي</option>
            </select>
          </div>
        </div>

        {historyLoading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] py-14 text-sm text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            جاري تحميل سجل التقفيلات...
          </div>
        ) : filteredClosings.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-14 text-center">
            <Calculator className="mx-auto h-10 w-10 text-zinc-600" />
            <p className="mt-2 text-sm font-extrabold text-white">لا توجد سجلات تقفيل مطابقة</p>
            <p className="mt-1 text-xs text-zinc-400">
              نفّذ أول تقفيل من القسم العلوي لتوثيق استلام وتسليم الخزينة.
            </p>
          </div>
        ) : (
          <>
            {/* Cards < lg */}
            <div className="grid grid-cols-1 gap-3 lg:hidden">
              {filteredClosings.map((c) => {
                const isVoided = c.status === 'voided';
                const opening = c.openingBalanceEgp ?? 0;
                const lockedCount = (c.lockedPaymentsCount ?? 0) + (c.lockedExpensesCount ?? 0);
                return (
                  <div
                    key={c.id}
                    className={`rounded-2xl border p-4 ${
                      isVoided
                        ? 'border-white/5 bg-[#0A0A0A] opacity-70'
                        : 'border-white/10 bg-[#0D0D0D]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-extrabold text-white">
                          <span dir="ltr" className="tabular-nums">
                            {c.closingDate}
                          </span>{' '}
                          · {c.shiftLabel}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          {c.closedByName}
                          {c.createdAt ? ` · ${formatCairoDateTime(c.createdAt)}` : ''}
                          {c.pendingSync ? ' · بانتظار المزامنة' : ''}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-black tabular-nums shrink-0 ${
                          isVoided
                            ? 'text-red-400'
                            : c.varianceEgp === 0
                              ? 'text-emerald-400'
                              : c.varianceEgp > 0
                                ? 'text-amber-300'
                                : 'text-red-400'
                        }`}
                      >
                        {isVoided
                          ? 'ملغي'
                          : c.varianceEgp === 0
                            ? 'مطابق تماماً'
                            : c.varianceEgp > 0
                              ? `زيادة +${formatEGP(c.varianceEgp)}`
                              : `عجز -${formatEGP(Math.abs(c.varianceEgp))}`}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 border-y border-white/10 py-2.5 text-xs tabular-nums">
                      <div>
                        <span className="text-zinc-500">افتتاحي:</span>{' '}
                        <span className="font-bold text-zinc-200">{formatEGP(opening)}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500">كاش وارد:</span>{' '}
                        <span className="font-bold text-emerald-400">
                          +{formatEGP(c.expectedCashEgp)}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">مصروف كاش:</span>{' '}
                        <span className="font-bold text-red-400">-{formatEGP(c.cashOutEgp)}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500">متوقع / فعلي:</span>{' '}
                        <span className="font-black text-[#C9A84C]">
                          {formatEGP(c.expectedDrawerCashEgp)} / {formatEGP(c.actualDrawerCashEgp)}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-zinc-400 tabular-nums">
                      <span>فودافون: {formatEGP(c.expectedVodafoneCashEgp)}</span>
                      <span aria-hidden="true">·</span>
                      <span>إنستا باي: {formatEGP(c.expectedInstapayEgp)}</span>
                      <span aria-hidden="true">·</span>
                      <span>بطاقة: {formatEGP(c.expectedCardEgp)}</span>
                      {lockedCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-zinc-300">حركات مقفلة: {lockedCount}</span>
                        </>
                      )}
                    </div>

                    {c.notes && <p className="mt-2 text-xs text-zinc-300">ملاحظة: {c.notes}</p>}
                    {isVoided && c.voidReason && (
                      <p className="mt-1.5 text-xs text-red-300">سبب الإلغاء: {c.voidReason}</p>
                    )}

                    {isAdmin && !isVoided && (
                      <div className="mt-3 flex justify-end border-t border-white/10 pt-2.5">
                        <button
                          type="button"
                          onClick={() => setVoidTarget(c)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-xs font-bold text-red-300 hover:bg-red-500/20"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          إلغاء التقفيل
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Table lg+ */}
            <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-[#0D0D0D] lg:block">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-white/10 bg-black/50 text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 font-bold">التاريخ والوردية</th>
                    <th className="px-4 py-3 font-bold">الموظف</th>
                    <th className="px-4 py-3 font-bold">افتتاحي</th>
                    <th className="px-4 py-3 font-bold">كاش (+) / (-)</th>
                    <th className="px-4 py-3 font-bold">المتوقع</th>
                    <th className="px-4 py-3 font-bold">الفعلي</th>
                    <th className="px-4 py-3 font-bold">الفرق / الحالة</th>
                    <th className="px-4 py-3 font-bold">الملاحظات والمقفلات</th>
                    {isAdmin && <th className="px-4 py-3 font-bold">إجراء</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 tabular-nums">
                  {filteredClosings.map((c) => {
                    const isVoided = c.status === 'voided';
                    const opening = c.openingBalanceEgp ?? 0;
                    const lockedCount = (c.lockedPaymentsCount ?? 0) + (c.lockedExpensesCount ?? 0);
                    return (
                      <tr key={c.id} className={`hover:bg-white/[0.02] ${isVoided ? 'opacity-60' : ''}`}>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-extrabold text-white">
                            <span dir="ltr">{c.closingDate}</span> · {c.shiftLabel}
                          </p>
                          <p className="mt-0.5 text-[11px] text-zinc-500">
                            {c.createdAt ? formatCairoDateTime(c.createdAt) : '—'}
                            {c.pendingSync ? ' · بانتظار المزامنة' : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-bold text-zinc-200 whitespace-nowrap">
                          {c.closedByName}
                        </td>
                        <td className="px-4 py-3 text-zinc-300 whitespace-nowrap">
                          {formatEGP(opening)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="text-emerald-400">+{formatEGP(c.expectedCashEgp)}</span>
                          <span className="mx-1 text-zinc-600">/</span>
                          <span className="text-red-400">-{formatEGP(c.cashOutEgp)}</span>
                        </td>
                        <td className="px-4 py-3 font-bold text-white whitespace-nowrap">
                          {formatEGP(c.expectedDrawerCashEgp)}
                        </td>
                        <td className="px-4 py-3 font-black text-[#C9A84C] whitespace-nowrap">
                          {formatEGP(c.actualDrawerCashEgp)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`font-black ${
                              isVoided
                                ? 'text-red-400'
                                : c.varianceEgp === 0
                                  ? 'text-emerald-400'
                                  : c.varianceEgp > 0
                                    ? 'text-amber-300'
                                    : 'text-red-400'
                            }`}
                          >
                            {isVoided
                              ? 'ملغي'
                              : c.varianceEgp === 0
                                ? 'مطابق تماماً'
                                : c.varianceEgp > 0
                                  ? `زيادة +${formatEGP(c.varianceEgp)}`
                                  : `عجز -${formatEGP(Math.abs(c.varianceEgp))}`}
                          </span>
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <p className="text-[11px] text-zinc-400">
                            رقمي:{' '}
                            {formatEGP(
                              c.expectedVodafoneCashEgp +
                                c.expectedInstapayEgp +
                                c.expectedCardEgp
                            )}
                            {lockedCount > 0 ? ` · مقفل: ${lockedCount} حركة` : ''}
                          </p>
                          {c.notes && (
                            <p className="mt-0.5 truncate text-[11px] text-zinc-300">{c.notes}</p>
                          )}
                          {isVoided && c.voidReason && (
                            <p className="mt-0.5 truncate text-[11px] text-red-300">
                              سبب الإلغاء: {c.voidReason}
                            </p>
                          )}
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3 whitespace-nowrap">
                            {!isVoided ? (
                              <button
                                type="button"
                                onClick={() => setVoidTarget(c)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                إلغاء
                              </button>
                            ) : (
                              <span className="text-zinc-600">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Final Confirmation Modal before Closing Shift */}
      {confirmOpen && preview && parsedActual !== null && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-6 backdrop-blur-sm sm:pt-12"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/40 bg-[#0E0E0E] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#C9A84C]" />
                <h3 className="text-base font-black text-white">تأكيد التقفيل النهائي للخزينة</h3>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs text-zinc-400">
              هذا الإجراء نهائي: سيتم قفل{' '}
              <strong className="text-white tabular-nums">
                {preview.unlockedCashPaymentIds.length}
              </strong>{' '}
              دفعة كاش و{' '}
              <strong className="text-white tabular-nums">
                {preview.unlockedCashExpenseIds.length}
              </strong>{' '}
              مصروف كاش ضد أي عكس إلا عبر المدير، ولن يمكن تقفيل نفس الوردية مرتين.
            </p>

            <div className="mt-4 space-y-2 rounded-xl border border-white/10 bg-black/60 p-3.5 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">الفترة</span>
                <span className="font-bold text-white">
                  {preview.closingDate} · {preview.shiftLabel}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">الرصيد المتوقع</span>
                <span className="font-bold text-white">
                  {formatEGP(preview.expectedDrawerCashEgp)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">النقدي الفعلي (المرحّل للقادم)</span>
                <span className="text-sm font-black text-[#C9A84C]">
                  {formatEGP(parsedActual)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-2">
                <span className="text-zinc-400">الفرق</span>
                <span
                  className={`font-black ${
                    liveVariance === 0
                      ? 'text-emerald-400'
                      : (liveVariance ?? 0) > 0
                        ? 'text-amber-300'
                        : 'text-red-400'
                  }`}
                >
                  {liveVariance === 0
                    ? 'مطابق تماماً'
                    : (liveVariance ?? 0) > 0
                      ? `زيادة +${formatEGP(liveVariance ?? 0)}`
                      : `عجز -${formatEGP(Math.abs(liveVariance ?? 0))}`}
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
              >
                مراجعة
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmClosing()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-5 text-xs font-black text-black hover:bg-[#d8b95c] disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                اعتماد التقفيل النهائي
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin-Only Void Closing Modal */}
      {voidTarget && isAdmin && (
        <VoidCashClosingModal
          closing={voidTarget}
          onClose={() => setVoidTarget(null)}
          onConfirm={handleConfirmVoid}
        />
      )}
    </div>
  );
};

// ============================================================================
// Sub-Modal: Admin Void Cash Closing (Mandatory Reason)
// ============================================================================

interface VoidCashClosingModalProps {
  closing: CashClosingRecord;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

const VoidCashClosingModal: React.FC<VoidCashClosingModalProps> = ({
  closing,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = reason.trim();
    if (clean.length < FINANCE_VALIDATION_LIMITS.voidReasonMin) {
      setErr('يرجى كتابة سبب واضح لإلغاء التقفيل (3 أحرف على الأقل).');
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await onConfirm(clean);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'تعذر إلغاء التقفيل.');
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-6 backdrop-blur-sm sm:pt-12"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl border border-red-500/35 bg-[#0E0E0E] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-red-300">إلغاء سجل تقفيل خزينة</h3>
            <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
              {closing.closingDate} · {closing.shiftLabel} · {closing.closedByName}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {err && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-2.5 text-xs font-bold text-red-200">
              {err}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-bold text-zinc-300">
              سبب إلغاء التقفيل <span className="text-red-400">*</span>
            </label>
            <textarea
              required
              rows={3}
              minLength={FINANCE_VALIDATION_LIMITS.voidReasonMin}
              maxLength={FINANCE_VALIDATION_LIMITS.voidReasonMax}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: خطأ في عد الدرج أو إعادة فتح الوردية للتسوية..."
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-red-400 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
            >
              تراجع
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              تأكيد الإلغاء
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
