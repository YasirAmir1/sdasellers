import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Calendar, ChevronDown, ChevronUp, Download, MapPin, Moon, Plus, Save, Sun } from 'lucide-react';
import { api } from '../services/apiClient';
import {
  BusinessSettings,
  DEFAULT_GOVERNORATES,
  FIELD_LIMITS,
  GOVERNORATE_LABELS,
  GovernorateConfig,
} from '../types';

interface SettingsViewProps {
  token: string;
  settings: BusinessSettings | null;
  governorates?: GovernorateConfig[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onRefresh: () => Promise<void>;
}

const FALLBACK_GOVERNORATES: GovernorateConfig[] = DEFAULT_GOVERNORATES.map((name, idx) => ({
  id: `gov_default_${idx + 1}`,
  name,
  label: GOVERNORATE_LABELS[name] || name,
  branchName: `فرع ${GOVERNORATE_LABELS[name] || name}`,
  phone: '',
  address: name,
  invoiceFooter: '',
  defaultWorkingDays: 26,
  isDefault: true,
  isActive: true,
}));

interface GovernorateCardProps {
  token: string;
  gov: GovernorateConfig;
  onRefresh: () => Promise<void>;
}

const GovernorateSettingsCard: React.FC<GovernorateCardProps> = ({ token, gov, onRefresh }) => {
  const [label, setLabel] = useState(gov.label || gov.name);
  const [branchName, setBranchName] = useState(gov.branchName || `فرع ${gov.label || gov.name}`);
  const [phone, setPhone] = useState(gov.phone || '');
  const [address, setAddress] = useState(gov.address || gov.name);
  const [invoiceFooter, setInvoiceFooter] = useState(gov.invoiceFooter || '');
  const [defaultWorkingDays, setDefaultWorkingDays] = useState<number>(gov.defaultWorkingDays || 26);
  const [isActive, setIsActive] = useState<boolean>(gov.isActive !== false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setLabel(gov.label || gov.name);
    setBranchName(gov.branchName || `فرع ${gov.label || gov.name}`);
    setPhone(gov.phone || '');
    setAddress(gov.address || gov.name);
    setInvoiceFooter(gov.invoiceFooter || '');
    setDefaultWorkingDays(gov.defaultWorkingDays || 26);
    setIsActive(gov.isActive !== false);
  }, [gov]);

  const handleSaveGov = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    setErrorMsg(null);
    try {
      const clampedDays = Math.min(31, Math.max(1, Math.round(Number(defaultWorkingDays) || 26)));
      await api.updateGovernorate(token, gov.id, {
        label: label.trim() || gov.name,
        branchName: branchName.trim() || `فرع ${label.trim() || gov.name}`,
        phone: phone.trim(),
        address: address.trim(),
        invoiceFooter: invoiceFooter.trim(),
        defaultWorkingDays: clampedDays,
        isActive,
      });
      await onRefresh();
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ إعدادات المحافظة.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSaveGov}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4"
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
        className={`flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none ${
          expanded ? 'pb-3 border-b border-slate-100 dark:border-slate-800' : ''
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              {gov.label || gov.name}
            </h3>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {gov.branchName || `فرع ${gov.label || gov.name}`} · أيام العمل: {gov.defaultWorkingDays || 26}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
              isActive
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
            }`}
          >
            {isActive ? 'نشطة' : 'موقوفة'}
          </span>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </div>

