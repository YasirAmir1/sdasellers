import React, { useEffect, useMemo, useState } from 'react';
import { Check, Coins, X } from 'lucide-react';
import { api } from '../services/apiClient';
import {
  AppUser,
  Governorate,
  GovernorateConfig,
  RepPerformanceBonus,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';

interface AdditionalTargetsEditModalProps {
  open: boolean;
  token: string;
  year: number;
  month: number;
  defaultGovernorate: Governorate;
  defaultRepId?: string;
  governorates?: GovernorateConfig[];
  users: AppUser[];
  bonuses: RepPerformanceBonus[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const AdditionalTargetsEditModal: React.FC<AdditionalTargetsEditModalProps> = ({
  open,
  token,
  year,
  month,
  defaultGovernorate,
  defaultRepId,
  governorates = [],
  users,
  bonuses,
  onClose,
  onSaved,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const resolveUserGov = (zone?: string): Governorate =>
    normalizeGovName(zone, governorates) || 'تكريت';

  const [gov, setGov] = useState<Governorate>(defaultGovernorate);
  const [repId, setRepId] = useState<string>(defaultRepId || '');
  const [incentiveAmount, setIncentiveAmount] = useState<string>('0');
  const [monetaryTarget, setMonetaryTarget] = useState<string>('0');
  const [monetarySales, setMonetarySales] = useState<string>('0');
  const [requiredShops, setRequiredShops] = useState<string>('0');
  const [soldShops, setSoldShops] = useState<string>('0');
  const [confirmProductName, setConfirmProductName] = useState<string>('');
  const [confirmCustomersTarget, setConfirmCustomersTarget] = useState<string>('0');
  const [confirmCustomersSold, setConfirmCustomersSold] = useState<string>('0');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const repsForGov = useMemo(
    () =>
      users.filter(
        (u) => u.role === 'rep' && u.isActive && resolveUserGov(u.assignedZone) === gov
      ),
    [users, gov, governorates]
  );

  const loadBonusFields = (targetGov: Governorate, targetRepId: string) => {
    const existing = bonuses.find(
      (b) => b.governorate === targetGov && b.repId === targetRepId
    );
    setIncentiveAmount(String(existing?.incentiveAmount ?? 0));
    setMonetaryTarget(String(existing?.monetaryTarget ?? 0));
    setMonetarySales(String(existing?.monetarySales ?? 0));
    setRequiredShops(String(existing?.requiredShops ?? 0));
    setSoldShops(String(existing?.soldShops ?? 0));
    setConfirmProductName(existing?.confirmProductName ?? '');
    setConfirmCustomersTarget(String(existing?.confirmCustomersTarget ?? 0));
    setConfirmCustomersSold(String(existing?.confirmCustomersSold ?? 0));
  };

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    const targetGov = defaultRepId
      ? (() => {
          const u = users.find((x) => x.id === defaultRepId);
          return u ? resolveUserGov(u.assignedZone) : defaultGovernorate;
        })()
      : defaultGovernorate;
    setGov(targetGov);
    const matchingReps = users.filter(
      (u) => u.role === 'rep' && u.isActive && resolveUserGov(u.assignedZone) === targetGov
    );
    const initialRepId =
      defaultRepId && matchingReps.some((r) => r.id === defaultRepId)
        ? defaultRepId
        : matchingReps[0]?.id || '';
    setRepId(initialRepId);
    loadBonusFields(targetGov, initialRepId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultGovernorate, defaultRepId]);

  if (!open) return null;

  const handleGovChange = (nextGov: Governorate) => {
    setGov(nextGov);
    const matchingReps = users.filter(
      (u) => u.role === 'rep' && u.isActive && resolveUserGov(u.assignedZone) === nextGov
    );
    const nextRepId = matchingReps[0]?.id || '';
    setRepId(nextRepId);
    loadBonusFields(nextGov, nextRepId);
  };

  const handleRepChange = (nextRepId: string) => {
    setRepId(nextRepId);
    loadBonusFields(gov, nextRepId);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repId) {
      setErrorMsg('يرجى اختيار المندوب أولاً.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      await api.saveRepBonus(token, {
        year,
        month,
        governorate: gov,
        repId,
        incentiveAmount: Math.max(0, Number(incentiveAmount) || 0),
        monetaryTarget: Math.max(0, Number(monetaryTarget) || 0),
        monetarySales: Math.max(0, Number(monetarySales) || 0),
        requiredShops: Math.max(0, Math.round(Number(requiredShops) || 0)),
        soldShops: Math.max(0, Math.round(Number(soldShops) || 0)),
        confirmProductName: confirmProductName.trim(),
        confirmCustomersTarget: Math.max(0, Math.round(Number(confirmCustomersTarget) || 0)),
        confirmCustomersSold: Math.max(0, Math.round(Number(confirmCustomersSold) || 0)),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الأهداف الإضافية والحوافز.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-xl w-full p-5 space-y-4 shadow-xl max-h-[92dvh] flex flex-col">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-blue-600" />
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              تعديل الحوافز والأهداف الإضافية ({month}/{year})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto flex-1 pl-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المحافظة
              </label>
              <select
                value={gov}
                onChange={(e) => handleGovChange(e.target.value as Governorate)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {govNames.map((g) => (
                  <option key={g} value={g}>
                    {getGovernorateLabel(g, governorates)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المندوب
              </label>
              <select
                required
                value={repId}
                onChange={(e) => handleRepChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">اختر المندوب...</option>
                {repsForGov.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.displayName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                الحوافز الكلية لحد الآن (د.ع)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                dir="ltr"
                value={incentiveAmount}
                onChange={(e) => setIncentiveAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                تاركت ديناري شهري (د.ع)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                dir="ltr"
                value={monetaryTarget}
                onChange={(e) => setMonetaryTarget(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                مبيعات ديناري شهري (د.ع)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                dir="ltr"
                value={monetarySales}
                onChange={(e) => setMonetarySales(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                مطلوب تبيع لعدد محلات
              </label>
              <input
                type="number"
                min="0"
                dir="ltr"
                value={requiredShops}
                onChange={(e) => setRequiredShops(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                تم بيع لعدد محلات
              </label>
              <input
                type="number"
                min="0"
                dir="ltr"
                value={soldShops}
                onChange={(e) => setSoldShops(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                اسم المنتج التأكيدي
              </label>
              <input
                type="text"
                maxLength={120}
                value={confirmProductName}
                onChange={(e) => setConfirmProductName(e.target.value)}
                placeholder="مثال: جبن اماه 200 غم"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                تاركت زبائن شهري
              </label>
              <input
                type="number"
                min="0"
                dir="ltr"
                value={confirmCustomersTarget}
                onChange={(e) => setConfirmCustomersTarget(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                تم بيع لهم
              </label>
              <input
                type="number"
                min="0"
                dir="ltr"
                value={confirmCustomersSold}
                onChange={(e) => setConfirmCustomersSold(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || !repId}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
