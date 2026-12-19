import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { isSuperAdminUser } from '../config/permissions';
import type { UserAccount } from '../types/auth';
import {
  RECYCLE_BIN_RETENTION_DAYS,
  RECYCLE_ENTITY_LIST,
  canViewRecycleEntity,
  listRecycleBinItems,
  restoreEntityRecord,
  type RecycleBinItem,
  type RecycleEntityType,
} from '../services/recycleBinService';
import { PermanentDeleteModal } from './PermanentDeleteModal';

interface RecycleBinViewProps {
  currentUser: UserAccount;
}

function formatArchivedDate(ms: number | null): string {
  if (!ms) return 'غير محدد';
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(ms));
}

export const RecycleBinView: React.FC<RecycleBinViewProps> = ({ currentUser }) => {
  const [filterType, setFilterType] = useState<RecycleEntityType | 'all'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [items, setItems] = useState<RecycleBinItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [permTarget, setPermTarget] = useState<RecycleBinItem | null>(null);
  const isSuperAdmin = isSuperAdminUser(currentUser);

  const allowedTypes = useMemo(
    () => RECYCLE_ENTITY_LIST.filter((entry) => canViewRecycleEntity(currentUser, entry.type)),
    [currentUser]
  );

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listRecycleBinItems(currentUser, filterType);
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل سلة المحذوفات.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, filterType]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.archiveReason.toLowerCase().includes(q) ||
        item.entityLabelAr.toLowerCase().includes(q)
    );
  }, [items, searchTerm]);

  const handleRestore = async (item: RecycleBinItem) => {
    const key = `${item.entityType}:${item.id}`;
    setBusyKey(key);
    setError(null);
    setNotice(null);
    try {
      await restoreEntityRecord(currentUser, item.entityType, item.id, item.title);
      setItems((prev) => prev.filter((x) => !(x.entityType === item.entityType && x.id === item.id)));
      setNotice(`تم استرجاع «${item.title}» (${item.entityLabelAr}) بنجاح.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر استرجاع السجل.');
    } finally {
      setBusyKey(null);
    }
  };

  if (allowedTypes.length === 0) {
    return (
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
        <AlertCircle className="w-8 h-8 text-[#e05252] mx-auto" />
        <h1 className="text-base font-extrabold text-white">غير مصرح بالوصول</h1>
        <p className="text-xs text-zinc-400">
          لا تملك صلاحية عرض أو استرجاع العناصر المؤرشفة في سلة المحذوفات.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-zinc-900">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-[#C9A84C] shrink-0" />
            <h1 className="text-xl sm:text-2xl font-extrabold text-white">سلة المحذوفات</h1>
          </div>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
            العناصر المؤرشفة تختفي من القوائم والبحث وتظل محفوظة لمدة{' '}
            <span className="text-[#C9A84C] font-bold">{RECYCLE_BIN_RETENTION_DAYS} يوماً</span>{' '}
            مع إمكانية الاسترجاع الفوري دون المساس بالدفاتر المالية.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadItems()}
          disabled={loading}
          className="min-h-[44px] px-4 rounded-xl border border-zinc-800 bg-[#0b0b0d] text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      {/* Feedback Messages */}
      {notice && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-bold text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#A52A2A]/45 bg-[#A52A2A]/15 px-4 py-3 text-xs font-bold text-[#e05252] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Search + Category Filters */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ابحث بالاسم، الرقم، النوع، أو سبب الأرشفة..."
            className="w-full min-h-[44px] rounded-xl border border-zinc-800 bg-[#0b0b0d] pr-10 pl-4 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-[#C9A84C]"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
          <button
            type="button"
            onClick={() => setFilterType('all')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 border transition cursor-pointer ${
              filterType === 'all'
                ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                : 'border-zinc-800 bg-[#0b0b0d] text-zinc-400 hover:text-white'
            }`}
          >
            الكل
          </button>
          {allowedTypes.map((entry) => (
            <button
              key={entry.type}
              type="button"
              onClick={() => setFilterType(entry.type)}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 border transition cursor-pointer ${
                filterType === entry.type
                  ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                  : 'border-zinc-800 bg-[#0b0b0d] text-zinc-400 hover:text-white'
              }`}
            >
              {entry.labelAr}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-10 text-center space-y-2">
          <Trash2 className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-bold text-white">سلة المحذوفات فارغة</p>
          <p className="text-xs text-zinc-400">
            لا توجد سجلات مؤرشفة تطابق الفلتر الحالي.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
          {/* Desktop Table (lg+) */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="border-b border-zinc-900 bg-black/40 text-xs text-zinc-400">
                <tr>
                  <th className="py-3.5 px-4 font-bold">العنصر</th>
                  <th className="py-3.5 px-4 font-bold">النوع</th>
                  <th className="py-3.5 px-4 font-bold">سبب الأرشفة</th>
                  <th className="py-3.5 px-4 font-bold">تاريخ الأرشفة</th>
                  <th className="py-3.5 px-4 font-bold">مهلة الـ 30 يوم</th>
                  <th className="py-3.5 px-4 font-bold text-left">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900">
                {filteredItems.map((item) => {
                  const key = `${item.entityType}:${item.id}`;
                  const isBusy = busyKey === key;
                  return (
                    <tr key={key} className="hover:bg-zinc-950/60 transition">
                      <td className="py-3.5 px-4 min-w-0">
                        <p className="font-bold text-white text-sm">{item.title}</p>
                        {item.raw?.anonymized === true && (
                          <span className="inline-block mt-1 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded">
                            مخفي الهوية
                          </span>
                        )}
                        {item.subtitle && (
                          <p className="text-xs text-zinc-400 mt-0.5 truncate max-w-xs">
                            {item.subtitle}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="text-xs font-semibold text-[#C9A84C] bg-[#C9A84C]/10 border border-[#C9A84C]/25 px-2.5 py-1 rounded-md">
                          {item.entityLabelAr}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-300 max-w-xs">
                        {item.archiveReason || 'أرشيف قديم (بدون سبب مسجل)'}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-400 whitespace-nowrap tabular-nums">
                        {formatArchivedDate(item.archivedAtMs)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums px-2.5 py-1 rounded-md border ${
                            item.eligibleForPermanentDelete
                              ? 'text-[#e05252] border-[#A52A2A]/40 bg-[#A52A2A]/10'
                              : 'text-zinc-200 border-zinc-800 bg-zinc-950'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          {item.eligibleForPermanentDelete
                            ? 'مؤهل للحذف النهائي'
                            : `متبقي ${item.daysRemaining} يوم`}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {item.canRestore && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRestore(item)}
                              className="min-h-[38px] px-3.5 rounded-lg border border-[#C9A84C]/50 text-[#C9A84C] hover:bg-[#C9A84C]/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3.5 h-3.5" />
                              )}
                              <span>استرجاع</span>
                            </button>
                          )}
                          {isSuperAdmin && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setPermTarget(item)}
                              className="min-h-[38px] px-3 rounded-lg border border-[#A52A2A]/50 text-[#e05252] hover:bg-[#A52A2A]/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>حذف نهائي</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile & Tablet Cards (< lg) */}
          <div className="lg:hidden divide-y divide-zinc-900">
            {filteredItems.map((item) => {
              const key = `${item.entityType}:${item.id}`;
              const isBusy = busyKey === key;
              return (
                <article key={key} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-white text-sm">{item.title}</p>
                      {item.subtitle && (
                        <p className="text-xs text-zinc-400 mt-0.5 truncate">{item.subtitle}</p>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-[#C9A84C] bg-[#C9A84C]/10 border border-[#C9A84C]/25 px-2 py-0.5 rounded-md shrink-0">
                      {item.entityLabelAr}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">
                    <span className="text-zinc-500">السبب: </span>
                    {item.archiveReason || 'أرشيف قديم (بدون سبب مسجل)'}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 tabular-nums">
                      <span>{formatArchivedDate(item.archivedAtMs)}</span>
                      <span>·</span>
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          item.eligibleForPermanentDelete ? 'text-[#e05252]' : 'text-[#C9A84C]'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {item.eligibleForPermanentDelete
                          ? 'مؤهل للحذف النهائي'
                          : `متبقي ${item.daysRemaining} يوم`}
                      </span>
                      {item.raw?.anonymized === true && (
                        <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded">
                          مخفي الهوية
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.canRestore && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRestore(item)}
                          className="min-h-[40px] px-4 rounded-lg border border-[#C9A84C]/50 text-[#C9A84C] hover:bg-[#C9A84C]/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>استرجاع</span>
                        </button>
                      )}
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setPermTarget(item)}
                          className="min-h-[40px] px-3.5 rounded-lg border border-[#A52A2A]/50 text-[#e05252] hover:bg-[#A52A2A]/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>حذف نهائي</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {permTarget && isSuperAdmin && (
        <PermanentDeleteModal
          actor={currentUser}
          item={permTarget}
          onClose={() => setPermTarget(null)}
          onDeleted={(msg) => {
            setItems((prev) =>
              prev.filter((x) => !(x.entityType === permTarget.entityType && x.id === permTarget.id))
            );
            setNotice(msg);
            setPermTarget(null);
          }}
          onAnonymized={(msg) => {
            setNotice(msg);
            setPermTarget(null);
            void loadItems();
          }}
        />
      )}
    </div>
  );
};
