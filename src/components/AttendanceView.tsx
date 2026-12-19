import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Activity,
  AlertTriangle,
  Award,
  Ban,
  Briefcase,
  CalendarDays,
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  Flame,
  History,
  Loader2,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  resolveSystemSettings,
  type SystemSettings,
  type UserAccount,
} from '../types/auth';
import {
  ATTENDANCE_CORRECTION_TYPE_LABELS_AR,
  ATTENDANCE_METHOD_LABELS_AR,
  POINTS_LEVEL_LABELS_AR,
  SUBSCRIPTION_STATUS_LABELS_AR,
  type AttendanceCorrectionRecord,
  type AttendanceCorrectionType,
  type AttendanceRecord,
  type AttendanceSubjectRole,
  type CoachProfile,
  type MemberProfile,
  type OpenVisitRecord,
  type SportActivity,
  type WorkoutPlan,
} from '../types/gym';
import {
  autoCloseForgottenVisits,
  computeAttendanceStreak,
  confirmAttendanceDeliveredClass,
  createAttendanceCorrection,
  getCairoCurrentMinutes,
  getEmployeeAccountById,
  getOpenVisitForMember,
  inspectEmployeeShiftStatus,
  inspectMemberCheckInEligibility,
  isOpenVisitStaleForAutoClose,
  listAttendanceCorrections,
  listAttendanceRecords,
  listCoachDayClassFeed,
  listEmployeesForShiftDesk,
  listOpenVisits,
  listWorkoutPlansForViewer,
  parseAutoCloseMinutes,
  recordManualCheckIn,
  recordStaffCheckOut,
  recordStaffEmployeeShiftCheckIn,
  verifyPersonalMemberQrPayload,
  voidAttendanceRecord,
  type AttendanceStatusFilter,
  type CheckInEligibility,
  type CoachDayClassFeed,
  type CoachScheduledClassFeedItem,
  type EmployeeShiftStatus,
} from '../services/attendanceService';
import { listCoachesPaginated } from '../services/coachesService';
import {
  getMemberById,
  listMembersPaginated,
  searchMembersGlobal,
} from '../services/membersService';
import { listSportsForSelection } from '../services/sportsService';
import { approvePointsForAttendanceAdminOnly } from '../services/pointsService';
import {
  formatCairoDateTime,
  formatEGP,
  getCairoTodayKey,
} from '../utils/validation';
import { FinanceVoidModal } from './FinanceModals';
import { getSubscriptionStatusColor } from './MemberProfileView';
import { PersonalQrCard } from './PersonalQrCard';
import { QrScannerCard } from './QrScannerCard';
import { ReceptionQrKiosk } from './ReceptionQrKiosk';
import { WorkoutPlanModal } from './WorkoutPlanModal';

type AttendanceTab =
  | 'desk'
  | 'live_board'
  | 'qr_kiosk'
  | 'my_shift'
  | 'history'
  | 'coach_plans';

const SUBJECT_ROLE_LABELS_AR: Record<AttendanceSubjectRole, string> = {
  trainee: 'متدرب',
  coach: 'مدرب',
  staff: 'موظف',
};

function formatElapsedDurationAr(checkedInAt: OpenVisitRecord['checkedInAt']): string {
  if (!checkedInAt) return 'الآن';
  const diffMin = Math.max(0, Math.floor((Date.now() - checkedInAt.toMillis()) / 60000));
  if (diffMin < 1) return 'أقل من دقيقة';
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `منذ ${h} س ${m} د` : `منذ ${h} س`;
}

