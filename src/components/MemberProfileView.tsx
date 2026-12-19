import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Calendar,
  Camera,
  CheckCircle2,
  CloudOff,
  CreditCard,
  Dumbbell,
  Edit3,
  HeartPulse,
  MessageCircle,
  PauseCircle,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Scale,
  Target,
  Ticket,
  User,
  X,
} from 'lucide-react';
import {
  getMemberById,
  listMemberMeasurements,
  listMemberPaymentsReadOnly,
  listMemberSubscriptionsReadOnly,
  recordMemberMeasurement,
  updateMemberCoachNotes,
  updateOwnMemberPhoto,
} from '../services/membersService';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import {
  MEASUREMENT_VALIDATION_LIMITS,
  MEMBER_GENDER_LABELS_AR,
  MEMBER_VALIDATION_LIMITS,
  PAYMENT_METHOD_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type BodyMeasurement,
  type MemberProfile,
  type MemberSubscriptionRecord,
  type MemberSubscriptionStatus,
  type PaymentRecord,
  type SportActivity,
} from '../types/gym';
import {
  buildWhatsAppUrl,
  compressAvatarToDataUrl,
  formatEGP,
  getCairoTodayKey,
  parseLocalizedFloat,
  translateFirebaseAuthError,
} from '../utils/validation';
import { MemberModal } from './MemberModal';
import { MemberPointsPanel } from './MemberPointsPanel';
import { FreezeActionModal } from './SubscriptionActionModals';
import { SubscriptionModal } from './SubscriptionModal';

interface MemberProfileViewProps {
  currentUser: UserAccount;
  memberId: string;
  initialMember?: MemberProfile | null;
  sportsCatalog?: SportActivity[];
  onBack?: () => void;
  onMemberUpdated?: () => void;
}

export function getSubscriptionStatusColor(status: MemberSubscriptionStatus): string {
  switch (status) {
    case 'active':
      return 'text-emerald-400';
    case 'expiring':
      return 'text-[#C9A84C]';
    case 'expired':
      return 'text-[#e05252]';
    case 'frozen':
      return 'text-sky-400';
    case 'cancelled':
      return 'text-zinc-500';
    default:
      return 'text-zinc-400';
  }
}

