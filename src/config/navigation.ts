import type { ComponentType } from 'react';
import {
  Banknote,
  BarChart3,
  Bell,
  CalendarDays,
  Contact,
  CreditCard,
  Dumbbell,
  Gift,
  LayoutDashboard,
  MoreHorizontal,
  QrCode,
  Settings,
  ShieldCheck,
  Ticket,
  Trash2,
  Trophy,
  UserCheck,
  UserCircle,
  UserPlus,
  Users,
  Video,
  Wallet,
} from 'lucide-react';
import type { Phase1Tab } from '../components/RoleOverviewView';
import { hasPermission, type PermissionKey } from './permissions';
import type { UserAccount, UserRole } from '../types/auth';

export type AppRouteId = Phase1Tab | 'more';

export type NavGroupId =
  | 'members_subs'
  | 'training'
  | 'community'
  | 'finance_reports'
  | 'system';

export type NavBadgeKey = 'newJoinRequests' | 'unreadNotifications';

export interface NavBadges {
  newJoinRequests: number;
  unreadNotifications: number;
}

export interface NavFeatureFlags {
  rewardsEnabled?: boolean;
  communityEnabled?: boolean;
}

export interface NavGroupConfig {
  id: NavGroupId;
  label: string;
}

export interface NavRouteConfig {
  id: AppRouteId;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
  route: string;
  roles: UserRole[];
  group: NavGroupId | null;
  badgeKey?: NavBadgeKey;
  featureFlag?: keyof NavFeatureFlags;
  keywords: string[];
  roleLabelOverride?: Partial<Record<UserRole, string>>;
  roleShortLabelOverride?: Partial<Record<UserRole, string>>;
  /** Keep standalone routes (like profile) out of the grouped More menu for specified roles. */
  hideInMoreForRoles?: UserRole[];
  /** Show above collapsible groups in the desktop/tablet sidebar. */
  sidebarPrimary?: boolean;
  /**
   * Any-of permission keys required for `staff` accounts (admins always pass).
   * When omitted, all active users of the listed `roles` can access the route.
   */
  requiredPermissions?: PermissionKey[];
  /** Check requiredPermissions for coaches too (default false keeps coach self-service tabs open). */
  enforcePermissionsForCoach?: boolean;
}

export const NAV_GROUPS: readonly NavGroupConfig[] = [
  { id: 'members_subs', label: 'الأعضاء والاشتراكات' },
  { id: 'training', label: 'التدريب' },
  { id: 'community', label: 'المجتمع' },
  { id: 'finance_reports', label: 'المال والتقارير' },
  { id: 'system', label: 'النظام' },
] as const;

