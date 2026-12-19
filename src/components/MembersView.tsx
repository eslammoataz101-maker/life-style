import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  Archive,
  CloudOff,
  Edit3,
  Eye,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { hasPermission } from '../config/permissions';
import { listCoachesForSelection } from '../services/authService';
import {
  listMembersPaginated,
  searchMembersGlobal,
  type MemberStatusFilter,
} from '../services/membersService';
import { archiveMemberToRecycleBin } from '../services/recycleBinService';
import {
  getOperationsSummary,
  listSportsForSelection,
} from '../services/sportsService';
import { ArchiveReasonModal } from './ArchiveReasonModal';
import {
  getCoachIdForUser,
  getMemberIdForUser,
  type UserAccount,
} from '../types/auth';
import {
  SUBSCRIPTION_STATUS_LABELS_AR,
  type MemberProfile,
  type OperationsSummary,
  type SportActivity,
} from '../types/gym';
import {
  buildWhatsAppUrl,
  formatEGP,
  translateFirebaseAuthError,
} from '../utils/validation';
import { MemberModal } from './MemberModal';
import {
  getSubscriptionStatusColor,
  MemberProfileView,
} from './MemberProfileView';

interface MembersViewProps {
  currentUser: UserAccount;
  onDataChanged?: () => void;
  initialMemberId?: string | null;
  onInitialMemberHandled?: () => void;
}

const STATUS_TABS: { value: MemberStatusFilter; label: string }[] = [
  { value: 'all', label: 'الكل' },
  { value: 'active', label: 'نشط' },
  { value: 'expiring', label: 'قارب الانتهاء' },
  { value: 'expired', label: 'منتهي' },
  { value: 'frozen', label: 'مجمّد' },
  { value: 'none', label: 'بدون اشتراك' },
];

