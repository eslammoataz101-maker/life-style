import type { Timestamp } from 'firebase/firestore';
import type { UserAccount, UserRole } from '../types/auth';

/**
 * Central RBAC Permission Catalog for LIFE STYLE GYM (Spark Plan — no custom claims).
 *
 * Permissions are stored as a flat map of booleans on each user's `/users/{uid}` document
 * (`permissions: { 'payments.void': true, ... }`) so Firestore Security Rules can evaluate
 * `hasPerm('payments.void')` using the caller's single cached user document read.
 */

export type PermissionKey =
  // Members
  | 'members.view'
  | 'members.create'
  | 'members.edit'
  | 'members.archive'
  // Subscriptions
  | 'subscriptions.view'
  | 'subscriptions.create'
  | 'subscriptions.renew'
  | 'subscriptions.freeze'
  | 'subscriptions.cancel'
  // Payments
  | 'payments.view'
  | 'payments.record'
  | 'payments.void'
  // Expenses
  | 'expenses.view'
  | 'expenses.record'
  | 'expenses.approve'
  // Payroll
  | 'payroll.view'
  // Reports
  | 'reports.operational'
  | 'reports.financial'
  // Attendance
  | 'attendance.kiosk'
  | 'attendance.manual'
  | 'attendance.corrections'
  // Training & Catalog
  | 'schedule.manage'
  | 'sports.manage'
  | 'plans.manage'
  | 'joinRequests.manage'
  // Community & Rewards
  | 'rewards.approve'
  | 'points.adjust'
  | 'announcements.manage'
  // System & Security
  | 'settings.manage'
  | 'users.manage'
  | 'audit.view'
  | 'backup.export';

export type PermissionGroupId =
  | 'members'
  | 'subscriptions'
  | 'finance'
  | 'reports'
  | 'attendance'
  | 'catalog'
  | 'community'
  | 'system';

export type AssignablePermissionRole = 'staff' | 'coach';

export interface PermissionGroupDefinition {
  id: PermissionGroupId;
  label: string;
}

export interface PermissionDefinition {
  id: PermissionKey;
  label: string;
  description: string;
  group: PermissionGroupId;
  appliesTo: AssignablePermissionRole[];
  sensitive?: boolean;
}

export type PermissionsMap = Partial<Record<PermissionKey, boolean>>;

export interface RolePreset {
  id: string;
  name: string;
  description: string;
  targetRole: AssignablePermissionRole;
  permissions: PermissionsMap;
  isSystem?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
  createdBy?: string;
}

export const PERMISSION_GROUPS: readonly PermissionGroupDefinition[] = [
  { id: 'members', label: 'الأعضاء' },
  { id: 'subscriptions', label: 'الاشتراكات' },
  { id: 'finance', label: 'المدفوعات والمصروفات والرواتب' },
  { id: 'reports', label: 'التقارير' },
  { id: 'attendance', label: 'الحضور والانصراف' },
  { id: 'catalog', label: 'الجدول والباقات والطلبات' },
  { id: 'community', label: 'المكافآت والنقاط والإعلانات' },
  { id: 'system', label: 'النظام والأمان' },
] as const;