function computeBmi(weightKg: number, heightCm: number): number | null {
  if (weightKg <= 0 || heightCm <= 0) return null;
  const heightM = heightCm / 100;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

export interface MeasurementsChartProps {
  measurements: BodyMeasurement[];
  goalWeightKg?: number;
}

export const MeasurementsChart: React.FC<MeasurementsChartProps> = ({
  measurements,
  goalWeightKg,
}) => {
  const [metric, setMetric] = useState<'weightKg' | 'bodyFatPct'>('weightKg');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const hasBodyFatData = useMemo(
    () => measurements.some((m) => m.bodyFatPct > 0),
    [measurements]
  );

  const activeMetric = metric === 'bodyFatPct' && !hasBodyFatData ? 'weightKg' : metric;

  const series = useMemo(() => {
    return measurements
      .filter((m) => (activeMetric === 'weightKg' ? m.weightKg > 0 : m.bodyFatPct > 0))
      .slice(-14);
  }, [measurements, activeMetric]);

  if (series.length === 0) {
    return (
      <div className="rounded-lg border border-zinc-900 bg-black/50 p-6 text-center space-y-1.5">
        <Scale className="w-7 h-7 text-zinc-700 mx-auto" />
        <p className="text-xs font-semibold text-zinc-400">
          لا توجد قياسات مسجلة بعد لعرض منحنى التقدم
        </p>
      </div>
    );
  }

  const values = series.map((m) => (activeMetric === 'weightKg' ? m.weightKg : m.bodyFatPct));
  const showGoalLine =
    activeMetric === 'weightKg' && typeof goalWeightKg === 'number' && goalWeightKg > 0;
  const scaleValues = showGoalLine ? [...values, goalWeightKg] : values;
  const rawMin = Math.min(...scaleValues);
  const rawMax = Math.max(...scaleValues);
  const pad = Math.max(1, (rawMax - rawMin) * 0.2);
  const minVal = Math.max(0, Math.floor((rawMin - pad) * 10) / 10);
  const maxVal = Math.ceil((rawMax + pad) * 10) / 10;
  const range = Math.max(0.1, maxVal - minVal);

  const width = 560;
  const height = 190;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const points = series.map((m, idx) => {
    const val = activeMetric === 'weightKg' ? m.weightKg : m.bodyFatPct;
    const x =
      series.length === 1
        ? padLeft + innerW / 2
        : padLeft + (idx / (series.length - 1)) * innerW;
    const y = padTop + (1 - (val - minVal) / range) * innerH;
    return { x, y, val, item: m, idx };
  });

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 1
      ? `M ${points[0].x.toFixed(1)},${(padTop + innerH).toFixed(1)} ` +
        points.map((p) => `L ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') +
        ` L ${points[points.length - 1].x.toFixed(1)},${(padTop + innerH).toFixed(1)} Z`
      : '';

  const strokeColor = activeMetric === 'weightKg' ? '#C9A84C' : '#e05252';
  const unit = activeMetric === 'weightKg' ? 'كجم' : '%';
  const firstVal = values[0];
  const lastVal = values[values.length - 1];
  const delta = Math.round((lastVal - firstVal) * 10) / 10;
  const activePoint =
    selectedIndex !== null && points[selectedIndex]
      ? points[selectedIndex]
      : points[points.length - 1];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMetric('weightKg');
              setSelectedIndex(null);
            }}
            className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeMetric === 'weightKg'
                ? 'bg-[#C9A84C] text-black'
                : 'border border-zinc-800 text-zinc-400 hover:text-white'
            }`}
          >
            الوزن (كجم)
          </button>
          {hasBodyFatData && (
            <button
              type="button"
              onClick={() => {
                setMetric('bodyFatPct');
                setSelectedIndex(null);
              }}
              className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                activeMetric === 'bodyFatPct'
                  ? 'bg-[#A52A2A] text-white'
                  : 'border border-zinc-800 text-zinc-400 hover:text-white'
              }`}
            >
              نسبة الدهون (%)
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
          <span className="text-zinc-400">
            المحدد ({activePoint.item.recordedDate}):{' '}
            <strong className="text-white">
              {activePoint.val} {unit}
            </strong>
          </span>
          {series.length > 1 && (
            <span
              className={
                delta < 0
                  ? 'text-emerald-400 font-semibold'
                  : delta > 0
                    ? 'text-[#C9A84C] font-semibold'
                    : 'text-zinc-400'
              }
            >
              التغير: {delta > 0 ? `+${delta}` : delta} {unit}
            </span>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[260px] h-auto select-none"
          role="img"
          aria-label="منحنى تطور القياسات البدنية"
        >
          {/* Horizontal grid lines */}
          {[0, 0.5, 1].map((ratio) => {
            const y = padTop + ratio * innerH;
            const labelVal = Math.round((maxVal - ratio * range) * 10) / 10;
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#27272a"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 6}
                  y={y + 4}
                  textAnchor="end"
                  fill="#71717a"
                  fontSize="10"
                >
                  {labelVal}
                </text>
              </g>
            );
          })}

          {areaPath && (
            <path d={areaPath} fill={strokeColor} fillOpacity="0.12" />
          )}

          {showGoalLine && (() => {
            const goalY = padTop + (1 - (goalWeightKg - minVal) / range) * innerH;
            return (
              <g>
                <line
                  x1={padLeft}
                  y1={goalY}
                  x2={width - padRight}
                  y2={goalY}
                  stroke="#10b981"
                  strokeDasharray="5 4"
                  strokeWidth="1.5"
                />
                <text
                  x={width - padRight - 2}
                  y={Math.max(padTop + 10, goalY - 5)}
                  textAnchor="end"
                  fill="#34d399"
                  fontSize="9.5"
                  fontWeight="700"
                >
                  الهدف: {goalWeightKg} كجم
                </text>
              </g>
            );
          })()}

          {points.length > 1 && (
            <polyline
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polyline}
            />
          )}

          {points.map((p) => {
            const isSelected = p.idx === activePoint.idx;
            return (
              <g
                key={p.item.id}
                className="cursor-pointer"
                onClick={() => setSelectedIndex(p.idx)}
              >
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isSelected ? 6 : 4}
                  fill={isSelected ? '#ffffff' : strokeColor}
                  stroke={strokeColor}
                  strokeWidth="2"
                />
                {(points.length <= 6 ||
                  p.idx === 0 ||
                  p.idx === points.length - 1 ||
                  isSelected) && (
                  <text
                    x={p.x}
                    y={height - 8}
                    textAnchor="middle"
                    fill={isSelected ? '#e4e4e7' : '#71717a'}
                    fontSize="9.5"
                  >
                    {p.item.recordedDate.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

export const MemberProfileView: React.FC<MemberProfileViewProps> = ({
  currentUser,
  memberId,
  initialMember = null,
  sportsCatalog = [],
  onBack,
  onMemberUpdated,
}) => {
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const isTraineeSelf =
    currentUser.role === 'trainee' && getMemberIdForUser(currentUser) === memberId;

  const [member, setMember] = useState<MemberProfile | null>(initialMember);
  const [measurements, setMeasurements] = useState<BodyMeasurement[]>([]);
  const [subscriptions, setSubscriptions] = useState<MemberSubscriptionRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);

  const [loading, setLoading] = useState(!initialMember);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Coach Notes state
  const [coachNotesDraft, setCoachNotesDraft] = useState(initialMember?.coachNotes ?? '');
  const [savingNotes, setSavingNotes] = useState(false);

  // Trainee own photo upload
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  // Modals
  const [showEditModal, setShowEditModal] = useState(false);
  const [showMeasurementModal, setShowMeasurementModal] = useState(false);
  const [showWhatsAppMenu, setShowWhatsAppMenu] = useState(false);
  const [showQuickRenewModal, setShowQuickRenewModal] = useState(false);
  const [showQuickFreezeModal, setShowQuickFreezeModal] = useState(false);

  // Measurement Form
  const [mDate, setMDate] = useState(getCairoTodayKey());
  const [mWeightRaw, setMWeightRaw] = useState('');
  const [mHeightRaw, setMHeightRaw] = useState('');
  const [mBodyFatRaw, setMBodyFatRaw] = useState('');
  const [mNotes, setMNotes] = useState('');
  const [mSubmitting, setMSubmitting] = useState(false);
  const [mError, setMError] = useState<string | null>(null);

  const canCoachEdit = useMemo(() => {
    if (!member) return false;
    return (
      isAdminOrStaff ||
      (currentUser.role === 'coach' && member.assignedCoachId === getCoachIdForUser(currentUser))
    );
  }, [member, isAdminOrStaff, currentUser]);

  const loadAll = useCallback(async () => {
    setError(null);
    setLoadingHistory(true);
    try {
      const freshMember = await getMemberById(memberId);
      setMember(freshMember);
      if (freshMember) {
        setCoachNotesDraft(freshMember.coachNotes || '');
        const [mList, subList, payList] = await Promise.all([
          listMemberMeasurements(memberId).catch(() => []),
          listMemberSubscriptionsReadOnly(currentUser, memberId).catch(() => []),
          currentUser.role === 'coach'
            ? Promise.resolve([])
            : listMemberPaymentsReadOnly(currentUser, memberId).catch(() => []),
        ]);
        setMeasurements(mList);
        setSubscriptions(subList);
        setPayments(payList);
      }
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setLoading(false);
      setLoadingHistory(false);
    }
  }, [memberId, currentUser]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!showMeasurementModal && !showWhatsAppMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!mSubmitting) setShowMeasurementModal(false);
        setShowWhatsAppMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showMeasurementModal, showWhatsAppMenu, mSubmitting]);

  const sportNames = useMemo(() => {
    if (!member) return [];
    const lookup = new Map(sportsCatalog.map((s) => [s.id, s.name]));
    return member.sportIds.map((id) => lookup.get(id) || id);
  }, [member, sportsCatalog]);

  const activeSubscription = useMemo(() => {
    if (!member || subscriptions.length === 0) return null;
    if (member.activeSubscriptionId) {
      const exact = subscriptions.find((s) => s.id === member.activeSubscriptionId);
      if (exact) return exact;
    }
    return subscriptions[0] || null;
  }, [member, subscriptions]);

  const handleSaveCoachNotes = async () => {
    if (!member || !canCoachEdit) return;
    setSavingNotes(true);
    setError(null);
    setNotice(null);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      await updateMemberCoachNotes(currentUser, member, coachNotesDraft);
      setMember((prev) => (prev ? { ...prev, coachNotes: coachNotesDraft.trim() } : prev));
      setNotice(
        queuedOffline
          ? 'تم حفظ ملاحظات المدرب محلياً بانتظار المزامنة.'
          : 'تم حفظ ملاحظات المدرب بنجاح.'
      );
      onMemberUpdated?.();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSavingNotes(false);
    }
  };

  const handleTraineePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isTraineeSelf) return;
    setPhotoBusy(true);
    setError(null);
    setNotice(null);
    try {
      const dataUrl = await compressAvatarToDataUrl(file);
      await updateOwnMemberPhoto(currentUser, dataUrl);
      setMember((prev) => (prev ? { ...prev, photoUrl: dataUrl } : prev));
      setNotice('تم تحديث صورتك الشخصية بنجاح.');
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setPhotoBusy(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const openMeasurementModal = () => {
    setMDate(getCairoTodayKey());
    setMWeightRaw(member && member.latestWeightKg > 0 ? String(member.latestWeightKg) : '');
    setMHeightRaw(member && member.latestHeightCm > 0 ? String(member.latestHeightCm) : '');
    setMBodyFatRaw(member && member.latestBodyFatPct > 0 ? String(member.latestBodyFatPct) : '');
    setMNotes('');
    setMError(null);
    setShowMeasurementModal(true);
  };

  const handleRecordMeasurement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!member) return;
    setMError(null);

    const w = parseLocalizedFloat(mWeightRaw);
    const h = mHeightRaw.trim() ? parseLocalizedFloat(mHeightRaw) : 0;
    const bf = mBodyFatRaw.trim() ? parseLocalizedFloat(mBodyFatRaw) : 0;

    if (
      !Number.isFinite(w) ||
      w < MEASUREMENT_VALIDATION_LIMITS.weightMin ||
      w > MEASUREMENT_VALIDATION_LIMITS.weightMax
    ) {
      setMError('الوزن يجب أن يكون رقماً صحيحاً بين 20 و400 كجم.');
      return;
    }

    setMSubmitting(true);
    try {
      const queuedOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      await recordMemberMeasurement(currentUser, member.id, member.fullName, {
        recordedDate: mDate,
        weightKg: w,
        heightCm: h,
        bodyFatPct: bf,
        notes: mNotes,
      });
      setShowMeasurementModal(false);
      setNotice(
        queuedOffline
          ? 'تم تسجيل القياس محلياً بانتظار المزامنة.'
          : 'تم تسجيل القياس الجديد وتحديث منحنى التقدم.'
      );
      await loadAll();
      onMemberUpdated?.();
    } catch (err) {
      setMError(translateFirebaseAuthError(err).message);
    } finally {
      setMSubmitting(false);
    }
  };

  const whatsAppTemplates = useMemo(() => {
    if (!member) return [];
    const firstName = member.fullName.split(' ')[0] || member.fullName;
    const templates = [
      {
        title: 'رسالة ترحيب ومتابعة',
        text: `أهلاً كابتن ${firstName} في LIFE STYLE GYM! نتمنى لك تمريناً قوياً ومستمراً. لأي استفسار أو مساعدة في برنامجك التدريبي نحن دائماً في خدمتك.`,
      },
      {
        title: 'تذكير بتجديد الاشتراك',
        text: member.subscriptionEndDate
          ? `أهلاً ${firstName}، نذكرك من LIFE STYLE GYM بأن اشتراكك ${
              member.subscriptionStatus === 'expired' ? 'قد انتهى' : 'قارب على الانتهاء'
            } بتاريخ ${member.subscriptionEndDate}. يسعدنا تجديد اشتراكك في الاستقبال للاستمرار في تمرينك بدون انقطاع.`
          : `أهلاً ${firstName}، يسعدنا في LIFE STYLE GYM مساعدتك في اختيار أو تجديد باقة اشتراكك الجديدة. في انتظارك في النادي!`,
      },
      {
        title: 'متابعة الحضور والتشجيع',
        text: `أهلاً ${firstName}، افتقدناك في LIFE STYLE GYM! نتمنى أن تكون بخير ونراك قريباً في التمرين لتحقيق هدفك الرياضي.`,
      },
    ];
    if (member.totalDebtEgp > 0 && currentUser.role !== 'coach') {
      templates.splice(2, 0, {
        title: `تذكير بالمتبقي (${formatEGP(member.totalDebtEgp)})`,
        text: `أهلاً ${firstName}، تذكير ودي من إدارة LIFE STYLE GYM بوجود مبلغ متبقٍ قدره ${formatEGP(
          member.totalDebtEgp
        )} على اشتراكك. يمكنك السداد نقداً أو عبر فودافون كاش أو إنستا باي في أقرب زيارة.`,
      });
    }
    return templates;
  }, [member, currentUser.role]);

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-44 rounded bg-zinc-900" />
        <div className="h-32 rounded-xl bg-[#0b0b0d] border border-zinc-900" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-[#0b0b0d] border border-zinc-900" />
          ))}
        </div>
      </div>
    );
  }

  if (!member) {
    return (
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 sm:p-12 text-center space-y-4">
        <User className="w-10 h-10 text-zinc-700 mx-auto" />
        <h2 className="text-lg font-bold text-white">
          {isTraineeSelf ? 'ملف العضوية قيد التجهيز' : 'لم يتم العثور على ملف العضو'}
        </h2>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
          {isTraineeSelf
            ? 'حسابك مفعّل بنجاح، وسيظهر ملف عضويتك وقياساتك واشتراكك هنا فور إكمال موظف الاستقبال لبيانات العضوية.'
            : 'قد لا يكون لهذا الحساب ملف عضو مرتبط بعد أو لا تملك صلاحية عرضه.'}
        </p>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-5 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للأعضاء</span>
          </button>
        )}
      </div>
    );
  }

  const bmi = computeBmi(member.latestWeightKg, member.latestHeightCm);

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[42px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-200 hover:text-white hover:border-zinc-700 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold cursor-pointer shrink-0"
            >
              <ArrowRight className="w-4 h-4" />
              <span>الأعضاء</span>
            </button>
          )}
          <h1 className="text-lg sm:text-2xl font-extrabold text-white truncate">
            {isTraineeSelf ? 'ملف عضويتي' : 'ملف العضو'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="min-h-[42px] px-3 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingHistory ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          {!isTraineeSelf && (
            <button
              type="button"
              onClick={() => setShowWhatsAppMenu(true)}
              className="min-h-[42px] px-3.5 rounded-lg border border-emerald-800/80 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-950/70 inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              <span>واتساب</span>
            </button>
          )}

          {canCoachEdit && (
            <button
              type="button"
              onClick={openMeasurementModal}
              className="min-h-[42px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
            >
              <Scale className="w-4 h-4" />
              <span>تسجيل قياس</span>
            </button>
          )}

          {isAdminOrStaff && (
            <button
              type="button"
              onClick={() => setShowQuickRenewModal(true)}
              className="min-h-[42px] px-3.5 rounded-lg border border-[#C9A84C]/60 bg-[#C9A84C]/15 text-[#f3dfb0] hover:bg-[#C9A84C]/25 inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer"
            >
              <Ticket className="w-4 h-4" />
              <span>{activeSubscription ? 'تجديد الاشتراك' : 'تسجيل اشتراك'}</span>
            </button>
          )}

          {isAdminOrStaff &&
            activeSubscription &&
            activeSubscription.status !== 'cancelled' &&
            activeSubscription.status !== 'expired' &&
            (activeSubscription.status === 'frozen' ||
              activeSubscription.allowedFreezeDays > activeSubscription.usedFreezeDays) && (
              <button
                type="button"
                onClick={() => setShowQuickFreezeModal(true)}
                className="min-h-[42px] px-3.5 rounded-lg border border-sky-800/80 bg-sky-950/40 text-sky-300 hover:bg-sky-950/70 inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
              >
                <PauseCircle className="w-4 h-4" />
                <span>{activeSubscription.status === 'frozen' ? 'فك التجميد' : 'تجميد'}</span>
              </button>
            )}

          {isAdminOrStaff && (
            <button
              type="button"
              onClick={() => setShowEditModal(true)}
              className="min-h-[42px] px-3.5 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
              <span>تعديل الملف</span>
            </button>
          )}
        </div>
      </div>

      {/* Notices & Errors */}
      {(notice || member.pendingSync) && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/10 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-[#f3dfb0]"
        >
          {member.pendingSync ? (
            <CloudOff className="w-4 h-4 text-[#C9A84C] shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#C9A84C] shrink-0" />
          )}
          <span>{notice || 'توجد تعديلات محلية بانتظار المزامنة مع السحابة.'}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Identity Hero Card */}
      <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="relative w-16 h-16 sm:w-20 sm:h-20 shrink-0">
            {member.photoUrl ? (
              <img
                src={member.photoUrl}
                alt={member.fullName}
                referrerPolicy="no-referrer"
                className="w-full h-full rounded-full object-cover border border-[#C9A84C]/50"
              />
            ) : (
              <div className="w-full h-full rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-2xl font-extrabold text-[#C9A84C]">
                {member.fullName.slice(0, 1)}
              </div>
            )}
            {isTraineeSelf && (
              <>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleTraineePhotoChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => photoInputRef.current?.click()}
                  aria-label="تحديث الصورة الشخصية"
                  className="absolute -bottom-1 -left-1 w-8 h-8 rounded-full bg-[#C9A84C] text-black flex items-center justify-center border-2 border-[#0b0b0d] cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg sm:text-xl font-extrabold text-white break-words">
                {member.fullName}
              </h2>
              <span
                className={`text-xs font-bold ${getSubscriptionStatusColor(
                  member.subscriptionStatus
                )}`}
              >
                {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
              </span>
              {!member.active && (
                <span className="text-xs font-semibold text-zinc-500">· ملف مؤرشف</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-400">
              <a
                href={`tel:${member.phone}`}
                dir="ltr"
                className="inline-flex items-center gap-1.5 text-zinc-200 hover:text-[#C9A84C] font-mono-num tabular-nums"
              >
                <Phone className="w-3.5 h-3.5 text-[#C9A84C]" />
                <span>{member.phone}</span>
              </a>
              <span dir="ltr" className="font-mono-num">
                @{member.username}
              </span>
              <span>{MEMBER_GENDER_LABELS_AR[member.gender]}</span>
              {member.birthDate && (
                <span className="tabular-nums">الميلاد: {member.birthDate}</span>
              )}
              <span className="tabular-nums">انضم: {member.startDate}</span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-300">
              <span>
                <span className="text-zinc-500">المدرب: </span>
                <strong className="text-white">
                  {member.assignedCoachName || 'غير معيّن'}
                </strong>
              </span>
              {sportNames.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Dumbbell className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                  <span>{sportNames.join(' · ')}</span>
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
          <p className="text-xs text-zinc-400">حالة الاشتراك</p>
          <p
            className={`text-lg sm:text-xl font-extrabold ${getSubscriptionStatusColor(
              member.subscriptionStatus
            )}`}
          >
            {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
          </p>
          <p className="text-[11px] text-zinc-500 tabular-nums">
            {member.subscriptionEndDate
              ? `ينتهي: ${member.subscriptionEndDate}`
              : member.remainingSessions > 0
                ? `متبقي ${member.remainingSessions} حصة`
                : 'لا يوجد اشتراك نشط'}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
          <p className="text-xs text-zinc-400">مرات الحضور</p>
          <p className="text-lg sm:text-xl font-extrabold text-white tabular-nums">
            {member.attendanceCount}
          </p>
          <p className="text-[11px] text-zinc-500 tabular-nums">
            {member.lastAttendanceAt
              ? `آخر حضور: ${member.lastAttendanceAt}`
              : 'لم يُسجّل حضور بعد'}
          </p>
        </div>

        {currentUser.role !== 'coach' ? (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
            <p className="text-xs text-zinc-400">المتبقي / المديونية</p>
            <p
              className={`text-lg sm:text-xl font-extrabold tabular-nums ${
                member.totalDebtEgp > 0 ? 'text-[#e05252]' : 'text-emerald-400'
              }`}
            >
              {formatEGP(member.totalDebtEgp)}
            </p>
            <p className="text-[11px] text-zinc-500">
              {member.totalDebtEgp > 0 ? 'يوجد مبلغ مستحق السداد' : 'لا توجد مديونية'}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
            <p className="text-xs text-zinc-400">نسبة الدهون</p>
            <p className="text-lg sm:text-xl font-extrabold text-white tabular-nums">
              {member.latestBodyFatPct > 0 ? `${member.latestBodyFatPct}%` : '—'}
            </p>
            <p className="text-[11px] text-zinc-500 tabular-nums">
              {member.latestHeightCm > 0 ? `الطول: ${member.latestHeightCm} سم` : 'الطول غير مسجل'}
            </p>
          </div>
        )}

        <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
          <p className="text-xs text-zinc-400">آخر وزن مسجّل</p>
          <p className="text-lg sm:text-xl font-extrabold text-[#C9A84C] tabular-nums">
            {member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
          </p>
          <p className="text-[11px] text-zinc-500 tabular-nums">
            {bmi !== null
              ? `مؤشر الكتلة BMI: ${bmi}`
              : member.latestHeightCm > 0
                ? `الطول: ${member.latestHeightCm} سم`
                : 'سجّل قياساً لمتابعة التقدم'}
          </p>
        </div>
      </section>

      {/* Main Content Grid: Measurements Chart + Health/Goal/Coach Notes */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Measurements Chart & History (2 cols on xl) */}
        <section className="xl:col-span-2 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#C9A84C]" />
              <h3 className="text-sm sm:text-base font-bold text-white">
                تطور القياسات البدنية ({measurements.length})
              </h3>
            </div>
            {canCoachEdit && (
              <button
                type="button"
                onClick={openMeasurementModal}
                className="min-h-[36px] px-3 rounded-lg border border-zinc-800 text-xs font-semibold text-[#C9A84C] hover:bg-[#C9A84C]/10 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>قياس جديد</span>
              </button>
            )}
          </div>

          <MeasurementsChart measurements={measurements} />

          {measurements.length > 0 && (
            <div className="pt-2 border-t border-zinc-900 space-y-2">
              <p className="text-xs font-semibold text-zinc-400">سجل القياسات</p>
              <div className="divide-y divide-zinc-900 max-h-64 overflow-y-auto">
                {[...measurements].reverse().map((m) => (
                  <div
                    key={m.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-3 tabular-nums">
                      <span className="font-mono-num text-zinc-400">{m.recordedDate}</span>
                      <span className="font-bold text-white">{m.weightKg} كجم</span>
                      {m.heightCm > 0 && (
                        <span className="text-zinc-400">{m.heightCm} سم</span>
                      )}
                      {m.bodyFatPct > 0 && (
                        <span className="text-[#e05252] font-semibold">
                          دهون {m.bodyFatPct}%
                        </span>
                      )}
                      {typeof m.waistCm === 'number' && m.waistCm > 0 && (
                        <span className="text-zinc-400">خصر {m.waistCm} سم</span>
                      )}
                      {typeof m.chestCm === 'number' && m.chestCm > 0 && (
                        <span className="text-zinc-400">صدر {m.chestCm} سم</span>
                      )}
                      {typeof m.armCm === 'number' && m.armCm > 0 && (
                        <span className="text-zinc-400">ذراع {m.armCm} سم</span>
                      )}
                    </div>
                    {m.notes && (
                      <span className="text-zinc-400 break-words max-w-xs">{m.notes}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Goal, Health, Emergency & Coach Notes */}
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-5 min-w-0">
          <div className="space-y-3">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-zinc-400 flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5 text-[#C9A84C]" />
                <span>الهدف التدريبي</span>
              </p>
              <p className="text-sm text-white leading-relaxed">
                {member.goal || 'لم يُحدد هدف بعد'}
              </p>
            </div>

            <div className="space-y-1 pt-2 border-t border-zinc-900">
              <p className="text-xs font-semibold text-zinc-400 flex items-center gap-1.5">
                <HeartPulse className="w-3.5 h-3.5 text-[#e05252]" />
                <span>الملاحظات الصحية</span>
              </p>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {member.healthNotes || 'لا توجد ملاحظات صحية مسجلة.'}
              </p>
            </div>

            <div className="space-y-1 pt-2 border-t border-zinc-900">
              <p className="text-xs font-semibold text-zinc-400">جهة اتصال الطوارئ</p>
              {member.emergencyContactName || member.emergencyContactPhone ? (
                <div className="text-xs sm:text-sm text-zinc-200 space-y-0.5">
                  <p>{member.emergencyContactName || '—'}</p>
                  {member.emergencyContactPhone && (
                    <a
                      href={`tel:${member.emergencyContactPhone}`}
                      dir="ltr"
                      className="inline-block text-[#C9A84C] hover:underline font-mono-num tabular-nums"
                    >
                      {member.emergencyContactPhone}
                    </a>
                  )}
                </div>
              ) : (
                <p className="text-xs text-zinc-500">غير مسجلة</p>
              )}
            </div>
          </div>

          {/* Coach Notes (Editable by Admin, Staff, Assigned Coach) */}
          <div className="space-y-2 pt-3 border-t border-zinc-900">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="profile-coach-notes" className="text-xs font-bold text-[#C9A84C]">
                ملاحظات وتوصيات المدرب
              </label>
              {canCoachEdit && (
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {coachNotesDraft.length}/{MEMBER_VALIDATION_LIMITS.coachNotesMax}
                </span>
              )}
            </div>

            {canCoachEdit ? (
              <div className="space-y-2.5">
                <textarea
                  id="profile-coach-notes"
                  rows={4}
                  maxLength={MEMBER_VALIDATION_LIMITS.coachNotesMax}
                  value={coachNotesDraft}
                  onChange={(e) => setCoachNotesDraft(e.target.value)}
                  placeholder="أضف خطة المتابعة، ملاحظات الأداء، أو توصيات التمرين..."
                  className="w-full rounded-lg border border-zinc-800 bg-black p-3 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none resize-none"
                />
                <button
                  type="button"
                  disabled={savingNotes || coachNotesDraft.trim() === (member.coachNotes || '').trim()}
                  onClick={() => void handleSaveCoachNotes()}
                  className="w-full min-h-[42px] rounded-lg bg-[#C9A84C] text-black font-bold text-xs sm:text-sm hover:bg-[#d8ba63] disabled:opacity-40 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingNotes ? 'جارٍ الحفظ...' : 'حفظ ملاحظات المدرب'}</span>
                </button>
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed whitespace-pre-wrap">
                {member.coachNotes || 'لا توجد ملاحظات من المدرب حتى الآن.'}
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Subscriptions & Payments History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Subscriptions */}
        <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <Ticket className="w-4 h-4 text-[#C9A84C]" />
              <span>الاشتراكات ({subscriptions.length})</span>
            </h3>
            {activeSubscription && (
              <span
                className={`text-xs font-bold ${getSubscriptionStatusColor(
                  activeSubscription.status
                )}`}
              >
                {SUBSCRIPTION_STATUS_LABELS_AR[activeSubscription.status]}
              </span>
            )}
          </div>

          {loadingHistory ? (
            <div className="h-20 rounded-lg bg-zinc-900/60 animate-pulse" />
          ) : subscriptions.length === 0 ? (
            <p className="text-xs text-zinc-500 py-4 text-center">
              لا توجد اشتراكات مسجلة لهذا العضو حتى الآن.
            </p>
          ) : (
            <div className="divide-y divide-zinc-900 max-h-72 overflow-y-auto">
              {subscriptions.map((sub) => (
                <div key={sub.id} className="py-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{sub.planName}</span>
                    <span className={`font-semibold ${getSubscriptionStatusColor(sub.status)}`}>
                      {SUBSCRIPTION_STATUS_LABELS_AR[sub.status]}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-400 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {sub.startDate} ← {sub.endDate}
                    </span>
                    {sub.type === 'sessions' && (
                      <span>
                        الحصص: {Math.max(0, sub.totalSessions - sub.usedSessions)}/{sub.totalSessions}
                      </span>
                    )}
                    {currentUser.role !== 'coach' && (
                      <span className="text-[#C9A84C] font-semibold">
                        {formatEGP(sub.finalPriceEgp)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Payments (Hidden for Coaches per RBAC) */}
        {currentUser.role !== 'coach' && (
          <section className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3.5 min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#C9A84C]" />
              <span>سجل المدفوعات ({payments.length})</span>
            </h3>

            {loadingHistory ? (
              <div className="h-20 rounded-lg bg-zinc-900/60 animate-pulse" />
            ) : payments.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">
                لا توجد مدفوعات مسجلة لهذا العضو حتى الآن.
              </p>
            ) : (
              <div className="divide-y divide-zinc-900 max-h-72 overflow-y-auto">
                {payments.map((p) => (
                  <div key={p.id} className="py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white truncate">
                        <span className="font-mono-num text-[#C9A84C]">{p.receiptNumber}</span>
                        {p.notes ? <span className="text-zinc-300 font-normal"> · {p.notes}</span> : null}
                      </span>
                      <span
                        className={`font-extrabold tabular-nums shrink-0 ${
                          p.status === 'voided'
                            ? 'text-zinc-500 line-through'
                            : 'text-[#C9A84C]'
                        }`}
                      >
                        {formatEGP(p.amountEgp)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-zinc-400 tabular-nums">
                      <span>{p.paymentDate}</span>
                      <span>·</span>
                      <span>{PAYMENT_METHOD_LABELS_AR[p.method]}</span>
                      {p.status === 'voided' && (
                        <>
                          <span>·</span>
                          <span className="text-[#e05252]">ملغاة ({p.voidReason})</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Member Loyalty Points, Level Progress & Ledger History (Hidden from Coaches) */}
      {currentUser.role !== 'coach' && (
        <MemberPointsPanel
          viewer={currentUser}
          memberId={member.id}
          memberName={member.fullName}
          onPointsUpdated={onMemberUpdated}
        />
      )}

      {/* Edit Member Modal */}
      {showEditModal && isAdminOrStaff && (
        <MemberModal
          actorProfile={currentUser}
          editingMember={member}
          onClose={() => setShowEditModal(false)}
          onSaved={(queuedOffline) => {
            setNotice(
              queuedOffline
                ? 'تم حفظ تعديلات العضو محلياً بانتظار المزامنة.'
                : 'تم تحديث بيانات العضو بنجاح.'
            );
            void loadAll();
            onMemberUpdated?.();
          }}
        />
      )}

      {/* Quick Subscribe / Renew Modal */}
      {showQuickRenewModal && isAdminOrStaff && (
        <SubscriptionModal
          actorProfile={currentUser}
          mode={activeSubscription ? 'renewal' : 'new'}
          initialMember={member}
          previousSubscription={activeSubscription}
          onClose={() => setShowQuickRenewModal(false)}
          onSaved={({ queuedOffline, receiptNumber }) => {
            setNotice(
              queuedOffline
                ? 'تم حفظ الاشتراك محلياً بانتظار المزامنة.'
                : receiptNumber
                  ? `تم تسجيل الاشتراك وإصدار الإيصال (${receiptNumber}) بنجاح.`
                  : 'تم تسجيل الاشتراك بنجاح.'
            );
            void loadAll();
            onMemberUpdated?.();
          }}
        />
      )}

      {/* Quick Freeze / Unfreeze Modal */}
      {showQuickFreezeModal && isAdminOrStaff && activeSubscription && (
        <FreezeActionModal
          actorProfile={currentUser}
          subscription={activeSubscription}
          onClose={() => setShowQuickFreezeModal(false)}
          onDone={(msg, queuedOffline) => {
            setNotice(queuedOffline ? 'تم حفظ التعديل محلياً بانتظار المزامنة.' : msg);
            void loadAll();
            onMemberUpdated?.();
          }}
        />
      )}

      {/* Record Measurement Modal (top-scrolling) */}
      {showMeasurementModal && canCoachEdit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-measurement-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
            <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
                <h3 id="record-measurement-title" className="text-base font-bold text-white">
                  تسجيل قياس بدني جديد
                </h3>
                <button
                  type="button"
                  disabled={mSubmitting}
                  onClick={() => setShowMeasurementModal(false)}
                  aria-label="إغلاق"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleRecordMeasurement} className="p-5 space-y-4">
                {mError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs text-red-200 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                    <span>{mError}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="m-date" className="block text-xs font-semibold text-zinc-300">
                    تاريخ القياس <span className="text-[#e05252]">*</span>
                  </label>
                  <input
                    id="m-date"
                    type="date"
                    dir="ltr"
                    required
                    value={mDate}
                    onChange={(e) => setMDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="m-weight" className="block text-xs font-semibold text-zinc-300">
                      الوزن (كجم) <span className="text-[#e05252]">*</span>
                    </label>
                    <input
                      id="m-weight"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      required
                      value={mWeightRaw}
                      onChange={(e) => setMWeightRaw(e.target.value)}
                      placeholder="80.5"
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="m-height" className="block text-xs font-semibold text-zinc-300">
                      الطول (سم)
                    </label>
                    <input
                      id="m-height"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={mHeightRaw}
                      onChange={(e) => setMHeightRaw(e.target.value)}
                      placeholder="178"
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="m-fat" className="block text-xs font-semibold text-zinc-300">
                      الدهون (%)
                    </label>
                    <input
                      id="m-fat"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={mBodyFatRaw}
                      onChange={(e) => setMBodyFatRaw(e.target.value)}
                      placeholder="17.5"
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white text-left font-mono-num tabular-nums focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="m-notes" className="block text-xs font-semibold text-zinc-300">
                    ملاحظات (اختياري)
                  </label>
                  <input
                    id="m-notes"
                    type="text"
                    maxLength={MEASUREMENT_VALIDATION_LIMITS.notesMax}
                    value={mNotes}
                    onChange={(e) => setMNotes(e.target.value)}
                    placeholder="مثال: قياس InBody شهري"
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={mSubmitting}
                    onClick={() => setShowMeasurementModal(false)}
                    className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={mSubmitting}
                    className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                  >
                    {mSubmitting ? 'جارٍ الحفظ...' : 'حفظ القياس'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Quick Templates Modal (uses safe <a href="https://wa.me/..."> links) */}
      {showWhatsAppMenu && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wa-modal-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowWhatsAppMenu(false);
          }}
        >
          <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
            <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-900">
                <div className="flex items-center gap-2">
                  <MessageCircle className="w-5 h-5 text-emerald-400" />
                  <h3 id="wa-modal-title" className="text-base font-bold text-white">
                    إرسال رسالة واتساب لـ {member.fullName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWhatsAppMenu(false)}
                  aria-label="إغلاق"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 space-y-2.5">
                {whatsAppTemplates.map((tpl) => (
                  <a
                    key={tpl.title}
                    href={buildWhatsAppUrl(member.phone, tpl.text)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowWhatsAppMenu(false)}
                    className="block rounded-lg border border-zinc-900 bg-black p-3.5 hover:border-emerald-700 transition-colors space-y-1"
                  >
                    <p className="text-xs font-bold text-emerald-400">{tpl.title}</p>
                    <p className="text-xs text-zinc-400 leading-relaxed">{tpl.text}</p>
                  </a>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
