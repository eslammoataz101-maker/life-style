import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Banknote,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Coins,
  Edit3,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import {
  generateOrRefreshPayrollRunAdminOnly,
  loadPayrollWorkspaceAdminOnly,
  markPayrollItemPaidAdminOnly,
  recordDeliveredClass,
  recordEmployeeAdvance,
  syncAttendanceDeliveredClassesForMonthAdminOnly,
  updatePayrollItemAdjustmentAdminOnly,
  upsertEmployeeCompensationAdminOnly,
  voidDeliveredClass,
  voidEmployeeAdvance,
  voidPayrollItemAdminOnly,
  type EmployeePayrollCandidate,
  type LoadedPayrollWorkspace,
} from '../services/payrollService';
import { getCurrentCairoMonthKey } from '../services/financeService';
import type { SystemSettings, UserAccount } from '../types/auth';
import {
  COACH_SALARY_TYPE_LABELS_AR,
  COACH_SALARY_UNIT_AR,
  COACH_VALIDATION_LIMITS,
  PAYMENT_METHOD_LABELS_AR,
  type CoachSalaryType,
  type DeliveredClassRecord,
  type EmployeeAdvance,
  type PaymentMethod,
  type PayrollItem,
} from '../types/gym';
import { printPayrollStatement } from '../utils/financeExport';
import { formatEGP, getCairoTodayKey, parseLocalizedInt } from '../utils/validation';
import { FinanceVoidModal } from './FinanceModals';

interface FinancePayrollTabProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
  onSuccessToast: (msg: string) => void;
}

type PayrollInnerTab = 'sheet' | 'configs' | 'advances' | 'classes';

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'vodafone_cash', 'instapay', 'card'];
const SALARY_TYPES: CoachSalaryType[] = [
  'fixed',
  'commission_per_member',
  'commission_per_session',
  'mixed',
];

function useEscapeDismiss(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active, onClose]);
}