export const NAV_ROUTES: readonly NavRouteConfig[] = [
  {
    id: 'overview',
    label: 'الرئيسية',
    shortLabel: 'الرئيسية',
    icon: LayoutDashboard,
    route: '/',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: null,
    sidebarPrimary: true,
    keywords: ['الرئيسية', 'home', 'dashboard', 'بوابتي', 'ملخص'],
  },
  {
    id: 'attendance',
    label: 'الحضور',
    shortLabel: 'الحضور',
    icon: QrCode,
    route: '/attendance',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: null,
    sidebarPrimary: true,
    roleLabelOverride: { trainee: 'حضوري' },
    roleShortLabelOverride: { trainee: 'حضوري' },
    requiredPermissions: ['attendance.kiosk', 'attendance.manual', 'attendance.corrections'],
    keywords: ['الحضور', 'حضوري', 'qr', 'تسجيل دخول', 'انصراف', 'attendance'],
  },

  // Group 1: Members & Subscriptions
  {
    id: 'members',
    label: 'الأعضاء',
    shortLabel: 'الأعضاء',
    icon: Contact,
    route: '/members',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'members_subs',
    roleLabelOverride: { coach: 'متدربيني', trainee: 'عضويتي' },
    roleShortLabelOverride: { coach: 'متدربيني', trainee: 'عضويتي' },
    requiredPermissions: ['members.view', 'members.create', 'members.edit', 'members.archive'],
    keywords: ['الأعضاء', 'الاعضاء', 'متدربين', 'متدربيني', 'عضويتي', 'members'],
  },
  {
    id: 'subscriptions',
    label: 'الاشتراكات',
    shortLabel: 'الاشتراكات',
    icon: CreditCard,
    route: '/subscriptions',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'members_subs',
    requiredPermissions: [
      'subscriptions.view',
      'subscriptions.create',
      'subscriptions.renew',
      'subscriptions.freeze',
      'subscriptions.cancel',
    ],
    keywords: ['الاشتراكات', 'تجديد', 'تجميد', 'اشتراك', 'subscriptions'],
  },
  {
    id: 'plans',
    label: 'الباقات',
    shortLabel: 'الباقات',
    icon: Ticket,
    route: '/plans',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'members_subs',
    requiredPermissions: [
      'plans.manage',
      'subscriptions.view',
      'subscriptions.create',
      'subscriptions.renew',
    ],
    keywords: ['الباقات', 'الأسعار', 'باقات', 'plans', 'packages'],
  },
  {
    id: 'joinRequests',
    label: 'طلبات الانضمام',
    shortLabel: 'الطلبات',
    icon: UserPlus,
    route: '/join-requests',
    roles: ['admin', 'staff'],
    group: 'members_subs',
    badgeKey: 'newJoinRequests',
    requiredPermissions: ['joinRequests.manage'],
    keywords: ['طلبات الانضمام', 'الطلبات', 'عملاء جدد', 'join', 'leads'],
  },

  // Group 2: Training
  {
    id: 'coaches',
    label: 'المدربون',
    shortLabel: 'المدربون',
    icon: UserCheck,
    route: '/coaches',
    roles: ['admin', 'staff'],
    group: 'training',
    requiredPermissions: ['members.view', 'schedule.manage', 'sports.manage', 'payroll.view'],
    keywords: ['المدربون', 'المدربين', 'كباتن', 'coaches'],
  },
  {
    id: 'schedule',
    label: 'الجدول الأسبوعي',
    shortLabel: 'الجدول',
    icon: CalendarDays,
    route: '/schedule',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'training',
    requiredPermissions: ['schedule.manage', 'attendance.manual', 'members.view'],
    keywords: ['الجدول', 'الجدول الأسبوعي', 'حصص', 'حجز', 'schedule', 'classes'],
  },
  {
    id: 'sports',
    label: 'الأنشطة',
    shortLabel: 'الأنشطة',
    icon: Dumbbell,
    route: '/sports',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'training',
    requiredPermissions: ['sports.manage', 'schedule.manage', 'members.view'],
    keywords: ['الأنشطة', 'الرياضات', 'sports', 'activities'],
  },
  {
    id: 'exercises',
    label: 'مكتبة التمارين',
    shortLabel: 'التمارين',
    icon: Video,
    route: '/exercises',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'training',
    keywords: ['التمارين', 'مكتبة التمارين', 'فيديو', 'exercises', 'workouts'],
  },

  // Group 3: Community
  {
    id: 'community',
    label: 'المتصدرون والشارات',
    shortLabel: 'المجتمع',
    icon: Trophy,
    route: '/community',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'community',
    featureFlag: 'communityEnabled',
    keywords: ['المجتمع', 'المتصدرون', 'الشارات', 'التحديات', 'community', 'leaderboard'],
  },
  {
    id: 'rewards',
    label: 'المكافآت والقسائم',
    shortLabel: 'المكافآت',
    icon: Gift,
    route: '/rewards',
    roles: ['admin', 'staff', 'trainee'],
    group: 'community',
    featureFlag: 'rewardsEnabled',
    requiredPermissions: ['rewards.approve', 'points.adjust'],
    keywords: ['المكافآت', 'القسائم', 'النقاط', 'جوائز', 'rewards', 'points', 'vouchers'],
  },
  {
    id: 'notifications',
    label: 'الإشعارات والإعلانات',
    shortLabel: 'الإشعارات',
    icon: Bell,
    route: '/notifications',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: 'community',
    badgeKey: 'unreadNotifications',
    keywords: ['الإشعارات', 'الإعلانات', 'تنبيهات', 'notifications'],
  },

  // Group 4: Finance & Reports
  {
    id: 'finance',
    label: 'المالية والخزينة',
    shortLabel: 'المالية',
    icon: Wallet,
    route: '/finance',
    roles: ['admin', 'staff'],
    group: 'finance_reports',
    requiredPermissions: [
      'payments.view',
      'payments.record',
      'payments.void',
      'expenses.view',
      'expenses.record',
      'expenses.approve',
      'payroll.view',
      'reports.financial',
    ],
    keywords: ['المالية', 'الخزينة', 'مصروفات', 'إيرادات', 'تقفيل', 'finance', 'cash'],
  },
  {
    id: 'reports',
    label: 'التقارير',
    shortLabel: 'التقارير',
    icon: BarChart3,
    route: '/reports',
    roles: ['admin', 'staff'],
    group: 'finance_reports',
    requiredPermissions: ['reports.operational', 'reports.financial'],
    keywords: ['التقارير', 'إحصائيات', 'تحليلات', 'reports'],
  },
  {
    id: 'earnings',
    label: 'مستحقاتي',
    shortLabel: 'مستحقاتي',
    icon: Banknote,
    route: '/earnings',
    roles: ['coach'],
    group: 'finance_reports',
    keywords: ['مستحقاتي', 'راتبي', 'عمولة', 'earnings', 'payroll'],
  },

  // Group 5: System
  {
    id: 'users',
    label: 'الحسابات',
    shortLabel: 'الحسابات',
    icon: Users,
    route: '/users',
    roles: ['admin', 'staff'],
    group: 'system',
    requiredPermissions: ['users.manage', 'members.view'],
    keywords: ['الحسابات', 'المستخدمين', 'صلاحيات', 'users', 'accounts'],
  },
  {
    id: 'settings',
    label: 'الإعدادات',
    shortLabel: 'الإعدادات',
    icon: Settings,
    route: '/settings',
    roles: ['admin', 'staff'],
    group: 'system',
    requiredPermissions: ['settings.manage'],
    keywords: ['الإعدادات', 'إعدادات النادي', 'settings'],
  },
  {
    id: 'audit',
    label: 'سجل التدقيق',
    shortLabel: 'التدقيق',
    icon: ShieldCheck,
    route: '/audit',
    roles: ['admin', 'staff'],
    group: 'system',
    requiredPermissions: ['audit.view'],
    keywords: ['سجل التدقيق', 'التدقيق', 'مراقبة', 'audit', 'logs'],
  },
  {
    id: 'recycleBin',
    label: 'سلة المحذوفات',
    shortLabel: 'المحذوفات',
    icon: Trash2,
    route: '/recycle-bin',
    roles: ['admin', 'staff'],
    group: 'system',
    requiredPermissions: [
      'members.archive',
      'users.manage',
      'plans.manage',
      'sports.manage',
      'schedule.manage',
      'announcements.manage',
    ],
    keywords: ['سلة المحذوفات', 'المحذوفات', 'أرشيف', 'استرجاع', 'trash', 'recycle', 'archive'],
  },

  // Standalone Account Route (header avatar menu on md+ / trainee bottom bar)
  {
    id: 'profile',
    label: 'ملفي الشخصي',
    shortLabel: 'حسابي',
    icon: UserCircle,
    route: '/profile',
    roles: ['admin', 'staff', 'coach', 'trainee'],
    group: null,
    roleLabelOverride: { trainee: 'حسابي' },
    roleShortLabelOverride: { trainee: 'حسابي' },
    hideInMoreForRoles: ['admin', 'staff', 'coach', 'trainee'],
    keywords: ['ملفي', 'حسابي', 'كلمة المرور', 'profile'],
  },

  // Mobile-only virtual route
  {
    id: 'more',
    label: 'المزيد',
    shortLabel: 'المزيد',
    icon: MoreHorizontal,
    route: '/more',
    roles: ['admin', 'staff', 'coach'],
    group: null,
    keywords: ['المزيد', 'الأقسام', 'more'],
  },
] as const;

