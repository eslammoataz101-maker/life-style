import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'staff' | 'coach' | 'trainee';

export type AuditAction =
  | 'SYSTEM_INITIALIZED'
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'USER_DISABLED'
  | 'USER_ENABLED'
  | 'ROLE_CHANGED'
  | 'PASSWORD_RESET_SENT'
  | 'PASSWORD_CHANGE_FORCED'
  | 'PASSWORD_CHANGED'
  | 'LOGIN_REISSUED'
  | 'SETTINGS_UPDATED'
  | 'SPORT_CREATED'
  | 'SPORT_UPDATED'
  | 'SPORT_ARCHIVED'
  | 'SPORT_RESTORED'
  | 'PLAN_CREATED'
  | 'PLAN_UPDATED'
  | 'PLAN_ARCHIVED'
  | 'PLAN_RESTORED'
  | 'MEMBER_CREATED'
  | 'MEMBER_UPDATED'
  | 'MEMBER_DISABLED'
  | 'MEMBER_ENABLED'
  | 'MEASUREMENT_RECORDED'
  | 'COACH_NOTE_UPDATED'
  | 'SUBSCRIPTION_CREATED'
  | 'SUBSCRIPTION_RENEWED'
  | 'SUBSCRIPTION_UPGRADED'
  | 'SUBSCRIPTION_FROZEN'
  | 'SUBSCRIPTION_UNFROZEN'
  | 'SUBSCRIPTION_CANCELLED'
  | 'PAYMENT_RECORDED'
  | 'PAYMENT_VOIDED'
  | 'COACH_PROFILE_UPDATED'
  | 'COACH_COMPENSATION_UPDATED'
  | 'CLASS_CREATED'
  | 'CLASS_UPDATED'
  | 'CLASS_ARCHIVED'
  | 'BOOKING_CREATED'
  | 'BOOKING_CANCELLED'
  | 'INCOME_RECORDED'
  | 'INCOME_VOIDED'
  | 'EXPENSE_RECORDED'
  | 'EXPENSE_VOIDED'
  | 'COACH_PAYOUT_RECORDED'
  | 'COACH_PAYOUT_VOIDED'
  | 'CASH_CLOSING_CREATED'
  | 'CASH_CLOSING_VOIDED'
  | 'ATTENDANCE_CHECKED_IN'
  | 'ATTENDANCE_CHECKED_OUT'
  | 'ATTENDANCE_CORRECTED'
  | 'ATTENDANCE_VOIDED'
  | 'RECEPTION_QR_ROTATED'
  | 'WORKOUT_PLAN_SAVED'
  | 'EXERCISE_CREATED'
  | 'EXERCISE_UPDATED'
  | 'EXERCISE_ARCHIVED'
  | 'GYM_CROWD_UPDATED'
  | 'FINANCE_SETTINGS_UPDATED'
  | 'INCOME_CATEGORY_SAVED'
  | 'INCOME_CATEGORY_ARCHIVED'
  | 'EXPENSE_CATEGORY_SAVED'
  | 'EXPENSE_CATEGORY_ARCHIVED'
  | 'EXPENSE_APPROVED'
  | 'INSTALLMENT_SAVED'
  | 'PAYROLL_RUN_CREATED'
  | 'ADVANCE_RECORDED'
  | 'ADVANCE_VOIDED'
  | 'CLASS_DELIVERED_LOGGED'
  | 'CLASS_DELIVERED_VOIDED'
  | 'FINANCE_SUMMARIES_REBUILT'
  | 'ATTENDANCE_SUMMARIES_REBUILT'
  | 'FULL_BACKUP_EXPORTED'
  | 'JOIN_REQUEST_UPDATED'
  | 'JOIN_REQUEST_CONVERTED'
  | 'JOIN_REQUEST_ARCHIVED'
  | 'POINTS_SETTINGS_UPDATED'
  | 'POINTS_ADJUSTED'
  | 'POINTS_SUMMARIES_REBUILT'
  | 'REWARD_CREATED'
  | 'REWARD_UPDATED'
  | 'REWARD_ARCHIVED'
  | 'REWARD_REQUESTED'
  | 'REWARD_APPROVED'
  | 'REWARD_REJECTED'
  | 'VOUCHER_REDEEMED'
  | 'PERMISSIONS_UPDATED'
  | 'SUPERADMIN_CHANGED'
  | 'PRESET_CREATED'
  | 'PRESET_UPDATED'
  | 'PRESET_DELETED'
  | 'PRESET_REAPPLIED'
  | 'RECORD_ARCHIVED'
  | 'RECORD_RESTORED'
  | 'RECORD_PURGED'
  | 'RECORD_ANONYMIZED'
  | 'DATA_CORRECTED';

