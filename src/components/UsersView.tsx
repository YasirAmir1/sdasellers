import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit3, Eye, EyeOff, Plus, Shield, Trash2, UserCheck, UserX, X } from 'lucide-react';
import { formatDateTime } from '../lib/format';
import { api } from '../services/apiClient';
import {
  AppUser,
  FIELD_LIMITS,
  GovernorateConfig,
  USER_ROLE_LABELS,
  UserRole,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { TableViewSkeleton } from './Skeleton';

interface UsersViewProps {
  token: string;
  currentUserId: string;
  currentUserRole: UserRole;
  currentUserZone: string;
  governorates?: GovernorateConfig[];
  users: AppUser[];
  loading?: boolean;
  onRefresh: () => Promise<void>;
}

const ALL_ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'rep', label: 'مندوب مبيعات' },
  { value: 'supervisor', label: 'مشرف مبيعات' },
  { value: 'sales_manager', label: 'مدير مبيعات' },
  { value: 'data_entry', label: 'مدخل بيانات' },
  { value: 'admin', label: 'مدير عام التطبيق' },
];

const MANAGER_ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'rep', label: 'مندوب مبيعات' },
  { value: 'supervisor', label: 'مشرف مبيعات' },
];

export const UsersView: React.FC<UsersViewProps> = ({
  token,
  currentUserId,
  currentUserRole,
  currentUserZone,
  governorates = [],
  users,
  loading = false,
  onRefresh,
}) => {
  const isAdmin = currentUserRole === 'admin';
  const isSalesManager = currentUserRole === 'sales_manager';
  const availableRoles = isSalesManager ? MANAGER_ROLE_OPTIONS : ALL_ROLE_OPTIONS;
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const normalizedCurrentZone = normalizeGovName(currentUserZone, governorates);
  const defaultZone = govNames.includes(normalizedCurrentZone)
    ? normalizedCurrentZone
    : govNames[0] || 'تكريت';

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AppUser | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('rep');
  const [assignedZone, setAssignedZone] = useState<string>(defaultZone);
  const [supervisorId, setSupervisorId] = useState<string>('');
  const [repCode, setRepCode] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AppUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [visiblePasswordsMap, setVisiblePasswordsMap] = useState<Record<string, string>>({});
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [showModalPassword, setShowModalPassword] = useState(false);

  const syncManagedPasswords = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.listUsers(token);
      const nextMap: Record<string, string> = {};
      for (const u of res.users) {
        if (typeof u.visiblePassword === 'string' && u.visiblePassword.length > 0) {
          nextMap[u.id] = u.visiblePassword;
        }
      }
      setVisiblePasswordsMap(nextMap);
    } catch {
      // Keep existing map if authorized user-list refresh fails transiently
    }
  }, [token]);

  useEffect(() => {
    void syncManagedPasswords();
  }, [syncManagedPasswords, users]);

  const togglePasswordReveal = (userId: string) => {
    setRevealedIds((prev) => ({ ...prev, [userId]: !prev[userId] }));
  };

  const userNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      map.set(u.id, u.displayName);
    }
    return map;
  }, [users]);

  const supervisorsForZone = useMemo(() => {
    const targetZone = normalizeGovName(assignedZone, governorates) || assignedZone;
    return users.filter(
      (u) => u.role === 'supervisor' && (normalizeGovName(u.assignedZone, governorates) || u.assignedZone) === targetZone
    );
  }, [users, assignedZone, governorates]);

  const openAdd = () => {
    setEditing(null);
    setUsername('');
    setDisplayName('');
    setPassword('');
    setRole('rep');
    setAssignedZone(isSalesManager ? defaultZone : govNames[0] || 'الانبار');
    setSupervisorId('');
    setRepCode('');
    setPhone('');
    setErrorMsg(null);
    setShowModalPassword(false);
    setFormOpen(true);
  };

  const openEdit = (u: AppUser) => {
    setEditing(u);
    setUsername(u.username);
    setDisplayName(u.displayName);
    setPassword('');
    setRole(u.role);
    const normUserZone = normalizeGovName(u.assignedZone, governorates);
    const isGov = normUserZone !== '' && govNames.includes(normUserZone);
    setAssignedZone(isGov ? normUserZone : u.role === 'admin' ? 'كل المحافظات' : defaultZone);
    setSupervisorId(u.supervisorId || '');
    setRepCode(u.repCode || '');
    setPhone(u.phone || '');
    setErrorMsg(null);
    setShowModalPassword(false);
    setFormOpen(true);
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    const normAssigned = normalizeGovName(assignedZone, governorates);
    if (nextRole !== 'admin' && !govNames.includes(normAssigned)) {
      setAssignedZone(isSalesManager ? defaultZone : govNames[0] || 'الانبار');
    }
    if (nextRole !== 'rep') {
      setSupervisorId('');
      setRepCode('');
    }
  };

  const handleZoneChange = (nextZone: string) => {
    setAssignedZone(nextZone);
    if (supervisorId) {
      const sup = users.find((u) => u.id === supervisorId);
      if (!sup || (normalizeGovName(sup.assignedZone, governorates) || sup.assignedZone) !== nextZone) {
        setSupervisorId('');
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedUsername = username.trim().toLowerCase();
    if ((!editing || isAdmin) && !/^[a-zA-Z0-9_.-]{3,40}$/.test(trimmedUsername)) {
      setErrorMsg('اسم المستخدم يجب أن يكون بالإنجليزية (3 إلى 40 حرفاً: أحرف، أرقام، _ . -).');
      return;
    }
    const trimmedPhone = phone.trim();
    if (role === 'rep' && !trimmedPhone) {
      setErrorMsg('يرجى إدخال رقم هاتف المندوب لإرسال الديون عبر واتساب.');
      return;
    }
    setSaving(true);
    try {
      const effectiveZone = isSalesManager ? defaultZone : assignedZone;
      const effectiveSup = role === 'rep' ? supervisorId : '';
      const effectiveRepCode = role === 'rep' ? repCode.trim() : '';

      if (editing) {
        const res = await api.updateUser(token, editing.id, {
          ...(isAdmin ? { username: trimmedUsername } : {}),
          displayName,
          role,
          assignedZone: effectiveZone,
          supervisorId: effectiveSup,
          repCode: effectiveRepCode,
          phone: trimmedPhone,
          ...(password.trim().length > 0 ? { password } : {}),
        });
        const updatedVisPw = res.user.visiblePassword;
        if (typeof updatedVisPw === 'string' && updatedVisPw.length > 0) {
          setVisiblePasswordsMap((prev) => ({ ...prev, [res.user.id]: updatedVisPw }));
        }
      } else {
        const res = await api.createUser(token, {
          username: trimmedUsername,
          displayName: displayName.trim(),
          password,
          role,
          assignedZone: effectiveZone,
          supervisorId: effectiveSup,
          repCode: effectiveRepCode,
          phone: trimmedPhone,
        });
        const createdVisPw = res.user.visiblePassword;
        if (typeof createdVisPw === 'string' && createdVisPw.length > 0) {
          setVisiblePasswordsMap((prev) => ({ ...prev, [res.user.id]: createdVisPw }));
        }
      }
      await onRefresh();
      await syncManagedPasswords();
      setFormOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ بيانات المستخدم.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (u: AppUser) => {
    setErrorMsg(null);
    try {
      await api.updateUser(token, u.id, { isActive: !u.isActive });
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تغيير حالة الحساب.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await api.deleteUser(token, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الحساب.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && users.length === 0) {
    return <TableViewSkeleton rows={5} cols={5} showToolbar={false} />;
  }

  return (
    <div className="space-y-5">
      {errorMsg && !formOpen && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            إدارة حسابات الفريق والصلاحيات
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isSalesManager
              ? `إدارة المشرفين والمندوبين وتعيين المندوبين للمشرفين في محافظة ${getGovernorateLabel(defaultZone, governorates)}`
              : 'تحديد اسم المستخدم وكلمة المرور والصلاحية والمحافظة وربط المندوبين بالمشرفين'}
          </p>
        </div>

        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة مستخدم جديد</span>
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {users.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد حسابات مضافة بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">الاسم الكامل</th>
                  <th className="py-3 px-4 font-semibold">اسم المستخدم</th>
                  <th className="py-3 px-4 font-semibold">كلمة المرور</th>
                  <th className="py-3 px-4 font-semibold">الصلاحية</th>
                  <th className="py-3 px-4 font-semibold">المحافظة</th>
                  <th className="py-3 px-4 font-semibold">المشرف المسؤول</th>
                  <th className="py-3 px-4 font-semibold">الحالة</th>
                  <th className="py-3 px-4 font-semibold">تاريخ الإنشاء</th>
                  <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => {
                  const isSelf = u.id === currentUserId;
                  const canEditRow =
                    !isSalesManager || (u.role === 'supervisor' || u.role === 'rep');
                  const supName =
                    u.role === 'rep'
                      ? u.supervisorId
                        ? userNameMap.get(u.supervisorId) || 'غير موجود'
                        : 'غير معيّن'
                      : '—';
                  const resolvedPassword = visiblePasswordsMap[u.id] ?? u.visiblePassword;
                  const hasStoredPassword =
                    typeof resolvedPassword === 'string' && resolvedPassword.length > 0;
                  const isRevealed = Boolean(revealedIds[u.id]);

                  return (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                        <div>{u.displayName}</div>
                        {u.role === 'rep' && (u.repCode || u.phone) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono">
                            {u.repCode && (
                              <span className="text-teal-700 dark:text-teal-400">
                                كود المندوب: {u.repCode}
                              </span>
                            )}
                            {u.phone && (
                              <span dir="ltr" className="text-emerald-700 dark:text-emerald-400">
                                {u.phone}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300" dir="ltr">
                        {u.username}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5" dir="ltr">
                          {isRevealed ? (
                            hasStoredPassword ? (
                              <span className="font-mono text-xs text-slate-800 dark:text-slate-200 select-all">
                                {resolvedPassword}
                              </span>
                            ) : (
                              <span
                                dir="rtl"
                                className="text-[11px] text-amber-700 dark:text-amber-400 whitespace-nowrap"
                              >
                                يلزم تحديثها للإظهار
                              </span>
                            )
                          ) : (
                            <span
                              aria-label="كلمة المرور مخفية"
                              className="font-mono text-xs tracking-widest text-slate-500 dark:text-slate-400 select-none"
                            >
                              ••••••••
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => togglePasswordReveal(u.id)}
                            title={isRevealed ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            aria-label={isRevealed ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            className="p-1 text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer shrink-0"
                          >
                            {isRevealed ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {(u.role === 'admin' || u.role === 'sales_manager' || u.role === 'supervisor') && (
                            <Shield className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                          )}
                          <span>{USER_ROLE_LABELS[u.role] || u.role}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {u.assignedZone === 'كل المناطق' || u.assignedZone === 'كل المحافظات'
                          ? 'كل المحافظات'
                          : getGovernorateLabel(u.assignedZone, governorates)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                        {supName}
                      </td>
                      <td
                        className={`py-3 px-4 text-xs font-semibold ${
                          u.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {u.isActive ? 'نشط' : 'موقوف'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span dir="ltr" className="inline-block font-mono">
                          {formatDateTime(u.createdAt)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          {canEditRow && (
                            <button
                              type="button"
                              onClick={() => openEdit(u)}
                              title="تعديل / تعيين المشرف / تغيير كلمة المرور"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {!isSelf && canEditRow && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(u)}
                                title={u.isActive ? 'إيقاف الحساب' : 'تفعيل الحساب'}
                                className="p-1.5 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded cursor-pointer"
                              >
                                {u.isActive ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(u)}
                                title="حذف المستخدم"
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit User Modal */}
      {formOpen && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setFormOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                {editing ? `تعديل حساب: ${editing.username}` : 'إنشاء حساب مستخدم جديد'}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                الاسم الكامل *
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.displayName}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="مثال: علي - الانبار"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            {(!editing || isAdmin) && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اسم المستخدم (بالإنجليزية للدخول) *
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  maxLength={FIELD_LIMITS.username}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ali_anbar"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {editing ? 'كلمة مرور جديدة (اتركها فارغة للإبقاء على الحالية)' : 'كلمة المرور *'}
              </label>
              <div className="relative">
                <input
                  type={showModalPassword ? 'text' : 'password'}
                  required={!editing}
                  minLength={editing ? 0 : 4}
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="4 أحرف أو أكثر"
                  className="w-full pl-9 pr-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowModalPassword((v) => !v)}
                  title={showModalPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  aria-label={showModalPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showModalPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  الصلاحية
                </label>
                <select
                  value={role}
                  onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {availableRoles.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة
                </label>
                {isSalesManager ? (
                  <input
                    type="text"
                    disabled
                    value={getGovernorateLabel(defaultZone, governorates)}
                    className="w-full px-3 py-2 text-sm bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-500 cursor-not-allowed"
                  />
                ) : (
                  <select
                    value={assignedZone}
                    onChange={(e) => handleZoneChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {govNames.map((z) => (
                      <option key={z} value={z}>
                        {getGovernorateLabel(z, governorates)}
                      </option>
                    ))}
                    {role === 'admin' && (
                      <option value="كل المحافظات">كل المحافظات (مدير عام التطبيق)</option>
                    )}
                  </select>
                )}
              </div>
            </div>

            {role === 'rep' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    رقم هاتف المندوب (لإرسال الديون عبر واتساب) *
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    maxLength={FIELD_LIMITS.phone}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="07XXXXXXXXX"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    كود المندوب (للربط التلقائي مع ملف إكسل الزبائن)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    maxLength={FIELD_LIMITS.repCode}
                    value={repCode}
                    onChange={(e) => setRepCode(e.target.value)}
                    placeholder="مثال: REP-01 أو 301"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    تعيين المشرف المسؤول (ضمن نفس المحافظة)
                  </label>
                  <select
                    value={supervisorId}
                    onChange={(e) => setSupervisorId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">بدون مشرف محدد</option>
                    {supervisorsForZone.map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.displayName} ({sup.username})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer disabled:opacity-60"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ الحساب'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="حذف حساب المستخدم"
        message={
          deleteTarget
            ? `هل تريد حذف حساب "${deleteTarget.displayName}" (${deleteTarget.username}) نهائياً؟`
            : ''
        }
        confirmLabel="حذف الحساب"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

