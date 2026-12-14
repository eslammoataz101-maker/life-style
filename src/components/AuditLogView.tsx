import React, { useCallback, useEffect, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import { AlertCircle, RefreshCw, Shield } from 'lucide-react';
import { listAuditLogsPaginated } from '../services/authService';
import {
  AUDIT_ACTION_LABELS_AR,
  ROLE_LABELS_AR,
  type AuditLogEntry,
} from '../types/auth';
import { formatCairoDateTime, translateFirebaseAuthError } from '../utils/validation';

export const AuditLogView: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (reset) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await listAuditLogsPaginated({
          pageSize: 25,
          cursor: reset ? null : nextCursor,
        });
        setLogs((prev) => (reset ? res.items : [...prev, ...res.items]));
        setCursor(res.lastDoc);
        setHasMore(res.hasMore);
      } catch (err) {
        setError(translateFirebaseAuthError(err).message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadLogs(true);
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">سجل التدقيق والأمان</h1>
          <p className="text-sm text-zinc-400">
            سجل غير قابل للتعديل أو الحذف لكل إجراء حساس داخل النظام (بتوقيت القاهرة).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLogs(true)}
          className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white inline-flex items-center gap-2 text-sm font-semibold self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-sm text-red-200">
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
        {loading ? (
          <div className="divide-y divide-zinc-900">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="p-4 space-y-2 animate-pulse">
                <div className="h-4 w-48 rounded bg-zinc-900" />
                <div className="h-3 w-72 rounded bg-zinc-900" />
              </div>
            ))}
          </div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Shield className="w-9 h-9 text-zinc-700 mx-auto" />
            <p className="text-sm font-bold text-white">لا توجد سجلات بعد</p>
            <p className="text-xs text-zinc-400">سيتم تسجيل جميع العمليات الحساسة هنا تلقائياً.</p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-zinc-900">
              {logs.map((entry) => (
                <div
                  key={entry.id}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 hover:bg-zinc-900/30 transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-white">
                        {AUDIT_ACTION_LABELS_AR[entry.action] ?? entry.action}
                      </span>
                      {entry.targetLabel && (
                        <>
                          <span className="text-zinc-600" aria-hidden="true">·</span>
                          <span className="text-xs font-semibold text-[#C9A84C]">
                            {entry.targetLabel}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{entry.details}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span>المنفّذ: {entry.actorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ROLE_LABELS_AR[entry.actorRole]}</span>
                    </div>
                  </div>
                  <time className="text-xs text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                    {formatCairoDateTime(entry.createdAt)}
                  </time>
                </div>
              ))}
            </div>

            {hasMore && (
              <div className="p-4 border-t border-zinc-900 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadLogs(false, cursor)}
                  className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 cursor-pointer"
                >
                  {loadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
