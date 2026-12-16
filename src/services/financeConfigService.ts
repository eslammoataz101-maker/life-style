import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { UserAccount } from '../types/auth';
import {
  FINANCE_CONFIG_LIMITS,
  type FinanceSettings,
  type ManagedExpenseCategory,
  type ManagedIncomeCategory,
} from '../types/gym';
import { getCairoTodayKey, normalizeSearchText } from '../utils/validation';

export const DEFAULT_FINANCE_SETTINGS: Omit<FinanceSettings, 'updatedAt' | 'updatedBy'> = {
  staffExpenseLimitEgp: 500,
  receiptPrefix: 'LSG',
  currencyUnit: 'EGP',
  requireReferenceForNonCash: true,
  defaultOpeningBalanceEgp: 0,
};

function sanitizeCodeSlug(raw: string, fallbackPrefix: string): string {
  const ascii = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (FINANCE_CONFIG_LIMITS.categoryCodeRegex.test(ascii)) {
    return ascii;
  }
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${fallbackPrefix}_${suffix}`.slice(0, 40);
}

// ============================================================================
// 1. Finance Settings (/system/financeSettings — Admin manages, Admin/Staff read)
// ============================================================================

export async function getFinanceSettings(): Promise<FinanceSettings> {
  try {
    const snap = await getDoc(doc(db, 'system', 'financeSettings'));
    if (!snap.exists()) {
      return {
        ...DEFAULT_FINANCE_SETTINGS,
        updatedAt: null,
        updatedBy: '',
      };
    }
    const data = snap.data() as FinanceSettings;
    return {
      ...DEFAULT_FINANCE_SETTINGS,
      ...data,
      currencyUnit: 'EGP',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'system/financeSettings');
    return {
      ...DEFAULT_FINANCE_SETTINGS,
      updatedAt: null,
      updatedBy: '',
    };
  }
}

export interface SaveFinanceSettingsInput {
  staffExpenseLimitEgp: number;
  receiptPrefix: string;
  requireReferenceForNonCash: boolean;
  defaultOpeningBalanceEgp: number;
}

export async function saveFinanceSettings(
  admin: UserAccount,
  input: SaveFinanceSettingsInput
): Promise<{ settings: FinanceSettings; queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('تعديل الإعدادات المالية متاح لمدير النظام فقط.');
  }

  const staffExpenseLimitEgp = Number(input.staffExpenseLimitEgp);
  const defaultOpeningBalanceEgp = Number(input.defaultOpeningBalanceEgp);
  const receiptPrefix = input.receiptPrefix.trim().toUpperCase();

  if (
    !Number.isInteger(staffExpenseLimitEgp) ||
    staffExpenseLimitEgp < 0 ||
    staffExpenseLimitEgp > FINANCE_CONFIG_LIMITS.maxStaffExpenseLimitEgp
  ) {
    throw new Error(
      `حد المصروفات للموظف يجب أن يكون عدداً صحيحاً بين 0 و ${FINANCE_CONFIG_LIMITS.maxStaffExpenseLimitEgp} ج.م.`
    );
  }

  if (
    !Number.isInteger(defaultOpeningBalanceEgp) ||
    defaultOpeningBalanceEgp < 0 ||
    defaultOpeningBalanceEgp > FINANCE_CONFIG_LIMITS.maxOpeningBalanceEgp
  ) {
    throw new Error('الرصيد الافتتاحي الافتراضي للخزينة يجب أن يكون عدداً صحيحاً غير سالب.');
  }

  if (!FINANCE_CONFIG_LIMITS.receiptPrefixRegex.test(receiptPrefix)) {
    throw new Error('بادئة رقم الإيصال يجب أن تتكون من 2 إلى 12 حرفاً إنجليزياً كبيراً أو أرقام (مثال: LSG).');
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'system', 'financeSettings'), {
    staffExpenseLimitEgp,
    receiptPrefix,
    currencyUnit: 'EGP',
    requireReferenceForNonCash: Boolean(input.requireReferenceForNonCash),
    defaultOpeningBalanceEgp,
    updatedAt: serverTimestamp(),
    updatedBy: admin.uid,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'FINANCE_SETTINGS_UPDATED',
    targetUid: 'financeSettings',
    targetLabel: `حد الموظف ${staffExpenseLimitEgp} ج.م · بادئة ${receiptPrefix}`,
    details: `تحديث الإعدادات المالية: حد المصروفات المباشر للموظف ${staffExpenseLimitEgp} ج.م، بادئة الإيصالات ${receiptPrefix}، إلزام الرقم المرجعي لغير الكاش: ${input.requireReferenceForNonCash ? 'نعم' : 'لا'}، الرصيد الافتتاحي الافتراضي ${defaultOpeningBalanceEgp} ج.م.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.WRITE,
    'system/financeSettings'
  );

  return {
    settings: {
      staffExpenseLimitEgp,
      receiptPrefix,
      currencyUnit: 'EGP',
      requireReferenceForNonCash: Boolean(input.requireReferenceForNonCash),
      defaultOpeningBalanceEgp,
      updatedAt: null,
      updatedBy: admin.uid,
    },
    queuedOffline,
  };
}

