import type { ReportsDashboardData } from '../services/reportsService';
import { WEEKDAY_LABEL_MAP } from '../types/gym';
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

/**
 * Exports the full report into a multi-sheet Arabic RTL Excel (.xlsx) workbook.
 * Dynamically imports `xlsx` to keep the initial JS bundle small.
 * Strictly strips financial/salary sheets when isAdmin is false.
 */
export async function exportReportsToExcel(
  data: ReportsDashboardData,
  gymName: string,
  isAdmin: boolean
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

  // 1. Summary Sheet
  const summaryRows: Record<string, string | number>[] = [
    { المؤشر: 'اسم النادي', القيمة: gymName },
    { المؤشر: 'الفترة الزمنية', القيمة: `${data.startDate} إلى ${data.endDate}` },
    { المؤشر: 'تاريخ إصدار التقرير (القاهرة)', القيمة: data.generatedAtCairo },
    { المؤشر: 'إجمالي الأعضاء المسجلين', القيمة: data.memberStatusCounts.total },
    { المؤشر: 'الأعضاء النشطون', القيمة: data.memberStatusCounts.active },
    { المؤشر: 'قاربوا على الانتهاء', القيمة: data.memberStatusCounts.expiring },
    { المؤشر: 'الاشتراكات المنتهية', القيمة: data.memberStatusCounts.expired },
    { المؤشر: 'الاشتراكات المجمّدة', القيمة: data.memberStatusCounts.frozen },
    { المؤشر: 'أعضاء جدد خلال الفترة', القيمة: data.periodTotals.newMembers },
    { المؤشر: 'اشتراكات جديدة خلال الفترة', القيمة: data.periodTotals.newSubscriptions },
    { المؤشر: 'تجديدات خلال الفترة', القيمة: data.periodTotals.renewals },
    { المؤشر: 'حالات التجميد خلال الفترة', القيمة: data.periodTotals.freezes },
    { المؤشر: 'حالات الإلغاء خلال الفترة', القيمة: data.periodTotals.cancellations },
    { المؤشر: 'حجوزات الحصص خلال الفترة', القيمة: data.periodTotals.classBookings },
    { المؤشر: 'إجمالي تسجيلات الحضور', القيمة: data.attendanceAnalytics.totalCheckIns },
    { المؤشر: 'متوسط زيارات العضو النشط', القيمة: data.attendanceAnalytics.avgVisitsPerActiveMember },
    { المؤشر: 'حالات الإغلاق التلقائي للزيارات', القيمة: data.attendanceAnalytics.autoClosedCount },
    {
      المؤشر: 'نسبة التغيب عن الحصص المحجوزة (No-Show %)',
      القيمة:
        data.attendanceAnalytics.noShowRatePct !== null
          ? `${data.attendanceAnalytics.noShowRatePct}%`
          : '—',
    },
    { المؤشر: 'عدد الأعضاء أصحاب المديونيات', القيمة: data.memberStatusCounts.totalDebtMembersCount },
    { المؤشر: 'إجمالي المديونيات القائمة (ج.م)', القيمة: data.memberStatusCounts.totalDebtAmountEgp },
  ];

  if (isAdmin && data.adminFinancial) {
    const fin = data.adminFinancial;
    const revDeltaStr =
      fin.comparison.revenueChangePct !== null
        ? `${fin.comparison.revenueChangePct > 0 ? '+' : ''}${fin.comparison.revenueChangePct}%`
        : '—';
    const netDeltaStr =
      fin.comparison.netProfitChangePct !== null
        ? `${fin.comparison.netProfitChangePct > 0 ? '+' : ''}${fin.comparison.netProfitChangePct}%`
        : '—';
    summaryRows.push(
      { المؤشر: 'إيرادات الاشتراكات (ج.م)', القيمة: fin.periodSubscriptionRevenueEgp },
      { المؤشر: 'الإيرادات الإضافية (ج.م)', القيمة: fin.periodOtherIncomeEgp },
      { المؤشر: 'إجمالي الإيرادات خلال الفترة (ج.م)', القيمة: fin.periodRevenueEgp },
      { المؤشر: 'التغير في الإيرادات عن الفترة السابقة', القيمة: revDeltaStr },
      { المؤشر: 'المصروفات التشغيلية (ج.م)', القيمة: fin.periodExpensesEgp },
      { المؤشر: 'الرواتب والعمولات المصروفة (ج.م)', القيمة: fin.periodCoachPayoutsEgp },
      { المؤشر: 'إجمالي التدفقات الخارجة (ج.م)', القيمة: fin.periodTotalOutflowEgp },
      { المؤشر: 'صافي الربح / الخسارة (ج.م)', القيمة: fin.periodNetProfitEgp },
      { المؤشر: 'هامش الربح %', القيمة: `${fin.profitMarginPct}%` },
      { المؤشر: 'التغير في الصافي عن الفترة السابقة', القيمة: netDeltaStr },
      { المؤشر: 'متوسط إيراد العضو النشط (ج.م)', القيمة: fin.averageRevenuePerActiveMemberEgp },
      { المؤشر: 'إيرادات نقدي - كاش (ج.م)', القيمة: fin.periodCashEgp },
      { المؤشر: 'إيرادات فودافون كاش (ج.م)', القيمة: fin.periodVodafoneCashEgp },
      { المؤشر: 'إيرادات إنستا باي (ج.م)', القيمة: fin.periodInstapayEgp },
      { المؤشر: 'إيرادات بطاقة بنكية (ج.م)', القيمة: fin.periodCardEgp },
      { المؤشر: 'إجمالي الخصومات (ج.م)', القيمة: fin.periodDiscountsEgp },
      { المؤشر: 'المدفوعات الملغاة / Void (ج.م)', القيمة: fin.periodVoidedEgp }
    );
  } else if (!isAdmin && data.staffShiftSummary) {
    const sh = data.staffShiftSummary;
    summaryRows.push(
      { المؤشر: 'إجمالي تحصيلات ورديتي خلال الفترة (ج.م)', القيمة: sh.totalCollectedEgp },
      { المؤشر: 'عدد عمليات التحصيل في ورديتي', القيمة: sh.paymentsCount },
      { المؤشر: 'تحصيل نقدي / فودافون كاش (ج.م)', القيمة: `${sh.cashCollectedEgp} / ${sh.vodafoneCashCollectedEgp}` },
      { المؤشر: 'تحصيل إنستا باي / بطاقة (ج.م)', القيمة: `${sh.instapayCollectedEgp} / ${sh.cardCollectedEgp}` },
      { المؤشر: 'مصروفات ورديتي المعتمدة (ج.م)', القيمة: sh.ownExpensesCompletedEgp },
      { المؤشر: 'مصروفات ورديتي بانتظار الاعتماد', القيمة: sh.ownExpensesPendingCount },
      { المؤشر: 'عدد تقفيلات الخزينة المسجلة لي', القيمة: sh.closingsCount }
    );
  }
  addRtlSheet('الملخص العام', summaryRows);

  // 2. Subscriptions by Sport & Plan
  addRtlSheet(
    'الأنشطة والباقات',
    data.subscriptionsBySport.map((s) => {
      const row: Record<string, string | number> = {
        النشاط: s.sportName,
        'إجمالي الاشتراكات': s.totalCount,
        'الاشتراكات السارية': s.activeCount,
      };
      if (isAdmin && typeof s.revenueEgp === 'number') {
        row['الإيراد التقديري (ج.م)'] = s.revenueEgp;
      }
      return row;
    })
  );

  // 3. Coaches & Classes Workload
  addRtlSheet(
    'أعباء المدربين',
    data.coachWorkloads.map((c) => ({
      المدرب: c.coachName,
      'المتدربون المعيّنون': c.assignedTrainees,
      'الحصص الأسبوعية': c.weeklyClasses,
      'ساعات التدريب الأسبوعية': c.weeklyHours,
      'إجمالي المقاعد': c.totalCapacity,
      'المقاعد المحجوزة': c.totalBooked,
    }))
  );

  addRtlSheet(
    'إشغال الحصص',
    data.classOccupancies.map((cls) => ({
      الحصة: cls.title,
      النشاط: cls.sportName,
      المدرب: cls.coachName,
      اليوم: WEEKDAY_LABEL_MAP[cls.dayOfWeek] ?? '',
      الوقت: cls.startTime,
      القاعة: cls.room,
      المحجوز: cls.bookedCount,
      السعة: cls.capacity,
      'قائمة الانتظار': cls.waitlistCount,
      'نسبة الإشغال %': cls.occupancyPct,
    }))
  );

  // 4. Expiring Soon
  addRtlSheet(
    'قرب الانتهاء',
    data.expiringSoonList.map((item) => ({
      الاسم: item.member.fullName,
      الهاتف: item.member.phone,
      'تاريخ الانتهاء': item.member.subscriptionEndDate || '—',
      'الحصص المتبقية': item.member.remainingSessions,
      التنبيه: item.reason,
    }))
  );

  // 5. Debts
  addRtlSheet(
    'المديونيات',
    data.debtsList.map((m) => ({
      الاسم: m.fullName,
      الهاتف: m.phone,
      'المبلغ المتبقي (ج.م)': m.totalDebtEgp,
      'تاريخ انتهاء الاشتراك': m.subscriptionEndDate || '—',
    }))
  );

  // 6. At-risk members
  addRtlSheet(
    'المعرضون للانقطاع',
    data.atRiskList.map((item) => ({
      الاسم: item.member.fullName,
      الهاتف: item.member.phone,
      'عدد الأيام': item.daysAbsentOrExpired,
      السبب: item.reason,
    }))
  );

  // 6b. Attendance Trend & Peak Hours
  addRtlSheet(
    'اتجاه الحضور اليومي',
    data.attendanceAnalytics.dailyTrend.map((pt) => ({
      التاريخ: pt.periodKey,
      'تسجيلات الحضور': pt.totalCheckIns,
      'تسجيلات الانصراف': pt.totalCheckOuts,
      'إغلاق تلقائي': pt.autoClosedCount,
      'سجلات ملغاة': pt.voidedCount,
    }))
  );

  if (data.attendanceAnalytics.monthlyTrend.length > 0) {
    addRtlSheet(
      'ملخص الحضور الشهري',
      data.attendanceAnalytics.monthlyTrend.map((pt) => ({
        الشهر: pt.periodKey,
        'تسجيلات الحضور': pt.totalCheckIns,
        'تسجيلات الانصراف': pt.totalCheckOuts,
        'إغلاق تلقائي': pt.autoClosedCount,
        'سجلات ملغاة': pt.voidedCount,
      }))
    );
  }

  addRtlSheet(
    'ساعات الذروة للحضور',
    data.attendanceAnalytics.hourHeatMap.map((h) => ({
      الساعة: h.label,
      'عدد الزيارات': h.count,
      'نسبة من الذروة %': h.pctOfPeak,
    }))
  );

  // 7. Admin-only Daily/Monthly Financial Series & Category Breakdowns
  if (isAdmin && data.adminFinancial) {
    const fin = data.adminFinancial;
    addRtlSheet(
      'التدفق المالي اليومي',
      fin.dailySeries.map((d) => {
        const rev = d.revenueEgp ?? 0;
        const exp = d.expensesEgp ?? 0;
        const pay = d.coachPayoutsEgp ?? 0;
        return {
          التاريخ: d.periodKey,
          'الإيرادات (ج.م)': rev,
          'المصروفات (ج.م)': exp,
          'الرواتب (ج.م)': pay,
          'صافي اليوم (ج.م)': rev - exp - pay,
          'نقدي (ج.م)': d.cashEgp ?? 0,
          'فودافون كاش (ج.م)': d.vodafoneCashEgp ?? 0,
          'إنستا باي (ج.م)': d.instapayEgp ?? 0,
          'بطاقة (ج.م)': d.cardEgp ?? 0,
          'الخصومات (ج.م)': d.discountsEgp ?? 0,
          'الملغى Void (ج.م)': d.voidedEgp ?? 0,
        };
      })
    );

    if (fin.monthlySeries.length > 0) {
      addRtlSheet(
        'الملخص الشهري',
        fin.monthlySeries.map((m) => {
          const rev = m.revenueEgp ?? 0;
          const exp = m.expensesEgp ?? 0;
          const pay = m.coachPayoutsEgp ?? 0;
          return {
            الشهر: m.periodKey,
            'الإيرادات (ج.م)': rev,
            'المصروفات (ج.م)': exp,
            'الرواتب (ج.م)': pay,
            'الصافي (ج.م)': rev - exp - pay,
          };
        })
      );
    }

    addRtlSheet(
      'تصنيف المصروفات',
      fin.expensesByCategory.map((c) => ({
        البند: c.labelAr,
        'عدد العمليات': c.count,
        'المبلغ (ج.م)': c.amountEgp,
        'النسبة %': c.pct,
      }))
    );

    addRtlSheet(
      'الإيرادات الإضافية',
      fin.otherIncomeByCategory.map((c) => ({
        البند: c.labelAr,
        'عدد العمليات': c.count,
        'المبلغ (ج.م)': c.amountEgp,
        'النسبة %': c.pct,
      }))
    );
  } else if (!isAdmin && data.staffShiftSummary) {
    const sh = data.staffShiftSummary;
    addRtlSheet('ملخص ورديتي', [
      { البند: 'إجمالي التحصيلات (ج.م)', القيمة: sh.totalCollectedEgp },
      { البند: 'عدد عمليات التحصيل', القيمة: sh.paymentsCount },
      { البند: 'نقدي - كاش (ج.م)', القيمة: sh.cashCollectedEgp },
      { البند: 'فودافون كاش (ج.م)', القيمة: sh.vodafoneCashCollectedEgp },
      { البند: 'إنستا باي (ج.م)', القيمة: sh.instapayCollectedEgp },
      { البند: 'بطاقة بنكية (ج.م)', القيمة: sh.cardCollectedEgp },
      { البند: 'مصروفات ورديتي المعتمدة (ج.م)', القيمة: sh.ownExpensesCompletedEgp },
      { البند: 'مصروفات بانتظار اعتماد المدير', القيمة: sh.ownExpensesPendingCount },
      { البند: 'عدد تقفيلات الوردية', القيمة: sh.closingsCount },
      { البند: 'تاريخ آخر تقفيل', القيمة: sh.lastClosingDate || '—' },
      { البند: 'الدرج الفعلي بآخر تقفيل (ج.م)', القيمة: sh.lastClosingDrawerEgp },
      { البند: 'فارق آخر تقفيل (ج.م)', القيمة: sh.lastClosingVarianceEgp },
    ]);
  }

  const fileName = `LIFE_STYLE_GYM_Report_${data.startDate}_${data.endDate}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

/**
 * Prints / saves an Arabic RTL PDF report using an isolated hidden iframe (never window.open)
 * so Arabic Cairo font shaping renders cleanly across desktop and mobile browsers.
 */
export function exportReportsToPdf(
  data: ReportsDashboardData,
  gymName: string,
  isAdmin: boolean
): void {
  const fin = isAdmin ? data.adminFinancial : null;

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(gymName)} - تقرير الفترة ${escapeHtml(data.startDate)} إلى ${escapeHtml(data.endDate)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Cairo', system-ui, -apple-system, sans-serif;
      color: #111;
      background: #fff;
      margin: 0;
      padding: 20px;
      direction: rtl;
      font-size: 12px;
      line-height: 1.5;
    }
    .header {
      border-bottom: 3px solid #C9A84C;
      padding-bottom: 12px;
      margin-bottom: 18px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
    }
    .brand { font-size: 20px; font-weight: 800; color: #000; margin: 0; }
    .sub { color: #555; font-size: 11px; margin: 2px 0 0; }
    .meta { text-align: left; font-size: 11px; color: #444; }
    h2 {
      font-size: 14px;
      font-weight: 800;
      color: #000;
      border-right: 4px solid #C9A84C;
      padding-right: 8px;
      margin: 18px 0 10px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi {
      border: 1px solid #e4e4e7;
      border-radius: 8px;
      padding: 10px;
      background: #fafafa;
    }
    .kpi-label { font-size: 10px; color: #52525b; }
    .kpi-val { font-size: 17px; font-weight: 800; color: #000; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .kpi-val.gold { color: #9a7b24; }
    .kpi-val.red { color: #A52A2A; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11px;
    }
    th, td {
      border: 1px solid #e4e4e7;
      padding: 6px 8px;
      text-align: right;
    }
    th { background: #18181b; color: #fff; font-weight: 700; }
    tr:nth-child(even) td { background: #fafafa; }
    .num { font-variant-numeric: tabular-nums; }
    .footer {
      margin-top: 24px;
      padding-top: 10px;
      border-top: 1px solid #e4e4e7;
      font-size: 10px;
      color: #71717a;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      body { padding: 8px; }
      .page-break { page-break-before: always; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="brand">${escapeHtml(gymName)}</h1>
      <p class="sub">${isAdmin ? 'التقرير التشغيلي والمالي الشامل' : 'التقرير التشغيلي'}</p>
    </div>
    <div class="meta">
      <div>الفترة: <strong>${escapeHtml(data.startDate)}</strong> إلى <strong>${escapeHtml(data.endDate)}</strong></div>
      <div>صدر في: ${escapeHtml(data.generatedAtCairo)} (توقيت القاهرة)</div>
    </div>
  </div>

  <h2>ملخص الأداء التشغيلي</h2>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">الأعضاء النشطون</div><div class="kpi-val">${data.memberStatusCounts.active}</div></div>
    <div class="kpi"><div class="kpi-label">قاربوا على الانتهاء</div><div class="kpi-val gold">${data.memberStatusCounts.expiring}</div></div>
    <div class="kpi"><div class="kpi-label">اشتراكات جديدة / تجديد</div><div class="kpi-val">${data.periodTotals.newSubscriptions} / ${data.periodTotals.renewals}</div></div>
    <div class="kpi"><div class="kpi-label">إجمالي المديونيات القائمة</div><div class="kpi-val red">${escapeHtml(formatEGP(data.memberStatusCounts.totalDebtAmountEgp))}</div></div>
  </div>

  <h2>إحصائيات الحضور وساعات الذروة</h2>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">إجمالي الحضور (QR ${data.attendanceAnalytics.qrCheckIns} / يدوي ${data.attendanceAnalytics.manualCheckIns})</div><div class="kpi-val gold">${data.attendanceAnalytics.totalCheckIns}</div></div>
    <div class="kpi"><div class="kpi-label">متوسط زيارات العضو النشط</div><div class="kpi-val">${data.attendanceAnalytics.avgVisitsPerActiveMember}</div></div>
    <div class="kpi"><div class="kpi-label">ساعة الذروة / إغلاق تلقائي</div><div class="kpi-val">${data.attendanceAnalytics.peakHour !== null ? `${String(data.attendanceAnalytics.peakHour).padStart(2, '0')}:00 (${data.attendanceAnalytics.peakHourCount})` : '—'} / ${data.attendanceAnalytics.autoClosedCount}</div></div>
    <div class="kpi"><div class="kpi-label">معدل التغيب عن الحصص (No-Show)</div><div class="kpi-val red">${data.attendanceAnalytics.noShowRatePct !== null ? `${data.attendanceAnalytics.noShowRatePct}%` : '—'}</div></div>
  </div>

  ${
    fin
      ? `
  <h2>الملخص المالي الشامل (لمدير النظام فقط)</h2>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">إيرادات الفترة ${fin.comparison.revenueChangePct !== null ? `(${fin.comparison.revenueChangePct > 0 ? '+' : ''}${fin.comparison.revenueChangePct}%)` : ''}</div><div class="kpi-val gold">${escapeHtml(formatEGP(fin.periodRevenueEgp))}</div></div>
    <div class="kpi"><div class="kpi-label">المصروفات والرواتب</div><div class="kpi-val red">${escapeHtml(formatEGP(fin.periodTotalOutflowEgp))}</div></div>
    <div class="kpi"><div class="kpi-label">صافي الربح (${fin.profitMarginPct}%)</div><div class="kpi-val">${escapeHtml(formatEGP(fin.periodNetProfitEgp))}</div></div>
    <div class="kpi"><div class="kpi-label">متوسط إيراد العضو النشط</div><div class="kpi-val">${escapeHtml(formatEGP(fin.averageRevenuePerActiveMemberEgp))}</div></div>
  </div>
  <table>
    <thead><tr><th>إيرادات الاشتراكات</th><th>الإيرادات الإضافية</th><th>المصروفات التشغيلية</th><th>الرواتب والعمولات</th><th>الخصومات / Void</th></tr></thead>
    <tbody>
      <tr>
        <td class="num">${escapeHtml(formatEGP(fin.periodSubscriptionRevenueEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodOtherIncomeEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodExpensesEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodCoachPayoutsEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodDiscountsEgp))} / ${escapeHtml(formatEGP(fin.periodVoidedEgp))}</td>
      </tr>
    </tbody>
  </table>
  <table>
    <thead><tr><th>نقدي (كاش)</th><th>فودافون كاش</th><th>إنستا باي</th><th>بطاقة بنكية</th></tr></thead>
    <tbody>
      <tr>
        <td class="num">${escapeHtml(formatEGP(fin.periodCashEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodVodafoneCashEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodInstapayEgp))}</td>
        <td class="num">${escapeHtml(formatEGP(fin.periodCardEgp))}</td>
      </tr>
    </tbody>
  </table>
  ${
    fin.expensesByCategory.length > 0
      ? `<h3>توزيع المصروفات حسب البند</h3>
  <table>
    <thead><tr><th>البند</th><th>العمليات</th><th>المبلغ</th><th>النسبة</th></tr></thead>
    <tbody>
      ${fin.expensesByCategory
        .map(
          (c) =>
            `<tr><td>${escapeHtml(c.labelAr)}</td><td class="num">${c.count}</td><td class="num">${escapeHtml(formatEGP(c.amountEgp))}</td><td class="num">${c.pct}%</td></tr>`
        )
        .join('')}
    </tbody>
  </table>`
      : ''
  }`
      : !isAdmin && data.staffShiftSummary
        ? `
  <h2>ملخص تحصيل ومصروفات ورديتي</h2>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">تحصيلات ورديتي (${data.staffShiftSummary.paymentsCount} عملية)</div><div class="kpi-val gold">${escapeHtml(formatEGP(data.staffShiftSummary.totalCollectedEgp))}</div></div>
    <div class="kpi"><div class="kpi-label">نقدي / فودافون كاش</div><div class="kpi-val">${escapeHtml(formatEGP(data.staffShiftSummary.cashCollectedEgp))} / ${escapeHtml(formatEGP(data.staffShiftSummary.vodafoneCashCollectedEgp))}</div></div>
    <div class="kpi"><div class="kpi-label">مصروفات ورديتي المعتمدة</div><div class="kpi-val red">${escapeHtml(formatEGP(data.staffShiftSummary.ownExpensesCompletedEgp))}</div></div>
    <div class="kpi"><div class="kpi-label">تقفيلات الوردية (${data.staffShiftSummary.closingsCount})</div><div class="kpi-val">${escapeHtml(data.staffShiftSummary.lastClosingDate || 'لا يوجد')}</div></div>
  </div>`
        : ''
  }

  <h2>الاشتراكات حسب النشاط</h2>
  <table>
    <thead>
      <tr>
        <th>النشاط</th>
        <th>إجمالي الاشتراكات</th>
        <th>السارية</th>
        ${isAdmin ? '<th>الإيراد التقديري</th>' : ''}
      </tr>
    </thead>
    <tbody>
      ${
        data.subscriptionsBySport.length === 0
          ? `<tr><td colspan="${isAdmin ? 4 : 3}">لا توجد بيانات</td></tr>`
          : data.subscriptionsBySport
              .map(
                (s) => `<tr>
          <td>${escapeHtml(s.sportName)}</td>
          <td class="num">${s.totalCount}</td>
          <td class="num">${s.activeCount}</td>
          ${isAdmin ? `<td class="num">${escapeHtml(formatEGP(s.revenueEgp ?? 0))}</td>` : ''}
        </tr>`
              )
              .join('')
      }
    </tbody>
  </table>

  <h2>أعباء المدربين</h2>
  <table>
    <thead>
      <tr>
        <th>المدرب</th>
        <th>المتدربون المعيّنون</th>
        <th>الحصص الأسبوعية</th>
        <th>ساعات التدريب/أسبوع</th>
      </tr>
    </thead>
    <tbody>
      ${
        data.coachWorkloads.length === 0
          ? '<tr><td colspan="4">لا توجد بيانات</td></tr>'
          : data.coachWorkloads
              .map(
                (c) => `<tr>
          <td>${escapeHtml(c.coachName)}</td>
          <td class="num">${c.assignedTrainees}</td>
          <td class="num">${c.weeklyClasses}</td>
          <td class="num">${c.weeklyHours}</td>
        </tr>`
              )
              .join('')
      }
    </tbody>
  </table>

  <h2>أعضاء قاربت اشتراكاتهم على الانتهاء (${data.expiringSoonList.length})</h2>
  <table>
    <thead><tr><th>العضو</th><th>الهاتف</th><th>تاريخ الانتهاء</th><th>الحالة</th></tr></thead>
    <tbody>
      ${
        data.expiringSoonList.length === 0
          ? '<tr><td colspan="4">لا يوجد أعضاء قاربوا على الانتهاء</td></tr>'
          : data.expiringSoonList
              .slice(0, 30)
              .map(
                (item) => `<tr>
          <td>${escapeHtml(item.member.fullName)}</td>
          <td class="num" dir="ltr">${escapeHtml(item.member.phone)}</td>
          <td class="num">${escapeHtml(item.member.subscriptionEndDate || '—')}</td>
          <td>${escapeHtml(item.reason)}</td>
        </tr>`
              )
              .join('')
      }
    </tbody>
  </table>

  <h2>الأعضاء أصحاب المديونيات (${data.debtsList.length})</h2>
  <table>
    <thead><tr><th>العضو</th><th>الهاتف</th><th>المديونية المتبقية</th></tr></thead>
    <tbody>
      ${
        data.debtsList.length === 0
          ? '<tr><td colspan="3">لا توجد مديونيات قائمة</td></tr>'
          : data.debtsList
              .slice(0, 30)
              .map(
                (m) => `<tr>
          <td>${escapeHtml(m.fullName)}</td>
          <td class="num" dir="ltr">${escapeHtml(m.phone)}</td>
          <td class="num">${escapeHtml(formatEGP(m.totalDebtEgp))}</td>
        </tr>`
              )
              .join('')
      }
    </tbody>
  </table>

  <div class="footer">
    <span>${escapeHtml(gymName)} · نظام إدارة النادي الرياضي</span>
    <span>العملة: الجنيه المصري (EGP) · Africa/Cairo</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const docObj = iframe.contentWindow?.document;
  if (!docObj || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    throw new Error('تعذر تجهيز نافذة الطباعة وحفظ ملف PDF.');
  }

  docObj.open();
  docObj.write(html);
  docObj.close();

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };
}
