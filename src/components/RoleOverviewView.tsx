import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, ShieldCheck, Sliders, Users } from 'lucide-react';
import { getAccountsSummary } from '../services/authService';
import {
  ROLE_DESCRIPTIONS_AR,
  ROLE_LABELS_AR,
  type AccountsSummary,
  type UserAccount,
} from '../types/auth';

export type Phase1Tab = 'overview' | 'users' | 'audit' | 'settings' | 'profile';

interface RoleOverviewViewProps {
  userProfile: UserAccount;
  gymName: string;
  onNavigate: (tab: Phase1Tab) => void;
  summaryVersion: number;
}

const ROLE_MATRIX: {
  role: string;
  scope: string;
  enforcedBy: string;
}[] = [
  {
    role: 'مدير النظام (Admin)',
    scope: 'صلاحية كاملة: إنشاء وتعطيل الحسابات، تعيين الأدوار، إعدادات النادي، سجل التدقيق، والتقارير.',
    enforcedBy: 'التحقق من /admins/{uid} + active == true',
  },
  {
    role: 'موظف الاستقبال (Staff)',
    scope: 'الوصول للمتدربين والمدربين والاشتراكات والمدفوعات والحضور. ممنوع من الأرباح والإعدادات وسجل التدقيق.',
    enforcedBy: 'قيد resource.data.role في قواعد Firestore',
  },
  {
    role: 'المدرب (Coach)',
    scope: 'الوصول للمتدربين المعيّنين له فقط (assignedCoachId) لخطط التمرين والملاحظات والتقدم.',
    enforcedBy: 'قيد assignedCoachId == request.auth.uid',
  },
  {
    role: 'المتدرب (Trainee)',
    scope: 'قراءة بياناته فقط، وتعديل صورته الشخصية وخيار لوحة المتصدرين وكلمة المرور (والحضور في المرحلة 4).',
    enforcedBy: 'قيد uid == request.auth.uid + affectedKeys().hasOnly',
  },
];

export const RoleOverviewView: React.FC<RoleOverviewViewProps> = ({
  userProfile,
  gymName,
  onNavigate,
  summaryVersion,
}) => {
  const isAdmin = userProfile.role === 'admin';
  const [summary, setSummary] = useState<AccountsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(isAdmin);

  const loadSummary = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingSummary(true);
    try {
      const data = await getAccountsSummary();
      setSummary(data);
    } catch {
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, summaryVersion]);

  return (
    <div className="space-y-8">
      {/* Welcome Banner */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-zinc-900">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#C9A84C]">
            {gymName} · المرحلة الأولى: المصادقة والصلاحيات وقواعد الأمان
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            مرحباً، {userProfile.fullName}
          </h1>
          <p className="text-sm text-zinc-400 max-w-2xl leading-relaxed">
            {ROLE_DESCRIPTIONS_AR[userProfile.role]}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {userProfile.role !== 'trainee' && (
            <button
              type="button"
              onClick={() => onNavigate('users')}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Users className="w-4 h-4" />
              <span>
                {isAdmin
                  ? 'إدارة الحسابات'
                  : userProfile.role === 'staff'
                    ? 'عرض الأعضاء والمدربين'
                    : 'متدربوك المعيّنون'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="min-h-[44px] px-4 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-white font-semibold text-sm hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>ملفي الشخصي</span>
          </button>
        </div>
      </div>

      {/* Admin Real KPI Row (1 Firestore read via summary/accounts!) */}
      {isAdmin && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-zinc-300">ملخص الحسابات الفعلي</h2>
            <span className="text-xs text-zinc-500">يُقرأ من مستند ملخص واحد لتقليل استهلاك Firestore</span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'إجمالي الحسابات', value: summary?.totalUsers ?? 0, accent: 'text-white' },
              { label: 'المتدربون النشطون', value: summary?.activeTrainees ?? 0, accent: 'text-[#C9A84C]' },
              {
                label: 'المدربون والموظفون',
                value: (summary?.activeCoaches ?? 0) + (summary?.activeStaff ?? 0),
                accent: 'text-white',
              },
              { label: 'الحسابات المعطّلة', value: summary?.disabledUsers ?? 0, accent: 'text-[#e05252]' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-5 space-y-2"
              >
                <p className="text-xs text-zinc-400">{stat.label}</p>
                {loadingSummary ? (
                  <div className="h-8 w-16 rounded bg-zinc-900 animate-pulse" />
                ) : (
                  <p className={`text-3xl font-extrabold tabular-nums ${stat.accent}`}>
                    {stat.value}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Role Security Matrix (Verifiable in Phase 1) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-zinc-300">مصفوفة الصلاحيات المطبّقة في قواعد الأمان</h2>
          <span className="text-xs text-[#C9A84C]">دورك الحالي: {ROLE_LABELS_AR[userProfile.role]}</span>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] divide-y divide-zinc-900">
          {ROLE_MATRIX.map((row) => (
            <div
              key={row.role}
              className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-2"
            >
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-white">{row.role}</p>
                <p className="text-xs text-zinc-400 leading-relaxed">{row.scope}</p>
              </div>
              <span className="text-xs font-mono-num text-zinc-500 lg:text-left shrink-0">
                {row.enforcedBy}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Admin Quick Navigation */}
      {isAdmin && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="text-right rounded-xl border border-zinc-900 bg-[#0b0b0d] p-5 hover:border-[#C9A84C]/50 transition-colors flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <ShieldCheck className="w-4 h-4 text-[#C9A84C]" />
                <span>سجل التدقيق غير القابل للتعديل</span>
              </div>
              <p className="text-xs text-zinc-400">
                متابعة كل عملية إنشاء حساب أو تعديل صلاحية أو تعطيل أو تغيير كلمة مرور.
              </p>
            </div>
            <ArrowLeft className="w-4 h-4 text-zinc-500 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="text-right rounded-xl border border-zinc-900 bg-[#0b0b0d] p-5 hover:border-[#C9A84C]/50 transition-colors flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Sliders className="w-4 h-4 text-[#C9A84C]" />
                <span>إعدادات النادي (القاهرة · ج.م)</span>
              </div>
              <p className="text-xs text-zinc-400">
                تحديث اسم النادي، رقم الاستقبال، العنوان، ومواعيد العمل الرسمية.
              </p>
            </div>
            <ArrowLeft className="w-4 h-4 text-zinc-500 shrink-0" />
          </button>
        </section>
      )}
    </div>
  );
};
