import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckSquare, Search, ShieldCheck, Square, X } from 'lucide-react';
import {
  getPermissionGroupsForRole,
  hasPermission,
  summarizeGrantedPermissionsAr,
  type AssignablePermissionRole,
  type PermissionKey,
  type PermissionsMap,
} from '../config/permissions';
import type { UserAccount } from '../types/auth';

interface PermissionsChecklistProps {
  role: AssignablePermissionRole;
  value: PermissionsMap;
  onChange: (next: PermissionsMap) => void;
  /** Actor editing the permissions (used to block granting keys the delegate lacks). */
  actor?: UserAccount;
  /** Optional read-only mode (e.g. editing self). */
  disabled?: boolean;
  /** Hide the live "هذا الحساب يستطيع" summary box when rendered inside a preset editor. */
  showSummary?: boolean;
  summaryTitle?: string;
}

export const PermissionsChecklist: React.FC<PermissionsChecklistProps> = ({
  role,
  value,
  onChange,
  actor,
  disabled = false,
  showSummary = true,
  summaryTitle = 'هذا الحساب يستطيع:',
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const isActorAdmin = !actor || actor.role === 'admin';
  const groups = useMemo(() => getPermissionGroupsForRole(role), [role]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            item.label.toLowerCase().includes(normalizedQuery) ||
            item.description.toLowerCase().includes(normalizedQuery) ||
            group.label.toLowerCase().includes(normalizedQuery) ||
            item.id.toLowerCase().includes(normalizedQuery)
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [groups, normalizedQuery]);

  const totalCount = useMemo(
    () => groups.reduce((acc, g) => acc + g.items.length, 0),
    [groups]
  );

  const selectedCount = useMemo(
    () =>
      groups.reduce(
        (acc, g) => acc + g.items.filter((item) => value[item.id] === true).length,
        0
      ),
    [groups, value]
  );

  const canActorToggle = (key: PermissionKey): boolean => {
    if (disabled) return false;
    if (isActorAdmin) return true;
    return hasPermission(actor, key);
  };

  const toggleOne = (key: PermissionKey) => {
    if (!canActorToggle(key)) return;
    const next: PermissionsMap = { ...value };
    if (next[key] === true) {
      delete next[key];
    } else {
      next[key] = true;
    }
    onChange(next);
  };

  const toggleGroup = (keys: PermissionKey[], selectAll: boolean) => {
    if (disabled) return;
    const next: PermissionsMap = { ...value };
    for (const key of keys) {
      if (!canActorToggle(key)) continue;
      if (selectAll) {
        next[key] = true;
      } else {
        delete next[key];
      }
    }
    onChange(next);
  };

  const summaryText = useMemo(
    () => summarizeGrantedPermissionsAr(role, value),
    [role, value]
  );

  return (
    <div className="space-y-3.5 min-w-0">
      {/* Header + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-[#C9A84C] shrink-0" />
          <span className="text-xs sm:text-sm font-bold text-white">
            قائمة الصلاحيات التفصيلية
          </span>
          <span className="text-xs font-mono-num text-zinc-400 tabular-nums shrink-0">
            ({selectedCount} / {totalCount})
          </span>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث في الصلاحيات..."
            className="w-full min-h-[40px] rounded-lg border border-zinc-800 bg-black pr-9 pl-8 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="مسح البحث"
              className="absolute left-1 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Grouped Checklists */}
      {filteredGroups.length === 0 ? (
        <div className="rounded-lg border border-zinc-900 bg-black/40 p-5 text-center text-xs text-zinc-400">
          لا توجد صلاحيات مطابقة للبحث &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 max-h-[380px] overflow-y-auto pl-1">
          {filteredGroups.map((group) => {
            const toggleableKeys = group.items
              .filter((item) => canActorToggle(item.id))
              .map((item) => item.id);
            const allChecked =
              toggleableKeys.length > 0 &&
              toggleableKeys.every((key) => value[key] === true);
            const groupCheckedCount = group.items.filter(
              (item) => value[item.id] === true
            ).length;

            return (
              <div
                key={group.id}
                className="rounded-lg border border-zinc-800/90 bg-black/60 overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b border-zinc-900 bg-zinc-950/70">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-bold text-zinc-200 truncate">
                      {group.label}
                    </span>
                    <span className="text-[11px] font-mono-num text-zinc-500 tabular-nums shrink-0">
                      {groupCheckedCount}/{group.items.length}
                    </span>
                  </div>

                  {!disabled && toggleableKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleGroup(toggleableKeys, !allChecked)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#C9A84C] hover:text-[#e0c46c] min-h-[28px] px-1.5 cursor-pointer shrink-0"
                    >
                      {allChecked ? (
                        <>
                          <Square className="w-3.5 h-3.5" />
                          <span>إلغاء الكل</span>
                        </>
                      ) : (
                        <>
                          <CheckSquare className="w-3.5 h-3.5" />
                          <span>تحديد الكل</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-px bg-zinc-900/50">
                  {group.items.map((item) => {
                    const checked = value[item.id] === true;
                    const allowed = canActorToggle(item.id);
                    const lockedByActor = !disabled && !isActorAdmin && !hasPermission(actor, item.id);

                    return (
                      <label
                        key={item.id}
                        className={`flex items-start gap-2.5 p-3 min-h-[44px] transition-colors bg-[#0b0b0d] ${
                          allowed
                            ? 'cursor-pointer hover:bg-zinc-900/50'
                            : 'opacity-55 cursor-not-allowed'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!allowed}
                          onChange={() => toggleOne(item.id)}
                          className="w-4 h-4 mt-0.5 rounded accent-[#C9A84C] shrink-0"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-xs font-semibold leading-snug ${
                                checked ? 'text-white' : 'text-zinc-300'
                              }`}
                            >
                              {item.label}
                            </span>
                            {item.sensitive && (
                              <span
                                title="صلاحية حساسة"
                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-400"
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>حساسة</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-zinc-500 leading-relaxed break-words">
                            {item.description}
                          </p>
                          {lockedByActor && (
                            <p className="text-[10px] text-[#e05252]">
                              لا تملك هذه الصلاحية في حسابك لمنحها.
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Summary */}
      {showSummary && (
        <div className="rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/8 p-3 space-y-1">
          <p className="text-xs font-bold text-[#C9A84C]">{summaryTitle}</p>
          <p className="text-xs text-zinc-200 leading-relaxed break-words">
            {summaryText}
          </p>
        </div>
      )}
    </div>
  );
};
