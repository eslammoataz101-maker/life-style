import type { Timestamp } from 'firebase/firestore';

// Verbatim synchronized constraints from firebase-blueprint.json & firestore.rules
export const VALIDATION_LIMITS = {
  usernameMin: 3,
  usernameMax: 32,
  usernameRegex: /^[a-z0-9._-]{3,32}$/,
  phoneLength: 11,
  phoneRegex: /^01[0125][0-9]{8}$/,
  fullNameMin: 2,
  fullNameMax: 100,
  emailMax: 150,
  emailRegex: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  notesMax: 500,
  addressMax: 300,
  workingHoursMax: 120,
  photoUrlMax: 45050,
  passwordMin: 8,
  passwordMax: 72,
  internalAuthDomain: 'auth.lifestylegym.eg',
} as const;

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function toWesternDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGIT_MAP[ch] ?? ch);
}

/**
 * Normalizes Egyptian mobile numbers into canonical 11-digit format (010/011/012/015 + 8 digits).
 * Accepts inputs like "+201012345678", "201012345678", "010 1234 5678", or Arabic-Indic numerals.
 */
export function normalizeEgyptianPhone(raw: string): string {
  const digitsOnly = toWesternDigits(raw).replace(/[^0-9]/g, '');
  if (digitsOnly.startsWith('0020') && digitsOnly.length === 14) {
    return '0' + digitsOnly.slice(4);
  }
  if (digitsOnly.startsWith('20') && digitsOnly.length === 12) {
    return '0' + digitsOnly.slice(2);
  }
  return digitsOnly;
}

export function isValidEgyptianPhone(phone: string): boolean {
  return VALIDATION_LIMITS.phoneRegex.test(normalizeEgyptianPhone(phone));
}

export function normalizeUsername(raw: string): string {
  return toWesternDigits(raw).trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return VALIDATION_LIMITS.usernameRegex.test(normalizeUsername(username));
}

export function isValidEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  return clean.length >= 5 && clean.length <= VALIDATION_LIMITS.emailMax && VALIDATION_LIMITS.emailRegex.test(clean);
}

export function isInternalAuthEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${VALIDATION_LIMITS.internalAuthDomain}`);
}

export function generateInternalAuthEmail(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `acc_${hex}@${VALIDATION_LIMITS.internalAuthDomain}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashUsernameLookup(username: string): Promise<string> {
  return sha256Hex(`lsg:u:${normalizeUsername(username)}`);
}

export async function hashPhoneLookup(phone: string): Promise<string> {
  return sha256Hex(`lsg:p:${normalizeEgyptianPhone(phone)}`);
}

export function formatCairoDateTime(ts: Timestamp | Date | null | undefined): string {
  if (!ts) return '—';
  const date = ts instanceof Date ? ts : ts.toDate();
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatCairoDate(ts: Timestamp | Date | null | undefined): string {
  if (!ts) return '—';
  const date = ts instanceof Date ? ts : ts.toDate();
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatEGP(amount: number): string {
  return new Intl.NumberFormat('ar-EG', {
    style: 'currency',
    currency: 'EGP',
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Compresses an uploaded image file to a small 160x160 JPEG Data URL (<= 40KB)
 * to keep Firestore documents lightweight and fast offline.
 */
export async function compressAvatarToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (JPG أو PNG أو WebP).');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً. الحد الأقصى 8 ميجابايت.');
  }

  const imageBitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة المختارة.'));
      el.src = imageBitmapUrl;
    });

    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر معالجة الصورة.');

    const minDim = Math.min(img.width, img.height);
    const sx = (img.width - minDim) / 2;
    const sy = (img.height - minDim) / 2;
    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);

    let quality = 0.8;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > 42000 && quality > 0.3) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > VALIDATION_LIMITS.photoUrlMax) {
      throw new Error('تعذر ضغط الصورة للحد المسموح. يرجى اختيار صورة أخرى.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(imageBitmapUrl);
  }
}

export interface TranslatedAuthError {
  message: string;
  isEmailPasswordDisabled?: boolean;
}

export function translateFirebaseAuthError(error: unknown): TranslatedAuthError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (code === 'auth/operation-not-allowed' || rawMessage.includes('operation-not-allowed')) {
    return {
      isEmailPasswordDisabled: true,
      message:
        'طريقة تسجيل الدخول بالبريد وكلمة المرور غير مفعّلة بعد في مشروع Firebase. يرجى تفعيل Email/Password من Firebase Console ثم إعادة المحاولة.',
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    return { message: 'بيانات الدخول غير صحيحة. تأكد من اسم المستخدم أو رقم الهاتف وكلمة المرور.' };
  }
  if (code === 'auth/email-already-in-use') {
    return { message: 'هذا البريد الإلكتروني مستخدم بالفعل لحساب آخر.' };
  }
  if (code === 'auth/weak-password') {
    return { message: 'كلمة المرور ضعيفة جداً. يرجى استخدام 8 أحرف على الأقل.' };
  }
  if (code === 'auth/too-many-requests') {
    return { message: 'تم تجاوز عدد محاولات الدخول المسموح بها. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.' };
  }
  if (code === 'auth/network-request-failed') {
    return { message: 'تعذر الاتصال بالإنترنت. يرجى التحقق من الشبكة والمحاولة مرة أخرى.' };
  }
  if (code === 'auth/requires-recent-login') {
    return { message: 'يرجى إعادة تسجيل الدخول لتأكيد هويتك قبل تغيير كلمة المرور.' };
  }

  // If it's our own Arabic error message, return it directly
  if (/[\u0600-\u06FF]/.test(rawMessage) && !rawMessage.startsWith('{')) {
    return { message: rawMessage };
  }

  return { message: 'حدث خطأ غير متوقع أثناء المصادقة. يرجى المحاولة مرة أخرى.' };
}
