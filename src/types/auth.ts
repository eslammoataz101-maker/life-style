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
  | 'SETTINGS_UPDATED';

export interface UserAccount {
  uid: string;
  username: string;
  phone: string;
  fullName: string;
  role: UserRole;
  active: boolean;
  authEmail: string;
  recoveryEmail: string;
  photoUrl: string;
  assignedCoachId: string;
  mustChangePassword: boolean;
  leaderboardOptIn: boolean;
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
}

export interface SystemSettings {
  gymName: string;
  gymNameEn: string;
  phone: string;
  address: string;
  timezone: 'Africa/Cairo';
  currency: 'EGP';
  workingHours: string;
  updatedAt: Timestamp | null;
  updatedBy: string;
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
  activeStaff: number;
  activeCoaches: number;
  activeTrainees: number;
  disabledUsers: number;
  updatedAt: Timestamp | null;
}

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  admin: 'مدير النظام',
  staff: 'موظف استقبال',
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
  SETTINGS_UPDATED: 'تحديث إعدادات النادي',
};