export const PERMISSIONS_CATALOG: readonly PermissionDefinition[] = [
  // Members
  {
    id: 'members.view',
    label: 'عرض الأعضاء',
    description: 'الاطلاع على قائمة الأعضاء وملفاتهم وقياساتهم.',
    group: 'members',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'members.create',
    label: 'إضافة عضو جديد',
    description: 'تسجيل أعضاء جدد وإنشاء حسابات متدربين.',
    group: 'members',
    appliesTo: ['staff'],
  },
  {
    id: 'members.edit',
    label: 'تعديل بيانات الأعضاء',
    description: 'تحديث بيانات العضو ووسائل التواصل والمدرب المعيّن.',
    group: 'members',
    appliesTo: ['staff'],
  },
  {
    id: 'members.archive',
    label: 'أرشفة الأعضاء',
    description: 'نقل ملف العضو إلى سلة المحذوفات ومنعه من الدخول مؤقتاً.',
    group: 'members',
    appliesTo: ['staff'],
    sensitive: true,
  },

  // Subscriptions
  {
    id: 'subscriptions.view',
    label: 'عرض الاشتراكات',
    description: 'مراجعة الاشتراكات النشطة والمنتهية والمجمدة وجداول الأقساط.',
    group: 'subscriptions',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'subscriptions.create',
    label: 'إنشاء اشتراك',
    description: 'تفعيل اشتراك جديد لعضو واختيار الباقة والخصم.',
    group: 'subscriptions',
    appliesTo: ['staff'],
  },
  {
    id: 'subscriptions.renew',
    label: 'تجديد وترقية اشتراك',
    description: 'تجديد اشتراك قائم أو ترقيته لباقة أخرى.',
    group: 'subscriptions',
    appliesTo: ['staff'],
  },
  {
    id: 'subscriptions.freeze',
    label: 'تجميد وفك تجميد اشتراك',
    description: 'إيقاف اشتراك مؤقتاً أو استئنافه ضمن الأيام المسموحة.',
    group: 'subscriptions',
    appliesTo: ['staff'],
  },
  {
    id: 'subscriptions.cancel',
    label: 'إلغاء اشتراك',
    description: 'إلغاء اشتراك نشط مع ذكر السبب في سجل التدقيق.',
    group: 'subscriptions',
    appliesTo: ['staff'],
    sensitive: true,
  },

  // Payments, Expenses & Payroll
  {
    id: 'payments.view',
    label: 'عرض المدفوعات والإيصالات',
    description: 'رؤية سجل التحصيل والإيصالات والإيرادات الإضافية.',
    group: 'finance',
    appliesTo: ['staff'],
  },
  {
    id: 'payments.record',
    label: 'تحصيل دفعات وتقفيل خزينة',
    description: 'تسجيل دفعات الاشتراكات والإيرادات الإضافية وإغلاق الشيفت.',
    group: 'finance',
    appliesTo: ['staff'],
  },
  {
    id: 'payments.void',
    label: 'إلغاء (عكس) دفعة أو إيراد',
    description: 'عكس دفعة مسجلة أو إيراد إضافي أو تقفيل خزينة بسبب موثق.',
    group: 'finance',
    appliesTo: ['staff'],
    sensitive: true,
  },
  {
    id: 'expenses.view',
    label: 'عرض المصروفات',
    description: 'الاطلاع على سجل المصروفات وفئات المصروفات.',
    group: 'finance',
    appliesTo: ['staff'],
  },
  {
    id: 'expenses.record',
    label: 'تسجيل مصروف',
    description: 'إضافة مصروف جديد (ضمن الحد المسموح أو كمعلق للاعتماد).',
    group: 'finance',
    appliesTo: ['staff'],
  },
  {
    id: 'expenses.approve',
    label: 'اعتماد وإلغاء مصروفات',
    description: 'الموافقة على المصروفات المعلقة أو إلغاء مصروف بسبب موثق.',
    group: 'finance',
    appliesTo: ['staff'],
    sensitive: true,
  },
  {
    id: 'payroll.view',
    label: 'الاطلاع على الرواتب والسلف',
    description: 'عرض مسيرات الرواتب وعمولات المدربين وسلف الموظفين.',
    group: 'finance',
    appliesTo: ['staff', 'coach'],
    sensitive: true,
  },

  // Reports
  {
    id: 'reports.operational',
    label: 'التقارير التشغيلية',
    description: 'رؤية إحصائيات الحضور والتجديدات والحجوزات بدون الأرباح.',
    group: 'reports',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'reports.financial',
    label: 'التقارير المالية والأرباح',
    description: 'الاطلاع على الإيرادات والمصروفات وصافي الربح والملخص المالي.',
    group: 'reports',
    appliesTo: ['staff'],
    sensitive: true,
  },

  // Attendance
  {
    id: 'attendance.kiosk',
    label: 'شاشة QR الاستقبال',
    description: 'فتح وتدوير رمز الحضور اليومي وإدارة مؤشر الازدحام.',
    group: 'attendance',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'attendance.manual',
    label: 'تسجيل حضور وانصراف يدوي',
    description: 'تحضير الأعضاء والمدربين يدوياً أو ببطاقة QR الشخصية.',
    group: 'attendance',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'attendance.corrections',
    label: 'تصحيح وإلغاء سجلات الحضور',
    description: 'إغلاق زيارات معلقة أو إلغاء/تصحيح حضور مسجل بالخطأ.',
    group: 'attendance',
    appliesTo: ['staff'],
    sensitive: true,
  },

  // Training & Catalog
  {
    id: 'schedule.manage',
    label: 'إدارة الجدول والحصص',
    description: 'إنشاء وتعديل وأرشفة الحصص الأسبوعية وإدارة الحجوزات.',
    group: 'catalog',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'sports.manage',
    label: 'إدارة الأنشطة الرياضية',
    description: 'إضافة وتعديل وأرشفة الأنشطة والألعاب الرياضية.',
    group: 'catalog',
    appliesTo: ['staff', 'coach'],
  },
  {
    id: 'plans.manage',
    label: 'إدارة باقات الاشتراك',
    description: 'إنشاء وتعديل وأرشفة باقات الاشتراك وأسعارها.',
    group: 'catalog',
    appliesTo: ['staff'],
  },
  {
    id: 'joinRequests.manage',
    label: 'إدارة طلبات الانضمام',
    description: 'متابعة طلبات الانضمام الجديدة وتحويلها إلى أعضاء.',
    group: 'catalog',
    appliesTo: ['staff'],
  },

  // Community & Rewards
  {
    id: 'rewards.approve',
    label: 'اعتماد المكافآت والقسائم',
    description: 'الموافقة على طلبات استبدال النقاط أو رفضها ضمن السقف المسموح.',
    group: 'community',
    appliesTo: ['staff'],
  },
  {
    id: 'points.adjust',
    label: 'تعديل رصيد النقاط يدوياً',
    description: 'إضافة أو خصم نقاط لأي عضو يدوياً مع سبب إلزامي.',
    group: 'community',
    appliesTo: ['staff', 'coach'],
    sensitive: true,
  },
  {
    id: 'announcements.manage',
    label: 'إدارة الإعلانات والإشعارات',
    description: 'إنشاء وأرشفة الإعلانات وإرسال تنبيهات للأعضاء.',
    group: 'community',
    appliesTo: ['staff', 'coach'],
  },

  // System & Security
  {
    id: 'settings.manage',
    label: 'إدارة إعدادات النادي',
    description: 'تعديل إعدادات النادي، الحضور، الواتساب، والمكافآت.',
    group: 'system',
    appliesTo: ['staff'],
    sensitive: true,
  },
  {
    id: 'users.manage',
    label: 'إدارة حسابات الموظفين والمدربين',
    description: 'إنشاء وتعديل الحسابات غير الإدارية ضمن صلاحياته فقط.',
    group: 'system',
    appliesTo: ['staff'],
    sensitive: true,
  },
  {
    id: 'audit.view',
    label: 'عرض سجل التدقيق',
    description: 'الاطلاع على سجل العمليات الحساسة والتغييرات في النظام.',
    group: 'system',
    appliesTo: ['staff'],
    sensitive: true,
  },
  {
    id: 'backup.export',
    label: 'تصدير نسخة احتياطية',
    description: 'تحميل نسخة كاملة من بيانات النادي بصيغة JSON/Excel.',
    group: 'system',
    appliesTo: ['staff'],
    sensitive: true,
  },
] as const;

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSIONS_CATALOG.map(
  (p) => p.id
);