export const MOBILE_BOTTOM_BAR_BY_ROLE: Record<UserRole, readonly AppRouteId[]> = {
  admin: ['overview', 'attendance', 'members', 'subscriptions', 'more'],
  staff: ['overview', 'attendance', 'members', 'subscriptions', 'more'],
  coach: ['overview', 'members', 'schedule', 'attendance', 'more'],
  trainee: ['overview', 'attendance', 'schedule', 'community', 'profile'],
};

const ROUTE_BY_ID = new Map<AppRouteId, NavRouteConfig>(
  NAV_ROUTES.map((item) => [item.id, item])
);

const ROUTE_ID_BY_PATH = new Map<string, AppRouteId>(
  NAV_ROUTES.map((item) => [item.route, item.id])
);

const LAST_ROUTE_PREFIX = 'lsg:lastRoute:';
const SIDEBAR_COLLAPSED_KEY = 'lsg:sidebarCollapsed';
const SIDEBAR_COLLAPSED_MODE_PREFIX = 'lsg:sidebarCollapsed:';
const NAV_GROUPS_PREFIX = 'lsg:navGroups:';

export type SidebarViewportMode = 'short' | 'tablet' | 'desktop';

export function getSidebarViewportMode(): SidebarViewportMode {
  if (typeof window === 'undefined') return 'desktop';
  if (window.matchMedia('(max-height: 499px)').matches) {
    return 'short';
  }
  return window.matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'tablet';
}

