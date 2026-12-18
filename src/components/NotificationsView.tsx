import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  archiveAnnouncement,
  createAnnouncement,
  listAlertCandidateMembers,
  listAnnouncementsForViewer,
  listMyNotifications,
  markAllMyNotificationsRead,
  markNotificationRead,
  sendMemberAlertNotifications,
  type AlertCandidateMember,
} from '../services/notificationsService';
import { listSportsForSelection } from '../services/sportsService';
import { ROLE_LABELS_AR, type UserAccount, type UserRole } from '../types/auth';
import {
  ANNOUNCEMENT_AUDIENCE_LABELS_AR,
  ANNOUNCEMENT_VALIDATION_LIMITS,
  NOTIFICATION_TYPE_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type AnnouncementAudienceType,
  type AnnouncementRecord,
  type NotificationRecord,
  type NotificationType,
  type SportActivity,
} from '../types/gym';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import type { Phase1Tab } from './RoleOverviewView';

interface NotificationsViewProps {
  currentUser: UserAccount;
  onNavigate: (tab: Phase1Tab) => void;
}

type NotificationsSectionTab = 'inbox' | 'announcements' | 'manage';
type InboxFilter = 'all' | 'unread' | 'points_rewards' | 'coach_message' | 'ops_finance' | 'announcement';
type AlertFilter = 'all' | 'expiring' | 'debt';

function addDaysCairoKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatCairoTimestamp(notif: NotificationRecord): string {
  const d = notif.createdAt?.toDate?.();
  if (!d) return 'الآن';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(d);
  } catch {
    return d.toLocaleString('ar-EG');
  }
}

function getNotifTypeBadgeStyle(type: NotificationType): string {
  switch (type) {
    case 'debt_due':
      return 'bg-[#A52A2A]/25 text-red-200 border-[#A52A2A]/50';
    case 'subscription_expiring':
    case 'voucher_expiring':
      return 'bg-amber-500/15 text-amber-200 border-amber-500/35';
    case 'class_change':
      return 'bg-sky-500/15 text-sky-200 border-sky-500/35';
    case 'coach_message':
    case 'reward_status':
      return 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35';
    case 'announcement':
    case 'points_earned':
    case 'level_up':
      return 'bg-[#C9A84C]/20 text-[#C9A84C] border-[#C9A84C]/40';
    default:
      return 'bg-zinc-800 text-zinc-200 border-zinc-700';
  }
}

