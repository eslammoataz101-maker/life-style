import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Edit3,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AssignablePermissionRole,
  type PermissionsMap,
  type RolePreset,
} from '../config/permissions';
import {
  deleteRolePreset,
  listRolePresets,
  saveRolePreset,
  seedDefaultPresetsIfMissing,
} from '../services/presetsService';
import type { UserAccount } from '../types/auth';
import { translateFirebaseAuthError } from '../utils/validation';
import { PermissionsChecklist } from './PermissionsChecklist';

interface RolePresetsModalProps {
  adminProfile: UserAccount;
  onClose: () => void;
  onChanged?: () => void;
}

export const RolePresetsModal: React.FC<RolePresetsModalProps> = ({
  adminProfile,
  onClose,
  onChanged,
}) => {
  const [presets, setPresets] = useState<RolePreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [editingPreset, setEditingPreset] = useState<RolePreset | 'new' | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [targetRole, setTargetRole] = useState<AssignablePermissionRole>('staff');
  const [permissions, setPermissions] = useState<PermissionsMap>({});
  const [saving, setSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<RolePreset | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadPresets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await seedDefaultPresetsIfMissing(adminProfile).catch(() => 0);
      const list = await listRolePresets();
      setPresets(list);
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setLoading(false);
    }
  }, [adminProfile]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const startCreate = () => {
    setEditingPreset('new');
    setName('');
    setDescription('');
    setTargetRole('staff');
    setPermissions({});
    setError(null);
    setStatusMessage(null);
  };

  const startEdit = (preset: RolePreset) => {
    setEditingPreset(preset);
    setName(preset.name);
    setDescription(preset.description);
    setTargetRole(preset.targetRole);
    setPermissions({ ...preset.permissions });
    setError(null);
    setStatusMessage(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setStatusMessage(null);

    try {
      const saved = await saveRolePreset(adminProfile, {
        id: editingPreset && editingPreset !== 'new' ? editingPreset.id : undefined,
        name,
        description,
        targetRole,
        permissions,
        isSystem: editingPreset && editingPreset !== 'new' ? editingPreset.isSystem : false,
      });
      setStatusMessage(
        `تم حفظ القالب "${saved.name}". الحسابات الحالية لن تتغير تلقائياً حتى تعيد تطبيق القالب يدوياً.`
      );
      setEditingPreset(null);
      await loadPresets();
      onChanged?.();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    setStatusMessage(null);
    try {
      await deleteRolePreset(adminProfile, confirmDelete);
      setStatusMessage(`تم حذف القالب "${confirmDelete.name}".`);
      setConfirmDelete(null);
      await loadPresets();
      onChanged?.();
    } catch (err) {
      setError(translateFirebaseAuthError(err).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe">
      <div className="min-h-full flex items-start justify-center py-2 sm:py-6">
        <div className="w-full max-w-3xl rounded-xl border border-zinc-800 bg-[#0b0b0d] overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-zinc-900">
            <div className="flex items-center gap-2.5 min-w-0">
              <Shield className="w-5 h-5 text-[#C9A84C] shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-white truncate">
                  قوالب الصلاحيات الجاهزة والمخصصة
                </h2>
                <p className="text-[11px] text-zinc-400 truncate">
                  تعديل أي قالب لا يغيّر صلاحيات الحسابات الموجودة تلقائياً.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-4">
            {error && (
              <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-3 text-xs sm:text-sm text-red-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#e05252] shrink-0 mt-0.5" />
                <span className="break-words min-w-0">{error}</span>
              </div>
            )}

            {statusMessage && (
              <div className="rounded-lg border border-emerald-800/80 bg-emerald-950/40 p-3 text-xs sm:text-sm text-emerald-200">
                {statusMessage}
              </div>
            )}

            {editingPreset ? (
              <form onSubmit={handleSave} className="space-y-4">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-900">
                  <h3 className="text-sm font-bold text-white">
                    {editingPreset === 'new'
                      ? 'إنشاء قالب صلاحيات جديد'
                      : `تعديل القالب: ${editingPreset.name}`}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingPreset(null)}
                    className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                  >
                    رجوع للقائمة
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <label htmlFor="preset-name" className="block text-xs font-semibold text-zinc-300">
                      اسم القالب
                    </label>
                    <input
                      id="preset-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="مثال: مسؤول مبيعات صباحي"
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="preset-role" className="block text-xs font-semibold text-zinc-300">
                      مخصص لدور
                    </label>
                    <select
                      id="preset-role"
                      value={targetRole}
                      disabled={editingPreset !== 'new' && Boolean(editingPreset.isSystem)}
                      onChange={(e) => {
                        const nextRole = e.target.value as AssignablePermissionRole;
                        setTargetRole(nextRole);
                        setPermissions({});
                      }}
                      className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3 text-sm text-white focus:border-[#C9A84C] focus:outline-none disabled:opacity-60"
                    >
                      <option value="staff">موظف</option>
                      <option value="coach">مدرب</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="preset-desc" className="block text-xs font-semibold text-zinc-300">
                    وصف مختصر (اختياري)
                  </label>
                  <input
                    id="preset-desc"
                    type="text"
                    maxLength={300}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="توضيح سريع لمهام هذا القالب..."
                    className="w-full min-h-[44px] rounded-lg border border-zinc-800 bg-black px-3.5 text-sm text-white focus:border-[#C9A84C] focus:outline-none"
                  />
                </div>

                <PermissionsChecklist
                  role={targetRole}
                  value={permissions}
                  onChange={setPermissions}
                  actor={adminProfile}
                  summaryTitle="هذا القالب يمنح:"
                />

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-zinc-900">
                  <button
                    type="button"
                    onClick={() => setEditingPreset(null)}
                    className="min-h-[44px] px-4 rounded-lg border border-zinc-800 text-sm text-zinc-300 hover:bg-zinc-900 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[44px] px-5 rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] disabled:opacity-60 cursor-pointer"
                  >
                    {saving ? 'جارٍ الحفظ...' : 'حفظ القالب'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void loadPresets()}
                    className="min-h-[40px] px-3 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>تحديث</span>
                  </button>
                  <button
                    type="button"
                    onClick={startCreate}
                    className="min-h-[40px] px-4 rounded-lg bg-[#C9A84C] text-black font-bold text-xs sm:text-sm hover:bg-[#d8ba63] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>قالب جديد</span>
                  </button>
                </div>

                {loading ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-28 rounded-lg border border-zinc-900 bg-zinc-950/60 animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {presets.map((preset) => {
                      const count = Object.values(preset.permissions || {}).filter(Boolean).length;
                      return (
                        <div
                          key={preset.id}
                          className="rounded-lg border border-zinc-800/90 bg-black/60 p-4 flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h4 className="text-sm font-bold text-white truncate">
                                  {preset.name}
                                </h4>
                                <p className="text-[11px] text-zinc-400">
                                  {preset.targetRole === 'staff' ? 'موظف' : 'مدرب'}
                                  <span className="mx-1.5 text-zinc-600">·</span>
                                  <span className="font-mono-num tabular-nums">
                                    {count} صلاحية
                                  </span>
                                  {preset.isSystem && (
                                    <>
                                      <span className="mx-1.5 text-zinc-600">·</span>
                                      <span className="text-[#C9A84C]">أساسي</span>
                                    </>
                                  )}
                                </p>
                              </div>
                            </div>
                            {preset.description && (
                              <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                                {preset.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-900">
                            <button
                              type="button"
                              onClick={() => startEdit(preset)}
                              className="min-h-[38px] px-3 rounded-lg border border-zinc-800 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>تعديل</span>
                            </button>
                            {!preset.isSystem && (
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(preset)}
                                className="min-h-[38px] px-3 rounded-lg border border-[#A52A2A]/60 text-xs font-semibold text-[#e05252] hover:bg-[#A52A2A]/15 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>حذف</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {confirmDelete && (
                  <div className="rounded-lg border border-[#A52A2A] bg-[#A52A2A]/15 p-4 space-y-3">
                    <p className="text-xs sm:text-sm text-red-100 leading-relaxed">
                      هل أنت متأكد من حذف القالب &ldquo;{confirmDelete.name}&rdquo;؟ الحسابات التي تم إنشاؤها بهذا القالب ستحتفظ بصلاحياتها الحالية ولن تتأثر.
                    </p>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => setConfirmDelete(null)}
                        className="min-h-[40px] px-4 rounded-lg border border-zinc-700 text-xs font-semibold text-zinc-200 hover:bg-zinc-900 cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDelete()}
                        className="min-h-[40px] px-4 rounded-lg bg-[#A52A2A] text-white font-bold text-xs hover:bg-[#bd3333] disabled:opacity-60 cursor-pointer"
                      >
                        {deleting ? 'جارٍ الحذف...' : 'نعم، حذف القالب'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
