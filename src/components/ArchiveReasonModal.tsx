import React, { useState } from 'react';
import { Archive, Loader2, X } from 'lucide-react';

interface ArchiveReasonModalProps {
  title: string;
  targetName: string;
  description?: string;
  confirmLabel?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
}

export const ArchiveReasonModal: React.FC<ArchiveReasonModalProps> = ({
  title,
  targetName,
  description,
  confirmLabel = 'نقل لسلة المحذوفات',
  busy = false,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = reason.trim();
    if (clean.length < 3) {
      setError('يرجى كتابة سبب الأرشفة (3 أحرف على الأقل).');
      return;
    }
    setError(null);
    try {
      await onConfirm(clean);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ الأرشفة.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="archive-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#0b0b0d] p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#A52A2A]/15 border border-[#A52A2A]/35 flex items-center justify-center shrink-0">
              <Archive className="w-5 h-5 text-[#e05252]" />
            </div>
            <div className="min-w-0">
              <h2 id="archive-modal-title" className="text-base font-extrabold text-white">
                {title}
              </h2>
              <p className="text-xs text-[#C9A84C] truncate mt-0.5">{targetName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-lg border border-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-300 leading-relaxed bg-zinc-950 border border-zinc-800 rounded-xl p-3">
          {description ??
            'الحذف هنا ينقل السجل إلى سلة المحذوفات لمدة 30 يوماً قبل إتاحة الحذف النهائي. يمكنك استرجاعه في أي وقت، ولن تتأثر السجلات المالية أو التاريخية.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="archive-reason-input"
              className="block text-xs font-bold text-zinc-200 mb-1.5"
            >
              سبب الأرشفة <span className="text-[#e05252]">*</span>
            </label>
            <textarea
              id="archive-reason-input"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              maxLength={300}
              rows={3}
              required
              disabled={busy}
              placeholder="مثال: حساب مكرر / انتهاء تعامل العضو / إيقاف مؤقت للباقة..."
              className="w-full rounded-xl border border-zinc-800 bg-black px-3 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-[#C9A84C] resize-none"
            />
            <div className="flex justify-between items-center mt-1">
              <span className="text-[11px] text-zinc-500">سيُحفظ السبب في سجل التدقيق</span>
              <span className="text-[11px] text-zinc-500 tabular-nums">{reason.length}/300</span>
            </div>
          </div>

          {error && (
            <p className="text-xs text-[#e05252] bg-[#A52A2A]/15 border border-[#A52A2A]/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="min-h-[44px] px-4 rounded-xl border border-zinc-800 text-xs font-bold text-zinc-300 hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 rounded-xl bg-[#A52A2A] hover:bg-[#8d2222] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
              <span>{confirmLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
