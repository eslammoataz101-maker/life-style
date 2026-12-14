import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  LayoutDashboard,
  LogOut,
  RotateCcw,
  Settings,
  ShieldCheck,
  UserCircle,
  Users,
} from 'lucide-react';
import { AuditLogView } from './components/AuditLogView';
import {
  FirstRunSetupScreen,
  ForcedPasswordChangeScreen,
  LoginScreen,
} from './components/AuthGate';
import { BrandLogo } from './components/BrandLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/OfflineBanner';
import { ProfileView } from './components/ProfileView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RoleOverviewView, type Phase1Tab } from './components/RoleOverviewView';
import { SettingsView } from './components/SettingsView';
import { UsersManagementView } from './components/UsersManagementView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ROLE_LABELS_AR } from './types/auth';

interface NavItem {
  id: Phase1Tab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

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
  const [summaryVersion, setSummaryVersion] = useState(0);

  const navItems: NavItem[] = useMemo(() => {
    if (!userProfile) return [];
    const items: NavItem[] = [
      { id: 'overview', label: 'الرئيسية', icon: LayoutDashboard },
    ];
    if (userProfile.role === 'admin') {
      items.push(
        { id: 'users', label: 'الحسابات', icon: Users },
        { id: 'audit', label: 'سجل التدقيق', icon: ShieldCheck },
        { id: 'settings', label: 'الإعدادات', icon: Settings }
      );
    } else if (userProfile.role === 'staff') {
      items.push({ id: 'users', label: 'الأعضاء والمدربون', icon: Users });
    } else if (userProfile.role === 'coach') {
      items.push({ id: 'users', label: 'متدربوك', icon: Users });
    }
    items.push({ id: 'profile', label: 'ملفي', icon: UserCircle });
    return items;
  }, [userProfile]);

  // Ensure activeTab stays valid if role changes
  const safeTab = navItems.some((item) => item.id === activeTab) ? activeTab : 'overview';

  if (initError) {
    return (
      <div className="min-h-dvh bg-black text-white flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-[#A52A2A]/60 bg-[#0b0b0d] p-6 space-y-5 text-center">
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
      <div className="min-h-dvh bg-black text-white flex flex-col items-center justify-center gap-4 p-6">
        <BrandLogo size="lg" />
        <p className="text-xs text-zinc-400">جارٍ التحقق من الجلسة والاتصال الآمن...</p>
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
    <div className="min-h-dvh bg-black text-white flex flex-col md:flex-row">
      {/* Desktop Sidebar (RTL Right) */}
      <aside className="hidden md:flex md:flex-col md:w-64 shrink-0 border-l border-zinc-900 bg-[#070709] sticky top-0 h-dvh">
        <div className="h-16 px-5 flex items-center border-b border-zinc-900">
          <BrandLogo size="sm" />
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
                <span className="truncate">{item.label}</span>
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
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-30 h-14 md:h-16 px-4 sm:px-6 lg:px-8 border-b border-zinc-900 bg-black/90 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="md:hidden">
              <BrandLogo size="sm" />
            </div>
            <span className="hidden md:inline text-sm font-semibold text-zinc-300 truncate">
              {navItems.find((i) => i.id === safeTab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => void logout()}
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-zinc-800 text-zinc-300 hover:text-[#e05252] cursor-pointer"
              aria-label="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Active View Content */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10">
          {safeTab === 'overview' && (
            <RoleOverviewView
              userProfile={userProfile}
              gymName={gymName}
              onNavigate={setActiveTab}
              summaryVersion={summaryVersion}
            />
          )}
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
          {safeTab === 'profile' && <ProfileView userProfile={userProfile} />}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (Thumb Zone) */}
      <nav
        aria-label="التنقل السريع"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 border-t border-zinc-900 bg-black/95 backdrop-blur-md flex items-center justify-around px-2"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = safeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[44px] min-w-[52px] px-2 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'text-[#C9A84C]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-semibold whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>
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