function isFeatureEnabled(
  route: NavRouteConfig,
  flags?: NavFeatureFlags
): boolean {
  if (!route.featureFlag || !flags) return true;
  const value = flags[route.featureFlag];
  return value !== false;
}

function hasRoutePermission(
  route: NavRouteConfig,
  role: UserRole,
  user?: UserAccount | null
): boolean {
  if (!route.requiredPermissions || route.requiredPermissions.length === 0) return true;
  if (role === 'admin') return true;
  if (role === 'trainee') return true;
  if (role === 'coach' && !route.enforcePermissionsForCoach) return true;
  if (!user) return true;
  return route.requiredPermissions.some((perm) => hasPermission(user, perm));
}

export function getRouteConfig(id: AppRouteId): NavRouteConfig | undefined {
  return ROUTE_BY_ID.get(id);
}

export function getRouteLabel(route: NavRouteConfig, role: UserRole): string {
  return route.roleLabelOverride?.[role] ?? route.label;
}

export function getRouteShortLabel(route: NavRouteConfig, role: UserRole): string {
  return route.roleShortLabelOverride?.[role] ?? route.shortLabel;
}

export function isRouteAllowed(
  id: AppRouteId,
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): boolean {
  const cfg = ROUTE_BY_ID.get(id);
  if (!cfg) return false;
  return (
    cfg.roles.includes(role) &&
    isFeatureEnabled(cfg, flags) &&
    hasRoutePermission(cfg, role, user)
  );
}

export function getVisibleNavRoutes(
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): NavRouteConfig[] {
  return NAV_ROUTES.filter(
    (item) =>
      item.id !== 'more' &&
      item.roles.includes(role) &&
      isFeatureEnabled(item, flags) &&
      hasRoutePermission(item, role, user)
  );
}

export function getSidebarPrimaryRoutes(
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): NavRouteConfig[] {
  return NAV_ROUTES.filter(
    (item) =>
      item.sidebarPrimary &&
      item.roles.includes(role) &&
      isFeatureEnabled(item, flags) &&
      hasRoutePermission(item, role, user)
  );
}

