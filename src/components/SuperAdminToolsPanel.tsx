import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  Crown,
  Loader2,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { isSuperAdminUser } from '../config/permissions';
import type { AccountsSummary, UserAccount } from '../types/auth';
import type { Phase1Tab } from './RoleOverviewView';

interface SuperAdminToolsPanelProps {
  currentUser: UserAccount;
  onNavigate?: (tab: Phase1Tab) => void;
}

export const SuperAdminToolsPanel: React.FC<SuperAdminToolsPanelProps> = ({
  currentUser,
  onNavigate,
}) => {
  const [summary, setSummary] = useState<AccountsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getDoc(doc(db, 'summary', 'accounts'))
      .then((snap) => {
        if (active && snap.exists()) {
          setSummary(snap.data() as AccountsSummary);
        }
      })
      .catch(() => {
        // Non-fatal: summary badge simply stays hidden
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!isSuperAdminUser(currentUser)) return null;

  const activeAdmins = summary?.activeAdmins ?? 0;
  const activeSuperAdmins = summary?.activeSuperAdmins ?? 0;
  const singleSuperAdmin = !loading && summary !== null && activeSuperAdmins <= 1;

  return (
    <section className="rounded-xl border border-[#C9A84C]/35 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-900 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/35 flex items-center justify-center shrink-0">
            <Crown className="w-4 h-4 text-[#C9A84C]" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#C9A84C]">
              8. لوحة مدير النظام (Super Admin)
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              متابعة حسابات مديري النظام والوصول السريع لأدوات الحذف النهائي وإخفاء الهوية والتدقيق.
            </p>
          </div>
        </div>
      </div>

      {/* Admin Counts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-zinc-800 bg-black p-3.5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-zinc-400">إجمالي المديرين النشطين</p>
            <p className="text-xl font-extrabold text-white tabular-nums mt-0.5">
              {loading ? <Loader2 className="w-4 h-4 animate-spin text-zinc-500 mt-1" /> : activeAdmins}
            </p>
          </div>
          <Users className="w-5 h-5 text-zinc-500 shrink-0" />
        </div>

        <div className="rounded-xl border border-[#C9A84C]/30 bg-black p-3.5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-zinc-400">مديرو النظام (Super Admin)</p>
            <p className="text-xl font-extrabold text-[#C9A84C] tabular-nums mt-0.5">
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#C9A84C] mt-1" />
              ) : (
                activeSuperAdmins
              )}
            </p>
          </div>
          <Crown className="w-5 h-5 text-[#C9A84C] shrink-0" />
        </div>
      </div>

      {singleSuperAdmin && (
        <div className="rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 p-3 flex items-start gap-2.5 text-xs text-zinc-200 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-[#C9A84C] shrink-0 mt-0.5" />
          <span>
            يوجد حالياً حساب <strong>مدير نظام واحد فقط</strong>. يُنصح بتعيين حساب احتياطي ثانٍ بصلاحية مدير النظام لضمان عدم فقدان صلاحيات الإدارة الحساسة.
          </span>
        </div>
      )}

      {/* Quick Shortcuts */}
      {onNavigate && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('users')}
            className="min-h-[44px] px-3.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:border-[#C9A84C]/60 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Users className="w-4 h-4 text-[#C9A84C]" />
            <span>إدارة الحسابات</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('recycleBin')}
            className="min-h-[44px] px-3.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:border-[#A52A2A]/60 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Trash2 className="w-4 h-4 text-[#e05252]" />
            <span>سلة المحذوفات</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="min-h-[44px] px-3.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:border-[#C9A84C]/60 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-[#C9A84C]" />
            <span>سجل التدقيق</span>
          </button>
        </div>
      )}

      {/* Spark Plan Safeguards Summary */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 space-y-1.5 text-xs text-zinc-400 leading-relaxed">
        <p className="font-bold text-zinc-200">ضمانات التشغيل على خطة Firebase Spark:</p>
        <ul className="list-disc pr-5 space-y-1">
          <li>جميع صلاحيات الموظفين والأدوار محمية داخل قواعد Firestore مباشرةً بدون Cloud Functions.</li>
          <li>الحذف النهائي وإخفاء الهوية محصوران بحساب مدير النظام من داخل سلة المحذوفات فقط بعد فحص التبعيات.</li>
          <li>سجل التدقيق غير قابل للتعديل أو الحذف ويوثّق كل تغيير في الصلاحيات والأرشفة والاسترجاع والحذف.</li>
          <li>إزالة بريد الدخول نفسه من Firebase Authentication تتم يدوياً من لوحة تحكم Firebase عند الحاجة.</li>
        </ul>
      </div>
    </section>
  );
};
