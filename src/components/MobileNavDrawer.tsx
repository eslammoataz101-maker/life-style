import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, LogOut, X } from 'lucide-react';
import {
  type AppRouteId,
  type NavBadges,
  type NavFeatureFlags,
  type NavGroupId,
  type NavRouteConfig,
  getBadgeCountForRoute,
  getGroupedNavSections,
  getRouteConfig,
  getRouteLabel,
  getSidebarPrimaryRoutes,
  isRouteAllowed,
  loadExpandedNavGroups,
  saveExpandedNavGroups,
} from '../config/navigation';
import { isSuperAdminUser } from '../config/permissions';
import { ROLE_LABELS_AR, type UserAccount } from '../types/auth';

interface MobileNavDrawerProps {
  open: boolean;
  userProfile: UserAccount;
  activeTab: AppRouteId;
  badges: NavBadges;
  featureFlags?: NavFeatureFlags;
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onNavigate: (tab: AppRouteId) => void;
  onLogout: () => void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const SWIPE_CLOSE_THRESHOLD_PX = 56;
const SWIPE_ACTIVATION_PX = 10;

export const MobileNavDrawer: React.FC<MobileNavDrawerProps> = ({
  open,
  userProfile,
  activeTab,
  badges,
  featureFlags,
  returnFocusRef,
  onClose,
  onNavigate,
  onLogout,
}) => {
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const prevTabRef = useRef<AppRouteId>(activeTab);

  // Swipe-to-close (RTL right-side drawer closes when swiped to the right: deltaX > 0)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const isHorizontalDragRef = useRef<boolean | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  // Keep mounted briefly during exit animation (unless reduced motion)
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(false);

  const [expandedGroups, setExpandedGroups] = useState<
    Partial<Record<NavGroupId, boolean>>
  >(() => loadExpandedNavGroups(userProfile.uid) ?? {});

  useEffect(() => {
    setExpandedGroups(loadExpandedNavGroups(userProfile.uid) ?? {});
  }, [userProfile.uid]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    setPrefersReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Mount/unmount & enter/exit animation state
  useEffect(() => {
    if (open) {
      setRendered(true);
      if (prefersReducedMotion) {
        setEntered(true);
        return;
      }
      const raf = window.requestAnimationFrame(() => {
        setEntered(true);
      });
      return () => window.cancelAnimationFrame(raf);
    }

    setEntered(false);
    setDragOffsetX(0);
    setIsDragging(false);
    if (prefersReducedMotion) {
      setRendered(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setRendered(false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, prefersReducedMotion]);

  // Close drawer if activeTab changes externally while open
  useEffect(() => {
    if (prevTabRef.current !== activeTab) {
      prevTabRef.current = activeTab;
      if (open) {
        onClose();
      }
    }
  }, [activeTab, open, onClose]);

  // Close automatically if viewport widens to md+ (sidebar takes over)
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) onClose();
    };
    if (mq.matches) {
      onClose();
      return;
    }
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [open, onClose]);

  // Body scroll lock, focus trap, Escape key, and restore focus on close
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const focusTimer = window.setTimeout(() => {
        closeBtnRef.current?.focus();
      }, 20);

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          return;
        }
        if (e.key !== 'Tab' || !drawerRef.current) return;

        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !drawerRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !drawerRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener('keydown', handleKeyDown);
      return () => {
        window.clearTimeout(focusTimer);
        document.body.style.overflow = previousOverflow;
        document.removeEventListener('keydown', handleKeyDown);
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      window.requestAnimationFrame(() => {
        returnFocusRef?.current?.focus();
      });
    }
  }, [open, onClose, returnFocusRef]);

  const primaryRoutes = useMemo(
    () => getSidebarPrimaryRoutes(userProfile.role, featureFlags, userProfile),
    [userProfile, featureFlags]
  );

  const sections = useMemo(
    () =>
      getGroupedNavSections(
        userProfile.role,
        featureFlags,
        { excludePrimary: true },
        userProfile
      ),
    [userProfile, featureFlags]
  );

  const profileRoute = useMemo(() => {
    if (!isRouteAllowed('profile', userProfile.role, featureFlags, userProfile)) {
      return undefined;
    }
    return getRouteConfig('profile');
  }, [userProfile, featureFlags]);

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

  const handleSelectRoute = (id: AppRouteId) => {
    onClose();
    onNavigate(id);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
    isHorizontalDragRef.current = null;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (isHorizontalDragRef.current === null) {
      if (Math.abs(dx) < SWIPE_ACTIVATION_PX && Math.abs(dy) < SWIPE_ACTIVATION_PX) {
        return;
      }
      isHorizontalDragRef.current = Math.abs(dx) > Math.abs(dy) && dx > 0;
    }

    if (isHorizontalDragRef.current) {
      const clamped = Math.max(0, dx);
      setIsDragging(true);
      setDragOffsetX(clamped);
    }
  };

  const handleTouchEnd = () => {
    const shouldClose = isHorizontalDragRef.current && dragOffsetX >= SWIPE_CLOSE_THRESHOLD_PX;
    touchStartRef.current = null;
    isHorizontalDragRef.current = null;
    setIsDragging(false);
    setDragOffsetX(0);
    if (shouldClose) {
      onClose();
    }
  };

  if (!rendered) return null;

  const isSuperAdmin = isSuperAdminUser(userProfile);
  const formatBadge = (count: number) => (count > 99 ? '99+' : String(count));

  const renderRouteItem = (item: NavRouteConfig) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const label = getRouteLabel(item, userProfile.role);
    const badgeCount = getBadgeCountForRoute(item, badges);

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleSelectRoute(item.id)}
        aria-current={active ? 'page' : undefined}
        className={`w-full min-h-[44px] px-3 rounded-lg flex items-center gap-3 text-[14px] font-semibold transition-colors cursor-pointer ${
          active
            ? 'bg-[#C9A84C]/12 text-[#C9A84C]'
            : 'text-zinc-200 hover:bg-zinc-900 active:bg-zinc-800 hover:text-white'
        }`}
      >
        <Icon className="w-5 h-5 shrink-0" />
        <span className="flex-1 text-right truncate">{label}</span>
        {badgeCount > 0 && (
          <span
            aria-label={`${badgeCount} جديد`}
            className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#A52A2A] text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0"
          >
            {formatBadge(badgeCount)}
          </span>
        )}
      </button>
    );
  };

  const panelTransform = entered
    ? dragOffsetX > 0
      ? `translateX(${dragOffsetX}px)`
      : 'translateX(0)'
    : 'translateX(100%)';

  const transitionClass =
    isDragging || prefersReducedMotion
      ? 'transition-none'
      : 'transition-transform duration-200 ease-out';

  const backdropTransitionClass = prefersReducedMotion
    ? 'transition-none'
    : 'transition-opacity duration-200 ease-out';

  return (
    <div
      className="md:hidden fixed inset-0 z-50"
      role="presentation"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 bg-black/75 backdrop-blur-[2px] ${backdropTransitionClass} ${
          entered ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Right-side RTL Slide-in Drawer */}
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="القائمة الرئيسية"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{ transform: panelTransform }}
        className={`fixed inset-y-0 right-0 w-[min(86vw,320px)] h-dvh bg-[#070709] border-l border-zinc-800/90 shadow-2xl flex flex-col pt-safe pb-safe pr-safe ${transitionClass}`}
      >
        {/* Top User Header + Close Button */}
        <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {userProfile.photoUrl ? (
              <img
                src={userProfile.photoUrl}
                alt={userProfile.fullName}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-full object-cover border border-[#C9A84C]/35 shrink-0"
              />
            ) : (
              <span className="w-10 h-10 rounded-full bg-zinc-900 border border-[#C9A84C]/35 text-sm font-bold text-[#C9A84C] flex items-center justify-center shrink-0">
                {userProfile.fullName.slice(0, 1)}
              </span>
            )}
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">
                {userProfile.fullName}
              </p>
              <p className="text-xs text-zinc-400 truncate">
                {ROLE_LABELS_AR[userProfile.role]}
                {isSuperAdmin ? ' · مدير النظام' : ''}
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="إغلاق القائمة"
            className="h-11 w-11 shrink-0 rounded-lg text-zinc-300 hover:bg-zinc-900 hover:text-white active:bg-zinc-800 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Navigation (Single source: src/config/navigation.ts) */}
        <nav
          aria-label="أقسام التطبيق"
          className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 space-y-4"
        >
          {/* Primary Routes */}
          {primaryRoutes.length > 0 && (
            <div className="space-y-1">
              {primaryRoutes.map((item) => renderRouteItem(item))}
            </div>
          )}

          {/* Grouped Collapsible Sections */}
          {sections.map((section) => {
            const groupOpen = isGroupOpen(section.id);
            const groupBadgeSum = section.items.reduce(
              (sum, item) => sum + getBadgeCountForRoute(item, badges),
              0
            );

            return (
              <div key={section.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleGroup(section.id)}
                  aria-expanded={groupOpen}
                  className="w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between gap-2 text-xs font-bold text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/50 transition-colors cursor-pointer"
                >
                  <span className="truncate">{section.label}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    {!groupOpen && groupBadgeSum > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                        {formatBadge(groupBadgeSum)}
                      </span>
                    )}
                    <ChevronDown
                      className={`w-4 h-4 transition-transform duration-150 ${
                        groupOpen ? 'rotate-0' : 'rotate-90'
                      }`}
                    />
                  </span>
                </button>
                {groupOpen && (
                  <div className="space-y-1">
                    {section.items.map((item) => renderRouteItem(item))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Standalone Account Route */}
          {profileRoute && (
            <div className="pt-2 border-t border-zinc-800/70 space-y-1">
              {renderRouteItem(profileRoute)}
            </div>
          )}
        </nav>

        {/* Pinned Logout Footer */}
        <div className="p-3 border-t border-zinc-800/80 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full min-h-[44px] px-3 rounded-lg flex items-center gap-3 text-sm font-semibold text-zinc-200 hover:bg-[#A52A2A]/15 hover:text-[#e05252] active:bg-[#A52A2A]/25 transition-colors cursor-pointer"
          >
            <LogOut className="w-5 h-5 shrink-0" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    </div>
  );
};