interface AttendanceViewProps {
  currentUser: UserAccount;
  settings: SystemSettings | null;
  onDataChanged?: () => void;
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({
  currentUser,
  settings,
  onDataChanged,
}) => {
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const isCoach = currentUser.role === 'coach';
  const isTrainee = currentUser.role === 'trainee';
  const isShiftRole = currentUser.role === 'staff' || currentUser.role === 'coach';
  const gymName = settings?.gymName || 'لايف ستايل جيم';

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [activeTab, setActiveTab] = useState<AttendanceTab>(
    isAdminOrStaff ? 'desk' : isCoach ? 'my_shift' : 'history'
  );
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reception Desk Check-in (Trainee & Employee Shift) + Personal QR scanner state
  const [deskSubjectMode, setDeskSubjectMode] = useState<'trainee' | 'employee'>('trainee');
  const [memberSearch, setMemberSearch] = useState('');
  const [memberResults, setMemberResults] = useState<MemberProfile[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [openVisits, setOpenVisits] = useState<OpenVisitRecord[]>([]);
  const [selectedEligibility, setSelectedEligibility] = useState<CheckInEligibility | null>(null);
  const [selectedCheckInMethod, setSelectedCheckInMethod] = useState<'manual' | 'personal_qr'>('manual');
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const [overrideEnabled, setOverrideEnabled] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);

  // Reception Employee Shift Desk State
  const [employeesList, setEmployeesList] = useState<UserAccount[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [selectedShiftStatus, setSelectedShiftStatus] = useState<EmployeeShiftStatus | null>(null);
  const [selectedShiftMethod, setSelectedShiftMethod] = useState<'manual' | 'personal_qr'>('manual');
  const [checkingShiftStatus, setCheckingShiftStatus] = useState(false);
  const [checkingInEmployee, setCheckingInEmployee] = useState(false);

  // Staff scanning Personal QR (Trainees, Coaches, Staff)
  const [showPersonalQrScanner, setShowPersonalQrScanner] = useState(false);
  const [personalQrManualInput, setPersonalQrManualInput] = useState('');
  const [personalQrCameraActive, setPersonalQrCameraActive] = useState(false);
  const [personalQrError, setPersonalQrError] = useState<string | null>(null);
  const staffVideoRef = useRef<HTMLVideoElement | null>(null);
  const staffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staffStreamRef = useRef<MediaStream | null>(null);
  const staffScanIntervalRef = useRef<number | null>(null);
  const staffScanBusyRef = useRef(false);

  // Self openVisit & shift state (Trainees + Staff + Coaches)
  const [myOpenVisit, setMyOpenVisit] = useState<OpenVisitRecord | null>(null);
  const [myShiftRecords, setMyShiftRecords] = useState<AttendanceRecord[]>([]);

  // Coach Day Class Delivery Feed (Attendance -> Payroll)
  const [coachFeedDate, setCoachFeedDate] = useState<string>(() => getCairoTodayKey());
  const [coachDayFeed, setCoachDayFeed] = useState<CoachDayClassFeed | null>(null);
  const [loadingCoachFeed, setLoadingCoachFeed] = useState(false);
  const [confirmingClassId, setConfirmingClassId] = useState<string | null>(null);

  // Attendance History & Live Board state
  const [dateFromFilter, setDateFromFilter] = useState<string>(() =>
    isAdminOrStaff ? getCairoTodayKey() : ''
  );
  const [dateToFilter, setDateToFilter] = useState<string>(() =>
    isAdminOrStaff ? getCairoTodayKey() : ''
  );
  const [methodFilter, setMethodFilter] = useState<'all' | 'qr' | 'personal_qr' | 'manual'>('all');
  const [subjectRoleFilter, setSubjectRoleFilter] = useState<'all' | AttendanceSubjectRole>('all');
  const [sportFilter, setSportFilter] = useState<string>('all');
  const [coachFilter, setCoachFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<AttendanceStatusFilter>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [corrections, setCorrections] = useState<AttendanceCorrectionRecord[]>([]);
  const [sportsList, setSportsList] = useState<SportActivity[]>([]);
  const [coachesList, setCoachesList] = useState<CoachProfile[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(true);
  const [voidTarget, setVoidTarget] = useState<AttendanceRecord | null>(null);

  // Live Board filters & auto-close state
  const [liveSportFilter, setLiveSportFilter] = useState<string>('all');
  const [liveRoleFilter, setLiveRoleFilter] = useState<'all' | 'trainee' | 'coach' | 'staff'>('all');
  const [autoClosing, setAutoClosing] = useState(false);

  // Immutable Correction Modal state
  const [correctionTarget, setCorrectionTarget] = useState<AttendanceRecord | null>(null);
  const [correctionType, setCorrectionType] = useState<AttendanceCorrectionType>('general_note');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionSummary, setCorrectionSummary] = useState('');
  const [savingCorrection, setSavingCorrection] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);

  // Admin-only Approve Points Modal state (for auto-closed or manually corrected visits)
  const [approvePointsTarget, setApprovePointsTarget] = useState<AttendanceRecord | null>(null);
  const [approvePointsReason, setApprovePointsReason] = useState('');
  const [approvePointsAmountRaw, setApprovePointsAmountRaw] = useState('');
  const [approvingPoints, setApprovingPoints] = useState(false);
  const [approvePointsError, setApprovePointsError] = useState<string | null>(null);

  // Coach workout plans state
  const [assignedMembers, setAssignedMembers] = useState<MemberProfile[]>([]);
  const [workoutPlans, setWorkoutPlans] = useState<WorkoutPlan[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [planModalMember, setPlanModalMember] = useState<MemberProfile | null>(null);
  const [editingPlan, setEditingPlan] = useState<WorkoutPlan | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!correctionTarget && !approvePointsTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (correctionTarget && !savingCorrection) {
          setCorrectionTarget(null);
        }
        if (approvePointsTarget && !approvingPoints) {
          setApprovePointsTarget(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [correctionTarget, savingCorrection, approvePointsTarget, approvingPoints]);

  const showSuccess = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 5500);
  }, []);

  const stopStaffCamera = useCallback(() => {
    if (staffScanIntervalRef.current !== null) {
      window.clearInterval(staffScanIntervalRef.current);
      staffScanIntervalRef.current = null;
    }
    if (staffStreamRef.current) {
      staffStreamRef.current.getTracks().forEach((t) => t.stop());
      staffStreamRef.current = null;
    }
    if (staffVideoRef.current) {
      staffVideoRef.current.srcObject = null;
    }
    setPersonalQrCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopStaffCamera();
  }, [stopStaffCamera]);

  useEffect(() => {
    if (!isAdminOrStaff && !isCoach) return;
    let active = true;
    void (async () => {
      try {
        const [sports, coachesRes] = await Promise.all([
          listSportsForSelection(currentUser, false).catch(() => []),
          isAdminOrStaff
            ? listCoachesPaginated(currentUser, { pageSize: 100 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
        ]);
        if (!active) return;
        setSportsList(sports);
        setCoachesList(coachesRes.items);
      } catch {
        // Non-blocking dropdown load
      }
    })();
    return () => {
      active = false;
    };
  }, [currentUser, isAdminOrStaff, isCoach]);

  const loadCoachFeed = useCallback(
    async (targetDate: string = coachFeedDate) => {
      if (!isCoach) return;
      setLoadingCoachFeed(true);
      try {
        const feed = await listCoachDayClassFeed(currentUser, targetDate);
        setCoachDayFeed(feed);
      } catch {
        // Non-fatal; shift scanner stays accessible
      } finally {
        setLoadingCoachFeed(false);
      }
    },
    [isCoach, currentUser, coachFeedDate]
  );

  useEffect(() => {
    if (isCoach && activeTab === 'my_shift') {
      void loadCoachFeed(coachFeedDate);
    }
  }, [isCoach, activeTab, coachFeedDate, loadCoachFeed]);

  const loadHistory = useCallback(async () => {
    setLoadingRecords(true);
    setError(null);
    try {
      const needsOwnOpenVisit = isTrainee || isShiftRole;
      const [res, ownShiftRes, corrRes, openRes, myOpen] = await Promise.all([
        listAttendanceRecords(currentUser, {
          dateFrom: dateFromFilter,
          dateTo: dateToFilter,
          method: methodFilter,
          sportId: sportFilter,
          coachId: coachFilter,
          subjectRole: isAdminOrStaff ? subjectRoleFilter : 'all',
          statusFilter,
          search: historySearch,
          maxItems: 200,
        }),
        isShiftRole
          ? listAttendanceRecords(currentUser, { onlyOwnShifts: true, maxItems: 50 }).catch(() => ({
              items: [],
              fromCache: false,
            }))
          : Promise.resolve({ items: [], fromCache: false }),
        isAdminOrStaff
          ? listAttendanceCorrections(currentUser, { maxItems: 120 }).catch(() => [])
          : Promise.resolve([]),
        isAdminOrStaff ? listOpenVisits(currentUser).catch(() => []) : Promise.resolve([]),
        needsOwnOpenVisit
          ? getOpenVisitForMember(isTrainee ? getMemberIdForUser(currentUser) : currentUser.uid)
          : Promise.resolve(null),
      ]);
      setRecords(res.items);
      if (isShiftRole) {
        setMyShiftRecords(ownShiftRes.items);
      }
      if (isAdminOrStaff) {
        setCorrections(corrRes);
        setOpenVisits(openRes);
      }
      if (needsOwnOpenVisit) setMyOpenVisit(myOpen);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل سجل الحضور.');
    } finally {
      setLoadingRecords(false);
    }
  }, [
    currentUser,
    dateFromFilter,
    dateToFilter,
    methodFilter,
    sportFilter,
    coachFilter,
    subjectRoleFilter,
    statusFilter,
    historySearch,
    isAdminOrStaff,
    isTrainee,
    isShiftRole,
  ]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const refreshOpenVisits = useCallback(async () => {
    if (!isAdminOrStaff) return;
    const list = await listOpenVisits(currentUser).catch(() => []);
    setOpenVisits(list);
  }, [isAdminOrStaff, currentUser]);

  // Initial recent members & employees for reception desk
  const loadInitialMembers = useCallback(async () => {
    if (!isAdminOrStaff) return;
    setSearchingMembers(true);
    try {
      const [res, opens] = await Promise.all([
        listMembersPaginated(currentUser, { pageSize: 12 }),
        listOpenVisits(currentUser).catch(() => []),
      ]);
      setMemberResults(res.items);
      setOpenVisits(opens);
    } catch {
      setMemberResults([]);
    } finally {
      setSearchingMembers(false);
    }
  }, [isAdminOrStaff, currentUser]);

  const loadDeskEmployees = useCallback(async () => {
    if (!isAdminOrStaff) return;
    setLoadingEmployees(true);
    try {
      const list = await listEmployeesForShiftDesk(currentUser);
      setEmployeesList(list);
    } catch {
      setEmployeesList([]);
    } finally {
      setLoadingEmployees(false);
    }
  }, [isAdminOrStaff, currentUser]);

  useEffect(() => {
    if (isAdminOrStaff && activeTab === 'desk' && deskSubjectMode === 'trainee' && !memberSearch.trim()) {
      void loadInitialMembers();
    }
  }, [isAdminOrStaff, activeTab, deskSubjectMode, memberSearch, loadInitialMembers]);

  useEffect(() => {
    if (isAdminOrStaff && activeTab === 'desk' && deskSubjectMode === 'employee') {
      void loadDeskEmployees();
    }
  }, [isAdminOrStaff, activeTab, deskSubjectMode, loadDeskEmployees]);

  // Load Coach's assigned trainees + workout plans
  const loadCoachWorkspace = useCallback(async () => {
    if (!isCoach && currentUser.role !== 'admin') return;
    setLoadingPlans(true);
    try {
      const [mRes, plans] = await Promise.all([
        listMembersPaginated(currentUser, { pageSize: 50 }),
        listWorkoutPlansForViewer(currentUser),
      ]);
      setAssignedMembers(mRes.items);
      setWorkoutPlans(plans);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل خطط التمرين.');
    } finally {
      setLoadingPlans(false);
    }
  }, [isCoach, currentUser]);

  useEffect(() => {
    if (activeTab === 'coach_plans') {
      void loadCoachWorkspace();
    }
  }, [activeTab, loadCoachWorkspace]);

  const openVisitByMemberId = useMemo(() => {
    const map = new Map<string, OpenVisitRecord>();
    for (const v of openVisits) {
      if (v.status === 'open') map.set(v.memberId, v);
    }
    return map;
  }, [openVisits]);

  const handleMemberSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberSearch.trim()) {
      void loadInitialMembers();
      return;
    }
    setSearchingMembers(true);
    setError(null);
    try {
      const items = await searchMembersGlobal(currentUser, memberSearch);
      setMemberResults(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر البحث في قائمة الأعضاء.');
    } finally {
      setSearchingMembers(false);
    }
  };

  const handleSelectMember = useCallback(
    async (member: MemberProfile, method: 'manual' | 'personal_qr' = 'manual') => {
      setCheckingEligibility(true);
      setSelectedShiftStatus(null);
      setSelectedCheckInMethod(method);
      setOverrideEnabled(false);
      setOverrideReason('');
      setError(null);
      try {
        const elig = await inspectMemberCheckInEligibility(member, settings);
        setSelectedEligibility(elig);
        if (!elig.canEnterNormally && elig.expiredCheckInMode === 'allow_with_warning') {
          setOverrideEnabled(true);
          setOverrideReason('دخول مسموح مع تحذير — بموافقة الاستقبال');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر فحص حالة اشتراك العضو.');
      } finally {
        setCheckingEligibility(false);
      }
    },
    [settings]
  );

  const handleSelectEmployee = useCallback(
    async (employee: UserAccount, method: 'manual' | 'personal_qr' = 'manual') => {
      setCheckingShiftStatus(true);
      setSelectedEligibility(null);
      setSelectedShiftMethod(method);
      setError(null);
      try {
        const status = await inspectEmployeeShiftStatus(employee);
        setSelectedShiftStatus(status);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر فحص حالة وردية الموظف.');
      } finally {
        setCheckingShiftStatus(false);
      }
    },
    []
  );

  const handlePersonalQrPayload = useCallback(
    async (rawPayload: string) => {
      if (staffScanBusyRef.current) return;
      staffScanBusyRef.current = true;
      setPersonalQrError(null);
      setError(null);
      try {
        const parsed = await verifyPersonalMemberQrPayload(rawPayload);
        if (!parsed.valid) {
          setPersonalQrError(parsed.errorMessage || 'كود QR غير صالح.');
          return;
        }
        const member = await getMemberById(parsed.memberId);
        if (member) {
          stopStaffCamera();
          setShowPersonalQrScanner(false);
          setPersonalQrManualInput('');
          setDeskSubjectMode('trainee');
          await handleSelectMember(member, 'personal_qr');
          showSuccess(
            `تم مسح بطاقة QR الشخصية للعضو ${member.fullName} — راجع البطاقة لتأكيد الدخول أو الانصراف.`
          );
          return;
        }
        const employee = await getEmployeeAccountById(parsed.memberId);
        if (employee && employee.active) {
          stopStaffCamera();
          setShowPersonalQrScanner(false);
          setPersonalQrManualInput('');
          setDeskSubjectMode('employee');
          await handleSelectEmployee(employee, 'personal_qr');
          showSuccess(
            `تم مسح بطاقة QR الشخصية لـ ${employee.fullName} (${employee.role === 'coach' ? 'مدرب' : 'موظف استقبال'}) — راجع البطاقة لتأكيد الوردية.`
          );
          return;
        }
        setPersonalQrError('لم يتم العثور على متدرب أو مدرب/موظف نشط بهذا المعرّف.');
      } catch (err) {
        setPersonalQrError(err instanceof Error ? err.message : 'تعذر قراءة رمز QR الشخصي.');
      } finally {
        staffScanBusyRef.current = false;
      }
    },
    [handleSelectMember, handleSelectEmployee, showSuccess, stopStaffCamera]
  );

  const startStaffCamera = async () => {
    setPersonalQrError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPersonalQrError(
        'المتصفح لا يدعم فتح الكاميرا مباشرة. يمكنك لصق كود بطاقة العضو في الخانة بالأسفل.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      staffStreamRef.current = stream;
      setPersonalQrCameraActive(true);

      window.setTimeout(() => {
        const video = staffVideoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play().catch(() => {});

        staffScanIntervalRef.current = window.setInterval(() => {
          const v = staffVideoRef.current;
          const canvas = staffCanvasRef.current;
          if (!v || !canvas || v.readyState < 2 || staffScanBusyRef.current) return;

          const width = v.videoWidth;
          const height = v.videoHeight;
          if (!width || !height) return;

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;

          ctx.drawImage(v, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const decoded = jsQR(imageData.data, width, height, {
            inversionAttempts: 'dontInvert',
          });
          if (decoded && decoded.data) {
            void handlePersonalQrPayload(decoded.data);
          }
        }, 280);
      }, 120);
    } catch {
      setPersonalQrError(
        'تعذر الوصول للكاميرا. تأكد من منح الإذن أو الصق رمز العضو يدوياً.'
      );
      stopStaffCamera();
    }
  };

  const handleConfirmManualCheckIn = async () => {
    if (!selectedEligibility) return;
    setCheckingIn(true);
    setError(null);
    try {
      const { record, queuedOffline, autoAttendedClassTitles } = await recordManualCheckIn(
        currentUser,
        {
          member: selectedEligibility.member,
          method: selectedCheckInMethod,
          overrideExpired: overrideEnabled,
          overrideReason,
          settings,
        }
      );
      const sessionTxt = record.sessionDeducted
        ? ` — تم خصم حصة (المتبقي: ${record.remainingSessionsAfter})`
        : '';
      const bookedTxt =
        autoAttendedClassTitles.length > 0
          ? ` — تم تأكيد حضور الحصة المحجوزة (${autoAttendedClassTitles.join('، ')})`
          : '';
      showSuccess(
        queuedOffline
          ? `تم تسجيل حضور ${record.memberName} بدون اتصال وسيُزامن فور عودة الإنترنت${sessionTxt}${bookedTxt}.`
          : `تم تسجيل حضور ${record.memberName} بنجاح${sessionTxt}${bookedTxt}.`
      );
      setSelectedEligibility(null);
      setOverrideEnabled(false);
      setOverrideReason('');
      void loadHistory();
      if (memberSearch.trim()) {
        const refreshed = await searchMembersGlobal(currentUser, memberSearch);
        setMemberResults(refreshed);
        void refreshOpenVisits();
      } else {
        void loadInitialMembers();
      }
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الحضور.');
    } finally {
      setCheckingIn(false);
    }
  };

  const handleConfirmEmployeeShiftCheckIn = async () => {
    if (!selectedShiftStatus || checkingInEmployee) return;
    setCheckingInEmployee(true);
    setError(null);
    try {
      const { record, queuedOffline } = await recordStaffEmployeeShiftCheckIn(currentUser, {
        employee: selectedShiftStatus.employee,
        method: selectedShiftMethod,
      });
      const roleLabel = selectedShiftStatus.employee.role === 'coach' ? 'المدرب' : 'الموظف';
      showSuccess(
        queuedOffline
          ? `تم تسجيل حضور وردية ${roleLabel} ${record.memberName} محلياً وسيُزامن فور الاتصال.`
          : `تم تسجيل حضور وردية ${roleLabel} ${record.memberName} بنجاح (وردية #${record.visitSeq}).`
      );
      setSelectedShiftStatus(null);
      void loadHistory();
      void refreshOpenVisits();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل حضور الوردية.');
    } finally {
      setCheckingInEmployee(false);
    }
  };

  const handleConfirmCoachDeliveredClass = async (item: CoachScheduledClassFeedItem) => {
    if (!coachDayFeed?.validShiftRecord || !item.canConfirm || confirmingClassId) return;
    setConfirmingClassId(item.gymClass.id);
    setError(null);
    try {
      const { queuedOffline } = await confirmAttendanceDeliveredClass(currentUser, {
        coachId: getCoachIdForUser(currentUser),
        coachName: currentUser.fullName || currentUser.username,
        gymClass: item.gymClass,
        sessionDate: item.sessionDate,
        attendanceRecord: coachDayFeed.validShiftRecord,
      });
      showSuccess(
        queuedOffline
          ? `تم توثيق تنفيذ حصة «${item.gymClass.title}» محلياً وسيُرحّل لكشف الرواتب.`
          : `تم توثيق تنفيذ حصة «${item.gymClass.title}» واحتسابها في عمولات الرواتب بنجاح.`
      );
      await loadCoachFeed(coachFeedDate);
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر توثيق الحصة المنفّذة.');
    } finally {
      setConfirmingClassId(null);
    }
  };

  const handleStaffCheckOut = async (visit: OpenVisitRecord) => {
    setCheckingOutId(visit.memberId);
    setError(null);
    try {
      const { queuedOffline, pointsAwarded } = await recordStaffCheckOut(currentUser, visit);
      if (queuedOffline) {
        showSuccess(`تم تسجيل انصراف ${visit.subjectName} محلياً وسيُزامن فور عودة الاتصال.`);
      } else if (pointsAwarded && pointsAwarded.awardedTotal > 0) {
        showSuccess(
          `تم تسجيل انصراف ${visit.subjectName} بنجاح · +${pointsAwarded.awardedTotal} نقطة للعضو (الرصيد: ${pointsAwarded.newBalance} نقطة${pointsAwarded.leveledUp ? ` · ترقية إلى ${POINTS_LEVEL_LABELS_AR[pointsAwarded.newLevel]}` : ''}).`
        );
      } else if (pointsAwarded?.skippedReasonAr) {
        showSuccess(
          `تم تسجيل انصراف ${visit.subjectName} بنجاح (${pointsAwarded.skippedReasonAr}).`
        );
      } else {
        showSuccess(`تم تسجيل انصراف ${visit.subjectName} وإغلاق الزيارة بنجاح.`);
      }
      if (selectedEligibility?.member.id === visit.memberId) {
        const updated = await inspectMemberCheckInEligibility(
          selectedEligibility.member,
          settings
        );
        setSelectedEligibility(updated);
      }
      if (selectedShiftStatus?.employee.uid === visit.memberId) {
        const updatedShift = await inspectEmployeeShiftStatus(selectedShiftStatus.employee);
        setSelectedShiftStatus(updatedShift);
      }
      void loadHistory();
      void refreshOpenVisits();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الانصراف.');
    } finally {
      setCheckingOutId(null);
    }
  };

  const handleAutoCloseForgotten = async () => {
    setAutoClosing(true);
    setError(null);
    try {
      const res = await autoCloseForgottenVisits(currentUser, settings);
      if (res.closedCount > 0) {
        showSuccess(
          `تم إغلاق ${res.closedCount} زيارة منسية تلقائياً مع وضع علامة «إغلاق تلقائي» في السجل.`
        );
      } else {
        showSuccess('لا توجد زيارات منسية أو متأخرة تستوجب الإغلاق التلقائي حالياً.');
      }
      void loadHistory();
      void refreshOpenVisits();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ الإغلاق التلقائي للزيارات.');
    } finally {
      setAutoClosing(false);
    }
  };

  const openCorrectionDialog = (record: AttendanceRecord) => {
    setCorrectionTarget(record);
    setCorrectionType(record.visitStatus === 'open' ? 'close_open_visit' : 'general_note');
    setCorrectionReason('');
    setCorrectionSummary('');
    setCorrectionError(null);
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctionTarget || savingCorrection) return;
    if (correctionReason.trim().length < 3) {
      setCorrectionError('يرجى كتابة سبب واضح للتصحيح (3 أحرف على الأقل).');
      return;
    }
    setSavingCorrection(true);
    setCorrectionError(null);
    try {
      const { queuedOffline } = await createAttendanceCorrection(currentUser, {
        record: correctionTarget,
        correctionType,
        reason: correctionReason,
        newSummary: correctionSummary,
      });
      showSuccess(
        queuedOffline
          ? `تم حفظ سجل التصحيح لـ ${correctionTarget.memberName} وسيُزامن عند عودة الاتصال.`
          : `تم تسجيل سجل تصحيح غير قابل للتعديل لحضور ${correctionTarget.memberName} بنجاح.`
      );
      setCorrectionTarget(null);
      void loadHistory();
      void refreshOpenVisits();
      onDataChanged?.();
    } catch (err) {
      setCorrectionError(err instanceof Error ? err.message : 'تعذر حفظ سجل التصحيح.');
    } finally {
      setSavingCorrection(false);
    }
  };

  const handleVoidAttendance = async (reason: string) => {
    if (!voidTarget) return;
    await voidAttendanceRecord(currentUser, voidTarget, reason);
    showSuccess(
      `تم عكس حضور ${voidTarget.memberName}${voidTarget.sessionDeducted ? ' واسترداد الحصة المخصومة' : ''}.`
    );
    void loadHistory();
    void refreshOpenVisits();
    onDataChanged?.();
  };

  const openApprovePointsDialog = (record: AttendanceRecord) => {
    setApprovePointsTarget(record);
    setApprovePointsReason('');
    setApprovePointsAmountRaw('');
    setApprovePointsError(null);
  };

  const handleApprovePointsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvePointsTarget || approvingPoints) return;

    const cleanReason = approvePointsReason.trim();
    if (cleanReason.length < 3) {
      setApprovePointsError('يرجى كتابة سبب واضح لاعتماد النقاط (3 أحرف على الأقل).');
      return;
    }

    let customPoints: number | undefined;
    const rawAmt = approvePointsAmountRaw.trim();
    if (rawAmt !== '') {
      const parsed = Number(rawAmt);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
        setApprovePointsError('عدد النقاط يجب أن يكون عدداً صحيحاً بين 1 و 1000.');
        return;
      }
      customPoints = parsed;
    }

    setApprovingPoints(true);
    setApprovePointsError(null);
    try {
      const res = await approvePointsForAttendanceAdminOnly(
        currentUser,
        approvePointsTarget,
        cleanReason,
        customPoints
      );
      showSuccess(
        res.queuedOffline
          ? `تم اعتماد +${res.awardedPoints} نقطة لـ ${approvePointsTarget.memberName} محلياً وسيُزامن عند عودة الاتصال.`
          : `تم اعتماد +${res.awardedPoints} نقطة لـ ${approvePointsTarget.memberName} بنجاح (الرصيد: ${res.newBalance} نقطة · المستوى: ${POINTS_LEVEL_LABELS_AR[res.newLevel]}).`
      );
      setApprovePointsTarget(null);
      onDataChanged?.();
    } catch (err) {
      setApprovePointsError(err instanceof Error ? err.message : 'تعذر اعتماد نقاط الزيارة.');
    } finally {
      setApprovingPoints(false);
    }
  };

  const todayKey = getCairoTodayKey();
  const todayValidCount = useMemo(
    () => records.filter((r) => r.status === 'valid' && r.checkInDate === todayKey).length,
    [records, todayKey]
  );

  const resolvedSettings = useMemo(() => resolveSystemSettings(settings), [settings]);
  const autoCloseMinutes = useMemo(
    () => parseAutoCloseMinutes(resolvedSettings.autoCloseVisitsTime),
    [resolvedSettings.autoCloseVisitsTime]
  );
  const currentCairoMinutes = getCairoCurrentMinutes();

  const staleOpenVisits = useMemo(
    () =>
      openVisits.filter((v) =>
        isOpenVisitStaleForAutoClose(v, todayKey, currentCairoMinutes, autoCloseMinutes)
      ),
    [openVisits, todayKey, currentCairoMinutes, autoCloseMinutes]
  );

  const liveCrowdStats = useMemo(() => {
    const insideCount = openVisits.filter((v) => v.status === 'open').length;
    const capacity = Math.max(10, resolvedSettings.gymCapacity);
    const pct = Math.min(100, Math.round((insideCount / capacity) * 100));
    let labelAr = 'منخفض · هادئ';
    let badgeClass = 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300';
    let barClass = 'bg-emerald-400';
    if (pct > 90) {
      labelAr = 'ذروة الازدحام';
      badgeClass = 'border-[#A52A2A]/60 bg-[#A52A2A]/20 text-red-300';
      barClass = 'bg-[#A52A2A]';
    } else if (pct > resolvedSettings.crowdMediumMaxPct) {
      labelAr = 'مرتفع · مزدحم نسبياً';
      badgeClass = 'border-amber-500/40 bg-amber-500/15 text-amber-300';
      barClass = 'bg-amber-400';
    } else if (pct > resolvedSettings.crowdLowMaxPct) {
      labelAr = 'متوسط · حركة طبيعية';
      badgeClass = 'border-[#C9A84C]/40 bg-[#C9A84C]/15 text-[#C9A84C]';
      barClass = 'bg-[#C9A84C]';
    }
    return { insideCount, capacity, pct, labelAr, badgeClass, barClass };
  }, [openVisits, resolvedSettings]);

  const openVisitsBySport = useMemo(() => {
    const map = new Map<string, { key: string; name: string; count: number }>();
    for (const v of openVisits) {
      if (v.status !== 'open') continue;
      const key = v.sportId || '__general__';
      const name = v.sportName || 'تدريب عام / بدون نشاط محدد';
      const prev = map.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        map.set(key, { key, name, count: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [openVisits]);

  const filteredLiveVisits = useMemo(() => {
    return openVisits.filter((v) => {
      if (v.status !== 'open') return false;
      const sportKey = v.sportId || '__general__';
      if (liveSportFilter !== 'all' && sportKey !== liveSportFilter) return false;
      if (liveRoleFilter !== 'all' && v.subjectRole !== liveRoleFilter) return false;
      return true;
    });
  }, [openVisits, liveSportFilter, liveRoleFilter]);

  const correctionsByAttendanceId = useMemo(() => {
    const map = new Map<string, AttendanceCorrectionRecord[]>();
    for (const c of corrections) {
      const existing = map.get(c.attendanceId);
      if (existing) {
        existing.push(c);
      } else {
        map.set(c.attendanceId, [c]);
      }
    }
    return map;
  }, [corrections]);

  const traineeStreak = useMemo(
    () => (isTrainee ? computeAttendanceStreak(records) : null),
    [isTrainee, records]
  );

  const traineeCheckedInToday = useMemo(
    () =>
      isTrainee &&
      records.some((r) => r.status === 'valid' && r.checkInDate === todayKey),
    [isTrainee, records, todayKey]
  );

  const filteredEmployeesDesk = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return employeesList;
    return employeesList.filter((e) => {
      const hay = `${e.fullName} ${e.phone || ''} ${e.username || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [employeesList, employeeSearch]);

  const historyDisplayRecords = useMemo(() => {
    if (!isCoach) return records;
    const ownCoachId = getCoachIdForUser(currentUser);
    return records.filter(
      (r) =>
        (r.subjectRole || 'trainee') === 'trainee' &&
        r.memberId !== currentUser.uid &&
        r.memberId !== ownCoachId
    );
  }, [isCoach, records, currentUser]);

  const myShiftStreak = useMemo(
    () => (isShiftRole ? computeAttendanceStreak(myShiftRecords) : null),
    [isShiftRole, myShiftRecords]
  );

  // ============================================================================
  // TRAINEE VIEW (QR Check-In/Out Scanner + Personal QR Card + Streak & History)
  // ============================================================================
  if (isTrainee) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-[#C9A84C]/25 bg-[#0A0A0A] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
                <QrCode className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-black text-white sm:text-xl">تسجيل الحضور وسجلّي</h1>
                <p className="text-xs text-zinc-400">
                  امسح كود QR في الاستقبال لتسجيل دخولك أو انصرافك، أو أبرز بطاقتك الشخصية لموظف الاستقبال
                </p>
              </div>
            </div>

            {myOpenVisit && myOpenVisit.status === 'open' && (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-extrabold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                متواجد داخل الصالة الآن
              </span>
            )}
          </div>
        </div>

        {toast && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-bold text-emerald-300">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <QrScannerCard
              trainee={currentUser}
              settings={settings}
              openVisit={myOpenVisit}
              checkedInToday={traineeCheckedInToday}
              onCheckedIn={(_rec, warning) => {
                showSuccess(warning ? `تم تسجيل حضورك بنجاح. ${warning}` : 'تم تسجيل حضورك بنجاح!');
                void loadHistory();
                onDataChanged?.();
              }}
              onCheckedOut={() => {
                showSuccess('تم تسجيل انصرافك وإغلاق زيارتك بنجاح!');
                void loadHistory();
                onDataChanged?.();
              }}
            />
          </div>
          <div className="lg:col-span-5">
            <PersonalQrCard trainee={currentUser} />
          </div>
        </div>

        {traineeStreak && (
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-3.5 text-center">
              <Flame className="mx-auto h-5 w-5 text-[#C9A84C]" />
              <p className="mt-1 text-xl font-black text-white">
                {traineeStreak.currentStreakDays}
              </p>
              <p className="text-[11px] text-zinc-400">سلسلة أيام</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-3.5 text-center">
              <UserCheck className="mx-auto h-5 w-5 text-emerald-400" />
              <p className="mt-1 text-xl font-black text-white">{traineeStreak.thisMonthCount}</p>
              <p className="text-[11px] text-zinc-400">هذا الشهر</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-3.5 text-center">
              <History className="mx-auto h-5 w-5 text-zinc-300" />
              <p className="mt-1 text-xl font-black text-white">{traineeStreak.totalValidCount}</p>
              <p className="text-[11px] text-zinc-400">إجمالي الحضور</p>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-extrabold text-white">سجل حضوري السابق</h2>
          {loadingRecords ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : records.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">
              لم تسجل أي حضور حتى الآن. امسح رمز QR في الاستقبال في زيارتك القادمة!
            </p>
          ) : (
            <div className="space-y-2">
              {records.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-white" dir="ltr">
                      {r.checkInDate} • {formatCairoDateTime(r.createdAt)}
                    </p>
                    <p className="text-zinc-400">
                      {ATTENDANCE_METHOD_LABELS_AR[r.method]}
                      {r.sessionDeducted ? ` • متبقي ${r.remainingSessionsAfter} حصة` : ''}
                      {r.visitStatus === 'closed' && r.checkOutAt
                        ? ` • انصراف: ${formatCairoDateTime(r.checkOutAt)}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {r.status === 'valid' && r.visitStatus === 'open' && (
                      <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 font-bold text-sky-300">
                        داخل الصالة
                      </span>
                    )}
                    <span
                      className={`rounded-lg px-2 py-0.5 font-bold ${
                        r.status === 'voided'
                          ? 'bg-red-500/15 text-red-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {r.status === 'voided' ? 'ملغي' : 'مسجّل'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // ADMIN, STAFF & COACH VIEW
  // ============================================================================
  const tabs: { id: AttendanceTab; label: string; icon: React.ComponentType<{ className?: string }> }[] =
    isAdminOrStaff
      ? [
          { id: 'desk', label: 'تسجيل حضور (الاستقبال)', icon: UserCheck },
          { id: 'live_board', label: `لوحة المتواجدين الآن (${openVisits.length})`, icon: Activity },
          { id: 'qr_kiosk', label: 'شاشة QR الدوّارة', icon: QrCode },
          ...(currentUser.role === 'staff'
            ? [{ id: 'my_shift' as AttendanceTab, label: 'ورديتي (دخول / انصراف)', icon: Briefcase }]
            : []),
          { id: 'history', label: 'سجل الحضور', icon: History },
          ...(currentUser.role === 'admin'
            ? [{ id: 'coach_plans' as AttendanceTab, label: 'خطط التمرين', icon: ClipboardList }]
            : []),
        ]
      : [
          { id: 'my_shift', label: 'ورديتي والحصص اليوم', icon: Briefcase },
          { id: 'history', label: 'حضور متدربيك', icon: History },
          { id: 'coach_plans', label: 'خطط التمرين والتعليمات', icon: ClipboardList },
        ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#C9A84C]/25 bg-[#0A0A0A] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C9A84C]/15 text-[#C9A84C]">
            <QrCode className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-black text-white sm:text-xl">
              {isCoach ? 'متابعة حضور وخطط متدربيك' : 'نظام الحضور وQR الاستقبال'}
            </h1>
            <p className="text-xs text-zinc-400">
              {isCoach
                ? 'راقب انتظام متدربيك المعيّنين لك وشاركهم خطط التمرين والتعليمات'
                : 'تسجيل دخول وانصراف فوري، مسح QR الشخصي للمتدرب، وفحص الاشتراك وخصم الحصص تلقائياً'}
            </p>
          </div>
        </div>
        {isAdminOrStaff && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-extrabold text-sky-300">
              داخل الصالة الآن: {openVisits.length}
            </span>
            <span className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-extrabold text-emerald-300">
              حضور اليوم: {todayValidCount}
            </span>
          </div>
        )}
      </div>

      {/* Offline Queue Banner for Reception Desk */}
      {isAdminOrStaff && !isOnline && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-extrabold">وضع عدم الاتصال مفعّل للاستقبال</p>
            <p className="mt-0.5 text-[11px] text-amber-200/90">
              يمكنك متابعة تسجيل الحضور والانصراف اليدوي ومسح بطاقة QR الشخصية؛ ستُحفظ السجلات بعلامة «بانتظار المزامنة» وتُرفع تلقائياً فور عودة الإنترنت.
            </p>
          </div>
        </div>
      )}

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-bold text-emerald-300">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                active
                  ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                  : 'border-white/10 bg-[#0D0D0D] text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================================================================== */}
      {/* TAB 1: RECEPTION DESK (Search + Personal QR Scan + Status Card)    */}
      {/* ================================================================== */}
      {activeTab === 'desk' && isAdminOrStaff && (
        <div className="space-y-5">
          {/* Subject Mode Toggle: Trainees vs Coaches & Staff */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDeskSubjectMode('trainee');
                  setSelectedShiftStatus(null);
                }}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-extrabold transition ${
                  deskSubjectMode === 'trainee'
                    ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                    : 'border-white/10 bg-black text-zinc-300 hover:border-white/25'
                }`}
              >
                <Users className="h-4 w-4" />
                المتدربون
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeskSubjectMode('employee');
                  setSelectedEligibility(null);
                }}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-extrabold transition ${
                  deskSubjectMode === 'employee'
                    ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                    : 'border-white/10 bg-black text-zinc-300 hover:border-white/25'
                }`}
              >
                <Briefcase className="h-4 w-4" />
                المدربون والموظفون (الورديات)
              </button>
            </div>
            <span className="text-[11px] text-zinc-400">
              {deskSubjectMode === 'trainee'
                ? 'تسجيل دخول المتدربين وفحص الاشتراكات وخصم الحصص'
                : 'تسجيل حضور وانصراف ورديات المدربين وموظفي الاستقبال'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Search + Personal QR Scan Column */}
            <div className="space-y-3 lg:col-span-7">
              <div className="flex flex-col gap-2 rounded-2xl border border-white/10 bg-[#0D0D0D] p-3.5 sm:flex-row">
                {deskSubjectMode === 'trainee' ? (
                  <form
                    onSubmit={handleMemberSearchSubmit}
                    className="flex flex-1 flex-col gap-2 sm:flex-row"
                  >
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="text"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="ابحث بالاسم، الهاتف (010...)، أو اسم المستخدم..."
                        className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searchingMembers}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 text-sm font-extrabold text-black hover:bg-[#d8b95c]"
                    >
                      {searchingMembers ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                      بحث
                    </button>
                  </form>
                ) : (
                  <div className="flex flex-1 items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="text"
                        value={employeeSearch}
                        onChange={(e) => setEmployeeSearch(e.target.value)}
                        placeholder="ابحث عن مدرب أو موظف استقبال بالاسم أو الهاتف..."
                        className="min-h-[44px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadDeskEmployees()}
                      disabled={loadingEmployees}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-black px-3 text-xs font-bold text-zinc-200 hover:border-[#C9A84C]"
                      aria-label="تحديث قائمة الفريق"
                    >
                      <RefreshCw className={`h-4 w-4 ${loadingEmployees ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (showPersonalQrScanner) {
                      stopStaffCamera();
                      setShowPersonalQrScanner(false);
                    } else {
                      setShowPersonalQrScanner(true);
                      setPersonalQrError(null);
                    }
                  }}
                  className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-extrabold transition ${
                    showPersonalQrScanner
                      ? 'border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]'
                      : 'border-white/15 bg-black text-zinc-200 hover:border-[#C9A84C]'
                  }`}
                >
                  <ScanLine className="h-4 w-4" />
                  مسح QR الشخصي
                </button>
              </div>

              {/* Staff Personal QR Scanner Drawer */}
              {showPersonalQrScanner && (
                <div className="space-y-3 rounded-2xl border border-[#C9A84C]/40 bg-[#0A0A0A] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ScanLine className="h-5 w-5 text-[#C9A84C]" />
                      <div>
                        <h3 className="text-sm font-extrabold text-white">
                          مسح بطاقة QR الشخصية للمتدرب
                        </h3>
                        <p className="text-[11px] text-zinc-400">
                          وجّه الكاميرا لبطاقة QR على هاتف المتدرب أو الصق الرمز يدوياً
                        </p>
                      </div>
                    </div>
                  </div>

                  {personalQrError && (
                    <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-2.5 text-xs text-red-300">
                      {personalQrError}
                    </div>
                  )}

                  {personalQrCameraActive ? (
                    <div className="space-y-2.5">
                      <div className="relative mx-auto aspect-square max-w-[240px] overflow-hidden rounded-2xl border-2 border-[#C9A84C] bg-black">
                        <video
                          ref={staffVideoRef}
                          playsInline
                          muted
                          className="h-full w-full object-cover"
                        />
                        <div className="pointer-events-none absolute inset-5 rounded-xl border-2 border-dashed border-[#C9A84C]/80" />
                      </div>
                      <canvas ref={staffCanvasRef} className="hidden" />
                      <button
                        type="button"
                        onClick={stopStaffCamera}
                        className="mx-auto flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 px-3 text-xs font-bold text-zinc-300 hover:bg-white/5"
                      >
                        <CameraOff className="h-4 w-4" />
                        إيقاف الكاميرا
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startStaffCamera()}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c]"
                    >
                      <Camera className="h-4 w-4" />
                      فتح الكاميرا لمسح بطاقة المتدرب
                    </button>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (personalQrManualInput.trim()) {
                        void handlePersonalQrPayload(personalQrManualInput);
                      }
                    }}
                    className="flex flex-col gap-2 sm:flex-row"
                  >
                    <input
                      type="text"
                      dir="ltr"
                      value={personalQrManualInput}
                      onChange={(e) => setPersonalQrManualInput(e.target.value)}
                      placeholder="LSG-MEMBER:..."
                      className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-black px-3 font-mono text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!personalQrManualInput.trim()}
                      className="min-h-[42px] rounded-xl border border-[#C9A84C]/50 bg-[#C9A84C]/15 px-4 text-xs font-extrabold text-[#C9A84C] hover:bg-[#C9A84C]/25 disabled:opacity-50"
                    >
                      تحقق من البطاقة
                    </button>
                  </form>
                </div>
              )}

              {deskSubjectMode === 'trainee' ? (
                searchingMembers ? (
                  <div className="flex justify-center rounded-2xl border border-white/10 bg-[#0D0D0D] py-12">
                    <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
                  </div>
                ) : memberResults.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-12 text-center text-sm text-zinc-500">
                    لا يوجد أعضاء مطابقون لبحثك.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {memberResults.map((m) => {
                      const selected = selectedEligibility?.member.id === m.id;
                      const checkedToday = m.lastAttendanceAt === todayKey;
                      const isInsideNow = openVisitByMemberId.has(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => void handleSelectMember(m, 'manual')}
                          className={`rounded-2xl border p-3.5 text-right transition ${
                            selected
                              ? 'border-[#C9A84C] bg-[#C9A84C]/10'
                              : 'border-white/10 bg-[#0D0D0D] hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-extrabold text-white">{m.fullName}</p>
                              <p className="text-xs text-zinc-400" dir="ltr">
                                {m.phone || m.username}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold ${getSubscriptionStatusColor(
                                m.subscriptionStatus
                              )}`}
                            >
                              {SUBSCRIPTION_STATUS_LABELS_AR[m.subscriptionStatus]}
                            </span>
                          </div>
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-400">
                            <span>الحضور: {m.attendanceCount || 0}</span>
                            {isInsideNow ? (
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-bold text-sky-300">
                                داخل الصالة الآن
                              </span>
                            ) : checkedToday ? (
                              <span className="font-bold text-emerald-400">حضر اليوم ✓</span>
                            ) : null}
                            {m.totalDebtEgp > 0 && (
                              <span className="font-bold text-red-300">
                                متبقي {formatEGP(m.totalDebtEgp)}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : loadingEmployees ? (
                <div className="flex justify-center rounded-2xl border border-white/10 bg-[#0D0D0D] py-12">
                  <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
                </div>
              ) : filteredEmployeesDesk.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-12 text-center text-sm text-zinc-500">
                  لا يوجد مدربون أو موظفو استقبال مطابقون للبحث.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {filteredEmployeesDesk.map((emp) => {
                    const selected = selectedShiftStatus?.employee.uid === emp.uid;
                    const isInsideNow = openVisitByMemberId.has(emp.uid);
                    return (
                      <button
                        key={emp.uid}
                        type="button"
                        onClick={() => void handleSelectEmployee(emp, 'manual')}
                        className={`rounded-2xl border p-3.5 text-right transition ${
                          selected
                            ? 'border-[#C9A84C] bg-[#C9A84C]/10'
                            : 'border-white/10 bg-[#0D0D0D] hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-extrabold text-white">
                              {emp.fullName}
                            </p>
                            <p className="text-xs text-zinc-400" dir="ltr">
                              {emp.phone || emp.username}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                              emp.role === 'coach'
                                ? 'bg-[#C9A84C]/15 text-[#C9A84C]'
                                : 'bg-sky-500/15 text-sky-300'
                            }`}
                          >
                            {emp.role === 'coach' ? 'مدرب' : 'موظف استقبال'}
                          </span>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between text-[11px]">
                          <span className="text-zinc-400">تسجيل وردية</span>
                          {isInsideNow ? (
                            <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-300">
                              في الوردية الآن ✓
                            </span>
                          ) : (
                            <span className="text-zinc-500">غير مسجل دخول</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Confirmation Card (Trainee Subscription OR Employee Shift) */}
            <div className="lg:col-span-5">
              {deskSubjectMode === 'employee' ? (
                <div className="sticky top-20 rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-white">تأكيد حضور / انصراف الوردية</h2>
                    {selectedShiftStatus && (
                      <span className="rounded-lg bg-[#C9A84C]/15 px-2.5 py-0.5 text-[11px] font-extrabold text-[#C9A84C]">
                        {selectedShiftStatus.employee.role === 'coach' ? 'مدرب' : 'موظف استقبال'}
                      </span>
                    )}
                  </div>

                  {checkingShiftStatus ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                      <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
                      جاري فحص حالة الوردية الحالية...
                    </div>
                  ) : !selectedShiftStatus ? (
                    <div className="py-12 text-center text-xs text-zinc-500">
                      اختر مدرباً أو موظف استقبال من القائمة أو امسح بطاقة QR الشخصية لتسجيل حضوره أو انصرافه.
                    </div>
                  ) : (
                    <div className="mt-4 space-y-4">
                      <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5">
                        <p className="text-base font-black text-white">
                          {selectedShiftStatus.employee.fullName}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-300">
                          الوظيفة:{' '}
                          {selectedShiftStatus.employee.role === 'coach' ? 'مدرب صالة' : 'موظف استقبال'} •
                          الطريقة: {ATTENDANCE_METHOD_LABELS_AR[selectedShiftMethod]}
                        </p>
                      </div>

                      {selectedShiftStatus.hasOpenVisit && selectedShiftStatus.openVisit ? (
                        <div className="space-y-3 rounded-xl border border-sky-500/45 bg-sky-500/10 p-3.5">
                          <div className="flex items-start gap-2 text-xs font-bold text-sky-200">
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                            <div>
                              <p>
                                مسجّل في وردية مفتوحة حالياً (وردية #{selectedShiftStatus.openVisit.visitSeq})
                              </p>
                              <p className="mt-0.5 text-[11px] text-sky-300/90">
                                وقت الحضور:{' '}
                                <span dir="ltr">
                                  {formatCairoDateTime(selectedShiftStatus.openVisit.checkedInAt)}
                                </span>
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              selectedShiftStatus.openVisit &&
                              void handleStaffCheckOut(selectedShiftStatus.openVisit)
                            }
                            disabled={checkingOutId === selectedShiftStatus.employee.uid}
                            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 text-sm font-extrabold text-black transition hover:bg-sky-300 disabled:opacity-50"
                          >
                            {checkingOutId === selectedShiftStatus.employee.uid ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <LogOut className="h-4 w-4" />
                            )}
                            تسجيل انصراف الوردية الآن
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleConfirmEmployeeShiftCheckIn()}
                          disabled={checkingInEmployee}
                          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 text-sm font-extrabold text-black transition hover:bg-[#d8b95c] disabled:opacity-50"
                        >
                          {checkingInEmployee ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-5 w-5" />
                          )}
                          تأكيد حضور الوردية (#{selectedShiftStatus.nextVisitSeq})
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
              <div className="sticky top-20 rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white">تأكيد الدخول وفحص الاشتراك</h2>
                  {selectedEligibility && (
                    <span
                      className={`rounded-lg px-2.5 py-0.5 text-[11px] font-extrabold ${
                        selectedEligibility.alertTier === 'green'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : selectedEligibility.alertTier === 'yellow'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-red-500/20 text-red-300'
                      }`}
                    >
                      {selectedEligibility.alertTier === 'green'
                        ? 'حالة خضراء: نشط'
                        : selectedEligibility.alertTier === 'yellow'
                          ? 'حالة صفراء: تنبيه'
                          : 'حالة حمراء: غير ساري'}
                    </span>
                  )}
                </div>

                {checkingEligibility ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                    <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
                    جاري فحص حالة الاشتراك والزيارة الحالية...
                  </div>
                ) : !selectedEligibility ? (
                  <div className="py-12 text-center text-xs text-zinc-500">
                    اختر عضواً من القائمة أو امسح بطاقة QR الشخصية لفحص اشتراكه وتسجيل حضوره أو انصرافه فوراً.
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    {/* Instant Color-Coded Member Card */}
                    <div
                      className={`rounded-xl border p-3.5 ${
                        selectedEligibility.alertTier === 'green'
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : selectedEligibility.alertTier === 'yellow'
                            ? 'border-amber-500/40 bg-amber-500/10'
                            : 'border-red-500/40 bg-red-500/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-base font-black text-white">
                            {selectedEligibility.member.fullName}
                          </p>
                          <p className="text-[11px] text-zinc-300">
                            الطريقة: {ATTENDANCE_METHOD_LABELS_AR[selectedCheckInMethod]}
                          </p>
                        </div>
                        <span
                          className={`rounded-lg px-2.5 py-0.5 text-xs font-bold ${getSubscriptionStatusColor(
                            selectedEligibility.liveStatus
                          )}`}
                        >
                          {SUBSCRIPTION_STATUS_LABELS_AR[selectedEligibility.liveStatus]}
                        </span>
                      </div>
                      {selectedEligibility.subscription ? (
                        <div className="mt-2.5 space-y-1 text-xs text-zinc-300">
                          <p>الباقة: {selectedEligibility.subscription.planName}</p>
                          <p>
                            تاريخ الانتهاء:{' '}
                            <span dir="ltr">{selectedEligibility.subscription.endDate}</span>
                          </p>
                          {selectedEligibility.subscription.type === 'sessions' && (
                            <p className="font-bold text-[#C9A84C]">
                              الحصص المتبقية قبل الدخول: {selectedEligibility.remainingSessionsBefore}{' '}
                              (سيتم خصم 1 حصة تلقائياً)
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-zinc-400">لا يوجد اشتراك فعّال مرتبط.</p>
                      )}
                    </div>

                    {/* Open Visit Lock — Prevent Double Check-In & Offer One-Tap Check-Out */}
                    {selectedEligibility.hasOpenVisit && selectedEligibility.openVisit ? (
                      <div className="space-y-3 rounded-xl border border-sky-500/45 bg-sky-500/10 p-3.5">
                        <div className="flex items-start gap-2 text-xs font-bold text-sky-200">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                          <div>
                            <p>هذا العضو مسجّل دخوله حالياً (زيارة مفتوحة #{selectedEligibility.openVisit.visitSeq})</p>
                            <p className="mt-0.5 text-[11px] text-sky-300/90">
                              وقت الدخول:{' '}
                              <span dir="ltr">
                                {formatCairoDateTime(selectedEligibility.openVisit.checkedInAt)}
                              </span>
                            </p>
                            <p className="mt-1 text-[11px] text-zinc-300">
                              يمنع النظام تسجيل دخول مزدوج قبل إغلاق الزيارة الحالية.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            selectedEligibility.openVisit &&
                            void handleStaffCheckOut(selectedEligibility.openVisit)
                          }
                          disabled={checkingOutId === selectedEligibility.member.id}
                          className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 text-sm font-extrabold text-black transition hover:bg-sky-300 disabled:opacity-50"
                        >
                          {checkingOutId === selectedEligibility.member.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <LogOut className="h-4 w-4" />
                          )}
                          تسجيل انصراف الآن وإغلاق الزيارة
                        </button>
                      </div>
                    ) : (
                      <>
                        {selectedEligibility.alreadyCheckedInToday && (
                          <div className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs font-bold text-amber-200">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            تنبيه: العضو سجل زيارة سابقة اليوم وأتم انصرافه — هذه زيارة جديدة (#{selectedEligibility.nextVisitSeq}).
                          </div>
                        )}

                        {selectedEligibility.isWarning && selectedEligibility.warningMessage && (
                          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>{selectedEligibility.warningMessage}</span>
                          </div>
                        )}

                        {!selectedEligibility.canEnterNormally && (
                          <div className="space-y-3 rounded-xl border border-red-500/45 bg-red-500/10 p-3.5">
                            <div className="flex items-start gap-2 text-xs font-bold text-red-300">
                              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                              <div>
                                <p>الدخول غير مسموح تلقائياً: {selectedEligibility.blockReason}</p>
                                <p className="mt-1 text-[11px] text-zinc-300">
                                  إعداد النادي الحالي:{' '}
                                  {selectedEligibility.expiredCheckInMode === 'allow_with_warning'
                                    ? 'السماح مع تحذير وتوثيق السبب'
                                    : 'منع الدخول إلا باستثناء موثّق'}
                                </p>
                              </div>
                            </div>

                            <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-zinc-200">
                              <input
                                type="checkbox"
                                checked={overrideEnabled}
                                onChange={(e) => setOverrideEnabled(e.target.checked)}
                                className="h-4 w-4 rounded accent-[#A52A2A]"
                              />
                              السماح بدخول استثنائي (يُسجل باسمك في سجل التدقيق)
                            </label>

                            {overrideEnabled && (
                              <input
                                type="text"
                                value={overrideReason}
                                onChange={(e) => setOverrideReason(e.target.value)}
                                placeholder="سبب الدخول الاستثنائي (إلزامي، مثال: سيجدد غداً)"
                                className="min-h-[42px] w-full rounded-xl border border-red-400/40 bg-black px-3 text-xs text-white placeholder-zinc-500"
                              />
                            )}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleConfirmManualCheckIn()}
                          disabled={
                            checkingIn ||
                            (!selectedEligibility.canEnterNormally &&
                              (!overrideEnabled || overrideReason.trim().length < 3))
                          }
                          className={`inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold transition disabled:opacity-50 ${
                            selectedEligibility.canEnterNormally
                              ? 'bg-[#C9A84C] text-black hover:bg-[#d8b95c]'
                              : 'bg-[#A52A2A] text-white hover:bg-[#b83232]'
                          }`}
                        >
                          {checkingIn ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-5 w-5" />
                          )}
                          {selectedEligibility.canEnterNormally
                            ? selectedEligibility.willDeductSession
                              ? 'تسجيل الحضور وخصم حصة'
                              : 'تأكيد تسجيل الحضور'
                            : 'تأكيد الدخول الاستثنائي'}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              )}
            </div>
          </div>

          {/* Currently Inside Open Visits Quick Check-Out Strip */}
          {openVisits.length > 0 && (
            <div className="rounded-2xl border border-sky-500/25 bg-[#0D0D0D] p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-sky-400" />
                  <h3 className="text-sm font-extrabold text-white">
                    المتواجدون داخل الصالة الآن ({openVisits.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshOpenVisits()}
                  className="text-xs font-bold text-[#C9A84C] hover:underline"
                >
                  تحديث القائمة
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {openVisits.slice(0, 12).map((v) => (
                  <div
                    key={v.memberId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-white">{v.subjectName}</p>
                      <p className="text-[11px] text-zinc-400" dir="ltr">
                        دخول: {formatCairoDateTime(v.checkedInAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleStaffCheckOut(v)}
                      disabled={checkingOutId === v.memberId}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                    >
                      {checkingOutId === v.memberId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <LogOut className="h-3.5 w-3.5" />
                      )}
                      انصراف
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB 1B: LIVE ATTENDANCE BOARD (Who is inside now + Sport breakdown)*/}
      {/* ================================================================== */}
      {activeTab === 'live_board' && isAdminOrStaff && (
        <div className="space-y-4">
          {/* Crowd Occupancy + Auto-Close Banner */}
          <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-extrabold text-white">
                    المتواجدون داخل الصالة الآن
                  </h2>
                  <span
                    className={`rounded-lg border px-2.5 py-0.5 text-[11px] font-extrabold ${liveCrowdStats.badgeClass}`}
                  >
                    {liveCrowdStats.labelAr} ({liveCrowdStats.pct}%)
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  العدد الفعلي: <strong className="text-white">{liveCrowdStats.insideCount}</strong> من أصل{' '}
                  <strong className="text-zinc-200">{liveCrowdStats.capacity}</strong> (السعة القصوى المحددة بالإعدادات)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshOpenVisits()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-black px-3.5 text-xs font-bold text-zinc-200 hover:border-[#C9A84C]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  تحديث اللوحة
                </button>
                <button
                  type="button"
                  onClick={() => void handleAutoCloseForgotten()}
                  disabled={autoClosing || staleOpenVisits.length === 0}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25 disabled:opacity-45"
                >
                  {autoClosing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Clock className="h-3.5 w-3.5" />
                  )}
                  <span>
                    إغلاق الزيارات المنسية تلقائياً ({staleOpenVisits.length})
                  </span>
                </button>
              </div>
            </div>

            {/* Occupancy progress bar */}
            <div className="space-y-1.5">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-900">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${liveCrowdStats.barClass}`}
                  style={{ width: `${liveCrowdStats.pct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>
                  موعد الإغلاق التلقائي المحدد: <strong className="text-zinc-200" dir="ltr">{resolvedSettings.autoCloseVisitsTime}</strong> (توقيت القاهرة)
                </span>
                {staleOpenVisits.length > 0 && (
                  <span className="font-bold text-amber-300">
                    يوجد {staleOpenVisits.length} زيارة مفتوحة متأخرة من أيام سابقة أو بعد وقت الإغلاق
                  </span>
                )}
              </div>
            </div>

            {/* Sport Breakdown + Role Filters */}
            <div className="flex flex-col gap-2.5 border-t border-white/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLiveSportFilter('all')}
                  className={`min-h-[34px] rounded-xl border px-3 text-xs font-bold transition ${
                    liveSportFilter === 'all'
                      ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                      : 'border-white/10 bg-black text-zinc-300 hover:border-white/25'
                  }`}
                >
                  كل الأنشطة ({liveCrowdStats.insideCount})
                </button>
                {openVisitsBySport.map((sp) => (
                  <button
                    key={sp.key}
                    type="button"
                    onClick={() => setLiveSportFilter(sp.key)}
                    className={`min-h-[34px] rounded-xl border px-3 text-xs font-bold transition ${
                      liveSportFilter === sp.key
                        ? 'border-[#C9A84C] bg-[#C9A84C] text-black'
                        : 'border-white/10 bg-black text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    {sp.name} ({sp.count})
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(['all', 'trainee', 'coach', 'staff'] as const).map((rKey) => (
                  <button
                    key={rKey}
                    type="button"
                    onClick={() => setLiveRoleFilter(rKey)}
                    className={`min-h-[34px] rounded-xl border px-2.5 text-[11px] font-bold transition ${
                      liveRoleFilter === rKey
                        ? 'border-sky-400 bg-sky-400/20 text-sky-200'
                        : 'border-white/10 bg-black text-zinc-400 hover:text-white'
                    }`}
                  >
                    {rKey === 'all' ? 'كل الأدوار' : SUBJECT_ROLE_LABELS_AR[rKey]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredLiveVisits.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-14 text-center">
              <Users className="mx-auto h-10 w-10 text-zinc-600" />
              <p className="mt-2 text-sm font-bold text-zinc-400">
                {openVisits.length === 0
                  ? 'لا يوجد أعضاء متواجدون داخل الصالة حالياً.'
                  : 'لا يوجد متواجدون مطابقون لفلاتر النشاط/الدور المحددة.'}
              </p>
            </div>
          ) : (
            <>
              {/* Cards < lg */}
              <div className="grid grid-cols-1 gap-3 lg:hidden">
                {filteredLiveVisits.map((v) => {
                  const isStale = isOpenVisitStaleForAutoClose(
                    v,
                    todayKey,
                    currentCairoMinutes,
                    autoCloseMinutes
                  );
                  return (
                    <div
                      key={v.memberId}
                      className={`rounded-2xl border bg-[#0D0D0D] p-4 ${
                        isStale ? 'border-amber-500/45' : 'border-white/10'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-extrabold text-white">
                            {v.subjectName}
                          </p>
                          <p className="mt-0.5 text-xs text-zinc-400">
                            {v.sportName || 'تدريب عام'} • زيارة #{v.visitSeq}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-lg bg-sky-500/15 px-2 py-0.5 text-[11px] font-bold text-sky-300">
                          {SUBJECT_ROLE_LABELS_AR[v.subjectRole] || 'متدرب'}
                        </span>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300">
                        <span dir="ltr">{formatCairoDateTime(v.checkedInAt)}</span>
                        <span className="font-bold text-[#C9A84C]">
                          {formatElapsedDurationAr(v.checkedInAt)}
                        </span>
                      </div>

                      {isStale && (
                        <p className="mt-2 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300">
                          تجاوزت موعد الإغلاق التلقائي ({v.checkInDate})
                        </p>
                      )}

                      <div className="mt-3 flex justify-end border-t border-white/10 pt-2.5">
                        <button
                          type="button"
                          onClick={() => void handleStaffCheckOut(v)}
                          disabled={checkingOutId === v.memberId}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          {checkingOutId === v.memberId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <LogOut className="h-3.5 w-3.5" />
                          )}
                          تسجيل انصراف الآن
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Table lg+ */}
              <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-[#0D0D0D] lg:block">
                <table className="w-full text-right text-sm">
                  <thead className="border-b border-white/10 bg-black/50 text-xs text-zinc-400">
                    <tr>
                      <th className="px-4 py-3">الاسم</th>
                      <th className="px-4 py-3">الدور</th>
                      <th className="px-4 py-3">النشاط</th>
                      <th className="px-4 py-3">وقت الدخول</th>
                      <th className="px-4 py-3">المدة</th>
                      <th className="px-4 py-3">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredLiveVisits.map((v) => {
                      const isStale = isOpenVisitStaleForAutoClose(
                        v,
                        todayKey,
                        currentCairoMinutes,
                        autoCloseMinutes
                      );
                      return (
                        <tr key={v.memberId} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <p className="font-bold text-white">{v.subjectName}</p>
                            <p className="text-[11px] text-zinc-500">زيارة #{v.visitSeq}</p>
                          </td>
                          <td className="px-4 py-3">
                            <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 text-xs font-bold text-sky-300">
                              {SUBJECT_ROLE_LABELS_AR[v.subjectRole] || 'متدرب'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-zinc-300">
                            {v.sportName || 'تدريب عام'}
                          </td>
                          <td className="px-4 py-3 text-xs text-zinc-300">
                            <span dir="ltr">{formatCairoDateTime(v.checkedInAt)}</span>
                            {isStale && (
                              <span className="mr-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                منسية ({v.checkInDate})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-bold text-[#C9A84C]">
                            {formatElapsedDurationAr(v.checkedInAt)}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => void handleStaffCheckOut(v)}
                              disabled={checkingOutId === v.memberId}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                            >
                              {checkingOutId === v.memberId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <LogOut className="h-3.5 w-3.5" />
                              )}
                              انصراف
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB 2: ROTATING RECEPTION QR KIOSK (Admin & Staff)                 */}
      {/* ================================================================== */}
      {activeTab === 'qr_kiosk' && isAdminOrStaff && (
        <ReceptionQrKiosk
          actor={currentUser}
          gymName={gymName}
          todayCheckInsCount={todayValidCount}
          settings={settings}
        />
      )}

      {/* ================================================================== */}
      {/* TAB 2B: COACH & STAFF MY SHIFT (QR Check-In/Out + Class Feed)      */}
      {/* ================================================================== */}
      {activeTab === 'my_shift' && isShiftRole && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <QrScannerCard
                trainee={currentUser}
                settings={settings}
                openVisit={myOpenVisit}
                onCheckedIn={() => {
                  showSuccess('تم تسجيل حضور ورديتك بنجاح!');
                  void loadHistory();
                  if (isCoach) void loadCoachFeed(coachFeedDate);
                  onDataChanged?.();
                }}
                onCheckedOut={() => {
                  showSuccess('تم تسجيل انصراف ورديتك بنجاح!');
                  void loadHistory();
                  onDataChanged?.();
                }}
              />
            </div>
            <div className="lg:col-span-5">
              <PersonalQrCard trainee={currentUser} />
            </div>
          </div>

          {myShiftStreak && (
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
              <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-3.5 text-center">
                <Flame className="mx-auto h-5 w-5 text-[#C9A84C]" />
                <p className="mt-1 text-xl font-black text-white">
                  {myShiftStreak.currentStreakDays}
                </p>
                <p className="text-[11px] text-zinc-400">سلسلة أيام العمل</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-3.5 text-center">
                <UserCheck className="mx-auto h-5 w-5 text-emerald-400" />
                <p className="mt-1 text-xl font-black text-white">{myShiftStreak.thisMonthCount}</p>
                <p className="text-[11px] text-zinc-400">ورديات هذا الشهر</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-3.5 text-center">
                <History className="mx-auto h-5 w-5 text-zinc-300" />
                <p className="mt-1 text-xl font-black text-white">{myShiftStreak.totalValidCount}</p>
                <p className="text-[11px] text-zinc-400">إجمالي الورديات</p>
              </div>
            </div>
          )}

          {/* Coach Scheduled Classes Held -> Payroll Commission Feed */}
          {isCoach && (
            <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#0D0D0D] p-4 sm:p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-5 w-5 text-[#C9A84C]" />
                    <h2 className="text-sm font-extrabold text-white sm:text-base">
                      حصصي المجدولة وتوثيق التنفيذ للرواتب
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    يُعتمد تنفيذ الحصة في عمولات الرواتب عند تحقق حضور ورديتك وتنفيذ الحصة المجدولة.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    dir="ltr"
                    value={coachFeedDate}
                    onChange={(e) => setCoachFeedDate(e.target.value)}
                    className="min-h-[40px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void loadCoachFeed(coachFeedDate)}
                    disabled={loadingCoachFeed}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingCoachFeed ? 'animate-spin' : ''}`} />
                    تحديث
                  </button>
                </div>
              </div>

              {loadingCoachFeed ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
                </div>
              ) : !coachDayFeed || coachDayFeed.items.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-black/50 p-6 text-center text-xs text-zinc-400">
                  لا توجد حصص مجدولة مسندة إليك في هذا التاريخ ({coachFeedDate}).
                </div>
              ) : (
                <div className="space-y-2.5">
                  {!coachDayFeed.validShiftRecord && (
                    <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                      <span>
                        يلزم وجود سجل حضور وردية صالح في <span dir="ltr">{coachFeedDate}</span> لتوثيق الحصص مباشرة، كما يمكن لمدير النظام المزامنة والتعديل من قسم الرواتب.
                      </span>
                    </div>
                  )}

                  {coachDayFeed.items.map((item) => (
                    <div
                      key={item.gymClass.id}
                      className="flex flex-col gap-3 rounded-xl border border-white/10 bg-black/50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-extrabold text-white">{item.gymClass.title}</p>
                          <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-300">
                            {item.gymClass.sportName}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              item.deliveredRecord?.status === 'completed'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : item.deliveredRecord?.status === 'voided'
                                  ? 'bg-red-500/15 text-red-300'
                                  : item.canConfirm
                                    ? 'bg-[#C9A84C]/15 text-[#C9A84C]'
                                    : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {item.statusLabelAr}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          الوقت:{' '}
                          <span dir="ltr">
                            {item.gymClass.startTime} - {item.gymClass.endTime}
                          </span>
                          {item.gymClass.room ? ` • القاعة: ${item.gymClass.room}` : ''}
                        </p>
                      </div>

                      {item.canConfirm && (
                        <button
                          type="button"
                          onClick={() => void handleConfirmCoachDeliveredClass(item)}
                          disabled={confirmingClassId === item.gymClass.id}
                          className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50"
                        >
                          {confirmingClassId === item.gymClass.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          توثيق تنفيذ الحصة في الرواتب
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Own Shift Attendance History */}
          <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-extrabold text-white">سجل وردياتي</h2>
            {myShiftRecords.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">
                لا توجد سجلات وردية مسجّلة حتى الآن. امسح رمز QR الاستقبال عند بداية ورديتك!
              </p>
            ) : (
              <div className="space-y-2">
                {myShiftRecords.slice(0, 20).map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-bold text-white" dir="ltr">
                        {r.checkInDate} • {formatCairoDateTime(r.createdAt)}
                      </p>
                      <p className="text-zinc-400">
                        {ATTENDANCE_METHOD_LABELS_AR[r.method]} • وردية #{r.visitSeq}
                        {(r.visitStatus === 'closed' || r.visitStatus === 'auto_closed') && r.checkOutAt
                          ? ` • انصراف: ${formatCairoDateTime(r.checkOutAt)}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {r.status === 'valid' && r.visitStatus === 'open' && (
                        <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 font-bold text-sky-300">
                          وردية مفتوحة
                        </span>
                      )}
                      {r.visitStatus === 'auto_closed' && (
                        <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300">
                          إغلاق تلقائي
                        </span>
                      )}
                      <span
                        className={`rounded-lg px-2 py-0.5 font-bold ${
                          r.status === 'voided'
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {r.status === 'voided' ? 'ملغي' : 'مسجّل'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB 3: ATTENDANCE HISTORY (Admin, Staff, Coach)                    */}
      {/* ================================================================== */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="بحث بالاسم، الهاتف، أو النشاط..."
                  className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black pr-9 pl-3 text-xs text-white placeholder-zinc-500"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <label className="shrink-0 text-[11px] font-bold text-zinc-400">من</label>
                <input
                  type="date"
                  dir="ltr"
                  value={dateFromFilter}
                  onChange={(e) => setDateFromFilter(e.target.value)}
                  className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-black px-2.5 text-xs text-white"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <label className="shrink-0 text-[11px] font-bold text-zinc-400">إلى</label>
                <input
                  type="date"
                  dir="ltr"
                  value={dateToFilter}
                  onChange={(e) => setDateToFilter(e.target.value)}
                  className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-black px-2.5 text-xs text-white"
                />
              </div>

              <select
                value={methodFilter}
                onChange={(e) =>
                  setMethodFilter(e.target.value as 'all' | 'qr' | 'personal_qr' | 'manual')
                }
                className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white"
              >
                <option value="all">كل طرق الدخول</option>
                <option value="qr">مسح QR الكيوسك / الرمز</option>
                <option value="personal_qr">مسح QR الشخصي بالاستقبال</option>
                <option value="manual">تسجيل يدوي</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={sportFilter}
                onChange={(e) => setSportFilter(e.target.value)}
                className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white"
              >
                <option value="all">كل الأنشطة الرياضية</option>
                {sportsList.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name}
                  </option>
                ))}
              </select>

              {isAdminOrStaff && (
                <select
                  value={coachFilter}
                  onChange={(e) => setCoachFilter(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white"
                >
                  <option value="all">كل المدربين</option>
                  {coachesList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName}
                    </option>
                  ))}
                </select>
              )}

              {isAdminOrStaff && (
                <select
                  value={subjectRoleFilter}
                  onChange={(e) =>
                    setSubjectRoleFilter(e.target.value as 'all' | AttendanceSubjectRole)
                  }
                  className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white"
                >
                  <option value="all">كل الأدوار (متدربون وفريق العمل)</option>
                  <option value="trainee">المتدربون فقط</option>
                  <option value="coach">المدربون فقط</option>
                  <option value="staff">موظفو الاستقبال فقط</option>
                </select>
              )}

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as AttendanceStatusFilter)}
                className="min-h-[42px] rounded-xl border border-white/15 bg-black px-3 text-xs text-white"
              >
                <option value="all">كل الحالات</option>
                <option value="valid">سجلات صالحة</option>
                <option value="open">داخل الصالة (زيارة مفتوحة)</option>
                <option value="closed">مغلقة (تم الانصراف)</option>
                <option value="auto_closed">إغلاق تلقائي</option>
                <option value="override">دخول استثنائي</option>
                <option value="voided">ملغاة (معكوسة)</option>
                <option value="offline">مسجلة بدون إنترنت</option>
              </select>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (dateFromFilter || dateToFilter) {
                      setDateFromFilter('');
                      setDateToFilter('');
                    } else {
                      setDateFromFilter(todayKey);
                      setDateToFilter(todayKey);
                    }
                  }}
                  className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-black px-2.5 text-xs font-bold text-zinc-300 hover:border-[#C9A84C]"
                >
                  {dateFromFilter || dateToFilter ? 'كل التواريخ' : 'اليوم فقط'}
                </button>
                <button
                  type="button"
                  onClick={() => void loadHistory()}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingRecords ? 'animate-spin' : ''}`} />
                  تحديث
                </button>
              </div>
            </div>
          </div>

          {loadingRecords ? (
            <div className="flex justify-center rounded-2xl border border-white/10 bg-[#0D0D0D] py-14">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : historyDisplayRecords.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-14 text-center text-sm text-zinc-500">
              لا توجد سجلات حضور مطابقة للفلاتر الحالية.
            </div>
          ) : (
            <>
              {/* Cards < lg */}
              <div className="grid grid-cols-1 gap-3 lg:hidden">
                {historyDisplayRecords.map((r) => {
                  const rowCorrections = correctionsByAttendanceId.get(r.id) ?? [];
                  const recRole = r.subjectRole || 'trainee';
                  return (
                    <div key={r.id} className="rounded-2xl border border-white/10 bg-[#0D0D0D] p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-extrabold text-white">{r.memberName}</p>
                            {recRole !== 'trainee' && (
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                                {SUBJECT_ROLE_LABELS_AR[recRole]}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-400">
                            {formatCairoDateTime(r.createdAt)} • {ATTENDANCE_METHOD_LABELS_AR[r.method]}
                          </p>
                          {r.sportName && (
                            <span className="mt-1 inline-block rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-bold text-zinc-200">
                              {r.sportName}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span
                            className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                              r.status === 'voided'
                                ? 'bg-red-500/15 text-red-300'
                                : r.overrideExpired
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {r.status === 'voided'
                              ? 'ملغي'
                              : r.overrideExpired
                                ? 'دخول استثنائي'
                                : 'مسجّل'}
                          </span>
                          {r.status === 'valid' && r.visitStatus === 'open' && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                              داخل الصالة
                            </span>
                          )}
                          {r.visitStatus === 'auto_closed' && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                              إغلاق تلقائي
                            </span>
                          )}
                        </div>
                      </div>
                      {r.sessionDeducted && (
                        <p className="mt-2 text-xs font-bold text-[#C9A84C]">
                          تم خصم حصة — المتبقي: {r.remainingSessionsAfter}
                        </p>
                      )}
                      {(r.visitStatus === 'closed' || r.visitStatus === 'auto_closed') && r.checkOutAt && (
                        <p className="mt-1 text-[11px] text-zinc-400">
                          وقت الانصراف: <span dir="ltr">{formatCairoDateTime(r.checkOutAt)}</span>
                          {r.checkOutByName ? ` (${r.checkOutByName})` : ''}
                        </p>
                      )}
                      {(r.pendingSync || r.isOfflineQueued) && (
                        <p className="mt-1 inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          <Clock className="h-3 w-3" />
                          {r.pendingSync ? 'بانتظار المزامنة' : 'سُجّل بدون اتصال'}
                        </p>
                      )}
                      {r.overrideReason && (
                        <p className="mt-1 text-xs text-amber-300">
                          سبب الاستثناء: {r.overrideReason}
                          {r.overrideApprovedByName ? ` (اعتماد: ${r.overrideApprovedByName})` : ''}
                        </p>
                      )}

                      {rowCorrections.length > 0 && (
                        <div className="mt-2.5 space-y-1.5 rounded-xl border border-[#C9A84C]/30 bg-[#C9A84C]/5 p-2.5 text-[11px]">
                          {rowCorrections.map((c) => (
                            <div key={c.id}>
                              <p className="font-extrabold text-[#C9A84C]">
                                {ATTENDANCE_CORRECTION_TYPE_LABELS_AR[c.correctionType]} — {c.createdByName}
                              </p>
                              <p className="text-zinc-200">السبب: {c.reason}</p>
                              {c.newSummary && <p className="text-zinc-400">{c.newSummary}</p>}
                            </div>
                          ))}
                        </div>
                      )}

                      {isAdminOrStaff && (
                        <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-white/10 pt-2.5">
                          <button
                            type="button"
                            onClick={() => openCorrectionDialog(r)}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-3 text-xs font-bold text-[#C9A84C]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            تسجيل تصحيح
                          </button>
                          {currentUser.role === 'admin' &&
                            recRole === 'trainee' &&
                            r.status === 'valid' &&
                            (r.visitStatus === 'auto_closed' || r.visitStatus === 'closed') && (
                              <button
                                type="button"
                                onClick={() => openApprovePointsDialog(r)}
                                className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-300"
                              >
                                <Award className="h-3.5 w-3.5" />
                                اعتماد نقاط
                              </button>
                            )}
                          {r.status === 'valid' && (
                            <button
                              type="button"
                              onClick={() => setVoidTarget(r)}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-xs font-bold text-red-300"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              إلغاء (عكس)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Table lg+ */}
              <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-[#0D0D0D] lg:block">
                <table className="w-full text-right text-sm">
                  <thead className="border-b border-white/10 bg-black/50 text-xs text-zinc-400">
                    <tr>
                      <th className="px-4 py-3">العضو / النشاط</th>
                      <th className="px-4 py-3">الدخول / الانصراف</th>
                      <th className="px-4 py-3">الطريقة</th>
                      <th className="px-4 py-3">الباقة / التصحيحات</th>
                      <th className="px-4 py-3">الحالة</th>
                      {isAdminOrStaff && <th className="px-4 py-3">إجراء</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {historyDisplayRecords.map((r) => {
                      const rowCorrections = correctionsByAttendanceId.get(r.id) ?? [];
                      const recRole = r.subjectRole || 'trainee';
                      return (
                        <tr key={r.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-bold text-white">{r.memberName}</p>
                              {recRole !== 'trainee' && (
                                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                                  {SUBJECT_ROLE_LABELS_AR[recRole]}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-500" dir="ltr">
                              {r.memberPhone}
                            </p>
                            {r.sportName && (
                              <span className="mt-1 inline-block rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300">
                                {r.sportName}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-zinc-300">
                            <p dir="ltr">{formatCairoDateTime(r.createdAt)}</p>
                            {(r.visitStatus === 'closed' || r.visitStatus === 'auto_closed') &&
                              r.checkOutAt && (
                                <p
                                  className={`text-[11px] ${
                                    r.visitStatus === 'auto_closed' ? 'text-amber-300' : 'text-sky-300'
                                  }`}
                                  dir="ltr"
                                >
                                  خروج: {formatCairoDateTime(r.checkOutAt)}
                                  {r.visitStatus === 'auto_closed' ? ' (تلقائي)' : ''}
                                </p>
                              )}
                            {(r.pendingSync || r.isOfflineQueued) && (
                              <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                <Clock className="h-3 w-3" />
                                {r.pendingSync ? 'بانتظار المزامنة' : 'مسجّل بدون اتصال'}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-zinc-300">
                            {ATTENDANCE_METHOD_LABELS_AR[r.method]}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <p className="text-zinc-200">{r.subscriptionPlanName || '—'}</p>
                            {r.sessionDeducted && (
                              <p className="font-bold text-[#C9A84C]">
                                خُصمت حصة (متبقي {r.remainingSessionsAfter})
                              </p>
                            )}
                            {r.overrideReason && (
                              <p className="text-[11px] text-amber-300">
                                {r.overrideReason}
                                {r.overrideApprovedByName ? ` — ${r.overrideApprovedByName}` : ''}
                              </p>
                            )}
                            {rowCorrections.map((c) => (
                              <p key={c.id} className="mt-1 text-[11px] text-[#C9A84C]">
                                تصحيح ({ATTENDANCE_CORRECTION_TYPE_LABELS_AR[c.correctionType]}): {c.reason}
                              </p>
                            ))}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`inline-block rounded-lg px-2 py-0.5 text-xs font-bold ${
                                  r.status === 'voided'
                                    ? 'bg-red-500/15 text-red-300'
                                    : r.overrideExpired
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                }`}
                              >
                                {r.status === 'voided'
                                  ? 'ملغي'
                                  : r.overrideExpired
                                    ? 'استثنائي'
                                    : 'مسجّل'}
                              </span>
                              {r.status === 'valid' && r.visitStatus === 'open' && (
                                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                                  داخل الصالة
                                </span>
                              )}
                              {r.visitStatus === 'auto_closed' && (
                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                  إغلاق تلقائي
                                </span>
                              )}
                            </div>
                          </td>
                          {isAdminOrStaff && (
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openCorrectionDialog(r)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#C9A84C]/35 bg-[#C9A84C]/10 px-2.5 py-1.5 text-xs font-bold text-[#C9A84C] hover:bg-[#C9A84C]/20"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  تصحيح
                                </button>
                                {currentUser.role === 'admin' &&
                                  recRole === 'trainee' &&
                                  r.status === 'valid' &&
                                  (r.visitStatus === 'auto_closed' || r.visitStatus === 'closed') && (
                                    <button
                                      type="button"
                                      onClick={() => openApprovePointsDialog(r)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
                                    >
                                      <Award className="h-3.5 w-3.5" />
                                      اعتماد نقاط
                                    </button>
                                  )}
                                {r.status === 'valid' && (
                                  <button
                                    type="button"
                                    onClick={() => setVoidTarget(r)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                    عكس
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB 4: COACH WORKOUT PLANS FOR ASSIGNED TRAINEES                   */}
      {/* ================================================================== */}
      {activeTab === 'coach_plans' && (isCoach || currentUser.role === 'admin') && (
        <div className="space-y-4">
          {loadingPlans ? (
            <div className="flex justify-center rounded-2xl border border-white/10 bg-[#0D0D0D] py-14">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : assignedMembers.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#0D0D0D] py-14 text-center">
              <Users className="mx-auto h-10 w-10 text-zinc-600" />
              <p className="mt-2 text-sm font-bold text-zinc-400">
                لا يوجد متدربون معيّنون لك حالياً.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {assignedMembers.map((m) => {
                const memberPlan = workoutPlans.find((p) => p.memberId === m.id) ?? null;
                return (
                  <div
                    key={m.id}
                    className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0D0D0D] p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-extrabold text-white">{m.fullName}</p>
                          <p className="text-xs text-zinc-400">
                            الهدف: {m.goal || 'غير محدد'} • الحضور: {m.attendanceCount || 0}
                          </p>
                        </div>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                            memberPlan
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {memberPlan ? 'خطة نشطة' : 'بدون خطة'}
                        </span>
                      </div>

                      {memberPlan ? (
                        <div className="mt-3 rounded-xl border border-white/10 bg-black/50 p-3 text-xs">
                          <p className="font-bold text-[#C9A84C]">{memberPlan.title}</p>
                          {memberPlan.scheduleSummary && (
                            <p className="mt-0.5 text-zinc-400">{memberPlan.scheduleSummary}</p>
                          )}
                          <p className="mt-1 text-zinc-300">
                            عدد التمارين: {memberPlan.exercises.length}
                          </p>
                        </div>
                      ) : (
                        <p className="mt-3 text-xs text-zinc-500">
                          أضف برنامج تمرين وتعليمات ليظهر فوراً للمتدرب في بوابة المتدرب.
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setPlanModalMember(m);
                        setEditingPlan(memberPlan);
                      }}
                      className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A84C] px-4 text-xs font-extrabold text-black hover:bg-[#d8b95c]"
                    >
                      <Plus className="h-4 w-4" />
                      {memberPlan ? 'تعديل خطة التمرين' : 'إضافة خطة تمرين'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Void Attendance Modal */}
      <FinanceVoidModal
        open={Boolean(voidTarget)}
        title="إلغاء (عكس) تسجيل حضور"
        subtitle={voidTarget ? `${voidTarget.memberName} — ${voidTarget.checkInDate}` : ''}
        amountLabel={
          voidTarget?.sessionDeducted ? 'سيتم استرداد 1 حصة مخصومة للعضو تلقائياً' : undefined
        }
        onClose={() => setVoidTarget(null)}
        onConfirm={handleVoidAttendance}
      />

      {/* Immutable Attendance Correction Modal */}
      {correctionTarget && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-8 pb-10 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="تسجيل تصحيح لسجل حضور"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[#C9A84C]/40 bg-[#0B0B0D] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-white">
                  تسجيل تصحيح على سجل الحضور
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {correctionTarget.memberName} — <span dir="ltr">{correctionTarget.checkInDate}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => !savingCorrection && setCorrectionTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitCorrection} className="mt-4 space-y-4">
              <div className="rounded-xl border border-[#C9A84C]/25 bg-[#C9A84C]/5 p-3 text-xs leading-relaxed text-zinc-300">
                يُحفظ التصحيح كسجل تدقيق مستقل غير قابل للتعديل أو الحذف؛ وتبقى بيانات الحضور الأصلية كما هي لضمان النزاهة.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-zinc-300">نوع التصحيح</label>
                <select
                  value={correctionType}
                  onChange={(e) => setCorrectionType(e.target.value as AttendanceCorrectionType)}
                  className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white focus:border-[#C9A84C] focus:outline-none"
                >
                  {(Object.keys(ATTENDANCE_CORRECTION_TYPE_LABELS_AR) as AttendanceCorrectionType[]).map(
                    (ct) => (
                      <option key={ct} value={ct}>
                        {ATTENDANCE_CORRECTION_TYPE_LABELS_AR[ct]}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-zinc-300">
                  سبب التصحيح <span className="text-red-400">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={3}
                  maxLength={300}
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="مثال: تم مسح الكود بالخطأ لعضو آخر أو نسي المتدرب تسجيل الانصراف..."
                  className="w-full rounded-xl border border-white/15 bg-black p-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-zinc-300">
                  ملخص الحالة بعد التصحيح (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={correctionSummary}
                  onChange={(e) => setCorrectionSummary(e.target.value)}
                  placeholder="مثال: تم تصحيح النشاط إلى لياقة بدنية أو إغلاق الزيارة يدوياً"
                  className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
                />
              </div>

              {correctionError && (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-300">
                  {correctionError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  disabled={savingCorrection}
                  onClick={() => setCorrectionTarget(null)}
                  className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingCorrection || correctionReason.trim().length < 3}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#C9A84C] px-5 text-xs font-extrabold text-black hover:bg-[#d8b95c] disabled:opacity-50"
                >
                  {savingCorrection && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  حفظ سجل التصحيح
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin-only Approve Points for Auto-Closed / Corrected Visit Modal */}
      {approvePointsTarget && currentUser.role === 'admin' && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-8 pb-10 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="اعتماد نقاط زيارة يدوياً"
        >
          <div className="w-full max-w-lg rounded-2xl border border-emerald-500/40 bg-[#0B0B0D] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
                  <Award className="h-5 w-5 text-emerald-400" />
                  اعتماد نقاط زيارة (صلاحية المدير)
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {approvePointsTarget.memberName} —{' '}
                  <span dir="ltr">{approvePointsTarget.checkInDate}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => !approvingPoints && setApprovePointsTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-white"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleApprovePointsSubmit} className="mt-4 space-y-4">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 text-xs leading-relaxed text-zinc-300">
                الزيارات المغلقة تلقائياً أو المصححة لا تمنح نقاطاً بشكل افتراضي. يتيح هذا الإجراء اعتماد النقاط مرة واحدة فقط لهذه الزيارة مع توثيق السبب في سجل التدقيق.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-zinc-300">
                  عدد النقاط المعتمدة (اختياري — يُترك فارغاً لاستخدام نقاط الزيارة الافتراضية)
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  inputMode="numeric"
                  value={approvePointsAmountRaw}
                  onChange={(e) => setApprovePointsAmountRaw(e.target.value)}
                  placeholder="الافتراضي: حسب إعدادات نقاط الزيارة"
                  className="min-h-[42px] w-full rounded-xl border border-white/15 bg-black px-3 text-xs text-white placeholder-zinc-500 focus:border-emerald-400 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-zinc-300">
                  سبب اعتماد النقاط <span className="text-red-400">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={3}
                  maxLength={250}
                  value={approvePointsReason}
                  onChange={(e) => setApprovePointsReason(e.target.value)}
                  placeholder="مثال: نسي المتدرب تسجيل الانصراف بعد تمرين كامل لمدة ساعة..."
                  className="w-full rounded-xl border border-white/15 bg-black p-3 text-xs text-white placeholder-zinc-500 focus:border-emerald-400 focus:outline-none"
                />
              </div>

              {approvePointsError && (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-300">
                  {approvePointsError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  disabled={approvingPoints}
                  onClick={() => setApprovePointsTarget(null)}
                  className="min-h-[42px] rounded-xl border border-white/15 px-4 text-xs font-bold text-zinc-300 hover:bg-white/5"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={approvingPoints || approvePointsReason.trim().length < 3}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-500 px-5 text-xs font-extrabold text-black hover:bg-emerald-400 disabled:opacity-50"
                >
                  {approvingPoints && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  اعتماد ومنح النقاط
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Coach Workout Plan Modal */}
      <WorkoutPlanModal
        open={Boolean(planModalMember)}
        actor={currentUser}
        member={planModalMember}
        existingPlan={editingPlan}
        onClose={() => {
          setPlanModalMember(null);
          setEditingPlan(null);
        }}
        onSaved={(msg) => {
          showSuccess(msg);
          void loadCoachWorkspace();
        }}
      />
    </div>
  );
};