export interface UserAccount {
  uid: string;
  username: string;
  phone: string;
  fullName: string;
  fullNameLower?: string;
  role: UserRole;
  active: boolean;
  authEmail: string;
  recoveryEmail: string;
  photoUrl: string;
  assignedCoachId: string;
  mustChangePassword: boolean;
  passwordChangedAt?: Timestamp | null;
  memberId?: string;
  coachId?: string;
  replacedByUid?: string;
  /** True only for system manager accounts (admin ceiling + superAdmin powers). */
  superAdmin?: boolean;
  /** Explicit per-user permission flags (used for staff/coach; omitted/empty for trainee). */
  permissions?: Partial<Record<string, boolean>>;
  /** ID & name of last applied preset template (copied at apply time). */
  presetId?: string;
  presetName?: string;
  /** Soft-archive & anonymization metadata. */
  archived?: boolean;
  archivedAt?: Timestamp | null;
  archivedBy?: string;
  archiveReason?: string;
  anonymized?: boolean;
  anonymizedAt?: Timestamp | null;
  anonymizedBy?: string;
  leaderboardOptIn: boolean;
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
}

export function getMemberIdForUser(
  user: Pick<UserAccount, 'uid' | 'memberId'>
): string {
  return user.memberId && user.memberId.trim() ? user.memberId.trim() : user.uid;
}

export function getCoachIdForUser(
  user: Pick<UserAccount, 'uid' | 'coachId'>
): string {
  return user.coachId && user.coachId.trim() ? user.coachId.trim() : user.uid;
}

export type ExpiredCheckInMode = 'block' | 'allow_with_warning';