export interface GroupedNavSection {
  id: NavGroupId;
  label: string;
  items: NavRouteConfig[];
}

export function getGroupedNavSections(
  role: UserRole,
  flags?: NavFeatureFlags,
  options?: { excludePrimary?: boolean; forMorePage?: boolean },
  user?: UserAccount | null
): GroupedNavSection[] {
  const sections: GroupedNavSection[] = [];
  for (const group of NAV_GROUPS) {
    const items = NAV_ROUTES.filter((item) => {
      if (item.group !== group.id) return false;
      if (item.id === 'more') return false;
      if (!item.roles.includes(role)) return false;
      if (!isFeatureEnabled(item, flags)) return false;
      if (!hasRoutePermission(item, role, user)) return false;
      if (options?.excludePrimary && item.sidebarPrimary) return false;
      if (options?.forMorePage && item.hideInMoreForRoles?.includes(role)) return false;
      return true;
    });
    if (items.length > 0) {
      sections.push({ id: group.id, label: group.label, items });
    }
  }
  return sections;
}

export function getMobileBottomBarItems(
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): NavRouteConfig[] {
  const ids = MOBILE_BOTTOM_BAR_BY_ROLE[role];
  const result: NavRouteConfig[] = [];
  for (const id of ids) {
    const cfg = ROUTE_BY_ID.get(id);
    if (
      cfg &&
      cfg.roles.includes(role) &&
      isFeatureEnabled(cfg, flags) &&
      hasRoutePermission(cfg, role, user)
    ) {
      result.push(cfg);
    }
  }
  return result.slice(0, 5);
}

export function getMoreMenuRouteIds(
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): AppRouteId[] {
  const bottomIds = new Set(MOBILE_BOTTOM_BAR_BY_ROLE[role]);
  return getGroupedNavSections(role, flags, { forMorePage: true }, user)
    .flatMap((section) => section.items)
    .map((item) => item.id)
    .filter((id) => !bottomIds.has(id));
}

export function getBadgeCountForRoute(
  route: NavRouteConfig,
  badges: NavBadges
): number {
  if (!route.badgeKey) return 0;
  return badges[route.badgeKey] ?? 0;
}

export function getMoreBadgeCount(
  role: UserRole,
  badges: NavBadges,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): number {
  const hiddenIds = new Set(getMoreMenuRouteIds(role, flags, user));
  let total = 0;
  // Count new join requests on More when joinRequests is tucked inside More
  if (hiddenIds.has('joinRequests')) {
    total += badges.newJoinRequests;
  }
  return total;
}

export function getRouteHash(id: AppRouteId): string {
  const cfg = ROUTE_BY_ID.get(id);
  const path = cfg?.route ?? '/';
  return `#${path}`;
}

export function parseRouteFromLocation(): AppRouteId | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash.replace(/^#/, '').trim();
  if (!rawHash) return null;
  const normalized = rawHash.startsWith('/') ? rawHash : `/${rawHash}`;
  const pathOnly = normalized.split('?')[0].replace(/\/+$/, '') || '/';
  return ROUTE_ID_BY_PATH.get(pathOnly) ?? null;
}

export function saveLastVisitedRoute(uid: string, id: AppRouteId): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${LAST_ROUTE_PREFIX}${uid}`, id);
  } catch {
    // ignore storage quota errors
  }
}

export function loadLastVisitedRoute(uid: string): AppRouteId | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${LAST_ROUTE_PREFIX}${uid}`);
    if (!raw) return null;
    return ROUTE_BY_ID.has(raw as AppRouteId) ? (raw as AppRouteId) : null;
  } catch {
    return null;
  }
}

export interface PhoneNavParityReport {
  role: UserRole;
  allowedRouteIds: AppRouteId[];
  reachableViaBottomOrMore: AppRouteId[];
  reachableViaDrawer: AppRouteId[];
  unreachableRouteIds: AppRouteId[];
  missingFromMoreForMoreRoles: AppRouteId[];
}

