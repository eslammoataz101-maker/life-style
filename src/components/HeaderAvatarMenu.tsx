import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, LogOut, Settings, UserCircle } from 'lucide-react';
import type { AppRouteId } from '../config/navigation';
import { hasPermission, isSuperAdminUser } from '../config/permissions';
import { ROLE_LABELS_AR, type UserAccount } from '../types/auth';

interface HeaderAvatarMenuProps {
  userProfile: UserAccount;
  activeTab: AppRouteId;
  onNavigate: (tab: AppRouteId) => void;
  onLogout: () => void;
}

export const HeaderAvatarMenu: React.FC<HeaderAvatarMenuProps> = ({
  userProfile,
  activeTab,
  onNavigate,
  onLogout,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const canOpenSettings = hasPermission(userProfile, 'settings.manage');
  const isSuperAdmin = isSuperAdminUser(userProfile);

  const handleSelect = (tab: AppRouteId) => {
    setOpen(false);
    onNavigate(tab);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="قائمة الحساب"
        className={`h-10 px-1.5 sm:pl-2 sm:pr-1.5 rounded-lg border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
          open || activeTab === 'profile'
            ? 'border-[#C9A84C]/55 bg-[#C9A84C]/10'
            : 'border-zinc-800/80 bg-[#0b0b0d] hover:border-zinc-700'
        }`}
      >
        {userProfile.photoUrl ? (
          <img
            src={userProfile.photoUrl}
            alt={userProfile.fullName}
            referrerPolicy="no-referrer"
            className="w-7 h-7 rounded-full object-cover shrink-0"
          />
        ) : (
          <span className="w-7 h-7 rounded-full bg-zinc-800 text-xs font-bold text-[#C9A84C] flex items-center justify-center shrink-0">
            {userProfile.fullName.slice(0, 1)}
          </span>
        )}
        <ChevronDown
          className={`hidden sm:block w-3.5 h-3.5 text-zinc-400 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="خيارات الحساب"
          className="absolute left-0 top-full mt-2 w-60 rounded-xl border border-zinc-800 bg-[#0b0b0d] shadow-2xl overflow-hidden z-50"
        >
          {/* User Identity Header */}
          <div className="px-4 py-3 border-b border-zinc-800/70">
            <p className="text-sm font-bold text-white truncate">
              {userProfile.fullName}
            </p>
            <p className="text-xs text-zinc-400 truncate mt-0.5">
              {ROLE_LABELS_AR[userProfile.role]}
              {isSuperAdmin ? ' · مدير النظام' : ''}
            </p>
          </div>

          <div className="p-1.5 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => handleSelect('profile')}
              className={`w-full min-h-[42px] px-3 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                activeTab === 'profile'
                  ? 'bg-[#C9A84C]/12 text-[#C9A84C]'
                  : 'text-zinc-200 hover:bg-zinc-900 hover:text-white'
              }`}
            >
              <UserCircle className="w-4 h-4 shrink-0" />
              <span>ملفي الشخصي</span>
            </button>

            {canOpenSettings && (
              <button
                type="button"
                role="menuitem"
                onClick={() => handleSelect('settings')}
                className={`w-full min-h-[42px] px-3 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'settings'
                    ? 'bg-[#C9A84C]/12 text-[#C9A84C]'
                    : 'text-zinc-200 hover:bg-zinc-900 hover:text-white'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span>الإعدادات</span>
              </button>
            )}
          </div>

          <div className="border-t border-zinc-800/70 p-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className="w-full min-h-[42px] px-3 rounded-lg flex items-center gap-2.5 text-sm font-semibold text-zinc-300 hover:bg-[#A52A2A]/15 hover:text-[#e05252] transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
