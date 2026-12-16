import React, { useEffect, useState } from 'react';
import {
  Dumbbell,
  FileText,
  MessageCircle,
  Printer,
  Receipt,
  X,
} from 'lucide-react';
import type { SystemSettings } from '../types/auth';
import { PAYMENT_METHOD_LABELS_AR } from '../types/gym';
import {
  printArabicReceipt,
  type PrintableReceiptData,
  type ReceiptPrintFormat,
} from '../utils/financeExport';
import { buildWhatsAppUrl, formatEGP } from '../utils/validation';

interface ReceiptModalProps {
  receipt: PrintableReceiptData | null;
  settings: SystemSettings | null;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  receipt,
  settings,
  onClose,
}) => {
  const [printFormat, setPrintFormat] = useState<ReceiptPrintFormat>('a5');

  useEffect(() => {
    if (!receipt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [receipt, onClose]);

  if (!receipt) return null;

  const isVoided = receipt.status === 'voided';
  const isReversal = receipt.kind === 'reversal' || receipt.amountEgp < 0;
  const isOfflineProvisional = receipt.receiptNumber.includes('-OFF-');
  const gymName = settings?.gymName || 'لايف ستايل جيم';
  const gymNameEn = settings?.gymNameEn || 'LIFE STYLE GYM';

  const whatsappMessage = [
    `مرحباً ${receipt.customerName || ''}،`,
    `هذا ${isReversal ? 'إشعار قيد عكسي' : 'إيصال مالي رسمي'} من ${gymName}:`,
    `• رقم الإيصال: ${receipt.receiptNumber}`,
    `• البند: ${receipt.categoryName || receipt.title}`,
    `• المبلغ: ${formatEGP(receipt.amountEgp)}`,
    `• طريقة الدفع: ${PAYMENT_METHOD_LABELS_AR[receipt.method]}`,
    receipt.referenceNumber ? `• الرقم المرجعي: ${receipt.referenceNumber}` : '',
    `• التاريخ: ${receipt.dateKey}`,
    receipt.remainingDebtEgp && receipt.remainingDebtEgp > 0
      ? `• الرصيد المتبقي: ${formatEGP(receipt.remainingDebtEgp)}`
      : '',
    settings?.phone ? `• للاستفسار: ${settings.phone}` : '',
    `نتمنى لك تمريناً موفقاً!`,
  ]
    .filter(Boolean)
    .join('\n');

  const whatsappUrl = receipt.customerPhone
    ? buildWhatsAppUrl(receipt.customerPhone, whatsappMessage)
    : `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
      onClick={onClose}
    >
      <div
        className="mx-auto my-4 w-full max-w-lg rounded-2xl border border-[#C9A84C]/35 bg-[#0D0D0D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 id="receipt-modal-title" className="text-base font-extrabold text-white">
                معاينة وطباعة الإيصال المالي
              </h2>
              <p className="font-mono text-xs text-zinc-400" dir="ltr">
                {receipt.receiptNumber}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-zinc-400 transition hover:border-white/25 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Print Format Switcher (A5 vs Thermal 80mm) */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/50 px-4 py-2.5 sm:px-5">
          <span className="text-xs font-bold text-zinc-400">مقاس الطباعة:</span>
          <div className="inline-flex rounded-xl border border-white/10 bg-black p-1">
            <button
              type="button"
              onClick={() => setPrintFormat('a5')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                printFormat === 'a5'
                  ? 'bg-[#C9A84C] text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              ورق A5 / PDF
            </button>
            <button
              type="button"
              onClick={() => setPrintFormat('thermal')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                printFormat === 'thermal'
                  ? 'bg-[#C9A84C] text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Receipt className="h-3.5 w-3.5" />
              حراري 80mm
            </button>
          </div>
        </div>

        {/* Receipt Paper Preview */}
        <div className="p-4 sm:p-5">
          <div
            className={`relative mx-auto overflow-hidden bg-white text-zinc-900 shadow-inner transition-all ${
              printFormat === 'thermal'
                ? 'max-w-[300px] rounded-md border border-dashed border-zinc-800 p-3.5'
                : 'w-full rounded-xl border-2 border-[#C9A84C]/50 p-5'
            }`}
          >
            {(isVoided || isReversal) && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="-rotate-12 rounded-lg border-4 border-[#A52A2A]/40 px-4 py-1 text-2xl font-black text-[#A52A2A]/25 sm:text-3xl">
                  {isVoided ? 'ملغي / VOID' : 'قيد عكسي / REVERSAL'}
                </span>
              </div>
            )}

            <div className="border-b-2 border-dashed border-[#C9A84C] pb-3 text-center">
              <div className="mx-auto mb-1.5 flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[#C9A84C] bg-zinc-950 text-[#C9A84C]">
                <Dumbbell className="h-5 w-5" />
              </div>
              <p className="text-lg font-black text-zinc-950">{gymName}</p>
              <p className="text-[11px] font-extrabold tracking-widest text-[#8b6d1f]">
                {gymNameEn}
              </p>
              {settings?.phone && (
                <p className="mt-1 text-xs text-zinc-600" dir="ltr">
                  {settings.phone}
                </p>
              )}
              {settings?.address && (
                <p className="mt-0.5 text-[11px] text-zinc-500">{settings.address}</p>
              )}
              <span
                className={`mt-2 inline-block rounded-md px-2.5 py-0.5 text-xs font-extrabold ${
                  isVoided || isReversal
                    ? 'bg-red-100 text-red-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                {isVoided
                  ? 'إيصال ملغي (معكوس)'
                  : isReversal
                    ? 'إشعار قيد عكسي (استرداد)'
                    : 'إيصال مالي رسمي'}
              </span>
            </div>

            <div
              className={`my-3.5 rounded-xl p-3.5 text-center ${
                printFormat === 'thermal'
                  ? 'border border-zinc-900 bg-zinc-100 text-zinc-950'
                  : 'bg-zinc-950 text-white'
              }`}
            >
              <p
                className={`text-xs font-bold ${
                  printFormat === 'thermal' ? 'text-zinc-700' : 'text-[#C9A84C]'
                }`}
              >
                {receipt.title}
              </p>
              <p
                className={`mt-1 text-2xl font-black ${
                  isVoided ? 'line-through opacity-70' : ''
                }`}
              >
                {formatEGP(receipt.amountEgp)}
              </p>
            </div>

            <dl className="space-y-2 text-xs sm:text-sm">
              <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                <dt className="text-zinc-500">رقم الإيصال</dt>
                <dd className="font-mono font-extrabold text-zinc-900" dir="ltr">
                  {receipt.receiptNumber}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                <dt className="text-zinc-500">التاريخ</dt>
                <dd className="font-bold text-zinc-900" dir="ltr">
                  {receipt.dateKey}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                <dt className="text-zinc-500">العميل / العضو</dt>
                <dd className="font-bold text-zinc-900">
                  {receipt.customerName || 'عميل نقدي'}
                </dd>
              </div>
              {receipt.categoryName && (
                <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                  <dt className="text-zinc-500">البند / الفئة</dt>
                  <dd className="font-bold text-zinc-900">{receipt.categoryName}</dd>
                </div>
              )}
              {receipt.subtitle && (
                <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                  <dt className="text-zinc-500">التفاصيل</dt>
                  <dd className="font-bold text-zinc-900">{receipt.subtitle}</dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                <dt className="text-zinc-500">طريقة الدفع</dt>
                <dd className="font-bold text-zinc-900">
                  {PAYMENT_METHOD_LABELS_AR[receipt.method]}
                </dd>
              </div>
              {receipt.referenceNumber && (
                <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                  <dt className="text-zinc-500">الرقم المرجعي</dt>
                  <dd className="font-mono font-bold text-zinc-900" dir="ltr">
                    {receipt.referenceNumber}
                  </dd>
                </div>
              )}
              {typeof receipt.remainingDebtEgp === 'number' && receipt.remainingDebtEgp > 0 && (
                <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-1.5">
                  <dt className="text-zinc-500">الرصيد المتبقي</dt>
                  <dd className="font-extrabold text-[#A52A2A]">
                    {formatEGP(receipt.remainingDebtEgp)}
                  </dd>
                </div>
              )}
              {receipt.cashierName && (
                <div className="flex items-center justify-between gap-3 pb-1">
                  <dt className="text-zinc-500">المسؤول</dt>
                  <dd className="font-bold text-zinc-900">{receipt.cashierName}</dd>
                </div>
              )}
            </dl>

            {isOfflineProvisional && (
              <div className="mt-3 rounded-lg bg-amber-50 p-2.5 text-[11px] font-bold text-amber-900">
                رقم مؤقت لجهاز الاستقبال (تم الإصدار أوفلاين وتتم المزامنة تلقائياً).
              </div>
            )}
            {receipt.notes && (
              <div className="mt-3 rounded-lg bg-zinc-100 p-2.5 text-xs text-zinc-700">
                <span className="font-bold">ملاحظات: </span>
                {receipt.notes}
              </div>
            )}
            {isVoided && receipt.voidReason && (
              <div className="mt-3 rounded-lg bg-red-50 p-2.5 text-xs text-red-800">
                <span className="font-bold">سبب الإلغاء: </span>
                {receipt.voidReason}
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-white/10 px-4 py-3.5 sm:px-5">
          {!isVoided && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-2 text-sm font-bold text-emerald-300 transition hover:bg-emerald-500/25 sm:flex-none"
            >
              <MessageCircle className="h-4 w-4" />
              مشاركة واتساب
            </a>
          )}
          <button
            type="button"
            onClick={() => printArabicReceipt(receipt, settings, printFormat)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] sm:flex-none"
          >
            <Printer className="h-4 w-4" />
            طباعة ({printFormat === 'thermal' ? 'حراري 80mm' : 'A5 / PDF'})
          </button>
        </div>
      </div>
    </div>
  );
};
