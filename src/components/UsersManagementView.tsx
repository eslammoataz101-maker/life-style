import React, { useCallback, useEffect, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Edit3,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  listUsersPaginated,
  searchUsersGlobal,
  toggleAccountActiveAsAdmin,
} from '../services/authService';
import { ROLE_LABELS_AR, type UserAccount, type UserRole } from '../types/auth';
import { formatCairoDate, translateFirebaseAuthError } from '../utils/validation';
import { AccountModal } from './AccountModal';
import { AdminPasswordModal } from './PasswordModal';

interface UsersManagementViewProps {
  currentUser: UserAccount;
  onDataChanged?: () => void;
}

export const UsersManagementView: React.FC<UsersManagementViewProps> = ({
  currentUser,
  onDataChanged,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const isStaff = currentUser.role === 'staff';
  const isCoach = currentUser.role === 'coach';

  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [users, setUsers] = useState<UserAccount[]>([]);
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<UserAccount | null>(null);
  const [confirmToggleTarget, setConfirmToggleTarget] = useState<UserAccount | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);

  // Debounce global Firestore search by 350ms to minimize reads
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const loadUsers = useCallback(
    async (reset: boolean, nextCursor: DocumentSnapshot | null = null) => {
      if (reset) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await listUsersPaginated(currentUser, {
          roleFilter,
          pageSize: 20,
          cursor: reset ? null : nextCursor,
        });
        setUsers((prev) => (reset ? res.items : [...prev, ...res.items]));
        setCursor(res.lastDoc);
        setHasMore(res.hasMore);
      } catch (err) {
        setError(translateFirebaseAuthError(err).message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [currentUser, roleFilter]
  );

  // Run global server-backed search across ALL users when debouncedQuery is non-empty
  useEffect(() => {
    let cancelled = false;
    if (!debouncedQuery) {
      setIsSearchingServer(false);
      void loadUsers(true);
      return;
    }

    setIsSearchingServer(true);
    setLoading(true);
    setError(null);
    setHasMore(false);
    setCursor(null);

    void searchUsersGlobal(currentUser, debouncedQuery, roleFilter)
      .then((results) => {
        if (!cancelled) {
          setUsers(results);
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
  }, [debouncedQuery, currentUser, roleFilter, loadUsers]);

  const handleRefresh = () => {
    if (debouncedQuery) {
      setDebouncedQuery('');
      setSearchQuery('');
    } else {
      void loadUsers(true);
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggleTarget || !isAdmin) return;
    setToggleBusy(true);
    setError(null);
    try {
      await toggleAccountActiveAsAdmin(
        currentUser,
        confirmToggleTarget,
        !confirmToggleTarget.active
      );
      setConfirmToggleTarget(null);
      if (debouncedQuery) {
        const refreshed = await searchUsersGlobal(currentUser, debouncedQuery, roleFilter);
        setUsers(refreshed);
      } else {
        await loadUsers(true);
      }
      onDataChanged?.();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setToggleBusy(false);
    }
  };

  const roleTabs: { value: UserRole | 'all'; label: string }[] = isAdmin
    ? [
        { value: 'all', label: 'الكل' },
        { value: 'admin', label: 'المديرون' },
        { value: 'staff', label: 'الموظفون' },
        { value: 'coach', label: 'المدربون' },
        { value: 'trainee', label: 'المتدربون' },
      ]
    : isStaff
      ? [
          { value: 'all', label: 'الكل' },
          { value: 'trainee', label: 'المتدربون' },
          { value: 'coach', label: 'المدربون' },
        ]
      : [];

  const title = isAdmin
    ? 'إدارة الحسابات والصلاحيات'
    : isStaff
      ? 'دليل المتدربين والمدربين'
      : 'المتدربون المعيّنون لك';

  const subtitle = isAdmin
    ? 'إنشاء وتعديل وتعطيل الحسابات وتعيين الأدوار مع بحث شامل في جميع السجلات.'
    : isStaff
      ? 'استعراض والبحث الشامل في حسابات المتدربين والمدربين فقط حسب قواعد الأمان.'
      : 'استعراض المتدربين المرتبطين بك فقط لحماية خصوصية باقي الأعضاء.';

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">{title}</h1>
          <p className="text-xs sm:text-sm text-zinc-400">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRefresh}
            className="min-h-[44px] px-3.5 rounded-lg border border-zinc-800 bg-[#0b0b0d] text-zinc-300 hover:text-white hover:border-zinc-700 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black hover:bg-[#d8ba63] inline-flex items-center gap-2 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>حساب جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters & Global Search Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {roleTabs.length > 0 && (
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0b0b0d] border border-zinc-900 overflow-x-auto max-w-full">
            {roleTabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setRoleFilter(tab.value)}
                className={`min-h-[38px] px-3 sm:px-3.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  roleFilter === tab.value
                    ? 'bg-[#C9A84C] text-black'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-zinc-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث شامل في كل الحسابات (اسم، مستخدم، هاتف)..."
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
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>
            نتائج البحث الشامل في قاعدة البيانات لـ &ldquo;{debouncedQuery}&rdquo;: {users.length}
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

      {error && (
        <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-200">
          <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
          <span className="break-words min-w-0">{error}</span>
        </div>
      )}

      {/* Data Container */}
      <div className="rounded-xl border border-zinc-900 bg-[#0b0b0d] overflow-hidden">
        {loading ? (
          <div className="divide-y divide-zinc-900">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="p-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-zinc-900 shrink-0" />
                  <div className="space-y-2">
                    <div className="h-3.5 w-32 rounded bg-zinc-900" />
                    <div className="h-3 w-20 rounded bg-zinc-900" />
                  </div>
                </div>
                <div className="h-3.5 w-16 rounded bg-zinc-900 shrink-0" />
              </div>
            ))}
          </div>
        ) : users.length === 0 ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <Users className="w-10 h-10 text-zinc-700 mx-auto" />
            <h3 className="text-base font-bold text-white">لا توجد حسابات مطابقة</h3>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
              {isCoach
                ? 'لم يتم تعيين أي متدربين لحسابك بعد. يمكن للإدارة ربط المتدربين بك من شاشة الحسابات.'
                : 'جرّب تغيير عبارة البحث أو أضف حساباً جديداً للبدء.'}
            </p>
            {isAdmin && !debouncedQuery && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="min-h-[44px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] inline-flex items-center gap-2 cursor-pointer mt-2"
              >
                <Plus className="w-4 h-4" />
                <span>إنشاء أول حساب</span>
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
                    <th className="py-3.5 px-5">المستخدم</th>
                    <th className="py-3.5 px-4">الهاتف</th>
                    <th className="py-3.5 px-4">الصلاحية</th>
                    <th className="py-3.5 px-4">الحالة</th>
                    <th className="py-3.5 px-4">تاريخ الإنشاء</th>
                    {isAdmin && <th className="py-3.5 px-5 text-left">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/90 text-sm">
                  {users.map((u) => {
                    const isSelf = u.uid === currentUser.uid;
                    return (
                      <tr key={u.uid} className="hover:bg-zinc-900/40 transition-colors">
                        <td className="py-3.5 px-5">
                          <div className="flex items-center gap-3">
                            {u.photoUrl ? (
                              <img
                                src={u.photoUrl}
                                alt={u.fullName}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-full object-cover border border-zinc-800 shrink-0"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs font-bold text-[#C9A84C] shrink-0">
                                {u.fullName.slice(0, 1)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-bold text-white truncate">
                                {u.fullName}
                                {isSelf && (
                                  <span className="text-xs font-normal text-[#C9A84C] mr-2">
                                    (أنت)
                                  </span>
                                )}
                              </p>
                              <p dir="ltr" className="text-xs text-zinc-400 font-mono-num text-right truncate">
                                @{u.username}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-zinc-300 tabular-nums" dir="ltr">
                          <span className="block text-right">{u.phone}</span>
                        </td>
                        <td className="py-3.5 px-4 text-zinc-200 font-medium">
                          {ROLE_LABELS_AR[u.role]}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2 text-xs font-semibold">
                            <span className={u.active ? 'text-emerald-400' : 'text-[#e05252]'}>
                              {u.active ? 'نشط' : 'معطّل'}
                            </span>
                            {u.mustChangePassword && (
                              <>
                                <span className="text-zinc-600" aria-hidden="true">·</span>
                                <span className="text-[#C9A84C]">تغيير كلمة المرور مطلوب</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-zinc-400 tabular-nums">
                          {formatCairoDate(u.createdAt)}
                        </td>
                        {isAdmin && (
                          <td className="py-3.5 px-5">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingUser(u)}
                                title="تعديل البيانات"
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPasswordTarget(u)}
                                title="إدارة كلمة المرور"
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-[#C9A84C] hover:bg-zinc-800 transition-colors cursor-pointer"
                              >
                                <KeyRound className="w-4 h-4" />
                              </button>
                              {!isSelf && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmToggleTarget(u)}
                                  title={u.active ? 'تعطيل الحساب' : 'إعادة تفعيل الحساب'}
                                  className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                    u.active
                                      ? 'text-zinc-400 hover:text-[#e05252] hover:bg-[#A52A2A]/15'
                                      : 'text-emerald-400 hover:bg-emerald-950/60'
                                  }`}
                                >
                                  {u.active ? (
                                    <Ban className="w-4 h-4" />
                                  ) : (
                                    <UserCheck className="w-4 h-4" />
                                  )}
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

            {/* Cards below lg (< 1024px): 1 col on Fold/Phones, 2 cols on Tablets/Fold-open */}
            <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-3 sm:p-3">
              {users.map((u) => {
                const isSelf = u.uid === currentUser.uid;
                return (
                  <div
                    key={u.uid}
                    className="p-3.5 sm:p-4 sm:rounded-lg sm:border sm:border-zinc-900 bg-[#0b0b0d] space-y-3 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2.5 min-w-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {u.photoUrl ? (
                          <img
                            src={u.photoUrl}
                            alt={u.fullName}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-full object-cover border border-zinc-800 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-sm font-bold text-[#C9A84C] shrink-0">
                            {u.fullName.slice(0, 1)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-white text-sm truncate">
                            {u.fullName}
                            {isSelf && (
                              <span className="text-[11px] font-normal text-[#C9A84C] mr-1.5">
                                (أنت)
                              </span>
                            )}
                          </p>
                          <p dir="ltr" className="text-xs text-zinc-400 font-mono-num text-right truncate">
                            @{u.username}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold shrink-0 ${
                          u.active ? 'text-emerald-400' : 'text-[#e05252]'
                        }`}
                      >
                        {u.active ? 'نشط' : 'معطّل'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                      <span>{ROLE_LABELS_AR[u.role]}</span>
                      <span dir="ltr" className="font-mono-num text-zinc-300 tabular-nums">
                        {u.phone}
                      </span>
                    </div>

                    {u.mustChangePassword && (
                      <p className="text-[11px] font-semibold text-[#C9A84C]">
                        تغيير كلمة المرور مطلوب عند الدخول القادم
                      </p>
                    )}

                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditingUser(u)}
                          className="flex-1 min-w-[72px] min-h-[40px] rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => setPasswordTarget(u)}
                          className="flex-1 min-w-[78px] min-h-[40px] rounded-lg border border-zinc-800 text-xs font-semibold text-[#C9A84C] hover:bg-zinc-900 cursor-pointer"
                        >
                          كلمة المرور
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => setConfirmToggleTarget(u)}
                            className={`flex-1 min-w-[72px] min-h-[40px] rounded-lg border text-xs font-semibold cursor-pointer ${
                              u.active
                                ? 'border-[#A52A2A]/60 text-[#e05252] hover:bg-[#A52A2A]/15'
                                : 'border-emerald-800 text-emerald-400 hover:bg-emerald-950/50'
                            }`}
                          >
                            {u.active ? 'تعطيل' : 'تفعيل'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {hasMore && !isSearchingServer && (
              <div className="p-4 border-t border-zinc-900 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadUsers(false, cursor)}
                  className="min-h-[44px] px-6 rounded-lg border border-zinc-800 text-sm font-semibold text-zinc-200 hover:border-[#C9A84C] hover:text-[#C9A84C] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {loadingMore ? 'جارٍ التحميل...' : 'تحميل المزيد'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create / Edit Modal */}
      {(showCreateModal || editingUser) && isAdmin && (
        <AccountModal
          adminProfile={currentUser}
          editingUser={editingUser}
          onClose={() => {
            setShowCreateModal(false);
            setEditingUser(null);
          }}
          onSaved={() => {
            handleRefresh();
            onDataChanged?.();
          }}
        />
      )}

      {/* Password Management Modal */}
      {passwordTarget && isAdmin && (
        <AdminPasswordModal
          adminProfile={currentUser}
          targetUser={passwordTarget}
          onClose={() => setPasswordTarget(null)}
          onUpdated={handleRefresh}
        />
      )}

      {/* Disable / Re-enable Confirmation Modal (scrolls from top on short screens) */}
      {confirmToggleTarget && isAdmin && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe">
          <div className="min-h-full flex items-start justify-center py-4 sm:py-10">
            <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-3">
                {confirmToggleTarget.active ? (
                  <Ban className="w-5 h-5 text-[#e05252] shrink-0" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                )}
                <h3 className="text-base font-bold text-white">
                  {confirmToggleTarget.active ? 'تأكيد تعطيل الحساب' : 'تأكيد إعادة تفعيل الحساب'}
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {confirmToggleTarget.active
                  ? `هل أنت متأكد من تعطيل حساب "${confirmToggleTarget.fullName}"؟ سيتم تسجيل خروجه ومنعه من الوصول لقاعدة البيانات فوراً دون حذف سجلاته التاريخية.`
                  : `هل تريد إعادة تفعيل حساب "${confirmToggleTarget.fullName}" والسماح له بتسجيل الدخول مجدداً؟`}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={toggleBusy}
                  onClick={() => setConfirmToggleTarget(null)}
                  className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={toggleBusy}
                  onClick={() => void handleConfirmToggle()}
                  className={`min-h-[44px] px-5 rounded-lg font-bold text-sm transition-colors cursor-pointer disabled:opacity-60 ${
                    confirmToggleTarget.active
                      ? 'bg-[#A52A2A] text-white hover:bg-[#bd3333]'
                      : 'bg-[#C9A84C] text-black hover:bg-[#d8ba63]'
                  }`}
                >
                  {toggleBusy
                    ? 'جارٍ التنفيذ...'
                    : confirmToggleTarget.active
                      ? 'نعم، تعطيل الحساب'
                      : 'نعم، تفعيل الحساب'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
