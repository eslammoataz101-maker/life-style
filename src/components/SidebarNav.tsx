import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import {
  type AppRouteId,
  type NavBadges,
  type NavFeatureFlags,
  type NavGroupId,
  type NavRouteConfig,
  type SidebarViewportMode,
  getBadgeCountForRoute,
  getGroupedNavSections,
  getRouteLabel,
  getSidebarPrimaryRoutes,
  getSidebarViewportMode,
  loadExpandedNavGroups,
  loadSidebarCollapsed,
  saveExpandedNavGroups,
  saveSidebarCollapsed,
} from '../config/navigation';
import type { UserAccount } from '../types/auth';

interface SidebarNavProps {
  userProfile: UserAccount;
  activeTab: AppRouteId;
  badges: NavBadges;
  featureFlags?: NavFeatureFlags;
  onNavigate: (tab: AppRouteId) => void;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  userProfile,
  activeTab,
  badges,
  featureFlags,
  onNavigate,
}) => {
  const [viewportMode, setViewportMode] = useState<SidebarViewportMode>(() =>
    getSidebarViewportMode()
  );
  const [choicesByMode, setChoicesByMode] = useState<
    Record<SidebarViewportMode, boolean | null>
  >(() => ({
    short: loadSidebarCollapsed('short'),
    tablet: loadSidebarCollapsed('tablet'),
    desktop: loadSidebarCollapsed('desktop'),
  }));
  const [expandedGroups, setExpandedGroups] = useState<
    Partial<Record<NavGroupId, boolean>>
  >(() => loadExpandedNavGroups(userProfile.uid) ?? {});

  // Default collapsed on short landscape phones (<500px height) and tablets (md..lg).
  // Expanded by default on desktop (lg+ and height >= 500px).
  const defaultCollapsed = viewportMode !== 'desktop';
  const userChoice = choicesByMode[viewportMode];
  const collapsed = userChoice !== null ? userChoice : defaultCollapsed;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mqLg = window.matchMedia('(min-width: 1024px)');
    const mqShort = window.matchMedia('(max-height: 499px)');
    const syncMode = () => setViewportMode(getSidebarViewportMode());
    syncMode();
    mqLg.addEventListener('change', syncMode);
    mqShort.addEventListener('change', syncMode);
    return () => {
      mqLg.removeEventListener('change', syncMode);
      mqShort.removeEventListener('change', syncMode);
    };
  }, []);

  const primaryRoutes = useMemo(
    () => getSidebarPrimaryRoutes(userProfile.role, featureFlags, userProfile),
    [userProfile, featureFlags]
  );

  const sections = useMemo(
    () =>
      getGroupedNavSections(
        userProfile.role,
        featureFlags,
        {
          excludePrimary: true,
        },
        userProfile
      ),
    [userProfile, featureFlags]
  );

  // Sync group collapse map when switching users
  useEffect(() => {
    setExpandedGroups(loadExpandedNavGroups(userProfile.uid) ?? {});
  }, [userProfile.uid]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setChoicesByMode((prev) => ({ ...prev, [viewportMode]: next }));
    saveSidebarCollapsed(next, viewportMode);
  };

  const isGroupOpen = (groupId: NavGroupId): boolean => {
    if (expandedGroups[groupId] !== undefined) {
      return Boolean(expandedGroups[groupId]);
    }
    return true;
  };

  const toggleGroup = (groupId: NavGroupId) => {
    setExpandedGroups((prev) => {
      const current = prev[groupId] ?? true;
      const next = { ...prev, [groupId]: !current };
      saveExpandedNavGroups(userProfile.uid, next);
      return next;
    });
  };

  const formatBadge = (count: number) => (count > 99 ? '99+' : String(count));

  const renderRouteButton = (item: NavRouteConfig) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const label = getRouteLabel(item, userProfile.role);
    const badgeCount = getBadgeCountForRoute(item, badges);

    if (collapsed) {
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => onNavigate(item.id)}
          title={label}
          aria-label={badgeCount > 0 ? `${label} (${badgeCount})` : label}
          aria-current={active ? 'page' : undefined}
          className={`relative mx-auto flex h-11 w-11 items-center justify-center rounded-lg transition-colors cursor-pointer ${
            active
              ? 'bg-[#C9A84C]/12 text-[#C9A84C]'
              : 'text-zinc-400 hover:bg-zinc-900 hover:text-white'
          }`}
        >
          <Icon className="w-5 h-5 shrink-0" />
          {badgeCount > 0 && (
            <span className="absolute -top-0.5 -left-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
              {badgeCount > 9 ? '9+' : badgeCount}
            </span>
          )}
        </button>
      );
    }

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onNavigate(item.id)}
        aria-current={active ? 'page' : undefined}
        className={`w-full min-h-[42px] px-3 rounded-lg flex items-center gap-3 text-[13px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
          active
            ? 'bg-[#C9A84C]/12 text-[#C9A84C]'
            : 'text-zinc-300 hover:bg-zinc-900/90 hover:text-white'
        }`}
      >
        <Icon className="w-[18px] h-[18px] shrink-0" />
        <span className="flex-1 text-right truncate">{label}</span>
        {badgeCount > 0 && (
          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
            {formatBadge(badgeCount)}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside className="hidden md:flex shrink-0 border-l border-zinc-800/80 bg-[#070709] sticky top-0 h-dvh pt-safe pb-safe pr-safe">
      <div
        className={`flex flex-col h-full transition-[width] duration-200 ease-out ${
          collapsed ? 'w-16' : 'w-60 xl:w-64'
        }`}
      >
      {/* Brand + Collapse Toggle */}
      <div
        className={`h-16 [@media(max-height:499px)]:h-12 border-b border-zinc-800/70 flex items-center shrink-0 ${
          collapsed ? 'justify-center px-1.5' : 'justify-between px-4 gap-2'
        }`}
      >
        {!collapsed && (
          <div className="min-w-0 flex-1 overflow-hidden">
            <BrandLogo size="sm" responsiveCompact={false} />
          </div>
        )}
        <button
          type="button"
          onClick={toggleCollapsed}
          title={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          aria-label={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          aria-expanded={!collapsed}
          className="h-10 w-10 [@media(max-height:499px)]:h-9 [@media(max-height:499px)]:w-9 shrink-0 rounded-lg text-zinc-400 hover:bg-zinc-900 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          {collapsed ? (
            <PanelRightOpen className="w-[18px] h-[18px]" />
          ) : (
            <PanelRightClose className="w-[18px] h-[18px]" />
          )}
        </button>
      </div>

      {/* Scrollable Navigation */}
      <nav
        className={`flex-1 overflow-y-auto overflow-x-hidden ${
          collapsed ? 'px-2 py-3 space-y-1.5' : 'px-3 py-3 space-y-4'
        }`}
        aria-label="التنقل الرئيسي"
      >
        {/* Top-level primary items (Home, Attendance) */}
        <div className="space-y-1">
          {primaryRoutes.map((item) => renderRouteButton(item))}
        </div>

        {/* Grouped collapsible sections */}
        {sections.map((section) => {
          const open = collapsed ? true : isGroupOpen(section.id);
          const groupBadgeSum = section.items.reduce(
            (sum, item) => sum + getBadgeCountForRoute(item, badges),
            0
          );

          if (collapsed) {
            return (
              <div
                key={section.id}
                className="pt-2 border-t border-zinc-800/70 space-y-1.5"
              >
                {section.items.map((item) => renderRouteButton(item))}
              </div>
            );
          }

          return (
            <div key={section.id} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleGroup(section.id)}
                aria-expanded={open}
                className="w-full min-h-[32px] px-3 flex items-center justify-between gap-2 text-[11px] font-bold text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
              >
                <span className="truncate">{section.label}</span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {!open && groupBadgeSum > 0 && (
                    <span className="h-2 w-2 rounded-full bg-[#A52A2A]" />
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      open ? 'rotate-0' : 'rotate-90'
                    }`}
                  />
                </span>
              </button>
              {open && (
                <div className="space-y-1">
                  {section.items.map((item) => renderRouteButton(item))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      </div>
    </aside>
  );
};