export const PERMISSION_BY_ID: Record<PermissionKey, PermissionDefinition> =
  PERMISSIONS_CATALOG.reduce(
    (acc, def) => {
      acc[def.id] = def;
      return acc;
    },
    {} as Record<PermissionKey, PermissionDefinition>
  );

/**
 * Exact non-sensitive permissions matching legacy pre-RBAC `staff` abilities.
 * Mirrored verbatim in `firestore.rules` so unmigrated staff accounts keep working
 * while NEVER granting sensitive powers (`payments.void`, `expenses.approve`,
 * `payroll.view`, `reports.financial`, `points.adjust`, `settings.manage`,
 * `users.manage`, `audit.view`, `backup.export`, `members.archive`, `sports.manage`).
 */
export const LEGACY_STAFF_PERMISSION_KEYS: readonly PermissionKey[] = [
  'members.view',
  'members.create',
  'members.edit',
  'subscriptions.view',
  'subscriptions.create',
  'subscriptions.renew',
  'subscriptions.freeze',
  'subscriptions.cancel',
  'payments.view',
  'payments.record',
  'expenses.view',
  'expenses.record',
  'reports.operational',
  'attendance.kiosk',
  'attendance.manual',
  'attendance.corrections',
  'schedule.manage',
  'plans.manage',
  'joinRequests.manage',
  'rewards.approve',
  'announcements.manage',
] as const;

