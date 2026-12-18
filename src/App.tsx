import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  BarChart3,
  Bell,
  CalendarDays,
  Contact,
  CreditCard,
  Dumbbell,
  Gift,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  QrCode,
  RotateCcw,
  Settings,
  ShieldCheck,
  Ticket,
  Trophy,
  UserCheck,
  UserCircle,
  UserPlus,
  Users,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import {
  FirstRunSetupScreen,
  ForcedPasswordChangeScreen,
  LoginScreen,
} from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/OfflineBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import type { Phase1Tab } from './components/RoleOverviewView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { subscribeNewJoinRequestsCount } from './services/joinRequestsService';
import { subscribeMyUnreadNotificationCount } from './services/notificationsService';
import { ROLE_LABELS_AR } from './types/auth';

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
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const NotificationsView = lazy(() =>
  import('./components/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);

interface NavItem {
  id: Phase1Tab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ViewLoadingFallback: React.FC = () => (
  <div className="space-y-4 py-4 animate-pulse">
    <div className="h-7 w-48 rounded bg-zinc-900" />
    <div className="h-4 w-72 rounded bg-zinc-900" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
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
  const [activeTab, setActiveTab] = useState<Phase1Tab>('overview');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [summaryVersion, setSummaryVersion] = useState(0);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [newJoinRequestsCount, setNewJoinRequestsCount] = useState(0);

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

  const navItems: NavItem[] = useMemo(() => {
    if (!userProfile) return [];
    const membersLabel =
      userProfile.role === 'coach'
        ? 'متدربوك'
        : userProfile.role === 'trainee'
          ? 'عضويتي'
          : 'الأعضاء';

    const items: NavItem[] = [
      {
        id: 'overview',
        label: userProfile.role === 'trainee' || userProfile.role === 'coach' ? 'بوابتي' : 'الرئيسية',
        icon: LayoutDashboard,
      },
      { id: 'attendance', label: 'الحضور', icon: QrCode },
      { id: 'members', label: membersLabel, icon: Contact },
      { id: 'subscriptions', label: 'الاشتراكات', icon: CreditCard },
      { id: 'schedule', label: 'الجدول', icon: CalendarDays },
    ];
    if (userProfile.role === 'admin' || userProfile.role === 'staff') {
      items.push(
        { id: 'joinRequests', label: 'طلبات الانضمام', icon: UserPlus },
        { id: 'finance', label: 'المالية', icon: Wallet },
        { id: 'coaches', label: 'المدربون', icon: UserCheck },
        { id: 'reports', label: 'التقارير', icon: BarChart3 }
      );
    } else if (userProfile.role === 'coach') {
      items.push({ id: 'earnings', label: 'مستحقاتي', icon: Banknote });
    }
    items.push(
      { id: 'exercises', label: 'التمارين', icon: Video },
      { id: 'community', label: 'التحديات', icon: Trophy },
      ...(userProfile.role !== 'coach'
        ? [{ id: 'rewards' as Phase1Tab, label: 'المكافآت', icon: Gift }]
        : []),
      { id: 'sports', label: 'الأنشطة', icon: Dumbbell },
      { id: 'plans', label: 'الباقات', icon: Ticket },
      { id: 'notifications', label: 'الإشعارات', icon: Bell }
    );
    if (userProfile.role === 'admin') {
      items.push(
        { id: 'users', label: 'الحسابات', icon: Users },
        { id: 'audit', label: 'التدقيق', icon: ShieldCheck },
        { id: 'settings', label: 'الإعدادات', icon: Settings }
      );
    } else if (userProfile.role === 'staff') {
      items.push({ id: 'users', label: 'الحسابات', icon: Users });
    }
    items.push({ id: 'profile', label: 'ملفي', icon: UserCircle });
    return items;
  }, [userProfile]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMoreOpen]);

  const safeTab = navItems.some((item) => item.id === activeTab) ? activeTab : 'overview';
  const hasOverflowNav = navItems.length > 5;
  const primaryMobileNav = hasOverflowNav ? navItems.slice(0, 4) : navItems;
  const overflowMobileNav = hasOverflowNav ? navItems.slice(4) : [];
  const isOverflowTabActive = overflowMobileNav.some((item) => item.id === safeTab);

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

  const gymName = settings?.gymName || 'LIFE STYLE GYM';

  return (
    <div className="min-h-dvh bg-black text-white flex flex-col lg:flex-row">
      {/* Desktop Sidebar at lg+ (1024px+ up to 1920px+) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 xl:w-72 shrink-0 border-l border-zinc-900 bg-[#070709] sticky top-0 h-dvh pt-safe pb-safe">
        <div className="h-16 px-5 flex items-center border-b border-zinc-900">
          <BrandLogo size="sm" responsiveCompact={false} />
        </div>

        <nav className="flex-1 p-3.5 space-y-1 overflow-y-auto" aria-label="التنقل الرئيسي">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = safeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 rounded-lg flex items-center gap-3 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#C9A84C] text-black font-bold'
                    : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate flex-1 text-right">{item.label}</span>
                {item.id === 'notifications' && unreadNotifCount > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                      active ? 'bg-black/25 text-black' : 'bg-[#A52A2A] text-white'
                    }`}
                  >
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
                {item.id === 'joinRequests' && newJoinRequestsCount > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                      active ? 'bg-black/25 text-black' : 'bg-[#A52A2A] text-white'
                    }`}
                  >
                    {newJoinRequestsCount > 99 ? '99+' : newJoinRequestsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-zinc-900 space-y-3">
          <div className="flex items-center gap-3">
            {userProfile.photoUrl ? (
              <img
                src={userProfile.photoUrl}
                alt={userProfile.fullName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-zinc-800 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs font-bold text-[#C9A84C] shrink-0">
                {userProfile.fullName.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white truncate">{userProfile.fullName}</p>
              <p className="text-[11px] text-zinc-400 truncate">
                {ROLE_LABELS_AR[userProfile.role]}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="w-full min-h-[40px] px-3 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-300 hover:text-[#e05252] hover:border-[#A52A2A]/60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Compact Top Bar with safe-area top/horizontal insets */}
        <header className="sticky top-0 z-30 pt-safe px-safe border-b border-zinc-900 bg-black/90 backdrop-blur-md">
          <div className="h-14 lg:h-16 px-3 min-[360px]:px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 max-w-[1600px] mx-auto w-full">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="lg:hidden">
                <BrandLogo size="sm" responsiveCompact />
              </div>
              <span className="hidden lg:inline text-sm font-semibold text-zinc-300 truncate">
                {navItems.find((i) => i.id === safeTab)?.label}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('notifications');
                  setMobileMoreOpen(false);
                }}
                aria-label={
                  unreadNotifCount > 0
                    ? `الإشعارات (${unreadNotifCount} غير مقروء)`
                    : 'الإشعارات'
                }
                className={`relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  safeTab === 'notifications'
                    ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                    : 'border-zinc-800 bg-[#0b0b0d] text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C]'
                }`}
              >
                <Bell className="w-4 h-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#A52A2A] text-white text-[10px] font-black flex items-center justify-center tabular-nums">
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </button>
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={() => void logout()}
                className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-300 hover:text-[#e05252] cursor-pointer"
                aria-label="تسجيل الخروج"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Active View Content (fluid up to 1600px on 1920px+ screens) */}
        <main className="flex-1 w-full max-w-[1600px] mx-auto px-3 min-[360px]:px-4 sm:px-6 lg:px-8 py-5 sm:py-6 bottom-nav-offset lg:pb-10 px-safe min-w-0">
          <Suspense fallback={<ViewLoadingFallback />}>
            {safeTab === 'overview' &&
              (userProfile.role === 'trainee' ? (
                <TraineePortalView
                  userProfile={userProfile}
                  settings={settings}
                  onNavigate={setActiveTab}
                />
              ) : userProfile.role === 'coach' ? (
                <CoachPortalView
                  userProfile={userProfile}
                  settings={settings}
                  onNavigate={setActiveTab}
                />
              ) : (
                <RoleOverviewView
                  userProfile={userProfile}
                  gymName={gymName}
                  onNavigate={setActiveTab}
                  summaryVersion={summaryVersion}
                  newJoinRequestsCount={newJoinRequestsCount}
                />
              ))}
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
              />
            )}
            {safeTab === 'joinRequests' &&
              (userProfile.role === 'admin' || userProfile.role === 'staff') && (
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
              (userProfile.role === 'admin' || userProfile.role === 'staff') && (
                <FinanceView currentUser={userProfile} settings={settings} />
              )}
            {safeTab === 'earnings' && userProfile.role === 'coach' && (
              <CoachEarningsView currentUser={userProfile} settings={settings} />
            )}
            {safeTab === 'coaches' &&
              (userProfile.role === 'admin' || userProfile.role === 'staff') && (
                <CoachesView
                  currentUser={userProfile}
                  onDataChanged={() => setSummaryVersion((v) => v + 1)}
                />
              )}
            {safeTab === 'reports' &&
              (userProfile.role === 'admin' || userProfile.role === 'staff') && (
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
            {safeTab === 'users' && userProfile.role !== 'trainee' && (
              <UsersManagementView
                currentUser={userProfile}
                onDataChanged={() => setSummaryVersion((v) => v + 1)}
              />
            )}
            {safeTab === 'audit' && userProfile.role === 'admin' && <AuditLogView />}
            {safeTab === 'settings' && userProfile.role === 'admin' && (
              <SettingsView adminProfile={userProfile} />
            )}
            {safeTab === 'notifications' && (
              <NotificationsView currentUser={userProfile} onNavigate={setActiveTab} />
            )}
            {safeTab === 'profile' && <ProfileView userProfile={userProfile} />}
          </Suspense>
        </main>
      </div>

      {/* Mobile & Tablet (< lg) Fixed Bottom Navigation with safe-area bottom inset */}
      <nav
        aria-label="التنقل السريع"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe px-safe border-t border-zinc-900 bg-black/95 backdrop-blur-md"
      >
        <div className="h-16 flex items-center justify-around gap-0.5 px-1 min-[360px]:px-2 max-w-2xl mx-auto">
          {primaryMobileNav.map((item) => {
            const Icon = item.icon;
            const active = safeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMoreOpen(false);
                }}
                className={`min-h-[44px] flex-1 min-w-[44px] px-1 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  active ? 'text-[#C9A84C]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="text-[10px] font-semibold truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}

          {hasOverflowNav && (
            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              aria-expanded={mobileMoreOpen}
              aria-haspopup="dialog"
              className={`min-h-[44px] flex-1 min-w-[44px] px-1 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                isOverflowTabActive || mobileMoreOpen
                  ? 'text-[#C9A84C]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <MoreHorizontal className="w-5 h-5 shrink-0" />
              <span className="text-[10px] font-semibold truncate max-w-full">المزيد</span>
            </button>
          )}
        </div>
      </nav>

      {/* Mobile More Navigation Sheet (top-scrolling on short screens, Escape-dismissible) */}
      {mobileMoreOpen && hasOverflowNav && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-more-nav-title"
          className="lg:hidden fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMoreOpen(false);
          }}
        >
          <div className="min-h-full flex items-start justify-center py-6">
            <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3.5 border-b border-zinc-900">
                <h2 id="mobile-more-nav-title" className="text-sm font-bold text-white">
                  الأقسام الإضافية
                </h2>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  aria-label="إغلاق القائمة"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 grid grid-cols-1 min-[320px]:grid-cols-2 gap-2">
                {overflowMobileNav.map((item) => {
                  const Icon = item.icon;
                  const active = safeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMoreOpen(false);
                      }}
                      className={`min-h-[48px] px-3.5 rounded-lg border flex items-center gap-2.5 text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                          : 'border-zinc-900 bg-black text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate flex-1 text-right">{item.label}</span>
                      {item.id === 'notifications' && unreadNotifCount > 0 && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                            active ? 'bg-black/25 text-black' : 'bg-[#A52A2A] text-white'
                          }`}
                        >
                          {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                        </span>
                      )}
                      {item.id === 'joinRequests' && newJoinRequestsCount > 0 && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                            active ? 'bg-black/25 text-black' : 'bg-[#A52A2A] text-white'
                          }`}
                        >
                          {newJoinRequestsCount > 99 ? '99+' : newJoinRequestsCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <WorkspaceShell />
        <OfflineBanner />
      </AuthProvider>
    </ErrorBoundary>
  );
}
