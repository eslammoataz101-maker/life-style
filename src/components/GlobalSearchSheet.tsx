import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Loader2, Search, User, X } from 'lucide-react';
import {
  type AppRouteId,
  type NavFeatureFlags,
  type NavRouteConfig,
  getRouteLabel,
  getVisibleNavRoutes,
} from '../config/navigation';
import { hasPermission } from '../config/permissions';
import { searchMembersGlobal } from '../services/membersService';
import type { UserAccount } from '../types/auth';
import { SUBSCRIPTION_STATUS_LABELS_AR, type MemberProfile } from '../types/gym';
import { normalizeSearchText } from '../utils/validation';

interface GlobalSearchSheetProps {
  open: boolean;
  userProfile: UserAccount;
  featureFlags?: NavFeatureFlags;
  onClose: () => void;
  onNavigate: (tab: AppRouteId) => void;
  onOpenMember: (memberId: string) => void;
}

type SearchResultItem =
  | { kind: 'member'; id: string; member: MemberProfile }
  | { kind: 'page'; id: string; route: NavRouteConfig; label: string };

export const GlobalSearchSheet: React.FC<GlobalSearchSheetProps> = ({
  open,
  userProfile,
  featureFlags,
  onClose,
  onNavigate,
  onOpenMember,
}) => {
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const canSearchMembers =
    userProfile.role === 'admin' ||
    userProfile.role === 'coach' ||
    hasPermission(userProfile, 'members.view');

  const visibleRoutes = useMemo(
    () => getVisibleNavRoutes(userProfile.role, featureFlags, userProfile),
    [userProfile, featureFlags]
  );

  const matchedPages = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return visibleRoutes.slice(0, 8);
    }
    const norm = normalizeSearchText(trimmed);
    const lower = trimmed.toLowerCase();
    return visibleRoutes.filter((route) => {
      const label = getRouteLabel(route, userProfile.role);
      if (normalizeSearchText(label).includes(norm)) return true;
      if (normalizeSearchText(route.shortLabel).includes(norm)) return true;
      if (route.route.toLowerCase().includes(lower)) return true;
      return route.keywords.some(
        (kw) => normalizeSearchText(kw).includes(norm) || kw.toLowerCase().includes(lower)
      );
    });
  }, [query, visibleRoutes, userProfile.role]);

  // Reset & focus on open
  useEffect(() => {
    if (!open) {
      setQuery('');
      setMembers([]);
      setSearchingMembers(false);
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Debounced member search
  useEffect(() => {
    if (!open || !canSearchMembers) {
      setMembers([]);
      setSearchingMembers(false);
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setMembers([]);
      setSearchingMembers(false);
      return;
    }

    let cancelled = false;
    setSearchingMembers(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchMembersGlobal(userProfile, trimmed);
        if (!cancelled) {
          setMembers(res.slice(0, 6));
        }
      } catch {
        if (!cancelled) {
          setMembers([]);
        }
      } finally {
        if (!cancelled) {
          setSearchingMembers(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, canSearchMembers, query, userProfile]);

  // Combine selectable items for keyboard navigation
  const allItems = useMemo<SearchResultItem[]>(() => {
    const list: SearchResultItem[] = [];
    members.forEach((m) => list.push({ kind: 'member', id: `m-${m.id}`, member: m }));
    matchedPages.forEach((route) =>
      list.push({
        kind: 'page',
        id: `p-${route.id}`,
        route,
        label: getRouteLabel(route, userProfile.role),
      })
    );
    return list;
  }, [members, matchedPages, userProfile.role]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, members.length]);

  const activateItem = (item: SearchResultItem) => {
    onClose();
    if (item.kind === 'member') {
      onOpenMember(item.member.id);
    } else {
      onNavigate(item.route.id);
    }
  };

  // Keyboard handling (Escape, Arrows, Enter)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (allItems.length === 0 ? 0 : (prev + 1) % allItems.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          allItems.length === 0 ? 0 : (prev - 1 + allItems.length) % allItems.length
        );
      } else if (e.key === 'Enter' && allItems[activeIndex]) {
        e.preventDefault();
        activateItem(allItems[activeIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!open) return null;

  const trimmedLen = query.trim().length;
  const showMembersSection =
    canSearchMembers && trimmedLen >= 2 && (searchingMembers || members.length > 0);
  const memberOffset = members.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="البحث السريع"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm p-3 sm:p-6 pt-safe pb-safe overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mx-auto mt-6 sm:mt-14 w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#0b0b0d] shadow-2xl overflow-hidden">
        {/* Search Input Row */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-zinc-800/80">
          <Search className="w-5 h-5 text-zinc-400 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              canSearchMembers
                ? 'ابحث عن عضو بالاسم أو الموبايل أو رقم الحساب، أو عن صفحة...'
                : 'ابحث عن صفحة...'
            }
            className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none py-1.5"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="مسح البحث"
              className="h-8 w-8 rounded-lg text-zinc-400 hover:bg-zinc-900 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق البحث"
            className="h-8 px-2.5 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-400 hover:text-white shrink-0 cursor-pointer"
          >
            إغلاق
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[65dvh] overflow-y-auto p-2 space-y-3">
          {/* Section 1: Members */}
          {showMembersSection && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-3 py-1">
                <span className="text-xs font-semibold text-zinc-400">الأعضاء</span>
                {searchingMembers && (
                  <Loader2 className="w-3.5 h-3.5 text-zinc-400 animate-spin" />
                )}
              </div>

              {searchingMembers && members.length === 0 ? (
                <div className="space-y-1 px-1">
                  {[1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-12 rounded-lg bg-zinc-900/70 animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                members.map((member, idx) => {
                  const selected = activeIndex === idx;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() =>
                        activateItem({ kind: 'member', id: `m-${member.id}`, member })
                      }
                      className={`w-full min-h-[52px] px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-right transition-colors cursor-pointer ${
                        selected ? 'bg-zinc-900 text-white' : 'text-zinc-200 hover:bg-zinc-900/70'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-lg bg-zinc-800 flex items-center justify-center text-zinc-300 shrink-0">
                          <User className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {member.fullName}
                          </p>
                          <p className="text-xs text-zinc-400 tabular-nums truncate">
                            {member.phone}
                            {member.username ? ` · @${member.username}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs text-zinc-400">
                          {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                        </span>
                        <ChevronLeft className="w-4 h-4 text-zinc-500" />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* Section 2: Pages */}
          {matchedPages.length > 0 && (
            <div className="space-y-1">
              <p className="px-3 py-1 text-xs font-semibold text-zinc-400">
                {trimmedLen === 0 ? 'انتقال سريع' : 'الصفحات'}
              </p>
              {matchedPages.map((route, idx) => {
                const Icon = route.icon;
                const label = getRouteLabel(route, userProfile.role);
                const flatIdx = memberOffset + idx;
                const selected = activeIndex === flatIdx;
                return (
                  <button
                    key={route.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(flatIdx)}
                    onClick={() =>
                      activateItem({ kind: 'page', id: `p-${route.id}`, route, label })
                    }
                    className={`w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-right transition-colors cursor-pointer ${
                      selected ? 'bg-zinc-900 text-[#C9A84C]' : 'text-zinc-200 hover:bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#C9A84C]/15 text-[#C9A84C]'
                            : 'bg-zinc-900 text-zinc-300'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span className="text-sm font-semibold truncate">{label}</span>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-zinc-500 shrink-0" />
                  </button>
                );
              })}
            </div>
          )}

          {/* Empty State */}
          {!searchingMembers && members.length === 0 && matchedPages.length === 0 && (
            <div className="py-10 text-center space-y-1">
              <p className="text-sm font-semibold text-zinc-300">لا توجد نتائج مطابقة</p>
              <p className="text-xs text-zinc-500">جرّب اسماً آخر أو رقم موبايل مختلف</p>
            </div>
          )}
        </div>

        {/* Minimal keyboard hint on desktop */}
        <div className="hidden sm:flex items-center justify-between px-4 py-2.5 border-t border-zinc-800/70 text-[11px] text-zinc-500">
          <span>استخدم الأسهم للتنقل و Enter للفتح</span>
          <span className="font-mono-num" dir="ltr">Esc للإغلاق</span>
        </div>
      </div>
    </div>
  );
};
