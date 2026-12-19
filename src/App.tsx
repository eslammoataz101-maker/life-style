import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Bell, Menu, RotateCcw, Search } from 'lucide-react';
import {
  FirstRunSetupScreen,
  ForcedPasswordChangeScreen,
  LoginScreen,
} from './components/AuthGate';
import { BottomNav } from './components/BottomNav';
import { BrandLogo } from './components/BrandLogo';
import { DesktopSiteBanner } from './components/DesktopSiteBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalSearchSheet } from './components/GlobalSearchSheet';
import { HeaderAvatarMenu } from './components/HeaderAvatarMenu';
import { MobileNavDrawer } from './components/MobileNavDrawer';
import { OfflineBanner } from './components/OfflineBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SidebarNav } from './components/SidebarNav';
import {
  type AppRouteId,
  type NavBadges,
  assertPhoneNavParity,
  getRouteConfig,
  getRouteHash,
  getRouteLabel,
  isRouteAllowed,
  loadLastVisitedRoute,
  parseRouteFromLocation,
  saveLastVisitedRoute,
} from './config/navigation';
import { hasPermission } from './config/permissions';
import { AuthProvider, useAuth } from './context/AuthContext';
import { subscribeNewJoinRequestsCount } from './services/joinRequestsService';
import { subscribeMyUnreadNotificationCount } from './services/notificationsService';