const LEGACY_STAFF_SET = new Set<PermissionKey>(LEGACY_STAFF_PERMISSION_KEYS);

function buildPermissionsMap(keys: readonly PermissionKey[]): PermissionsMap {
  const map: PermissionsMap = {};
  for (const key of keys) {
    map[key] = true;
  }
  return map;
}

export const DEFAULT_ROLE_PRESETS: readonly RolePreset[] = [
  {
    id: 'preset_reception',
    name: 'موظف استقبال',
    description: 'إدارة الأعضاء والاشتراكات والتحصيل اليومي والحضور والجدول وطلبات الانضمام.',
    targetRole: 'staff',
    permissions: buildPermissionsMap(LEGACY_STAFF_PERMISSION_KEYS),
    isSystem: true,
  },
  {
    id: 'preset_accountant',
    name: 'محاسب',
    description: 'متابعة المدفوعات والمصروفات والاعتماد والإلغاء والتقارير المالية والرواتب وسجل التدقيق.',
    targetRole: 'staff',
    permissions: buildPermissionsMap([
      'members.view',
      'subscriptions.view',
      'payments.view',
      'payments.record',
      'payments.void',
      'expenses.view',
      'expenses.record',
      'expenses.approve',
      'payroll.view',
      'reports.operational',
      'reports.financial',
      'audit.view',
      'backup.export',
    ]),
    isSystem: true,
  },
  {
    id: 'preset_branch_manager',
    name: 'مدير فرع',
    description: 'إشراف تشغيلي ومالي كامل على الفرع مع إدارة حسابات الموظفين والمدربين (بدون صلاحيات مدير النظام).',
    targetRole: 'staff',
    permissions: buildPermissionsMap([
      'members.view',
      'members.create',
      'members.edit',
      'members.archive',
      'subscriptions.view',
      'subscriptions.create',
      'subscriptions.renew',
      'subscriptions.freeze',
      'subscriptions.cancel',
      'payments.view',
      'payments.record',
      'payments.void',
      'expenses.view',
      'expenses.record',
      'expenses.approve',
      'reports.operational',
      'reports.financial',
      'attendance.kiosk',
      'attendance.manual',
      'attendance.corrections',
      'schedule.manage',
      'sports.manage',
      'plans.manage',
      'joinRequests.manage',
      'rewards.approve',
      'points.adjust',
      'announcements.manage',
      'users.manage',
      'audit.view',
    ]),
    isSystem: true,
  },
  {
    id: 'preset_head_coach',
    name: 'مدرب رئيسي',
    description: 'إدارة الجدول والحصص والأنشطة والإعلانات ومتابعة الأعضاء والتقارير التشغيلية.',
    targetRole: 'coach',
    permissions: buildPermissionsMap([
      'members.view',
      'subscriptions.view',
      'reports.operational',
      'attendance.manual',
      'schedule.manage',
      'sports.manage',
      'announcements.manage',
    ]),
    isSystem: true,
  },
  {
    id: 'preset_coach',
    name: 'مدرب عادي',
    description: 'صلاحيات المدرب الأساسية فقط: متابعة متدربيه، خطط التمرين، التمارين، حصصه، ومستحقاته الخاصة.',
    targetRole: 'coach',
    permissions: {},
    isSystem: true,
  },
] as const;

export function isSuperAdminUser(
  user: Pick<UserAccount, 'role' | 'active' | 'superAdmin' | 'archived'> | null | undefined
): boolean {
  if (!user || !user.active || user.archived === true) return false;
  return user.role === 'admin' && user.superAdmin === true;
}

/**
 * Checks whether a user holds a specific permission (UI convenience check —
 * Firestore Security Rules remain the authoritative enforcement layer).
 */
export function hasPermission(
  user: Pick<UserAccount, 'role' | 'active' | 'permissions' | 'archived'> | null | undefined,
  permission: PermissionKey
): boolean {
  if (!user || !user.active || user.archived === true) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'trainee') return false;

  // Explicit permissions map present on the user doc — strictly evaluate only ticked keys
  if (user.permissions && typeof user.permissions === 'object') {
    return user.permissions[permission] === true;
  }

  // Legacy pre-migration fallback for staff accounts created before `permissions` existed
  if (user.role === 'staff') {
    return LEGACY_STAFF_SET.has(permission);
  }

  return false;
}

