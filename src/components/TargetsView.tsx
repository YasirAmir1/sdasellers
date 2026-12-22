import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Building2,
  Calendar,
  Check,
  Edit2,
  FileSpreadsheet,
  Filter,
  Layers,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Target,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { calcDailyTargetValue } from '../lib/performanceMath';
import { api } from '../services/apiClient';
import {
  AppUser,
  Governorate,
  GovernorateConfig,
  MonthlyTarget,
  RepPerformanceBonus,
  TARGET_CATEGORIES,
  TargetCategory,
  WorkingDays,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { AdditionalTargetsEditModal } from './AdditionalTargetsEditModal';
import { AdditionalTargetsSection } from './AdditionalTargetsSection';
import { RepIncentivesSection } from './RepIncentivesSection';
import { TableViewSkeleton } from './Skeleton';
import { TargetsExcelImportModal } from './TargetsExcelImportModal';

interface TargetsViewProps {
  token: string;
  currentUser: AppUser;
  governorates?: GovernorateConfig[];
  users: AppUser[];
}

type GovScope = Governorate | 'ALL';

const MONTH_NAMES = [
  'January (1)',
  'February (2)',
  'March (3)',
  'April (4)',
  'May (5)',
  'June (6)',
  'July (7)',
  'August (8)',
  'September (9)',
  'October (10)',
  'November (11)',
  'December (12)',
];

function formatNum(val: number): string {
  const safe = Number.isFinite(val) ? Math.round(val) : 0;
  return safe.toLocaleString('en-US-u-nu-latn', { maximumFractionDigits: 0 });
}

const calcDaily = calcDailyTargetValue;

function emptyCategoryMap(): Record<TargetCategory, number> {
  const map = {} as Record<TargetCategory, number>;
  for (const cat of TARGET_CATEGORIES) {
    map[cat] = 0;
  }
  return map;
}

export const TargetsView: React.FC<TargetsViewProps> = ({
  token,
  currentUser,
  governorates = [],
  users,
}) => {
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);

  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const defaultWorkingDaysByGov = useMemo(() => {
    const map: Record<string, number> = {};
    for (const gName of govNames) {
      const cfg = governorates.find((g) => g.name === gName);
      map[gName] = cfg && cfg.defaultWorkingDays >= 1 && cfg.defaultWorkingDays <= 31 ? cfg.defaultWorkingDays : 26;
    }
    return map;
  }, [govNames, governorates]);

  const normalizeUserGov = useCallback(
    (zone?: string): Governorate => normalizeGovName(zone, governorates) || govNames[0] || 'تكريت',
    [governorates, govNames]
  );

  const isAdmin = currentUser.role === 'admin';
  const isSalesManager = currentUser.role === 'sales_manager';
  const isSupervisor = currentUser.role === 'supervisor';
  const isRep = currentUser.role === 'rep';
  const isDataEntry = currentUser.role === 'data_entry';
  const canEditWorkingDays = isAdmin;

  const userGovernorate = useMemo<Governorate | null>(() => {
    if (isAdmin) return null;
    return normalizeUserGov(currentUser.assignedZone);
  }, [isAdmin, currentUser.assignedZone, normalizeUserGov]);

  // Admin defaults to 'ALL' so every governorate, supervisor, and rep appears immediately
  const [selectedGov, setSelectedGov] = useState<GovScope>(isAdmin ? 'ALL' : userGovernorate || 'تكريت');
  const activeGov: GovScope = isAdmin ? selectedGov : userGovernorate || 'تكريت';

  const [selectedSupervisorFilter, setSelectedSupervisorFilter] = useState<string>('');
  const [selectedRepFilter, setSelectedRepFilter] = useState<string>('');

  const [targets, setTargets] = useState<MonthlyTarget[]>([]);
  const [bonuses, setBonuses] = useState<RepPerformanceBonus[]>([]);
  const [workingDaysList, setWorkingDaysList] = useState<WorkingDays[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [excelImportOpen, setExcelImportOpen] = useState(false);
  const [bonusEditModal, setBonusEditModal] = useState<{
    open: boolean;
    gov: Governorate;
    repId?: string;
  }>({ open: false, gov: 'تكريت' });

  // Working days editor state (Main Admin only)
  const [workingDaysInputs, setWorkingDaysInputs] = useState<Record<Governorate, string>>({});
  const [savingGovWD, setSavingGovWD] = useState<Governorate | null>(null);
  const [bulkWorkingDaysInput, setBulkWorkingDaysInput] = useState<string>('26');
  const [savingBulkWD, setSavingBulkWD] = useState(false);
  const [showPerGovWorkingDays, setShowPerGovWorkingDays] = useState(false);

  // Admin bulk target modal state
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [modalGov, setModalGov] = useState<Governorate>('تكريت');
  const [modalRepId, setModalRepId] = useState<string>('');
  const [modalCategoryValues, setModalCategoryValues] = useState<Record<TargetCategory, string>>(() => {
    const init = {} as Record<TargetCategory, string>;
    for (const cat of TARGET_CATEGORIES) init[cat] = '0';
    return init;
  });
  const [savingTarget, setSavingTarget] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const govParam = isAdmin || activeGov === 'ALL' ? undefined : activeGov;
    const [tResult, wResult] = await Promise.allSettled([
      api.getTargets(token, selectedYear, selectedMonth, govParam),
      api.getWorkingDays(token, selectedYear, selectedMonth, govParam),
    ]);

    const failures: string[] = [];

    if (tResult.status === 'fulfilled') {
      setTargets(Array.isArray(tResult.value.targets) ? tResult.value.targets : []);
      setBonuses(Array.isArray(tResult.value.bonuses) ? tResult.value.bonuses : []);
    } else {
      failures.push(
        `الأهداف الشهرية: ${tResult.reason instanceof Error ? tResult.reason.message : 'تعذر التحميل.'}`
      );
    }

    if (wResult.status === 'fulfilled') {
      const wdList = Array.isArray(wResult.value.workingDays) ? wResult.value.workingDays : [];
      setWorkingDaysList(wdList);

      const nextInputs: Record<Governorate, string> = {};
      for (const gName of govNames) {
        nextInputs[gName] = String(defaultWorkingDaysByGov[gName] ?? 26);
      }
      for (const w of wdList) {
        const gName = normalizeGovName(w.governorate, governorates) || w.governorate;
        if (gName) {
          nextInputs[gName] = String(w.workingDays);
        }
      }
      setWorkingDaysInputs(nextInputs);
      if (wdList.length > 0 && wdList[0].workingDays > 0) {
        setBulkWorkingDaysInput(String(wdList[0].workingDays));
      }
    } else {
      failures.push(
        `أيام العمل: ${wResult.reason instanceof Error ? wResult.reason.message : 'تعذر التحميل.'}`
      );
    }

    if (failures.length > 0) {
      setErrorMsg(failures.join(' · '));
    }
    setLoading(false);
  }, [token, selectedYear, selectedMonth, activeGov, isAdmin, govNames, defaultWorkingDaysByGov, governorates]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reset supervisor/rep filters if governorate scope changes
  useEffect(() => {
    setSelectedSupervisorFilter('');
    setSelectedRepFilter('');
  }, [activeGov]);

  // Working days lookup per governorate
  const workingDaysByGov = useMemo(() => {
    const map: Record<Governorate, number> = { ...defaultWorkingDaysByGov };
    for (const w of workingDaysList) {
      const gName = normalizeGovName(w.governorate, governorates) || w.governorate;
      if (gName) {
        map[gName] = w.workingDays > 0 ? w.workingDays : defaultWorkingDaysByGov[gName] ?? 26;
      }
    }
    return map;
  }, [workingDaysList, defaultWorkingDaysByGov, governorates]);

  const uniformAllWorkingDays = useMemo(() => {
    const vals = new Set(govNames.map((g) => workingDaysByGov[g] || 26));
    return vals.size === 1 ? Array.from(vals)[0] : null;
  }, [govNames, workingDaysByGov]);

  const singleWorkingDays =
    activeGov === 'ALL' ? uniformAllWorkingDays ?? 26 : workingDaysByGov[activeGov] || 26;
  const hasExplicitWorkingDays = useMemo(() => {
    if (activeGov === 'ALL') return workingDaysList.length > 0;
    return workingDaysList.some((w) => (normalizeGovName(w.governorate, governorates) || w.governorate) === activeGov);
  }, [workingDaysList, activeGov, governorates]);

  // Scoped users within activeGov (or ALL governorates when Admin selects 'ALL')
  const supervisorsInScope = useMemo(() => {
    return users.filter((u) => {
      if (u.role !== 'supervisor' || !u.isActive) return false;
      if (isSupervisor) return u.id === currentUser.id;
      if (activeGov === 'ALL') return true;
      return normalizeUserGov(u.assignedZone) === activeGov;
    });
  }, [users, activeGov, isSupervisor, currentUser.id, normalizeUserGov]);

  const allRepsInScope = useMemo(() => {
    return users.filter((u) => {
      if (u.role !== 'rep' || !u.isActive) return false;
      if (activeGov === 'ALL') return true;
      return normalizeUserGov(u.assignedZone) === activeGov;
    });
  }, [users, activeGov, normalizeUserGov]);

  const visibleRepsForFilter = useMemo(() => {
    return allRepsInScope.filter((r) => {
      if (isRep) return r.id === currentUser.id;
      if (isSupervisor) return r.supervisorId === currentUser.id;
      if (selectedSupervisorFilter === '__unassigned__') return !r.supervisorId;
      if (selectedSupervisorFilter) return r.supervisorId === selectedSupervisorFilter;
      return true;
    });
  }, [allRepsInScope, isRep, isSupervisor, currentUser.id, selectedSupervisorFilter]);

  const filteredReps = useMemo(() => {
    if (isRep) {
      const selfRep = users.find((u) => u.id === currentUser.id);
      return selfRep ? [selfRep] : [];
    }
    if (selectedRepFilter) {
      return visibleRepsForFilter.filter((r) => r.id === selectedRepFilter);
    }
    return visibleRepsForFilter;
  }, [isRep, users, currentUser.id, selectedRepFilter, visibleRepsForFilter]);

  const supervisorNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.role === 'supervisor') map.set(u.id, u.displayName);
    }
    return map;
  }, [users]);

  // Unique deduplicated targets for activeGov (guarantees no duplicate rep+category entries)
  const uniqueTargetsInScope = useMemo(() => {
    const dedup = new Map<string, MonthlyTarget>();
    for (const t of targets) {
      if (activeGov !== 'ALL' && t.governorate !== activeGov) continue;
      if (!TARGET_CATEGORIES.includes(t.category)) continue;
      const key = `${t.governorate}::${t.repId}::${t.category}`;
      dedup.set(key, t);
    }
    return Array.from(dedup.values());
  }, [targets, activeGov]);

  // Targets scoped by active filters (Supervisor + Rep)
  const filteredTargetsInScope = useMemo(() => {
    const allowedRepIds = new Set(filteredReps.map((r) => r.id));
    return uniqueTargetsInScope.filter((t) => {
      if (isRep) return t.repId === currentUser.id;
      if (isSupervisor) {
        return t.supervisorId === currentUser.id && (!selectedRepFilter || t.repId === selectedRepFilter);
      }
      if (selectedSupervisorFilter || selectedRepFilter) {
        return allowedRepIds.has(t.repId);
      }
      return true;
    });
  }, [
    uniqueTargetsInScope,
    filteredReps,
    isRep,
    isSupervisor,
    currentUser.id,
    selectedSupervisorFilter,
    selectedRepFilter,
  ]);

  // Summary per category (NO double counting; daily = monthly ÷ current working days per governorate!)
  const scopeSummaryByCategory = useMemo(() => {
    const monthly = emptyCategoryMap();
    const daily = emptyCategoryMap();
    const monthlyByGovCat: Record<string, Record<TargetCategory, number>> = {};
    const monthlyByGovTotal: Record<string, number> = {};
    const repCountByCat: Record<TargetCategory, Set<string>> = {} as Record<TargetCategory, Set<string>>;
    for (const cat of TARGET_CATEGORIES) {
      repCountByCat[cat] = new Set();
    }

    for (const t of filteredTargetsInScope) {
      monthly[t.category] = (monthly[t.category] || 0) + t.monthlyTarget;
      if (!monthlyByGovCat[t.governorate]) {
        monthlyByGovCat[t.governorate] = emptyCategoryMap();
      }
      monthlyByGovCat[t.governorate][t.category] =
        (monthlyByGovCat[t.governorate][t.category] || 0) + t.monthlyTarget;
      monthlyByGovTotal[t.governorate] =
        (monthlyByGovTotal[t.governorate] || 0) + t.monthlyTarget;
      if (t.monthlyTarget > 0) {
        repCountByCat[t.category].add(t.repId);
      }
    }

    for (const cat of TARGET_CATEGORIES) {
      let catDailySum = 0;
      for (const [gov, catMap] of Object.entries(monthlyByGovCat)) {
        const wd = workingDaysByGov[gov] || 26;
        catDailySum += calcDaily(catMap[cat] || 0, wd);
      }
      daily[cat] = Math.round(catDailySum * 100) / 100;
    }

    let totalDailyAcrossGovs = 0;
    for (const [gov, govMonthly] of Object.entries(monthlyByGovTotal)) {
      const wd = workingDaysByGov[gov] || 26;
      totalDailyAcrossGovs += calcDaily(govMonthly, wd);
    }

    return {
      monthly,
      daily,
      repCountByCat,
      totalDailyAcrossGovs: Math.round(totalDailyAcrossGovs * 100) / 100,
    };
  }, [filteredTargetsInScope, workingDaysByGov]);

  const totalScopeMonthlyAllCategories = useMemo(
    () => TARGET_CATEGORIES.reduce((sum, cat) => sum + (scopeSummaryByCategory.monthly[cat] || 0), 0),
    [scopeSummaryByCategory]
  );

  const totalScopeDailyAllCategories = scopeSummaryByCategory.totalDailyAcrossGovs;

  // Supervisor aggregation across activeGov (or all 3 governorates if 'ALL')
  const supervisorAggregations = useMemo(() => {
    const supsToShow = isSupervisor
      ? supervisorsInScope.filter((s) => s.id === currentUser.id)
      : selectedSupervisorFilter === '__unassigned__'
      ? []
      : selectedSupervisorFilter
      ? supervisorsInScope.filter((s) => s.id === selectedSupervisorFilter)
      : supervisorsInScope;

    return supsToShow.map((sup) => {
      const supGov = normalizeUserGov(sup.assignedZone);
      const wd = workingDaysByGov[supGov] || 26;
      const assignedReps = allRepsInScope.filter(
        (r) =>
          r.supervisorId === sup.id &&
          normalizeUserGov(r.assignedZone) === supGov &&
          (!selectedRepFilter || r.id === selectedRepFilter)
      );
      const assignedRepIds = new Set(assignedReps.map((r) => r.id));
      const catTotals = emptyCategoryMap();

      for (const t of uniqueTargetsInScope) {
        if (assignedRepIds.has(t.repId)) {
          catTotals[t.category] = (catTotals[t.category] || 0) + t.monthlyTarget;
        }
      }

      const grandMonthly = TARGET_CATEGORIES.reduce((s, c) => s + catTotals[c], 0);
      return {
        supervisor: sup,
        governorate: supGov,
        workingDays: wd,
        assignedReps,
        catTotals,
        grandMonthly,
        grandDaily: calcDaily(grandMonthly, wd),
      };
    });
  }, [
    isSupervisor,
    supervisorsInScope,
    currentUser.id,
    selectedSupervisorFilter,
    selectedRepFilter,
    allRepsInScope,
    uniqueTargetsInScope,
    workingDaysByGov,
  ]);

  // Admin multi-Governorate comparison (deduplicated per governorate, repId, category)
  const allGovernoratesComparison = useMemo(() => {
    const res: Record<Governorate, Record<TargetCategory, number>> = {};
    for (const gov of govNames) {
      res[gov] = emptyCategoryMap();
    }
    const seen = new Set<string>();
    for (const t of targets) {
      const gName = normalizeGovName(t.governorate, governorates) || t.governorate;
      if (!TARGET_CATEGORIES.includes(t.category)) continue;
      if (!res[gName]) res[gName] = emptyCategoryMap();
      const key = `${gName}::${t.repId}::${t.category}`;
      if (seen.has(key)) continue;
      seen.add(key);
      res[gName][t.category] = (res[gName][t.category] || 0) + t.monthlyTarget;
    }
    return res;
  }, [targets, govNames, governorates]);

  // Admin app-wide overview per governorate (team structure + targets)
  const adminGovernorateOverview = useMemo(() => {
    return govNames.map((gov) => {
      const govUsers = users.filter((u) => u.isActive && normalizeUserGov(u.assignedZone) === gov && u.role !== 'admin');
      const managers = govUsers.filter((u) => u.role === 'sales_manager');
      const supervisors = govUsers.filter((u) => u.role === 'supervisor');
      const reps = govUsers.filter((u) => u.role === 'rep');
      const dataEntries = govUsers.filter((u) => u.role === 'data_entry');
      const wd = workingDaysByGov[gov] || 26;
      const govCatMap = allGovernoratesComparison[gov] || emptyCategoryMap();
      const monthlyTotal = TARGET_CATEGORIES.reduce(
        (sum, cat) => sum + (govCatMap[cat] || 0),
        0
      );
      return {
        gov,
        managersCount: managers.length,
        supervisorsCount: supervisors.length,
        repsCount: reps.length,
        dataEntriesCount: dataEntries.length,
        workingDays: wd,
        monthlyTotal,
        dailyTotal: calcDaily(monthlyTotal, wd),
      };
    });
  }, [govNames, users, workingDaysByGov, allGovernoratesComparison, normalizeUserGov]);

  const openTargetModal = (prefillGov?: Governorate, prefillRepId?: string) => {
    const fallbackGov: Governorate = activeGov === 'ALL' ? 'تكريت' : activeGov;
    const gov = prefillGov || fallbackGov;
    const repsForGov = users.filter(
      (u) => u.role === 'rep' && u.isActive && normalizeUserGov(u.assignedZone) === gov
    );
    const repId =
      prefillRepId ||
      (selectedRepFilter && repsForGov.some((r) => r.id === selectedRepFilter)
        ? selectedRepFilter
        : repsForGov[0]?.id || '');

    setModalGov(gov);
    setModalRepId(repId);
    const values = {} as Record<TargetCategory, string>;
    for (const cat of TARGET_CATEGORIES) {
      const existing = targets.find(
        (t) => t.governorate === gov && t.repId === repId && t.category === cat
      );
      values[cat] = existing ? String(existing.monthlyTarget) : '0';
    }
    setModalCategoryValues(values);
    setErrorMsg(null);
    setTargetModalOpen(true);
  };

  const handleModalGovChange = (gov: Governorate) => {
    setModalGov(gov);
    const repsForGov = users.filter(
      (u) => u.role === 'rep' && u.isActive && normalizeUserGov(u.assignedZone) === gov
    );
    const nextRepId = repsForGov[0]?.id || '';
    setModalRepId(nextRepId);
    const values = {} as Record<TargetCategory, string>;
    for (const cat of TARGET_CATEGORIES) {
      const existing = targets.find(
        (t) => t.governorate === gov && t.repId === nextRepId && t.category === cat
      );
      values[cat] = existing ? String(existing.monthlyTarget) : '0';
    }
    setModalCategoryValues(values);
  };

  const handleModalRepChange = (nextRepId: string) => {
    setModalRepId(nextRepId);
    const values = {} as Record<TargetCategory, string>;
    for (const cat of TARGET_CATEGORIES) {
      const existing = targets.find(
        (t) => t.governorate === modalGov && t.repId === nextRepId && t.category === cat
      );
      values[cat] = existing ? String(existing.monthlyTarget) : '0';
    }
    setModalCategoryValues(values);
  };

  const handleSaveWorkingDaysForGov = async (govToSave: Governorate) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSavingGovWD(govToSave);
    try {
      const days = parseInt(workingDaysInputs[govToSave] || '', 10);
      if (isNaN(days) || days <= 0 || days > 31) {
        throw new Error('يرجى إدخال عدد أيام عمل صحيح بين 1 و 31.');
      }
      await api.saveWorkingDays(token, {
        year: selectedYear,
        month: selectedMonth,
        governorate: govToSave,
        workingDays: days,
      });
      setSuccessMsg(
        `تم اعتماد ${days} يوم عمل حالي لمحافظة ${getGovernorateLabel(govToSave, governorates)} وتحديث الأهداف اليومية تلقائياً.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ أيام العمل.');
    } finally {
      setSavingGovWD(null);
    }
  };

  const handleSaveWorkingDaysBulk = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSavingBulkWD(true);
    try {
      const days = parseInt(bulkWorkingDaysInput || '', 10);
      if (isNaN(days) || days <= 0 || days > 31) {
        throw new Error('يرجى إدخال عدد أيام عمل صحيح بين 1 و 31.');
      }
      const res = await api.saveWorkingDaysBulk(token, {
        year: selectedYear,
        month: selectedMonth,
        workingDays: days,
        governorates: govNames,
      });
      setSuccessMsg(
        `تم تحديث عدد أيام العمل الحالية إلى ${days} يوم لعدد ${res.count} محافظة وإعادة احتساب الأهداف اليومية.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ أيام العمل لجميع المحافظات.');
    } finally {
      setSavingBulkWD(false);
    }
  };

  const handleSaveBulkTargets = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!modalRepId) {
      setErrorMsg('يرجى اختيار المندوب أولاً.');
      return;
    }
    setSavingTarget(true);
    try {
      const items = TARGET_CATEGORIES.map((cat) => {
        const parsed = parseFloat(modalCategoryValues[cat] || '0');
        if (isNaN(parsed) || parsed < 0) {
          throw new Error(`قيمة غير صالحة للصنف "${cat}".`);
        }
        return { category: cat, monthlyTarget: parsed };
      });

      await api.saveTargetsBulk(token, {
        year: selectedYear,
        month: selectedMonth,
        governorate: modalGov,
        repId: modalRepId,
        items,
      });

      setSuccessMsg('تم حفظ الأهداف الشهرية وتحديث الحسابات اليومية للمندوب والمشرف والمحافظة بنجاح.');
      setTargetModalOpen(false);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الأهداف الشهرية.');
    } finally {
      setSavingTarget(false);
    }
  };

  const modalReps = useMemo(
    () =>
      users.filter(
        (u) => u.role === 'rep' && u.isActive && normalizeUserGov(u.assignedZone) === modalGov
      ),
    [users, modalGov]
  );

  const modalWorkingDays = workingDaysByGov[modalGov] || 26;
  const scopeLabel =
    activeGov === 'ALL' ? 'جميع المحافظات' : getGovernorateLabel(activeGov, governorates);

  return (
    <div className="space-y-6">
      {/* Header & Global Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Target className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                نظام الأهداف والمبيعات الشهرية
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAdmin
                  ? 'لوحة المدير العام الشاملة: جميع المحافظات والمشرفين والمندوبين وتفاصيل الأهداف الشهرية واليومية'
                  : 'متابعة الأهداف الشهرية واليومية للمندوبين والمشرفين ومديري المحافظات'}
              </p>
            </div>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setExcelImportOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>استيراد من Excel</span>
              </button>
              <button
                type="button"
                onClick={() => openTargetModal(activeGov === 'ALL' ? 'تكريت' : activeGov)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>تحديد أهداف مندوب (15 صنف)</span>
              </button>
            </div>
          )}
        </div>

        {/* Filter Bar: Year, Month, Governorate, Supervisor, Rep */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Filter className="w-3.5 h-3.5" />
            <span>تصفية الأهداف حسب الفترة والهيكل الإداري</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                السنة
              </label>
              <select
                value={selectedYear}
                lang="en"
                dir="ltr"
                onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                الشهر
              </label>
              <select
                value={selectedMonth}
                lang="en"
                dir="ltr"
                onChange={(e) => setSelectedMonth(parseInt(e.target.value, 10))}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {MONTH_NAMES.map((m, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المحافظة
              </label>
              {isAdmin ? (
                <select
                  value={selectedGov}
                  onChange={(e) => setSelectedGov(e.target.value as GovScope)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="ALL">كل المحافظات (الجميع)</option>
                  {govNames.map((g) => (
                    <option key={g} value={g}>
                      {getGovernorateLabel(g, governorates)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  disabled
                  value={scopeLabel}
                  className="w-full px-3 py-2 text-sm bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 cursor-not-allowed"
                />
              )}
            </div>

            {(isAdmin || isSalesManager) && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المشرف
                </label>
                <select
                  value={selectedSupervisorFilter}
                  onChange={(e) => {
                    setSelectedSupervisorFilter(e.target.value);
                    setSelectedRepFilter('');
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">جميع المشرفين</option>
                  {supervisorsInScope.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.displayName}
                      {activeGov === 'ALL'
                        ? ` — ${getGovernorateLabel(normalizeUserGov(sup.assignedZone), governorates)}`
                        : ''}
                    </option>
                  ))}
                  <option value="__unassigned__">مندوبون بدون مشرف</option>
                </select>
              </div>
            )}

            {!isRep && !isDataEntry && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المندوب
                </label>
                <select
                  value={selectedRepFilter}
                  onChange={(e) => setSelectedRepFilter(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">جميع المندوبين</option>
                  {visibleRepsForFilter.map((rep) => (
                    <option key={rep.id} value={rep.id}>
                      {rep.displayName}
                      {activeGov === 'ALL'
                        ? ` — ${getGovernorateLabel(normalizeUserGov(rep.assignedZone), governorates)}`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>إعادة المحاولة</span>
            </button>
            <button type="button" onClick={() => setErrorMsg(null)} aria-label="إغلاق التنبيه" className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2"
        >
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isRep
              ? 'إجمالي أهدافي الشهرية'
              : isSupervisor
              ? 'إجمالي أهداف فريقي الشهرية'
              : `إجمالي الهدف الشهري (${scopeLabel})`}
          </div>
          <div className="font-mono font-bold text-xl text-teal-700 dark:text-teal-400 mt-1">
            {formatNum(totalScopeMonthlyAllCategories)}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
            {!isRep && !isSupervisor ? 'مجموع أهداف المندوبين بدون تكرار' : `شهر ${selectedMonth} / ${selectedYear}`}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            إجمالي الهدف اليومي المحسوب
          </div>
          <div className="font-mono font-bold text-xl text-slate-900 dark:text-slate-100 mt-1">
            {formatNum(totalScopeDailyAllCategories)}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
            {activeGov === 'ALL'
              ? uniformAllWorkingDays !== null
                ? `الهدف الشهري ÷ ${uniformAllWorkingDays} يوم عمل حالي`
                : 'الهدف الشهري ÷ عدد أيام العمل الحالية لكل محافظة'
              : `الهدف الشهري ÷ ${singleWorkingDays} يوم عمل حالي`}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            عدد أيام العمل الحالية ({scopeLabel})
          </div>
          {activeGov === 'ALL' ? (
            uniformAllWorkingDays !== null ? (
              <>
                <div className="font-mono font-bold text-xl text-slate-900 dark:text-slate-100 mt-1">
                  {uniformAllWorkingDays} يوم
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                  موحدة لجميع المحافظات في هذا الشهر
                </div>
              </>
            ) : (
              <div className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 mt-1.5 flex flex-wrap gap-x-3 gap-y-1 max-h-16 overflow-y-auto">
                {govNames.map((gov) => (
                  <span key={gov}>
                    {getGovernorateLabel(gov, governorates)}: {workingDaysByGov[gov] ?? 26} يوم
                  </span>
                ))}
              </div>
            )
          ) : (
            <>
              <div className="font-mono font-bold text-xl text-slate-900 dark:text-slate-100 mt-1">
                {singleWorkingDays} يوم
              </div>
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                {hasExplicitWorkingDays ? 'تم إدخالها واعتمادها للشهر' : 'القيمة الافتراضية (بانتظار المدير العام)'}
              </div>
            </>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isRep ? 'المشرف المسؤول' : 'الكادر النشط ضمن النطاق'}
          </div>
          <div className="font-display font-bold text-lg text-slate-900 dark:text-slate-100 mt-1 truncate">
            {isRep
              ? currentUser.supervisorId
                ? supervisorNameMap.get(currentUser.supervisorId) || 'معيّن'
                : 'غير محدد'
              : `${filteredReps.length} مندوب · ${isSupervisor ? 1 : supervisorsInScope.length} مشرف`}
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
            {scopeLabel}
          </div>
        </div>
      </div>

      {/* Admin App-Wide Governorate Summary (All 3 Governorates + Team Structure) */}
      {isAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-teal-600" />
              <span>ملخص جميع المحافظات والكوادر والأهداف (نظرة عامة للإدارة)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تفاصيل الكوادر (مديري المبيعات، المشرفين، المندوبين، مدخلي البيانات) وأيام العمل وإجمالي الأهداف الشهرية واليومية في كل محافظة
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3.5">المحافظة</th>
                  <th className="p-3.5">مديرو المبيعات</th>
                  <th className="p-3.5">المشرفون</th>
                  <th className="p-3.5">المندوبون</th>
                  <th className="p-3.5">مدخلو البيانات</th>
                  <th className="p-3.5">أيام العمل</th>
                  <th className="p-3.5">إجمالي الهدف الشهري</th>
                  <th className="p-3.5">إجمالي الهدف اليومي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                {adminGovernorateOverview.map((row) => (
                  <tr key={row.gov} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                    <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                      {getGovernorateLabel(row.gov, governorates)}
                    </td>
                    <td className="p-3.5 font-mono">{row.managersCount}</td>
                    <td className="p-3.5 font-mono">{row.supervisorsCount}</td>
                    <td className="p-3.5 font-mono">{row.repsCount}</td>
                    <td className="p-3.5 font-mono">{row.dataEntriesCount}</td>
                    <td className="p-3.5 font-mono">{row.workingDays} يوم</td>
                    <td className="p-3.5 font-mono font-bold text-teal-700 dark:text-teal-400">
                      {formatNum(row.monthlyTotal)}
                    </td>
                    <td className="p-3.5 font-mono font-semibold">
                      {formatNum(row.dailyTotal)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 font-bold">
                  <td className="p-3.5 text-slate-900 dark:text-slate-100">الإجمالي الكلي</td>
                  <td className="p-3.5 font-mono">
                    {adminGovernorateOverview.reduce((s, r) => s + r.managersCount, 0)}
                  </td>
                  <td className="p-3.5 font-mono">
                    {adminGovernorateOverview.reduce((s, r) => s + r.supervisorsCount, 0)}
                  </td>
                  <td className="p-3.5 font-mono">
                    {adminGovernorateOverview.reduce((s, r) => s + r.repsCount, 0)}
                  </td>
                  <td className="p-3.5 font-mono">
                    {adminGovernorateOverview.reduce((s, r) => s + r.dataEntriesCount, 0)}
                  </td>
                  <td className="p-3.5 text-xs text-slate-500">—</td>
                  <td className="p-3.5 font-mono text-teal-700 dark:text-teal-400">
                    {formatNum(adminGovernorateOverview.reduce((s, r) => s + r.monthlyTotal, 0))}
                  </td>
                  <td className="p-3.5 font-mono">
                    {formatNum(
                      Math.round(
                        adminGovernorateOverview.reduce((s, r) => s + r.dailyTotal, 0) * 100
                      ) / 100
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Working Days Section (Main Admin Only) */}
      {canEditWorkingDays && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-teal-600" />
                <span>
                  عدد أيام العمل الحالية لشهر {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                التاركت اليومي = التاركت الشهري ÷ عدد أيام العمل الحالية (يُحدّث تلقائياً في جميع الصفحات والتقارير).
              </p>
            </div>

            {activeGov === 'ALL' ? (
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min="1"
                  max="31"
                  dir="ltr"
                  aria-label="عدد أيام العمل الحالية"
                  value={bulkWorkingDaysInput}
                  onChange={(e) => setBulkWorkingDaysInput(e.target.value)}
                  className="w-24 px-3 py-2 text-sm font-mono text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  disabled={savingBulkWD}
                  onClick={handleSaveWorkingDaysBulk}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingBulkWD ? 'جاري الحفظ...' : 'حفظ'}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min="1"
                  max="31"
                  dir="ltr"
                  aria-label="عدد أيام العمل الحالية"
                  value={workingDaysInputs[activeGov] ?? '26'}
                  onChange={(e) =>
                    setWorkingDaysInputs((prev) => ({ ...prev, [activeGov]: e.target.value }))
                  }
                  className="w-24 px-3 py-2 text-sm font-mono text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  disabled={savingGovWD === activeGov}
                  onClick={() => handleSaveWorkingDaysForGov(activeGov)}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingGovWD === activeGov ? 'جاري الحفظ...' : 'حفظ'}</span>
                </button>
              </div>
            )}
          </div>

          {activeGov === 'ALL' && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowPerGovWorkingDays((prev) => !prev)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                {showPerGovWorkingDays
                  ? 'إخفاء التخصيص حسب كل محافظة'
                  : 'تخصيص أيام العمل لكل محافظة بشكل منفصل'}
              </button>

              {showPerGovWorkingDays && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3">
                  {govNames.map((gov) => (
                    <div
                      key={gov}
                      className="flex items-end gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700"
                    >
                      <div className="flex-1">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          {getGovernorateLabel(gov, governorates)}
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="31"
                          dir="ltr"
                          value={workingDaysInputs[gov] ?? '26'}
                          onChange={(e) =>
                            setWorkingDaysInputs((prev) => ({ ...prev, [gov]: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={savingGovWD === gov}
                        onClick={() => handleSaveWorkingDaysForGov(gov)}
                        className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingGovWD === gov ? 'حفظ...' : 'حفظ'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Primary Category Table (Scoped by role & filters) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Layers className="w-5 h-5 text-teal-600" />
              <span>
                {isRep
                  ? `أهدافي الشهرية واليومية لكل صنف (${scopeLabel})`
                  : isSupervisor
                  ? `أهداف المشرف لكل صنف — مجموع أهداف المندوبين التابعين (${scopeLabel})`
                  : isSalesManager
                  ? `أهداف مدير المبيعات وإجمالي المحافظة لكل صنف (${scopeLabel})`
                  : `أهداف الأصناف الشهرية واليومية (${scopeLabel})`}
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {activeGov === 'ALL'
                ? 'إجمالي جميع المحافظات والمندوبين والمشرفين بدون تكرار الاحتساب'
                : `أيام العمل المعتمدة: ${singleWorkingDays} يوم · يتم جمع أهداف المندوبين دون تكرار الاحتساب`}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-4">
            <TableViewSkeleton rows={6} cols={4} showToolbar={false} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3.5">الصنف</th>
                  <th className="p-3.5">الهدف الشهري</th>
                  <th className="p-3.5">
                    {activeGov === 'ALL'
                      ? 'الهدف اليومي الإجمالي'
                      : `الهدف اليومي (÷ ${singleWorkingDays} يوم)`}
                  </th>
                  {!isRep && <th className="p-3.5">عدد المندوبين المستهدفين</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                {TARGET_CATEGORIES.map((cat) => {
                  const monthlyTot = scopeSummaryByCategory.monthly[cat] || 0;
                  const dailyTot = scopeSummaryByCategory.daily[cat] || 0;
                  const repsCount = scopeSummaryByCategory.repCountByCat[cat]?.size || 0;

                  return (
                    <tr key={cat} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">{cat}</td>
                      <td className="p-3.5 font-mono font-semibold text-teal-700 dark:text-teal-400">
                        {formatNum(monthlyTot)}
                      </td>
                      <td className="p-3.5 font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {formatNum(dailyTot)}
                      </td>
                      {!isRep && (
                        <td className="p-3.5 font-mono text-slate-600 dark:text-slate-400">
                          {repsCount} مندوب
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin Multi-Governorate Comparison Dashboard */}
      {isAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-teal-600" />
              <span>مقارنة أهداف المحافظات (الشهري واليومي لكل صنف)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              أيام العمل المعتمدة:{' '}
              {govNames
                .map((g) => `${getGovernorateLabel(g, governorates)} (${workingDaysByGov[g] ?? 26} يوم)`)
                .join(' · ')}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3.5">الصنف</th>
                  {govNames.map((g) => (
                    <th key={g} className="p-3.5">
                      {getGovernorateLabel(g, governorates)}
                    </th>
                  ))}
                  <th className="p-3.5">الإجمالي الكلي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                {TARGET_CATEGORIES.map((cat) => {
                  let totalM = 0;
                  let totalD = 0;

                  return (
                    <tr key={cat} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">{cat}</td>
                      {govNames.map((g) => {
                        const mVal = allGovernoratesComparison[g]?.[cat] || 0;
                        const dVal = calcDaily(mVal, workingDaysByGov[g] || 26);
                        totalM += mVal;
                        totalD += dVal;
                        return (
                          <td key={g} className="p-3.5 font-mono">
                            <div>{formatNum(mVal)}</div>
                            <div className="text-[11px] text-slate-400">{formatNum(dVal)} / يوم</div>
                          </td>
                        );
                      })}
                      <td className="p-3.5 font-mono font-bold text-teal-700 dark:text-teal-400">
                        <div>{formatNum(totalM)}</div>
                        <div className="text-[11px] text-teal-600/80 dark:text-teal-400/70">
                          {formatNum(Math.round(totalD * 100) / 100)} / يوم
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Supervisor Aggregation Breakdown (Admin, Sales Manager, Supervisor) */}
      {!isRep && !isDataEntry && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-teal-600" />
                <span>أهداف مشرفي المبيعات ومجموع المندوبين التابعين ({scopeLabel})</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                هدف كل مشرف لكل صنف يُحسب تلقائياً بجمع أهداف جميع المندوبين التابعين له في نفس الصنف
              </p>
            </div>
          </div>

          {supervisorAggregations.length === 0 ? (
            <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              لا يوجد مشرفون مسجلون في هذا النطاق.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {supervisorAggregations.map(
                ({
                  supervisor,
                  governorate,
                  workingDays,
                  assignedReps,
                  catTotals,
                  grandMonthly,
                  grandDaily,
                }) => (
                  <div
                    key={supervisor.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-slate-50/50 dark:bg-slate-800/30"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                            {supervisor.displayName}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-medium">
                            {getGovernorateLabel(governorate, governorates)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          عدد المندوبين التابعين: <strong className="font-mono">{assignedReps.length}</strong> · أيام العمل:{' '}
                          <strong className="font-mono">{workingDays}</strong>
                        </div>
                      </div>
                      <div className="text-left font-mono shrink-0">
                        <div className="text-sm font-bold text-teal-700 dark:text-teal-400">
                          {formatNum(grandMonthly)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatNum(grandDaily)} / يوم
                        </div>
                      </div>
                    </div>

                    {assignedReps.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {assignedReps.map((r) => (
                          <span
                            key={r.id}
                            className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                          >
                            {r.displayName}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-700 max-h-56 overflow-y-auto">
                      {TARGET_CATEGORIES.map((cat) => {
                        const mVal = catTotals[cat] || 0;
                        const dVal = calcDaily(mVal, workingDays);
                        return (
                          <div
                            key={cat}
                            className="flex items-center justify-between text-xs py-1 px-2 rounded bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800"
                          >
                            <span className="text-slate-700 dark:text-slate-300 truncate">{cat}</span>
                            <div className="font-mono text-left shrink-0">
                              <span className="text-teal-700 dark:text-teal-400 font-bold">{formatNum(mVal)}</span>
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 mr-1">
                                ({formatNum(dVal)}/يوم)
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}

      {/* Detailed Reps Breakdown */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
            {isRep ? <UserCheck className="w-5 h-5 text-teal-600" /> : <Users className="w-5 h-5 text-teal-600" />}
            <span>
              {isRep
                ? 'بطاقة أهدافي التفصيلية لكل صنف'
                : `تفاصيل أهداف مندوبي المبيعات (${scopeLabel})`}
            </span>
          </h3>
        </div>

        <div className={`grid grid-cols-1 ${isRep ? 'max-w-2xl' : 'md:grid-cols-2 lg:grid-cols-3'} gap-4`}>
          {filteredReps.map((rep) => {
            const repGov = normalizeUserGov(rep.assignedZone);
            const repWD = workingDaysByGov[repGov] || 26;
            const repTargets = uniqueTargetsInScope.filter((t) => t.repId === rep.id);
            const totalRepMonthly = repTargets.reduce((sum, t) => sum + t.monthlyTarget, 0);
            const totalRepDaily = calcDaily(totalRepMonthly, repWD);
            const supName = rep.supervisorId
              ? supervisorNameMap.get(rep.supervisorId) || 'غير موجود'
              : 'بدون مشرف';

            return (
              <div
                key={rep.id}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-slate-50/50 dark:bg-slate-800/30"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                      {rep.displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {getGovernorateLabel(repGov, governorates)} · المشرف: {supName}
                    </div>
                  </div>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 font-medium shrink-0">
                    مندوب
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-slate-100 dark:border-slate-800">
                  <div>
                    الشهري:{' '}
                    <strong className="font-mono text-teal-700 dark:text-teal-400">
                      {formatNum(totalRepMonthly)}
                    </strong>
                  </div>
                  <div>
                    اليومي ({repWD} يوم):{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {formatNum(totalRepDaily)}
                    </strong>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-700 max-h-60 overflow-y-auto">
                  {TARGET_CATEGORIES.map((cat) => {
                    const matchT = repTargets.find((t) => t.category === cat);
                    const mVal = matchT ? matchT.monthlyTarget : 0;
                    const dVal = calcDaily(mVal, repWD);

                    return (
                      <div
                        key={cat}
                        className="flex items-center justify-between text-xs py-1 px-2 rounded bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800"
                      >
                        <span className="text-slate-700 dark:text-slate-300">{cat}</span>
                        <div className="font-mono text-left">
                          <span className="text-teal-700 dark:text-teal-400 font-bold">{formatNum(mVal)}</span>
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 mr-1">
                            ({formatNum(dVal)}/يوم)
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openTargetModal(repGov, rep.id)}
                    className="w-full py-2 px-3 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>تعديل أهداف الأصناف (15)</span>
                  </button>
                )}
              </div>
            );
          })}
          {filteredReps.length === 0 && (
            <div className="col-span-full py-8 text-center text-sm text-slate-500">
              لا توجد حسابات مندوبين مطابقة للتصفية في هذا النطاق.
            </div>
          )}
        </div>
      </div>

      {/* Incentives & Additional Targets Sections (Strictly Scoped per Role/Filters) */}
      {!loading && filteredReps.length > 0 && (
        <>
          <RepIncentivesSection
            currentUser={currentUser}
            reps={filteredReps}
            bonuses={bonuses}
            onEditRepBonus={
              isAdmin
                ? (rep) =>
                    setBonusEditModal({
                      open: true,
                      gov: normalizeUserGov(rep.assignedZone),
                      repId: rep.id,
                    })
                : undefined
            }
          />

          <AdditionalTargetsSection
            currentUser={currentUser}
            reps={filteredReps}
            bonuses={bonuses}
            titleSuffix={
              isRep
                ? currentUser.displayName
                : isSupervisor
                ? `فريق المشرف ${currentUser.displayName}`
                : scopeLabel
            }
            onEditAdditional={
              isAdmin
                ? () =>
                    setBonusEditModal({
                      open: true,
                      gov:
                        filteredReps[0]
                          ? normalizeUserGov(filteredReps[0].assignedZone)
                          : activeGov === 'ALL'
                          ? 'تكريت'
                          : activeGov,
                      repId: filteredReps[0]?.id,
                    })
                : undefined
            }
          />
        </>
      )}

      {/* Admin Target Assignment Modal (All 15 Categories in one form) */}
      {targetModalOpen && isAdmin && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTargetModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-5 sm:p-6 space-y-4 shadow-xl max-h-[92dvh] flex flex-col">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-teal-600" />
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  تحديد الأهداف الشهرية لكل صنف ({MONTH_NAMES[selectedMonth - 1]} {selectedYear})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTargetModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBulkTargets} className="space-y-4 overflow-y-auto flex-1 pl-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    المحافظة
                  </label>
                  <select
                    value={modalGov}
                    onChange={(e) => handleModalGovChange(e.target.value as Governorate)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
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
                    value={modalRepId}
                    onChange={(e) => handleModalRepChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    <option value="">اختر المندوب...</option>
                    {modalReps.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                أيام العمل المعتمدة لهذه المحافظة والشهر: <strong className="font-mono">{modalWorkingDays} يوم</strong> (يُحسب الهدف اليومي مباشرة أثناء الإدخال)
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-right text-xs sm:text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-2.5">الصنف</th>
                      <th className="p-2.5 w-36">الهدف الشهري</th>
                      <th className="p-2.5 w-28">الهدف اليومي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {TARGET_CATEGORIES.map((cat) => {
                      const rawStr = modalCategoryValues[cat] ?? '0';
                      const numVal = parseFloat(rawStr);
                      const dailyPreview = !isNaN(numVal) && numVal >= 0 ? calcDaily(numVal, modalWorkingDays) : 0;

                      return (
                        <tr key={cat}>
                          <td className="p-2.5 font-semibold text-slate-800 dark:text-slate-200">{cat}</td>
                          <td className="p-2">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={rawStr}
                              onChange={(e) =>
                                setModalCategoryValues((prev) => ({
                                  ...prev,
                                  [cat]: e.target.value,
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs sm:text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </td>
                          <td className="p-2.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                            {formatNum(dailyPreview)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setTargetModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingTarget || !modalRepId}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingTarget ? 'جاري الحفظ...' : 'حفظ جميع أهداف المندوب'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {isAdmin && (
        <>
          <TargetsExcelImportModal
            open={excelImportOpen}
            token={token}
            defaultYear={selectedYear}
            defaultMonth={selectedMonth}
            defaultGovernorate={activeGov === 'ALL' ? govNames[0] || 'تكريت' : activeGov}
            governorates={governorates}
            onClose={() => setExcelImportOpen(false)}
            onImported={async ({ year, month, governorate, message }) => {
              setSelectedYear(year);
              setSelectedMonth(month);
              if (activeGov !== 'ALL' && activeGov !== governorate) {
                setSelectedGov(governorate);
              }
              setSuccessMsg(message);
              await loadData();
            }}
          />

          <AdditionalTargetsEditModal
            open={bonusEditModal.open}
            token={token}
            year={selectedYear}
            month={selectedMonth}
            defaultGovernorate={bonusEditModal.gov}
            defaultRepId={bonusEditModal.repId}
            governorates={governorates}
            users={users}
            bonuses={bonuses}
            onClose={() => setBonusEditModal((prev) => ({ ...prev, open: false }))}
            onSaved={async () => {
              setSuccessMsg('تم تحديث الحوافز والأهداف الإضافية بنجاح.');
              await loadData();
            }}
          />
        </>
      )}
    </div>
  );
};
