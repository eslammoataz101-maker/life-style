import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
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
import { getCoachIdForUser, type UserAccount } from '../types/auth';
import {
  ATTENDANCE_VALIDATION_LIMITS,
  NOTIFICATION_VALIDATION_LIMITS,
  type ClassBooking,
  type GymClass,
  type MemberProfile,
  type PlanTemplate,
  type WorkoutCompletionRecord,
  type WorkoutPlan,
} from '../types/gym';
import { getCairoTodayKey } from '../utils/validation';
import {
  buildWorkoutCompletionId,
  listCoachDayClassFeed,
  listWorkoutPlansForViewer,
  type CoachDayClassFeed,
} from './attendanceService';
import {
  getCairoWeekDays,
  listBookingsForWeek,
  listWeeklyClasses,
} from './scheduleService';

// ============================================================================
// 1. Reusable Coach Workout Plan Templates (/planTemplates)
// ============================================================================

export async function listPlanTemplates(viewer: UserAccount): Promise<PlanTemplate[]> {
  if (viewer.role !== 'coach' && viewer.role !== 'admin' && viewer.role !== 'staff') {
    return [];
  }
  try {
    const constraints: QueryConstraint[] =
      viewer.role === 'coach'
        ? [where('coachId', '==', getCoachIdForUser(viewer)), limit(100)]
        : [orderBy('updatedAt', 'desc'), limit(120)];

    const snap = await getDocs(query(collection(db, 'planTemplates'), ...constraints));
    return snap.docs
      .map((d) => ({
        ...(d.data() as PlanTemplate),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .filter((t) => t.active)
      .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'planTemplates');
    throw error;
  }
}

export interface SavePlanTemplateInput {
  id?: string;
  coachId?: string;
  coachName?: string;
  title: string;
  goal: string;
  scheduleSummary: string;
  instructions: string;
  dietNotes: string;
  exercises: string[];
}

export async function savePlanTemplate(
  actor: UserAccount,
  input: SavePlanTemplateInput
): Promise<{ template: PlanTemplate; queuedOffline: boolean }> {
  if (actor.role !== 'admin' && actor.role !== 'coach') {
    throw new Error('إنشاء وتعديل قوالب الخطط التدريبية متاح للمدربين والإدارة فقط.');
  }

  const title = input.title.trim();
  const goal = input.goal.trim().slice(0, ATTENDANCE_VALIDATION_LIMITS.workoutGoalMax);
  const scheduleSummary = input.scheduleSummary
    .trim()
    .slice(0, ATTENDANCE_VALIDATION_LIMITS.workoutScheduleMax);
  const instructions = input.instructions.trim();
  const dietNotes = input.dietNotes.trim();
  const exercises = input.exercises
    .map((e) => e.trim())
    .filter(Boolean)
    .slice(0, ATTENDANCE_VALIDATION_LIMITS.maxExercises);

  if (
    title.length < ATTENDANCE_VALIDATION_LIMITS.workoutTitleMin ||
    title.length > ATTENDANCE_VALIDATION_LIMITS.workoutTitleMax
  ) {
    throw new Error('يرجى إدخال عنوان واضح للقالب (من 2 إلى 120 حرفاً).');
  }
  if (instructions.length > ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax) {
    throw new Error('تعليمات التمرين طويلة جداً (الحد الأقصى 2000 حرف).');
  }
  if (dietNotes.length > ATTENDANCE_VALIDATION_LIMITS.workoutInstructionsMax) {
    throw new Error('ملاحظات النظام الغذائي طويلة جداً (الحد الأقصى 2000 حرف).');
  }

  const coachId =
    actor.role === 'coach' ? getCoachIdForUser(actor) : input.coachId || actor.uid;
  const coachName =
    actor.role === 'coach'
      ? actor.fullName || actor.username
      : input.coachName || actor.fullName || actor.username;

  const tplRef = input.id ? doc(db, 'planTemplates', input.id) : doc(collection(db, 'planTemplates'));
  const batch = writeBatch(db);

  if (input.id) {
    batch.update(tplRef, {
      title,
      goal,
      scheduleSummary,
      instructions,
      dietNotes,
      exercises,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(tplRef, {
      id: tplRef.id,
      coachId,
      coachName,
      title,
      goal,
      scheduleSummary,
      instructions,
      dietNotes,
      exercises,
      usageCount: 0,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'PLAN_TEMPLATE_SAVED',
    targetUid: tplRef.id,
    targetLabel: title,
    details: `${input.id ? 'تحديث' : 'إنشاء'} قالب خطة تدريب "${title}" (${exercises.length} تمرين).`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    input.id ? OperationType.UPDATE : OperationType.CREATE,
    `planTemplates/${tplRef.id}`
  );

  return {
    template: {
      id: tplRef.id,
      coachId,
      coachName,
      title,
      goal,
      scheduleSummary,
      instructions,
      dietNotes,
      exercises,
      usageCount: 0,
      active: true,
      createdAt: null,
      updatedAt: null,
      createdBy: actor.uid,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

export async function archivePlanTemplate(
  actor: UserAccount,
  template: PlanTemplate
): Promise<{ queuedOffline: boolean }> {
  if (
    actor.role !== 'admin' &&
    !(actor.role === 'coach' && template.coachId === getCoachIdForUser(actor))
  ) {
    throw new Error('يمكنك أرشفة قوالبك الخاصة فقط.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'planTemplates', template.id), {
    active: false,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'PLAN_TEMPLATE_SAVED',
    targetUid: template.id,
    targetLabel: template.title,
    details: `أرشفة قالب الخطة التدريبية "${template.title}".`,
    createdAt: serverTimestamp(),
  });

  return commitBatchWithSyncState(batch, OperationType.UPDATE, `planTemplates/${template.id}`);
}

export async function applyPlanTemplateToTrainee(
  actor: UserAccount,
  template: PlanTemplate,
  member: MemberProfile,
  existingPlan?: WorkoutPlan | null
): Promise<{ plan: WorkoutPlan; queuedOffline: boolean }> {
  if (
    actor.role !== 'admin' &&
    !(actor.role === 'coach' && member.assignedCoachId === getCoachIdForUser(actor))
  ) {
    throw new Error('يمكنك تعيين الخطط للمتدربين المعيّنين لك فقط.');
  }

  const planRef = existingPlan
    ? doc(db, 'workoutPlans', existingPlan.id)
    : doc(collection(db, 'workoutPlans'));
  const batch = writeBatch(db);

  const coachId =
    actor.role === 'coach' ? getCoachIdForUser(actor) : template.coachId || actor.uid;
  const coachName =
    actor.role === 'coach'
      ? actor.fullName || actor.username
      : template.coachName || actor.fullName || actor.username;

  if (existingPlan) {
    batch.update(planRef, {
      title: template.title,
      goal: template.goal,
      scheduleSummary: template.scheduleSummary,
      instructions: template.instructions,
      dietNotes: template.dietNotes,
      exercises: template.exercises,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(planRef, {
      id: planRef.id,
      memberId: member.id,
      memberName: member.fullName,
      coachId,
      coachName,
      title: template.title,
      goal: template.goal,
      scheduleSummary: template.scheduleSummary,
      instructions: template.instructions,
      dietNotes: template.dietNotes,
      exercises: template.exercises,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.uid,
    });
  }

  batch.update(doc(db, 'planTemplates', template.id), {
    usageCount: Math.min(10000, (template.usageCount || 0) + 1),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(collection(db, 'auditLogs')), {
    actorUid: actor.uid,
    actorName: actor.fullName || actor.username,
    actorRole: actor.role,
    action: 'WORKOUT_PLAN_SAVED',
    targetUid: member.id,
    targetLabel: `${member.fullName} — ${template.title}`,
    details: `تعيين القالب التدريبي "${template.title}" للمتدرب ${member.fullName}.`,
    createdAt: serverTimestamp(),
  });

  const { queuedOffline } = await commitBatchWithSyncState(
    batch,
    existingPlan ? OperationType.UPDATE : OperationType.CREATE,
    `workoutPlans/${planRef.id}`
  );

  return {
    plan: {
      id: planRef.id,
      memberId: member.id,
      memberName: member.fullName,
      coachId,
      coachName,
      title: template.title,
      goal: template.goal,
      scheduleSummary: template.scheduleSummary,
      instructions: template.instructions,
      dietNotes: template.dietNotes,
      exercises: template.exercises,
      active: true,
      createdAt: null,
      updatedAt: null,
      createdBy: actor.uid,
      pendingSync: queuedOffline,
    },
    queuedOffline,
  };
}

// ============================================================================
// 2. Coach In-App Messages to Assigned Trainees (/notifications)
// ============================================================================

export async function sendCoachMessageNotifications(
  coach: UserAccount,
  input: {
    recipients: Array<{ uid: string; fullName: string }>;
    title: string;
    body: string;
  }
): Promise<{ sentCount: number; queuedOffline: boolean }> {
  if (coach.role !== 'coach' && coach.role !== 'admin') {
    throw new Error('إرسال رسائل المتدربين متاح للمدربين والإدارة فقط.');
  }
  const title = input.title.trim();
  const body = input.body.trim();
  if (
    title.length < NOTIFICATION_VALIDATION_LIMITS.titleMin ||
    title.length > NOTIFICATION_VALIDATION_LIMITS.titleMax
  ) {
    throw new Error('يرجى كتابة عنوان واضح للرسالة (من 2 إلى 120 حرفاً).');
  }
  if (
    body.length < NOTIFICATION_VALIDATION_LIMITS.bodyMin ||
    body.length > NOTIFICATION_VALIDATION_LIMITS.bodyMax
  ) {
    throw new Error('يرجى كتابة نص الرسالة (من 2 إلى 1000 حرف).');
  }
  if (input.recipients.length === 0) {
    throw new Error('يرجى اختيار متدرب واحد على الأقل لإرسال الرسالة.');
  }

  // Deduplicate recipients by uid
  const uniqueRecipients = Array.from(
    new Map(input.recipients.map((r) => [r.uid, r])).values()
  );

  const senderName = coach.fullName || coach.username;
  const senderRole = coach.role;
  const CHUNK_SIZE = 180;
  let anyQueuedOffline = false;

  for (let i = 0; i < uniqueRecipients.length; i += CHUNK_SIZE) {
    const chunk = uniqueRecipients.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const recipient of chunk) {
      const notifRef = doc(collection(db, 'notifications'));
      batch.set(notifRef, {
        id: notifRef.id,
        recipientUid: recipient.uid,
        recipientRole: 'trainee',
        senderUid: coach.uid,
        senderName,
        senderRole,
        type: 'coach_message',
        title,
        body,
        linkTab: 'overview',
        isRead: false,
        readAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(collection(db, 'auditLogs')), {
      actorUid: coach.uid,
      actorName: senderName,
      actorRole: senderRole,
      action: 'NOTIFICATION_SENT',
      targetUid: chunk.length === 1 ? chunk[0].uid : 'broadcast_assigned',
      targetLabel:
        chunk.length === 1
          ? chunk[0].fullName
          : `${chunk.length} متدرب معيّن`,
      details: `رسالة من المدرب "${title}" إلى ${chunk.length} متدرب.`,
      createdAt: serverTimestamp(),
    });

    const res = await commitBatchWithSyncState(batch, OperationType.CREATE, 'notifications');
    if (res.queuedOffline) anyQueuedOffline = true;
  }

  return { sentCount: uniqueRecipients.length, queuedOffline: anyQueuedOffline };
}

// ============================================================================
// 3. Coach Portal Snapshot Loader (Zero Composite Indexes)
// ============================================================================

export interface CoachPortalSnapshot {
  assignedMembers: MemberProfile[];
  workoutPlans: WorkoutPlan[];
  templates: PlanTemplate[];
  todayPlanCompletions: Record<string, number[]>; // keyed by planId
  weekClasses: GymClass[];
  weekBookings: ClassBooking[];
  todayFeed: CoachDayClassFeed;
  weekDays: ReturnType<typeof getCairoWeekDays>;
}

async function fetchAssignedMembersForCoach(coach: UserAccount): Promise<MemberProfile[]> {
  try {
    const constraints: QueryConstraint[] =
      coach.role === 'coach'
        ? [where('assignedCoachId', '==', getCoachIdForUser(coach)), limit(200)]
        : [limit(200)];
    const snap = await getDocs(query(collection(db, 'members'), ...constraints));
    return snap.docs
      .map((d) => ({
        ...(d.data() as MemberProfile),
        id: d.id,
        pendingSync: d.metadata.hasPendingWrites,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'members');
    throw error;
  }
}

async function fetchTodayCompletionsForPlans(
  plans: WorkoutPlan[],
  todayKey: string
): Promise<Record<string, number[]>> {
  const result: Record<string, number[]> = {};
  if (plans.length === 0) return result;
  const bounded = plans.slice(0, 40);
  const snaps = await Promise.all(
    bounded.map((p) =>
      getDoc(doc(db, 'workoutCompletions', buildWorkoutCompletionId(p.memberId, p.id, todayKey))).catch(
        () => null
      )
    )
  );
  snaps.forEach((snap) => {
    if (snap && snap.exists()) {
      const rec = snap.data() as WorkoutCompletionRecord;
      if (Array.isArray(rec.completedIndices)) {
        result[rec.planId] = rec.completedIndices.filter(
          (n) => Number.isInteger(n) && n >= 0 && n < 40
        );
      }
    }
  });
  return result;
}

export async function loadCoachPortalData(coach: UserAccount): Promise<CoachPortalSnapshot> {
  const todayKey = getCairoTodayKey();
  const weekDays = getCairoWeekDays(0);
  const weekStartKey = weekDays[0]?.dateKey ?? todayKey;
  const weekEndKey = weekDays[weekDays.length - 1]?.dateKey ?? todayKey;

  const [assignedMembers, workoutPlans, templates, allClasses, weekBookings, todayFeed] =
    await Promise.all([
      fetchAssignedMembersForCoach(coach),
      listWorkoutPlansForViewer(coach),
      listPlanTemplates(coach),
      listWeeklyClasses(coach, true),
      listBookingsForWeek(coach, weekStartKey, weekEndKey),
      listCoachDayClassFeed(coach, todayKey),
    ]);

  const coachEntityId = getCoachIdForUser(coach);
  const weekClasses = allClasses
    .filter((c) => c.coachId === coachEntityId)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinutes - b.startMinutes);

  const todayPlanCompletions = await fetchTodayCompletionsForPlans(workoutPlans, todayKey);

  return {
    assignedMembers,
    workoutPlans,
    templates,
    todayPlanCompletions,
    weekClasses,
    weekBookings,
    todayFeed,
    weekDays,
  };
}

// Keep unused-import-free cleanliness with increment helper if used elsewhere
export { increment };
