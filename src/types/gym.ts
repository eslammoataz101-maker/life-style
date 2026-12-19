import type { Timestamp } from 'firebase/firestore';

export type SportIconKey =
  | 'dumbbell'
  | 'swords'
  | 'flame'
  | 'waves'
  | 'music'
  | 'heart'
  | 'bike'
  | 'trophy'
  | 'target'
  | 'zap'
  | 'footprints'
  | 'shield';

// Verbatim synchronized constraints from firebase-blueprint.json & firestore.rules
export const SPORT_VALIDATION_LIMITS = {
  nameMin: 2,
  nameMax: 80,
  descriptionMax: 400,
  maxCapacityMin: 1,
  maxCapacityMax: 500,
  maxCoaches: 20,
  hexColorRegex: /^#[0-9A-Fa-f]{6}$/,
} as const;

export interface SportActivity {
  id: string;
  name: string;
  nameLower: string;
  icon: SportIconKey;
  color: string;
  description: string;
  maxCapacity: number;
  defaultCoachIds: string[];
  defaultCoachNames: string[];
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

export interface OperationsSummary {
  totalSports?: number;
  activeSports?: number;
  totalPlans?: number;
  activePlans?: number;
  totalMembers?: number;
  activeMembers?: number;
  expiringMembers?: number;
  expiredMembers?: number;
  frozenMembers?: number;
  activeSubscriptions?: number;
  totalCoaches?: number;
  activeClasses?: number;
  updatedAt: Timestamp | null;
}

export interface SportIconOption {
  key: SportIconKey;
  labelAr: string;
}

export const SPORT_ICON_OPTIONS: SportIconOption[] = [
  { key: 'dumbbell', labelAr: 'حديد / جيم' },
  { key: 'swords', labelAr: 'ملاكمة / فنون قتالية' },
  { key: 'flame', labelAr: 'كروس فت / حرق دهون' },
  { key: 'waves', labelAr: 'سباحة' },
  { key: 'music', labelAr: 'زومبا / إيروبكس' },
  { key: 'heart', labelAr: 'كارديو / لياقة' },
  { key: 'bike', labelAr: 'سبينينج / دراجات' },
  { key: 'trophy', labelAr: 'بطولات / تأهيل' },
  { key: 'target', labelAr: 'دفاع عن النفس' },
  { key: 'zap', labelAr: 'HIIT / طاقة' },
  { key: 'footprints', labelAr: 'جري / ألعاب قوى' },
  { key: 'shield', labelAr: 'كونغ فو / جودو' },
];

export interface SportColorSwatch {
  hex: string;
  labelAr: string;
}

export const SPORT_COLOR_SWATCHES: SportColorSwatch[] = [
  { hex: '#C9A84C', labelAr: 'ذهبي لايف ستايل' },
  { hex: '#A52A2A', labelAr: 'أحمر قتالي' },
  { hex: '#10B981', labelAr: 'أخضر لياقة' },
  { hex: '#0EA5E9', labelAr: 'أزرق سباحة' },
  { hex: '#F59E0B', labelAr: 'كهرماني طاقة' },
  { hex: '#8B5CF6', labelAr: 'بنفسجي إيقاعي' },
  { hex: '#F43F5E', labelAr: 'وردي زومبا' },
  { hex: '#E4E4E7', labelAr: 'بلاتيني' },
];

// ============================================================================
// Subscription Plans (Synchronized with firebase-blueprint.json & firestore.rules)
// ============================================================================

export type PlanType = 'duration' | 'sessions';

export const PLAN_TYPE_LABELS_AR: Record<PlanType, string> = {
  duration: 'بالمدة (أيام)',
  sessions: 'بعدد الحصص',
};

export const PLAN_VALIDATION_LIMITS = {
  nameMin: 2,
  nameMax: 100,
  minSports: 1,
  maxSports: 20,
  durationDaysMin: 0,
  durationDaysMax: 1095,
  sessionCountMin: 0,
  sessionCountMax: 500,
  priceEgpMin: 0,
  priceEgpMax: 500000,
  allowedFreezeDaysMin: 0,
  allowedFreezeDaysMax: 180,
  descriptionMax: 400,
} as const;

export interface SubscriptionPlan {
  id: string;
  name: string;
  nameLower: string;
  sportIds: string[];
  sportNames: string[];
  type: PlanType;
  durationDays: number;
  sessionCount: number;
  priceEgp: number;
  allowedFreezeDays: number;
  description: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

// ============================================================================
// Members & Measurements (Synchronized with firebase-blueprint.json & firestore.rules)
// ============================================================================

export type MemberGender = 'male' | 'female' | 'unspecified';

export type MemberSubscriptionStatus =
  | 'none'
  | 'active'
  | 'expiring'
  | 'expired'
  | 'frozen'
  | 'cancelled';

export type PaymentMethod = 'cash' | 'vodafone_cash' | 'instapay' | 'card';

export const MEMBER_GENDER_LABELS_AR: Record<MemberGender, string> = {
  male: 'ذكر',
  female: 'أنثى',
  unspecified: 'غير محدد',
};

export const SUBSCRIPTION_STATUS_LABELS_AR: Record<MemberSubscriptionStatus, string> = {
  none: 'بدون اشتراك',
  active: 'نشط',
  expiring: 'قارب على الانتهاء',
  expired: 'منتهي',
  frozen: 'مجمّد',
  cancelled: 'ملغي',
};

export const PAYMENT_METHOD_LABELS_AR: Record<PaymentMethod, string> = {
  cash: 'نقدي (كاش)',
  vodafone_cash: 'فودافون كاش',
  instapay: 'إنستا باي',
  card: 'بطاقة بنكية',
};

export const MEMBER_VALIDATION_LIMITS = {
  fullNameMin: 2,
  fullNameMax: 100,
  goalMax: 150,
  emergencyNameMax: 100,
  healthNotesMax: 600,
  coachNotesMax: 1000,
  maxSports: 20,
  dateRegex: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;

export const MEASUREMENT_VALIDATION_LIMITS = {
  weightMin: 20,
  weightMax: 400,
  heightMin: 0,
  heightMax: 260,
  bodyFatMin: 0,
  bodyFatMax: 80,
  circumferenceMin: 0,
  circumferenceMax: 300,
  notesMax: 300,
} as const;

export interface MemberProfile {
  id: string;
  userUid: string;
  fullName: string;
  fullNameLower: string;
  phone: string;
  username: string;
  photoUrl: string;
  birthDate: string;
  gender: MemberGender;
  goal: string;
  goalWeightKg?: number;
  emergencyContactName: string;
  emergencyContactPhone: string;
  healthNotes: string;
  coachNotes: string;
  startDate: string;
  assignedCoachId: string;
  assignedCoachName: string;
  sportIds: string[];
  activeSubscriptionId: string;
  subscriptionStatus: MemberSubscriptionStatus;
  subscriptionEndDate: string;
  remainingSessions: number;
  totalDebtEgp: number;
  attendanceCount: number;
  lastAttendanceAt: string;
  latestWeightKg: number;
  latestHeightCm: number;
  latestBodyFatPct: number;
  active: boolean;
  archived?: boolean;
  archivedAt?: Timestamp | null;
  archivedBy?: string;
  archiveReason?: string;
  anonymized?: boolean;
  anonymizedAt?: Timestamp | null;
  anonymizedBy?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

export interface BodyMeasurement {
  id: string;
  memberId: string;
  recordedDate: string;
  weightKg: number;
  heightCm: number;
  bodyFatPct: number;
  waistCm?: number;
  chestCm?: number;
  armCm?: number;
  notes: string;
  recordedBy: string;
  recordedByRole?: 'admin' | 'staff' | 'coach' | 'trainee';
  createdAt: Timestamp | null;
  pendingSync?: boolean;
}

export interface MemberSubscriptionRecord {
  id: string;
  memberId: string;
  memberName: string;
  assignedCoachId: string;
  planId: string;
  planName: string;
  sportIds: string[];
  sportNames: string[];
  type: PlanType;
  startDate: string;
  endDate: string;
  originalEndDate: string;
  totalSessions: number;
  usedSessions: number;
  basePriceEgp: number;
  discountType: 'none' | 'amount' | 'percent';
  discountValue: number;
  discountAmountEgp: number;
  finalPriceEgp: number;
  paidAmountEgp: number;
  remainingAmountEgp: number;
  allowedFreezeDays: number;
  usedFreezeDays: number;
  frozenAt: string;
  status: Exclude<MemberSubscriptionStatus, 'none'>;
  cancelReason: string;
  notes: string;
  upgradedFromId: string;
  voucherId?: string;
  voucherCode?: string;
  redemptionId?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export type PaymentKind = 'subscription' | 'other' | 'reversal';

export const PAYMENT_KIND_LABELS_AR: Record<PaymentKind, string> = {
  subscription: 'دفعة اشتراك',
  other: 'إيراد غير اشتراك',
  reversal: 'قيد عكسي',
};

export interface PaymentRecord {
  id: string;
  subscriptionId: string;
  memberId: string;
  memberName: string;
  amountEgp: number;
  method: PaymentMethod;
  paymentDate: string;
  receiptNumber: string;
  notes: string;
  status: 'completed' | 'voided';
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  createdAt: Timestamp | null;
  createdBy: string;
  /** Phase 3 unified income ledger fields */
  kind?: PaymentKind;
  categoryId?: string;
  categoryName?: string;
  referenceNumber?: string;
  reversedPaymentId?: string;
  reversalPaymentId?: string;
  recordedByName?: string;
  lockedByClosingId?: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

export const SUBSCRIPTION_VALIDATION_LIMITS = {
  maxNotes: 500,
  cancelReasonMin: 3,
  cancelReasonMax: 300,
  voidReasonMin: 3,
  voidReasonMax: 300,
  maxPaymentNotes: 400,
  expiringDaysThreshold: 7,
  expiringSessionsThreshold: 2,
} as const;

// ============================================================================
// Coaches & Compensation (Synchronized with firebase-blueprint.json & firestore.rules)
// ============================================================================

export type CoachSalaryType = 'fixed' | 'commission_per_member' | 'commission_per_session' | 'mixed';

export const COACH_SALARY_TYPE_LABELS_AR: Record<CoachSalaryType, string> = {
  fixed: 'راتب شهري ثابت',
  commission_per_member: 'عمولة لكل متدرب',
  commission_per_session: 'عمولة لكل حصة',
  mixed: 'مختلط (راتب ثابت + عمولة)',
};

export const COACH_SALARY_UNIT_AR: Record<CoachSalaryType, string> = {
  fixed: 'شهرياً',
  commission_per_member: 'لكل متدرب',
  commission_per_session: 'لكل حصة',
  mixed: 'عمولة إضافية',
};

export interface WeekdayOption {
  day: number; // 0 = Saturday .. 6 = Friday (Africa/Cairo week)
  labelAr: string;
  shortAr: string;
}

export const WEEKDAY_OPTIONS: WeekdayOption[] = [
  { day: 0, labelAr: 'السبت', shortAr: 'سبت' },
  { day: 1, labelAr: 'الأحد', shortAr: 'أحد' },
  { day: 2, labelAr: 'الإثنين', shortAr: 'إثنين' },
  { day: 3, labelAr: 'الثلاثاء', shortAr: 'ثلاثاء' },
  { day: 4, labelAr: 'الأربعاء', shortAr: 'أربعاء' },
  { day: 5, labelAr: 'الخميس', shortAr: 'خميس' },
  { day: 6, labelAr: 'الجمعة', shortAr: 'جمعة' },
];

export const WEEKDAY_LABEL_MAP: Record<number, string> = {
  0: 'السبت',
  1: 'الأحد',
  2: 'الإثنين',
  3: 'الثلاثاء',
  4: 'الأربعاء',
  5: 'الخميس',
  6: 'الجمعة',
};

export const COACH_VALIDATION_LIMITS = {
  fullNameMin: 2,
  fullNameMax: 100,
  workingHoursMax: 120,
  bioMax: 400,
  maxSports: 20,
  maxWorkingDays: 7,
  amountEgpMin: 0,
  amountEgpMax: 500000,
  compensationNotesMax: 300,
} as const;

export interface CoachProfile {
  id: string;
  userUid: string;
  fullName: string;
  fullNameLower: string;
  phone: string;
  photoUrl: string;
  sportIds: string[];
  sportNames: string[];
  workingDays: number[];
  workingHours: string;
  assignedTraineesCount: number;
  bio: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

export interface CoachCompensation {
  coachId: string;
  salaryType: CoachSalaryType;
  amountEgp: number;
  baseSalaryEgp?: number;
  commissionBasis?: 'member' | 'session';
  employeeRole?: 'coach' | 'staff';
  employeeName?: string;
  notes: string;
  updatedAt: Timestamp | null;
  updatedBy: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

// ============================================================================
// Weekly Schedule Classes (Synchronized with firestore.rules — used read-only in Coaches & full CRUD in Schedule)
// ============================================================================

export interface GymClass {
  id: string;
  title: string;
  sportId: string;
  sportName: string;
  sportColor: string;
  coachId: string;
  coachName: string;
  room: string;
  dayOfWeek: number; // 0 = Saturday .. 6 = Friday
  startTime: string; // HH:MM (24h)
  endTime: string; // HH:MM (24h)
  startMinutes: number;
  endMinutes: number;
  capacity: number;
  bookedCount: number;
  waitlistCount: number;
  recurringWeekly: boolean;
  active: boolean;
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export type BookingStatus = 'booked' | 'waitlisted' | 'cancelled' | 'attended' | 'no_show';

export const BOOKING_STATUS_LABELS_AR: Record<BookingStatus, string> = {
  booked: 'محجوز ومؤكد',
  waitlisted: 'قائمة الانتظار',
  cancelled: 'ملغي',
  attended: 'حضر الحصة',
  no_show: 'تغيب عن الحصة',
};

export const CLASS_VALIDATION_LIMITS = {
  titleMin: 2,
  titleMax: 100,
  roomMin: 1,
  roomMax: 80,
  capacityMin: 1,
  capacityMax: 200,
  notesMax: 300,
  cancelReasonMax: 200,
  bookingCancelHoursMin: 0,
  bookingCancelHoursMax: 72,
  defaultBookingCancelHours: 2,
  timeRegex: /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
} as const;

export interface ClassBooking {
  id: string;
  classId: string;
  classTitle: string;
  sportId: string;
  coachId: string;
  sessionDate: string; // YYYY-MM-DD (Africa/Cairo)
  memberId: string;
  memberName: string;
  status: BookingStatus;
  waitlistPosition: number;
  cancelReason: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  /** Client-only flag populated from Firestore DocumentSnapshot.metadata.hasPendingWrites */
  pendingSync?: boolean;
}

// ============================================================================
// Phase 3: Full Finance Module (Synchronized with firebase-blueprint.json & firestore.rules)
// ============================================================================

export type OtherIncomeCategory =
  | 'day_pass'
  | 'pt_session'
  | 'supplements'
  | 'locker'
  | 'merchandise'
  | 'other';

export const OTHER_INCOME_CATEGORY_LABELS_AR: Record<OtherIncomeCategory, string> = {
  day_pass: 'دخول يومي (داي يوز)',
  pt_session: 'جلسة تدريب شخصي (PT)',
  supplements: 'مكملات ومشروبات',
  locker: 'إيجار لوكر / خزنة',
  merchandise: 'ملابس ومستلزمات رياضية',
  other: 'إيرادات أخرى',
};

export type ExpenseCategory =
  | 'rent'
  | 'utilities'
  | 'maintenance'
  | 'equipment'
  | 'supplies'
  | 'marketing'
  | 'staff_salary'
  | 'other';

export const EXPENSE_CATEGORY_LABELS_AR: Record<ExpenseCategory, string> = {
  rent: 'إيجار المكان',
  utilities: 'كهرباء ومياه وإنترنت',
  maintenance: 'صيانة وإصلاحات',
  equipment: 'أجهزة ومعدات رياضية',
  supplies: 'نظافة ومستلزمات تشغيل',
  marketing: 'إعلانات وتسويق',
  staff_salary: 'رواتب موظفين وإدارة',
  other: 'مصروفات أخرى',
};

export const FINANCE_VALIDATION_LIMITS = {
  titleMin: 2,
  titleMax: 120,
  customerOrVendorMax: 100,
  invoiceRefMax: 60,
  shiftLabelMin: 1,
  shiftLabelMax: 40,
  notesMax: 400,
  voidReasonMin: 3,
  voidReasonMax: 300,
  maxIncomeAmountEgp: 500000,
  maxExpenseAmountEgp: 1000000,
  maxPayoutAmountEgp: 1000000,
} as const;

export interface OtherIncomeRecord {
  id: string;
  title: string;
  titleLower: string;
  category: OtherIncomeCategory;
  customerName: string;
  amountEgp: number;
  method: PaymentMethod;
  incomeDate: string; // YYYY-MM-DD (Africa/Cairo)
  receiptNumber: string;
  notes: string;
  status: 'completed' | 'voided';
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  createdAt: Timestamp | null;
  createdBy: string;
  createdByName: string;
  pendingSync?: boolean;
}

export interface ExpenseRecord {
  id: string;
  title: string;
  titleLower: string;
  category: string; // Managed category code (e.g. 'rent', 'electricity', or custom)
  categoryId?: string;
  categoryName?: string;
  vendorName: string;
  invoiceRef: string;
  amountEgp: number; // Strict integer EGP
  method: PaymentMethod;
  expenseDate: string; // YYYY-MM-DD (Africa/Cairo)
  notes: string;
  receiptPhotoUrl?: string;
  status: 'completed' | 'pending' | 'voided';
  approvedAt?: Timestamp | null;
  approvedBy?: string;
  isRecurringGenerated?: boolean;
  recurringMonthKey?: string;
  lockedByClosingId?: string;
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  createdAt: Timestamp | null;
  createdBy: string;
  createdByName: string;
  pendingSync?: boolean;
}

export interface CoachPayoutRecord {
  id: string;
  coachId: string;
  coachName: string;
  monthKey: string; // YYYY-MM
  salaryType: CoachSalaryType;
  unitRateEgp: number;
  unitsCount: number;
  baseAmountEgp: number;
  bonusEgp: number;
  deductionEgp: number;
  netAmountEgp: number;
  method: PaymentMethod;
  payoutDate: string; // YYYY-MM-DD (Africa/Cairo)
  receiptNumber: string;
  notes: string;
  status: 'paid' | 'voided';
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  createdAt: Timestamp | null;
  createdBy: string;
  createdByName: string;
  pendingSync?: boolean;
}

export type CashClosingShiftCode = 'morning' | 'evening' | 'full_day';

export const CASH_CLOSING_SHIFT_LABELS_AR: Record<CashClosingShiftCode, string> = {
  morning: 'وردية صباحية',
  evening: 'وردية مسائية',
  full_day: 'اليوم كامل',
};

export interface CashClosingRecord {
  id: string;
  closingDate: string; // YYYY-MM-DD (Africa/Cairo)
  shiftCode?: CashClosingShiftCode;
  shiftLabel: string;
  openingBalanceEgp?: number; // Strict integer EGP carried over from previous closing
  previousClosingId?: string;
  paymentsCount: number;
  otherIncomeCount: number;
  lockedPaymentsCount?: number;
  lockedExpensesCount?: number;
  expectedCashEgp: number;
  expectedVodafoneCashEgp: number;
  expectedInstapayEgp: number;
  expectedCardEgp: number;
  cashOutEgp: number;
  expectedDrawerCashEgp: number;
  actualDrawerCashEgp: number;
  varianceEgp: number;
  notes: string;
  status: 'closed' | 'voided';
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  closedBy: string;
  closedByName: string;
  createdAt: Timestamp | null;
  pendingSync?: boolean;
}

// ============================================================================
// Phase 4: Attendance, Rotating Reception QR & Trainee Portal
// ============================================================================

export type AttendanceMethod = 'qr' | 'personal_qr' | 'manual';

export const ATTENDANCE_METHOD_LABELS_AR: Record<AttendanceMethod, string> = {
  qr: 'مسح QR الكيوسك / رمز الاستقبال',
  personal_qr: 'مسح QR الشخصي بالاستقبال',
  manual: 'تسجيل يدوي (الاستقبال)',
};

export type VisitStatus = 'open' | 'closed' | 'auto_closed';
export type CheckOutMethod = 'qr' | 'manual' | 'auto' | '';
export type AttendanceSubjectRole = 'trainee' | 'coach' | 'staff';
export type CheckInAlertTier = 'green' | 'yellow' | 'red';

export const ATTENDANCE_VALIDATION_LIMITS = {
  qrLifetimeSeconds: 90,
  qrAutoRotateSeconds: 60,
  personalQrTtlSeconds: 90,
  overrideReasonMin: 3,
  overrideReasonMax: 200,
  voidReasonMin: 3,
  voidReasonMax: 300,
  workoutTitleMin: 2,
  workoutTitleMax: 120,
  workoutGoalMax: 160,
  workoutScheduleMax: 200,
  workoutInstructionsMax: 2000,
  maxExercises: 40,
} as const;

export const ATTENDANCE_CODE_LIMITS = {
  minRefreshSeconds: 30,
  maxRefreshSeconds: 180,
  defaultRefreshSeconds: 60,
  graceSeconds: 20,
  codeMinLen: 12,
  codeMaxLen: 64,
  pinRegex: /^[0-9]{6}$/,
  codePrefix: 'LSG-CHECKIN:',
  personalQrPrefix: 'LSG-MEMBER:',
} as const;

export interface AttendanceCodeState {
  code: string;
  pinCode: string;
  active: boolean;
  refreshIntervalSeconds: number;
  rotatedAt: Timestamp | null;
  expiresAt: Timestamp | null;
  rotatedBy: string;
  rotatedByName: string;
}

export interface ReceptionQrState {
  token: string;
  pinCode: string;
  active: boolean;
  rotatedAt: Timestamp | null;
  expiresAt: Timestamp | null;
  rotatedBy: string;
  rotatedByName: string;
}

export interface AttendanceRecord {
  id: string;
  memberId: string;
  memberName: string;
  memberPhone: string;
  assignedCoachId: string;
  subscriptionId: string;
  subscriptionPlanName: string;
  subscriptionStatusAtCheckIn: MemberSubscriptionStatus;
  sessionDeducted: boolean;
  remainingSessionsAfter: number;
  checkInDate: string; // YYYY-MM-DD (Africa/Cairo)
  checkInHour: number; // 0..23
  method: AttendanceMethod;
  qrToken: string;
  overrideExpired: boolean;
  overrideReason: string;
  overrideApprovedBy?: string;
  overrideApprovedByName?: string;
  visitSeq?: number;
  visitStatus?: VisitStatus;
  checkOutAt?: Timestamp | null;
  checkOutDate?: string;
  checkOutMethod?: CheckOutMethod;
  checkOutBy?: string;
  checkOutByName?: string;
  sportId?: string;
  sportName?: string;
  subjectRole?: AttendanceSubjectRole;
  geofenceChecked?: boolean;
  geofenceDistanceMeters?: number;
  isOfflineQueued?: boolean;
  status: 'valid' | 'voided';
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  recordedBy: string;
  recordedByName: string;
  createdAt: Timestamp | null;
  pendingSync?: boolean;
}

export interface OpenVisitRecord {
  memberId: string;
  subjectName: string;
  subjectRole: AttendanceSubjectRole;
  sportId: string;
  sportName: string;
  activeAttendanceId: string;
  visitSeq: number;
  status: VisitStatus;
  checkInDate: string; // YYYY-MM-DD (Africa/Cairo)
  checkInHour: number; // 0..23
  checkedInAt: Timestamp | null;
  checkOutAt: Timestamp | null;
  lastQrCode: string;
  updatedAt: Timestamp | null;
  pendingSync?: boolean;
}

export interface AttendanceSummaryRollup {
  periodKey: string; // YYYY-MM-DD or YYYY-MM
  totalCheckIns?: number;
  totalCheckOuts?: number;
  qrCheckIns?: number;
  personalQrCheckIns?: number;
  manualCheckIns?: number;
  autoClosedCount?: number;
  voidedCount?: number;
  hourCounts?: Record<string, number>;
  sportCounts?: Record<string, number>;
  updatedAt: Timestamp | null;
}

export type AttendanceCorrectionType =
  | 'void_mistake'
  | 'close_open_visit'
  | 'sport_adjustment'
  | 'general_note';

export const ATTENDANCE_CORRECTION_TYPE_LABELS_AR: Record<AttendanceCorrectionType, string> = {
  void_mistake: 'إلغاء تسجيل خاطئ واسترداد الحصة',
  close_open_visit: 'إغلاق زيارة مفتوحة متأخرة',
  sport_adjustment: 'توضيح النشاط أو المدرب (سجل إلحاقي)',
  general_note: 'ملاحظة تصحيحية إدارية',
};

export interface AttendanceCorrectionRecord {
  id: string;
  attendanceId: string;
  memberId: string;
  memberName: string;
  checkInDate: string; // YYYY-MM-DD
  correctionType: AttendanceCorrectionType;
  previousSummary: string;
  newSummary: string;
  reason: string;
  appliedVoid: boolean;
  closedOpenVisit: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp | null;
  pendingSync?: boolean;
}

export interface WorkoutPlan {
  id: string;
  memberId: string;
  memberName: string;
  coachId: string;
  coachName: string;
  title: string;
  goal: string;
  scheduleSummary: string;
  instructions: string;
  dietNotes?: string;
  exercises: string[];
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export interface WorkoutCompletionRecord {
  id: string; // ${memberId}_${planId}_${dateKey}
  memberId: string;
  planId: string;
  dateKey: string; // YYYY-MM-DD (Africa/Cairo)
  completedIndices: number[];
  updatedAt: Timestamp | null;
  pendingSync?: boolean;
}

// ============================================================================
// Phase 5: Exercise Library, Badges, Opt-In Leaderboard & Live Gym Crowd
// ============================================================================

export type MuscleGroup =
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'arms'
  | 'legs'
  | 'core'
  | 'full_body'
  | 'cardio'
  | 'mobility'
  | 'combat';

export type ExerciseDifficulty = 'beginner' | 'intermediate' | 'advanced';

export const MUSCLE_GROUP_LABELS_AR: Record<MuscleGroup, string> = {
  chest: 'الصدر',
  back: 'الظهر',
  shoulders: 'الأكتاف',
  arms: 'الذراعين (باي وتراي)',
  legs: 'الأرجل والأرداف',
  core: 'البطن والوسط',
  full_body: 'الجسم كامل',
  cardio: 'كارديو وحرق دهون',
  mobility: 'مرونة وإطالة',
  combat: 'ملاكمة وفنون قتالية',
};

export const EXERCISE_DIFFICULTY_LABELS_AR: Record<ExerciseDifficulty, string> = {
  beginner: 'مبتدئ',
  intermediate: 'متوسط',
  advanced: 'متقدم',
};

export const EXERCISE_VALIDATION_LIMITS = {
  titleMin: 2,
  titleMax: 120,
  equipmentMax: 100,
  setsRepsMax: 80,
  urlMax: 500,
  instructionsMax: 1500,
  tipsMax: 600,
  httpsUrlRegex: /^https:\/\/[^\s]+$/,
} as const;

export interface ExerciseItem {
  id: string;
  title: string;
  titleLower: string;
  muscleGroup: MuscleGroup;
  sportId: string;
  sportName: string;
  difficulty: ExerciseDifficulty;
  equipment: string;
  setsReps: string;
  videoUrl: string;
  thumbnailUrl: string;
  instructions: string;
  tips: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  createdByName: string;
  pendingSync?: boolean;
}

export interface LeaderboardEntry {
  memberId: string;
  displayName: string;
  photoUrl: string;
  optedIn: boolean;
  monthKey: string; // YYYY-MM
  monthlyCheckIns: number;
  currentStreakDays: number;
  totalCheckIns: number;
  badgesCount: number;
  monthlyPoints?: number;
  monthlyGoalVisits?: number;
  monthlyConsistencyPct?: number;
  lifetimePoints?: number;
  level?: PointsLevel;
  updatedAt: Timestamp | null;
}

export type BadgeTier = 'bronze' | 'silver' | 'gold' | 'crimson';

export interface AchievementBadge {
  id: string;
  titleAr: string;
  descriptionAr: string;
  tier: BadgeTier;
  earned: boolean;
  progressLabel: string;
  progressPct: number;
}

export interface GymCrowdSummary {
  dateKey: string; // YYYY-MM-DD (Africa/Cairo)
  capacity: number;
  todayTotalCheckIns: number;
  activeHour: number; // 0..23
  activeHourCount: number;
  prevHour: number; // -1..23
  prevHourCount: number;
  manualOverrideCount: number; // -1 = auto
  updatedAt: Timestamp | null;
}

export type CrowdLevel = 'quiet' | 'moderate' | 'busy' | 'peak';

export interface GymCrowdStatus {
  estimatedNow: number;
  capacity: number;
  occupancyPct: number;
  level: CrowdLevel;
  labelAr: string;
  adviceAr: string;
  todayTotalCheckIns: number;
  isManualOverride: boolean;
  updatedAt: Timestamp | null;
}

// ============================================================================
// Phase 3 Extended Finance: Categories, Settings, Receipts, Installments & Payroll
// Money Representation: ALL amounts stored as strict INTEGER EGP (never floats).
// ============================================================================

export const FINANCE_CONFIG_LIMITS = {
  categoryNameMin: 2,
  categoryNameMax: 80,
  categoryCodeRegex: /^[a-z0-9_]{2,40}$/,
  descriptionMax: 300,
  vendorMax: 100,
  receiptPrefixRegex: /^[A-Z0-9]{2,12}$/,
  maxStaffExpenseLimitEgp: 100000,
  maxOpeningBalanceEgp: 1000000,
  maxCategoryAmountEgp: 1000000,
  recurringDayMin: 1,
  recurringDayMax: 28,
} as const;

export interface FinanceSettings {
  staffExpenseLimitEgp: number; // Integer EGP; staff expenses above this enter 'pending' approval
  receiptPrefix: string; // e.g. 'LSG' -> LSG-2026-00001
  currencyUnit: 'EGP'; // Strict integer EGP everywhere
  requireReferenceForNonCash: boolean;
  defaultOpeningBalanceEgp: number; // Integer EGP
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface ManagedIncomeCategory {
  id: string;
  name: string;
  nameLower: string;
  code: string;
  description: string;
  defaultAmountEgp: number; // Integer EGP (0 = variable)
  active: boolean;
  sortOrder: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export interface ManagedExpenseCategory {
  id: string;
  name: string;
  nameLower: string;
  code: string;
  description: string;
  isRecurring: boolean;
  recurringAmountEgp: number; // Integer EGP
  recurringDayOfMonth: number; // 1..28
  defaultVendor: string;
  active: boolean;
  sortOrder: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export interface ReceiptCounter {
  year: string; // YYYY
  lastNumber: number; // Monotonically increasing integer (+1 per transaction)
  updatedAt: Timestamp | null;
}

export interface InstallmentRecord {
  id: string;
  subscriptionId: string;
  memberId: string;
  memberName: string;
  memberPhone: string;
  installmentNumber: number;
  dueDate: string; // YYYY-MM-DD (Africa/Cairo)
  amountEgp: number; // Integer EGP
  paidAmountEgp: number; // Integer EGP
  status: 'pending' | 'paid' | 'partial' | 'cancelled';
  paymentId: string;
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export interface PayrollRun {
  id: string; // YYYY-MM
  monthKey: string;
  status: 'draft' | 'finalized';
  totalNetEgp: number;
  totalPaidEgp: number;
  itemsCount: number;
  notes: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
}

export interface PayrollItem {
  id: string;
  runId: string;
  monthKey: string;
  employeeUid: string;
  employeeName: string;
  employeeRole: 'coach' | 'staff';
  salaryType: CoachSalaryType;
  commissionBasis?: 'member' | 'session' | 'none';
  baseAmountEgp: number;
  commissionUnits: number;
  commissionRateEgp: number;
  commissionTotalEgp: number;
  bonusEgp: number;
  deductionEgp: number;
  advanceDeductionEgp: number;
  adjustmentReason: string;
  netAmountEgp: number;
  status: 'draft' | 'paid' | 'voided';
  paymentMethod: PaymentMethod;
  paidDate: string;
  receiptNumber: string;
  voidReason: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export interface EmployeeAdvance {
  id: string;
  employeeUid: string;
  employeeName: string;
  employeeRole: 'coach' | 'staff';
  amountEgp: number;
  monthlyDeductionEgp: number;
  remainingEgp: number;
  advanceDate: string;
  method: PaymentMethod;
  notes: string;
  status: 'active' | 'settled' | 'voided';
  voidReason: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export interface DeliveredClassRecord {
  id: string;
  coachId: string;
  coachName: string;
  classId: string;
  classTitle: string;
  sessionDate: string; // YYYY-MM-DD (Africa/Cairo)
  monthKey: string; // YYYY-MM
  sessionsCount: number; // Positive integer
  source: 'manual' | 'attendance';
  attendanceId: string;
  notes: string;
  status: 'completed' | 'voided';
  voidReason: string;
  voidedAt: Timestamp | null;
  voidedBy: string;
  createdAt: Timestamp | null;
  createdBy: string;
  createdByName: string;
  pendingSync?: boolean;
}

// ============================================================================
// Phase 4 Step 6 & 7: Reusable Coach Plan Templates & In-App Notifications
// ============================================================================

export interface PlanTemplate {
  id: string;
  coachId: string;
  coachName: string;
  title: string;
  goal: string;
  scheduleSummary: string;
  instructions: string;
  dietNotes: string;
  exercises: string[];
  usageCount: number;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  pendingSync?: boolean;
}

export type NotificationType =
  | 'coach_message'
  | 'subscription_expiring'
  | 'debt_due'
  | 'class_change'
  | 'announcement'
  | 'points_earned'
  | 'level_up'
  | 'reward_status'
  | 'voucher_expiring'
  | 'general';

export const NOTIFICATION_TYPE_LABELS_AR: Record<NotificationType, string> = {
  coach_message: 'رسالة من المدرب',
  subscription_expiring: 'تنبيه قرب انتهاء الاشتراك',
  debt_due: 'تذكير بقسط أو رصيد مستحق',
  class_change: 'تحديث في جدول الحصص',
  announcement: 'إعلان من إدارة النادي',
  points_earned: 'نقاط حضور جديدة',
  level_up: 'ترقية مستوى الولاء',
  reward_status: 'تحديث حالة مكافأة',
  voucher_expiring: 'قرب انتهاء صلاحية قسيمة',
  general: 'إشعار عام',
};

export const NOTIFICATION_VALIDATION_LIMITS = {
  titleMin: 2,
  titleMax: 120,
  bodyMin: 2,
  bodyMax: 1000,
  linkTabMax: 40,
} as const;

export interface NotificationRecord {
  id: string;
  recipientUid: string;
  recipientRole: 'admin' | 'staff' | 'coach' | 'trainee';
  senderUid: string;
  senderName: string;
  senderRole: 'admin' | 'staff' | 'coach' | 'trainee';
  type: NotificationType;
  title: string;
  body: string;
  linkTab: string;
  isRead: boolean;
  readAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  pendingSync?: boolean;
}

export type AnnouncementAudienceType = 'all' | 'role' | 'sport';

export const ANNOUNCEMENT_AUDIENCE_LABELS_AR: Record<AnnouncementAudienceType, string> = {
  all: 'الجميع',
  role: 'حسب الدور الوظيفي',
  sport: 'حسب النشاط الرياضي',
};

export const ANNOUNCEMENT_VALIDATION_LIMITS = {
  titleMin: 2,
  titleMax: 120,
  bodyMin: 2,
  bodyMax: 1000,
} as const;

export interface AnnouncementRecord {
  id: string;
  title: string;
  body: string;
  audienceType: AnnouncementAudienceType;
  targetRole: '' | 'admin' | 'staff' | 'coach' | 'trainee';
  targetSportId: string;
  targetSportName: string;
  expiresAt: string; // YYYY-MM-DD (Africa/Cairo)
  priority: 'normal' | 'important';
  active: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  pendingSync?: boolean;
}

// ============================================================================
// Public "Join the Community" Lead Requests
// ============================================================================

export type JoinRequestGoal =
  | 'weight_loss'
  | 'muscle_gain'
  | 'fitness'
  | 'rehab'
  | 'other';

export type JoinRequestPreferredTime = 'morning' | 'afternoon' | 'evening';

export type JoinRequestGender = '' | 'male' | 'female';

export type JoinRequestAgeGroup =
  | ''
  | 'under_18'
  | '18_24'
  | '25_34'
  | '35_44'
  | '45_plus';

export type JoinRequestStatus =
  | 'new'
  | 'contacted'
  | 'converted'
  | 'rejected'
  | 'archived';

export const JOIN_REQUEST_GOAL_LABELS_AR: Record<JoinRequestGoal, string> = {
  weight_loss: 'إنقاص الوزن وحرق الدهون',
  muscle_gain: 'بناء العضلات والتضخيم',
  fitness: 'لياقة بدنية عامة',
  rehab: 'تأهيل وعلاج طبيعي رياضي',
  other: 'هدف آخر',
};

export const JOIN_REQUEST_TIME_LABELS_AR: Record<JoinRequestPreferredTime, string> = {
  morning: 'صباحاً (7 ص – 12 ظ)',
  afternoon: 'ظهراً / عصراً (12 ظ – 5 م)',
  evening: 'مساءً (5 م – 12 ص)',
};

export const JOIN_REQUEST_GENDER_LABELS_AR: Record<Exclude<JoinRequestGender, ''>, string> = {
  male: 'ذكر',
  female: 'أنثى',
};

export const JOIN_REQUEST_AGE_GROUP_LABELS_AR: Record<
  Exclude<JoinRequestAgeGroup, ''>,
  string
> = {
  under_18: 'أقل من 18 سنة',
  '18_24': '18 – 24 سنة',
  '25_34': '25 – 34 سنة',
  '35_44': '35 – 44 سنة',
  '45_plus': '45 سنة فأكثر',
};

export const JOIN_REQUEST_STATUS_LABELS_AR: Record<JoinRequestStatus, string> = {
  new: 'جديد',
  contacted: 'تم التواصل',
  converted: 'تم التحويل لعضو',
  rejected: 'مرفوض / معتذر',
  archived: 'مؤرشف (منتهي الصلاحية)',
};

export const JOIN_REQUEST_VALIDATION_LIMITS = {
  minNameLength: 2,
  maxNameLength: 100,
  maxNotesLength: 300,
  maxStaffNotesLength: 500,
  maxStatusReasonLength: 300,
  minBirthYear: 1940,
  maxBirthYear: 2016,
  minFillTimeMs: 3000,
  maxSportsSelected: 10,
} as const;

export interface JoinRequestRecord {
  id: string; // Deterministic `lead_${sha256(phone).slice(0, 32)}`
  phoneHash: string; // Full 64-char SHA-256 hex of normalized phone
  fullName: string;
  fullNameLower: string;
  phone: string;
  ageGroup: JoinRequestAgeGroup;
  birthYear: number; // 0 if omitted or 1940..2016
  gender: JoinRequestGender;
  goal: JoinRequestGoal;
  preferredSportIds: string[];
  preferredSportNames: string[];
  preferredTime: JoinRequestPreferredTime;
  notes: string;
  consentGiven: boolean;
  consentTimestamp: Timestamp | null;
  source: 'public_join_form';
  submittedDate: string; // YYYY-MM-DD (Africa/Cairo)
  status: JoinRequestStatus;
  assignedStaffUid: string;
  assignedStaffName: string;
  staffNotes: string;
  statusReason: string;
  convertedMemberId: string;
  convertedAt: Timestamp | null;
  flaggedForDeletion: boolean;
  flaggedReason: string;
  archivedAt: Timestamp | null;
  archivedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  updatedBy: string;
  pendingSync?: boolean;
}

// ============================================================================
// Attendance Points, Levels, Monthly Boards, Rewards Catalog & Vouchers
// ============================================================================

export type PointsLevel = 'bronze' | 'silver' | 'gold' | 'platinum';

export const POINTS_LEVEL_LABELS_AR: Record<PointsLevel, string> = {
  bronze: 'برونزي',
  silver: 'فضي',
  gold: 'ذهبي',
  platinum: 'بلاتيني',
};

export type PointsLedgerType =
  | 'visit'
  | 'weekly_bonus'
  | 'streak_milestone'
  | 'first_visit'
  | 'off_peak'
  | 'admin_adjust'
  | 'redeem_reserve'
  | 'redeem_refund';

export const POINTS_LEDGER_TYPE_LABELS_AR: Record<PointsLedgerType, string> = {
  visit: 'نقاط حضور موثق',
  weekly_bonus: 'مكافأة انتظام أسبوعي',
  streak_milestone: 'مكافأة سلسلة حضور',
  first_visit: 'مكافأة أول زيارة',
  off_peak: 'مكافأة وقت الهدوء / الصباح',
  admin_adjust: 'تعديل إداري',
  redeem_reserve: 'حجز نقاط لاستبدال مكافأة',
  redeem_refund: 'استرداد نقاط طلب مرفوض',
};

export type RewardType =
  | 'free_session'
  | 'discount_percent'
  | 'discount_amount'
  | 'product'
  | 'custom';

export const REWARD_TYPE_LABELS_AR: Record<RewardType, string> = {
  free_session: 'حصة تدريبية مجانية',
  discount_percent: 'خصم نسبة مئوية (%) على التجديد',
  discount_amount: 'خصم مبلغ ثابت (ج.م) على التجديد',
  product: 'منتج أو مشروب من الكافتيريا',
  custom: 'مكافأة خاصة',
};

export type RewardRedemptionStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'used'
  | 'expired';

export const REWARD_REDEMPTION_STATUS_LABELS_AR: Record<RewardRedemptionStatus, string> = {
  pending: 'قيد المراجعة',
  approved: 'معتمد (تم إصدار القسيمة)',
  rejected: 'مرفوض (تم رد النقاط)',
  used: 'تم الاستخدام',
  expired: 'منتهي الصلاحية',
};

export type VoucherStatus = 'active' | 'used' | 'expired' | 'voided';

export const VOUCHER_STATUS_LABELS_AR: Record<VoucherStatus, string> = {
  active: 'سارية للاستخدام',
  used: 'مستخدمة',
  expired: 'منتهية الصلاحية',
  voided: 'ملغاة',
};

export const POINTS_VALIDATION_LIMITS = {
  minStayMinutesMax: 240,
  pointsPerVisitMin: 1,
  pointsPerVisitMax: 500,
  weeklyBonusMax: 1000,
  streakBonusMax: 10000,
  firstVisitBonusMax: 500,
  offPeakBonusMax: 200,
  monthlyCapMin: 50,
  monthlyCapMax: 10000,
  thresholdMax: 200000,
  staffMaxApproveMax: 10000,
  monthlyBudgetMax: 1000000,
  prizeMax: 120,
  reasonMin: 3,
  reasonMax: 300,
  rewardNameMin: 2,
  rewardNameMax: 100,
  rewardDescMax: 400,
  rewardCostMax: 50000,
  voucherExpiryDaysMax: 365,
} as const;

export interface PointsSettings {
  enabled: boolean;
  minStayMinutes: number; // Integer minutes (0..240)
  pointsPerVisit: number; // Integer (1..500)
  weeklyConsistency3Bonus: number; // Integer (0..500)
  weeklyConsistency5Bonus: number; // Integer (0..1000)
  streak7Bonus: number; // Integer (0..1000)
  streak30Bonus: number; // Integer (0..2500)
  streak60Bonus: number; // Integer (0..5000)
  streak100Bonus: number; // Integer (0..10000)
  firstVisitBonus: number; // Integer (0..500)
  offPeakBonusEnabled: boolean;
  offPeakBonusPoints: number; // Integer (0..200)
  offPeakStartHour: number; // Integer 0..23
  offPeakEndHour: number; // Integer 0..23
  monthlyCap: number; // Integer (50..10000)
  silverThreshold: number; // Integer >= 10
  goldThreshold: number; // Integer > silverThreshold
  platinumThreshold: number; // Integer > goldThreshold
  staffMaxRewardApprovePoints: number; // Integer (0..10000)
  monthlyRewardBudgetEgp: number; // Integer (0..1000000)
  top1Prize: string;
  top2Prize: string;
  top3Prize: string;
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export const POINTS_SETTINGS_DEFAULTS: Omit<PointsSettings, 'updatedAt' | 'updatedBy'> = {
  enabled: true,
  minStayMinutes: 20,
  pointsPerVisit: 10,
  weeklyConsistency3Bonus: 15,
  weeklyConsistency5Bonus: 30,
  streak7Bonus: 20,
  streak30Bonus: 100,
  streak60Bonus: 250,
  streak100Bonus: 500,
  firstVisitBonus: 20,
  offPeakBonusEnabled: false,
  offPeakBonusPoints: 5,
  offPeakStartHour: 7,
  offPeakEndHour: 15,
  monthlyCap: 400,
  silverThreshold: 300,
  goldThreshold: 800,
  platinumThreshold: 1600,
  staffMaxRewardApprovePoints: 500,
  monthlyRewardBudgetEgp: 2000,
  top1Prize: 'اشتراك شهر مجاني + هدية النادي',
  top2Prize: 'خصم 50% على التجديد القادم',
  top3Prize: 'حصتان تدريبيتان مجانيتان',
};

export function resolvePointsSettings(
  raw: Partial<PointsSettings> | null | undefined
): Omit<PointsSettings, 'updatedAt' | 'updatedBy'> {
  const s = raw ?? {};
  const intOr = (val: unknown, fallback: number, min: number, max: number) =>
    typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max ? val : fallback;

  const silver = intOr(s.silverThreshold, POINTS_SETTINGS_DEFAULTS.silverThreshold, 10, 50000);
  const gold = Math.max(
    silver + 10,
    intOr(s.goldThreshold, POINTS_SETTINGS_DEFAULTS.goldThreshold, 20, 100000)
  );
  const platinum = Math.max(
    gold + 10,
    intOr(s.platinumThreshold, POINTS_SETTINGS_DEFAULTS.platinumThreshold, 50, 200000)
  );

  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : POINTS_SETTINGS_DEFAULTS.enabled,
    minStayMinutes: intOr(s.minStayMinutes, POINTS_SETTINGS_DEFAULTS.minStayMinutes, 0, 240),
    pointsPerVisit: intOr(s.pointsPerVisit, POINTS_SETTINGS_DEFAULTS.pointsPerVisit, 1, 500),
    weeklyConsistency3Bonus: intOr(
      s.weeklyConsistency3Bonus,
      POINTS_SETTINGS_DEFAULTS.weeklyConsistency3Bonus,
      0,
      500
    ),
    weeklyConsistency5Bonus: intOr(
      s.weeklyConsistency5Bonus,
      POINTS_SETTINGS_DEFAULTS.weeklyConsistency5Bonus,
      0,
      1000
    ),
    streak7Bonus: intOr(s.streak7Bonus, POINTS_SETTINGS_DEFAULTS.streak7Bonus, 0, 1000),
    streak30Bonus: intOr(s.streak30Bonus, POINTS_SETTINGS_DEFAULTS.streak30Bonus, 0, 2500),
    streak60Bonus: intOr(s.streak60Bonus, POINTS_SETTINGS_DEFAULTS.streak60Bonus, 0, 5000),
    streak100Bonus: intOr(s.streak100Bonus, POINTS_SETTINGS_DEFAULTS.streak100Bonus, 0, 10000),
    firstVisitBonus: intOr(s.firstVisitBonus, POINTS_SETTINGS_DEFAULTS.firstVisitBonus, 0, 500),
    offPeakBonusEnabled:
      typeof s.offPeakBonusEnabled === 'boolean'
        ? s.offPeakBonusEnabled
        : POINTS_SETTINGS_DEFAULTS.offPeakBonusEnabled,
    offPeakBonusPoints: intOr(
      s.offPeakBonusPoints,
      POINTS_SETTINGS_DEFAULTS.offPeakBonusPoints,
      0,
      200
    ),
    offPeakStartHour: intOr(s.offPeakStartHour, POINTS_SETTINGS_DEFAULTS.offPeakStartHour, 0, 23),
    offPeakEndHour: intOr(s.offPeakEndHour, POINTS_SETTINGS_DEFAULTS.offPeakEndHour, 0, 23),
    monthlyCap: intOr(s.monthlyCap, POINTS_SETTINGS_DEFAULTS.monthlyCap, 50, 10000),
    silverThreshold: silver,
    goldThreshold: gold,
    platinumThreshold: platinum,
    staffMaxRewardApprovePoints: intOr(
      s.staffMaxRewardApprovePoints,
      POINTS_SETTINGS_DEFAULTS.staffMaxRewardApprovePoints,
      0,
      10000
    ),
    monthlyRewardBudgetEgp: intOr(
      s.monthlyRewardBudgetEgp,
      POINTS_SETTINGS_DEFAULTS.monthlyRewardBudgetEgp,
      0,
      1000000
    ),
    top1Prize:
      typeof s.top1Prize === 'string' && s.top1Prize.trim()
        ? s.top1Prize.trim().slice(0, 120)
        : POINTS_SETTINGS_DEFAULTS.top1Prize,
    top2Prize:
      typeof s.top2Prize === 'string' && s.top2Prize.trim()
        ? s.top2Prize.trim().slice(0, 120)
        : POINTS_SETTINGS_DEFAULTS.top2Prize,
    top3Prize:
      typeof s.top3Prize === 'string' && s.top3Prize.trim()
        ? s.top3Prize.trim().slice(0, 120)
        : POINTS_SETTINGS_DEFAULTS.top3Prize,
  };
}

export interface PointsLedgerEntry {
  id: string;
  memberId: string;
  memberName: string;
  type: PointsLedgerType;
  points: number; // Non-zero integer
  reason: string;
  attendanceId: string;
  rewardId: string;
  redemptionId: string;
  monthKey: string; // YYYY-MM
  dateKey: string; // YYYY-MM-DD
  awardedBy: string;
  awardedByRole: 'admin' | 'staff' | 'coach' | 'trainee';
  createdAt: Timestamp | null;
  pendingSync?: boolean;
}

export interface MemberPointsSummary {
  memberId: string;
  memberName: string;
  optedIn: boolean;
  balance: number; // Integer >= 0
  monthlyPoints: number; // Integer >= 0
  monthKey: string; // YYYY-MM
  lifetimePoints: number; // Integer >= 0
  monthlyVisits: number; // Integer >= 0
  totalVisits: number; // Integer >= 0
  lastScoredDate: string; // '' or YYYY-MM-DD
  lastAttendanceId: string;
  lastLedgerId: string;
  level: PointsLevel;
  updatedAt: Timestamp | null;
  updatedBy: string;
  pendingSync?: boolean;
}

export interface LeaderboardRankItem {
  memberId: string;
  displayName: string;
  photoUrl: string;
  value: number;
  secondaryValue: number;
  level: PointsLevel;
}

export interface LeaderboardMonthlySummary {
  monthKey: string; // YYYY-MM
  prizeTop1: string;
  prizeTop2: string;
  prizeTop3: string;
  mostVisits: LeaderboardRankItem[];
  mostPoints: LeaderboardRankItem[];
  bestConsistency: LeaderboardRankItem[];
  totalOptedInCount: number;
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface HallOfFameLeader {
  memberId: string;
  displayName: string;
  photoUrl: string;
  lifetimePoints: number;
  totalCheckIns: number;
  currentStreakDays: number;
  level: PointsLevel;
}

export interface HallOfFameSummary {
  leaders: HallOfFameLeader[];
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface RewardItem {
  id: string;
  name: string;
  description: string;
  pointsCost: number; // Positive integer
  type: RewardType;
  discountValue: number; // Integer >= 0 (% or EGP)
  estimatedCostEgp: number; // Integer >= 0
  monthlyLimit: number; // Integer >= 0 (0 = unlimited)
  stockRemaining: number; // Integer >= -1 (-1 = unlimited)
  expiryDays: number; // Integer 1..365
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  createdBy: string;
  createdByName: string;
  pendingSync?: boolean;
}

export interface RewardRedemptionRecord {
  id: string;
  memberId: string;
  memberName: string;
  rewardId: string;
  rewardName: string;
  rewardType: RewardType;
  pointsCost: number; // Positive integer
  discountValue: number; // Integer >= 0
  estimatedCostEgp: number; // Integer >= 0
  monthKey: string; // YYYY-MM
  status: RewardRedemptionStatus;
  statusReason: string;
  voucherId: string;
  voucherCode: string;
  handledBy: string;
  handledByName: string;
  handledAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  pendingSync?: boolean;
}

export interface VoucherRecord {
  id: string;
  code: string;
  redemptionId: string;
  memberId: string;
  memberName: string;
  rewardId: string;
  rewardName: string;
  rewardType: RewardType;
  discountValue: number; // Integer >= 0
  estimatedCostEgp: number; // Integer >= 0
  status: VoucherStatus;
  expiresAt: string; // YYYY-MM-DD (Africa/Cairo)
  usedAt: Timestamp | null;
  usedSubscriptionId: string;
  usedPaymentId: string;
  usedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  pendingSync?: boolean;
}