export function getEffectivePermissions(
  user: Pick<UserAccount, 'role' | 'active' | 'permissions' | 'archived'> | null | undefined
): PermissionsMap {
  if (!user || !user.active || user.archived === true) return {};
  if (user.role === 'admin') {
    return buildPermissionsMap(ALL_PERMISSION_KEYS);
  }
  if (user.role === 'trainee') return {};

  if (user.permissions && typeof user.permissions === 'object') {
    const clean: PermissionsMap = {};
    for (const key of ALL_PERMISSION_KEYS) {
      if (user.permissions[key] === true) {
        clean[key] = true;
      }
    }
    return clean;
  }

  if (user.role === 'staff') {
    return buildPermissionsMap(LEGACY_STAFF_PERMISSION_KEYS);
  }

  return {};
}

export function sanitizePermissionsForRole(
  role: UserRole,
  raw: PermissionsMap | undefined | null
): PermissionsMap {
  if (role === 'admin' || role === 'trainee' || !raw) return {};
  const clean: PermissionsMap = {};
  for (const def of PERMISSIONS_CATALOG) {
    if (def.appliesTo.includes(role) && raw[def.id] === true) {
      clean[def.id] = true;
    }
  }
  return clean;
}

export function getPermissionsForRole(role: AssignablePermissionRole): PermissionDefinition[] {
  return PERMISSIONS_CATALOG.filter((p) => p.appliesTo.includes(role));
}

export function getPermissionGroupsForRole(role: AssignablePermissionRole): Array<{
  id: PermissionGroupId;
  label: string;
  items: PermissionDefinition[];
}> {
  const rolePerms = getPermissionsForRole(role);
  return PERMISSION_GROUPS.map((g) => ({
    ...g,
    items: rolePerms.filter((p) => p.group === g.id),
  })).filter((g) => g.items.length > 0);
}

/**
 * Escalation guard (UI helper mirroring Firestore rules):
 * - Nobody can edit their own role/permissions.
 * - Non-superAdmin cannot grant/edit admin or superAdmin accounts.
 * - A `users.manage` delegate can only assign permissions they themselves hold.
 */
export function canGrantPermissionMap(
  actor: UserAccount,
  before: PermissionsMap,
  after: PermissionsMap
): boolean {
  if (actor.role === 'admin') return true;
  if (!hasPermission(actor, 'users.manage')) return false;
  for (const key of ALL_PERMISSION_KEYS) {
    const added = after[key] === true && before[key] !== true;
    if (added && !hasPermission(actor, key)) {
      return false;
    }
  }
  return true;
}

export function diffPermissions(
  before: PermissionsMap | undefined,
  after: PermissionsMap | undefined
): { added: PermissionKey[]; removed: PermissionKey[] } {
  const b = before || {};
  const a = after || {};
  const added: PermissionKey[] = [];
  const removed: PermissionKey[] = [];
  for (const key of ALL_PERMISSION_KEYS) {
    const wasOn = b[key] === true;
    const isOn = a[key] === true;
    if (!wasOn && isOn) added.push(key);
    if (wasOn && !isOn) removed.push(key);
  }
  return { added, removed };
}

export function summarizeGrantedPermissionsAr(
  role: UserRole,
  permissions: PermissionsMap | undefined
): string {
  if (role === 'admin') {
    return 'صلاحية كاملة على جميع أقسام النادي.';
  }
  if (role === 'trainee') {
    return 'عرض بياناته الخاصة واشتراكه وحضوره وجدوله وتسجيل الحضور فقط.';
  }
  const activeLabels = ALL_PERMISSION_KEYS.filter((k) => permissions?.[k] === true).map(
    (k) => PERMISSION_BY_ID[k].label
  );
  if (activeLabels.length === 0) {
    return role === 'coach'
      ? 'صلاحيات المدرب الأساسية فقط (متدربوه، خطط التمرين، التمارين، حصصه، ومستحقاته).'
      : 'لا توجد صلاحيات إضافية مفعلة بعد.';
  }
  return activeLabels.join('، ');
}
