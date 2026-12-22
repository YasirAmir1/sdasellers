import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowUpLeft, Building2, Calendar, Layers, Plus, RefreshCw, Save, Store, UserCheck, Users, X } from 'lucide-react';
import { formatIqd, formatNumber, formatShortDate, isSameDay } from '../lib/format';
import {
  calcDailyTargetValue,
  calcInvoiceItemWeightKg,
  normalizeArabicMatchText,
  normalizeCategoryName,
  parseInvoiceLocalDateParts,
  toLocalDateStr,
} from '../lib/performanceMath';
import { api } from '../services/apiClient';
import {
  AppUser,
  Customer,
  GovernorateConfig,
  Invoice,
  MonthlyTarget,
  NavSection,
  Payment,
  Product,
  RepPerformanceBonus,
  TARGET_CATEGORIES,
  TargetCategory,
  WorkingDays,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { formatKgValue } from './PerformanceTargetsTableCard';
import { DashboardSkeleton } from './Skeleton';

interface DashboardViewProps {
  token?: string | null;
  currentUser?: AppUser | null;
  governorates?: GovernorateConfig[];
  users?: AppUser[];
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  payments: Payment[];
  loading: boolean;
  onNavigate: (section: NavSection) => void;
  onOpenInvoice: (invoice: Invoice) => void;
}

const STATUS_META: Record<Invoice['status'], { label: string; cls: string }> = {
  paid: { label: 'مدفوعة', cls: 'text-emerald-700 dark:text-emerald-400' },
  partial: { label: 'دفع جزئي', cls: 'text-amber-700 dark:text-amber-400' },
  credit: { label: 'آجل', cls: 'text-red-700 dark:text-red-400' },
  cancelled: { label: 'ملغاة', cls: 'text-slate-500 dark:text-slate-400 line-through' },
};

function getProgressTone(pct: number, hasTarget: boolean) {
  if (!hasTarget) {
    return {
      badge: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      bar: 'bg-slate-300 dark:bg-slate-700',
    };
  }
  if (pct >= 100) {
    return {
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
      bar: 'bg-emerald-600 dark:bg-emerald-500',
    };
  }
  if (pct >= 70) {
    return {
      badge: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800',
      bar: 'bg-teal-600 dark:bg-teal-500',
    };
  }
  if (pct >= 40) {
    return {
      badge: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
      bar: 'bg-amber-500 dark:bg-amber-400',
    };
  }
  return {
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800',
    bar: 'bg-rose-500 dark:bg-rose-400',
  };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  token,
  currentUser,
  governorates = [],
  users = [],
  products,
  customers,
  invoices,
  payments,
  loading,
  onNavigate,
  onOpenInvoice,
}) => {
  const todayRef = useMemo(() => new Date(), []);
  const currentYear = todayRef.getFullYear();
  const currentMonth = todayRef.getMonth() + 1;
  const todayStr = useMemo(() => toLocalDateStr(todayRef), [todayRef]);

  const [targets, setTargets] = useState<MonthlyTarget[]>([]);
  const [bonuses, setBonuses] = useState<RepPerformanceBonus[]>([]);
  const [workingDaysList, setWorkingDaysList] = useState<WorkingDays[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [categoryPeriod, setCategoryPeriod] = useState<'month' | 'today'>('month');
  const [showAllGovs, setShowAllGovs] = useState(false);
  const [adminWorkingDaysInput, setAdminWorkingDaysInput] = useState<string>('26');
  const [savingAdminWD, setSavingAdminWD] = useState(false);
  const [adminWdNotice, setAdminWdNotice] = useState<string | null>(null);
  const [adminWdError, setAdminWdError] = useState<string | null>(null);

  const isAdmin = currentUser?.role === 'admin';
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const userGov = useMemo(() => {
    if (!currentUser || isAdmin) return '';
    return normalizeGovName(currentUser.assignedZone, governorates);
  }, [currentUser, isAdmin, governorates]);

  const activeDataGovSet = useMemo(() => {
    const set = new Set<string>();
    for (const inv of invoices) {
      if (inv.status === 'cancelled') continue;
      const g = normalizeGovName(inv.zone, governorates);
      if (g) set.add(g);
    }
    for (const t of targets) {
      const g = normalizeGovName(t.governorate, governorates);
      if (g) set.add(g);
    }
    for (const u of users) {
      if (u.role === 'admin' || u.isActive === false) continue;
      const g = normalizeGovName(u.assignedZone, governorates);
      if (g) set.add(g);
    }
    for (const p of products) {
      const g = normalizeGovName(p.governorate, governorates);
      if (g) set.add(g);
    }
    for (const c of customers) {
      const g = normalizeGovName(c.zone, governorates);
      if (g) set.add(g);
    }
    return set;
  }, [invoices, targets, users, products, customers, governorates]);

  const visibleGovNames = useMemo(() => {
    if (isAdmin) {
      if (showAllGovs || activeDataGovSet.size === 0) return govNames;
      const filtered = govNames.filter((g) => activeDataGovSet.has(g));
      return filtered.length > 0 ? filtered : govNames;
    }
    if (userGov) return govNames.filter((g) => g === userGov);
    return govNames;
  }, [isAdmin, showAllGovs, activeDataGovSet, userGov, govNames]);

  const loadTargetsAndWorkingDays = useCallback(
    async (isCancelled?: () => boolean) => {
      if (!token) return;
      setTargetsLoading(true);
      setTargetsError(null);
      const govParam = !isAdmin && userGov ? userGov : undefined;

      const [tResult, wResult] = await Promise.allSettled([
        api.getTargets(token, currentYear, currentMonth, govParam),
        api.getWorkingDays(token, currentYear, currentMonth, govParam),
      ]);

      if (isCancelled?.()) return;

      const failures: string[] = [];

      if (tResult.status === 'fulfilled') {
        setTargets(Array.isArray(tResult.value?.targets) ? tResult.value.targets : []);
        setBonuses(Array.isArray(tResult.value?.bonuses) ? tResult.value.bonuses : []);
      } else {
        const msg =
          tResult.reason instanceof Error ? tResult.reason.message : 'تعذر تحميل الأهداف الشهرية.';
        failures.push(`الأهداف الشهرية: ${msg}`);
      }

      if (wResult.status === 'fulfilled') {
        const wdList = Array.isArray(wResult.value?.workingDays) ? wResult.value.workingDays : [];
        setWorkingDaysList(wdList);
        if (wdList.length > 0 && wdList[0].workingDays > 0) {
          setAdminWorkingDaysInput(String(wdList[0].workingDays));
        }
      } else {
        const msg =
          wResult.reason instanceof Error ? wResult.reason.message : 'تعذر تحميل أيام العمل الحالية.';
        failures.push(`أيام العمل: ${msg}`);
      }

      if (failures.length > 0) {
        setTargetsError(failures.join(' · '));
      }
      setTargetsLoading(false);
    },
    [token, currentYear, currentMonth, isAdmin, userGov]
  );

  useEffect(() => {
    if (!token || loading) return;
    let cancelled = false;
    loadTargetsAndWorkingDays(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [token, loading, loadTargetsAndWorkingDays]);

  const handleSaveAdminWorkingDays = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !isAdmin) return;
    setAdminWdNotice(null);
    setAdminWdError(null);
    const days = parseInt(adminWorkingDaysInput, 10);
    if (isNaN(days) || days < 1 || days > 31) {
      setAdminWdError('يرجى إدخال عدد أيام عمل صحيح بين 1 و 31.');
      return;
    }
    setSavingAdminWD(true);
    try {
      await api.saveWorkingDaysBulk(token, {
        year: currentYear,
        month: currentMonth,
        workingDays: days,
        governorates: govNames,
      });
      const [tResult, wResult] = await Promise.allSettled([
        api.getTargets(token, currentYear, currentMonth),
        api.getWorkingDays(token, currentYear, currentMonth),
      ]);
      if (tResult.status === 'fulfilled') {
        setTargets(Array.isArray(tResult.value?.targets) ? tResult.value.targets : []);
        setBonuses(Array.isArray(tResult.value?.bonuses) ? tResult.value.bonuses : []);
      }
      if (wResult.status === 'fulfilled') {
        const wdList = Array.isArray(wResult.value?.workingDays) ? wResult.value.workingDays : [];
        setWorkingDaysList(wdList);
      }
      if (tResult.status === 'rejected' || wResult.status === 'rejected') {
        setAdminWdNotice(
          `تم حفظ عدد أيام العمل (${days} يوم)، لكن تعذر تحديث جزء من العرض الفوري.`
        );
      } else {
        setAdminWdNotice(`تم حفظ عدد أيام العمل الحالية (${days} يوم) وتحديث التاركت اليومي.`);
      }
    } catch (err) {
      setAdminWdError(err instanceof Error ? err.message : 'تعذر حفظ عدد أيام العمل الحالية.');
    } finally {
      setSavingAdminWD(false);
    }
  };

  const stats = useMemo(() => {
    const today = new Date();
    const teamReps =
      currentUser?.role === 'supervisor'
        ? users.filter((u) => u.role === 'rep' && u.supervisorId === currentUser.id)
        : [];
    const teamRepIds = new Set(teamReps.map((u) => u.id));
    const teamRepNames = new Set(teamReps.map((u) => normalizeArabicMatchText(u.displayName)).filter(Boolean));
    const teamRepCodes = new Set(teamReps.map((u) => normalizeArabicMatchText(u.repCode)).filter(Boolean));
    const currentUserNormName = normalizeArabicMatchText(currentUser?.displayName);
    const currentUserNormRepCode = normalizeArabicMatchText(currentUser?.repCode);

    const scopedInvoices = invoices.filter((inv) => {
      if (inv.status === 'cancelled') return false;
      if (!isAdmin && userGov) {
        const invGov = normalizeGovName(inv.zone, governorates);
        if (invGov && invGov !== userGov) return false;
      }
      if (currentUser?.role === 'rep') {
        return (
          inv.createdByUserId === currentUser.id ||
          (currentUserNormName !== '' &&
            normalizeArabicMatchText(inv.createdByName) === currentUserNormName)
        );
      }
      if (currentUser?.role === 'supervisor') {
        const invCreatorNorm = normalizeArabicMatchText(inv.createdByName);
        return (
          inv.createdByUserId === currentUser.id ||
          Boolean(inv.createdByUserId && teamRepIds.has(inv.createdByUserId)) ||
          (currentUserNormName !== '' && invCreatorNorm === currentUserNormName) ||
          (invCreatorNorm !== '' && teamRepNames.has(invCreatorNorm))
        );
      }
      return true;
    });

    const cancelledInvoiceIds = new Set(
      invoices.filter((inv) => inv.status === 'cancelled').map((inv) => inv.id)
    );
    const scopedInvoiceIds = new Set(scopedInvoices.map((inv) => inv.id));
    const activePayments = payments.filter((p) => {
      if (p.invoiceId && cancelledInvoiceIds.has(p.invoiceId)) return false;
      if (!isAdmin && currentUser && (currentUser.role === 'rep' || currentUser.role === 'supervisor')) {
        if (p.invoiceId) return scopedInvoiceIds.has(p.invoiceId);
        return normalizeArabicMatchText(p.createdByName) === currentUserNormName;
      }
      return true;
    });
    const totalSales = scopedInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0);
    const totalCollected = activePayments.reduce((sum, p) => sum + p.amount, 0);

    const scopedCustomers = customers.filter((c) => {
      if (!isAdmin && userGov) {
        const custGov = normalizeGovName(c.zone, governorates);
        if (custGov && custGov !== userGov) return false;
      }
      if (currentUser?.role === 'rep') {
        return (
          c.repId === currentUser.id ||
          (currentUserNormName !== '' &&
            normalizeArabicMatchText(c.repName) === currentUserNormName) ||
          (currentUserNormRepCode !== '' &&
            normalizeArabicMatchText(c.repCode) === currentUserNormRepCode)
        );
      }
      if (currentUser?.role === 'supervisor') {
        const cRepNorm = normalizeArabicMatchText(c.repName);
        const cCodeNorm = normalizeArabicMatchText(c.repCode);
        return (
          c.supervisorId === currentUser.id ||
          Boolean(c.repId && teamRepIds.has(c.repId)) ||
          (cRepNorm !== '' && teamRepNames.has(cRepNorm)) ||
          (cCodeNorm !== '' && teamRepCodes.has(cCodeNorm))
        );
      }
      return true;
    });

    const debtorCustomersCount = scopedCustomers.filter((c) => c.balance > 0).length;
    const totalDebt = scopedCustomers.reduce((sum, c) => sum + c.balance, 0);
    const todayInvoices = scopedInvoices.filter((inv) => isSameDay(inv.createdAt, today));
    const todaySales = todayInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0);

    const zoneMap = new Map<string, { sales: number; count: number }>();
    for (const inv of scopedInvoices) {
      const prev = zoneMap.get(inv.zone) || { sales: 0, count: 0 };
      zoneMap.set(inv.zone, { sales: prev.sales + inv.totalAmount, count: prev.count + 1 });
    }
    const topZones = Array.from(zoneMap.entries())
      .map(([zone, val]) => ({ zone, ...val }))
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 18);

    const lowStockProducts = products.filter((p) => {
      if (!p.isActive || p.stock > p.minStock) return false;
      if (!isAdmin && userGov) {
        return normalizeGovName(p.governorate, governorates) === userGov;
      }
      return true;
    });
    const debtorCustomers = scopedCustomers
      .filter((c) => c.balance > 0)
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 5);

    return {
      activeInvoicesCount: scopedInvoices.length,
      activeCustomersCount: scopedCustomers.length,
      debtorCustomersCount,
      totalSales,
      totalCollected,
      activePaymentsCount: activePayments.length,
      totalDebt,
      todayCount: todayInvoices.length,
      todaySales,
      topZones,
      lowStockProducts,
      debtorCustomers,
    };
  }, [customers, invoices, payments, products, currentUser, users, isAdmin, userGov, governorates]);

  // Per-Governorate KPI Boxes Calculation (Monthly/Daily Targets & Sales, Team Counts, Retail/Wholesale Summary)
  const governorateCards = useMemo(() => {
    const productMap = new Map<string, Product>(products.map((p) => [p.id, p]));
    const customerMap = new Map<string, Customer>(customers.map((c) => [c.id, c]));

    const workingDaysByGov: Record<string, number> = {};
    for (const gName of visibleGovNames) {
      const cfg = governorates.find((g) => g.name === gName);
      workingDaysByGov[gName] =
        cfg && cfg.defaultWorkingDays >= 1 && cfg.defaultWorkingDays <= 31
          ? cfg.defaultWorkingDays
          : 26;
    }
    for (const w of workingDaysList) {
      const gName = normalizeGovName(w.governorate, governorates) || w.governorate;
      if (gName && w.workingDays > 0) {
        workingDaysByGov[gName] = w.workingDays;
      }
    }

    const allActiveReps = users.filter((u) => u.role === 'rep' && u.isActive !== false);
    const activeReps =
      currentUser?.role === 'rep'
        ? allActiveReps.filter((u) => u.id === currentUser.id)
        : currentUser?.role === 'supervisor'
        ? allActiveReps.filter((u) => u.supervisorId === currentUser.id)
        : allActiveReps;
    const activeSups = users.filter((u) => u.role === 'supervisor' && u.isActive !== false);

    // Deduplicate monthly targets by gov + repId + category
    const dedupTargets = new Map<string, MonthlyTarget>();
    for (const t of targets) {
      const tGov = normalizeGovName(t.governorate, governorates) || t.governorate;
      const normCat = normalizeCategoryName(t.category);
      if (!tGov || !normCat) continue;
      dedupTargets.set(`${tGov}::${t.repId}::${normCat}`, {
        ...t,
        governorate: tGov,
        category: normCat,
      });
    }

    // Deduplicate rep bonuses (containing Excel monetarySales) by gov + repId
    const dedupBonuses = new Map<string, RepPerformanceBonus>();
    for (const b of bonuses) {
      const bGov = normalizeGovName(b.governorate, governorates) || b.governorate;
      if (!bGov || !b.repId) continue;
      const key = `${bGov}::${b.repId}`;
      const prev = dedupBonuses.get(key);
      if (!prev || (b.updatedAt || '') >= (prev.updatedAt || '')) {
        dedupBonuses.set(key, { ...b, governorate: bGov });
      }
    }

    const isScopedPerson = currentUser?.role === 'rep' || currentUser?.role === 'supervisor';
    const scopedRepIds = new Set(activeReps.map((r) => r.id));

    return visibleGovNames.map((govName) => {
      const wd = workingDaysByGov[govName] || 26;
      const govReps = activeReps.filter(
        (u) => normalizeGovName(u.assignedZone, governorates) === govName
      );
      const govSups = activeSups.filter(
        (u) => normalizeGovName(u.assignedZone, governorates) === govName
      );

      // Sum monthly targets + imported sales from the uploaded Excel file per governorate
      let monthlyTargetKg = 0;
      let importedSalesBaselineKg = 0;
      let hasImportedMonthlySales = false;
      const govTargetsForMonth = Array.from(dedupTargets.values()).filter(
        (t) => t.governorate === govName && (!isScopedPerson || scopedRepIds.has(t.repId))
      );

      for (const t of govTargetsForMonth) {
        const mTarget = Number(t.monthlyTarget) || 0;
        monthlyTargetKg += mTarget;
        if (typeof t.importedMonthlySales === 'number') {
          hasImportedMonthlySales = true;
          importedSalesBaselineKg += Math.max(0, t.importedMonthlySales);
        }
      }

      let importedMonetarySalesIqd = 0;
      let hasImportedMonetarySales = false;
      const govBonusesForMonth = Array.from(dedupBonuses.values()).filter(
        (b) => b.governorate === govName && (!isScopedPerson || scopedRepIds.has(b.repId))
      );
      for (const b of govBonusesForMonth) {
        const mIqd = Number(b.monetarySales) || 0;
        if (mIqd > 0) {
          hasImportedMonetarySales = true;
          importedMonetarySalesIqd += mIqd;
        }
      }

      let invoiceMonthlySalesKg = 0;
      let dailySalesKg = 0;
      let invoiceMonthlySalesIqd = 0;
      let dailySalesIqd = 0;

      let retailSalesIqd = 0;
      let retailWeightKg = 0;
      let retailCount = 0;
      let wholesaleSalesIqd = 0;
      let wholesaleWeightKg = 0;
      let wholesaleCount = 0;

      for (const inv of invoices) {
        if (inv.status === 'cancelled') continue;
        const invGov = normalizeGovName(inv.zone, governorates);
        if (invGov !== govName) continue;

        const dateParts = parseInvoiceLocalDateParts(inv.createdAt);
        if (!dateParts) continue;
        if (dateParts.year !== currentYear || dateParts.month !== currentMonth) continue;

        const isToday = dateParts.dateStr === todayStr;

        let invWeightTotal = 0;
        for (const item of inv.items) {
          const wKg = calcInvoiceItemWeightKg(item, productMap);
          if (wKg > 0) invWeightTotal += wKg;
        }

        invoiceMonthlySalesKg += invWeightTotal;
        invoiceMonthlySalesIqd += Number(inv.totalAmount) || 0;

        if (isToday) {
          dailySalesKg += invWeightTotal;
          dailySalesIqd += Number(inv.totalAmount) || 0;
        }

        const cust =
          inv.customerId && inv.customerId !== 'walk_in'
            ? customerMap.get(inv.customerId)
            : undefined;
        const isWholesale = (cust?.customerType || '').trim().includes('جملة');

        if (isWholesale) {
          wholesaleSalesIqd += Number(inv.totalAmount) || 0;
          wholesaleWeightKg += invWeightTotal;
          wholesaleCount += 1;
        } else {
          retailSalesIqd += Number(inv.totalAmount) || 0;
          retailWeightKg += invWeightTotal;
          retailCount += 1;
        }
      }

      // Monthly sales take values directly from the uploaded Excel file when available
      const monthlySalesKg = hasImportedMonthlySales
        ? importedSalesBaselineKg
        : invoiceMonthlySalesKg;
      const monthlySalesIqd = hasImportedMonetarySales
        ? importedMonetarySalesIqd
        : hasImportedMonthlySales
        ? 0
        : invoiceMonthlySalesIqd;

      const rMonthlyTarget = Math.round(monthlyTargetKg * 100) / 100;
      const rMonthlySales = Math.round(monthlySalesKg * 100) / 100;
      const rDailyTarget = calcDailyTargetValue(rMonthlyTarget, wd);
      const rDailySales = Math.round(dailySalesKg * 100) / 100;

      const monthlyPct =
        rMonthlyTarget > 0 ? Math.round((rMonthlySales / rMonthlyTarget) * 100) : 0;
      const dailyPct = rDailyTarget > 0 ? Math.round((rDailySales / rDailyTarget) * 100) : 0;

      return {
        govName,
        label: getGovernorateLabel(govName, governorates),
        workingDays: wd,
        monthlyTargetKg: rMonthlyTarget,
        monthlySalesKg: rMonthlySales,
        monthlySalesIqd: Math.round(monthlySalesIqd),
        monthlyPct,
        dailyTargetKg: rDailyTarget,
        dailySalesKg: rDailySales,
        dailySalesIqd,
        dailyPct,
        repsCount: govReps.length,
        supervisorsCount: govSups.length,
        retailSalesIqd,
        retailWeightKg: Math.round(retailWeightKg * 100) / 100,
        retailCount,
        wholesaleSalesIqd,
        wholesaleWeightKg: Math.round(wholesaleWeightKg * 100) / 100,
        wholesaleCount,
      };
    });
  }, [
    visibleGovNames,
    governorates,
    workingDaysList,
    users,
    currentUser?.id,
    currentUser?.role,
    targets,
    bonuses,
    invoices,
    products,
    customers,
    currentYear,
    currentMonth,
    todayStr,
  ]);

  const branchCategoryCards = useMemo(() => {
    const productMap = new Map<string, Product>(products.map((p) => [p.id, p]));
    const allActiveReps = users.filter((u) => u.role === 'rep' && u.isActive !== false);
    const activeReps =
      currentUser?.role === 'rep'
        ? allActiveReps.filter((u) => u.id === currentUser.id)
        : currentUser?.role === 'supervisor'
        ? allActiveReps.filter((u) => u.supervisorId === currentUser.id)
        : allActiveReps;
    const isScopedPerson = currentUser?.role === 'rep' || currentUser?.role === 'supervisor';
    const scopedRepIds = new Set(activeReps.map((r) => r.id));

    const dedupTargets = new Map<string, MonthlyTarget>();
    for (const t of targets) {
      const tGov = normalizeGovName(t.governorate, governorates) || t.governorate;
      const normCat = normalizeCategoryName(t.category);
      if (!tGov || !normCat) continue;
      dedupTargets.set(`${tGov}::${t.repId}::${normCat}`, {
        ...t,
        governorate: tGov,
        category: normCat,
      });
    }

    const dedupBonuses = new Map<string, RepPerformanceBonus>();
    for (const b of bonuses) {
      const bGov = normalizeGovName(b.governorate, governorates) || b.governorate;
      if (!bGov || !b.repId) continue;
      const key = `${bGov}::${b.repId}`;
      const prev = dedupBonuses.get(key);
      if (!prev || (b.updatedAt || '') >= (prev.updatedAt || '')) {
        dedupBonuses.set(key, { ...b, governorate: bGov });
      }
    }

    return visibleGovNames.map((govName) => {
      const cfg = governorates.find((g) => g.name === govName);
      const branchLabel = getGovernorateLabel(govName, governorates);
      const branchSubName =
        cfg?.branchName && cfg.branchName.trim() !== branchLabel ? cfg.branchName.trim() : '';

      const catStats = new Map<
        TargetCategory,
        { targetKg: number; monthKg: number; monthIqd: number; todayKg: number; todayIqd: number }
      >();
      for (const cat of TARGET_CATEGORIES) {
        catStats.set(cat, {
          targetKg: 0,
          monthKg: 0,
          monthIqd: 0,
          todayKg: 0,
          todayIqd: 0,
        });
      }

      let hasImportedCategorySales = false;
      for (const t of dedupTargets.values()) {
        if (t.governorate !== govName) continue;
        if (isScopedPerson && !scopedRepIds.has(t.repId)) continue;
        const entry = catStats.get(t.category);
        if (!entry) continue;
        entry.targetKg += Number(t.monthlyTarget) || 0;
        if (typeof t.importedMonthlySales === 'number') {
          hasImportedCategorySales = true;
          entry.monthKg += Math.max(0, t.importedMonthlySales);
        }
      }

      let importedMonetarySalesIqd = 0;
      let hasImportedMonetarySales = false;
      for (const b of dedupBonuses.values()) {
        if (b.governorate !== govName) continue;
        if (isScopedPerson && !scopedRepIds.has(b.repId)) continue;
        const mIqd = Number(b.monetarySales) || 0;
        if (mIqd > 0) {
          hasImportedMonetarySales = true;
          importedMonetarySalesIqd += mIqd;
        }
      }

      for (const inv of invoices) {
        if (inv.status === 'cancelled') continue;
        const invGov = normalizeGovName(inv.zone, governorates);
        if (invGov !== govName) continue;

        const dateParts = parseInvoiceLocalDateParts(inv.createdAt);
        if (!dateParts) continue;
        if (dateParts.year !== currentYear || dateParts.month !== currentMonth) continue;

        const isToday = dateParts.dateStr === todayStr;
        const discountRatio =
          inv.subtotal > 0 && inv.discount > 0
            ? Math.max(0, inv.totalAmount / inv.subtotal)
            : 1;

        for (const item of inv.items) {
          const prod = productMap.get(item.productId);
          const cat = normalizeCategoryName(item.category || prod?.category);
          if (!cat) continue;
          const entry = catStats.get(cat);
          if (!entry) continue;

          const wKg = calcInvoiceItemWeightKg(item, productMap);
          const itemIqd = (Number(item.lineTotal) || 0) * discountRatio;

          if (!hasImportedCategorySales) {
            entry.monthIqd += itemIqd;
            if (wKg > 0) entry.monthKg += wKg;
          }
          if (isToday) {
            entry.todayKg += wKg;
            entry.todayIqd += itemIqd;
          }
        }
      }

      const categories = TARGET_CATEGORIES.map((cat) => {
        const s = catStats.get(cat)!;
        const salesKg =
          Math.round((categoryPeriod === 'today' ? s.todayKg : s.monthKg) * 100) / 100;
        const salesIqd = Math.round(categoryPeriod === 'today' ? s.todayIqd : s.monthIqd);
        const targetKg = Math.round(s.targetKg * 100) / 100;
        const pct =
          categoryPeriod === 'month' && targetKg > 0
            ? Math.round((salesKg / targetKg) * 100)
            : null;
        return {
          category: cat,
          salesKg,
          salesIqd,
          targetKg,
          pct,
        };
      });

      const totalKg =
        Math.round(categories.reduce((sum, c) => sum + c.salesKg, 0) * 100) / 100;
      const totalIqd =
        categoryPeriod === 'month' && hasImportedMonetarySales
          ? Math.round(importedMonetarySalesIqd)
          : Math.round(categories.reduce((sum, c) => sum + c.salesIqd, 0));

      return {
        govName,
        branchLabel,
        branchSubName,
        categories,
        totalKg,
        totalIqd,
      };
    });
  }, [
    visibleGovNames,
    governorates,
    users,
    currentUser?.id,
    currentUser?.role,
    targets,
    bonuses,
    invoices,
    products,
    currentYear,
    currentMonth,
    todayStr,
    categoryPeriod,
  ]);

  const maxZoneSales = Math.max(1, ...stats.topZones.map((z) => z.sales));

  if (loading) {
    return <DashboardSkeleton />;
  }

  const isEmptyWorkspace = products.length === 0 && customers.length === 0 && invoices.length === 0;

  return (
    <div className="space-y-6">
      {isEmptyWorkspace && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
              مرحباً بك في نظام مبيعات Kallah-Iraq
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              قاعدة البيانات جاهزة. يمكنك البدء بإضافة منتجاتك وعملائك وإنشاء أول فاتورة.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>فاتورة جديدة</span>
            </button>
          </div>
        </div>
      )}

      {/* Scoped User & Governorate Summary Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              ملخص الفواتير والمبيعات والعملاء
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              إحصائيات مخصصة حسب صلاحية الحساب ونطاق المحافظة
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-xs font-semibold text-teal-700 dark:text-teal-300">
            {isAdmin
              ? 'كل محافظات العراق (المدير العام)'
              : currentUser?.role === 'rep'
              ? `المندوب: ${currentUser.displayName}${userGov ? ` · ${getGovernorateLabel(userGov, governorates)}` : ''}`
              : currentUser?.role === 'supervisor'
              ? `فريق المشرف: ${currentUser.displayName}${userGov ? ` · ${getGovernorateLabel(userGov, governorates)}` : ''}`
              : userGov
              ? `محافظة ${getGovernorateLabel(userGov, governorates)}`
              : 'كل المحافظات'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 space-y-1">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              إجمالي عدد الفواتير
            </div>
            <div dir="ltr" className="font-mono font-bold text-2xl text-slate-900 dark:text-slate-100 tabular-nums text-right">
              {formatNumber(stats.activeInvoicesCount)}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-100 dark:border-teal-900/60 space-y-1">
            <div className="text-xs font-medium text-teal-700 dark:text-teal-300">
              إجمالي قيمة المبيعات الحالية
            </div>
            <div dir="ltr" className="font-mono font-bold text-2xl text-teal-700 dark:text-teal-300 tabular-nums text-right">
              {formatIqd(stats.totalSales)}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/60 space-y-1">
            <div className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              عدد العملاء النشطين
            </div>
            <div dir="ltr" className="font-mono font-bold text-2xl text-emerald-700 dark:text-emerald-300 tabular-nums text-right">
              {formatNumber(stats.activeCustomersCount)}
            </div>
          </div>
        </div>
      </div>

      {/* 4 KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">إجمالي المبيعات الفعالة</div>
          <div className="font-mono font-bold text-2xl text-slate-900 dark:text-slate-100 tabular-nums">
            {formatIqd(stats.totalSales)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            عدد الفواتير: {formatNumber(stats.activeInvoicesCount)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">إجمالي التحصيلات النقدية</div>
          <div className="font-mono font-bold text-2xl text-emerald-700 dark:text-emerald-400 tabular-nums">
            {formatIqd(stats.totalCollected)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            عدد سندات القبض: {formatNumber(stats.activePaymentsCount)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">الديون في السوق</div>
          <div className="font-mono font-bold text-2xl text-amber-700 dark:text-amber-400 tabular-nums">
            {formatIqd(stats.totalDebt)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            عملاء عليهم ديون: {formatNumber(stats.debtorCustomersCount)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">مبيعات اليوم</div>
          <div className="font-mono font-bold text-2xl text-slate-900 dark:text-slate-100 tabular-nums">
            {formatIqd(stats.todaySales)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            فواتير اليوم: {formatNumber(stats.todayCount)}
          </div>
        </div>
      </div>

      {/* Current Working Days Section (Main Admin Only) */}
      {isAdmin && token && (
        <form
          onSubmit={handleSaveAdminWorkingDays}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                  عدد أيام العمل الحالية
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  التاركت اليومي = التاركت الشهري ÷ عدد أيام العمل الحالية للشهر (<span dir="ltr" className="font-mono">{currentMonth}/{currentYear}</span>)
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
                disabled={savingAdminWD}
                value={adminWorkingDaysInput}
                onChange={(e) => setAdminWorkingDaysInput(e.target.value)}
                aria-label="عدد أيام العمل الحالية"
                className="w-24 px-3 py-2 text-sm font-mono tabular-nums text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="submit"
                disabled={savingAdminWD}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>{savingAdminWD ? 'جاري الحفظ...' : 'حفظ'}</span>
              </button>
            </div>
          </div>

          {adminWdError && (
            <div
              role="alert"
              className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
            >
              {adminWdError}
            </div>
          )}
          {adminWdNotice && (
            <div
              role="status"
              className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
            >
              {adminWdNotice}
            </div>
          )}
        </form>
      )}

      {/* Per-Governorate Performance Cards Section */}
      {governorateCards.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-teal-700 dark:text-teal-400" />
              <div>
                <h2 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                  ملخص الأهداف والمبيعات لكل محافظة ومنطقة
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  الأداء الشهري واليومي لحد الآن، الكادر الميداني، وملخص مبيعات المفرد والجملة للشهر الحالي
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {targetsLoading && (
                <span className="text-[11px] text-slate-400">جاري تحديث الأهداف...</span>
              )}
              {isAdmin && govNames.length > visibleGovNames.length && (
                <button
                  type="button"
                  onClick={() => setShowAllGovs(true)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  عرض كل محافظات العراق ({govNames.length})
                </button>
              )}
              {isAdmin && showAllGovs && activeDataGovSet.size > 0 && activeDataGovSet.size < govNames.length && (
                <button
                  type="button"
                  onClick={() => setShowAllGovs(false)}
                  className="px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-xs font-semibold cursor-pointer"
                >
                  عرض المحافظات النشطة فقط ({activeDataGovSet.size})
                </button>
              )}
              {currentUser?.role !== 'rep' && (
                <button
                  type="button"
                  onClick={() => onNavigate('performance_reports')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  <span>التفاصيل الكاملة</span>
                  <ArrowUpLeft className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {targetsError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2"
            >
              <span>{targetsError}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadTargetsAndWorkingDays()}
                  disabled={targetsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${targetsLoading ? 'animate-spin' : ''}`} />
                  <span>إعادة المحاولة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTargetsError(null)}
                  aria-label="إغلاق التنبيه"
                  className="p-1 hover:bg-red-100 dark:hover:bg-red-900/50 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {governorateCards.map((g) => {
              const monthlyTone = getProgressTone(g.monthlyPct, g.monthlyTargetKg > 0);
              const dailyTone = getProgressTone(g.dailyPct, g.dailyTargetKg > 0);
              const monthlyBarWidth = Math.min(100, Math.max(0, g.monthlyPct));
              const dailyBarWidth = Math.min(100, Math.max(0, g.dailyPct));

              return (
                <div
                  key={g.govName}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs flex flex-col justify-between"
                >
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-700 dark:text-teal-300 shrink-0">
                        <Store className="w-4 h-4" />
                      </div>
                      <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 truncate">
                        {g.label}
                      </h3>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                      أيام العمل الحالية: <span dir="ltr" className="font-mono">{formatNumber(g.workingDays)}</span>
                    </span>
                  </div>

                  {/* Monthly Block */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400 font-medium">هدفها الشهري</span>
                      <span dir="ltr" className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatKgValue(g.monthlyTargetKg)} كغم
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400 font-medium">مبيعاتها الشهرية</span>
                      <div className="text-left">
                        <span dir="ltr" className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatKgValue(g.monthlySalesKg)} كغم
                        </span>
                        {g.monthlySalesIqd > 0 && (
                          <span dir="ltr" className="block font-mono text-[10px] text-slate-400 tabular-nums">
                            {formatIqd(g.monthlySalesIqd)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-0.5">
                      <span className="text-slate-600 dark:text-slate-300 font-semibold">نسبة التحقيق %</span>
                      <span
                        dir="ltr"
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-bold border tabular-nums ${monthlyTone.badge}`}
                      >
                        {formatNumber(g.monthlyPct)}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${monthlyTone.bar}`}
                        style={{ width: `${monthlyBarWidth}%` }}
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200/80 dark:border-slate-800" />

                  {/* Daily Block */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400 font-medium">
                        هدفها اليومي <span className="text-[10px] text-slate-400">(÷ {formatNumber(g.workingDays)} يوم)</span>
                      </span>
                      <span dir="ltr" className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatKgValue(g.dailyTargetKg)} كغم
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400 font-medium">مبيعاتها اليومية لحد الآن</span>
                      <div className="text-left">
                        <span dir="ltr" className="font-mono font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                          {formatKgValue(g.dailySalesKg)} كغم
                        </span>
                        {g.dailySalesIqd > 0 && (
                          <span dir="ltr" className="block font-mono text-[10px] text-slate-400 tabular-nums">
                            {formatIqd(g.dailySalesIqd)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-0.5">
                      <span className="text-slate-600 dark:text-slate-300 font-semibold">النسبة %</span>
                      <span
                        dir="ltr"
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-bold border tabular-nums ${dailyTone.badge}`}
                      >
                        {formatNumber(g.dailyPct)}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${dailyTone.bar}`}
                        style={{ width: `${dailyBarWidth}%` }}
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200/80 dark:border-slate-800" />

                  {/* Team Counts */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <Users className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span>المندوبون</span>
                      </div>
                      <span dir="ltr" className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatNumber(g.repsCount)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <UserCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>المشرفون</span>
                      </div>
                      <span dir="ltr" className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatNumber(g.supervisorsCount)}
                      </span>
                    </div>
                  </div>

                  {/* Retail & Wholesale Summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/50 space-y-1">
                      <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                        ملخص مبيعات المفرد
                      </div>
                      <div dir="ltr" className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 tabular-nums text-right">
                        {formatIqd(g.retailSalesIqd)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span dir="ltr" className="font-mono">{formatNumber(g.retailCount)}</span> فاتورة ·{' '}
                        <span dir="ltr" className="font-mono">{formatKgValue(g.retailWeightKg)}</span> كغم
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-900/50 space-y-1">
                      <div className="text-[11px] font-bold text-indigo-800 dark:text-indigo-300">
                        ملخص مبيعات الجملة
                      </div>
                      <div dir="ltr" className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 tabular-nums text-right">
                        {formatIqd(g.wholesaleSalesIqd)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span dir="ltr" className="font-mono">{formatNumber(g.wholesaleCount)}</span> فاتورة ·{' '}
                        <span dir="ltr" className="font-mono">{formatKgValue(g.wholesaleWeightKg)}</span> كغم
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                توزيع المبيعات حسب المحافظات والقواطع
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                أعلى المحافظات مبيعاً من الفواتير الفعالة
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  isAdmin || currentUser?.role === 'sales_manager'
                    ? 'managers_reports'
                    : currentUser?.role === 'supervisor'
                    ? 'supervisors_reports'
                    : 'reps_reports'
                )
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>عرض التقارير</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {stats.topZones.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              لا توجد فواتير مسجلة بعد لعرض توزيع المناطق.
            </div>
          ) : (
            <div className="space-y-4">
              {stats.topZones.map((item) => {
                const pct = Math.max(6, Math.round((item.sales / maxZoneSales) * 100));
                return (
                  <div key={item.zone} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {item.zone}
                        <span className="text-xs text-slate-400 mx-2">·</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatNumber(item.count)} فاتورة
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatIqd(item.sales)}
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-md overflow-hidden">
                      <div
                        className="h-full bg-teal-700 dark:bg-teal-500 rounded-md transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-6">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                نواقص المخزون
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                إدارة المخزون
              </button>
            </div>
            {stats.lowStockProducts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                جميع المواد متوفرة بكميات كافية حالياً.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {stats.lowStockProducts.slice(0, 4).map((prod) => (
                  <div key={prod.id} className="py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {prod.name}
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0 tabular-nums">
                      متبقي {formatNumber(prod.stock)} {prod.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                أعلى الديون المستحقة
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('debts')}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                صفحة الديون
              </button>
            </div>
            {stats.debtorCustomers.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                لا توجد ديون مالية مفتوحة حالياً.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {stats.debtorCustomers.slice(0, 4).map((cust) => (
                  <div key={cust.id} className="py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {cust.shopName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {cust.zone} · {cust.name}
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-red-700 dark:text-red-400 whitespace-nowrap shrink-0 tabular-nums">
                      {formatIqd(cust.balance)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Invoices Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            أحدث فواتير المبيعات
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            عرض كل الفواتير
          </button>
        </div>

        {invoices.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            لم يتم إصدار أي فاتورة بعد. افتح نقطة البيع لإنشاء أول فاتورة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">رقم الفاتورة</th>
                  <th className="py-3 px-4 font-semibold">العميل / المحل</th>
                  <th className="py-3 px-4 font-semibold">المنطقة</th>
                  <th className="py-3 px-4 font-semibold">التاريخ</th>
                  <th className="py-3 px-4 font-semibold">الحالة</th>
                  <th className="py-3 px-4 font-semibold text-left">الإجمالي</th>
                  <th className="py-3 px-4 font-semibold text-left">المتبقي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoices.slice(0, 6).map((inv) => {
                  const meta = STATUS_META[inv.status];
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => onOpenInvoice(inv)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200">
                        {inv.customerName}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{inv.zone}</td>
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 tabular-nums">
                        <span dir="ltr" className="inline-block font-mono">
                          {formatShortDate(inv.createdAt)}
                        </span>
                      </td>
                      <td className={`py-3 px-4 font-semibold ${meta.cls}`}>{meta.label}</td>
                      <td className="py-3 px-4 text-left font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatIqd(inv.totalAmount)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-amber-700 dark:text-amber-400 tabular-nums">
                        {formatIqd(inv.remainingAmount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {/* Per-Branch Category Sales Boxes */}
      {branchCategoryCards.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
              <div>
                <h2 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                  مبيعات الأصناف لكل فرع
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  مبيعات كل صنف من الأصناف في مربع خاص لكل فرع من الفروع
                </p>
              </div>
            </div>

            <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setCategoryPeriod('month')}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  categoryPeriod === 'month'
                    ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                الشهر الحالي
              </button>
              <button
                type="button"
                onClick={() => setCategoryPeriod('today')}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  categoryPeriod === 'today'
                    ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                اليوم
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {branchCategoryCards.map((branch) => {
              const maxCatKg = Math.max(
                1,
                ...branch.categories.map((c) => c.salesKg)
              );
              return (
                <div
                  key={branch.govName}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs flex flex-col"
                >
                  {/* Branch Box Header */}
                  <div className="px-4 py-3.5 bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-700 dark:text-teal-300 shrink-0">
                        <Store className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate">
                          {branch.branchLabel}
                        </h3>
                        {branch.branchSubName && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {branch.branchSubName}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div
                        dir="ltr"
                        className="font-mono font-bold text-xs sm:text-sm text-teal-700 dark:text-teal-400 tabular-nums"
                      >
                        {formatKgValue(branch.totalKg)} كغم
                      </div>
                      <div
                        dir="ltr"
                        className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums"
                      >
                        {formatIqd(branch.totalIqd)}
                      </div>
                    </div>
                  </div>

                  {/* Categories Table */}
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 flex-1">
                    {branch.categories.map((item) => {
                      const hasSales = item.salesKg > 0 || item.salesIqd > 0;
                      const barPct =
                        item.salesKg > 0
                          ? Math.max(4, Math.min(100, Math.round((item.salesKg / maxCatKg) * 100)))
                          : 0;
                      const pctTone =
                        item.pct !== null
                          ? getProgressTone(item.pct, item.targetKg > 0)
                          : null;

                      return (
                        <div
                          key={item.category}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-xs font-medium truncate ${
                                  hasSales
                                    ? 'text-slate-800 dark:text-slate-200'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {item.category}
                              </span>
                              {item.pct !== null && pctTone && (
                                <span
                                  dir="ltr"
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border tabular-nums shrink-0 ${pctTone.badge}`}
                                >
                                  {formatNumber(item.pct)}%
                                </span>
                              )}
                            </div>
                            {barPct > 0 && (
                              <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-teal-600 dark:bg-teal-500 rounded-full transition-all"
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                            )}
                          </div>

                          <div className="text-left shrink-0">
                            <div
                              dir="ltr"
                              className={`font-mono text-xs font-bold tabular-nums ${
                                hasSales
                                  ? 'text-slate-900 dark:text-slate-100'
                                  : 'text-slate-400 dark:text-slate-600'
                              }`}
                            >
                              {formatKgValue(item.salesKg)} كغم
                            </div>
                            {item.salesIqd > 0 && (
                              <div
                                dir="ltr"
                                className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums"
                              >
                                {formatIqd(item.salesIqd)}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Branch Box Footer */}
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-700 dark:text-slate-300">إجمالي مبيعات الفرع</span>
                    <div className="text-left">
                      <span
                        dir="ltr"
                        className="font-mono text-teal-700 dark:text-teal-400 tabular-nums"
                      >
                        {formatKgValue(branch.totalKg)} كغم
                      </span>
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">|</span>
                      <span
                        dir="ltr"
                        className="font-mono text-slate-800 dark:text-slate-200 tabular-nums"
                      >
                        {formatIqd(branch.totalIqd)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