export const MembersView: React.FC<MembersViewProps> = ({
  currentUser,
  onDataChanged,
  initialMemberId,
  onInitialMemberHandled,
}) => {
  const isAdminOrStaff = currentUser.role === 'admin' || currentUser.role === 'staff';
  const canArchiveMember = hasPermission(currentUser, 'members.archive');
  const isCoach = currentUser.role === 'coach';
  const isTrainee = currentUser.role === 'trainee';

  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [selectedInitialMember, setSelectedInitialMember] = useState<MemberProfile | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<MemberProfile | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  useEffect(() => {
    if (initialMemberId) {
      setSelectedMemberId(initialMemberId);
      setSelectedInitialMember(null);
      onInitialMemberHandled?.();
    }
  }, [initialMemberId, onInitialMemberHandled]);

  const [statusFilter, setStatusFilter] = useState<MemberStatusFilter>('all');
  const [sportFilter, setSportFilter] = useState<string>('all');
  const [coachFilter, setCoachFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [sportsOptions, setSportsOptions] = useState<SportActivity[]>([]);
  const [coachesOptions, setCoachesOptions] = useState<UserAccount[]>([]);
  const [summary, setSummary] = useState<OperationsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(isAdminOrStaff);

  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(!isTrainee);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [hasPendingSync, setHasPendingSync] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingMember, setEditingMember] = useState<MemberProfile | null>(null);

  const sportsNameMap = useMemo(
    () => new Map(sportsOptions.map((s) => [s.id, s.name])),
    [sportsOptions]
  );

  // Debounce global search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Load sports & coaches for filter dropdowns
  useEffect(() => {
    let mounted = true;
    void listSportsForSelection(currentUser, isTrainee)
      .then((list) => {
        if (mounted) setSportsOptions(list);
      })
      .catch(() => {
        if (mounted) setSportsOptions([]);
      });

    if (isAdminOrStaff) {
      void listCoachesForSelection()
        .then((list) => {
          if (mounted) setCoachesOptions(list);
        })
        .catch(() => {
          if (mounted) setCoachesOptions([]);
        });
    }
    return () => {
      mounted = false;
    };
  }, [currentUser, isTrainee, isAdminOrStaff]);

  const loadSummary = useCallback(async () => {
    if (!isAdminOrStaff) return;
    setLoadingSummary(true);
    try {
      const data = await getOperationsSummary();
      setSummary(data);
    } catch {
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [isAdminOrStaff]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadMembers = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (isTrainee) return;
      if (reset) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await listMembersPaginated(currentUser, {
          statusFilter,
          sportId: sportFilter,
          coachId: isCoach ? getCoachIdForUser(currentUser) : coachFilter,
          pageSize: 20,
          cursor: reset ? null : nextCursor,
        });
        setMembers((prev) => (reset ? res.items : [...prev, ...res.items]));
        setCursor(res.lastDoc);
        setHasMore(res.hasMore);
        setHasPendingSync(res.hasPendingWrites);
      } catch (err) {
        setError(translateFirebaseAuthError(err).message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [currentUser, isTrainee, isCoach, statusFilter, sportFilter, coachFilter]
  );

  useEffect(() => {
    if (isTrainee) return;
    let cancelled = false;
    if (!debouncedQuery) {
      setIsSearchingServer(false);
      void loadMembers(true);
      return;
    }

    setIsSearchingServer(true);
    setLoading(true);
    setError(null);
    setHasMore(false);
    setCursor(null);

    void searchMembersGlobal(currentUser, debouncedQuery, {
      statusFilter,
      sportId: sportFilter,
      coachId: isCoach ? getCoachIdForUser(currentUser) : coachFilter,
    })
      .then((results) => {
        if (!cancelled) {
          setMembers(results);
          setHasPendingSync(results.some((m) => m.pendingSync));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(translateFirebaseAuthError(err).message);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isTrainee,
    isCoach,
    debouncedQuery,
    currentUser,
    statusFilter,
    sportFilter,
    coachFilter,
    loadMembers,
  ]);

  const handleRefresh = useCallback(
    (preserveNotice = false) => {
      if (!preserveNotice) {
        setNotice(null);
      }
      void loadSummary();
      if (debouncedQuery) {
        setSearchQuery('');
        setDebouncedQuery('');
      } else {
        void loadMembers(true);
      }
    },
    [debouncedQuery, loadMembers, loadSummary]
  );

  // Trainee goes directly to their own membership profile
  if (isTrainee) {
    return (
      <MemberProfileView
        currentUser={currentUser}
        memberId={getMemberIdForUser(currentUser)}
        sportsCatalog={sportsOptions}
      />
    );
  }

  // Member Profile drill-down view
  if (selectedMemberId) {
    return (
      <MemberProfileView
        currentUser={currentUser}
        memberId={selectedMemberId}
        initialMember={selectedInitialMember}
        sportsCatalog={sportsOptions}
        onBack={() => {
          setSelectedMemberId(null);
          setSelectedInitialMember(null);
        }}
        onMemberUpdated={() => {
          handleRefresh(false);
          onDataChanged?.();
        }}
      />
    );
  }

  const totalMembers = summary?.totalMembers ?? members.length;
  const activeMembers = summary?.activeMembers ?? members.filter((m) => m.subscriptionStatus === 'active').length;
  const expiringMembers =
    summary?.expiringMembers ?? members.filter((m) => m.subscriptionStatus === 'expiring').length;
  const inactiveOrFrozen =
    (summary?.expiredMembers ?? 0) + (summary?.frozenMembers ?? 0);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    sportFilter !== 'all' ||
    coachFilter !== 'all' ||
    Boolean(debouncedQuery);

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            {isCoach ? 'متدربوك المعيّنون' : 'إدارة الأعضاء'}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            {isCoach
              ? 'متابعة المتدربين المعيّنين لك، تسجيل القياسات البدنية، وتحديث ملاحظات التدريب.'
              : 'سجل الأعضاء الكامل، ربط أو إنشاء حسابات المتدربين، القياسات البدنية، والتواصل السريع عبر واتساب.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleRefresh(false)}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white hover:border-zinc-700 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          {isAdminOrStaff && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] inline-flex items-center gap-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>عضو جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip (Admin & Staff — 1 read from summary/operations) */}
      {isAdminOrStaff && (
        <section className="grid grid-cols-1 min-[340px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[
            { label: 'إجمالي الأعضاء', value: totalMembers, accent: 'text-white' },
            { label: 'اشتراكات نشطة', value: activeMembers, accent: 'text-emerald-400' },
            { label: 'قارب على الانتهاء', value: expiringMembers, accent: 'text-[#C9A84C]' },
            { label: 'منتهي / مجمّد', value: inactiveOrFrozen, accent: 'text-[#e05252]' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-zinc-900 bg-[#0b0b0d] p-4 sm:p-5 space-y-1.5"
            >
              <p className="text-xs text-zinc-400">{stat.label}</p>
              {loadingSummary ? (
                <div className="h-7 w-14 rounded bg-zinc-900 animate-pulse" />
              ) : (
                <p className={`text-2xl sm:text-3xl font-extrabold tabular-nums ${stat.accent}`}>
                  {stat.value}
                </p>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Pending Sync / Notice Banner */}
      {(hasPendingSync || notice) && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/10 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-[#f3dfb0]"
        >
          <CloudOff className="w-4 h-4 text-[#C9A84C] shrink-0" />
          <span>
            {notice ||
              'توجد تعديلات محفوظة محلياً بانتظار المزامنة التلقائية مع السحابة فور عودة الاتصال.'}
          </span>
        </div>
      )}

      {/* Filters & Global Search */}
      <div className="space-y-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900 overflow-x-auto max-w-full">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={`min-h-[38px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === tab.value
                  ? 'bg-[#C9A84C] text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="تصفية حسب النشاط الرياضي"
              value={sportFilter}
              onChange={(e) => setSportFilter(e.target.value)}
              className="min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none max-w-full sm:max-w-[200px] cursor-pointer"
            >
              <option value="all">كل الأنشطة</option>
              {sportsOptions.map((sport) => (
                <option key={sport.id} value={sport.id}>
                  {sport.name}
                </option>
              ))}
            </select>

            {isAdminOrStaff && (
              <select
                aria-label="تصفية حسب المدرب"
                value={coachFilter}
                onChange={(e) => setCoachFilter(e.target.value)}
                className="min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] px-3 text-xs sm:text-sm text-white focus:border-[#C9A84C] focus:outline-none max-w-full sm:max-w-[210px] cursor-pointer"
              >
                <option value="all">كل المدربين</option>
                <option value="unassigned">بدون مدرب معيّن</option>
                {coachesOptions.map((coach) => {
                  const coachEntityId = getCoachIdForUser(coach);
                  return (
                    <option key={coach.uid} value={coachEntityId}>
                      {coach.fullName}
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث شامل بالاسم أو الموبايل أو اسم المستخدم..."
              className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-[#0b0b0d] pr-10 pl-9 text-xs sm:text-sm text-white placeholder-zinc-500 focus:border-[#C9A84C] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="مسح البحث"
                className="absolute left-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {isSearchingServer && !loading && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <span>
              نتائج البحث الشامل لـ &ldquo;{debouncedQuery}&rdquo;: {members.length}
            </span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[#C9A84C] hover:underline cursor-pointer"
            >
              عرض القائمة الكاملة
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span className="break-words min-w-0">{error}</span>
        </div>
      )}

      {/* Data Container: Table ONLY at lg+ (1024px+), Cards below lg */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
        {loading ? (
          <div className="divide-y divide-zinc-900">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="p-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-zinc-900 shrink-0" />
                  <div className="space-y-2">
                    <div className="h-3.5 w-36 rounded bg-zinc-900" />
                    <div className="h-3 w-28 rounded bg-zinc-900" />
                  </div>
                </div>
                <div className="h-3.5 w-20 rounded bg-zinc-900 shrink-0" />
              </div>
            ))}
          </div>
        ) : members.length === 0 ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <Users className="w-10 h-10 text-zinc-700 mx-auto" />
            <h3 className="text-base font-bold text-white">
              {isCoach && !hasActiveFilters
                ? 'لا يوجد متدربون معيّنون لك بعد'
                : 'لا توجد ملفات أعضاء مطابقة'}
            </h3>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
              {isAdminOrStaff && !hasActiveFilters
                ? 'ابدأ بتسجيل أول عضو في النادي مع إنشاء حساب متدرب مرتبط أو ربطه بحساب قائم.'
                : 'جرّب تعديل عبارة البحث أو عوامل التصفية.'}
            </p>
            {isAdminOrStaff && !hasActiveFilters && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer mt-2"
              >
                <Plus className="w-4 h-4" />
                <span>تسجيل أول عضو</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table ONLY at lg+ (1024px+) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-zinc-900 text-xs font-semibold text-zinc-400">
                    <th className="py-3.5 px-5">العضو</th>
                    <th className="py-3.5 px-4">الموبايل</th>
                    <th className="py-3.5 px-4">حالة الاشتراك</th>
                    <th className="py-3.5 px-4">المدرب والأنشطة</th>
                    <th className="py-3.5 px-4">الوزن / الحضور</th>
                    <th className="py-3.5 px-5 text-left">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/90 text-sm">
                  {members.map((member) => {
                    const memberSportLabels = member.sportIds
                      .map((id) => sportsNameMap.get(id))
                      .filter(Boolean);
                    const waUrl = buildWhatsAppUrl(
                      member.phone,
                      `أهلاً ${member.fullName.split(' ')[0]}، تحياتنا من LIFE STYLE GYM!`
                    );
                    return (
                      <tr key={member.id} className="hover:bg-zinc-900/40 transition-colors">
                        <td className="py-3.5 px-5 max-w-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedInitialMember(member);
                              setSelectedMemberId(member.id);
                            }}
                            className="flex items-center gap-3 text-right group cursor-pointer min-w-0"
                          >
                            {member.photoUrl ? (
                              <img
                                src={member.photoUrl}
                                alt={member.fullName}
                                referrerPolicy="no-referrer"
                                className="w-10 h-10 rounded-full object-cover border border-zinc-800 shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-sm font-bold text-[#C9A84C] shrink-0">
                                {member.fullName.slice(0, 1)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-bold text-white group-hover:text-[#C9A84C] transition-colors truncate">
                                {member.fullName}
                              </p>
                              <p className="text-xs text-zinc-500 font-mono-num truncate" dir="ltr">
                                @{member.username}
                              </p>
                            </div>
                          </button>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap font-mono-num text-xs text-zinc-200 tabular-nums" dir="ltr">
                          {member.phone}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="space-y-0.5 text-xs">
                            <p
                              className={`font-bold ${getSubscriptionStatusColor(
                                member.subscriptionStatus
                              )}`}
                            >
                              {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                            </p>
                            <p className="text-[11px] text-zinc-500 tabular-nums">
                              {member.subscriptionEndDate
                                ? `ينتهي ${member.subscriptionEndDate}`
                                : member.totalDebtEgp > 0 && isAdminOrStaff
                                  ? `متبقي ${formatEGP(member.totalDebtEgp)}`
                                  : `انضم ${member.startDate}`}
                            </p>
                            {member.totalDebtEgp > 0 && isAdminOrStaff && member.subscriptionEndDate && (
                              <p className="text-[11px] font-semibold text-[#e05252] tabular-nums">
                                مديونية: {formatEGP(member.totalDebtEgp)}
                              </p>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-xs max-w-[220px]">
                          <p className="text-zinc-200 font-semibold truncate">
                            {member.assignedCoachName || 'بدون مدرب'}
                          </p>
                          <p className="text-[11px] text-zinc-500 truncate">
                            {memberSportLabels.length > 0
                              ? memberSportLabels.join(' · ')
                              : 'لم تُحدد أنشطة'}
                          </p>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap text-xs tabular-nums">
                          <p className="text-zinc-200">
                            {member.latestWeightKg > 0 ? `${member.latestWeightKg} كجم` : '—'}
                          </p>
                          <p className="text-[11px] text-zinc-500">
                            حضور: {member.attendanceCount}
                          </p>
                        </td>

                        <td className="py-3.5 px-5">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedInitialMember(member);
                                setSelectedMemberId(member.id);
                              }}
                              title="عرض ملف العضو"
                              aria-label={`عرض ملف ${member.fullName}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-[#C9A84C] hover:bg-zinc-800 transition-colors cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>

                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="مراسلة عبر واتساب"
                              aria-label={`واتساب ${member.fullName}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-emerald-400 hover:bg-emerald-950/60 transition-colors"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>

                            {isAdminOrStaff && (
                              <button
                                type="button"
                                onClick={() => setEditingMember(member)}
                                title="تعديل بيانات العضو"
                                aria-label={`تعديل ${member.fullName}`}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            {canArchiveMember && (
                              <button
                                type="button"
                                onClick={() => setArchiveTarget(member)}
                                title="نقل لسلة المحذوفات"
                                aria-label={`أرشفة ${member.fullName}`}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-[#e05252] hover:bg-[#A52A2A]/15 transition-colors cursor-pointer"
                              >
                                <Archive className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Cards below lg (< 1024px): 1 col on Fold/Flip/Phones, 2 cols on Tablets */}
            <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-3 sm:p-3">
              {members.map((member) => {
                const memberSportLabels = member.sportIds
                  .map((id) => sportsNameMap.get(id))
                  .filter(Boolean);
                const waUrl = buildWhatsAppUrl(
                  member.phone,
                  `أهلاً ${member.fullName.split(' ')[0]}، تحياتنا من LIFE STYLE GYM!`
                );

                return (
                  <article
                    key={member.id}
                    className="p-3.5 sm:p-4 sm:rounded-lg sm:border sm:border-zinc-900 bg-[#0b0b0d] space-y-3 min-w-0 flex flex-col justify-between"
                  >
                    <div className="space-y-2.5 min-w-0">
                      <div className="flex items-start justify-between gap-2.5 min-w-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {member.photoUrl ? (
                            <img
                              src={member.photoUrl}
                              alt={member.fullName}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-full object-cover border border-zinc-800 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-sm font-bold text-[#C9A84C] shrink-0">
                              {member.fullName.slice(0, 1)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <h3 className="font-bold text-white text-sm truncate">
                              {member.fullName}
                            </h3>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span
                                className={`font-semibold ${getSubscriptionStatusColor(
                                  member.subscriptionStatus
                                )}`}
                              >
                                {SUBSCRIPTION_STATUS_LABELS_AR[member.subscriptionStatus]}
                              </span>
                              <span className="text-zinc-600" aria-hidden="true">·</span>
                              <span className="text-zinc-400 font-mono-num" dir="ltr">
                                {member.phone}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1 text-xs text-zinc-300">
                        <p className="truncate">
                          <span className="text-zinc-500">المدرب: </span>
                          {member.assignedCoachName || 'غير معيّن'}
                        </p>
                        {memberSportLabels.length > 0 && (
                          <p className="text-zinc-400 truncate">
                            {memberSportLabels.join(' · ')}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400 tabular-nums">
                          <span>حضور: {member.attendanceCount}</span>
                          {member.latestWeightKg > 0 && (
                            <span>الوزن: {member.latestWeightKg} كجم</span>
                          )}
                          {member.totalDebtEgp > 0 && isAdminOrStaff && (
                            <span className="text-[#e05252] font-semibold">
                              متبقي: {formatEGP(member.totalDebtEgp)}
                            </span>
                          )}
                        </div>
                      </div>

                      {member.pendingSync && (
                        <p className="text-[11px] font-semibold text-[#C9A84C]">
                          بانتظار المزامنة مع السحابة
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-900/80">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedInitialMember(member);
                          setSelectedMemberId(member.id);
                        }}
                        className="flex-1 min-w-[84px] min-h-[40px] rounded-lg bg-[#C9A84C]/15 border border-[#C9A84C]/40 text-xs font-bold text-[#f3dfb0] hover:bg-[#C9A84C]/25 cursor-pointer"
                      >
                        عرض الملف
                      </button>

                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`واتساب ${member.fullName}`}
                        className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-emerald-800/70 text-emerald-400 hover:bg-emerald-950/50 inline-flex items-center justify-center"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </a>

                      <a
                        href={`tel:${member.phone}`}
                        aria-label={`اتصال بـ ${member.fullName}`}
                        className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-zinc-800 text-zinc-300 hover:text-white inline-flex items-center justify-center"
                      >
                        <Phone className="w-4 h-4" />
                      </a>

                      {isAdminOrStaff && (
                        <button
                          type="button"
                          onClick={() => setEditingMember(member)}
                          aria-label={`تعديل ${member.fullName}`}
                          className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-zinc-800 text-zinc-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                      {canArchiveMember && (
                        <button
                          type="button"
                          onClick={() => setArchiveTarget(member)}
                          aria-label={`أرشفة ${member.fullName}`}
                          className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-zinc-800 text-zinc-300 hover:border-[#A52A2A]/60 hover:text-[#e05252] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Archive className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {hasMore && !isSearchingServer && (
              <div className="p-4 border-t border-zinc-900 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMembers(false, cursor)}
                  className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {loadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create / Edit Member Modal */}
      {(showCreateModal || editingMember) && isAdminOrStaff && (
        <MemberModal
          actorProfile={currentUser}
          editingMember={editingMember}
          onClose={() => {
            setShowCreateModal(false);
            setEditingMember(null);
          }}
          onSaved={(queuedOffline) => {
            if (queuedOffline) {
              setHasPendingSync(true);
              setNotice('تم حفظ ملف العضو محلياً بانتظار المزامنة فور عودة الاتصال.');
            } else {
              setNotice('تم حفظ ملف العضو بنجاح.');
            }
            handleRefresh(true);
            onDataChanged?.();
          }}
        />
      )}

      {archiveTarget && (
        <ArchiveReasonModal
          title="أرشفة ملف العضو"
          targetName={archiveTarget.fullName}
          description="سيتم إخفاء العضو من القوائم والبحث ونقله إلى سلة المحذوفات لمدة 30 يوماً (مع إيقاف حساب الدخول المرتبط به إن كنت تملك صلاحية إدارة الحسابات)، مع الاحتفاظ الكامل بالاشتراكات والمدفوعات والحضور."
          busy={archiveBusy}
          onClose={() => {
            if (!archiveBusy) setArchiveTarget(null);
          }}
          onConfirm={async (reason) => {
            setArchiveBusy(true);
            try {
              await archiveMemberToRecycleBin(
                currentUser,
                archiveTarget.id,
                archiveTarget.fullName,
                archiveTarget.userUid,
                reason
              );
              setMembers((prev) => prev.filter((item) => item.id !== archiveTarget.id));
              setNotice(`تم نقل العضو "${archiveTarget.fullName}" إلى سلة المحذوفات.`);
              setArchiveTarget(null);
              onDataChanged?.();
            } finally {
              setArchiveBusy(false);
            }
          }}
        />
      )}
    </div>
  );
};
