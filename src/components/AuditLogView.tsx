import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import { AlertCircle, Download, RefreshCw, Search, Shield } from 'lucide-react';
import { listAuditLogsPaginated } from '../services/authService';
import {
  AUDIT_ACTION_LABELS_AR,
  ROLE_LABELS_AR,
  type AuditAction,
  type AuditLogEntry,
} from '../types/auth';
import { formatCairoDateTime, translateFirebaseAuthError } from '../utils/validation';

type AuditFilterGroup = 'all' | 'security' | 'archive' | 'finance';

const SECURITY_ACTIONS = new Set<AuditAction>([
  'PERMISSIONS_UPDATED',
  'SUPERADMIN_CHANGED',
  'PRESET_CREATED',
  'PRESET_UPDATED',
  'PRESET_DELETED',
  'PRESET_REAPPLIED',
  'LOGIN_REISSUED',
]);

const ARCHIVE_ACTIONS = new Set<AuditAction>([
  'RECORD_ARCHIVED',
  'RECORD_RESTORED',
  'RECORD_PURGED',
  'RECORD_ANONYMIZED',
  'JOIN_REQUEST_ARCHIVED',
  'PLAN_ARCHIVED',
  'PLAN_RESTORED',
  'SPORT_ARCHIVED',
  'SPORT_RESTORED',
  'CLASS_ARCHIVED',
  'EXERCISE_ARCHIVED',
  'REWARD_ARCHIVED',
]);

const FINANCE_ACTIONS = new Set<AuditAction>([
  'PAYMENT_VOIDED',
  'EXPENSE_VOIDED',
  'EXPENSE_APPROVED',
  'PAYROLL_RUN_CREATED',
  'COACH_PAYOUT_RECORDED',
  'COACH_PAYOUT_VOIDED',
  'FINANCE_SUMMARIES_REBUILT',
  'DATA_CORRECTED',
  'POINTS_ADJUSTED',
]);

const HIGH_RISK_ACTIONS = new Set<AuditAction>([
  'SUPERADMIN_CHANGED',
  'RECORD_PURGED',
  'RECORD_ANONYMIZED',
  'PERMISSIONS_UPDATED',
  'PAYMENT_VOIDED',
  'DATA_CORRECTED',
]);

const FILTER_CHIPS: Array<{ id: AuditFilterGroup; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'security', label: 'الصلاحيات ومدير النظام' },
  { id: 'archive', label: 'الأرشفة والحذف' },
  { id: 'finance', label: 'المالية والتصحيحات' },
];

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const AuditLogView: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterGroup, setFilterGroup] = useState<AuditFilterGroup>('all');
  const [searchTerm, setSearchTerm] = useState('');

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
          pageSize: 30,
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

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filterGroup === 'security' && !SECURITY_ACTIONS.has(entry.action)) return false;
      if (filterGroup === 'archive' && !ARCHIVE_ACTIONS.has(entry.action)) return false;
      if (filterGroup === 'finance' && !FINANCE_ACTIONS.has(entry.action)) return false;
      if (!q) return true;
      const actionLabel = (AUDIT_ACTION_LABELS_AR[entry.action] ?? entry.action).toLowerCase();
      return (
        actionLabel.includes(q) ||
        entry.actorName.toLowerCase().includes(q) ||
        (entry.targetLabel || '').toLowerCase().includes(q) ||
        entry.details.toLowerCase().includes(q)
      );
    });
  }, [logs, filterGroup, searchTerm]);

  const handleExportCsv = () => {
    if (filteredLogs.length === 0) return;
    const headers = ['الوقت', 'الحدث', 'الهدف', 'المنفذ', 'الدور', 'التفاصيل'];
    const lines = [
      headers.map(csvCell).join(','),
      ...filteredLogs.map((entry) =>
        [
          formatCairoDateTime(entry.createdAt),
          AUDIT_ACTION_LABELS_AR[entry.action] ?? entry.action,
          entry.targetLabel ?? '',
          entry.actorName,
          ROLE_LABELS_AR[entry.actorRole] ?? entry.actorRole,
          entry.details,
        ]
          .map(csvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">سجل التدقيق والأمان</h1>
          <p className="text-sm text-zinc-400">
            سجل غير قابل للتعديل أو الحذف لكل إجراء حساس داخل النظام (بتوقيت القاهرة).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={handleExportCsv}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-[#C9A84C] hover:border-[#C9A84C]/60 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
          >
            <Download className="w-4 h-4" />
            <span>تصدير CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void loadLogs(true)}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white inline-flex items-center gap-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Search + Category Filters */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ابحث باسم المنفّذ، نوع الحدث، الهدف، أو التفاصيل..."
            className="w-full min-h-[44px] rounded-xl border border-zinc-800 bg-[#0b0b0d] pr-10 pl-4 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-[#C9A84C]"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
          {FILTER_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterGroup(chip.id)}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 border transition cursor-pointer ${
                filterGroup === chip.id
                  ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                  : 'border-zinc-800 bg-[#0b0b0d] text-zinc-400 hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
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
        ) : filteredLogs.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Shield className="w-9 h-9 text-zinc-700 mx-auto" />
            <p className="text-sm font-bold text-white">لا توجد سجلات مطابقة</p>
            <p className="text-xs text-zinc-400">
              {logs.length === 0
                ? 'سيتم تسجيل جميع العمليات الحساسة هنا تلقائياً.'
                : 'جرّب تغيير البحث أو الفلتر، أو اضغط «تحميل المزيد» لجلب سجلات أقدم.'}
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-zinc-900">
              {filteredLogs.map((entry) => {
                const isHighRisk = HIGH_RISK_ACTIONS.has(entry.action);
                return (
                  <div
                    key={entry.id}
                    className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 transition-colors ${
                      isHighRisk ? 'bg-[#A52A2A]/[0.06] hover:bg-[#A52A2A]/[0.1]' : 'hover:bg-zinc-900/30'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white">
                          {AUDIT_ACTION_LABELS_AR[entry.action] ?? entry.action}
                        </span>
                        {isHighRisk && (
                          <span className="text-[10px] font-bold text-[#e05252] bg-[#A52A2A]/20 border border-[#A52A2A]/40 px-1.5 py-0.5 rounded">
                            حساس
                          </span>
                        )}
                        {entry.targetLabel && (
                          <>
                            <span className="text-zinc-600" aria-hidden="true">·</span>
                            <span className="text-xs font-semibold text-[#C9A84C]">
                              {entry.targetLabel}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed break-words">
                        {entry.details}
                      </p>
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
                );
              })}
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