export const FinancePayrollTab: React.FC<FinancePayrollTabProps> = ({
  currentUser,
  settings,
  onSuccessToast,
}) => {
  const isAdmin = currentUser.role === 'admin';

  const [monthKey, setMonthKey] = useState<string>(() => getCurrentCairoMonthKey());
  const [innerTab, setInnerTab] = useState<PayrollInnerTab>('sheet');
  const [workspace, setWorkspace] = useState<LoadedPayrollWorkspace | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [roleFilter, setRoleFilter] = useState<'all' | 'coach' | 'staff'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'paid' | 'voided'>('all');

  // Busy actions
  const [generatingRun, setGeneratingRun] = useState(false);
  const [syncingAttendanceClasses, setSyncingAttendanceClasses] = useState(false);

  // Modals state
  const [editingCompEmp, setEditingCompEmp] = useState<EmployeePayrollCandidate | null>(null);
  const [adjustingItem, setAdjustingItem] = useState<PayrollItem | null>(null);
  const [payingItem, setPayingItem] = useState<PayrollItem | null>(null);
  const [advanceModalOpen, setAdvanceModalOpen] = useState(false);
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<
    | { type: 'payroll_item'; item: PayrollItem }
    | { type: 'advance'; advance: EmployeeAdvance }
    | { type: 'delivered_class'; record: DeliveredClassRecord }
    | null
  >(null);

  const loadWorkspace = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const data = await loadPayrollWorkspaceAdminOnly(currentUser, monthKey);
      setWorkspace(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الرواتب والسلف.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, currentUser, monthKey]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const stats = useMemo(() => {
    const items = workspace?.items ?? [];
    const activeItems = items.filter((i) => i.status !== 'voided');
    const totalNetEgp = activeItems.reduce((s, i) => s + i.netAmountEgp, 0);
    const totalPaidEgp = activeItems
      .filter((i) => i.status === 'paid')
      .reduce((s, i) => s + i.netAmountEgp, 0);
    const unpaidEgp = Math.max(0, totalNetEgp - totalPaidEgp);
    const activeAdvancesRemainingEgp = (workspace?.advances ?? [])
      .filter((a) => a.status === 'active')
      .reduce((s, a) => s + a.remainingEgp, 0);
    const deliveredSessionsTotal = (workspace?.deliveredClasses ?? [])
      .filter((d) => d.status === 'completed')
      .reduce((s, d) => s + d.sessionsCount, 0);
    return {
      totalNetEgp,
      totalPaidEgp,
      unpaidEgp,
      activeAdvancesRemainingEgp,
      deliveredSessionsTotal,
    };
  }, [workspace]);

  const filteredItems = useMemo(() => {
    if (!workspace) return [];
    return workspace.items.filter((it) => {
      if (roleFilter !== 'all' && it.employeeRole !== roleFilter) return false;
      if (statusFilter !== 'all' && it.status !== statusFilter) return false;
      return true;
    });
  }, [workspace, roleFilter, statusFilter]);

  const handleGenerateOrRefresh = async () => {
    if (!workspace || generatingRun) return;
    setGeneratingRun(true);
    setError(null);
    try {
      const { generatedCount, queuedOffline } = await generateOrRefreshPayrollRunAdminOnly(
        currentUser,
        workspace
      );
      onSuccessToast(
        queuedOffline
          ? `تم حفظ مسير شهر ${monthKey} محلياً وسيُزامن عند الاتصال.`
          : `تم تحديث مسير شهر ${monthKey} بنجاح (${generatedCount} بنود محدثة).`
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر توليد مسير الرواتب.');
    } finally {
      setGeneratingRun(false);
    }
  };

  const handleSyncAttendanceClasses = async () => {
    if (syncingAttendanceClasses) return;
    setSyncingAttendanceClasses(true);
    setError(null);
    try {
      const res = await syncAttendanceDeliveredClassesForMonthAdminOnly(currentUser, monthKey);
      onSuccessToast(
        res.syncedCount > 0
          ? `تمت مزامنة ${res.syncedCount} حصة منفّذة من حضور المدربين والحصص المجدولة لشهر ${monthKey}.`
          : `لا توجد حصص جديدة للمزامنة (فحص ${res.checkedShiftsCount} وردية حضور؛ ${res.skippedExistingCount} مسجلة مسبقاً).`
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر مزامنة الحصص من الحضور.');
    } finally {
      setSyncingAttendanceClasses(false);
    }
  };

  const handleConfirmVoid = async (reason: string) => {
    if (!voidTarget || !workspace) return;
    if (voidTarget.type === 'payroll_item') {
      if (!workspace.run) throw new Error('مستند المسير غير متوفر.');
      await voidPayrollItemAdminOnly(
        currentUser,
        voidTarget.item,
        workspace.run,
        workspace.items,
        workspace.advances,
        reason
      );
      onSuccessToast(`تم إلغاء بند راتب ${voidTarget.item.employeeName} بنجاح.`);
    } else if (voidTarget.type === 'advance') {
      await voidEmployeeAdvance(currentUser, voidTarget.advance, reason);
      onSuccessToast(`تم إلغاء سلفة ${voidTarget.advance.employeeName} بنجاح.`);
    } else if (voidTarget.type === 'delivered_class') {
      await voidDeliveredClass(currentUser, voidTarget.record, reason);
      onSuccessToast(`تم إلغاء سجل الحصة (${voidTarget.record.classTitle}).`);
    }
    await loadWorkspace();
  };

  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-red-400" />
        <h3 className="mt-3 text-base font-extrabold text-white">صلاحية مقصورة على مدير النظام</h3>
        <p className="mt-1 text-xs text-zinc-400">
          عرض وصرف رواتب المدربين والموظفين والسلف متاح لمدير النظام فقط.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#C9A84C]/25 bg-[#0b0b0d] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Banknote className="h-5 w-5 text-[#C9A84C] shrink-0" />
            <h2 className="text-base font-extrabold text-white">
              رواتب وعمولات المدربين والموظفين — <span dir="ltr">{monthKey}</span>
            </h2>
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            إدارة الأنظمة (ثابت، عمولة عضو/حصة، مختلط)، مسير الرواتب الشهري، السلف والخصم التلقائي، والحصص المنفّذة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            aria-label="اختر الشهر"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-xs font-bold text-white focus:border-[#C9A84C] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleGenerateOrRefresh()}
            disabled={loading || generatingRun || !workspace}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50 cursor-pointer"
          >
            {generatingRun ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <span>{workspace?.run ? 'تحديث المسير' : 'توليد المسير الشهري'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="rounded-lg border border-red-400/30 px-2.5 py-1 font-bold hover:bg-red-500/20 cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">صافي المسير الشهري</p>
          <p className="mt-1 text-2xl font-black text-white tabular-nums">
            {formatEGP(stats.totalNetEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {workspace?.items.filter((i) => i.status !== 'voided').length ?? 0} مستفيد نشط
          </p>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">المنصرف فعلياً</p>
          <p className="mt-1 text-2xl font-black text-emerald-400 tabular-nums">
            {formatEGP(stats.totalPaidEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            متبقي للصرف: {formatEGP(stats.unpaidEgp)}
          </p>
        </div>

        <div className="rounded-xl border border-[#C9A84C]/25 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">رصيد السلف القائمة</p>
          <p className="mt-1 text-2xl font-black text-[#C9A84C] tabular-nums">
            {formatEGP(stats.activeAdvancesRemainingEgp)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">تُخصم تلقائياً عند الصرف</p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4">
          <p className="text-xs font-semibold text-zinc-400">الحصص المنفّذة ({monthKey})</p>
          <p className="mt-1 text-2xl font-black text-white tabular-nums">
            {stats.deliveredSessionsTotal}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">مرتبط بالحضور + تعديلات يدوية</p>
        </div>
      </div>

      {/* Inner Segmented Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'sheet', label: 'مسير الرواتب الشهري', icon: ClipboardList },
            { id: 'configs', label: 'أنظمة الرواتب (مدربون وموظفون)', icon: Settings2 },
            { id: 'advances', label: 'السلف والخصم التلقائي', icon: Coins },
            { id: 'classes', label: 'سجل الحصص المنفّذة', icon: CalendarDays },
          ] as { id: PayrollInnerTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = innerTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setInnerTab(tab.id)}
              className={`inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-bold transition cursor-pointer ${
                active
                  ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                  : 'border-zinc-900 bg-[#0b0b0d] text-zinc-400 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading && !workspace ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-zinc-900 bg-[#0b0b0d] py-16 text-sm text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
          <span>جاري تحميل بيانات الرواتب...</span>
        </div>
      ) : workspace ? (
        <>
          {/* ================================================================= */}
          {/* 1. MONTHLY PAYROLL SHEET                                          */}
          {/* ================================================================= */}
          {innerTab === 'sheet' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value as 'all' | 'coach' | 'staff')}
                    className="min-h-[38px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-bold text-white"
                  >
                    <option value="all">الكل (مدربون وموظفون)</option>
                    <option value="coach">المدربون فقط</option>
                    <option value="staff">موظفو الاستقبال فقط</option>
                  </select>

                  <select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as 'all' | 'draft' | 'paid' | 'voided')
                    }
                    className="min-h-[38px] rounded-lg border border-zinc-800 bg-black px-3 text-xs font-bold text-white"
                  >
                    <option value="all">كل الحالات</option>
                    <option value="draft">مسودة</option>
                    <option value="paid">مدفوع</option>
                    <option value="voided">ملغي</option>
                  </select>
                </div>

                {workspace.run && (
                  <span className="text-xs text-zinc-400">
                    حالة المسير:{' '}
                    <strong
                      className={
                        workspace.run.status === 'finalized'
                          ? 'text-emerald-400'
                          : 'text-[#C9A84C]'
                      }
                    >
                      {workspace.run.status === 'finalized' ? 'مكتمل الصرف' : 'قيد المراجعة / الصرف'}
                    </strong>
                  </span>
                )}
              </div>

              {filteredItems.length === 0 ? (
                <div className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-3">
                  <Users className="mx-auto h-9 w-9 text-zinc-600" />
                  <p className="text-sm font-bold text-zinc-300">
                    لا توجد بنود في مسير شهر <span dir="ltr">{monthKey}</span> بعد.
                  </p>
                  <p className="text-xs text-zinc-500">
                    تأكد من تحديد أنظمة الرواتب من تبويب «أنظمة الرواتب»، ثم اضغط «توليد المسير الشهري».
                  </p>
                </div>
              ) : (
                <>
                  {/* Mobile / Tablet Cards (< lg) */}
                  <div className="space-y-3 lg:hidden">
                    {filteredItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-extrabold text-white truncate">
                                {item.employeeName}
                              </p>
                              <span className="rounded bg-zinc-900 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                                {item.employeeRole === 'coach' ? 'مدرب' : 'استقبال'}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              {COACH_SALARY_TYPE_LABELS_AR[item.salaryType]}
                            </p>
                          </div>

                          <PayrollStatusBadge status={item.status} />
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs rounded-lg bg-black/70 p-3">
                          <div>
                            <span className="text-zinc-500">الأساسي: </span>
                            <span className="font-bold text-white tabular-nums">
                              {formatEGP(item.baseAmountEgp)}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500">العمولة: </span>
                            <span className="font-bold text-zinc-200 tabular-nums">
                              {formatEGP(item.commissionTotalEgp)} ({item.commissionUnits}×
                              {item.commissionRateEgp})
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500">حوافز / خصم: </span>
                            <span className="font-bold tabular-nums">
                              <span className="text-emerald-400">+{item.bonusEgp}</span> /{' '}
                              <span className="text-red-400">-{item.deductionEgp}</span>
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500">قسط سلفة: </span>
                            <span className="font-bold text-amber-300 tabular-nums">
                              -{formatEGP(item.advanceDeductionEgp)}
                            </span>
                          </div>
                        </div>

                        {item.adjustmentReason && (
                          <p className="text-[11px] text-zinc-400">
                            سبب التعديل: {item.adjustmentReason}
                          </p>
                        )}
                        {item.status === 'voided' && item.voidReason && (
                          <p className="text-[11px] text-red-300">
                            سبب الإلغاء: {item.voidReason}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-900 pt-2.5">
                          <div>
                            <span className="text-[11px] text-zinc-500 block">الصافي</span>
                            <span
                              className={`text-lg font-black tabular-nums ${
                                item.status === 'voided'
                                  ? 'text-zinc-500 line-through'
                                  : 'text-[#C9A84C]'
                              }`}
                            >
                              {formatEGP(item.netAmountEgp)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.status === 'draft' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setAdjustingItem(item)}
                                  className="min-h-[36px] rounded-lg border border-zinc-800 px-2.5 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  تعديل
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPayingItem(item)}
                                  className="min-h-[36px] rounded-lg bg-[#C9A84C] px-3 text-xs font-extrabold text-black hover:bg-[#d8b95c] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Banknote className="h-3.5 w-3.5" />
                                  صرف
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => printPayrollStatement(item, settings)}
                              className="min-h-[36px] rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2.5 text-xs font-bold text-[#C9A84C] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              كشف
                            </button>
                            {item.status !== 'voided' && (
                              <button
                                type="button"
                                onClick={() => setVoidTarget({ type: 'payroll_item', item })}
                                className="min-h-[36px] rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-xs font-bold text-red-300 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                إلغاء
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Table (>= lg) */}
                  <div className="hidden lg:block rounded-2xl border border-zinc-900 bg-[#0b0b0d] overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead>
                        <tr className="border-b border-zinc-900 text-zinc-400">
                          <th className="py-3 px-4 font-bold">الاسم والوظيفة</th>
                          <th className="py-3 px-3 font-bold">النظام</th>
                          <th className="py-3 px-3 font-bold">الأساسي</th>
                          <th className="py-3 px-3 font-bold">العمولة</th>
                          <th className="py-3 px-3 font-bold">حوافز / خصم</th>
                          <th className="py-3 px-3 font-bold">خصم السلفة</th>
                          <th className="py-3 px-3 font-bold">الصافي</th>
                          <th className="py-3 px-3 font-bold">الحالة</th>
                          <th className="py-3 px-4 font-bold text-left">إجراءات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-900">
                        {filteredItems.map((item) => (
                          <tr key={item.id} className="hover:bg-zinc-950/70">
                            <td className="py-3 px-4">
                              <div className="font-extrabold text-white">{item.employeeName}</div>
                              <div className="text-[11px] text-zinc-500">
                                {item.employeeRole === 'coach' ? 'مدرب' : 'موظف استقبال'}
                                {item.receiptNumber ? ` · ${item.receiptNumber}` : ''}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-zinc-300">
                              {COACH_SALARY_TYPE_LABELS_AR[item.salaryType]}
                            </td>
                            <td className="py-3 px-3 font-bold text-white tabular-nums">
                              {formatEGP(item.baseAmountEgp)}
                            </td>
                            <td className="py-3 px-3 tabular-nums">
                              <div className="font-bold text-zinc-200">
                                {formatEGP(item.commissionTotalEgp)}
                              </div>
                              {(item.commissionUnits > 0 || item.commissionRateEgp > 0) && (
                                <div className="text-[11px] text-zinc-500">
                                  {item.commissionUnits} × {formatEGP(item.commissionRateEgp)}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 tabular-nums">
                              <div>
                                <span className="text-emerald-400">+{item.bonusEgp}</span> /{' '}
                                <span className="text-red-400">-{item.deductionEgp}</span>
                              </div>
                              {item.adjustmentReason && (
                                <div
                                  className="text-[10px] text-zinc-500 max-w-[140px] truncate"
                                  title={item.adjustmentReason}
                                >
                                  {item.adjustmentReason}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 font-bold text-amber-300 tabular-nums">
                              -{formatEGP(item.advanceDeductionEgp)}
                            </td>
                            <td
                              className={`py-3 px-3 font-black tabular-nums ${
                                item.status === 'voided'
                                  ? 'text-zinc-500 line-through'
                                  : 'text-[#C9A84C]'
                              }`}
                            >
                              {formatEGP(item.netAmountEgp)}
                            </td>
                            <td className="py-3 px-3">
                              <PayrollStatusBadge status={item.status} />
                              {item.paidDate && item.status === 'paid' && (
                                <div className="mt-0.5 text-[10px] text-zinc-500" dir="ltr">
                                  {item.paidDate}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-end gap-1.5">
                                {item.status === 'draft' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setAdjustingItem(item)}
                                      className="min-h-[34px] rounded-lg border border-zinc-800 px-2.5 font-bold text-zinc-200 hover:border-[#C9A84C] cursor-pointer"
                                      title="تعديل الحافز أو الخصم أو الوحدات"
                                    >
                                      تعديل
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPayingItem(item)}
                                      className="min-h-[34px] rounded-lg bg-[#C9A84C] px-2.5 font-extrabold text-black hover:bg-[#d8b95c] cursor-pointer"
                                    >
                                      صرف
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => printPayrollStatement(item, settings)}
                                  className="min-h-[34px] rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2.5 font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 cursor-pointer"
                                  title="طباعة كشف الراتب"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                </button>
                                {item.status !== 'voided' && (
                                  <button
                                    type="button"
                                    onClick={() => setVoidTarget({ type: 'payroll_item', item })}
                                    className="min-h-[34px] rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 font-bold text-red-300 hover:bg-red-500/20 cursor-pointer"
                                    title="عكس / إلغاء البند"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================= */}
          {/* 2. SALARY CONFIGURATIONS (COACHES + STAFF)                        */}
          {/* ================================================================= */}
          {innerTab === 'configs' && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {workspace.employees.length === 0 ? (
                <div className="md:col-span-2 xl:col-span-3 rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center text-xs text-zinc-500">
                  لا يوجد مدربون أو موظفو استقبال مسجلون حالياً.
                </div>
              ) : (
                workspace.employees.map((emp) => {
                  const c = emp.compensation;
                  return (
                    <div
                      key={emp.uid}
                      className="flex flex-col justify-between rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-extrabold text-white">
                              {emp.fullName}
                            </p>
                            <p className="text-xs text-zinc-400">
                              {emp.role === 'coach' ? 'مدرب' : 'موظف استقبال'} ·{' '}
                              <span dir="ltr">{emp.phone || '—'}</span>
                            </p>
                          </div>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                              emp.active
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {emp.active ? 'نشط' : 'معطل'}
                          </span>
                        </div>

                        <div className="rounded-xl bg-black/70 p-3 text-xs space-y-1">
                          {c ? (
                            <>
                              <div className="flex items-center justify-between">
                                <span className="text-zinc-400">النظام:</span>
                                <span className="font-bold text-white">
                                  {COACH_SALARY_TYPE_LABELS_AR[c.salaryType]}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-zinc-400">القيمة:</span>
                                <span className="font-extrabold text-[#C9A84C] tabular-nums">
                                  {c.salaryType === 'mixed'
                                    ? `${formatEGP(c.baseSalaryEgp ?? 0)} + ${formatEGP(c.amountEgp)}/${
                                        c.commissionBasis === 'member' ? 'متدرب' : 'حصة'
                                      }`
                                    : `${formatEGP(c.amountEgp)} / ${COACH_SALARY_UNIT_AR[c.salaryType]}`}
                                </span>
                              </div>
                            </>
                          ) : (
                            <p className="text-zinc-500">لم يتم تحديد نظام الراتب بعد.</p>
                          )}
                        </div>

                        {emp.role === 'coach' && (
                          <div className="grid grid-cols-2 gap-2 text-[11px]">
                            <div className="rounded-lg border border-zinc-900 bg-black/40 px-2.5 py-2">
                              <span className="text-zinc-500 block">متدربون نشطون</span>
                              <span className="font-bold text-white tabular-nums">
                                {emp.activeAssignedMembersCount}
                              </span>
                            </div>
                            <div className="rounded-lg border border-zinc-900 bg-black/40 px-2.5 py-2">
                              <span className="text-zinc-500 block">حصص منفّذة ({monthKey})</span>
                              <span className="font-bold text-white tabular-nums">
                                {emp.deliveredSessionsCount}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setEditingCompEmp(emp)}
                        className="min-h-[40px] w-full rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20 cursor-pointer"
                      >
                        {c ? 'تعديل نظام الراتب' : 'تحديد نظام الراتب'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* ================================================================= */}
          {/* 3. ADVANCES (سلف) & AUTOMATIC DEDUCTIONS                          */}
          {/* ================================================================= */}
          {innerTab === 'advances' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4">
                <div>
                  <h3 className="text-sm font-extrabold text-white">سلف الموظفين والمدربين</h3>
                  <p className="text-xs text-zinc-400">
                    تُخصم الأقساط الشهرية للسلف النشطة تلقائياً من مسير الرواتب عند الصرف.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAdvanceModalOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 text-xs font-extrabold text-black hover:bg-[#d8b95c] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  تسجيل سلفة جديدة
                </button>
              </div>

              {workspace.advances.length === 0 ? (
                <div className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center text-xs text-zinc-500">
                  لا توجد سلف مسجلة حتى الآن.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {workspace.advances.map((adv) => (
                    <div
                      key={adv.id}
                      className="flex flex-col gap-3 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-white">
                            {adv.employeeName}
                          </span>
                          <span className="rounded bg-zinc-900 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                            {adv.employeeRole === 'coach' ? 'مدرب' : 'استقبال'}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              adv.status === 'active'
                                ? 'bg-amber-500/15 text-amber-300'
                                : adv.status === 'settled'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-red-500/15 text-red-300'
                            }`}
                          >
                            {adv.status === 'active'
                              ? 'سارية'
                              : adv.status === 'settled'
                                ? 'مسددة بالكامل'
                                : 'ملغاة'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 tabular-nums">
                          تاريخ الصرف: <span dir="ltr">{adv.advanceDate}</span> ·{' '}
                          {PAYMENT_METHOD_LABELS_AR[adv.method]} · قسط شهري:{' '}
                          <strong className="text-zinc-200">
                            {formatEGP(adv.monthlyDeductionEgp)}
                          </strong>
                        </p>
                        {adv.notes && <p className="text-[11px] text-zinc-500">{adv.notes}</p>}
                        {adv.status === 'voided' && adv.voidReason && (
                          <p className="text-[11px] text-red-300">سبب الإلغاء: {adv.voidReason}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <div className="text-left">
                          <span className="block text-[11px] text-zinc-500">
                            الإجمالي: {formatEGP(adv.amountEgp)}
                          </span>
                          <span className="text-sm font-black text-[#C9A84C] tabular-nums">
                            المتبقي: {formatEGP(adv.remainingEgp)}
                          </span>
                        </div>
                        {adv.status === 'active' && adv.remainingEgp === adv.amountEgp && (
                          <button
                            type="button"
                            onClick={() => setVoidTarget({ type: 'advance', advance: adv })}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20 cursor-pointer"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            إلغاء
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================================================================= */}
          {/* 4. DELIVERED CLASSES LOG (MANUAL + PHASE 4 ATTENDANCE HOOK)       */}
          {/* ================================================================= */}
          {innerTab === 'classes' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4">
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    سجل الحصص المنفّذة لشهر <span dir="ltr">{monthKey}</span>
                  </h3>
                  <p className="text-xs text-zinc-400">
                    تُغذّى عمولات الحصص تلقائياً من حضور المدربين الفعلي وتنفيذ حصصهم المجدولة، مع خيار التعديل اليدوي بسبب موثق.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSyncAttendanceClasses()}
                    disabled={syncingAttendanceClasses}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 text-xs font-extrabold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    {syncingAttendanceClasses ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    مزامنة حصص الحضور
                  </button>
                  <button
                    type="button"
                    onClick={() => setClassModalOpen(true)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3.5 text-xs font-extrabold text-black hover:bg-[#d8b95c] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    تعديل يدوي (مع السبب)
                  </button>
                </div>
              </div>

              {workspace.deliveredClasses.length === 0 ? (
                <div className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center text-xs text-zinc-500">
                  لا توجد حصص منفّذة مسجلة خلال شهر <span dir="ltr">{monthKey}</span>.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {workspace.deliveredClasses.map((dc) => (
                    <div
                      key={dc.id}
                      className="flex flex-col gap-2 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-white">{dc.coachName}</span>
                          <span className="text-xs font-bold text-[#C9A84C]">— {dc.classTitle}</span>
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              dc.source === 'attendance'
                                ? 'bg-sky-500/15 text-sky-300'
                                : 'bg-zinc-800 text-zinc-300'
                            }`}
                          >
                            {dc.source === 'attendance' ? 'من الحضور' : 'تسجيل يدوي'}
                          </span>
                          {dc.status === 'voided' && (
                            <span className="rounded bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-300">
                              ملغاة
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400">
                          التاريخ: <span dir="ltr">{dc.sessionDate}</span> · مسجل بواسطة:{' '}
                          {dc.createdByName}
                        </p>
                        {dc.notes && <p className="text-[11px] text-zinc-500">{dc.notes}</p>}
                        {dc.status === 'voided' && dc.voidReason && (
                          <p className="text-[11px] text-red-300">سبب الإلغاء: {dc.voidReason}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`text-sm font-black tabular-nums ${
                            dc.status === 'voided' ? 'text-zinc-500 line-through' : 'text-white'
                          }`}
                        >
                          {dc.sessionsCount} حصة
                        </span>
                        {dc.status === 'completed' && (
                          <button
                            type="button"
                            onClick={() => setVoidTarget({ type: 'delivered_class', record: dc })}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20 cursor-pointer"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            إلغاء
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      ) : null}

      {/* ================================================================= */}
      {/* MODALS                                                            */}
      {/* ================================================================= */}
      {editingCompEmp && (
        <CompensationModal
          actor={currentUser}
          employee={editingCompEmp}
          onClose={() => setEditingCompEmp(null)}
          onSaved={(msg) => {
            setEditingCompEmp(null);
            onSuccessToast(msg);
            void loadWorkspace();
          }}
        />
      )}

      {adjustingItem && workspace?.run && (
        <AdjustmentModal
          actor={currentUser}
          item={adjustingItem}
          workspace={workspace}
          onClose={() => setAdjustingItem(null)}
          onSaved={(msg) => {
            setAdjustingItem(null);
            onSuccessToast(msg);
            void loadWorkspace();
          }}
        />
      )}

      {payingItem && workspace?.run && (
        <PayPayrollItemModal
          actor={currentUser}
          item={payingItem}
          workspace={workspace}
          onClose={() => setPayingItem(null)}
          onPaid={(msg) => {
            setPayingItem(null);
            onSuccessToast(msg);
            void loadWorkspace();
          }}
        />
      )}

      {advanceModalOpen && workspace && (
        <RecordAdvanceModal
          actor={currentUser}
          employees={workspace.employees}
          onClose={() => setAdvanceModalOpen(false)}
          onSaved={(msg) => {
            setAdvanceModalOpen(false);
            onSuccessToast(msg);
            void loadWorkspace();
          }}
        />
      )}

      {classModalOpen && workspace && (
        <RecordDeliveredClassModal
          actor={currentUser}
          coaches={workspace.employees.filter((e) => e.role === 'coach')}
          onClose={() => setClassModalOpen(false)}
          onSaved={(msg) => {
            setClassModalOpen(false);
            onSuccessToast(msg);
            void loadWorkspace();
          }}
        />
      )}

      <FinanceVoidModal
        open={Boolean(voidTarget)}
        title={
          voidTarget?.type === 'payroll_item'
            ? 'إلغاء / عكس بند راتب'
            : voidTarget?.type === 'advance'
              ? 'إلغاء سلفة موظف'
              : 'إلغاء سجل حصة منفّذة'
        }
        subtitle={
          voidTarget?.type === 'payroll_item'
            ? `${voidTarget.item.employeeName} — شهر ${voidTarget.item.monthKey}`
            : voidTarget?.type === 'advance'
              ? `${voidTarget.advance.employeeName} — ${voidTarget.advance.advanceDate}`
              : voidTarget?.type === 'delivered_class'
                ? `${voidTarget.record.coachName} — ${voidTarget.record.classTitle}`
                : ''
        }
        amountLabel={
          voidTarget?.type === 'payroll_item'
            ? formatEGP(voidTarget.item.netAmountEgp)
            : voidTarget?.type === 'advance'
              ? formatEGP(voidTarget.advance.amountEgp)
              : undefined
        }
        onClose={() => setVoidTarget(null)}
        onConfirm={handleConfirmVoid}
      />
    </div>
  );
};

// ============================================================================
// Helper Badge
// ============================================================================
const PayrollStatusBadge: React.FC<{ status: PayrollItem['status'] }> = ({ status }) => {
  if (status === 'paid') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        مدفوع
      </span>
    );
  }
  if (status === 'voided') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2 py-0.5 text-[11px] font-bold text-red-300">
        ملغي
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[#C9A84C]/15 px-2 py-0.5 text-[11px] font-bold text-[#C9A84C]">
      مسودة
    </span>
  );
};

// ============================================================================
// Modal 1: Configure Compensation (Coach & Staff)
// ============================================================================
const CompensationModal: React.FC<{
  actor: UserAccount;
  employee: EmployeePayrollCandidate;
  onClose: () => void;
  onSaved: (msg: string) => void;
}> = ({ actor, employee, onClose, onSaved }) => {
  const [salaryType, setSalaryType] = useState<CoachSalaryType>(
    employee.compensation?.salaryType ?? 'fixed'
  );
  const [baseSalaryInput, setBaseSalaryInput] = useState<string>(
    employee.compensation?.baseSalaryEgp ? String(employee.compensation.baseSalaryEgp) : '0'
  );
  const [commissionBasis, setCommissionBasis] = useState<'member' | 'session'>(
    employee.compensation?.commissionBasis ?? 'session'
  );
  const [amountInput, setAmountInput] = useState<string>(
    employee.compensation ? String(employee.compensation.amountEgp) : '0'
  );
  const [notes, setNotes] = useState<string>(employee.compensation?.notes ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeDismiss(true, () => {
    if (!submitting) onClose();
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const amountEgp = parseLocalizedInt(amountInput);
    const baseSalaryEgp = salaryType === 'mixed' ? parseLocalizedInt(baseSalaryInput) : 0;

    if (Number.isNaN(amountEgp) || amountEgp < 0) {
      setError('يرجى إدخال قيمة صحيحة (عدد صحيح بالجنيه المصري).');
      return;
    }
    if (salaryType === 'mixed' && (Number.isNaN(baseSalaryEgp) || baseSalaryEgp < 0)) {
      setError('يرجى إدخال قيمة صحيحة للراتب الأساسي الشهري.');
      return;
    }

    setSubmitting(true);
    try {
      const { queuedOffline } = await upsertEmployeeCompensationAdminOnly(actor, {
        employeeUid: employee.uid,
        employeeName: employee.fullName,
        employeeRole: employee.role,
        salaryType,
        amountEgp,
        baseSalaryEgp,
        commissionBasis,
        notes,
      });
      onSaved(
        queuedOffline
          ? `تم حفظ نظام راتب ${employee.fullName} محلياً وسيُزامن لاحقاً.`
          : `تم تحديث نظام راتب ${employee.fullName} بنجاح.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ نظام الراتب.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-6">
        <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-900 px-5 py-4">
            <h3 className="text-sm font-extrabold text-white truncate">
              نظام الراتب: {employee.fullName}
            </h3>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">نوع الاحتساب</label>
              <select
                value={salaryType}
                onChange={(e) => setSalaryType(e.target.value as CoachSalaryType)}
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {SALARY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {COACH_SALARY_TYPE_LABELS_AR[t]}
                  </option>
                ))}
              </select>
            </div>

            {salaryType === 'mixed' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    الراتب الأساسي الشهري (ج.م)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={baseSalaryInput}
                    onChange={(e) => setBaseSalaryInput(e.target.value)}
                    required
                    className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    أساس احتساب العمولة
                  </label>
                  <select
                    value={commissionBasis}
                    onChange={(e) => setCommissionBasis(e.target.value as 'member' | 'session')}
                    className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    <option value="session">لكل حصة منفّذة</option>
                    <option value="member">لكل متدرب نشط</option>
                  </select>
                </div>
              </>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                {salaryType === 'mixed'
                  ? `قيمة العمولة (${commissionBasis === 'member' ? 'ج.م / متدرب' : 'ج.م / حصة'})`
                  : `القيمة (ج.م — ${COACH_SALARY_UNIT_AR[salaryType]})`}
              </label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-white text-left tabular-nums focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">ملاحظات (اختياري)</label>
              <input
                type="text"
                maxLength={COACH_VALIDATION_LIMITS.compensationNotesMax}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] rounded-xl border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ الحفظ...' : 'حفظ النظام'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Modal 2: Edit Draft Payroll Item Adjustments (with Mandatory Reason)
// ============================================================================
const AdjustmentModal: React.FC<{
  actor: UserAccount;
  item: PayrollItem;
  workspace: LoadedPayrollWorkspace;
  onClose: () => void;
  onSaved: (msg: string) => void;
}> = ({ actor, item, workspace, onClose, onSaved }) => {
  const [commissionUnitsInput, setCommissionUnitsInput] = useState(String(item.commissionUnits));
  const [bonusInput, setBonusInput] = useState(String(item.bonusEgp));
  const [deductionInput, setDeductionInput] = useState(String(item.deductionEgp));
  const [advanceDeductionInput, setAdvanceDeductionInput] = useState(
    String(item.advanceDeductionEgp)
  );
  const [reason, setReason] = useState(item.adjustmentReason || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeDismiss(true, () => {
    if (!submitting) onClose();
  });

  const maxAdvanceRemaining = useMemo(
    () =>
      workspace.advances
        .filter((a) => a.employeeUid === item.employeeUid && a.status === 'active')
        .reduce((s, a) => s + a.remainingEgp, 0),
    [workspace.advances, item.employeeUid]
  );

  const units = Math.max(0, parseLocalizedInt(commissionUnitsInput) || 0);
  const bonus = Math.max(0, parseLocalizedInt(bonusInput) || 0);
  const deduction = Math.max(0, parseLocalizedInt(deductionInput) || 0);
  const advDed = Math.max(0, parseLocalizedInt(advanceDeductionInput) || 0);
  const commTotal = units * item.commissionRateEgp;
  const previewNet = item.baseAmountEgp + commTotal + bonus - deduction - advDed;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !workspace.run) return;
    setError(null);
    setSubmitting(true);
    try {
      const { queuedOffline } = await updatePayrollItemAdjustmentAdminOnly(
        actor,
        item,
        workspace.run,
        workspace.items,
        maxAdvanceRemaining,
        {
          commissionUnits: units,
          bonusEgp: bonus,
          deductionEgp: deduction,
          advanceDeductionEgp: advDed,
          adjustmentReason: reason,
        }
      );
      onSaved(
        queuedOffline
          ? `تم حفظ تعديل راتب ${item.employeeName} محلياً.`
          : `تم تحديث بنود راتب ${item.employeeName} (الصافي ${formatEGP(previewNet)}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-6">
        <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-900 px-5 py-4">
            <h3 className="text-sm font-extrabold text-white truncate">
              تعديل راتب: {item.employeeName}
            </h3>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">
                {error}
              </div>
            )}

            {item.salaryType !== 'fixed' && (
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                  عدد الوحدات ({item.commissionBasis === 'member' ? 'متدربون' : 'حصص'}) ×{' '}
                  {formatEGP(item.commissionRateEgp)}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={commissionUnitsInput}
                  onChange={(e) => setCommissionUnitsInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-white text-left tabular-nums"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">حافز / مكافأة (ج.م)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={bonusInput}
                  onChange={(e) => setBonusInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-emerald-300 text-left tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">خصم إداري (ج.م)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={deductionInput}
                  onChange={(e) => setDeductionInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-red-300 text-left tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                خصم سلفة هذا الشهر (الرصيد المتبقي: {formatEGP(maxAdvanceRemaining)})
              </label>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={advanceDeductionInput}
                onChange={(e) => setAdvanceDeductionInput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-amber-300 text-left tabular-nums"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                سبب التعديل {(bonus > 0 || deduction > 0) ? '*' : '(اختياري)'}
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required={bonus > 0 || deduction > 0}
                minLength={bonus > 0 || deduction > 0 ? 3 : 0}
                maxLength={300}
                placeholder="مثال: مكافأة التزام / خصم تأخير..."
                className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="rounded-xl border border-[#C9A84C]/30 bg-[#C9A84C]/10 p-3 flex items-center justify-between">
              <span className="text-xs font-bold text-[#C9A84C]">الصافي بعد التعديل</span>
              <span className={`text-lg font-black tabular-nums ${previewNet < 0 ? 'text-red-400' : 'text-white'}`}>
                {formatEGP(previewNet)}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] rounded-xl border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || previewNet < 0}
                className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Modal 3: Mark Payroll Item Paid
// ============================================================================
const PayPayrollItemModal: React.FC<{
  actor: UserAccount;
  item: PayrollItem;
  workspace: LoadedPayrollWorkspace;
  onClose: () => void;
  onPaid: (msg: string) => void;
}> = ({ actor, item, workspace, onClose, onPaid }) => {
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paidDate, setPaidDate] = useState<string>(() => getCairoTodayKey());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeDismiss(true, () => {
    if (!submitting) onClose();
  });

  const handleConfirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !workspace.run) return;
    setError(null);
    setSubmitting(true);
    try {
      const { receiptNumber, queuedOffline } = await markPayrollItemPaidAdminOnly(
        actor,
        item,
        workspace.run,
        workspace.items,
        workspace.advances,
        { paymentMethod, paidDate }
      );
      onPaid(
        queuedOffline
          ? `تم صرف راتب ${item.employeeName} محلياً وسيُزامن لاحقاً.`
          : `تم صرف ${formatEGP(item.netAmountEgp)} للموظف/المدرب ${item.employeeName} (سند ${receiptNumber}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر اعتماد صرف الراتب.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-6">
        <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-900 px-5 py-4">
            <h3 className="text-sm font-extrabold text-white">
              اعتماد صرف راتب: {item.employeeName}
            </h3>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleConfirmPay} className="space-y-4 p-5">
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">
                {error}
              </div>
            )}

            <div className="rounded-xl border border-[#C9A84C]/30 bg-[#C9A84C]/10 p-4 text-center space-y-1">
              <p className="text-xs font-bold text-[#C9A84C]">الصافي النهائي للصرف ({item.monthKey})</p>
              <p className="text-2xl font-black text-white tabular-nums">
                {formatEGP(item.netAmountEgp)}
              </p>
              {item.advanceDeductionEgp > 0 && (
                <p className="text-[11px] text-zinc-300">
                  يشمل خصم سلفة تلقائي بقيمة {formatEGP(item.advanceDeductionEgp)}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">طريقة الصرف</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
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
                  value={paidDate}
                  onChange={(e) => setPaidDate(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] rounded-xl border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ الاعتماد...' : 'تأكيد الصرف وإصدار السند'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Modal 4: Record Advance (سلفة)
// ============================================================================
const RecordAdvanceModal: React.FC<{
  actor: UserAccount;
  employees: EmployeePayrollCandidate[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}> = ({ actor, employees, onClose, onSaved }) => {
  const [employeeUid, setEmployeeUid] = useState(employees[0]?.uid ?? '');
  const [amountInput, setAmountInput] = useState('');
  const [monthlyInput, setMonthlyInput] = useState('');
  const [advanceDate, setAdvanceDate] = useState(() => getCairoTodayKey());
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeDismiss(true, () => {
    if (!submitting) onClose();
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    const emp = employees.find((x) => x.uid === employeeUid);
    if (!emp) {
      setError('يرجى اختيار الموظف أو المدرب.');
      return;
    }
    const amountEgp = parseLocalizedInt(amountInput);
    const monthlyDeductionEgp = parseLocalizedInt(monthlyInput);
    if (Number.isNaN(amountEgp) || amountEgp <= 0) {
      setError('يرجى إدخال قيمة السلفة كعدد صحيح أكبر من صفر.');
      return;
    }
    if (Number.isNaN(monthlyDeductionEgp) || monthlyDeductionEgp <= 0 || monthlyDeductionEgp > amountEgp) {
      setError('قيمة القسط الشهري يجب أن تكون بين 1 ج.م وإجمالي السلفة.');
      return;
    }

    setSubmitting(true);
    try {
      const { queuedOffline } = await recordEmployeeAdvance(actor, {
        employeeUid: emp.uid,
        employeeName: emp.fullName,
        employeeRole: emp.role,
        amountEgp,
        monthlyDeductionEgp,
        advanceDate,
        method,
        notes,
      });
      onSaved(
        queuedOffline
          ? `تم تسجيل السلفة محلياً لـ ${emp.fullName}.`
          : `تم تسجيل سلفة بقيمة ${formatEGP(amountEgp)} لـ ${emp.fullName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل السلفة.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-6">
        <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-900 px-5 py-4">
            <h3 className="text-sm font-extrabold text-white">تسجيل سلفة جديدة</h3>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">المستفيد</label>
              <select
                value={employeeUid}
                onChange={(e) => setEmployeeUid(e.target.value)}
                required
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
              >
                {employees.map((e) => (
                  <option key={e.uid} value={e.uid}>
                    {e.fullName} ({e.role === 'coach' ? 'مدرب' : 'استقبال'})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">قيمة السلفة (ج.م)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-white text-left tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">القسط الشهري (ج.م)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={monthlyInput}
                  onChange={(e) => setMonthlyInput(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-[#C9A84C] text-left tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">طريقة الصرف</label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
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
                  value={advanceDate}
                  onChange={(e) => setAdvanceDate(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">ملاحظات (اختياري)</label>
              <input
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] rounded-xl border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ التسجيل...' : 'حفظ السلفة'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Modal 5: Log Delivered Class (Manual / Phase 4 Attendance Hook)
// ============================================================================
const RecordDeliveredClassModal: React.FC<{
  actor: UserAccount;
  coaches: EmployeePayrollCandidate[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}> = ({ actor, coaches, onClose, onSaved }) => {
  const [coachId, setCoachId] = useState(coaches[0]?.uid ?? '');
  const [classTitle, setClassTitle] = useState('');
  const [sessionDate, setSessionDate] = useState(() => getCairoTodayKey());
  const [sessionsCountInput, setSessionsCountInput] = useState('1');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeDismiss(true, () => {
    if (!submitting) onClose();
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const coach = coaches.find((c) => c.uid === coachId);
    if (!coach) {
      setError('يرجى اختيار المدرب.');
      return;
    }
    const count = parseLocalizedInt(sessionsCountInput);
    if (Number.isNaN(count) || count < 1 || count > 50) {
      setError('عدد الحصص يجب أن يكون بين 1 و 50.');
      return;
    }
    if (notes.trim().length < 3) {
      setError('يرجى كتابة سبب واضح للتعديل اليدوي (3 أحرف على الأقل).');
      return;
    }

    setSubmitting(true);
    try {
      const { queuedOffline } = await recordDeliveredClass(actor, {
        coachId: coach.uid,
        coachName: coach.fullName,
        classTitle,
        sessionDate,
        sessionsCount: count,
        source: 'manual',
        notes,
      });
      onSaved(
        queuedOffline
          ? `تم حفظ تسجيل ${count} حصة للمدرب ${coach.fullName} محلياً.`
          : `تم تسجيل تعديل يدوي (${count} حصة) للمدرب ${coach.fullName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الحصة المنفّذة.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center py-6">
        <div className="w-full max-w-md rounded-2xl border border-[#C9A84C]/35 bg-[#0b0b0d] overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-900 px-5 py-4">
            <h3 className="text-sm font-extrabold text-white">تعديل يدوي على الحصص المنفّذة</h3>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-200">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">المدرب</label>
              <select
                value={coachId}
                onChange={(e) => setCoachId(e.target.value)}
                required
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
              >
                {coaches.map((c) => (
                  <option key={c.uid} value={c.uid}>
                    {c.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">اسم الحصة / الجلسة *</label>
              <input
                type="text"
                value={classTitle}
                onChange={(e) => setClassTitle(e.target.value)}
                required
                minLength={2}
                maxLength={100}
                placeholder="مثال: كروس فيت مسائي / حصة تعويضية"
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">التاريخ</label>
                <input
                  type="date"
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-zinc-300">عدد الحصص</label>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={sessionsCountInput}
                  onChange={(e) => setSessionsCountInput(e.target.value)}
                  required
                  className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm font-bold text-white text-left tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                سبب التعديل اليدوي <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: حصة إضافية بدل مدرب غائب أو نسيان تسجيل الدخول..."
                className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-900">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] rounded-xl border border-zinc-800 px-4 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting || notes.trim().length < 3 || classTitle.trim().length < 2}
                className="min-h-[42px] rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'جارٍ التسجيل...' : 'حفظ التعديل اليدوي'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