// ============================================================================
// 2. Managed Income Categories (/incomeCategories)
// ============================================================================

export async function listIncomeCategories(
  viewer: UserAccount,
  options: { includeArchived?: boolean } = {}
): Promise<{ items: ManagedIncomeCategory[]; fromCache: boolean }> {
  const canSeeArchived = viewer.role === 'admin' || viewer.role === 'staff';
  const showArchived = canSeeArchived && Boolean(options.includeArchived);
  try {
    const constraints: QueryConstraint[] = showArchived
      ? [orderBy('sortOrder', 'asc'), limit(100)]
      : [where('active', '==', true), limit(100)];
    const snap = await getDocs(query(collection(db, 'incomeCategories'), ...constraints));
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as ManagedIncomeCategory),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar'));
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'incomeCategories');
    throw error;
  }
}

export interface SaveIncomeCategoryInput {
  id?: string;
  name: string;
  code?: string;
  description?: string;
  defaultAmountEgp?: number;
  sortOrder?: number;
}

export async function saveIncomeCategory(
  admin: UserAccount,
  input: SaveIncomeCategoryInput
): Promise<{ item: ManagedIncomeCategory; queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('إدارة فئات الإيرادات متاحة لمدير النظام فقط.');
  }

  const name = input.name.trim();
  const nameLower = normalizeSearchText(name);
  const description = (input.description ?? '').trim();
  const defaultAmountEgp = Math.round(Number(input.defaultAmountEgp ?? 0));
  const sortOrder = Math.round(Number(input.sortOrder ?? 10));

  if (
    name.length < FINANCE_CONFIG_LIMITS.categoryNameMin ||
    name.length > FINANCE_CONFIG_LIMITS.categoryNameMax
  ) {
    throw new Error('اسم فئة الإيراد يجب أن يكون بين 2 و 80 حرفاً.');
  }
  if (
    !Number.isInteger(defaultAmountEgp) ||
    defaultAmountEgp < 0 ||
    defaultAmountEgp > FINANCE_CONFIG_LIMITS.maxCategoryAmountEgp
  ) {
    throw new Error('السعر الافتراضي يجب أن يكون عدداً صحيحاً غير سالب بالجنيه المصري.');
  }
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 500) {
    throw new Error('ترتيب العرض يجب أن يكون عدداً صحيحاً بين 0 و 500.');
  }

  const code = sanitizeCodeSlug(input.code || name, 'inc');
  const ref = input.id
    ? doc(db, 'incomeCategories', input.id)
    : doc(collection(db, 'incomeCategories'));
  const batch = writeBatch(db);

  if (input.id) {
    batch.update(ref, {
      name,
      nameLower,
      code,
      description,
      defaultAmountEgp,
      sortOrder,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(ref, {
      id: ref.id,
      name,
      nameLower,
      code,
      description,
      defaultAmountEgp,
      active: true,
      sortOrder,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'INCOME_CATEGORY_SAVED',
    targetUid: ref.id,
    targetLabel: name,
    details: `${input.id ? 'تعديل' : 'إضافة'} فئة إيرادات غير الاشتراكات «${name}» (${defaultAmountEgp > 0 ? `السعر الافتراضي ${defaultAmountEgp} ج.م` : 'مبلغ متغير'}).`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    input.id ? OperationType.UPDATE : OperationType.CREATE,
    `incomeCategories/${ref.id}`
  );

  return {
    item: {
      id: ref.id,
      name,
      nameLower,
      code,
      description,
      defaultAmountEgp,
      active: true,
      sortOrder,
      createdAt: null,
      updatedAt: null,
      createdBy: admin.uid,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function toggleIncomeCategoryArchive(
  admin: UserAccount,
  cat: ManagedIncomeCategory,
  nextActive: boolean
): Promise<{ queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('أرشفة أو استعادة فئات الإيرادات متاحة لمدير النظام فقط.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'incomeCategories', cat.id), {
    active: nextActive,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: nextActive ? 'INCOME_CATEGORY_SAVED' : 'INCOME_CATEGORY_ARCHIVED',
    targetUid: cat.id,
    targetLabel: cat.name,
    details: `${nextActive ? 'استعادة' : 'أرشفة'} فئة الإيرادات «${cat.name}».`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `incomeCategories/${cat.id}`);
}

const DEFAULT_INCOME_CATEGORIES: Omit<SaveIncomeCategoryInput, 'id'>[] = [
  { name: 'مشروبات ومياه', code: 'drinks', description: 'مياه معدنية ومشروبات طاقة وبروتين شيك', defaultAmountEgp: 0, sortOrder: 1 },
  { name: 'مكملات غذائية', code: 'supplements', description: 'مبيعات المكملات الغذائية بالجرعة أو العبوة', defaultAmountEgp: 0, sortOrder: 2 },
  { name: 'دخول يومي (داي يوز)', code: 'day_pass', description: 'تذكرة تمرين ليوم واحد لغير المشتركين', defaultAmountEgp: 100, sortOrder: 3 },
  { name: 'رسوم تسجيل وفتح ملف', code: 'registration', description: 'رسوم تسجيل عضو جديد أو كارت دخول', defaultAmountEgp: 150, sortOrder: 4 },
  { name: 'جلسة تدريب شخصي (PT)', code: 'pt_session', description: 'حصص التدريب الفردي مع كابتن خاص', defaultAmountEgp: 250, sortOrder: 5 },
  { name: 'إيجار لوكر / خزنة', code: 'locker', description: 'إيجار خزنة شخصية داخل الجيم', defaultAmountEgp: 100, sortOrder: 6 },
  { name: 'ملابس ومستلزمات رياضية', code: 'merchandise', description: 'تيشيرتات وقفازات وأحزمة تمرين', defaultAmountEgp: 0, sortOrder: 7 },
  { name: 'إيرادات أخرى', code: 'other', description: 'أي إيرادات إضافية متنوعة غير الاشتراكات', defaultAmountEgp: 0, sortOrder: 8 },
];

export async function seedDefaultIncomeCategories(
  admin: UserAccount
): Promise<{ count: number; queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('تهيئة الفئات الافتراضية متاح لمدير النظام فقط.');
  }

  const batch = writeBatch(db);
  for (const c of DEFAULT_INCOME_CATEGORIES) {
    const ref = doc(db, 'incomeCategories', c.code!);
    batch.set(ref, {
      id: ref.id,
      name: c.name,
      nameLower: normalizeSearchText(c.name),
      code: c.code!,
      description: c.description || '',
      defaultAmountEgp: c.defaultAmountEgp || 0,
      active: true,
      sortOrder: c.sortOrder || 10,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'INCOME_CATEGORY_SAVED',
    targetUid: 'defaults',
    targetLabel: `${DEFAULT_INCOME_CATEGORIES.length} فئات إيرادات افتراضية`,
    details: `تهيئة ${DEFAULT_INCOME_CATEGORIES.length} فئات افتراضية للإيرادات غير الاشتراكات.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    'incomeCategories'
  );
  return { count: DEFAULT_INCOME_CATEGORIES.length, queuedOffline };
}

// ============================================================================
// 3. Managed Expense Categories + Recurring Templates (/expenseCategories)
// ============================================================================

export async function listExpenseCategories(
  viewer: UserAccount,
  options: { includeArchived?: boolean } = {}
): Promise<{ items: ManagedExpenseCategory[]; fromCache: boolean }> {
  if (viewer.role !== 'admin' && viewer.role !== 'staff') {
    return { items: [], fromCache: false };
  }
  const showArchived = viewer.role === 'admin' && Boolean(options.includeArchived);
  try {
    const constraints: QueryConstraint[] = showArchived
      ? [orderBy('sortOrder', 'asc'), limit(100)]
      : [where('active', '==', true), limit(100)];
    const snap = await getDocs(query(collection(db, 'expenseCategories'), ...constraints));
    const items = snap.docs
      .map((d) => ({
        ...(d.data() as ManagedExpenseCategory),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar'));
    return { items, fromCache: snap.metadata.fromCache };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'expenseCategories');
    throw error;
  }
}

export interface SaveExpenseCategoryInput {
  id?: string;
  name: string;
  code?: string;
  description?: string;
  isRecurring: boolean;
  recurringAmountEgp?: number;
  recurringDayOfMonth?: number;
  defaultVendor?: string;
  sortOrder?: number;
}

export async function saveExpenseCategory(
  admin: UserAccount,
  input: SaveExpenseCategoryInput
): Promise<{ item: ManagedExpenseCategory; queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('إدارة فئات المصروفات متاحة لمدير النظام فقط.');
  }

  const name = input.name.trim();
  const nameLower = normalizeSearchText(name);
  const description = (input.description ?? '').trim();
  const isRecurring = Boolean(input.isRecurring);
  const recurringAmountEgp = isRecurring ? Math.round(Number(input.recurringAmountEgp ?? 0)) : 0;
  const recurringDayOfMonth = Math.round(Number(input.recurringDayOfMonth ?? 1));
  const defaultVendor = (input.defaultVendor ?? '').trim();
  const sortOrder = Math.round(Number(input.sortOrder ?? 10));

  if (
    name.length < FINANCE_CONFIG_LIMITS.categoryNameMin ||
    name.length > FINANCE_CONFIG_LIMITS.categoryNameMax
  ) {
    throw new Error('اسم فئة المصروف يجب أن يكون بين 2 و 80 حرفاً.');
  }
  if (
    !Number.isInteger(recurringAmountEgp) ||
    recurringAmountEgp < 0 ||
    recurringAmountEgp > FINANCE_CONFIG_LIMITS.maxCategoryAmountEgp
  ) {
    throw new Error('قيمة المصروف المتكرر يجب أن تكون عدداً صحيحاً غير سالب بالجنيه المصري.');
  }
  if (isRecurring && recurringAmountEgp <= 0) {
    throw new Error('يرجى تحديد قيمة شهرية صحيحة (> 0 ج.م) للمصروف المتكرر.');
  }
  if (
    !Number.isInteger(recurringDayOfMonth) ||
    recurringDayOfMonth < FINANCE_CONFIG_LIMITS.recurringDayMin ||
    recurringDayOfMonth > FINANCE_CONFIG_LIMITS.recurringDayMax
  ) {
    throw new Error('يوم الاستحقاق الشهري يجب أن يكون بين 1 و 28.');
  }

  const code = sanitizeCodeSlug(input.code || name, 'exp');
  const ref = input.id
    ? doc(db, 'expenseCategories', input.id)
    : doc(collection(db, 'expenseCategories'));
  const batch = writeBatch(db);

  if (input.id) {
    batch.update(ref, {
      name,
      nameLower,
      code,
      description,
      isRecurring,
      recurringAmountEgp,
      recurringDayOfMonth,
      defaultVendor,
      sortOrder,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(ref, {
      id: ref.id,
      name,
      nameLower,
      code,
      description,
      isRecurring,
      recurringAmountEgp,
      recurringDayOfMonth,
      defaultVendor,
      active: true,
      sortOrder,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'EXPENSE_CATEGORY_SAVED',
    targetUid: ref.id,
    targetLabel: name,
    details: `${input.id ? 'تعديل' : 'إضافة'} فئة مصروفات «${name}»${isRecurring ? ` (مصروف شهري متكرر: ${recurringAmountEgp} ج.م يوم ${recurringDayOfMonth})` : ''}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    input.id ? OperationType.UPDATE : OperationType.CREATE,
    `expenseCategories/${ref.id}`
  );

  return {
    item: {
      id: ref.id,
      name,
      nameLower,
      code,
      description,
      isRecurring,
      recurringAmountEgp,
      recurringDayOfMonth,
      defaultVendor,
      active: true,
      sortOrder,
      createdAt: null,
      updatedAt: null,
      createdBy: admin.uid,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function toggleExpenseCategoryArchive(
  admin: UserAccount,
  cat: ManagedExpenseCategory,
  nextActive: boolean
): Promise<{ queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('أرشفة أو استعادة فئات المصروفات متاحة لمدير النظام فقط.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'expenseCategories', cat.id), {
    active: nextActive,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: nextActive ? 'EXPENSE_CATEGORY_SAVED' : 'EXPENSE_CATEGORY_ARCHIVED',
    targetUid: cat.id,
    targetLabel: cat.name,
    details: `${nextActive ? 'استعادة' : 'أرشفة'} فئة المصروفات «${cat.name}».`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `expenseCategories/${cat.id}`);
}

const DEFAULT_EXPENSE_CATEGORIES: Omit<SaveExpenseCategoryInput, 'id'>[] = [
  { name: 'إيجار المكان', code: 'rent', description: 'الإيجار الشهري لمقر النادي', isRecurring: true, recurringAmountEgp: 25000, recurringDayOfMonth: 1, defaultVendor: 'مالك العقار', sortOrder: 1 },
  { name: 'كهرباء', code: 'electricity', description: 'فواتير وشحن عداد الكهرباء الشهري', isRecurring: true, recurringAmountEgp: 4000, recurringDayOfMonth: 5, defaultVendor: 'شركة الكهرباء', sortOrder: 2 },
  { name: 'مياه', code: 'water', description: 'فواتير المياه الشهرية', isRecurring: true, recurringAmountEgp: 600, recurringDayOfMonth: 5, defaultVendor: 'شركة المياه', sortOrder: 3 },
  { name: 'إنترنت واتصالات', code: 'internet', description: 'اشتراك الإنترنت والخط الأرضي للاستقبال', isRecurring: true, recurringAmountEgp: 500, recurringDayOfMonth: 10, defaultVendor: 'WE / مزود الخدمة', sortOrder: 4 },
  { name: 'صيانة وإصلاحات', code: 'maintenance', description: 'صيانة الأجهزة والتكييفات والسباكة', isRecurring: false, recurringAmountEgp: 0, recurringDayOfMonth: 1, defaultVendor: '', sortOrder: 5 },
  { name: 'أجهزة ومعدات رياضية', code: 'equipment', description: 'شراء أوزان وكابلات ومستلزمات الصالة', isRecurring: false, recurringAmountEgp: 0, recurringDayOfMonth: 1, defaultVendor: '', sortOrder: 6 },
  { name: 'نظافة وتعقيم', code: 'cleaning', description: 'مواد تنظيف وتعقيم يومية للحمامات والصالة', isRecurring: false, recurringAmountEgp: 0, recurringDayOfMonth: 1, defaultVendor: '', sortOrder: 7 },
  { name: 'تسويق وإعلانات', code: 'marketing', description: 'إعلانات ممولة ومطبوعات وعروض', isRecurring: false, recurringAmountEgp: 0, recurringDayOfMonth: 1, defaultVendor: '', sortOrder: 8 },
  { name: 'مستلزمات تشغيل', code: 'supplies', description: 'ورق كاشير، مياه للموظفين، أدوات مكتبية', isRecurring: false, recurringAmountEgp: 0, recurringDayOfMonth: 1, defaultVendor: '', sortOrder: 9 },
  { name: 'مصروفات أخرى', code: 'other', description: 'أي مصروفات تشغيلية متنوعة', isRecurring: false, recurringAmountEgp: 0, recurringDayOfMonth: 1, defaultVendor: '', sortOrder: 10 },
];

export async function seedDefaultExpenseCategories(
  admin: UserAccount
): Promise<{ count: number; queuedOffline: boolean }> {
  if (admin.role !== 'admin') {
    throw new Error('تهيئة فئات المصروفات متاح لمدير النظام فقط.');
  }

  const batch = writeBatch(db);
  for (const c of DEFAULT_EXPENSE_CATEGORIES) {
    const ref = doc(db, 'expenseCategories', c.code!);
    batch.set(ref, {
      id: ref.id,
      name: c.name,
      nameLower: normalizeSearchText(c.name),
      code: c.code!,
      description: c.description || '',
      isRecurring: c.isRecurring,
      recurringAmountEgp: c.recurringAmountEgp || 0,
      recurringDayOfMonth: c.recurringDayOfMonth || 1,
      defaultVendor: c.defaultVendor || '',
      active: true,
      sortOrder: c.sortOrder || 10,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: admin.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: admin.uid,
    actorName: admin.fullName || admin.username,
    actorRole: admin.role,
    action: 'EXPENSE_CATEGORY_SAVED',
    targetUid: 'defaults',
    targetLabel: `${DEFAULT_EXPENSE_CATEGORIES.length} فئات مصروفات افتراضية`,
    details: `تهيئة ${DEFAULT_EXPENSE_CATEGORIES.length} فئات مصروفات افتراضية شاملة المصروفات الشهرية المتكررة.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    'expenseCategories'
  );
  return { count: DEFAULT_EXPENSE_CATEGORIES.length, queuedOffline };
}

// ============================================================================
// 4. Transaction-Safe Yearly Receipt Number Allocator (Online + Offline-Safe)
// ============================================================================

const DEVICE_ID_STORAGE_KEY = 'lsg_receipt_device_id';
const OFFLINE_SEQ_STORAGE_KEY = 'lsg_offline_receipt_seq';

function getOrCreateDeviceId4(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[A-Z0-9]{4}$/.test(existing)) return existing;
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes)
      .map((b) => chars[b % chars.length])
      .join('');
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    return id;
  } catch {
    return 'DEV1';
  }
}

function nextLocalOfflineSeq(year: string): number {
  try {
    const key = `${OFFLINE_SEQ_STORAGE_KEY}_${year}`;
    const prev = Number.parseInt(localStorage.getItem(key) ?? '0', 10);
    const next = Number.isFinite(prev) && prev >= 0 ? prev + 1 : 1;
    localStorage.setItem(key, String(next));
    return next;
  } catch {
    return Math.floor(Date.now() % 9999) + 1;
  }
}

/**
 * Allocates a gap-free sequential yearly receipt number (`LSG-2026-00001`) via
 * an atomic Firestore transaction on `/receiptCounters/{YYYY}` when online.
 * When offline, falls back cleanly to a per-device prefixed sequence
 * (`LSG-2026-OFF-<DEV4>-<001>`) so concurrent offline devices never collide.
 */
export async function allocateReceiptNumber(prefixInput?: string): Promise<{
  receiptNumber: string;
  isOfflineProvisional: boolean;
}> {
  const year = getCairoTodayKey().slice(0, 4);
  let prefix = (prefixInput || '').trim().toUpperCase();
  if (!FINANCE_CONFIG_LIMITS.receiptPrefixRegex.test(prefix)) {
    const finSettings = await getFinanceSettings().catch(() => null);
    prefix = finSettings?.receiptPrefix || DEFAULT_FINANCE_SETTINGS.receiptPrefix;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const devId = getOrCreateDeviceId4();
    const seq = String(nextLocalOfflineSeq(year)).padStart(3, '0');
    return {
      receiptNumber: `${prefix}-${year}-OFF-${devId}-${seq}`,
      isOfflineProvisional: true,
    };
  }

  try {
    const counterRef = doc(db, 'receiptCounters', year);
    const nextNum = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const current = snap.exists() ? Number(snap.data()?.lastNumber ?? 0) : 0;
      const next = current + 1;
      tx.set(counterRef, {
        year,
        lastNumber: next,
        updatedAt: serverTimestamp(),
      });
      return next;
    });
    return {
      receiptNumber: `${prefix}-${year}-${String(nextNum).padStart(5, '0')}`,
      isOfflineProvisional: false,
    };
  } catch {
    // Graceful offline fallback if network dropped mid-transaction
    const devId = getOrCreateDeviceId4();
    const seq = String(nextLocalOfflineSeq(year)).padStart(3, '0');
    return {
      receiptNumber: `${prefix}-${year}-OFF-${devId}-${seq}`,
      isOfflineProvisional: true,
    };
  }
}