export interface SystemSettings {
  gymName: string;
  gymNameEn: string;
  phone: string;
  address: string;
  timezone: 'Africa/Cairo';
  currency: 'EGP';
  workingHours: string;
  bookingCancelHoursBefore?: number;
  // Phase 4: Check-in, auto-close, capacity/crowd, rotating QR, soft geofence & WhatsApp templates
  expiredCheckInMode?: ExpiredCheckInMode;
  autoCloseVisitsTime?: string; // HH:MM (Africa/Cairo)
  gymCapacity?: number; // 10..1000
  crowdLowMaxPct?: number; // 10..80
  crowdMediumMaxPct?: number; // 20..95
  qrRefreshSeconds?: number; // 30..180
  geofenceEnabled?: boolean;
  gymLatitude?: number;
  gymLongitude?: number;
  geofenceRadiusMeters?: number; // 25..2000
  whatsappTemplateExpiring?: string;
  whatsappTemplateDebt?: string;
  whatsappTemplateAbsent?: string;
  // Public "Join the Community" Lead Form Settings
  joinFormEnabled?: boolean;
  joinFormWelcomeText?: string;
  joinFormRetentionDays?: number; // 7..365
  whatsappTemplateJoinReply?: string;
  /** Admin-only diagnostic logging toggle for troubleshooting self check-in steps. */
  checkInDiagnosticsEnabled?: boolean;
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface PublicGymProfile {
  gymName: string;
  gymNameEn: string;
  phone: string;
  address: string;
  workingHours: string;
  joinFormEnabled: boolean;
  joinFormWelcomeText: string;
  updatedAt: Timestamp | null;
}

export const SYSTEM_SETTINGS_DEFAULTS = {
  bookingCancelHoursBefore: 2,
  expiredCheckInMode: 'block' as ExpiredCheckInMode,
  autoCloseVisitsTime: '23:59',
  gymCapacity: 60,
  crowdLowMaxPct: 40,
  crowdMediumMaxPct: 75,
  qrRefreshSeconds: 60,
  geofenceEnabled: false,
  gymLatitude: 30.0444,
  gymLongitude: 31.2357,
  geofenceRadiusMeters: 200,
  whatsappTemplateExpiring:
    'أهلاً يا كابتن {name} 💪 اشتراكك في {gym_name} سينتهي يوم {end_date}. تقدر تجدد دلوقتي في الاستقبال عشان تكمل تمرينك بدون انقطاع!',
  whatsappTemplateDebt:
    'أهلاً يا كابتن {name}، نذكّرك بوجود رصيد متبقٍ على اشتراكك في {gym_name} بقيمة {amount} ج.م. يسعدنا سدادها في أقرب زيارة.',
  whatsappTemplateAbsent:
    'أهلاً يا كابتن {name}، وحشتنا في {gym_name}! بقالك فترة مش بنشوفك في الصالة. مستنيينك ترجع تكمل هدفك الرياضي 💪',
  joinFormEnabled: true,
  joinFormWelcomeText:
    'انضم إلى عائلة LIFE STYLE GYM وسجّل بياناتك الآن ليتواصل معك فريق الاستقبال وتحديد أنسب برنامج رياضي وباقة اشتراك لك.',
  joinFormRetentionDays: 30,
  whatsappTemplateJoinReply:
    'أهلاً بك يا {name} في {gym_name} 💪 استلمنا طلب انضمامك ({goal}) ويسعدنا تحديد موعدك لزيارة النادي والتعرف على الباقات المناسبة لك.',
  checkInDiagnosticsEnabled: false,
} as const;

export function resolveSystemSettings(settings: SystemSettings | null | undefined) {
  return {
    gymName: settings?.gymName || 'LIFE STYLE GYM',
    gymNameEn: settings?.gymNameEn || 'LIFE STYLE GYM',
    phone: settings?.phone || '',
    address: settings?.address || 'القاهرة، مصر',
    workingHours: settings?.workingHours || 'يومياً من 7:00 صباحاً حتى 12:00 منتصف الليل',
    bookingCancelHoursBefore:
      typeof settings?.bookingCancelHoursBefore === 'number'
        ? settings.bookingCancelHoursBefore
        : SYSTEM_SETTINGS_DEFAULTS.bookingCancelHoursBefore,
    expiredCheckInMode:
      settings?.expiredCheckInMode === 'allow_with_warning'
        ? ('allow_with_warning' as ExpiredCheckInMode)
        : SYSTEM_SETTINGS_DEFAULTS.expiredCheckInMode,
    autoCloseVisitsTime:
      settings?.autoCloseVisitsTime || SYSTEM_SETTINGS_DEFAULTS.autoCloseVisitsTime,
    gymCapacity:
      typeof settings?.gymCapacity === 'number' && settings.gymCapacity >= 10
        ? settings.gymCapacity
        : SYSTEM_SETTINGS_DEFAULTS.gymCapacity,
    crowdLowMaxPct:
      typeof settings?.crowdLowMaxPct === 'number'
        ? settings.crowdLowMaxPct
        : SYSTEM_SETTINGS_DEFAULTS.crowdLowMaxPct,
    crowdMediumMaxPct:
      typeof settings?.crowdMediumMaxPct === 'number'
        ? settings.crowdMediumMaxPct
        : SYSTEM_SETTINGS_DEFAULTS.crowdMediumMaxPct,
    qrRefreshSeconds:
      typeof settings?.qrRefreshSeconds === 'number'
        ? settings.qrRefreshSeconds
        : SYSTEM_SETTINGS_DEFAULTS.qrRefreshSeconds,
    geofenceEnabled: Boolean(settings?.geofenceEnabled),
    gymLatitude:
      typeof settings?.gymLatitude === 'number'
        ? settings.gymLatitude
        : SYSTEM_SETTINGS_DEFAULTS.gymLatitude,
    gymLongitude:
      typeof settings?.gymLongitude === 'number'
        ? settings.gymLongitude
        : SYSTEM_SETTINGS_DEFAULTS.gymLongitude,
    geofenceRadiusMeters:
      typeof settings?.geofenceRadiusMeters === 'number'
        ? settings.geofenceRadiusMeters
        : SYSTEM_SETTINGS_DEFAULTS.geofenceRadiusMeters,
    whatsappTemplateExpiring:
      settings?.whatsappTemplateExpiring !== undefined && settings.whatsappTemplateExpiring !== ''
        ? settings.whatsappTemplateExpiring
        : SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateExpiring,
    whatsappTemplateDebt:
      settings?.whatsappTemplateDebt !== undefined && settings.whatsappTemplateDebt !== ''
        ? settings.whatsappTemplateDebt
        : SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateDebt,
    whatsappTemplateAbsent:
      settings?.whatsappTemplateAbsent !== undefined && settings.whatsappTemplateAbsent !== ''
        ? settings.whatsappTemplateAbsent
        : SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateAbsent,
    joinFormEnabled:
      typeof settings?.joinFormEnabled === 'boolean'
        ? settings.joinFormEnabled
        : SYSTEM_SETTINGS_DEFAULTS.joinFormEnabled,
    joinFormWelcomeText:
      settings?.joinFormWelcomeText !== undefined && settings.joinFormWelcomeText !== ''
        ? settings.joinFormWelcomeText
        : SYSTEM_SETTINGS_DEFAULTS.joinFormWelcomeText,
    joinFormRetentionDays:
      typeof settings?.joinFormRetentionDays === 'number'
        ? settings.joinFormRetentionDays
        : SYSTEM_SETTINGS_DEFAULTS.joinFormRetentionDays,
    whatsappTemplateJoinReply:
      settings?.whatsappTemplateJoinReply !== undefined && settings.whatsappTemplateJoinReply !== ''
        ? settings.whatsappTemplateJoinReply
        : SYSTEM_SETTINGS_DEFAULTS.whatsappTemplateJoinReply,
    checkInDiagnosticsEnabled:
      typeof settings?.checkInDiagnosticsEnabled === 'boolean'
        ? settings.checkInDiagnosticsEnabled
        : SYSTEM_SETTINGS_DEFAULTS.checkInDiagnosticsEnabled,
  };
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  targetUid: string;
  targetLabel: string;
  details: string;
  createdAt: Timestamp | null;
}

export interface AccountsSummary {
  totalUsers: number;
  activeAdmins: number;
  activeSuperAdmins?: number;
  activeStaff: number;
  activeCoaches: number;
  activeTrainees: number;
  disabledUsers: number;
  updatedAt: Timestamp | null;
}

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  admin: 'مدير النادي',
  staff: 'موظف',
  coach: 'مدرب',
  trainee: 'متدرب',
};

