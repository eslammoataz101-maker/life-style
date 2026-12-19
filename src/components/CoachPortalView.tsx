import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Banknote,
  BookTemplate,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  Dumbbell,
  Loader2,
  MessageSquarePlus,
  QrCode,
  RefreshCw,
  Ruler,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  confirmAttendanceDeliveredClass,
  type CoachScheduledClassFeedItem,
} from '../services/attendanceService';
import {
  loadCoachPortalData,
  sendCoachMessageNotifications,
  type CoachPortalSnapshot,
} from '../services/coachPortalService';
import { formatTime12Ar } from '../services/scheduleService';
import {
  getCoachIdForUser,
  type SystemSettings,
  type UserAccount,
} from '../types/auth';
import {
  NOTIFICATION_VALIDATION_LIMITS,
  SUBSCRIPTION_STATUS_LABELS_AR,
  WEEKDAY_LABEL_MAP,
  type GymClass,
  type MemberProfile,
  type WorkoutPlan,
} from '../types/gym';
import { getCairoTodayKey } from '../utils/validation';
import { AnnouncementsBanner } from './AnnouncementsBanner';
import { ClassBookingsModal } from './ClassBookingsModal';
import { CoachEarningsView } from './CoachEarningsView';
import { CoachProgressModal } from './CoachProgressModal';
import { CoachTemplatesTab } from './CoachTemplatesTab';
import { GymCrowdCard } from './GymCrowdCard';
import { getSubscriptionStatusColor, MemberProfileView } from './MemberProfileView';
import type { Phase1Tab } from './RoleOverviewView';
import { WorkoutPlanModal } from './WorkoutPlanModal';

export type CoachPortalTab =
  | 'overview'
  | 'trainees'
  | 'templates'
  | 'classes'
  | 'messages'
  | 'earnings';

interface CoachPortalViewProps {
  userProfile: UserAccount;
  settings: SystemSettings | null;
  onNavigate: (tab: Phase1Tab) => void;
}

const MESSAGE_PRESETS: Array<{ label: string; title: string; body: string }> = [
  {
    label: 'تذكير بالقياس الأسبوعي',
    title: 'موعد متابعة القياسات البدنية',
    body: 'يرجى المرور للمتابعة وتسجيل الوزن والقياسات الأسبوعية لمراجعة تقدمك وتحديث البرنامج التدريبي.',
  },
  {
    label: 'تحديث خطة التمرين',
    title: 'تم تحديث خطتك التدريبية',
    body: 'قمت بتحديث برنامجك التدريبي وملاحظات التغذية في بوابة المتدرب. راجع التمارين الجديدة قبل تمرينك القادم.',
  },
  {
    label: 'رسالة تحفيزية',
    title: 'استمر في التزامك الرائع!',
    body: 'أداء مميز هذا الأسبوع! الالتزام بالحضور والنوم الكافي وشرب الماء هو مفتاح تحقيق هدفك.',
  },
];

