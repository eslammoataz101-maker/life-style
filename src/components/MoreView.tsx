import React, { useMemo } from 'react';
import {
  type AppRouteId,
  type NavBadges,
  type NavFeatureFlags,
  getBadgeCountForRoute,
  getGroupedNavSections,
  getRouteLabel,
} from '../config/navigation';
import type { UserAccount, UserRole } from '../types/auth';

interface MoreViewProps {
  role: UserRole;
  userProfile?: UserAccount | null;
  /** The last visited content route so only the current page card gets highlighted. */
  currentContentTab: AppRouteId;
  badges: NavBadges;
  featureFlags?: NavFeatureFlags;
  onNavigate: (tab: AppRouteId) => void;
}

export const MoreView: React.FC<MoreViewProps> = ({
  role,
  userProfile,
  currentContentTab,
  badges,
  featureFlags,
  onNavigate,
}) => {
  const sections = useMemo(
    () => getGroupedNavSections(role, featureFlags, { forMorePage: true }, userProfile),
    [role, featureFlags, userProfile]
  );

  return (
    <div className="space-y-6 pb-2">
      {/* Consistent minimal page header */}
      <header className="space-y-1">
        <h1 className="text-xl font-bold text-white leading-tight">المزيد</h1>
        <p className="text-xs text-zinc-400 leading-relaxed">
          كل الأقسام المتاحة لحسابك، مرتبة في مجموعات واضحة
        </p>
      </header>

      {/* Grouped card grids */}
      <div className="space-y-6">
        {sections.map((section) => (
          <section
            key={section.id}
            aria-labelledby={`more-group-${section.id}`}
            className="space-y-3"
          >
            <h2
              id={`more-group-${section.id}`}
              className="text-xs font-semibold text-zinc-400 px-0.5"
            >
              {section.label}
            </h2>

            <div className="grid grid-cols-2 min-[520px]:grid-cols-3 gap-3">
              {section.items.map((item) => {
                const Icon = item.icon;
                const label = getRouteLabel(item, role);
                const badgeCount = getBadgeCountForRoute(item, badges);
                const isCurrent = currentContentTab === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    aria-current={isCurrent ? 'page' : undefined}
                    className={`min-h-[96px] p-3 min-[360px]:p-3.5 rounded-xl border flex flex-col items-start justify-between gap-3 text-right transition-colors active:scale-[0.98] cursor-pointer ${
                      isCurrent
                        ? 'border-[#C9A84C]/55 bg-[#C9A84C]/10 hover:bg-[#C9A84C]/14'
                        : 'border-zinc-800/80 bg-[#0b0b0d] hover:border-zinc-700 hover:bg-[#141417]'
                    }`}
                  >
                    <div className="w-full flex items-start justify-between gap-2">
                      <span
                        className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                          isCurrent
                            ? 'bg-[#C9A84C]/20 text-[#C9A84C]'
                            : 'bg-zinc-900 text-zinc-200'
                        }`}
                      >
                        <Icon className="w-5 h-5" />
                      </span>

                      {badgeCount > 0 && (
                        <span
                          aria-label={`${badgeCount} جديد`}
                          className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#A52A2A] text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0"
                        >
                          {badgeCount > 99 ? '99+' : badgeCount}
                        </span>
                      )}
                    </div>

                    <span
                      className={`text-[13px] font-semibold leading-snug break-words w-full ${
                        isCurrent ? 'text-[#C9A84C]' : 'text-zinc-100'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};