export function getPhoneNavParityReport(
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): PhoneNavParityReport {
  const allowedRouteIds = getVisibleNavRoutes(role, flags, user).map((r) => r.id);

  const bottomItems = getMobileBottomBarItems(role, flags, user).map((r) => r.id);
  const bottomSet = new Set(bottomItems);
  const hasMoreTab = bottomSet.has('more');
  const moreIds = hasMoreTab ? getMoreMenuRouteIds(role, flags, user) : [];

  const reachableViaBottomOrMoreSet = new Set<AppRouteId>(
    bottomItems.filter((id) => id !== 'more')
  );
  for (const id of moreIds) {
    reachableViaBottomOrMoreSet.add(id);
  }

  const drawerPrimaryIds = getSidebarPrimaryRoutes(role, flags, user).map((r) => r.id);
  const drawerGroupIds = getGroupedNavSections(
    role,
    flags,
    { excludePrimary: true },
    user
  ).flatMap((section) => section.items.map((item) => item.id));
  const reachableViaDrawerSet = new Set<AppRouteId>([
    ...drawerPrimaryIds,
    ...drawerGroupIds,
  ]);
  if (isRouteAllowed('profile', role, flags, user)) {
    reachableViaDrawerSet.add('profile');
  }

  const unreachableRouteIds = allowedRouteIds.filter(
    (id) => !reachableViaBottomOrMoreSet.has(id) && !reachableViaDrawerSet.has(id)
  );

  const moreSet = new Set(moreIds);
  const missingFromMoreForMoreRoles = hasMoreTab
    ? allowedRouteIds.filter(
        (id) => !bottomSet.has(id) && id !== 'profile' && !moreSet.has(id)
      )
    : [];

  return {
    role,
    allowedRouteIds,
    reachableViaBottomOrMore: Array.from(reachableViaBottomOrMoreSet),
    reachableViaDrawer: Array.from(reachableViaDrawerSet),
    unreachableRouteIds,
    missingFromMoreForMoreRoles,
  };
}

export function assertPhoneNavParity(
  role: UserRole,
  flags?: NavFeatureFlags,
  user?: UserAccount | null
): boolean {
  const report = getPhoneNavParityReport(role, flags, user);
  const hasIssue =
    report.unreachableRouteIds.length > 0 ||
    report.missingFromMoreForMoreRoles.length > 0;

  if (hasIssue && typeof console !== 'undefined') {
    if (report.unreachableRouteIds.length > 0) {
      console.error(
        `[NavParity] Unreachable phone routes for role "${role}":`,
        report.unreachableRouteIds
      );
    }
    if (report.missingFromMoreForMoreRoles.length > 0) {
      console.error(
        `[NavParity] Routes missing from "المزيد" menu for role "${role}":`,
        report.missingFromMoreForMoreRoles
      );
    }
  }
  return !hasIssue;
}

export function loadSidebarCollapsed(mode?: SidebarViewportMode): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const key = mode
      ? `${SIDEBAR_COLLAPSED_MODE_PREFIX}${mode}`
      : SIDEBAR_COLLAPSED_KEY;
    const raw = window.localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch {
    return null;
  }
}

export function saveSidebarCollapsed(
  collapsed: boolean,
  mode?: SidebarViewportMode
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = mode
      ? `${SIDEBAR_COLLAPSED_MODE_PREFIX}${mode}`
      : SIDEBAR_COLLAPSED_KEY;
    window.localStorage.setItem(key, collapsed ? '1' : '0');
  } catch {
    // ignore storage quota errors
  }
}

export function loadExpandedNavGroups(
  uid: string
): Partial<Record<NavGroupId, boolean>> | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${NAV_GROUPS_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Partial<Record<NavGroupId, boolean>>;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveExpandedNavGroups(
  uid: string,
  state: Partial<Record<NavGroupId, boolean>>
): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${NAV_GROUPS_PREFIX}${uid}`, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