      {expanded && (
        <>

      {errorMsg && (
        <div
          role="alert"
          className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
        >
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            اسم العرض للمحافظة
          </label>
          <input
            type="text"
            required
            maxLength={80}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            اسم الفرع / المكتب
          </label>
          <input
            type="text"
            required
            maxLength={120}
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            رقم هاتف الفرع
          </label>
          <input
            type="tel"
            dir="ltr"
            maxLength={FIELD_LIMITS.phone}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="07XXXXXXXXX"
            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            أيام العمل الافتراضية شهرياً (1 - 31)
          </label>
          <input
            type="number"
            min={1}
            max={31}
            dir="ltr"
            value={defaultWorkingDays}
            onChange={(e) => setDefaultWorkingDays(Math.min(31, Math.max(1, Number(e.target.value) || 26)))}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            عنوان الفرع
          </label>
          <input
            type="text"
            maxLength={FIELD_LIMITS.businessAddress}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            ملاحظة تذييل فواتير الفرع (اختياري)
          </label>
          <input
            type="text"
            maxLength={FIELD_LIMITS.invoiceFooter}
            value={invoiceFooter}
            onChange={(e) => setInvoiceFooter(e.target.value)}
            placeholder="تُستخدم عند الطباعة لفواتير هذه المحافظة"
            className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div className="sm:col-span-2 flex items-center gap-2 pt-1">
          <input
            id={`gov-active-${gov.id}`}
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="w-4 h-4 accent-teal-700 cursor-pointer"
          />
          <label
            htmlFor={`gov-active-${gov.id}`}
            className="text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            تفعيل المحافظة في قوائم الحسابات والمنتجات والديون والأهداف
          </label>
        </div>
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
        {savedNotice ? (
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            تم حفظ إعدادات {gov.label || gov.name} بنجاح.
          </span>
        ) : (
          <span />
        )}
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات المحافظة'}</span>
        </button>
      </div>
        </>
      )}
    </form>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  token,
  settings,
  governorates,
  darkMode,
  onToggleDarkMode,
  onRefresh,
}) => {
  const [businessName, setBusinessName] = useState(
    settings?.businessName || 'مكتب Kallah-Iraq للمبيعات والتوزيع'
  );
  const [businessPhone, setBusinessPhone] = useState(settings?.businessPhone || '07701234567');
  const [businessAddress, setBusinessAddress] = useState(
    settings?.businessAddress || 'Kallah-Iraq'
  );
  const [invoiceFooter, setInvoiceFooter] = useState(
    settings?.invoiceFooter || 'شكراً لتعاملكم مع مكتب Kallah-Iraq للمبيعات والتوزيع'
  );
  const [exchangeRateIqd, setExchangeRateIqd] = useState(settings?.exchangeRateIqd || 1500);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  // Current month working days (Admin-only)
  const nowDate = useMemo(() => new Date(), []);
  const currentYear = nowDate.getFullYear();
  const currentMonth = nowDate.getMonth() + 1;
  const [currentWorkingDays, setCurrentWorkingDays] = useState<string>('26');
  const [loadingWorkingDays, setLoadingWorkingDays] = useState(false);
  const [savingWorkingDays, setSavingWorkingDays] = useState(false);
  const [workingDaysNotice, setWorkingDaysNotice] = useState<string | null>(null);
  const [workingDaysError, setWorkingDaysError] = useState<string | null>(null);

  // Add new governorate form state
  const [newGovName, setNewGovName] = useState('');
  const [newGovLabel, setNewGovLabel] = useState('');
  const [newGovBranchName, setNewGovBranchName] = useState('');
  const [newGovPhone, setNewGovPhone] = useState('');
  const [newGovAddress, setNewGovAddress] = useState('');
  const [newGovFooter, setNewGovFooter] = useState('');
  const [newGovWorkingDays, setNewGovWorkingDays] = useState<number>(26);
  const [creatingGov, setCreatingGov] = useState(false);
  const [govAddSuccess, setGovAddSuccess] = useState<string | null>(null);
  const [govAddError, setGovAddError] = useState<string | null>(null);

  const governorateList = useMemo(
    () => (governorates && governorates.length > 0 ? governorates : FALLBACK_GOVERNORATES),
    [governorates]
  );

  useEffect(() => {
    if (settings) {
      setBusinessName(settings.businessName);
      setBusinessPhone(settings.businessPhone);
      setBusinessAddress(settings.businessAddress);
      setInvoiceFooter(settings.invoiceFooter);
      setExchangeRateIqd(settings.exchangeRateIqd);
    }
  }, [settings]);

  useEffect(() => {
    let cancelled = false;
    setLoadingWorkingDays(true);
    api
      .getWorkingDays(token, currentYear, currentMonth)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res?.workingDays) ? res.workingDays : [];
        if (list.length > 0 && list[0].workingDays > 0) {
          setCurrentWorkingDays(String(list[0].workingDays));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingWorkingDays(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentYear, currentMonth]);

  const handleSaveCurrentWorkingDays = async (e: React.FormEvent) => {
    e.preventDefault();
    setWorkingDaysNotice(null);
    setWorkingDaysError(null);
    const days = parseInt(currentWorkingDays, 10);
    if (isNaN(days) || days < 1 || days > 31) {
      setWorkingDaysError('يرجى إدخال عدد أيام عمل صحيح بين 1 و 31.');
      return;
    }
    setSavingWorkingDays(true);
    try {
      const activeGovNames = governorateList
        .filter((g) => g.isActive !== false && g.name)
        .map((g) => g.name);
      await api.saveWorkingDaysBulk(token, {
        year: currentYear,
        month: currentMonth,
        workingDays: days,
        governorates: activeGovNames,
      });
      await onRefresh();
      setWorkingDaysNotice(`تم حفظ عدد أيام العمل الحالية (${days} يوم) للشهر الحالي بنجاح.`);
    } catch (err) {
      setWorkingDaysError(err instanceof Error ? err.message : 'تعذر حفظ عدد أيام العمل الحالية.');
    } finally {
      setSavingWorkingDays(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    setErrorMsg(null);
    try {
      await api.updateSettings(token, {
        businessName,
        businessPhone,
        businessAddress,
        invoiceFooter,
        exchangeRateIqd,
      });
      await onRefresh();
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateGovernorate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGovAddError(null);
    setGovAddSuccess(null);

    const trimmedName = newGovName.trim().replace(/\s+/g, ' ');
    if (trimmedName.length < 2) {
      setGovAddError('يرجى إدخال اسم محافظة صحيح (حرفان على الأقل).');
      return;
    }

    setCreatingGov(true);
    try {
      const displayLabel = newGovLabel.trim() || trimmedName;
      await api.createGovernorate(token, {
        name: trimmedName,
        label: displayLabel,
        branchName: newGovBranchName.trim() || `فرع ${displayLabel}`,
        phone: newGovPhone.trim(),
        address: newGovAddress.trim() || displayLabel,
        invoiceFooter: newGovFooter.trim(),
        defaultWorkingDays: Math.min(31, Math.max(1, Math.round(Number(newGovWorkingDays) || 26))),
      });
      await onRefresh();
      setNewGovName('');
      setNewGovLabel('');
      setNewGovBranchName('');
      setNewGovPhone('');
      setNewGovAddress('');
      setNewGovFooter('');
      setNewGovWorkingDays(26);
      setGovAddSuccess(`تمت إضافة محافظة "${displayLabel}" بنجاح، وأصبحت متاحة لإنشاء الحسابات وإدارة المبيعات والمخزون والأهداف.`);
    } catch (err) {
      setGovAddError(err instanceof Error ? err.message : 'تعذر إضافة المحافظة الجديدة.');
    } finally {
      setCreatingGov(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
        >
          {errorMsg}
        </div>
      )}

      {/* Current Working Days Section (Main Admin Only) */}
      <form
        onSubmit={handleSaveCurrentWorkingDays}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                عدد أيام العمل الحالية
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                إدخال وحفظ عدد أيام العمل الفعلية للشهر الحالي (<span dir="ltr" className="font-mono">{currentMonth}/{currentYear}</span>) — التاركت اليومي = التاركت الشهري ÷ عدد أيام العمل الحالية
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              type="number"
              min={1}
              max={31}
              required
              dir="ltr"
              disabled={loadingWorkingDays || savingWorkingDays}
              value={currentWorkingDays}
              onChange={(e) => setCurrentWorkingDays(e.target.value)}
              aria-label="عدد أيام العمل الحالية"
              className="w-24 px-3 py-2 text-sm font-mono tabular-nums text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="submit"
              disabled={loadingWorkingDays || savingWorkingDays}
              className="inline-flex items-center gap-2 px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              <span>{savingWorkingDays ? 'جاري الحفظ...' : 'حفظ'}</span>
            </button>
          </div>
        </div>

        {workingDaysError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
          >
            {workingDaysError}
          </div>
        )}
        {workingDaysNotice && (
          <div
            role="status"
            className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
          >
            {workingDaysNotice}
          </div>
        )}
      </form>

      {/* General Business Header & Invoice Settings */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            بيانات المكتب وترويسة الفاتورة
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            تظهر هذه البيانات في أعلى وأسفل الفواتير المطبوعة للعملاء
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              اسم المكتب / الشركة
            </label>
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.businessName}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              رقم هاتف المكتب
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.businessPhone}
              value={businessPhone}
              onChange={(e) => setBusinessPhone(e.target.value)}
              dir="ltr"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              سعر الصرف المرجعي (1 دولار = د.ع)
            </label>
            <input
              type="number"
              min={100}
              max={100000}
              dir="ltr"
              value={exchangeRateIqd}
              onChange={(e) => setExchangeRateIqd(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              العنوان في Kallah-Iraq
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.businessAddress}
              value={businessAddress}
              onChange={(e) => setBusinessAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              ملاحظة تذييل الفاتورة
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.invoiceFooter}
              value={invoiceFooter}
              onChange={(e) => setInvoiceFooter(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
          {savedNotice ? (
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              تم حفظ الإعدادات بنجاح.
            </span>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'جاري الحفظ...' : 'حفظ التغييرات'}</span>
          </button>
        </div>
      </form>

      {/* Add New Governorate Section */}
      <form
        onSubmit={handleCreateGovernorate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              إضافة محافظة جديدة للتطبيق
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تُفعّل المحافظة الجديدة بنفس خصائص المحافظات الحالية (المندوبين، المشرفين، المدراء، المخزون، الزبائن، الديون، الأهداف والتقارير)
            </p>
          </div>
        </div>

        {govAddError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
          >
            {govAddError}
          </div>
        )}
        {govAddSuccess && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            {govAddSuccess}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              اسم المحافظة الأساسي *
            </label>
            <input
              type="text"
              required
              maxLength={60}
              value={newGovName}
              onChange={(e) => setNewGovName(e.target.value)}
              placeholder="مثال: بابل أو كركوك"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              الاسم المعروض في القوائم (اختياري)
            </label>
            <input
              type="text"
              maxLength={80}
              value={newGovLabel}
              onChange={(e) => setNewGovLabel(e.target.value)}
              placeholder="مثال: بابل (الحلة)"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              اسم الفرع
            </label>
            <input
              type="text"
              maxLength={120}
              value={newGovBranchName}
              onChange={(e) => setNewGovBranchName(e.target.value)}
              placeholder="مثال: فرع بابل للمبيعات"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              رقم هاتف الفرع
            </label>
            <input
              type="tel"
              dir="ltr"
              maxLength={FIELD_LIMITS.phone}
              value={newGovPhone}
              onChange={(e) => setNewGovPhone(e.target.value)}
              placeholder="07XXXXXXXXX"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              عنوان الفرع
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.businessAddress}
              value={newGovAddress}
              onChange={(e) => setNewGovAddress(e.target.value)}
              placeholder="المركز / الشارع الرئيسي"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              أيام العمل الافتراضية شهرياً (1 - 31)
            </label>
            <input
              type="number"
              min={1}
              max={31}
              dir="ltr"
              value={newGovWorkingDays}
              onChange={(e) => setNewGovWorkingDays(Math.min(31, Math.max(1, Number(e.target.value) || 26)))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              ملاحظة تذييل فواتير الفرع (اختياري)
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.invoiceFooter}
              value={newGovFooter}
              onChange={(e) => setNewGovFooter(e.target.value)}
              placeholder="ملاحظة أسفل الفواتير الخاصة بهذه المحافظة"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="submit"
            disabled={creatingGov}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            <span>{creatingGov ? 'جاري الإضافة...' : 'إضافة المحافظة وتفعيلها'}</span>
          </button>
        </div>
      </form>

      {/* Appearance Settings */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              مظهر الواجهة
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              التبديل بين الوضع الفاتح والوضع الداكن للعمل الميداني أو الليلي
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'الوضع الفاتح' : 'الوضع الداكن'}</span>
          </button>
        </div>
      </div>

      {/* System Data Backup Export Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              نسخة احتياطية لبيانات النظام
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تصدير نسخة احتياطية شاملة لجميع بيانات النظام (الفواتير، العملاء، الديون، المنتجات، المستخدمين والإعدادات) بصيغة JSON
            </p>
          </div>
          <button
            type="button"
            disabled={backupBusy}
            onClick={async () => {
              setBackupError(null);
              setBackupBusy(true);
              try {
                const res = await fetch('/api/backup/export', {
                  headers: { Authorization: `Bearer ${token}` },
                });
                if (!res.ok) {
                  const errData = await res.json().catch(() => ({}));
                  throw new Error(errData.error || 'تعذر تصدير النسخة الاحتياطية.');
                }
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `kallah-iraq-system-backup-${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
              } catch (err) {
                setBackupError(err instanceof Error ? err.message : 'تعذر تصدير النسخة الاحتياطية.');
              } finally {
                setBackupBusy(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{backupBusy ? 'جاري التصدير...' : 'تصدير نسخة احتياطية (JSON)'}</span>
          </button>
        </div>
        {backupError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
          >
            {backupError}
          </div>
        )}
      </div>

      {/* Per-Governorate Settings Sections */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              إعدادات محافظات العراق والفروع ({governorateList.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              اضغط على أي محافظة لتعديل بيانات الفرع أو تفعيلها أو إيقافها
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {governorateList.map((gov) => (
            <GovernorateSettingsCard
              key={gov.id || gov.name}
              token={token}
              gov={gov}
              onRefresh={onRefresh}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
