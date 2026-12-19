import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types/auth';
import {
  RECYCLE_BIN_RETENTION_DAYS,
  anonymizeAccountOrMember,
  checkPermanentDeleteDependencies,
  permanentlyDeleteFromRecycleBin,
  type DependencyCheckResult,
  type RecycleBinItem,
} from '../services/recycleBinService';

interface PermanentDeleteModalProps {
  actor: UserAccount;
  item: RecycleBinItem;
  onClose: () => void;
  onDeleted: (message: string) => void;
  onAnonymized: (message: string) => void;
}

export const PermanentDeleteModal: React.FC<PermanentDeleteModalProps> = ({
  actor,
  item,
  onClose,
  onDeleted,
  onAnonymized,
}) => {
  const [checking, setChecking] = useState(true);
  const [depResult, setDepResult] = useState<DependencyCheckResult | null>(null);
  const [typedName, setTypedName] = useState('');
  const [reason, setReason] = useState('');
  const [overrideRetention, setOverrideRetention] = useState(false);
  const [busyMode, setBusyMode] = useState<'delete' | 'anonymize' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canAnonymize =
    (item.entityType === 'users' || item.entityType === 'members') &&
    item.raw?.anonymized !== true;
  const isAlreadyAnonymized = item.raw?.anonymized === true;

  useEffect(() => {
    let active = true;
    setChecking(true);
    setError(null);
    checkPermanentDeleteDependencies(actor, item)
      .then((res) => {
        if (active) setDepResult(res);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'تعذر فحص التبعيات المرتبطة بالسجل.');
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [actor, item]);

  const nameMatches = typedName.trim() === item.title.trim();
  const reasonValid = reason.trim().length >= 3;
  const retentionOk = item.eligibleForPermanentDelete || overrideRetention;
  const canPermanentDelete =
    !checking &&
    depResult !== null &&
    !depResult.blocked &&
    nameMatches &&
    reasonValid &&
    retentionOk &&
    !busyMode;

  const canExecuteAnonymize =
    canAnonymize && nameMatches && reasonValid && !busyMode && !checking;

  const handlePermanentDelete = async () => {
    if (!canPermanentDelete) return;
    setBusyMode('delete');
    setError(null);
    try {
      await permanentlyDeleteFromRecycleBin(
        actor,
        item,
        typedName,
        reason,
        overrideRetention
      );
      onDeleted(`تم الحذف النهائي لـ «${item.title}» وتوثيق العملية في سجل التدقيق.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ الحذف النهائي.');
    } finally {
      setBusyMode(null);
    }
  };

  const handleAnonymize = async () => {
    if (!canExecuteAnonymize) return;
    setBusyMode('anonymize');
    setError(null);
    try {
      await anonymizeAccountOrMember(actor, item, typedName, reason);
      onAnonymized(
        `تم إخفاء البيانات الشخصية لـ «${item.title}» مع الحفاظ على الدفاتر المالية والتاريخية.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إخفاء البيانات الشخصية.');
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="perm-delete-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#A52A2A]/50 bg-[#0b0b0d] p-5 shadow-2xl space-y-4 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#A52A2A]/20 border border-[#A52A2A]/45 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5 text-[#e05252]" />
            </div>
            <div className="min-w-0">
              <h2 id="perm-delete-title" className="text-base font-extrabold text-white">
                الحذف النهائي / إخفاء الهوية
              </h2>
              <p className="text-xs text-[#C9A84C] truncate mt-0.5">
                {item.title} · {item.entityLabelAr}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyMode)}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-lg border border-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dependency check status */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 space-y-2">
          <p className="text-xs font-bold text-zinc-200">فحص التبعيات والدفاتر المرتبطة</p>
          {checking ? (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#C9A84C]" />
              <span>جارٍ فحص المدفوعات والاشتراكات والحضور وسجل التدقيق...</span>
            </div>
          ) : depResult?.blocked ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2 text-xs text-[#e05252] font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  الحذف النهائي معطّل حفاظاً على سلامة الدفاتر، لوجود السجلات التالية:
                </span>
              </div>
              <ul className="space-y-1.5 pr-5 list-disc text-xs text-zinc-300">
                {depResult.blockers.map((b) => (
                  <li key={b.key}>
                    <strong className="text-white">{b.labelAr}:</strong> {b.detailAr}
                  </li>
                ))}
              </ul>
              {canAnonymize && (
                <p className="text-[11px] text-[#C9A84C] leading-relaxed pt-1 border-t border-zinc-800">
                  البديل الآمن: استخدم <strong>«إخفاء البيانات الشخصية (Anonymize)»</strong> لمسح الاسم والهاتف والصورة والملاحظات مع إبقاء كل الأرقام المالية والتاريخية سليمة.
                </p>
              )}
            </div>
          ) : depResult ? (
            <div className="flex items-center gap-2 text-xs text-emerald-400 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>لا توجد أي تبعيات مالية أو تاريخية تمنع الحذف النهائي.</span>
            </div>
          ) : null}
        </div>

        {/* Retention override (only if < 30 days and no blockers) */}
        {!item.eligibleForPermanentDelete && depResult && !depResult.blocked && (
          <label className="flex items-start gap-2.5 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 p-3 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={overrideRetention}
              onChange={(e) => setOverrideRetention(e.target.checked)}
              disabled={Boolean(busyMode)}
              className="mt-0.5 accent-[#C9A84C]"
            />
            <span>
              لم تمر مهلة الـ {RECYCLE_BIN_RETENTION_DAYS} يوماً بعد (متبقي {item.daysRemaining} يوم).
              أوافق على تجاوز المهلة وتنفيذ الحذف النهائي الآن.
            </span>
          </label>
        )}

        {/* Exact name confirmation + mandatory reason */}
        <div className="space-y-3">
          <div>
            <label
              htmlFor="perm-confirm-name"
              className="block text-xs font-bold text-zinc-200 mb-1.5"
            >
              اكتب الاسم مطابقاً للتأكيد:{' '}
              <span className="text-[#C9A84C] select-all">{item.title}</span>
            </label>
            <input
              id="perm-confirm-name"
              type="text"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              disabled={Boolean(busyMode)}
              placeholder={item.title}
              className="w-full min-h-[44px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-[#C9A84C]"
            />
          </div>

          <div>
            <label
              htmlFor="perm-delete-reason"
              className="block text-xs font-bold text-zinc-200 mb-1.5"
            >
              سبب الإجراء (إلزامي) <span className="text-[#e05252]">*</span>
            </label>
            <textarea
              id="perm-delete-reason"
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={Boolean(busyMode)}
              placeholder="مثال: سجل تجريبي خالٍ من الحركات / طلب صاحب البيانات إخفاء الهوية..."
              className="w-full rounded-xl border border-zinc-800 bg-black px-3 py-2 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-[#C9A84C] resize-none"
            />
          </div>
        </div>

        {/* Spark Plan notice for Auth accounts */}
        {(item.entityType === 'users' || item.entityType === 'members') && (
          <p className="text-[11px] text-zinc-400 leading-relaxed bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2">
            ملاحظة خطة Spark: تم إيقاف الدخول نهائياً داخل التطبيق والقواعد ومسح فهرس الدخول (loginIndex).
            لو احتجت حذف بريد الدخول نفسه من Firebase Authentication، يتم ذلك يدوياً من لوحة تحكم Firebase → Authentication.
          </p>
        )}

        {isAlreadyAnonymized && (
          <p className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
            تم إخفاء البيانات الشخصية لهذا السجل مسبقاً.
          </p>
        )}

        {error && (
          <p className="text-xs text-[#e05252] bg-[#A52A2A]/15 border border-[#A52A2A]/35 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-900">
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyMode)}
            className="min-h-[44px] px-4 rounded-xl border border-zinc-800 text-xs font-bold text-zinc-300 hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
          >
            إلغاء
          </button>

          {canAnonymize && (
            <button
              type="button"
              disabled={!canExecuteAnonymize}
              onClick={() => void handleAnonymize()}
              className="min-h-[44px] px-4 rounded-xl border border-[#C9A84C]/60 bg-[#C9A84C]/15 hover:bg-[#C9A84C]/25 text-[#C9A84C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {busyMode === 'anonymize' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UserX className="w-4 h-4" />
              )}
              <span>إخفاء البيانات الشخصية</span>
            </button>
          )}

          <button
            type="button"
            disabled={!canPermanentDelete}
            onClick={() => void handlePermanentDelete()}
            className="min-h-[44px] px-4 rounded-xl bg-[#A52A2A] hover:bg-[#8d2222] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busyMode === 'delete' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Trash2 className="w-4 h-4" />
            )}
            <span>حذف نهائي</span>
          </button>
        </div>
      </div>
    </div>
  );
};