function isValidTargetTab(tab: string): tab is Phase1Tab {
  return [
    'overview',
    'attendance',
    'members',
    'subscriptions',
    'schedule',
    'coaches',
    'finance',
    'earnings',
    'reports',
    'exercises',
    'community',
    'rewards',
    'joinRequests',
    'sports',
    'plans',
    'users',
    'audit',
    'settings',
    'profile',
    'notifications',
  ].includes(tab);
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  currentUser,
  onNavigate,
}) => {
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const todayKey = getCairoTodayKey();

  const [activeTab, setActiveTab] = useState<NotificationsSectionTab>('inbox');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [sports, setSports] = useState<SportActivity[]>([]);
  const [alertCandidates, setAlertCandidates] = useState<AlertCandidateMember[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Inbox filters & states
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('all');
  const [markingAll, setMarkingAll] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);

  // Create announcement form state (Admin/Staff)
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annAudience, setAnnAudience] = useState<AnnouncementAudienceType>('all');
  const [annTargetRole, setAnnTargetRole] = useState<'' | UserRole>('trainee');
  const [annTargetSportId, setAnnTargetSportId] = useState('');
  const [annExpiresAt, setAnnExpiresAt] = useState(() => addDaysCairoKey(todayKey, 7));
  const [annPriority, setAnnPriority] = useState<'normal' | 'important'>('normal');
  const [annAlsoNotify, setAnnAlsoNotify] = useState(true);
  const [submittingAnn, setSubmittingAnn] = useState(false);

  // Archive confirmation modal
  const [archiveTarget, setArchiveTarget] = useState<AnnouncementRecord | null>(null);
  const [archiving, setArchiving] = useState(false);

  // Expiring / Debt Alert Dispatcher
  const [alertFilter, setAlertFilter] = useState<AlertFilter>('all');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [alertCustomNote, setAlertCustomNote] = useState('');
  const [sendingAlerts, setSendingAlerts] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inboxList, annList] = await Promise.all([
        listMyNotifications(currentUser, 80),
        listAnnouncementsForViewer(currentUser, {
          includeAllForManagement: isAdminOrStaff,
        }),
      ]);
      setNotifications(inboxList);
      setAnnouncements(annList);

      if (isAdminOrStaff) {
        const [sportsList, candidates] = await Promise.all([
          listSportsForSelection(currentUser).catch(() => [] as SportActivity[]),
          listAlertCandidateMembers(currentUser).catch(() => [] as AlertCandidateMember[]),
        ]);
        setSports(sportsList);
        setAlertCandidates(candidates);
        if (sportsList.length > 0 && !annTargetSportId) {
          setAnnTargetSportId(sportsList[0].id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الإشعارات والإعلانات.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isAdminOrStaff, annTargetSportId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!archiveTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !archiving) setArchiveTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [archiveTarget, archiving]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (inboxFilter === 'unread') return !n.isRead;
      if (inboxFilter === 'points_rewards') {
        return (
          n.type === 'points_earned' ||
          n.type === 'level_up' ||
          n.type === 'reward_status' ||
          n.type === 'voucher_expiring'
        );
      }
      if (inboxFilter === 'coach_message') return n.type === 'coach_message';
      if (inboxFilter === 'ops_finance') {
        return (
          n.type === 'subscription_expiring' ||
          n.type === 'debt_due' ||
          n.type === 'class_change'
        );
      }
      if (inboxFilter === 'announcement') return n.type === 'announcement';
      return true;
    });
  }, [notifications, inboxFilter]);

  const visibleAnnouncementsForViewer = useMemo(() => {
    if (!isAdminOrStaff) return announcements;
    return announcements.filter((a) => a.active && a.expiresAt >= todayKey);
  }, [announcements, isAdminOrStaff, todayKey]);

  const filteredAlertCandidates = useMemo(() => {
    return alertCandidates.filter((c) => {
      if (alertFilter === 'expiring') return c.hasExpiringAlert;
      if (alertFilter === 'debt') return c.hasDebtAlert;
      return true;
    });
  }, [alertCandidates, alertFilter]);

  const handleMarkRead = async (notif: NotificationRecord, navigateAfter = false) => {
    setError(null);
    if (!notif.isRead) {
      setMarkingId(notif.id);
      try {
        await markNotificationRead(currentUser, notif);
        setNotifications((prev) =>
          prev.map((item) => (item.id === notif.id ? { ...item, isRead: true } : item))
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تحديث حالة الإشعار.');
      } finally {
        setMarkingId(null);
      }
    }
    if (navigateAfter && notif.linkTab && notif.linkTab !== 'notifications') {
      if (isValidTargetTab(notif.linkTab)) {
        onNavigate(notif.linkTab);
      }
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await markAllMyNotificationsRead(currentUser, notifications);
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setFeedback(`تم تحديد ${res.updatedCount} إشعاراً كمقروء.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث جميع الإشعارات.');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingAnn) return;
    setSubmittingAnn(true);
    setError(null);
    setFeedback(null);
    try {
      const selectedSport = sports.find((s) => s.id === annTargetSportId);
      const res = await createAnnouncement(currentUser, {
        title: annTitle,
        body: annBody,
        audienceType: annAudience,
        targetRole: annAudience === 'role' ? annTargetRole : '',
        targetSportId: annAudience === 'sport' ? annTargetSportId : '',
        targetSportName: annAudience === 'sport' ? selectedSport?.name || '' : '',
        expiresAt: annExpiresAt,
        priority: annPriority,
        alsoNotifyTargets: annAlsoNotify,
      });
      setAnnTitle('');
      setAnnBody('');
      setFeedback(
        res.notifiedCount > 0
          ? `تم نشر الإعلان وإرسال إشعار داخل التطبيق إلى ${res.notifiedCount} مستخدم.`
          : 'تم نشر الإعلان بنجاح وظهوره الآن للفئة المستهدفة.'
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر نشر الإعلان.');
    } finally {
      setSubmittingAnn(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget || archiving) return;
    setArchiving(true);
    setError(null);
    setFeedback(null);
    try {
      await archiveAnnouncement(currentUser, archiveTarget);
      setFeedback(`تمت أرشفة الإعلان "${archiveTarget.title}" وإيقاف عرضه.`);
      setArchiveTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر أرشفة الإعلان.');
    } finally {
      setArchiving(false);
    }
  };

  const handleSendAlerts = async (
    alertType: 'subscription_expiring' | 'debt_due',
    explicitTargets?: AlertCandidateMember[]
  ) => {
    if (sendingAlerts) return;
    const targets =
      explicitTargets ??
      filteredAlertCandidates.filter((c) => selectedMemberIds.includes(c.member.id));

    const eligible =
      alertType === 'debt_due'
        ? targets.filter((t) => t.member.totalDebtEgp > 0)
        : targets;

    if (eligible.length === 0) {
      setError(
        alertType === 'debt_due'
          ? 'المتدربون المحددون ليس لديهم رصيد مديونية متبقٍ.'
          : 'يرجى تحديد متدرب واحد على الأقل لإرسال التنبيه.'
      );
      return;
    }

    setSendingAlerts(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await sendMemberAlertNotifications(
        currentUser,
        eligible,
        alertType,
        alertCustomNote
      );
      setFeedback(`تم إرسال ${res.sentCount} إشعار تنبيه داخل التطبيق بنجاح.`);
      if (!explicitTargets) {
        setSelectedMemberIds([]);
        setAlertCustomNote('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال التنبيهات.');
    } finally {
      setSendingAlerts(false);
    }
  };

  const toggleSelectCandidate = (id: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allFilteredSelected =
    filteredAlertCandidates.length > 0 &&
    filteredAlertCandidates.every((c) => selectedMemberIds.includes(c.member.id));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0b0b0d] p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#C9A84C]/15 text-[#C9A84C] flex items-center justify-center shrink-0">
            <BellRing className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-black text-white">
              مركز الإشعارات والإعلانات
            </h1>
            <p className="text-xs text-zinc-400">
              إشعاراتك الفورية داخل التطبيق (بدون إرسال Push خارجي مدفوع) وتعميمات إدارة النادي.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={markingAll}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {markingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCheck className="w-3.5 h-3.5" />
              )}
              <span>تحديد الكل كمقروء ({unreadCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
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
        <button
          type="button"
          onClick={() => setActiveTab('inbox')}
          className={`min-h-[42px] px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'inbox'
              ? 'bg-[#C9A84C] text-black'
              : 'border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white'
          }`}
        >
          <Bell className="w-4 h-4 shrink-0" />
          <span>صندوق إشعاراتي</span>
          {unreadCount > 0 && (
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${
                activeTab === 'inbox'
                  ? 'bg-black/20 text-black'
                  : 'bg-[#A52A2A] text-white'
              }`}
            >
              {unreadCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('announcements')}
          className={`min-h-[42px] px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'announcements'
              ? 'bg-[#C9A84C] text-black'
              : 'border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white'
          }`}
        >
          <Megaphone className="w-4 h-4 shrink-0" />
          <span>الإعلانات النشطة ({visibleAnnouncementsForViewer.length})</span>
        </button>

        {isAdminOrStaff && (
          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'manage'
                ? 'bg-[#C9A84C] text-black'
                : 'border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white'
            }`}
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>نشر الإعلانات والتنبيهات</span>
          </button>
        )}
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

      {/* ================= TAB 1: INBOX ================= */}
      {activeTab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `الكل (${notifications.length})` },
                { id: 'unread', label: `غير المقروء (${unreadCount})` },
                { id: 'points_rewards', label: 'النقاط والمكافآت' },
                { id: 'coach_message', label: 'رسائل المدربين' },
                { id: 'ops_finance', label: 'الحصص والاشتراكات' },
                { id: 'announcement', label: 'الإعلانات' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setInboxFilter(opt.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  inboxFilter === opt.id
                    ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                    : 'border-zinc-800 bg-[#0b0b0d] text-zinc-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-24 rounded-xl border border-zinc-900 bg-[#0b0b0d] animate-pulse"
                />
              ))}
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
              <Bell className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-bold text-white">لا توجد إشعارات مطابقة حالياً</p>
              <p className="text-xs text-zinc-400">
                تظهر هنا تنبيهات انتهاء الاشتراك، الأرصدة المستحقة، تعديلات الحصص، ورسائل المدربين.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredNotifications.map((notif) => {
                const isUnread = !notif.isRead;
                const canDeepLink =
                  Boolean(notif.linkTab) &&
                  notif.linkTab !== 'notifications' &&
                  isValidTargetTab(notif.linkTab);

                return (
                  <article
                    key={notif.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isUnread
                        ? 'border-[#C9A84C]/45 bg-[#C9A84C]/5'
                        : 'border-zinc-900 bg-[#0b0b0d]'
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isUnread && (
                            <span
                              aria-label="غير مقروء"
                              className="inline-block w-2 h-2 rounded-full bg-[#C9A84C] shrink-0"
                            />
                          )}
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${getNotifTypeBadgeStyle(
                              notif.type
                            )}`}
                          >
                            {NOTIFICATION_TYPE_LABELS_AR[notif.type]}
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            من: {notif.senderName} ({ROLE_LABELS_AR[notif.senderRole]})
                          </span>
                          <span className="text-[11px] text-zinc-500">
                            · {formatCairoTimestamp(notif)}
                          </span>
                        </div>
                        <h3 className="text-sm font-extrabold text-white">{notif.title}</h3>
                        <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line">
                          {notif.body}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isUnread && (
                          <button
                            type="button"
                            onClick={() => void handleMarkRead(notif, false)}
                            disabled={markingId === notif.id}
                            className="min-h-[36px] px-3 rounded-lg border border-zinc-800 bg-black text-xs font-bold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {markingId === notif.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>تمييز كمقروء</span>
                          </button>
                        )}
                        {canDeepLink && (
                          <button
                            type="button"
                            onClick={() => void handleMarkRead(notif, true)}
                            className="min-h-[36px] px-3 rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-xs font-extrabold text-[#C9A84C] hover:bg-[#C9A84C]/25 cursor-pointer"
                          >
                            عرض القسم ←
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: ANNOUNCEMENTS FEED ================= */}
      {activeTab === 'announcements' && (
        <div className="space-y-4">
          {visibleAnnouncementsForViewer.length === 0 ? (
            <div className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-8 text-center space-y-2">
              <Megaphone className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-bold text-white">لا توجد إعلانات نشطة حالياً</p>
              <p className="text-xs text-zinc-400">
                تظهر هنا الإعلانات السارية الموجّهة للجميع أو لدورك الوظيفي أو نشاطك الرياضي.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleAnnouncementsForViewer.map((ann) => {
                const isImportant = ann.priority === 'important';
                const audienceLabel =
                  ann.audienceType === 'all'
                    ? 'موجّه للجميع'
                    : ann.audienceType === 'role' && ann.targetRole
                      ? `موجّه لـ: ${ROLE_LABELS_AR[ann.targetRole]}`
                      : `موجّه لنشاط: ${ann.targetSportName || ann.targetSportId}`;

                return (
                  <article
                    key={ann.id}
                    className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
                      isImportant
                        ? 'border-[#A52A2A]/60 bg-[#A52A2A]/10'
                        : 'border-[#C9A84C]/25 bg-[#0b0b0d]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-extrabold ${
                          isImportant
                            ? 'bg-[#A52A2A]/35 text-red-200'
                            : 'bg-[#C9A84C]/15 text-[#C9A84C]'
                        }`}
                      >
                        {isImportant && <Sparkles className="h-3.5 w-3.5" />}
                        {isImportant ? 'إعلان هام' : 'إعلان عام'}
                      </span>
                      <span className="text-[11px] text-zinc-400">{audienceLabel}</span>
                    </div>
                    <h3 className="text-base font-extrabold text-white">{ann.title}</h3>
                    <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed whitespace-pre-line">
                      {ann.body}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-[11px] text-zinc-400">
                      <span>بواسطة: {ann.createdByName}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        ساري حتى{' '}
                        <span className="font-mono-num text-zinc-200" dir="ltr">
                          {ann.expiresAt}
                        </span>
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 3: ADMIN / STAFF MANAGEMENT ================= */}
      {activeTab === 'manage' && isAdminOrStaff && (
        <div className="space-y-6">
          {/* 1. Create Targeted Announcement Form */}
          <form
            onSubmit={(e) => void handleCreateAnnouncement(e)}
            className="rounded-2xl border border-[#C9A84C]/30 bg-[#0b0b0d] p-4 sm:p-6 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#C9A84C]" />
                <span>إنشاء إعلان موجّه جديد</span>
              </h2>
              <p className="text-xs text-zinc-400">
                يظهر الإعلان في الصفحة الرئيسية للفئة المستهدفة حتى تاريخ الانتهاء، ويمكن إرسال إشعار فوري مع النشر.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <label htmlFor="ann-title" className="block text-xs font-bold text-zinc-300">
                  عنوان الإعلان
                </label>
                <input
                  id="ann-title"
                  type="text"
                  required
                  minLength={ANNOUNCEMENT_VALIDATION_LIMITS.titleMin}
                  maxLength={ANNOUNCEMENT_VALIDATION_LIMITS.titleMax}
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="مثال: تعديل مواعيد الإجازة الرسمية أو بطولة الشهر"
                  className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ann-priority" className="block text-xs font-bold text-zinc-300">
                  الأهمية
                </label>
                <select
                  id="ann-priority"
                  value={annPriority}
                  onChange={(e) =>
                    setAnnPriority(e.target.value === 'important' ? 'important' : 'normal')
                  }
                  className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="normal">عادي (ذهبي)</option>
                  <option value="important">هام وعاجل (أحمر)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ann-expires" className="block text-xs font-bold text-zinc-300">
                  تاريخ انتهاء العرض
                </label>
                <input
                  id="ann-expires"
                  type="date"
                  required
                  min={todayKey}
                  value={annExpiresAt}
                  onChange={(e) => setAnnExpiresAt(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white font-mono-num focus:border-[#C9A84C] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="ann-audience" className="block text-xs font-bold text-zinc-300">
                  الجمهور المستهدف
                </label>
                <select
                  id="ann-audience"
                  value={annAudience}
                  onChange={(e) => setAnnAudience(e.target.value as AnnouncementAudienceType)}
                  className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  <option value="all">جميع أعضاء وموظفي النادي</option>
                  <option value="role">فئة محددة حسب الدور الوظيفي</option>
                  <option value="sport">المشتركون في نشاط رياضي محدد</option>
                </select>
              </div>

              {annAudience === 'role' && (
                <div className="space-y-1.5">
                  <label htmlFor="ann-role" className="block text-xs font-bold text-zinc-300">
                    اختر الدور الوظيفي
                  </label>
                  <select
                    id="ann-role"
                    value={annTargetRole}
                    onChange={(e) => setAnnTargetRole(e.target.value as UserRole)}
                    className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    <option value="trainee">المتدربون (Trainees)</option>
                    <option value="coach">المدربون (Coaches)</option>
                    <option value="staff">موظفو الاستقبال (Staff)</option>
                    {currentUser.role === 'admin' && (
                      <option value="admin">المديرون (Admins)</option>
                    )}
                  </select>
                </div>
              )}

              {annAudience === 'sport' && (
                <div className="space-y-1.5">
                  <label htmlFor="ann-sport" className="block text-xs font-bold text-zinc-300">
                    اختر النشاط الرياضي
                  </label>
                  <select
                    id="ann-sport"
                    value={annTargetSportId}
                    onChange={(e) => setAnnTargetSportId(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  >
                    {sports.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ann-body" className="block text-xs font-bold text-zinc-300">
                نص الإعلان
              </label>
              <textarea
                id="ann-body"
                required
                rows={3}
                minLength={ANNOUNCEMENT_VALIDATION_LIMITS.bodyMin}
                maxLength={ANNOUNCEMENT_VALIDATION_LIMITS.bodyMax}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="اكتب تفاصيل الإعلان كاملة بوضوح..."
                className="w-full rounded-xl border border-zinc-800 bg-black p-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={annAlsoNotify}
                  onChange={(e) => setAnnAlsoNotify(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-700 accent-[#C9A84C]"
                />
                <span>إرسال إشعار فوري داخل التطبيق إلى صندوق المستهدفين أيضاً</span>
              </label>

              <button
                type="submit"
                disabled={submittingAnn}
                className="min-h-[42px] px-5 rounded-xl bg-[#C9A84C] text-black text-xs font-extrabold hover:bg-[#d8ba63] disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {submittingAnn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>نشر الإعلان</span>
              </button>
            </div>
          </form>

          {/* 2. Expiring Subscriptions & Debt Alerts Dispatcher */}
          <section className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#C9A84C]" />
                  <span>إرسال تنبيهات انتهاء الاشتراك والمديونية</span>
                </h2>
                <p className="text-xs text-zinc-400">
                  تنبيه الأعضاء الذين أوشك اشتراكهم على الانتهاء أو لديهم رصيد/أقساط مستحقة داخل التطبيق.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `الكل (${alertCandidates.length})` },
                    { id: 'expiring', label: 'قرب الانتهاء / منتهٍ' },
                    { id: 'debt', label: 'رصيد مستحق' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setAlertFilter(f.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                      alertFilter === f.id
                        ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                        : 'border-zinc-800 bg-black text-zinc-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredAlertCandidates.length === 0 ? (
              <div className="rounded-xl border border-zinc-900 bg-black/50 p-6 text-center text-xs text-zinc-400">
                لا يوجد متدربون ضمن قائمة التنبيهات المحددة حالياً.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-end">
                  <div className="lg:col-span-1 space-y-1">
                    <label htmlFor="alert-note" className="block text-[11px] font-bold text-zinc-400">
                      ملاحظة إضافية مع التنبيه (اختياري)
                    </label>
                    <input
                      id="alert-note"
                      type="text"
                      maxLength={200}
                      value={alertCustomNote}
                      onChange={(e) => setAlertCustomNote(e.target.value)}
                      placeholder="مثال: خصم 10% عند التجديد قبل نهاية الأسبوع"
                      className="w-full min-h-[38px] rounded-xl border border-zinc-800 bg-black px-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>
                  <div className="lg:col-span-2 flex flex-wrap items-center gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMemberIds(
                          allFilteredSelected ? [] : filteredAlertCandidates.map((c) => c.member.id)
                        )
                      }
                      className="min-h-[38px] px-3 rounded-xl border border-zinc-800 bg-black text-xs font-bold text-zinc-300 hover:text-white cursor-pointer"
                    >
                      {allFilteredSelected ? 'إلغاء التحديد' : `تحديد الكل (${filteredAlertCandidates.length})`}
                    </button>
                    <button
                      type="button"
                      disabled={sendingAlerts || selectedMemberIds.length === 0}
                      onClick={() => void handleSendAlerts('subscription_expiring')}
                      className="min-h-[38px] px-3.5 rounded-xl bg-amber-500/20 border border-amber-500/45 text-xs font-extrabold text-amber-200 hover:bg-amber-500/30 disabled:opacity-45 cursor-pointer"
                    >
                      إرسال تنبيه اشتراك ({selectedMemberIds.length})
                    </button>
                    <button
                      type="button"
                      disabled={sendingAlerts || selectedMemberIds.length === 0}
                      onClick={() => void handleSendAlerts('debt_due')}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#A52A2A]/25 border border-[#A52A2A]/55 text-xs font-extrabold text-red-200 hover:bg-[#A52A2A]/40 disabled:opacity-45 cursor-pointer"
                    >
                      إرسال تذكير مديونية ({selectedMemberIds.length})
                    </button>
                  </div>
                </div>

                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {filteredAlertCandidates.map((item) => {
                    const checked = selectedMemberIds.includes(item.member.id);
                    return (
                      <div
                        key={item.member.id}
                        className="rounded-xl border border-zinc-900 bg-black/60 p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectCandidate(item.member.id)}
                            className="mt-1 h-4 w-4 rounded border-zinc-700 accent-[#C9A84C] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-bold text-white truncate">
                              {item.member.fullName}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                              <span>
                                الحالة: {SUBSCRIPTION_STATUS_LABELS_AR[item.liveStatus]} (ينتهي{' '}
                                <span className="font-mono-num" dir="ltr">
                                  {item.member.subscriptionEndDate || '—'}
                                </span>
                                )
                              </span>
                              {item.member.totalDebtEgp > 0 && (
                                <span className="text-[#e05252] font-bold">
                                  متبقي: {formatEGP(item.member.totalDebtEgp)}
                                </span>
                              )}
                            </div>
                          </div>
                        </label>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {item.hasExpiringAlert && (
                            <button
                              type="button"
                              disabled={sendingAlerts}
                              onClick={() =>
                                void handleSendAlerts('subscription_expiring', [item])
                              }
                              className="min-h-[32px] px-2.5 rounded-lg border border-amber-500/35 text-[11px] font-bold text-amber-200 hover:bg-amber-500/15 cursor-pointer"
                            >
                              تنبيه انتهاء
                            </button>
                          )}
                          {item.hasDebtAlert && (
                            <button
                              type="button"
                              disabled={sendingAlerts}
                              onClick={() => void handleSendAlerts('debt_due', [item])}
                              className="min-h-[32px] px-2.5 rounded-lg border border-[#A52A2A]/50 text-[11px] font-bold text-red-200 hover:bg-[#A52A2A]/20 cursor-pointer inline-flex items-center gap-1"
                            >
                              <CreditCard className="w-3 h-3" />
                              <span>تذكير مديونية</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {/* 3. Announcements Management List (Cards < lg, Table lg+) */}
          <section className="rounded-2xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#C9A84C]" />
              <span>سجل الإعلانات المنشورة ({announcements.length})</span>
            </h2>

            {announcements.length === 0 ? (
              <p className="text-xs text-zinc-400">لم يتم نشر أي إعلانات بعد.</p>
            ) : (
              <>
                <div className="space-y-3 lg:hidden">
                  {announcements.map((ann) => {
                    const isExpired = ann.expiresAt < todayKey;
                    return (
                      <div
                        key={ann.id}
                        className="rounded-xl border border-zinc-900 bg-black/60 p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-white">{ann.title}</p>
                            <p className="text-[11px] text-zinc-400">
                              {ANNOUNCEMENT_AUDIENCE_LABELS_AR[ann.audienceType]}
                              {ann.targetRole ? ` (${ROLE_LABELS_AR[ann.targetRole]})` : ''}
                              {ann.targetSportName ? ` (${ann.targetSportName})` : ''}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] font-bold ${
                              !ann.active
                                ? 'text-zinc-500'
                                : isExpired
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {!ann.active ? 'مؤرشف' : isExpired ? 'منتهي' : 'نشط'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-300">{ann.body}</p>
                        <div className="flex items-center justify-between pt-1 text-[11px] text-zinc-400">
                          <span>ينتهي: {ann.expiresAt}</span>
                          {ann.active && (
                            <button
                              type="button"
                              onClick={() => setArchiveTarget(ann)}
                              className="min-h-[32px] px-2.5 rounded-lg border border-[#A52A2A]/50 text-red-200 hover:bg-[#A52A2A]/20 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Archive className="w-3 h-3" />
                              <span>أرشفة</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead>
                      <tr className="border-b border-zinc-800 text-zinc-400">
                        <th className="py-2.5 px-3 font-bold">العنوان</th>
                        <th className="py-2.5 px-3 font-bold">الفئة المستهدفة</th>
                        <th className="py-2.5 px-3 font-bold">الأهمية</th>
                        <th className="py-2.5 px-3 font-bold">تاريخ الانتهاء</th>
                        <th className="py-2.5 px-3 font-bold">الحالة</th>
                        <th className="py-2.5 px-3 font-bold">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-900">
                      {announcements.map((ann) => {
                        const isExpired = ann.expiresAt < todayKey;
                        return (
                          <tr key={ann.id} className="hover:bg-white/[0.02]">
                            <td className="py-3 px-3">
                              <p className="font-bold text-white">{ann.title}</p>
                              <p className="text-[11px] text-zinc-400 truncate max-w-md">
                                {ann.body}
                              </p>
                            </td>
                            <td className="py-3 px-3 text-zinc-300">
                              {ANNOUNCEMENT_AUDIENCE_LABELS_AR[ann.audienceType]}
                              {ann.targetRole ? ` (${ROLE_LABELS_AR[ann.targetRole]})` : ''}
                              {ann.targetSportName ? ` (${ann.targetSportName})` : ''}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={
                                  ann.priority === 'important'
                                    ? 'text-[#e05252] font-bold'
                                    : 'text-[#C9A84C] font-bold'
                                }
                              >
                                {ann.priority === 'important' ? 'هام' : 'عادي'}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono-num text-zinc-300" dir="ltr">
                              {ann.expiresAt}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`font-bold ${
                                  !ann.active
                                    ? 'text-zinc-500'
                                    : isExpired
                                      ? 'text-amber-300'
                                      : 'text-emerald-400'
                                }`}
                              >
                                {!ann.active ? 'مؤرشف' : isExpired ? 'منتهي الصلاحية' : 'نشط'}
                              </span>
                            </td>
                            <td className="py-3 px-3">
                              {ann.active ? (
                                <button
                                  type="button"
                                  onClick={() => setArchiveTarget(ann)}
                                  className="min-h-[34px] px-3 rounded-lg border border-[#A52A2A]/50 text-red-200 hover:bg-[#A52A2A]/20 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Archive className="w-3.5 h-3.5" />
                                  <span>أرشفة</span>
                                </button>
                              ) : (
                                <span className="text-zinc-500">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* Archive Announcement Confirmation Modal (Top-scrolling, Escape-dismissible) */}
      {archiveTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-ann-title"
          className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe"
          onClick={(e) => {
            if (e.target === e.currentTarget && !archiving) setArchiveTarget(null);
          }}
        >
          <div className="min-h-full flex items-start justify-center py-8">
            <div className="w-full max-w-md rounded-2xl border border-[#A52A2A]/60 bg-[#0b0b0d] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 id="archive-ann-title" className="text-base font-extrabold text-white">
                  تأكيد أرشفة الإعلان
                </h3>
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => setArchiveTarget(null)}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                هل أنت متأكد من أرشفة الإعلان{' '}
                <strong className="text-white">«{archiveTarget.title}»</strong>؟ سيتوقف ظهوره في
                الشاشات الرئيسية مع الاحتفاظ به في السجل دون حذف نهائي.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => setArchiveTarget(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => void handleConfirmArchive()}
                  className="min-h-[40px] px-4 rounded-xl bg-[#A52A2A] text-white text-xs font-extrabold hover:bg-[#b83232] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {archiving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>تأكيد الأرشفة</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