// Code-split workspace views for smaller initial JS payload
const RoleOverviewView = lazy(() =>
  import('./components/RoleOverviewView').then((m) => ({ default: m.RoleOverviewView }))
);
const TraineePortalView = lazy(() =>
  import('./components/TraineePortalView').then((m) => ({ default: m.TraineePortalView }))
);
const CoachPortalView = lazy(() =>
  import('./components/CoachPortalView').then((m) => ({ default: m.CoachPortalView }))
);
const AttendanceView = lazy(() =>
  import('./components/AttendanceView').then((m) => ({ default: m.AttendanceView }))
);
const MembersView = lazy(() =>
  import('./components/MembersView').then((m) => ({ default: m.MembersView }))
);
const JoinRequestsView = lazy(() =>
  import('./components/JoinRequestsView').then((m) => ({ default: m.JoinRequestsView }))
);
const SubscriptionsView = lazy(() =>
  import('./components/SubscriptionsView').then((m) => ({ default: m.SubscriptionsView }))
);
const CoachesView = lazy(() =>
  import('./components/CoachesView').then((m) => ({ default: m.CoachesView }))
);
const ScheduleView = lazy(() =>
  import('./components/ScheduleView').then((m) => ({ default: m.ScheduleView }))
);
const FinanceView = lazy(() =>
  import('./components/FinanceView').then((m) => ({ default: m.FinanceView }))
);
const CoachEarningsView = lazy(() =>
  import('./components/CoachEarningsView').then((m) => ({ default: m.CoachEarningsView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const ExerciseLibraryView = lazy(() =>
  import('./components/ExerciseLibraryView').then((m) => ({ default: m.ExerciseLibraryView }))
);
const CommunityView = lazy(() =>
  import('./components/CommunityView').then((m) => ({ default: m.CommunityView }))
);
const RewardsView = lazy(() =>
  import('./components/RewardsView').then((m) => ({ default: m.RewardsView }))
);
const SportsView = lazy(() =>
  import('./components/SportsView').then((m) => ({ default: m.SportsView }))
);
const PlansView = lazy(() =>
  import('./components/PlansView').then((m) => ({ default: m.PlansView }))
);
const UsersManagementView = lazy(() =>
  import('./components/UsersManagementView').then((m) => ({ default: m.UsersManagementView }))
);
const AuditLogView = lazy(() =>
  import('./components/AuditLogView').then((m) => ({ default: m.AuditLogView }))
);
const RecycleBinView = lazy(() =>
  import('./components/RecycleBinView').then((m) => ({ default: m.RecycleBinView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const NotificationsView = lazy(() =>
  import('./components/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);
const MoreView = lazy(() =>
  import('./components/MoreView').then((m) => ({ default: m.MoreView }))
);

const ViewLoadingFallback: React.FC = () => (
  <div className="space-y-4 py-2 animate-pulse">
    <div className="h-7 w-44 rounded-lg bg-zinc-900" />
    <div className="h-4 w-64 rounded-lg bg-zinc-900" />
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="h-24 rounded-xl bg-[#0b0b0d] border border-zinc-900" />
      ))}
    </div>
  </div>
);

const WorkspaceShell: React.FC = () => {
  const {
    authReady,
    userProfile,
    settings,
    systemInitialized,
    initError,
    logout,
    refreshSystemState,
  } = useAuth();
  const [activeTab, setActiveTab] = useState<AppRouteId>('overview');
  const [lastContentTab, setLastContentTab] = useState<AppRouteId>('overview');
  const [summaryVersion, setSummaryVersion] = useState(0);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [newJoinRequestsCount, setNewJoinRequestsCount] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null);
  const hydratedUidRef = useRef<string | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  // Dev-time reachability check: log an error if any allowed route cannot be reached on phones
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (['admin', 'staff', 'coach', 'trainee'] as const).forEach((role) => {
      assertPhoneNavParity(role);
    });
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV || !userProfile) return;
    assertPhoneNavParity(userProfile.role, undefined, userProfile);
  }, [userProfile]);

  const badges: NavBadges = useMemo(
    () => ({
      newJoinRequests: newJoinRequestsCount,
      unreadNotifications: unreadNotifCount,
    }),
    [newJoinRequestsCount, unreadNotifCount]
  );

  // Subscribe to badge counters for authorized users
  useEffect(() => {
    if (!userProfile || !userProfile.active || userProfile.mustChangePassword) {
      setUnreadNotifCount(0);
      setNewJoinRequestsCount(0);
      return;
    }
    const unsubNotif = subscribeMyUnreadNotificationCount(userProfile, setUnreadNotifCount);
    const unsubLeads = subscribeNewJoinRequestsCount(userProfile, setNewJoinRequestsCount);
    return () => {
      unsubNotif();
      unsubLeads();
    };
  }, [userProfile]);

  // Restore initial route once per authenticated user: URL hash > last visited route > overview
  useEffect(() => {
    if (!userProfile || !userProfile.active || userProfile.mustChangePassword) {
      hydratedUidRef.current = null;
      return;
    }
    if (hydratedUidRef.current === userProfile.uid) return;
    hydratedUidRef.current = userProfile.uid;

    const isWide =
      typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;

    const fromHash = parseRouteFromLocation();
    const fromStorage = loadLastVisitedRoute(userProfile.uid);

    let initial: AppRouteId = 'overview';
    if (fromHash && isRouteAllowed(fromHash, userProfile.role, undefined, userProfile)) {
      initial = fromHash === 'more' && isWide ? 'overview' : fromHash;
    } else if (fromStorage && isRouteAllowed(fromStorage, userProfile.role, undefined, userProfile)) {
      initial = fromStorage === 'more' && isWide ? 'overview' : fromStorage;
    }

    setActiveTab(initial);
    setLastContentTab(initial !== 'more' ? initial : 'overview');
    const targetHash = getRouteHash(initial);
    if (typeof window !== 'undefined' && window.location.hash !== targetHash) {
      window.history.replaceState({ route: initial }, '', targetHash);
    }
  }, [userProfile]);

  // Sync route changes with browser Back/Forward and hash deep links
  useEffect(() => {
    if (!userProfile || !userProfile.active || userProfile.mustChangePassword) return;
    const handleHistoryChange = () => {
      const parsed = parseRouteFromLocation();
      if (!parsed) {
        setActiveTab('overview');
        return;
      }
      if (!isRouteAllowed(parsed, userProfile.role, undefined, userProfile)) {
        setActiveTab('overview');
        return;
      }
      const isWide = window.matchMedia('(min-width: 768px)').matches;
      const resolved = parsed === 'more' && isWide ? 'overview' : parsed;
      setActiveTab(resolved);
      if (resolved !== 'more') {
        setLastContentTab(resolved);
      }
    };
    window.addEventListener('popstate', handleHistoryChange);
    window.addEventListener('hashchange', handleHistoryChange);
    return () => {
      window.removeEventListener('popstate', handleHistoryChange);
      window.removeEventListener('hashchange', handleHistoryChange);
    };
  }, [userProfile]);

  // If viewport grows to md+ while on mobile-only "more", gracefully switch to overview
  useEffect(() => {
    if (!userProfile || typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const handleChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setActiveTab((prev) => {
          if (prev !== 'more') return prev;
          window.history.replaceState({ route: 'overview' }, '', getRouteHash('overview'));
          return 'overview';
        });
      }
    };
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, [userProfile]);

  const navigateTo = useCallback(
    (tab: AppRouteId) => {
      if (!userProfile) return;
      const target: AppRouteId = isRouteAllowed(tab, userProfile.role, undefined, userProfile)
        ? tab
        : 'overview';
      setActiveTab(target);
      if (target !== 'more') {
        setLastContentTab(target);
      }
      saveLastVisitedRoute(userProfile.uid, target);
      if (typeof window !== 'undefined') {
        const nextHash = getRouteHash(target);
        if (window.location.hash !== nextHash) {
          window.history.pushState({ route: target }, '', nextHash);
        }
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [userProfile]
  );

  // Global Ctrl+K / Cmd+K shortcut for search sheet
  useEffect(() => {
    if (!userProfile || !userProfile.active || userProfile.mustChangePassword) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [userProfile]);

  const handleOpenMemberFromSearch = useCallback(
    (memberId: string) => {
      setPendingMemberId(memberId);
      navigateTo('members');
    },
    [navigateTo]
  );

  const handlePendingMemberHandled = useCallback(() => {
    setPendingMemberId(null);
  }, []);

  if (initError) {
    return (
      <div className="min-h-dvh bg-black text-white flex items-center justify-center p-4 sm:p-6 pt-safe pb-safe">
        <div className="w-full max-w-md rounded-xl border border-[#A52A2A]/60 bg-[#0b0b0d] p-5 sm:p-6 space-y-5 text-center">
          <AlertCircle className="w-10 h-10 text-[#e05252] mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-white">تعذر الاتصال بقاعدة البيانات</h1>
            <p className="text-sm text-zinc-400 leading-relaxed">{initError}</p>
          </div>
          <button
            type="button"
            onClick={() => void refreshSystemState()}
            className="w-full min-h-[44px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      </div>
    );
  }

  if (!authReady || systemInitialized === null) {
    return (
      <div className="min-h-dvh bg-black text-white flex flex-col items-center justify-center gap-4 p-6 pt-safe pb-safe">
        <BrandLogo size="lg" fullEmblem />
        <p className="text-xs text-zinc-400 text-center">جارٍ التحقق من الجلسة والاتصال الآمن...</p>
      </div>
    );
  }

  if (systemInitialized === false && !userProfile) {
    return <FirstRunSetupScreen />;
  }

  if (!userProfile) {
    return <LoginScreen />;
  }

  if (userProfile.mustChangePassword) {
    return <ForcedPasswordChangeScreen />;
  }

  const safeTab: AppRouteId = isRouteAllowed(activeTab, userProfile.role, undefined, userProfile)
    ? activeTab
    : 'overview';
  const activeRouteCfg = getRouteConfig(safeTab);
  const currentPageTitle = activeRouteCfg
    ? getRouteLabel(activeRouteCfg, userProfile.role)
    : 'الرئيسية';
  const gymName = settings?.gymName || 'LIFE STYLE GYM';

  return (
    <div className="min-h-dvh bg-black text-white flex flex-col md:flex-row">
      {/* Tablet & Desktop (md+) Right-side RTL Collapsible Sidebar */}
      <SidebarNav
        userProfile={userProfile}
        activeTab={safeTab}
        badges={badges}
        onNavigate={navigateTo}
      />

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Top Header with Mobile Drawer Trigger, Global Search, Notifications Bell, and Avatar Menu */}
        <header className="sticky top-0 z-30 pt-safe pl-safe max-md:pr-safe border-b border-zinc-800/80 bg-black/90 backdrop-blur-md">
          <div className="h-14 md:h-16 [@media(max-height:499px)]:h-12 px-2.5 min-[360px]:px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 max-w-[1600px] mx-auto w-full">
            <div className="flex items-center gap-1.5 min-[360px]:gap-2 min-w-0">
              <button
                ref={menuBtnRef}
                type="button"
                onClick={() => setMenuOpen(true)}
                aria-label="فتح القائمة"
                aria-expanded={menuOpen}
                aria-haspopup="dialog"
                className="md:hidden h-11 w-11 -mr-1 shrink-0 flex items-center justify-center rounded-lg border border-zinc-800/80 bg-[#0b0b0d] text-zinc-200 hover:border-zinc-700 hover:text-white active:bg-zinc-900 transition-colors cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="md:hidden min-w-0">
                <BrandLogo size="sm" responsiveCompact wordmarkFrom="400" />
              </div>
              <span className="hidden md:inline text-sm font-bold text-zinc-100 truncate">
                {currentPageTitle}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Global Search Trigger (compact icon on mobile, input-like trigger on lg+) */}
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="بحث سريع"
                className="h-10 min-w-[40px] lg:w-56 xl:w-64 px-2.5 lg:px-3 rounded-lg border border-zinc-800/80 bg-[#0b0b0d] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 inline-flex items-center justify-center lg:justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Search className="w-4 h-4 shrink-0" />
                  <span className="hidden lg:inline text-xs truncate">
                    ابحث عن عضو أو صفحة...
                  </span>
                </span>
                <kbd
                  dir="ltr"
                  className="hidden lg:inline-flex items-center rounded border border-zinc-800 px-1.5 py-0.5 text-[10px] font-mono-num text-zinc-500 shrink-0"
                >
                  Ctrl+K
                </kbd>
              </button>

              <PWAInstallButton compact />

              <button
                type="button"
                onClick={() => navigateTo('notifications')}
                aria-label={
                  unreadNotifCount > 0
                    ? `الإشعارات (${unreadNotifCount} غير مقروء)`
                    : 'الإشعارات'
                }
                className={`relative h-10 w-10 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  safeTab === 'notifications'
                    ? 'border-[#C9A84C]/60 bg-[#C9A84C]/12 text-[#C9A84C]'
                    : 'border-zinc-800/80 bg-[#0b0b0d] text-zinc-200 hover:border-zinc-700 hover:text-white'
                }`}
              >
                <Bell className="w-4 h-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </button>

              <HeaderAvatarMenu
                userProfile={userProfile}
                activeTab={safeTab}
                onNavigate={navigateTo}
                onLogout={() => void logout()}
              />
            </div>
          </div>
        </header>

        {/* Active View Content (outer container owns safe-area insets so inner px-* never overrides them) */}
        <main className="flex-1 w-full bottom-nav-offset md:pb-10 pl-safe max-md:pr-safe min-w-0">
          <div className="max-w-[1600px] mx-auto w-full px-3 min-[360px]:px-4 sm:px-6 lg:px-8 py-4 sm:py-6 [@media(max-height:499px)]:py-3 min-w-0">
          <div key={safeTab} className="lsg-page-enter">
            <Suspense fallback={<ViewLoadingFallback />}>
              {safeTab === 'overview' &&
                (userProfile.role === 'trainee' ? (
                  <TraineePortalView
                    userProfile={userProfile}
                    settings={settings}
                    onNavigate={navigateTo}
                  />
                ) : userProfile.role === 'coach' ? (
                  <CoachPortalView
                    userProfile={userProfile}
                    settings={settings}
                    onNavigate={navigateTo}
                  />
                ) : (
                  <RoleOverviewView
                    userProfile={userProfile}
                    gymName={gymName}
                    onNavigate={navigateTo}
                    summaryVersion={summaryVersion}
                    newJoinRequestsCount={newJoinRequestsCount}
                  />
                ))}
              {safeTab === 'more' && (
                <div className="md:hidden">
                  <MoreView
                    role={userProfile.role}
                    userProfile={userProfile}
                    currentContentTab={lastContentTab}
                    badges={badges}
                    onNavigate={navigateTo}
                  />
                </div>
              )}
              {safeTab === 'attendance' && (
                <AttendanceView
                  currentUser={userProfile}
                  settings={settings}
                  onDataChanged={() => setSummaryVersion((v) => v + 1)}
                />
              )}
              {safeTab === 'members' && (
                <MembersView
                  currentUser={userProfile}
                  onDataChanged={() => setSummaryVersion((v) => v + 1)}
                  initialMemberId={pendingMemberId}
                  onInitialMemberHandled={handlePendingMemberHandled}
                />
              )}
              {safeTab === 'joinRequests' &&
                hasPermission(userProfile, 'joinRequests.manage') && (
                  <JoinRequestsView
                    currentUser={userProfile}
                    settings={settings}
                    onDataChanged={() => setSummaryVersion((v) => v + 1)}
                  />
                )}
              {safeTab === 'subscriptions' && (
                <SubscriptionsView
                  currentUser={userProfile}
                  settings={settings}
                  onDataChanged={() => setSummaryVersion((v) => v + 1)}
                />
              )}
              {safeTab === 'schedule' && (
                <ScheduleView
                  currentUser={userProfile}
                  onDataChanged={() => setSummaryVersion((v) => v + 1)}
                />
              )}
              {safeTab === 'finance' &&
                isRouteAllowed('finance', userProfile.role, undefined, userProfile) && (
                  <FinanceView currentUser={userProfile} settings={settings} />
                )}
              {safeTab === 'earnings' && userProfile.role === 'coach' && (
                <CoachEarningsView currentUser={userProfile} settings={settings} />
              )}
              {safeTab === 'coaches' &&
                isRouteAllowed('coaches', userProfile.role, undefined, userProfile) && (
                  <CoachesView
                    currentUser={userProfile}
                    onDataChanged={() => setSummaryVersion((v) => v + 1)}
                  />
                )}
              {safeTab === 'reports' &&
                isRouteAllowed('reports', userProfile.role, undefined, userProfile) && (
                  <ReportsView currentUser={userProfile} />
                )}
              {safeTab === 'exercises' && <ExerciseLibraryView currentUser={userProfile} />}
              {safeTab === 'community' && <CommunityView currentUser={userProfile} />}
              {safeTab === 'rewards' && userProfile.role !== 'coach' && (
                <RewardsView
                  currentUser={userProfile}
                  onDataChanged={() => setSummaryVersion((v) => v + 1)}
                />
              )}
              {safeTab === 'sports' && <SportsView currentUser={userProfile} />}
              {safeTab === 'plans' && <PlansView currentUser={userProfile} />}
              {safeTab === 'users' &&
                userProfile.role !== 'trainee' &&
                isRouteAllowed('users', userProfile.role, undefined, userProfile) && (
                  <UsersManagementView
                    currentUser={userProfile}
                    onDataChanged={() => setSummaryVersion((v) => v + 1)}
                  />
                )}
              {safeTab === 'audit' && hasPermission(userProfile, 'audit.view') && (
                <AuditLogView />
              )}
              {safeTab === 'recycleBin' &&
                isRouteAllowed('recycleBin', userProfile.role, undefined, userProfile) && (
                  <RecycleBinView currentUser={userProfile} />
                )}
              {safeTab === 'settings' && hasPermission(userProfile, 'settings.manage') && (
                <SettingsView adminProfile={userProfile} onNavigate={navigateTo} />
              )}
              {safeTab === 'notifications' && (
                <NotificationsView currentUser={userProfile} onNavigate={navigateTo} />
              )}
              {safeTab === 'profile' && <ProfileView userProfile={userProfile} />}
            </Suspense>
          </div>
          </div>
        </main>
      </div>

      {/* Mobile (< md) Right-side RTL Slide-in Drawer */}
      <MobileNavDrawer
        open={menuOpen}
        userProfile={userProfile}
        activeTab={safeTab}
        badges={badges}
        returnFocusRef={menuBtnRef}
        onClose={() => setMenuOpen(false)}
        onNavigate={navigateTo}
        onLogout={() => void logout()}
      />

      {/* Mobile (< md) Equal-Width Bottom Navigation */}
      <BottomNav
        role={userProfile.role}
        userProfile={userProfile}
        activeTab={safeTab}
        badges={badges}
        onNavigate={navigateTo}
      />

      {/* Global Quick Search Sheet (Header button / Ctrl+K) */}
      <GlobalSearchSheet
        open={searchOpen}
        userProfile={userProfile}
        onClose={() => setSearchOpen(false)}
        onNavigate={navigateTo}
        onOpenMember={handleOpenMemberFromSearch}
      />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <DesktopSiteBanner />
        <WorkspaceShell />
        <OfflineBanner />
      </AuthProvider>
    </ErrorBoundary>
  );
}