export const CoachPortalView: React.FC<CoachPortalViewProps> = ({
  userProfile,
  settings,
  onNavigate,
}) => {
  const [activeTab, setActiveTab] = useState<CoachPortalTab>('overview');
  const [snapshot, setSnapshot] = useState<CoachPortalSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Trainees search & filter
  const [traineeSearch, setTraineeSearch] = useState('');
  const [traineeFilter, setTraineeFilter] = useState<'all' | 'active' | 'expiring' | 'attention'>('all');

  // Detail & action modals
  const [profileMemberId, setProfileMemberId] = useState<string | null>(null);
  const [planModalState, setPlanModalState] = useState<{
    member: MemberProfile;
    plan: WorkoutPlan | null;
  } | null>(null);
  const [progressMember, setProgressMember] = useState<MemberProfile | null>(null);
  const [rosterModalTarget, setRosterModalTarget] = useState<{
    gymClass: GymClass;
    sessionDate: string;
  } | null>(null);
  const [confirmingClassId, setConfirmingClassId] = useState<string | null>(null);

  // Messaging composer state
  const [messageMode, setMessageMode] = useState<'selected' | 'all_assigned'>('selected');
  const [selectedRecipientUids, setSelectedRecipientUids] = useState<string[]>([]);
  const [messageTitle, setMessageTitle] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadCoachPortalData(userProfile);
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات بوابة المدرب.');
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const todayKey = getCairoTodayKey();
  const cancelHoursCutoff = settings?.bookingCancelHoursBefore ?? 2;

  const planByMemberId = useMemo(() => {
    const map = new Map<string, WorkoutPlan>();
    (snapshot?.workoutPlans ?? []).forEach((p) => {
      if (!map.has(p.memberId)) {
        map.set(p.memberId, p);
      }
    });
    return map;
  }, [snapshot?.workoutPlans]);

  const filteredTrainees = useMemo(() => {
    const list = snapshot?.assignedMembers ?? [];
    const q = traineeSearch.trim().toLowerCase();
    return list.filter((m) => {
      if (traineeFilter === 'active' && m.subscriptionStatus !== 'active') return false;
      if (traineeFilter === 'expiring' && m.subscriptionStatus !== 'expiring') return false;
      if (
        traineeFilter === 'attention' &&
        m.subscriptionStatus !== 'expired' &&
        m.subscriptionStatus !== 'frozen' &&
        m.subscriptionStatus !== 'none' &&
        m.subscriptionStatus !== 'cancelled'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        m.fullName.toLowerCase().includes(q) ||
        m.phone.includes(q) ||
        (m.goal || '').toLowerCase().includes(q)
      );
    });
  }, [snapshot?.assignedMembers, traineeSearch, traineeFilter]);

  const stats = useMemo(() => {
    const members = snapshot?.assignedMembers ?? [];
    const activeMembers = members.filter((m) => m.active);
    const activeSubCount = activeMembers.filter(
      (m) => m.subscriptionStatus === 'active' || m.subscriptionStatus === 'expiring'
    ).length;
    const plansCount = snapshot?.workoutPlans.length ?? 0;
    const templatesCount = snapshot?.templates.length ?? 0;
    const weekClassesCount = (snapshot?.weekClasses ?? []).filter((c) => c.active).length;
    const totalWeekBooked = (snapshot?.weekBookings ?? []).filter(
      (b) => b.status === 'booked' || b.status === 'attended'
    ).length;
    const totalWeekAttended = (snapshot?.weekBookings ?? []).filter(
      (b) => b.status === 'attended'
    ).length;

    return {
      totalAssigned: activeMembers.length,
      activeSubCount,
      plansCount,
      templatesCount,
      weekClassesCount,
      totalWeekBooked,
      totalWeekAttended,
    };
  }, [snapshot]);

  const todayFeedMap = useMemo(() => {
    const map = new Map<string, CoachScheduledClassFeedItem>();
    (snapshot?.todayFeed.items ?? []).forEach((item) => {
      map.set(item.gymClass.id, item);
    });
    return map;
  }, [snapshot?.todayFeed.items]);

  const handleConfirmDeliveredClass = async (item: CoachScheduledClassFeedItem) => {
    if (!snapshot?.todayFeed.validShiftRecord) {
      setError('يجب تسجيل حضور الوردية أولاً لتوثيق الحصة في عمولات الرواتب.');
      return;
    }
    setError(null);
    setFeedback(null);
    setConfirmingClassId(item.gymClass.id);
    try {
      const { queuedOffline } = await confirmAttendanceDeliveredClass(userProfile, {
        coachId: getCoachIdForUser(userProfile),
        coachName: userProfile.fullName || userProfile.username,
        gymClass: item.gymClass,
        sessionDate: item.sessionDate,
        attendanceRecord: snapshot.todayFeed.validShiftRecord,
      });
      setFeedback(
        queuedOffline
          ? `تم توثيق تنفيذ حصة "${item.gymClass.title}" محلياً بانتظار المزامنة.`
          : `تم توثيق تنفيذ حصة "${item.gymClass.title}" بنجاح وإضافتها إلى سجل مستحقاتك.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر توثيق الحصة المنفّذة.');
    } finally {
      setConfirmingClassId(null);
    }
  };

  const openDirectMessageToTrainee = (member: MemberProfile) => {
    setMessageMode('selected');
    setSelectedRecipientUids([member.id]);
    setActiveTab('messages');
    setFeedback(null);
    setError(null);
  };

  const toggleRecipientUid = (uid: string) => {
    setSelectedRecipientUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    const activeAssigned = (snapshot?.assignedMembers ?? []).filter((m) => m.active);
    const recipients =
      messageMode === 'all_assigned'
        ? activeAssigned.map((m) => ({ uid: m.userUid || m.id, fullName: m.fullName }))
        : activeAssigned
            .filter((m) => selectedRecipientUids.includes(m.id))
            .map((m) => ({ uid: m.userUid || m.id, fullName: m.fullName }));

    if (recipients.length === 0) {
      setError('يرجى اختيار متدرب واحد على الأقل لإرسال الرسالة.');
      return;
    }

    setSendingMsg(true);
    try {
      const { sentCount, queuedOffline } = await sendCoachMessageNotifications(userProfile, {
        recipients,
        title: messageTitle,
        body: messageBody,
      });
      setMessageTitle('');
      setMessageBody('');
      if (messageMode === 'selected') {
        setSelectedRecipientUids([]);
      }
      setFeedback(
        queuedOffline
          ? `تم جدولة إرسال الرسالة إلى ${sentCount} متدرب محلياً بانتظار المزامنة.`
          : `تم إرسال الرسالة بنجاح إلى ${sentCount} متدرب وستظهر في مركز إشعاراتهم فوراً.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرسالة.');
    } finally {
      setSendingMsg(false);
    }
  };

  // Full member detail view for an assigned trainee
  if (profileMemberId) {
    const selectedMember =
      (snapshot?.assignedMembers ?? []).find((m) => m.id === profileMemberId) ?? null;
    return (
      <MemberProfileView
        currentUser={userProfile}
        memberId={profileMemberId}
        initialMember={selectedMember}
        onBack={() => setProfileMemberId(null)}
        onMemberUpdated={() => void loadData()}
      />
    );
  }

  const tabs: Array<{
    id: CoachPortalTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: 'نظرة عامة', icon: Activity },
    { id: 'trainees', label: `متدربوك (${stats.totalAssigned})`, icon: Users },
    { id: 'templates', label: 'القوالب والخطط', icon: BookTemplate },
    { id: 'classes', label: 'حصصي الأسبوعية', icon: CalendarDays },
    { id: 'messages', label: 'رسائل المتدربين', icon: MessageSquarePlus },
    { id: 'earnings', label: 'مستحقاتي', icon: Banknote },
  ];

  const validShift = snapshot?.todayFeed.validShiftRecord ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-[#C9A84C]/25 bg-[#0b0b0d] p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#C9A84C]/15 text-[#C9A84C] flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-black text-white truncate">
              مرحباً كابتن {userProfile.fullName}
            </h1>
            <p className="text-xs text-zinc-400">
              بوابة المدرب — متابعة متدربيك المعينين، خطط التمرين، تحضير الحصص، ومستحقاتك.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8ba63] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <QrCode className="w-4 h-4" />
            <span>{validShift ? 'حالة ورديتي' : 'تسجيل حضور الوردية'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="min-h-[40px] px-3 rounded-xl border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#C9A84C] text-black'
                  : 'border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#A52A2A]/70 bg-[#A52A2A]/15 p-3.5 text-xs text-red-200 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-[11px] font-bold text-red-300 hover:text-white cursor-pointer shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] font-bold text-emerald-300 hover:text-white cursor-pointer shrink-0"
          >
            تم
          </button>
        </div>
      )}

      {loading && !snapshot ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && snapshot && (
            <div className="space-y-6">
              {/* Targeted Announcements */}
              <AnnouncementsBanner currentUser={userProfile} onNavigate={onNavigate} />

              {/* KPI Strip */}
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
                  <p className="text-xs font-semibold text-zinc-400">متدربوك المعينون</p>
                  <p className="text-2xl font-black text-white tabular-nums">
                    {stats.totalAssigned}
                  </p>
                  <p className="text-[11px] text-emerald-400 tabular-nums">
                    اشتراك سارٍ: {stats.activeSubCount} متدرب
                  </p>
                </div>

                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
                  <p className="text-xs font-semibold text-zinc-400">خطط التمرين النشطة</p>
                  <p className="text-2xl font-black text-[#C9A84C] tabular-nums">
                    {stats.plansCount}
                  </p>
                  <p className="text-[11px] text-zinc-400 tabular-nums">
                    قوالب محفوظة: {stats.templatesCount}
                  </p>
                </div>

                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
                  <p className="text-xs font-semibold text-zinc-400">حصصك هذا الأسبوع</p>
                  <p className="text-2xl font-black text-white tabular-nums">
                    {stats.weekClassesCount}
                  </p>
                  <p className="text-[11px] text-zinc-400 tabular-nums">
                    حجز: {stats.totalWeekBooked} · حضور مؤكد: {stats.totalWeekAttended}
                  </p>
                </div>

                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-1">
                  <p className="text-xs font-semibold text-zinc-400">حالة وردية اليوم</p>
                  <p
                    className={`text-lg font-black ${
                      validShift ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {validShift
                      ? validShift.visitStatus === 'open'
                        ? 'وردية نشطة الآن ✓'
                        : 'وردية مسجلة اليوم ✓'
                      : 'لم تسجل دخول اليوم'}
                  </p>
                  <p className="text-[11px] text-zinc-400 tabular-nums">
                    {validShift
                      ? `بتاريخ ${validShift.checkInDate}`
                      : 'امسح QR الاستقبال عند الوصول'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Today's Coach Classes & Payroll Confirmation */}
                <div className="lg:col-span-7 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                        <CalendarDays className="w-4 h-4 text-[#C9A84C]" />
                        <span>حصصك اليوم ({todayKey})</span>
                      </h2>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        افتح قائمة التحضير لتسجيل حضور أو تغيب الحاجزين، ووثّق تنفيذ الحصة لاحتساب عمولتك.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('classes')}
                      className="text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      جدول الأسبوع بالكامل ←
                    </button>
                  </div>

                  {snapshot.todayFeed.items.length === 0 ? (
                    <div className="rounded-xl border border-zinc-900 bg-black p-5 text-center space-y-1.5">
                      <Dumbbell className="w-7 h-7 text-zinc-700 mx-auto" />
                      <p className="text-xs font-bold text-zinc-300">
                        لا توجد حصص مجدولة لك اليوم.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {snapshot.todayFeed.items.map((item) => {
                        const { gymClass } = item;
                        const dayBookings = snapshot.weekBookings.filter(
                          (b) =>
                            b.classId === gymClass.id &&
                            b.sessionDate === item.sessionDate &&
                            b.status !== 'cancelled'
                        );
                        const bookedCnt = dayBookings.filter((b) => b.status === 'booked').length;
                        const attendedCnt = dayBookings.filter((b) => b.status === 'attended').length;

                        return (
                          <div
                            key={gymClass.id}
                            className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-extrabold text-white">
                                  {gymClass.title}
                                </p>
                                <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                                  {formatTime12Ar(gymClass.startTime)} — {formatTime12Ar(gymClass.endTime)} ·{' '}
                                  {gymClass.room} · {gymClass.sportName}
                                </p>
                              </div>
                              <span
                                className={`text-[11px] font-bold ${
                                  item.deliveredRecord
                                    ? item.deliveredRecord.status === 'voided'
                                      ? 'text-red-400'
                                      : 'text-emerald-400'
                                    : item.canConfirm
                                      ? 'text-[#C9A84C]'
                                      : 'text-zinc-400'
                                }`}
                              >
                                {item.statusLabelAr}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-900 pt-3">
                              <span className="text-xs text-zinc-400 tabular-nums">
                                الحجوزات: <strong className="text-white">{bookedCnt + attendedCnt}</strong> /{' '}
                                {gymClass.capacity} · حضر فعلياً:{' '}
                                <strong className="text-emerald-400">{attendedCnt}</strong>
                              </span>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRosterModalTarget({
                                      gymClass,
                                      sessionDate: item.sessionDate,
                                    })
                                  }
                                  className="min-h-[36px] px-3 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] cursor-pointer whitespace-nowrap"
                                >
                                  تحضير المشتركين
                                </button>
                                {item.canConfirm && (
                                  <button
                                    type="button"
                                    disabled={confirmingClassId === gymClass.id}
                                    onClick={() => void handleConfirmDeliveredClass(item)}
                                    className="min-h-[36px] px-3 rounded-lg bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                                  >
                                    {confirmingClassId === gymClass.id ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    )}
                                    <span>توثيق الحصة للرواتب</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Quick Actions + Live Crowd */}
                <div className="lg:col-span-5 space-y-4">
                  <GymCrowdCard currentUser={userProfile} />

                  <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3">
                    <h2 className="text-sm font-extrabold text-white">إجراءات سريعة</h2>
                    <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveTab('trainees')}
                        className="min-h-[44px] px-3 rounded-xl border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Users className="w-4 h-4 text-[#C9A84C] shrink-0" />
                        <span className="truncate">متابعة متدربيّ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('templates')}
                        className="min-h-[44px] px-3 rounded-xl border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <BookTemplate className="w-4 h-4 text-[#C9A84C] shrink-0" />
                        <span className="truncate">قوالب التمرين</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('messages')}
                        className="min-h-[44px] px-3 rounded-xl border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <MessageSquarePlus className="w-4 h-4 text-[#C9A84C] shrink-0" />
                        <span className="truncate">مراسلة المتدربين</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('earnings')}
                        className="min-h-[44px] px-3 rounded-xl border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Banknote className="w-4 h-4 text-[#C9A84C] shrink-0" />
                        <span className="truncate">كشف مستحقاتي</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: MY ASSIGNED TRAINEES */}
          {activeTab === 'trainees' && snapshot && (
            <div className="space-y-4">
              {/* Filter Bar */}
              <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-zinc-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={traineeSearch}
                    onChange={(e) => setTraineeSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو الهاتف أو الهدف التدريبي..."
                    className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-black pr-9 pl-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'الكل' },
                      { id: 'active', label: 'سارٍ' },
                      { id: 'expiring', label: 'ينتهي قريباً' },
                      { id: 'attention', label: 'منتهٍ / متوقف' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTraineeFilter(f.id)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-bold cursor-pointer ${
                        traineeFilter === f.id
                          ? 'bg-[#C9A84C] text-black'
                          : 'border border-zinc-800 bg-black text-zinc-300 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTrainees.length === 0 ? (
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
                  <Users className="w-8 h-8 text-zinc-700 mx-auto" />
                  <p className="text-sm font-bold text-white">لا يوجد متدربون مطابقون</p>
                  <p className="text-xs text-zinc-400">
                    يظهر هنا المتدربون المعيّنون لك فقط من قِبل الإدارة أو الاستقبال.
                  </p>
                </div>
              ) : (
                <>
                  {/* Mobile & Tablet Cards (< lg) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 lg:hidden">
                    {filteredTrainees.map((member) => {
                      const plan = planByMemberId.get(member.id) ?? null;
                      const doneToday = plan
                        ? (snapshot.todayPlanCompletions[plan.id] ?? []).length
                        : 0;
                      const totalEx = plan?.exercises.length ?? 0;

                      return (
                        <div
                          key={member.id}
                          className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="text-sm font-extrabold text-white truncate">
                                {member.fullName}
                              </h3>
                              <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
                                {member.phone} · {member.goal || 'هدف عام'}
                              </p>
                            </div>
                            <span
                              className={`text-xs font-bold shrink-0 ${getSubscriptionStatusColor(
                                member.subscriptionStatus
                              )}`}
                            >
                              {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 rounded-lg border border-zinc-900 bg-black p-3 text-xs tabular-nums">
                            <div>
                              <span className="text-[11px] text-zinc-500 block">انتهاء الاشتراك</span>
                              <span className="font-semibold text-white">
                                {member.subscriptionEndDate || '—'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[11px] text-zinc-500 block">آخر حضور</span>
                              <span className="font-semibold text-white">
                                {member.lastAttendanceAt
                                  ? member.lastAttendanceAt.slice(0, 10)
                                  : 'لم يسجل بعد'}
                              </span>
                            </div>
                            <div>
                              <span className="text-[11px] text-zinc-500 block">الوزن الحالي / الهدف</span>
                              <span className="font-semibold text-zinc-200">
                                {member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
                                {member.goalWeightKg && member.goalWeightKg > 0
                                  ? ` → ${member.goalWeightKg}`
                                  : ''}
                              </span>
                            </div>
                            <div>
                              <span className="text-[11px] text-zinc-500 block">خطة التمرين</span>
                              <span className="font-semibold text-[#C9A84C] truncate block">
                                {plan
                                  ? totalEx > 0
                                    ? `${doneToday}/${totalEx} اليوم`
                                    : plan.title
                                  : 'غير معيّنة'}
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setPlanModalState({ member, plan })}
                              className="min-h-[38px] px-2.5 rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-xs font-bold text-[#C9A84C] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <ClipboardList className="w-3.5 h-3.5" />
                              <span>{plan ? 'تعديل الخطة' : 'إضافة خطة'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setProgressMember(member)}
                              className="min-h-[38px] px-2.5 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Ruler className="w-3.5 h-3.5" />
                              <span>قياس وتقدم</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openDirectMessageToTrainee(member)}
                              className="min-h-[38px] px-2.5 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-200 hover:border-[#C9A84C] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <MessageSquarePlus className="w-3.5 h-3.5" />
                              <span>رسالة</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setProfileMemberId(member.id)}
                              className="min-h-[38px] px-2.5 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white cursor-pointer"
                            >
                              الملف الكامل
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table (lg+) */}
                  <div className="hidden lg:block rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="border-b border-zinc-900 bg-black text-zinc-400">
                          <tr>
                            <th className="px-4 py-3.5 font-bold">المتدرب</th>
                            <th className="px-4 py-3.5 font-bold">حالة الاشتراك</th>
                            <th className="px-4 py-3.5 font-bold">آخر زيارة</th>
                            <th className="px-4 py-3.5 font-bold">التقدم والوزن</th>
                            <th className="px-4 py-3.5 font-bold">الخطة وإنجاز اليوم</th>
                            <th className="px-4 py-3.5 font-bold">الإجراءات</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-900">
                          {filteredTrainees.map((member) => {
                            const plan = planByMemberId.get(member.id) ?? null;
                            const doneToday = plan
                              ? (snapshot.todayPlanCompletions[plan.id] ?? []).length
                              : 0;
                            const totalEx = plan?.exercises.length ?? 0;

                            return (
                              <tr key={member.id} className="hover:bg-black/60">
                                <td className="px-4 py-3.5">
                                  <button
                                    type="button"
                                    onClick={() => setProfileMemberId(member.id)}
                                    className="font-extrabold text-white hover:text-[#C9A84C] cursor-pointer text-right block"
                                  >
                                    {member.fullName}
                                  </button>
                                  <span className="text-[11px] text-zinc-400 tabular-nums">
                                    {member.phone} {member.goal ? `· ${member.goal}` : ''}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 tabular-nums">
                                  <span
                                    className={`font-bold block ${getSubscriptionStatusColor(
                                      member.subscriptionStatus
                                    )}`}
                                  >
                                    {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                                  </span>
                                  <span className="text-[11px] text-zinc-400">
                                    {member.subscriptionEndDate
                                      ? `حتى ${member.subscriptionEndDate}`
                                      : '—'}
                                    {member.remainingSessions > 0
                                      ? ` · ${member.remainingSessions} حصة`
                                      : ''}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 tabular-nums text-zinc-200">
                                  <span className="block">
                                    {member.lastAttendanceAt
                                      ? member.lastAttendanceAt.slice(0, 10)
                                      : 'لم يحضر بعد'}
                                  </span>
                                  <span className="text-[11px] text-zinc-500">
                                    إجمالي الزيارات: {member.attendanceCount}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 tabular-nums">
                                  <span className="font-semibold text-white block">
                                    {member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
                                    {member.goalWeightKg && member.goalWeightKg > 0
                                      ? ` / هدف ${member.goalWeightKg}`
                                      : ''}
                                  </span>
                                  <span className="text-[11px] text-zinc-400">
                                    {member.latestBodyFatPct > 0
                                      ? `دهون ${member.latestBodyFatPct}%`
                                      : 'سجل قياساً للمتابعة'}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5">
                                  {plan ? (
                                    <div className="space-y-1 max-w-[200px]">
                                      <p className="font-bold text-white truncate">{plan.title}</p>
                                      {totalEx > 0 && (
                                        <p className="text-[11px] text-emerald-400 tabular-nums">
                                          أتم اليوم {doneToday} / {totalEx} تمرين
                                        </p>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-zinc-500">بدون خطة بعد</span>
                                  )}
                                </td>
                                <td className="px-4 py-3.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setPlanModalState({ member, plan })}
                                      className="min-h-[34px] px-2.5 rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-[11px] font-bold text-[#C9A84C] hover:bg-[#C9A84C]/25 cursor-pointer whitespace-nowrap"
                                    >
                                      {plan ? 'الخطة' : '+ خطة'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setProgressMember(member)}
                                      className="min-h-[34px] px-2.5 rounded-lg border border-zinc-800 text-[11px] font-bold text-zinc-200 hover:border-[#C9A84C] cursor-pointer whitespace-nowrap"
                                    >
                                      قياس وملاحظات
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openDirectMessageToTrainee(member)}
                                      className="min-h-[34px] px-2.5 rounded-lg border border-zinc-800 text-[11px] font-bold text-zinc-200 hover:border-[#C9A84C] cursor-pointer whitespace-nowrap"
                                    >
                                      رسالة
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setProfileMemberId(member.id)}
                                      className="min-h-[34px] px-2.5 rounded-lg border border-zinc-800 text-[11px] font-semibold text-zinc-400 hover:text-white cursor-pointer whitespace-nowrap"
                                    >
                                      الملف
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: TEMPLATES & WORKOUT PLANS */}
          {activeTab === 'templates' && snapshot && (
            <CoachTemplatesTab
              coach={userProfile}
              templates={snapshot.templates}
              assignedMembers={snapshot.assignedMembers}
              workoutPlans={snapshot.workoutPlans}
              todayPlanCompletions={snapshot.todayPlanCompletions}
              onRefresh={loadData}
              onEditMemberPlan={(member, existingPlan) =>
                setPlanModalState({ member, plan: existingPlan })
              }
              onFeedback={(msg) => {
                setError(null);
                setFeedback(msg);
              }}
              onError={(msg) => {
                setFeedback(null);
                setError(msg);
              }}
            />
          )}

          {/* TAB 4: MY CLASSES THIS WEEK */}
          {activeTab === 'classes' && snapshot && (
            <div className="space-y-4">
              <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-[#C9A84C]" />
                    <span>جدول حصصي هذا الأسبوع (السبت — الجمعة)</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    اضغط على أي حصة لفتح قائمة المشتركين وتسجيل الحضور الفعلي أو التغيب (No-Show).
                  </p>
                </div>
                <span className="text-xs text-[#C9A84C] font-bold tabular-nums">
                  {snapshot.weekDays[0]?.dateKey} ← {snapshot.weekDays[6]?.dateKey}
                </span>
              </div>

              {snapshot.weekClasses.filter((c) => c.active).length === 0 ? (
                <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
                  <CalendarDays className="w-8 h-8 text-zinc-700 mx-auto" />
                  <p className="text-sm font-bold text-white">لا توجد حصص مسندة إليك حالياً</p>
                  <p className="text-xs text-zinc-400">
                    ستظهر الحصص فور إسنادها لك في الجدول الأسبوعي من الإدارة.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {snapshot.weekDays.map((day) => {
                    const dayClasses = snapshot.weekClasses.filter(
                      (c) => c.active && c.dayOfWeek === day.dayOfWeek
                    );
                    if (dayClasses.length === 0) return null;

                    return (
                      <div
                        key={day.dateKey}
                        className={`rounded-xl border p-4 space-y-3 ${
                          day.isToday
                            ? 'border-[#C9A84C]/50 bg-[#0b0b0d]'
                            : 'border-zinc-900 bg-[#0b0b0d]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                            <span>{WEEKDAY_LABEL_MAP[day.dayOfWeek]}</span>
                            <span className="text-xs font-normal text-zinc-400 tabular-nums">
                              ({day.dateKey})
                            </span>
                          </h3>
                          {day.isToday && (
                            <span className="text-xs font-extrabold text-[#C9A84C]">اليوم</span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {dayClasses.map((gymClass) => {
                            const sessionBookings = snapshot.weekBookings.filter(
                              (b) =>
                                b.classId === gymClass.id &&
                                b.sessionDate === day.dateKey &&
                                b.status !== 'cancelled'
                            );
                            const pendingRollCall = sessionBookings.filter(
                              (b) => b.status === 'booked'
                            ).length;
                            const attendedCnt = sessionBookings.filter(
                              (b) => b.status === 'attended'
                            ).length;
                            const noShowCnt = sessionBookings.filter(
                              (b) => b.status === 'no_show'
                            ).length;
                            const waitlistCnt = sessionBookings.filter(
                              (b) => b.status === 'waitlisted'
                            ).length;
                            const todayFeedItem =
                              day.dateKey === todayKey ? todayFeedMap.get(gymClass.id) : undefined;

                            return (
                              <div
                                key={`${gymClass.id}_${day.dateKey}`}
                                className="rounded-xl border border-zinc-900 bg-black p-4 space-y-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="text-sm font-extrabold text-white">
                                      {gymClass.title}
                                    </p>
                                    <p className="text-xs text-zinc-400 mt-0.5 tabular-nums flex items-center gap-1.5">
                                      <Clock className="w-3.5 h-3.5 text-[#C9A84C]" />
                                      <span>
                                        {formatTime12Ar(gymClass.startTime)} —{' '}
                                        {formatTime12Ar(gymClass.endTime)} · {gymClass.room}
                                      </span>
                                    </p>
                                  </div>
                                  <span className="text-xs font-bold text-[#C9A84C] tabular-nums">
                                    {gymClass.sportName}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-300 tabular-nums border-t border-zinc-900 pt-2.5">
                                  <span>بانتظار التحضير: {pendingRollCall}</span>
                                  <span className="text-emerald-400 font-bold">
                                    حضر: {attendedCnt}
                                  </span>
                                  <span className="text-red-400">تغيب: {noShowCnt}</span>
                                  {waitlistCnt > 0 && (
                                    <span className="text-[#C9A84C]">انتظار: {waitlistCnt}</span>
                                  )}
                                  <span className="text-zinc-500">السعة: {gymClass.capacity}</span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRosterModalTarget({
                                        gymClass,
                                        sessionDate: day.dateKey,
                                      })
                                    }
                                    className="min-h-[38px] px-3.5 rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/25 cursor-pointer whitespace-nowrap"
                                  >
                                    قائمة الحضور والتحضير ({pendingRollCall + attendedCnt + noShowCnt})
                                  </button>

                                  {todayFeedItem?.canConfirm && (
                                    <button
                                      type="button"
                                      disabled={confirmingClassId === gymClass.id}
                                      onClick={() => void handleConfirmDeliveredClass(todayFeedItem)}
                                      className="min-h-[38px] px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      {confirmingClassId === gymClass.id
                                        ? 'جارٍ التوثيق...'
                                        : 'اعتماد الحصة للرواتب'}
                                    </button>
                                  )}
                                  {todayFeedItem?.deliveredRecord && (
                                    <span className="text-[11px] font-bold text-emerald-400">
                                      {todayFeedItem.statusLabelAr}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: SEND IN-APP MESSAGES TO ASSIGNED TRAINEES */}
          {activeTab === 'messages' && snapshot && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={handleSendMessage}
                className="lg:col-span-8 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-5"
              >
                <div>
                  <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                    <MessageSquarePlus className="w-4 h-4 text-[#C9A84C]" />
                    <span>إرسال رسالة / إشعار داخلي للمتدربين</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    تصلك الرسالة فوراً لحسابات المتدربين المعينين لك فقط داخل مركز الإشعارات.
                  </p>
                </div>

                {/* Target Mode Toggle */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMessageMode('selected')}
                    className={`min-h-[44px] px-4 rounded-xl border text-xs font-bold text-right transition cursor-pointer ${
                      messageMode === 'selected'
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                        : 'border-zinc-800 bg-black text-zinc-300'
                    }`}
                  >
                    إرسال لمتدرب محدد (أو مجموعة مختارة)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMessageMode('all_assigned')}
                    className={`min-h-[44px] px-4 rounded-xl border text-xs font-bold text-right transition cursor-pointer ${
                      messageMode === 'all_assigned'
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                        : 'border-zinc-800 bg-black text-zinc-300'
                    }`}
                  >
                    إشعار جماعي لجميع متدربيّ ({stats.totalAssigned})
                  </button>
                </div>

                {/* Recipient Selection */}
                {messageMode === 'selected' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-zinc-300">
                        اختر المستلمين ({selectedRecipientUids.length})
                      </label>
                      {selectedRecipientUids.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedRecipientUids([])}
                          className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                        >
                          مسح التحديد
                        </button>
                      )}
                    </div>
                    {snapshot.assignedMembers.filter((m) => m.active).length === 0 ? (
                      <p className="text-xs text-zinc-500 rounded-lg border border-zinc-900 bg-black p-3">
                        لا يوجد متدربون نشطون معيّنون لك حالياً.
                      </p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto rounded-xl border border-zinc-900 bg-black divide-y divide-zinc-900">
                        {snapshot.assignedMembers
                          .filter((m) => m.active)
                          .map((m) => {
                            const checked = selectedRecipientUids.includes(m.id);
                            return (
                              <label
                                key={m.id}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-zinc-900/50"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleRecipientUid(m.id)}
                                    className="h-4 w-4 accent-[#C9A84C] shrink-0"
                                  />
                                  <span className="text-xs font-bold text-white truncate">
                                    {m.fullName}
                                  </span>
                                </div>
                                <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                                  {m.phone}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    عنوان الرسالة <span className="text-[#A52A2A]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={NOTIFICATION_VALIDATION_LIMITS.titleMin}
                    maxLength={NOTIFICATION_VALIDATION_LIMITS.titleMax}
                    value={messageTitle}
                    onChange={(e) => setMessageTitle(e.target.value)}
                    placeholder="مثال: توجيه هام حول تمرين اليوم"
                    className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-black px-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-300">
                    نص الرسالة <span className="text-[#A52A2A]">*</span>
                  </label>
                  <textarea
                    rows={4}
                    required
                    minLength={NOTIFICATION_VALIDATION_LIMITS.bodyMin}
                    maxLength={NOTIFICATION_VALIDATION_LIMITS.bodyMax}
                    value={messageBody}
                    onChange={(e) => setMessageBody(e.target.value)}
                    placeholder="اكتب رسالتك أو نصيحتك التدريبية هنا..."
                    className="w-full rounded-xl border border-zinc-800 bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-900 pt-4">
                  <p className="text-[11px] text-zinc-500 inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#C9A84C] shrink-0" />
                    <span>تُقرأ الرسائل حصرياً من قِبل المتدرب المستلم.</span>
                  </p>
                  <button
                    type="submit"
                    disabled={sendingMsg || stats.totalAssigned === 0}
                    className="min-h-[44px] px-5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8b95c] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    {sendingMsg ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>
                      {messageMode === 'all_assigned'
                        ? `إرسال للجميع (${stats.totalAssigned})`
                        : `إرسال (${selectedRecipientUids.length})`}
                    </span>
                  </button>
                </div>
              </form>

              {/* Quick Message Presets */}
              <div className="lg:col-span-4 rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-3 self-start">
                <h3 className="text-xs font-extrabold text-[#C9A84C]">قوالب رسائل جاهزة</h3>
                <p className="text-[11px] text-zinc-400">
                  اختر نموذجاً لتعبئة عنوان ونص الرسالة بسرعة ثم عدّله حسب رغبتك.
                </p>
                <div className="space-y-2.5">
                  {MESSAGE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setMessageTitle(preset.title);
                        setMessageBody(preset.body);
                      }}
                      className="w-full text-right rounded-xl border border-zinc-900 bg-black p-3 hover:border-[#C9A84C]/50 transition space-y-1 cursor-pointer"
                    >
                      <p className="text-xs font-bold text-white">{preset.label}</p>
                      <p className="text-[11px] text-zinc-400 line-clamp-2">{preset.body}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: OWN MONTHLY EARNINGS STATEMENT (Phase 3 Reused) */}
          {activeTab === 'earnings' && (
            <CoachEarningsView currentUser={userProfile} settings={settings} />
          )}
        </>
      )}

      {/* Workout Plan Modal (with reusable templates!) */}
      <WorkoutPlanModal
        open={Boolean(planModalState)}
        actor={userProfile}
        member={planModalState?.member ?? null}
        existingPlan={planModalState?.plan ?? null}
        templates={snapshot?.templates}
        onClose={() => setPlanModalState(null)}
        onSaved={(msg) => {
          setFeedback(msg);
          void loadData();
        }}
      />

      {/* Coach Measurements + Notes Modal */}
      <CoachProgressModal
        open={Boolean(progressMember)}
        coach={userProfile}
        member={progressMember}
        onClose={() => setProgressMember(null)}
        onSaved={(msg) => {
          setFeedback(msg);
          void loadData();
        }}
      />

      {/* Class Roster & Attendance/No-Show Modal */}
      {rosterModalTarget && (
        <ClassBookingsModal
          currentUser={userProfile}
          gymClass={rosterModalTarget.gymClass}
          sessionDate={rosterModalTarget.sessionDate}
          cancelHoursCutoff={cancelHoursCutoff}
          onClose={() => setRosterModalTarget(null)}
          onChanged={() => void loadData()}
        />
      )}
    </div>
  );
};
