import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  commitBatchWithSyncState,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { ROLE_LABELS_AR, type UserAccount, type UserRole } from '../types/auth';
import {
  ANNOUNCEMENT_AUDIENCE_LABELS_AR,
  ANNOUNCEMENT_VALIDATION_LIMITS,
  type AnnouncementAudienceType,
  type AnnouncementRecord,
  type MemberProfile,
  type MemberSubscriptionStatus,
  type NotificationRecord,
} from '../types/gym';
import { buildNotificationDocData } from '../utils/notificationHelpers';
import { formatEGP, getCairoTodayKey } from '../utils/validation';
import { computeSubscriptionStatus } from './subscriptionsService';

export { buildNotificationDocData };

function assertAdminOrStaff(actor: UserAccount): 'admin' | 'staff' {
  if (!actor.active) {
    throw new Error('حسابك غير مفعّل.');
  }
  if (actor.role !== 'admin' && actor.role !== 'staff') {
    throw new Error('هذه العملية متاحة للإدارة أو موظفي الاستقبال فقط.');
  }
  return actor.role;
}

function mapNotificationDoc(snap: DocumentSnapshot): NotificationRecord {
  const data = snap.data() as Omit<NotificationRecord, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

function mapAnnouncementDoc(snap: DocumentSnapshot): AnnouncementRecord {
  const data = snap.data() as Omit<AnnouncementRecord, 'pendingSync'>;
  return {
    ...data,
    id: data.id || snap.id,
    pendingSync: snap.metadata.hasPendingWrites,
  };
}

// ============================================================================
// In-App Notifications Inbox (Strictly recipient-only reads; in-app only)
// ============================================================================

export async function listMyNotifications(
  viewer: UserAccount,
  maxItems = 80
): Promise<NotificationRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'notifications'),
        where('recipientUid', '==', viewer.uid),
        limit(maxItems)
      )
    );
    const items = snap.docs.map(mapNotificationDoc);
    items.sort((a, b) => {
      const aMs = a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export function subscribeMyUnreadNotificationCount(
  viewer: UserAccount,
  onCount: (unreadCount: number) => void
): Unsubscribe {
  const q = query(
    collection(db, 'notifications'),
    where('recipientUid', '==', viewer.uid),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      let unread = 0;
      snap.forEach((docSnap) => {
        if (docSnap.data()?.isRead !== true) {
          unread += 1;
        }
      });
      onCount(unread);
    },
    () => {
      // Keep UI quiet on transient offline/auth transitions
    }
  );
}

export async function markNotificationRead(
  viewer: UserAccount,
  notif: NotificationRecord
): Promise<void> {
  if (notif.recipientUid !== viewer.uid) {
    throw new Error('يمكنك تحديث إشعاراتك الخاصة فقط.');
  }
  if (notif.isRead) return;
  try {
    const now = serverTimestamp();
    await updateDoc(doc(db, 'notifications', notif.id), {
      isRead: true,
      readAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notif.id}`);
  }
}

export async function markAllMyNotificationsRead(
  viewer: UserAccount,
  notifications: NotificationRecord[]
): Promise<{ updatedCount: number; queuedOffline: boolean }> {
  const unread = notifications.filter((n) => !n.isRead && n.recipientUid === viewer.uid);
  if (unread.length === 0) {
    return { updatedCount: 0, queuedOffline: false };
  }

  let queuedOffline = false;
  for (let i = 0; i < unread.length; i += 400) {
    const chunk = unread.slice(i, i + 400);
    const batch = writeBatch(db);
    const now = serverTimestamp();
    chunk.forEach((n) => {
      batch.update(doc(db, 'notifications', n.id), {
        isRead: true,
        readAt: now,
        updatedAt: now,
      });
    });
    const res = await commitBatchWithSyncState(batch, OperationType.UPDATE, 'notifications');
    if (res.queuedOffline) queuedOffline = true;
  }

  return { updatedCount: unread.length, queuedOffline };
}

// ============================================================================
// Targeted Announcements (/announcements)
// ============================================================================

export function doesAnnouncementMatchViewer(
  ann: AnnouncementRecord,
  viewer: UserAccount,
  memberSportIds: string[] = []
): boolean {
  if (ann.audienceType === 'all') return true;
  if (ann.audienceType === 'role') return ann.targetRole === viewer.role;
  if (ann.audienceType === 'sport') {
    if (viewer.role === 'trainee') {
      return memberSportIds.includes(ann.targetSportId);
    }
    return true;
  }
  return false;
}

export async function loadViewerSportIds(viewer: UserAccount): Promise<string[]> {
  if (viewer.role !== 'trainee') return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'members'), where('userUid', '==', viewer.uid), limit(1))
    );
    if (snap.empty) return [];
    const data = snap.docs[0].data() as MemberProfile;
    return Array.isArray(data.sportIds) ? data.sportIds : [];
  } catch {
    return [];
  }
}

export async function listAnnouncementsForViewer(
  viewer: UserAccount,
  options: {
    includeAllForManagement?: boolean;
    memberSportIds?: string[];
  } = {}
): Promise<AnnouncementRecord[]> {
  const isAdminOrStaff = viewer.role === 'admin' || viewer.role === 'staff';
  const includeAll = Boolean(isAdminOrStaff && options.includeAllForManagement);

  const constraints: QueryConstraint[] = [];
  if (!includeAll) {
    // Obey firestore.rules: non-Admin/Staff users may ONLY list active == true announcements
    constraints.push(where('active', '==', true));
  }
  constraints.push(limit(80));

  try {
    const snap = await getDocs(query(collection(db, 'announcements'), ...constraints));
    const todayKey = getCairoTodayKey();
    let items = snap.docs.map(mapAnnouncementDoc);

    if (!includeAll) {
      const sportIds =
        options.memberSportIds ?? (viewer.role === 'trainee' ? await loadViewerSportIds(viewer) : []);
      items = items.filter(
        (ann) =>
          ann.active &&
          ann.expiresAt >= todayKey &&
          doesAnnouncementMatchViewer(ann, viewer, sportIds)
      );
    }

    items.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (a.priority !== b.priority) return a.priority === 'important' ? -1 : 1;
      const aMs = a.createdAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'announcements');
  }
}

export interface CreateAnnouncementInput {
  title: string;
  body: string;
  audienceType: AnnouncementAudienceType;
  targetRole: '' | UserRole;
  targetSportId: string;
  targetSportName: string;
  expiresAt: string;
  priority: 'normal' | 'important';
  alsoNotifyTargets: boolean;
}

export async function createAnnouncement(
  actor: UserAccount,
  input: CreateAnnouncementInput
): Promise<{ announcementId: string; notifiedCount: number; queuedOffline: boolean }> {
  const actorRole = assertAdminOrStaff(actor);
  const title = input.title.trim();
  const body = input.body.trim();
  const expiresAt = input.expiresAt.trim();
  const todayKey = getCairoTodayKey();

  if (
    title.length < ANNOUNCEMENT_VALIDATION_LIMITS.titleMin ||
    title.length > ANNOUNCEMENT_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('عنوان الإعلان يجب أن يكون بين 2 و120 حرفاً.');
  }
  if (
    body.length < ANNOUNCEMENT_VALIDATION_LIMITS.bodyMin ||
    body.length > ANNOUNCEMENT_VALIDATION_LIMITS.bodyMax
  ) {
    throw new Error('نص الإعلان يجب أن يكون بين 2 و1000 حرف.');
  }
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(expiresAt) || expiresAt < todayKey) {
    throw new Error('يرجى تحديد تاريخ انتهاء صلاحية الإعلان بصيغة صحيحة لا تسبق تاريخ اليوم.');
  }
  if (input.audienceType === 'role' && !input.targetRole) {
    throw new Error('يرجى اختيار الفئة الوظيفية المستهدفة.');
  }
  if (input.audienceType === 'sport' && !input.targetSportId) {
    throw new Error('يرجى اختيار النشاط الرياضي المستهدف.');
  }

  const targetRole = input.audienceType === 'role' ? input.targetRole : '';
  const targetSportId = input.audienceType === 'sport' ? input.targetSportId : '';
  const targetSportName =
    input.audienceType === 'sport' ? input.targetSportName.trim().slice(0, 80) : '';

  const annRef = doc(collection(db, 'announcements'));
  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.set(annRef, {
    id: annRef.id,
    title,
    body,
    audienceType: input.audienceType,
    targetRole,
    targetSportId,
    targetSportName,
    expiresAt,
    priority: input.priority,
    active: true,
    createdBy: actor.uid,
    createdByName: (actor.fullName || actor.username).slice(0, 100),
    createdAt: now,
    updatedAt: now,
  });

  const audienceSummary =
    input.audienceType === 'all'
      ? ANNOUNCEMENT_AUDIENCE_LABELS_AR.all
      : input.audienceType === 'role'
        ? `${ANNOUNCEMENT_AUDIENCE_LABELS_AR.role}: ${targetRole ? ROLE_LABELS_AR[targetRole] : ''}`
        : `${ANNOUNCEMENT_AUDIENCE_LABELS_AR.sport}: ${targetSportName || targetSportId}`;

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole,
    action: 'ANNOUNCEMENT_CREATED',
    targetUid: annRef.id,
    targetLabel: title.slice(0, 150),
    details: `نشر إعلان (${audienceSummary}) ساري حتى ${expiresAt}.`,
    createdAt: now,
  });

  const createRes = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    `announcements/${annRef.id}`
  );

  let notifiedCount = 0;
  let queuedOffline = createRes.queuedOffline;

  if (input.alsoNotifyTargets) {
    const recipients: Array<{ uid: string; role: UserRole }> = [];

    if (input.audienceType === 'sport') {
      const memSnap = await getDocs(
        query(collection(db, 'members'), where('active', '==', true), limit(180))
      );
      memSnap.forEach((docSnap) => {
        const mem = docSnap.data() as MemberProfile;
        if (Array.isArray(mem.sportIds) && mem.sportIds.includes(targetSportId)) {
          recipients.push({ uid: mem.userUid || mem.id, role: 'trainee' });
        }
      });
    } else if (input.audienceType === 'role') {
      if (actorRole === 'staff' && targetRole === 'admin') {
        // Staff cannot list admin documents in /users per security rules; Admins still see banner.
      } else {
        const usersSnap = await getDocs(
          query(collection(db, 'users'), where('role', '==', targetRole), limit(180))
        );
        usersSnap.forEach((docSnap) => {
          const u = docSnap.data() as UserAccount;
          if (u.active && u.uid !== actor.uid) {
            recipients.push({ uid: u.uid, role: u.role });
          }
        });
      }
    } else {
      // All active users (Staff query obeys firestore.rules: role in ['trainee', 'coach', 'staff'])
      const usersQuery =
        actorRole === 'admin'
          ? query(collection(db, 'users'), where('active', '==', true), limit(180))
          : query(
              collection(db, 'users'),
              where('role', 'in', ['trainee', 'coach', 'staff']),
              limit(180)
            );
      const usersSnap = await getDocs(usersQuery);
      usersSnap.forEach((docSnap) => {
        const u = docSnap.data() as UserAccount;
        if (u.active && u.uid !== actor.uid) {
          recipients.push({ uid: u.uid, role: u.role });
        }
      });
    }

    if (recipients.length > 0) {
      for (let i = 0; i < recipients.length; i += 350) {
        const chunk = recipients.slice(i, i + 350);
        const notifBatch = writeBatch(db);
        const batchTs = serverTimestamp();

        chunk.forEach((rec) => {
          const nRef = doc(collection(db, 'notifications'));
          notifBatch.set(
            nRef,
            buildNotificationDocData({
              id: nRef.id,
              recipientUid: rec.uid,
              recipientRole: rec.role,
              sender: actor,
              type: 'announcement',
              title: `إعلان: ${title}`,
              body,
              linkTab: 'notifications',
              timestamp: batchTs,
            })
          );
        });

        if (i === 0) {
          notifBatch.set(doc(collection(db, 'auditLogs')), {
            actorUid: actor.uid,
            actorName: actor.fullName || actor.username,
            actorRole,
            action: 'NOTIFICATION_SENT',
            targetUid: annRef.id,
            targetLabel: `تعميم إعلان: ${title}`.slice(0, 150),
            details: `إرسال إشعار الإعلان إلى ${recipients.length} حساب (${audienceSummary}).`,
            createdAt: batchTs,
          });
        }

        const res = await commitBatchWithSyncState(
          notifBatch,
          OperationType.CREATE,
          'notifications'
        );
        if (res.queuedOffline) queuedOffline = true;
      }
      notifiedCount = recipients.length;
    }
  }

  return { announcementId: annRef.id, notifiedCount, queuedOffline };
}

export async function archiveAnnouncement(
  actor: UserAccount,
  announcement: AnnouncementRecord
): Promise<{ queuedOffline: boolean }> {
  const actorRole = assertAdminOrStaff(actor);
  if (!announcement.active) {
    return { queuedOffline: false };
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.update(doc(db, 'announcements', announcement.id), {
    active: false,
    updatedAt: now,
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole,
    action: 'ANNOUNCEMENT_ARCHIVED',
    targetUid: announcement.id,
    targetLabel: announcement.title.slice(0, 150),
    details: `أرشفة الإعلان "${announcement.title}".`,
    createdAt: now,
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `announcements/${announcement.id}`);
}

// ============================================================================
// Admin/Staff Expiring Subscriptions & Due Debt Reminder Dispatch
// ============================================================================

export interface AlertCandidateMember {
  member: MemberProfile;
  liveStatus: MemberSubscriptionStatus;
  hasExpiringAlert: boolean;
  hasDebtAlert: boolean;
}

export async function listAlertCandidateMembers(
  actor: UserAccount
): Promise<AlertCandidateMember[]> {
  assertAdminOrStaff(actor);
  try {
    const snap = await getDocs(
      query(collection(db, 'members'), where('active', '==', true), limit(150))
    );
    const todayKey = getCairoTodayKey();
    const candidates: AlertCandidateMember[] = [];

    snap.docs.forEach((docSnap) => {
      const m = docSnap.data() as MemberProfile;
      const member: MemberProfile = { ...m, id: m.id || docSnap.id };
      const liveStatus: MemberSubscriptionStatus =
        member.subscriptionStatus === 'none' || !member.subscriptionEndDate
          ? member.subscriptionStatus
          : computeSubscriptionStatus(
              {
                status: member.subscriptionStatus,
                type: member.remainingSessions > 0 ? 'sessions' : 'duration',
                endDate: member.subscriptionEndDate,
                totalSessions: member.remainingSessions,
                usedSessions: 0,
                frozenAt: member.subscriptionStatus === 'frozen' ? todayKey : '',
              },
              todayKey
            );
      const hasExpiringAlert = liveStatus === 'expiring' || liveStatus === 'expired';
      const hasDebtAlert = (member.totalDebtEgp ?? 0) > 0;
      if (hasExpiringAlert || hasDebtAlert) {
        candidates.push({
          member,
          liveStatus,
          hasExpiringAlert,
          hasDebtAlert,
        });
      }
    });

    candidates.sort((a, b) => {
      if (b.member.totalDebtEgp !== a.member.totalDebtEgp) {
        return b.member.totalDebtEgp - a.member.totalDebtEgp;
      }
      return (a.member.subscriptionEndDate || '9999').localeCompare(
        b.member.subscriptionEndDate || '9999'
      );
    });
    return candidates;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'members');
  }
}

export async function sendMemberAlertNotifications(
  actor: UserAccount,
  targets: AlertCandidateMember[],
  alertType: 'subscription_expiring' | 'debt_due',
  customNote = ''
): Promise<{ sentCount: number; queuedOffline: boolean }> {
  const actorRole = assertAdminOrStaff(actor);
  if (targets.length === 0) {
    throw new Error('يرجى تحديد متدرب واحد على الأقل لإرسال التنبيه.');
  }

  const trimmedNote = customNote.trim();
  const batch = writeBatch(db);
  const now = serverTimestamp();

  const slice = targets.slice(0, 120);
  slice.forEach(({ member, liveStatus }) => {
    const recipientUid = member.userUid || member.id;
    const nRef = doc(collection(db, 'notifications'));
    const title =
      alertType === 'debt_due'
        ? `تذكير برصيد مستحق (${formatEGP(member.totalDebtEgp)})`
        : liveStatus === 'expired'
          ? 'انتهت صلاحية اشتراكك — جدد الآن'
          : 'اشتراكك أوشك على الانتهاء';

    const defaultBody =
      alertType === 'debt_due'
        ? `مرحباً ${member.fullName}، يوجد مبلغ متبقٍ بقيمة ${formatEGP(member.totalDebtEgp)} على اشتراكك. يرجى استكمال السداد في الاستقبال.`
        : liveStatus === 'expired'
          ? `مرحباً ${member.fullName}، انتهى اشتراكك بتاريخ ${member.subscriptionEndDate || '—'}. تواصل مع الاستقبال للتجديد والاستمرار في التمرين.`
          : `مرحباً ${member.fullName}، اشتراكك ينتهي بتاريخ ${member.subscriptionEndDate || '—'}. يمكنك التجديد المبكر في الاستقبال لتجنب الانقطاع.`;

    const body = trimmedNote ? `${defaultBody}\n${trimmedNote}` : defaultBody;

    batch.set(
      nRef,
      buildNotificationDocData({
        id: nRef.id,
        recipientUid,
        recipientRole: 'trainee',
        sender: actor,
        type: alertType,
        title,
        body,
        linkTab: 'overview',
        timestamp: now,
      })
    );
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole,
    action: 'NOTIFICATION_SENT',
    targetUid: slice.length === 1 ? slice[0].member.id : 'bulk',
    targetLabel:
      slice.length === 1
        ? slice[0].member.fullName
        : `${slice.length} متدرباً (${alertType === 'debt_due' ? 'مديونية' : 'انتهاء اشتراك'})`,
    details: `إرسال ${slice.length} إشعار (${alertType === 'debt_due' ? 'تذكير بقسط/رصيد مستحق' : 'تنبيه قرب انتهاء الاشتراك'}).`,
    createdAt: now,
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    OperationType.CREATE,
    'notifications'
  );
  return { sentCount: slice.length, queuedOffline };
}
