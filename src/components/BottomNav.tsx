import React, { useMemo } from 'react';
import {
  type AppRouteId,
  type NavBadges,
  type NavFeatureFlags,
  getBadgeCountForRoute,
  getMobileBottomBarItems,
  getMoreBadgeCount,
  getMoreMenuRouteIds,
  getRouteShortLabel,
} from '../config/navigation';
import type { UserAccount, UserRole } from '../types/auth';

interface BottomNavProps {
  role: UserRole;
  userProfile?: UserAccount | null;
  activeTab: AppRouteId;
  badges: NavBadges;
  featureFlags?: NavFeatureFlags;
  onNavigate: (tab: AppRouteId) => void;
}

const GRID_COLS_BY_COUNT: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};

export const BottomNav: React.FC<BottomNavProps> = ({
  role,
  userProfile,
  activeTab,
  badges,
  featureFlags,
  onNavigate,
}) => {
  const items = useMemo(
    () => getMobileBottomBarItems(role, featureFlags, userProfile),
    [role, featureFlags, userProfile]
  );

  const moreRouteIds = useMemo(
    () => new Set(getMoreMenuRouteIds(role, featureFlags, userProfile)),
    [role, featureFlags, userProfile]
  );

  const moreBadgeCount = useMemo(
    () => getMoreBadgeCount(role, badges, featureFlags, userProfile),
    [role, badges, featureFlags, userProfile]
  );

  if (items.length === 0) return null;

  const gridColsClass = GRID_COLS_BY_COUNT[items.length] ?? 'grid-cols-5';

  return (
    <nav
      aria-label="التنقل السريع"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 pb-safe px-safe border-t border-zinc-800/80 bg-[#070709]/95 backdrop-blur-md"
    >
      <div className={`grid ${gridColsClass} min-h-[58px] max-w-2xl mx-auto`}>
        {items.map((item) => {
          const Icon = item.icon;
          const isMore = item.id === 'more';
          const active = isMore
            ? activeTab === 'more' || moreRouteIds.has(activeTab)
            : activeTab === item.id;
          const label = getRouteShortLabel(item, role);
          const badgeCount = isMore
            ? moreBadgeCount
            : getBadgeCountForRoute(item, badges);

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={active ? 'page' : undefined}
              aria-label={badgeCount > 0 ? `${label} (${badgeCount})` : label}
              className={`relative min-h-[56px] w-full px-0.5 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-[#C9A84C]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {/* Subtle top active indicator */}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 inset-x-3 min-[360px]:inset-x-4 h-[2px] rounded-b-full bg-[#C9A84C]"
                />
              )}

              <span className="relative inline-flex items-center justify-center">
                <Icon className="w-5 h-5 shrink-0" />
                {badgeCount > 0 && (
                  <span className="absolute -top-1.5 -left-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </span>

              <span
                className={`text-[10px] min-[360px]:text-[11px] leading-tight whitespace-nowrap ${
                  active ? 'font-bold' : 'font-medium'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
