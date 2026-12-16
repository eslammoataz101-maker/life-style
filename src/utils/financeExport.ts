import type { ProfitLossReportData } from '../services/financeService';
import type { SystemSettings } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  PAYMENT_METHOD_LABELS_AR,
  type PaymentMethod,
  type PayrollItem,
} from '../types/gym';
import { formatEGP } from './validation';

function escapeHtml(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type ReceiptPrintFormat = 'a5' | 'thermal';

export interface PrintableReceiptData {
  receiptNumber: string;
  title: string;
  subtitle?: string;
  customerName: string;
  customerPhone?: string;
  dateKey: string;
  amountEgp: number;
  remainingDebtEgp?: number;
  method: PaymentMethod;
  referenceNumber?: string;
  kind?: 'subscription' | 'other' | 'reversal';
  categoryName?: string;
  status: 'completed' | 'paid' | 'voided';
  voidReason?: string;
  cashierName?: string;
  notes?: string;
}

const GYM_EMBLEM_SVG = `<svg width="42" height="42" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="2" y="2" width="60" height="60" rx="14" fill="#0B0B0D" stroke="#C9A84C" stroke-width="3"/>
  <path d="M16 26H22V38H16V26ZM42 26H48V38H42V26ZM12 29H15V35H12V29ZM49 29H52V35H49V29ZM23 30H41V34H23V30Z" fill="#C9A84C"/>
  <circle cx="32" cy="18" r="3" fill="#A52A2A"/>
</svg>`;

/**
 * Prints an Arabic RTL gym receipt via a hidden iframe (NEVER window.open)
 * supporting both official A5 (Save-as-PDF / desktop printer) and 80mm thermal receipt printers.
 */
export function printArabicReceipt(
  receipt: PrintableReceiptData,
  settings: SystemSettings | null,
  format: ReceiptPrintFormat = 'a5'
): void {
  const gymName = settings?.gymName || 'لايف ستايل جيم';
  const gymNameEn = settings?.gymNameEn || 'LIFE STYLE GYM';
  const gymPhone = settings?.phone || '';
  const gymAddress = settings?.address || '';
  const workingHours = settings?.workingHours || '';
  const isVoided = receipt.status === 'voided';
  const isReversal = receipt.kind === 'reversal' || receipt.amountEgp < 0;
  const isOfflineProvisional = receipt.receiptNumber.includes('-OFF-');
  const isThermal = format === 'thermal';

  const statusBadgeText = isVoided
    ? 'إيصال ملغي (معكوس)'
    : isReversal
      ? 'إشعار قيد عكسي (استرداد)'
      : 'إيصال مالي رسمي';

  const watermarkText = isVoided ? 'ملغي / VOID' : isReversal ? 'قيد عكسي / REVERSAL' : '';

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>إيصال ${escapeHtml(receipt.receiptNumber)} - ${escapeHtml(gymName)}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@500;700;800;900&display=swap');
    @page {
      size: ${isThermal ? '80mm auto' : 'A5 portrait'};
      margin: ${isThermal ? '2mm' : '10mm'};
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Cairo', system-ui, -apple-system, sans-serif;
      background: #ffffff;
      color: #111111;
      margin: 0;
      padding: ${isThermal ? '4px' : '14px'};
      direction: rtl;
    }
    .receipt {
      max-width: ${isThermal ? '74mm' : '136mm'};
      margin: 0 auto;
      border: ${isThermal ? '1px dashed #111111' : '2px solid #111111'};
      border-radius: ${isThermal ? '4px' : '14px'};
      padding: ${isThermal ? '10px 8px' : '22px'};
      position: relative;
      overflow: hidden;
    }
    .watermark {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: ${isThermal ? '24px' : '42px'};
      font-weight: 900;
      color: rgba(165, 42, 42, 0.16);
      transform: rotate(-22deg);
      pointer-events: none;
    }
    .header {
      text-align: center;
      border-bottom: 2px dashed ${isThermal ? '#111111' : '#C9A84C'};
      padding-bottom: ${isThermal ? '8px' : '14px'};
      margin-bottom: ${isThermal ? '10px' : '16px'};
    }
    .logo-wrap {
      display: flex;
      justify-content: center;
      margin-bottom: 6px;
    }
    .brand-ar {
      font-size: ${isThermal ? '16px' : '22px'};
      font-weight: 900;
      margin: 0;
      color: #111111;
    }
    .brand-en {
      font-size: ${isThermal ? '9px' : '11px'};
      font-weight: 800;
      letter-spacing: 0.14em;
      color: ${isThermal ? '#333333' : '#8b6d1f'};
      margin: 2px 0 5px;
    }
    .meta-sub {
      font-size: ${isThermal ? '10px' : '12px'};
      color: #444444;
      margin: 2px 0;
    }
    .badge {
      display: inline-block;
      margin-top: 6px;
      padding: 2px 10px;
      border-radius: 6px;
      font-size: ${isThermal ? '10px' : '12px'};
      font-weight: 800;
      background: ${isVoided || isReversal ? '#FEE2E2' : '#FEF3C7'};
      color: ${isVoided || isReversal ? '#991B1B' : '#92400E'};
      border: 1px solid ${isVoided || isReversal ? '#FCA5A5' : '#C9A84C'};
    }
    .amount-box {
      background: ${isThermal ? '#f3f3f3' : '#111111'};
      color: ${isThermal ? '#111111' : '#ffffff'};
      border: ${isThermal ? '1.5px solid #111111' : 'none'};
      border-radius: ${isThermal ? '6px' : '10px'};
      padding: ${isThermal ? '8px' : '14px'};
      text-align: center;
      margin-bottom: ${isThermal ? '10px' : '16px'};
    }
    .amount-label {
      font-size: ${isThermal ? '10px' : '12px'};
      color: ${isThermal ? '#333333' : '#C9A84C'};
      font-weight: 700;
    }
    .amount-val {
      font-size: ${isThermal ? '20px' : '28px'};
      font-weight: 900;
      margin-top: 3px;
      text-decoration: ${isVoided ? 'line-through' : 'none'};
    }
    .rows {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: ${isThermal ? '10px' : '16px'};
    }
    .rows td {
      padding: ${isThermal ? '4px 0' : '7px 0'};
      font-size: ${isThermal ? '11px' : '13px'};
      border-bottom: 1px solid #e5e5e5;
      vertical-align: top;
    }
    .rows td.label {
      color: #555555;
      font-weight: 600;
      width: 42%;
    }
    .rows td.val {
      font-weight: 800;
      text-align: left;
      color: #111111;
      word-break: break-word;
    }
    .notes {
      font-size: ${isThermal ? '10px' : '12px'};
      background: #f8f8f8;
      border-radius: 8px;
      padding: ${isThermal ? '7px' : '10px'};
      margin-bottom: 10px;
      color: #333333;
    }
    .footer {
      text-align: center;
      border-top: 1px dashed #999999;
      padding-top: 8px;
      font-size: ${isThermal ? '9.5px' : '11px'};
      color: #555555;
    }
    @media print {
      body { padding: 0; }
      .receipt { max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="receipt">
    ${watermarkText ? `<div class="watermark">${watermarkText}</div>` : ''}
    <div class="header">
      <div class="logo-wrap">${GYM_EMBLEM_SVG}</div>
      <p class="brand-ar">${escapeHtml(gymName)}</p>
      <p class="brand-en">${escapeHtml(gymNameEn)}</p>
      ${gymPhone ? `<p class="meta-sub">هاتف: <span dir="ltr">${escapeHtml(gymPhone)}</span></p>` : ''}
      ${gymAddress ? `<p class="meta-sub">${escapeHtml(gymAddress)}</p>` : ''}
      ${workingHours && !isThermal ? `<p class="meta-sub">مواعيد العمل: ${escapeHtml(workingHours)}</p>` : ''}
      <span class="badge">${statusBadgeText}</span>
    </div>

    <div class="amount-box">
      <div class="amount-label">${escapeHtml(receipt.title)}</div>
      <div class="amount-val">${escapeHtml(formatEGP(receipt.amountEgp))}</div>
    </div>

    <table class="rows">
      <tr>
        <td class="label">رقم الإيصال</td>
        <td class="val" dir="ltr">${escapeHtml(receipt.receiptNumber)}</td>
      </tr>
      <tr>
        <td class="label">التاريخ</td>
        <td class="val" dir="ltr">${escapeHtml(receipt.dateKey)}</td>
      </tr>
      <tr>
        <td class="label">العضو / العميل</td>
        <td class="val">${escapeHtml(receipt.customerName || 'عميل نقدي')}</td>
      </tr>
      ${
        receipt.categoryName
          ? `<tr><td class="label">البند / الفئة</td><td class="val">${escapeHtml(receipt.categoryName)}</td></tr>`
          : ''
      }
      ${
        receipt.subtitle
          ? `<tr><td class="label">التفاصيل</td><td class="val">${escapeHtml(receipt.subtitle)}</td></tr>`
          : ''
      }
      <tr>
        <td class="label">طريقة الدفع</td>
        <td class="val">${escapeHtml(PAYMENT_METHOD_LABELS_AR[receipt.method])}</td>
      </tr>
      ${
        receipt.referenceNumber
          ? `<tr><td class="label">الرقم المرجعي</td><td class="val" dir="ltr">${escapeHtml(receipt.referenceNumber)}</td></tr>`
          : ''
      }
      ${
        typeof receipt.remainingDebtEgp === 'number' && receipt.remainingDebtEgp > 0
          ? `<tr><td class="label">الرصيد المتبقي</td><td class="val" style="color:#A52A2A">${escapeHtml(formatEGP(receipt.remainingDebtEgp))}</td></tr>`
          : ''
      }
      ${
        receipt.cashierName
          ? `<tr><td class="label">المسؤول</td><td class="val">${escapeHtml(receipt.cashierName)}</td></tr>`
          : ''
      }
    </table>

    ${
      isOfflineProvisional
        ? `<div class="notes" style="background:#FEF3C7;color:#92400E">إيصال مُصدر في وضع عدم الاتصال برقم فريد للجهاز، وتتم مزامنته تلقائياً.</div>`
        : ''
    }
    ${
      receipt.notes
        ? `<div class="notes"><strong>ملاحظات:</strong> ${escapeHtml(receipt.notes)}</div>`
        : ''
    }
    ${
      isVoided && receipt.voidReason
        ? `<div class="notes" style="background:#FEE2E2;color:#991B1B"><strong>سبب الإلغاء:</strong> ${escapeHtml(receipt.voidReason)}</div>`
        : ''
    }

    <div class="footer">
      شكراً لاختيارك ${escapeHtml(gymName)} — نتمنى لك تمريناً موفقاً
    </div>
  </div>
</body>
</html>`;

  printHtmlInHiddenIframe(html);
}

/**
 * Exports Admin-only Profit & Loss report to a multi-sheet Arabic RTL Excel workbook (.xlsx).
 */
export async function exportProfitLossToExcel(
  report: ProfitLossReportData,
  gymName: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const addRtlSheet = (name: string, rows: Record<string, string | number>[]) => {
    const safeRows = rows.length > 0 ? rows : [{ ملاحظة: 'لا توجد بيانات مسجّلة في هذه الفترة' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    ws['!views'] = [{ RTL: true }];
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  };

  const fmtDelta = (val: number | null) => (val === null ? '—' : `${val > 0 ? '+' : ''}${val}%`);

  addRtlSheet('الأرباح والخسائر', [
    { البند: 'اسم النادي', القيمة: gymName },
    { البند: 'الفترة الزمنية', القيمة: `${report.startDate} إلى ${report.endDate}` },
    { البند: 'الفترة المقارنة السابقة', القيمة: `${report.comparison.prevStartDate} إلى ${report.comparison.prevEndDate}` },
    { البند: 'تاريخ التصدير (القاهرة)', القيمة: report.generatedAtCairo },
    { البند: 'إيرادات الاشتراكات (ج.م)', القيمة: report.subscriptionRevenueEgp },
    { البند: 'الإيرادات الإضافية (ج.م)', القيمة: report.otherIncomeEgp },
    { البند: 'إجمالي الإيرادات (ج.م)', القيمة: report.grossRevenueEgp },
    { البند: 'تغير الإيرادات عن الفترة السابقة', القيمة: fmtDelta(report.comparison.revenueChangePct) },
    { البند: 'إجمالي المصروفات التشغيلية (ج.م)', القيمة: report.expensesEgp },
    { البند: 'رواتب وعمولات المدربين المصروفة (ج.م)', القيمة: report.coachPayoutsEgp },
    { البند: 'إجمالي المصروفات والرواتب (ج.م)', القيمة: report.totalOutflowEgp },
    { البند: 'تغير التدفقات الخارجة عن الفترة السابقة', القيمة: fmtDelta(report.comparison.outflowChangePct) },
    { البند: 'صافي الربح / الخسارة (ج.م)', القيمة: report.netProfitEgp },
    { البند: 'هامش الربح %', القيمة: `${report.profitMarginPct}%` },
    { البند: 'تغير الصافي عن الفترة السابقة', القيمة: fmtDelta(report.comparison.netProfitChangePct) },
    { البند: 'الأعضاء النشطون (أساس المتوسط)', القيمة: report.activeMembersCount },
    { البند: 'متوسط إيراد العضو النشط (ج.م)', القيمة: report.averageRevenuePerMemberEgp },
    { البند: 'إجمالي الخصومات (ج.م)', القيمة: report.discountsEgp },
    { البند: 'العمليات الملغاة / Void (ج.م)', القيمة: report.voidedEgp },
    { البند: 'إجمالي المديونيات القائمة (ج.م)', القيمة: report.outstandingDebtEgp },
  ]);

  addRtlSheet('طرق الدفع', [
    { 'طريقة الدفع': PAYMENT_METHOD_LABELS_AR.cash, 'المبلغ (ج.م)': report.byMethod.cash },
    { 'طريقة الدفع': PAYMENT_METHOD_LABELS_AR.vodafone_cash, 'المبلغ (ج.م)': report.byMethod.vodafone_cash },
    { 'طريقة الدفع': PAYMENT_METHOD_LABELS_AR.instapay, 'المبلغ (ج.م)': report.byMethod.instapay },
    { 'طريقة الدفع': PAYMENT_METHOD_LABELS_AR.card, 'المبلغ (ج.م)': report.byMethod.card },
  ]);

  addRtlSheet(
    'تصنيف المصروفات',
    report.expensesByCategory.map((c) => ({
      التصنيف: c.labelAr,
      'عدد العمليات': c.count,
      'المبلغ (ج.م)': c.amountEgp,
      'النسبة %': c.pct,
    }))
  );

  addRtlSheet(
    'الإيرادات الإضافية',
    report.otherIncomeByCategory.map((c) => ({
      التصنيف: c.labelAr,
      'عدد العمليات': c.count,
      'المبلغ (ج.م)': c.amountEgp,
      'النسبة %': c.pct,
    }))
  );

  addRtlSheet(
    'قائمة الدخل الشهرية',
    report.monthlySeries.map((m) => ({
      الشهر: m.monthKey,
      'الإيرادات (ج.م)': m.revenueEgp,
      'المصروفات (ج.م)': m.expensesEgp,
      'الرواتب (ج.م)': m.payrollEgp,
      'الإجمالي الخارج (ج.م)': m.outflowEgp,
      'صافي الشهر (ج.م)': m.netProfitEgp,
    }))
  );

  addRtlSheet(
    'التفصيل اليومي',
    report.dailySeries.map((d) => ({
      التاريخ: d.dateKey,
      'الإيرادات (ج.م)': d.revenueEgp,
      'المصروفات والرواتب (ج.م)': d.outflowEgp,
      'صافي اليوم (ج.م)': d.netProfitEgp,
    }))
  );

  const fileName = `LIFE-STYLE-GYM-ProfitLoss-${report.startDate}-to-${report.endDate}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

/**
 * Prints an Admin-only Arabic RTL Profit & Loss statement to PDF via hidden iframe (NEVER window.open).
 */
export function exportProfitLossToPdf(
  report: ProfitLossReportData,
  gymName: string
): void {
  const expenseRows =
    report.expensesByCategory.length > 0
      ? report.expensesByCategory
          .map(
            (c) =>
              `<tr><td>${escapeHtml(c.labelAr)}</td><td>${c.count}</td><td>${escapeHtml(formatEGP(c.amountEgp))}</td><td>${c.pct}%</td></tr>`
          )
          .join('')
      : `<tr><td colspan="4" style="text-align:center;color:#777">لا توجد مصروفات مسجلة في هذه الفترة</td></tr>`;

  const incomeRows =
    report.otherIncomeByCategory.length > 0
      ? report.otherIncomeByCategory
          .map(
            (c) =>
              `<tr><td>${escapeHtml(c.labelAr)}</td><td>${c.count}</td><td>${escapeHtml(formatEGP(c.amountEgp))}</td><td>${c.pct}%</td></tr>`
          )
          .join('')
      : `<tr><td colspan="4" style="text-align:center;color:#777">لا توجد إيرادات إضافية في هذه الفترة</td></tr>`;

  const monthlyRows =
    report.monthlySeries.length > 0
      ? report.monthlySeries
          .map(
            (m) =>
              `<tr><td dir="ltr">${escapeHtml(m.monthKey)}</td><td>${escapeHtml(formatEGP(m.revenueEgp))}</td><td>${escapeHtml(formatEGP(m.expensesEgp))}</td><td>${escapeHtml(formatEGP(m.payrollEgp))}</td><td><strong>${escapeHtml(formatEGP(m.netProfitEgp))}</strong></td></tr>`
          )
          .join('')
      : `<tr><td colspan="5" style="text-align:center;color:#777">لا توجد بيانات شهرية مجمعة في هذه الفترة</td></tr>`;

  const revDelta =
    report.comparison.revenueChangePct !== null
      ? `(${report.comparison.revenueChangePct > 0 ? '+' : ''}${report.comparison.revenueChangePct}% عن السابقة)`
      : '';
  const netDelta =
    report.comparison.netProfitChangePct !== null
      ? `(${report.comparison.netProfitChangePct > 0 ? '+' : ''}${report.comparison.netProfitChangePct}% عن السابقة)`
      : '';

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>تقرير الأرباح والخسائر - ${escapeHtml(gymName)}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@500;700;800;900&display=swap');
    * { box-sizing: border-box; }
    body {
      font-family: 'Cairo', system-ui, sans-serif;
      margin: 0;
      padding: 24px;
      color: #111111;
      background: #ffffff;
      direction: rtl;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 3px solid #C9A84C;
      padding-bottom: 14px;
      margin-bottom: 20px;
    }
    h1 { margin: 0; font-size: 22px; font-weight: 900; }
    .sub { color: #555; font-size: 12px; margin-top: 4px; }
    .kpis {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      margin-bottom: 22px;
    }
    .kpi {
      border: 1px solid #dddddd;
      border-radius: 10px;
      padding: 12px;
      background: #fafafa;
    }
    .kpi.net {
      background: #111111;
      color: #ffffff;
      border-color: #C9A84C;
    }
    .kpi-label { font-size: 11px; color: #666; font-weight: 700; }
    .kpi.net .kpi-label { color: #C9A84C; }
    .kpi-val { font-size: 18px; font-weight: 900; margin-top: 4px; }
    h2 {
      font-size: 15px;
      font-weight: 800;
      margin: 18px 0 8px;
      border-right: 4px solid #C9A84C;
      padding-right: 10px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
      font-size: 12px;
    }
    th, td {
      border: 1px solid #e5e5e5;
      padding: 8px 10px;
      text-align: right;
    }
    th { background: #f4f4f5; font-weight: 800; }
    .footer {
      margin-top: 24px;
      text-align: center;
      font-size: 11px;
      color: #777;
      border-top: 1px solid #eee;
      padding-top: 10px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>تقرير الأرباح والخسائر — ${escapeHtml(gymName)}</h1>
      <div class="sub">الفترة: ${escapeHtml(report.startDate)} إلى ${escapeHtml(report.endDate)}</div>
    </div>
    <div class="sub">تاريخ الإصدار: ${escapeHtml(report.generatedAtCairo)}</div>
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-label">إجمالي الإيرادات ${escapeHtml(revDelta)}</div>
      <div class="kpi-val">${escapeHtml(formatEGP(report.grossRevenueEgp))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">المصروفات التشغيلية</div>
      <div class="kpi-val" style="color:#A52A2A">${escapeHtml(formatEGP(report.expensesEgp))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">رواتب وعمولات المدربين</div>
      <div class="kpi-val" style="color:#A52A2A">${escapeHtml(formatEGP(report.coachPayoutsEgp))}</div>
    </div>
    <div class="kpi net">
      <div class="kpi-label">صافي الربح (${report.profitMarginPct}%) ${escapeHtml(netDelta)}</div>
      <div class="kpi-val">${escapeHtml(formatEGP(report.netProfitEgp))}</div>
    </div>
  </div>

  <h2>ملخص قائمة الدخل</h2>
  <table>
    <tbody>
      <tr><th>إيرادات الاشتراكات</th><td>${escapeHtml(formatEGP(report.subscriptionRevenueEgp))}</td></tr>
      <tr><th>الإيرادات الإضافية (مشروبات / مكملات / داي يوز / إلخ)</th><td>${escapeHtml(formatEGP(report.otherIncomeEgp))}</td></tr>
      <tr><th>إجمالي الإيرادات</th><td><strong>${escapeHtml(formatEGP(report.grossRevenueEgp))}</strong></td></tr>
      <tr><th>(-) المصروفات التشغيلية</th><td>${escapeHtml(formatEGP(report.expensesEgp))}</td></tr>
      <tr><th>(-) رواتب وعمولات المدربين المصروفة</th><td>${escapeHtml(formatEGP(report.coachPayoutsEgp))}</td></tr>
      <tr><th>صافي الربح / الخسارة</th><td><strong>${escapeHtml(formatEGP(report.netProfitEgp))}</strong></td></tr>
      <tr><th>متوسط إيراد العضو النشط (${report.activeMembersCount} عضو نشط)</th><td>${escapeHtml(formatEGP(report.averageRevenuePerMemberEgp))}</td></tr>
      <tr><th>الخصومات / العمليات الملغاة (Void)</th><td>${escapeHtml(formatEGP(report.discountsEgp))} / ${escapeHtml(formatEGP(report.voidedEgp))}</td></tr>
      <tr><th>المديونيات القائمة على الأعضاء</th><td>${escapeHtml(formatEGP(report.outstandingDebtEgp))}</td></tr>
    </tbody>
  </table>

  <h2>التوزيع حسب طريقة الدفع</h2>
  <table>
    <thead>
      <tr><th>نقدي (كاش)</th><th>فودافون كاش</th><th>إنستا باي</th><th>بطاقة بنكية</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>${escapeHtml(formatEGP(report.byMethod.cash))}</td>
        <td>${escapeHtml(formatEGP(report.byMethod.vodafone_cash))}</td>
        <td>${escapeHtml(formatEGP(report.byMethod.instapay))}</td>
        <td>${escapeHtml(formatEGP(report.byMethod.card))}</td>
      </tr>
    </tbody>
  </table>

  <h2>قائمة الدخل الشهرية</h2>
  <table>
    <thead><tr><th>الشهر</th><th>الإيرادات</th><th>المصروفات</th><th>الرواتب</th><th>الصافي</th></tr></thead>
    <tbody>${monthlyRows}</tbody>
  </table>

  <h2>تفصيل المصروفات حسب التصنيف</h2>
  <table>
    <thead><tr><th>التصنيف</th><th>العمليات</th><th>المبلغ</th><th>النسبة</th></tr></thead>
    <tbody>${expenseRows}</tbody>
  </table>

  <h2>تفصيل الإيرادات الإضافية</h2>
  <table>
    <thead><tr><th>التصنيف</th><th>العمليات</th><th>المبلغ</th><th>النسبة</th></tr></thead>
    <tbody>${incomeRows}</tbody>
  </table>

  <div class="footer">LIFE STYLE GYM — تقرير مالي سري مخصص لمدير النظام فقط</div>
</body>
</html>`;

  printHtmlInHiddenIframe(html);
}

/**
 * Prints an Arabic RTL per-person monthly salary & commission statement via hidden iframe.
 */
export function printPayrollStatement(
  item: PayrollItem,
  settings: SystemSettings | null
): void {
  const gymName = settings?.gymName || 'لايف ستايل جيم';
  const gymNameEn = settings?.gymNameEn || 'LIFE STYLE GYM';
  const gymPhone = settings?.phone || '';
  const gymAddress = settings?.address || '';
  const isVoided = item.status === 'voided';
  const isPaid = item.status === 'paid';

  const statusText = isVoided ? 'ملغي (VOID)' : isPaid ? 'تم الصرف' : 'مسودة للمراجعة';
  const roleText = item.employeeRole === 'coach' ? 'مدرب' : 'موظف استقبال';
  const basisLabel =
    item.commissionBasis === 'member'
      ? 'متدرب نشط'
      : item.commissionBasis === 'session'
        ? 'حصة منفّذة'
        : '—';

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>كشف راتب ${escapeHtml(item.employeeName)} (${escapeHtml(item.monthKey)})</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@500;700;800;900&display=swap');
    @page { size: A5 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Cairo', system-ui, -apple-system, sans-serif;
      background: #ffffff;
      color: #111111;
      margin: 0;
      padding: 14px;
      direction: rtl;
    }
    .sheet {
      max-width: 140mm;
      margin: 0 auto;
      border: 2px solid #111111;
      border-radius: 14px;
      padding: 20px;
      position: relative;
      overflow: hidden;
    }
    .watermark {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 40px;
      font-weight: 900;
      color: rgba(165, 42, 42, 0.16);
      transform: rotate(-22deg);
      pointer-events: none;
    }
    .header {
      text-align: center;
      border-bottom: 2px dashed #C9A84C;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .brand { font-size: 20px; font-weight: 900; margin: 4px 0 0; }
    .brand-en { font-size: 11px; font-weight: 800; letter-spacing: 0.14em; color: #8b6d1f; margin: 2px 0 6px; }
    .sub { font-size: 11px; color: #444; margin: 2px 0; }
    .badge {
      display: inline-block;
      margin-top: 6px;
      padding: 3px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 800;
      background: ${isVoided ? '#FEE2E2' : isPaid ? '#D1FAE5' : '#FEF3C7'};
      color: ${isVoided ? '#991B1B' : isPaid ? '#065F46' : '#92400E'};
      border: 1px solid ${isVoided ? '#FCA5A5' : isPaid ? '#6EE7B7' : '#C9A84C'};
    }
    .net-box {
      background: #111111;
      color: #ffffff;
      border-radius: 10px;
      padding: 12px;
      text-align: center;
      margin-bottom: 14px;
    }
    .net-label { font-size: 12px; color: #C9A84C; font-weight: 700; }
    .net-val { font-size: 26px; font-weight: 900; margin-top: 2px; text-decoration: ${isVoided ? 'line-through' : 'none'}; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 12.5px; }
    td { padding: 7px 4px; border-bottom: 1px solid #e5e5e5; }
    td.label { color: #555; font-weight: 600; width: 48%; }
    td.val { font-weight: 800; text-align: left; color: #111; }
    .note-box { background: #f8f8f8; border-radius: 8px; padding: 9px 11px; font-size: 11.5px; margin-bottom: 10px; }
    .footer { text-align: center; border-top: 1px dashed #999; padding-top: 8px; font-size: 11px; color: #555; }
  </style>
</head>
<body>
  <div class="sheet">
    ${isVoided ? '<div class="watermark">ملغي / VOID</div>' : ''}
    <div class="header">
      <div>${GYM_EMBLEM_SVG}</div>
      <p class="brand">${escapeHtml(gymName)}</p>
      <p class="brand-en">${escapeHtml(gymNameEn)}</p>
      ${gymPhone ? `<p class="sub">هاتف: <span dir="ltr">${escapeHtml(gymPhone)}</span></p>` : ''}
      ${gymAddress ? `<p class="sub">${escapeHtml(gymAddress)}</p>` : ''}
      <span class="badge">كشف مستحقات شهر ${escapeHtml(item.monthKey)} — ${statusText}</span>
    </div>

    <div class="net-box">
      <div class="net-label">صافي المستحق للصرف</div>
      <div class="net-val">${escapeHtml(formatEGP(item.netAmountEgp))}</div>
    </div>

    <table>
      <tr><td class="label">الاسم والوظيفة</td><td class="val">${escapeHtml(item.employeeName)} (${roleText})</td></tr>
      <tr><td class="label">نظام الراتب</td><td class="val">${escapeHtml(COACH_SALARY_TYPE_LABELS_AR[item.salaryType])}</td></tr>
      <tr><td class="label">الراتب الأساسي الثابت</td><td class="val">${escapeHtml(formatEGP(item.baseAmountEgp))}</td></tr>
      ${
        item.commissionRateEgp > 0 || item.commissionUnits > 0
          ? `<tr><td class="label">العمولة (${item.commissionUnits} ${basisLabel} × ${escapeHtml(formatEGP(item.commissionRateEgp))})</td><td class="val">${escapeHtml(formatEGP(item.commissionTotalEgp))}</td></tr>`
          : ''
      }
      ${item.bonusEgp > 0 ? `<tr><td class="label">(+) حوافز ومكافآت</td><td class="val" style="color:#065F46">+${escapeHtml(formatEGP(item.bonusEgp))}</td></tr>` : ''}
      ${item.deductionEgp > 0 ? `<tr><td class="label">(-) خصومات إدارية</td><td class="val" style="color:#A52A2A">-${escapeHtml(formatEGP(item.deductionEgp))}</td></tr>` : ''}
      ${item.advanceDeductionEgp > 0 ? `<tr><td class="label">(-) قسط استرداد سلفة</td><td class="val" style="color:#A52A2A">-${escapeHtml(formatEGP(item.advanceDeductionEgp))}</td></tr>` : ''}
      ${
        isPaid
          ? `<tr><td class="label">طريقة الصرف وتاريخه</td><td class="val">${escapeHtml(PAYMENT_METHOD_LABELS_AR[item.paymentMethod])} — <span dir="ltr">${escapeHtml(item.paidDate)}</span></td></tr>
             <tr><td class="label">رقم سند الصرف</td><td class="val" dir="ltr">${escapeHtml(item.receiptNumber)}</td></tr>`
          : ''
      }
    </table>

    ${item.adjustmentReason ? `<div class="note-box"><strong>سبب التعديل / الحافز أو الخصم:</strong> ${escapeHtml(item.adjustmentReason)}</div>` : ''}
    ${isVoided && item.voidReason ? `<div class="note-box" style="background:#FEE2E2;color:#991B1B"><strong>سبب الإلغاء:</strong> ${escapeHtml(item.voidReason)}</div>` : ''}

    <div class="footer">
      صادر آلياً من النظام المالي — ${escapeHtml(gymName)}
    </div>
  </div>
</body>
</html>`;

  printHtmlInHiddenIframe(html);
}

function printHtmlInHiddenIframe(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1500);
  };

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  }, 350);
}