export const ROLE_DESCRIPTIONS_AR: Record<UserRole, string> = {
  admin: 'صلاحية كاملة على النظام، إدارة الحسابات والصلاحيات، الإعدادات، سجل التدقيق، والتقارير المالية.',
  staff: 'إدارة الأعضاء والاشتراكات والمدفوعات والحضور. لا يرى تقارير الأرباح أو إعدادات النظام.',
  coach: 'إدارة المتدربين المعيّنين له فقط، خطط التمرين، التعليمات، الملاحظات، ومتابعة التقدم.',
  trainee: 'عرض بياناته الخاصة فقط (اشتراكه، مدفوعاته، حضوره، وتعليمات مدربه) وتعديل صورته الشخصية وتسجيل الحضور.',
};

export const AUDIT_ACTION_LABELS_AR: Record<AuditAction, string> = {
  SYSTEM_INITIALIZED: 'تهيئة النظام وإنشاء المدير الأول',
  USER_CREATED: 'إنشاء حساب جديد',
  USER_UPDATED: 'تعديل بيانات حساب',
  USER_DISABLED: 'تعطيل حساب',
  USER_ENABLED: 'إعادة تفعيل حساب',
  ROLE_CHANGED: 'تغيير صلاحية حساب',
  PASSWORD_RESET_SENT: 'إرسال رابط إعادة تعيين كلمة المرور',
  PASSWORD_CHANGE_FORCED: 'إلزام تغيير كلمة المرور عند الدخول القادم',
  PASSWORD_CHANGED: 'تغيير كلمة المرور',
  LOGIN_REISSUED: 'إصدار بيانات دخول جديدة وإعادة ربط ملف العضو',
  SETTINGS_UPDATED: 'تحديث إعدادات النادي',
  SPORT_CREATED: 'إضافة نشاط رياضي جديد',
  SPORT_UPDATED: 'تعديل بيانات نشاط رياضي',
  SPORT_ARCHIVED: 'أرشفة نشاط رياضي',
  SPORT_RESTORED: 'استعادة نشاط رياضي',
  PLAN_CREATED: 'إنشاء باقة اشتراك جديدة',
  PLAN_UPDATED: 'تعديل باقة اشتراك',
  PLAN_ARCHIVED: 'أرشفة باقة اشتراك',
  PLAN_RESTORED: 'استعادة باقة اشتراك',
  MEMBER_CREATED: 'تسجيل عضو جديد',
  MEMBER_UPDATED: 'تعديل بيانات عضو',
  MEMBER_DISABLED: 'تعطيل ملف عضو',
  MEMBER_ENABLED: 'إعادة تفعيل ملف عضو',
  MEASUREMENT_RECORDED: 'تسجيل قياسات جسم لعضو',
  COACH_NOTE_UPDATED: 'تحديث ملاحظات المدرب',
  SUBSCRIPTION_CREATED: 'إنشاء اشتراك جديد',
  SUBSCRIPTION_RENEWED: 'تجديد اشتراك',
  SUBSCRIPTION_UPGRADED: 'ترقية اشتراك',
  SUBSCRIPTION_FROZEN: 'تجميد اشتراك',
  SUBSCRIPTION_UNFROZEN: 'إلغاء تجميد اشتراك',
  SUBSCRIPTION_CANCELLED: 'إلغاء اشتراك',
  PAYMENT_RECORDED: 'تسجيل دفعة مالية',
  PAYMENT_VOIDED: 'إلغاء (عكس) دفعة مالية',
  COACH_PROFILE_UPDATED: 'تحديث ملف مدرب',
  COACH_COMPENSATION_UPDATED: 'تحديث راتب/عمولة مدرب',
  CLASS_CREATED: 'إضافة حصة في الجدول الأسبوعي',
  CLASS_UPDATED: 'تعديل حصة في الجدول الأسبوعي',
  CLASS_ARCHIVED: 'أرشفة حصة من الجدول الأسبوعي',
  BOOKING_CREATED: 'حجز حصة تدريبية',
  BOOKING_CANCELLED: 'إلغاء حجز حصة تدريبية',
  INCOME_RECORDED: 'تسجيل إيراد إضافي',
  INCOME_VOIDED: 'إلغاء (عكس) إيراد إضافي',
  EXPENSE_RECORDED: 'تسجيل مصروف جديد',
  EXPENSE_VOIDED: 'إلغاء (عكس) مصروف',
  COACH_PAYOUT_RECORDED: 'صرف راتب أو عمولة مدرب',
  COACH_PAYOUT_VOIDED: 'إلغاء صرف راتب/عمولة مدرب',
  CASH_CLOSING_CREATED: 'تقفيل الخزينة اليومي',
  CASH_CLOSING_VOIDED: 'إلغاء تقفيل خزينة يومي',
  ATTENDANCE_CHECKED_IN: 'تسجيل حضور عضو',
  ATTENDANCE_CHECKED_OUT: 'تسجيل انصراف / إغلاق زيارة',
  ATTENDANCE_CORRECTED: 'تسجيل تصحيح لسجل حضور',
  ATTENDANCE_VOIDED: 'إلغاء (عكس) تسجيل حضور',
  RECEPTION_QR_ROTATED: 'توليد رمز QR جديد للاستقبال',
  WORKOUT_PLAN_SAVED: 'حفظ خطة تمرين وتعليمات لمتدرب',
  EXERCISE_CREATED: 'إضافة تمرين جديد لمكتبة التمارين',
  EXERCISE_UPDATED: 'تعديل تمرين في مكتبة التمارين',
  EXERCISE_ARCHIVED: 'أرشفة تمرين من مكتبة التمارين',
  GYM_CROWD_UPDATED: 'تحديث إعدادات مؤشر ازدحام الجيم',
  FINANCE_SETTINGS_UPDATED: 'تحديث الإعدادات المالية وحدود الصرف',
  INCOME_CATEGORY_SAVED: 'حفظ فئة إيرادات غير الاشتراكات',
  INCOME_CATEGORY_ARCHIVED: 'أرشفة فئة إيرادات',
  EXPENSE_CATEGORY_SAVED: 'حفظ فئة مصروفات',
  EXPENSE_CATEGORY_ARCHIVED: 'أرشفة فئة مصروفات',
  EXPENSE_APPROVED: 'اعتماد مصروف معلق',
  INSTALLMENT_SAVED: 'إنشاء أو تحديث جدول أقساط',
  PAYROLL_RUN_CREATED: 'إصدار مسير رواتب شهري',
  ADVANCE_RECORDED: 'تسجيل سلفة مدرب أو موظف',
  ADVANCE_VOIDED: 'إلغاء (عكس) سلفة موظف/مدرب',
  CLASS_DELIVERED_LOGGED: 'تسجيل حصة تدريبية منفّذة للمدرب',
  CLASS_DELIVERED_VOIDED: 'إلغاء تسجيل حصة تدريبية منفّذة',
  FINANCE_SUMMARIES_REBUILT: 'إعادة بناء الملخصات المالية من السجلات المصدرية',
  ATTENDANCE_SUMMARIES_REBUILT: 'إعادة بناء ملخصات الحضور والتشغيل من السجلات المصدرية',
  FULL_BACKUP_EXPORTED: 'تصدير نسخة احتياطية شاملة لبيانات النادي',
  JOIN_REQUEST_UPDATED: 'تحديث حالة طلب انضمام للمجتمع',
  JOIN_REQUEST_CONVERTED: 'تحويل طلب انضمام إلى عضو رسمي بالنادي',
  JOIN_REQUEST_ARCHIVED: 'أرشفة طلب انضمام قديم مع سبب موثق',
  POINTS_SETTINGS_UPDATED: 'تحديث إعدادات نظام النقاط والمستويات والجوائز',
  POINTS_ADJUSTED: 'تعديل رصيد نقاط عضو يدوياً مع سبب موثق',
  POINTS_SUMMARIES_REBUILT: 'إعادة بناء ملخصات النقاط والمتصدرين من السجل المصدري',
  REWARD_CREATED: 'إضافة مكافأة جديدة في كتالوج الجوائز',
  REWARD_UPDATED: 'تعديل مكافأة في كتالوج الجوائز',
  REWARD_ARCHIVED: 'أرشفة مكافأة من كتالوج الجوائز',
  REWARD_REQUESTED: 'طلب استبدال نقاط بمكافأة',
  REWARD_APPROVED: 'اعتماد طلب استبدال مكافأة وإصدار قسيمة',
  REWARD_REJECTED: 'رفض طلب مكافأة واسترداد النقاط المحجوزة',
  VOUCHER_REDEEMED: 'استخدام قسيمة مكافأة صالحة لمرة واحدة في الاشتراك',
  PERMISSIONS_UPDATED: 'تعديل صلاحيات حساب (قبل/بعد)',
  SUPERADMIN_CHANGED: 'منح أو سحب صلاحية مدير النظام',
  PRESET_CREATED: 'إنشاء قالب صلاحيات جديد',
  PRESET_UPDATED: 'تعديل قالب صلاحيات',
  PRESET_DELETED: 'حذف قالب صلاحيات',
  PRESET_REAPPLIED: 'إعادة تطبيق قالب صلاحيات على حساب',
  RECORD_ARCHIVED: 'أرشفة سجل ونقله إلى سلة المحذوفات',
  RECORD_RESTORED: 'استرجاع سجل من سلة المحذوفات',
  RECORD_PURGED: 'حذف نهائي لسجل خالٍ من التبعيات',
  RECORD_ANONYMIZED: 'أرشفة دائمة وإخفاء البيانات الشخصية',
  DATA_CORRECTED: 'تصحيح بيانات مرجعية (مدير النظام)',
};
