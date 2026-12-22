import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  RefreshCw,
  Scale,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { downloadCsv } from '../lib/format';
import { calcDailyTargetValue } from '../lib/performanceMath';
import { api } from '../services/apiClient';
import {
  AppUser,
  Customer,
  Governorate,
  GovernorateConfig,
  Invoice,
  InvoiceLineItem,
  MonthlyTarget,
  Product,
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
import {
  CategoryPerformanceRow,
  PerformanceTargetsTableCard,
  PersonPerformanceSummary,
  formatKgValue,
  formatPct,
} from './PerformanceTargetsTableCard';
import { RepIncentivesSection } from './RepIncentivesSection';
import { TableViewSkeleton } from './Skeleton';
import { TargetsExcelImportModal } from './TargetsExcelImportModal';

interface ReportsViewProps {
  token: string;
  currentUser: AppUser;
  governorates?: GovernorateConfig[];
  users: AppUser[];
  invoices: Invoice[];
  customers: Customer[];
  products: Product[];
  loading?: boolean;
}

type GovScope = Governorate | 'ALL';
type RoleViewFilter = 'all' | 'supervisors' | 'reps';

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

function normalizeArabicText(val?: string): string {
  return String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

function normalizeCategoryName(raw?: string): TargetCategory | null {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  const mapped =
    cleaned === 'خضراوات مجمدة وفنكر' ? 'خضراوات مجمدة و فنكر' : cleaned;
  return TARGET_CATEGORIES.includes(mapped as TargetCategory)
    ? (mapped as TargetCategory)
    : null;
}

export function parsePieceWeightKg(rawWeight?: string | number | null): number {
  const raw = String(rawWeight ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim();

  if (!raw || raw === '—' || raw === '-') return 0;

  const kgMatch = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*(?:كغم|كجم|كغ|kg|kgs|لتر|ltr|l)$/i);
  if (kgMatch) {
    const n = Number(kgMatch[1]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  const gMatch = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*(?:غم|غ|جم|gm|gr|g|مل|ml)$/i);
  if (gMatch) {
    const n = Number(gMatch[1]);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n / 1000;
  }

  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n >= 10 ? n / 1000 : n;
  }

  const numMatch = raw.match(/(\d+(?:\.\d+)?|\.\d+)/);
  if (!numMatch) return 0;
  const n = Number(numMatch[1]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (/(?:كغم|كجم|كغ|kg|لتر)/i.test(raw)) return n;
  if (/(?:غم|غ|جم|gm|gr|g|مل|ml)/i.test(raw)) return n / 1000;
  return n >= 10 ? n / 1000 : n;
}

export function calcInvoiceItemPieces(item: InvoiceLineItem, prod?: Product): number {
  const upc = Math.max(1, Number(item.unitsPerCarton || prod?.unitsPerCarton || 1));
  const qty = Number(item.qty) || 0;
  const pieces = typeof item.pieces === 'number' ? item.pieces : undefined;
  const cartons = typeof item.cartons === 'number' ? item.cartons : undefined;

  if (pieces !== undefined && pieces > 0) {
    if (cartons !== undefined && cartons > 0 && qty === cartons) {
      return pieces;
    }
    if (qty > pieces && (!cartons || cartons === 0)) {
      return qty;
    }
    return pieces;
  }

  if (item.unit === 'كارتون') {
    return qty * upc;
  }
  return qty;
}

export function calcInvoiceItemWeightKg(
  item: InvoiceLineItem,
  productMap: Map<string, Product>
): number {
  const prod = productMap.get(item.productId);
  const pieceKg = parsePieceWeightKg(item.pieceWeight || prod?.pieceWeight);
  if (pieceKg <= 0) return 0;
  const totalPieces = calcInvoiceItemPieces(item, prod);
  if (totalPieces <= 0) return 0;
  return totalPieces * pieceKg;
}

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseInvoiceLocalDateParts(ts?: string): {
  year: number;
  month: number;
  dateStr: string;
} | null {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    dateStr: toLocalDateStr(d),
  };
}

const calcDaily = calcDailyTargetValue;

function emptyCategoryMap(): Record<TargetCategory, number> {
  const map = {} as Record<TargetCategory, number>;
  for (const cat of TARGET_CATEGORIES) {
    map[cat] = 0;
  }
  return map;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  token,
  currentUser,
  governorates = [],
  users,
  invoices,
  customers,
  products,
  loading = false,
}) => {
  const todayRef = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => toLocalDateStr(todayRef), [todayRef]);

  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const normalizeUserGov = useCallback(
    (zone?: string): Governorate => normalizeGovName(zone, governorates) || govNames[0] || 'تكريت',
    [governorates, govNames]
  );

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [selectedYear, setSelectedYear] = useState<number>(todayRef.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(todayRef.getMonth() + 1);

  const isAdmin = currentUser.role === 'admin';
  const isSalesManager = currentUser.role === 'sales_manager';
  const isSupervisor = currentUser.role === 'supervisor';
  const isRep = currentUser.role === 'rep';

  const userGovernorate = useMemo<Governorate | null>(() => {
    if (isAdmin) return null;
    return normalizeUserGov(currentUser.assignedZone);
  }, [isAdmin, currentUser.assignedZone, normalizeUserGov]);

  const [selectedGov, setSelectedGov] = useState<GovScope>(
    isAdmin ? 'ALL' : userGovernorate || 'تكريت'
  );
  const activeGov: GovScope = isAdmin ? selectedGov : userGovernorate || 'تكريت';

  const [selectedSupervisorFilter, setSelectedSupervisorFilter] = useState<string>('');
  const [selectedRepFilter, setSelectedRepFilter] = useState<string>('');
  const [roleViewFilter, setRoleViewFilter] = useState<RoleViewFilter>('all');

  const [targets, setTargets] = useState<MonthlyTarget[]>([]);
  const [bonuses, setBonuses] = useState<RepPerformanceBonus[]>([]);
  const [workingDaysList, setWorkingDaysList] = useState<WorkingDays[]>([]);
  const [targetsLoading, setTargetsLoading] = useState<boolean>(false);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [excelImportOpen, setExcelImportOpen] = useState<boolean>(false);
  const [bonusEditModal, setBonusEditModal] = useState<{
    open: boolean;
    gov: Governorate;
    repId?: string;
  }>({ open: false, gov: 'تكريت' });

  const loadTargetsAndWorkingDays = useCallback(async () => {
    if (!token) return;
    setTargetsLoading(true);
    setTargetsError(null);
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
      setWorkingDaysList(Array.isArray(wResult.value.workingDays) ? wResult.value.workingDays : []);
    } else {
      failures.push(
        `أيام العمل: ${wResult.reason instanceof Error ? wResult.reason.message : 'تعذر التحميل.'}`
      );
    }

    if (failures.length > 0) {
      setTargetsError(failures.join(' · '));
    }
    setTargetsLoading(false);
  }, [token, selectedYear, selectedMonth, activeGov, isAdmin]);

  useEffect(() => {
    loadTargetsAndWorkingDays();
  }, [loadTargetsAndWorkingDays]);

  useEffect(() => {
    setSelectedSupervisorFilter('');
    setSelectedRepFilter('');
  }, [activeGov]);

  const handleDateChange = (nextDateStr: string) => {
    if (!nextDateStr) return;
    setSelectedDate(nextDateStr);
    const parts = nextDateStr.split('-').map((p) => parseInt(p, 10));
    if (parts.length === 3 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      setSelectedYear(parts[0]);
      setSelectedMonth(parts[1]);
    }
  };

  const handleYearMonthChange = (nextYear: number, nextMonth: number) => {
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
    if (
      nextYear === todayRef.getFullYear() &&
      nextMonth === todayRef.getMonth() + 1
    ) {
      setSelectedDate(todayStr);
    } else {
      const mm = String(nextMonth).padStart(2, '0');
      setSelectedDate(`${nextYear}-${mm}-01`);
    }
  };

  const workingDaysByGov = useMemo(() => {
    const map: Record<Governorate, number> = {};
    for (const gName of govNames) {
      const cfg = governorates.find((g) => g.name === gName);
      map[gName] = cfg && cfg.defaultWorkingDays >= 1 && cfg.defaultWorkingDays <= 31 ? cfg.defaultWorkingDays : 26;
    }
    for (const w of workingDaysList) {
      const gName = normalizeGovName(w.governorate, governorates) || w.governorate;
      if (gName) {
        map[gName] = w.workingDays > 0 ? w.workingDays : map[gName] ?? 26;
      }
    }
    return map;
  }, [workingDaysList, govNames, governorates]);

  const productMap = useMemo(
    () => new Map<string, Product>(products.map((p) => [p.id, p])),
    [products]
  );

  const customerMap = useMemo(
    () => new Map<string, Customer>(customers.map((c) => [c.id, c])),
    [customers]
  );

  const supervisorsInScope = useMemo(() => {
    return users.filter((u) => {
      if (u.role !== 'supervisor' || !u.isActive) return false;
      if (isSupervisor) return u.id === currentUser.id;
      if (isRep) return false;
      if (activeGov === 'ALL') return true;
      return normalizeUserGov(u.assignedZone) === activeGov;
    });
  }, [users, activeGov, isSupervisor, isRep, currentUser.id]);

  const allRepsInScope = useMemo(() => {
    return users.filter((u) => {
      if (u.role !== 'rep' || !u.isActive) return false;
      if (isRep) return u.id === currentUser.id;
      if (isSupervisor) return u.supervisorId === currentUser.id;
      if (activeGov === 'ALL') return true;
      return normalizeUserGov(u.assignedZone) === activeGov;
    });
  }, [users, activeGov, isRep, isSupervisor, currentUser.id]);

  const visibleRepsForFilter = useMemo(() => {
    return allRepsInScope.filter((r) => {
      if (selectedSupervisorFilter === '__unassigned__') return !r.supervisorId;
      if (selectedSupervisorFilter) return r.supervisorId === selectedSupervisorFilter;
      return true;
    });
  }, [allRepsInScope, selectedSupervisorFilter]);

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

  const filteredSupervisors = useMemo(() => {
    if (isRep) return [];
    if (isSupervisor) {
      return supervisorsInScope.filter((s) => s.id === currentUser.id);
    }
    if (selectedSupervisorFilter === '__unassigned__') return [];
    if (selectedSupervisorFilter) {
      return supervisorsInScope.filter((s) => s.id === selectedSupervisorFilter);
    }
    if (selectedRepFilter) {
      const targetRep = allRepsInScope.find((r) => r.id === selectedRepFilter);
      if (!targetRep?.supervisorId) return [];
      return supervisorsInScope.filter((s) => s.id === targetRep.supervisorId);
    }
    return supervisorsInScope;
  }, [
    isRep,
    isSupervisor,
    supervisorsInScope,
    currentUser.id,
    selectedSupervisorFilter,
    selectedRepFilter,
    allRepsInScope,
  ]);

  const uniqueTargetsInScope = useMemo(() => {
    const dedup = new Map<string, MonthlyTarget>();
    for (const t of targets) {
      if (activeGov !== 'ALL' && t.governorate !== activeGov) continue;
      const normCat = normalizeCategoryName(t.category);
      if (!normCat) continue;
      const key = `${t.governorate}::${t.repId}::${normCat}`;
      dedup.set(key, { ...t, category: normCat });
    }
    return Array.from(dedup.values());
  }, [targets, activeGov]);

  const targetByRepCat = useMemo(() => {
    const map = new Map<string, MonthlyTarget>();
    for (const t of uniqueTargetsInScope) {
      map.set(`${t.repId}::${t.category}`, t);
    }
    return map;
  }, [uniqueTargetsInScope]);

  const { repSalesById, directSupervisorSalesById } = useMemo(() => {
    const allActiveReps = users.filter((u) => u.role === 'rep' && u.isActive);
    const allActiveSups = users.filter((u) => u.role === 'supervisor' && u.isActive);
    const repById = new Map(allActiveReps.map((r) => [r.id, r]));
    const supById = new Map(allActiveSups.map((s) => [s.id, s]));

    const importCutoffByRepCat = new Map<string, number>();
    for (const t of uniqueTargetsInScope) {
      if (typeof t.importedMonthlySales === 'number') {
        const ms = t.salesImportedAt ? new Date(t.salesImportedAt).getTime() : NaN;
        importCutoffByRepCat.set(
          `${t.repId}::${t.category}`,
          Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER
        );
      }
    }

    const repByNormName = new Map<string, AppUser[]>();
    for (const r of allActiveReps) {
      const k = normalizeArabicText(r.displayName);
      if (!k) continue;
      const arr = repByNormName.get(k) || [];
      arr.push(r);
      repByNormName.set(k, arr);
    }

    const supByNormName = new Map<string, AppUser[]>();
    for (const s of allActiveSups) {
      const k = normalizeArabicText(s.displayName);
      if (!k) continue;
      const arr = supByNormName.get(k) || [];
      arr.push(s);
      supByNormName.set(k, arr);
    }

    interface AccumSales {
      monthly: Record<TargetCategory, number>;
      monthlyPostImport: Record<TargetCategory, number>;
      daily: Record<TargetCategory, number>;
      monthlyInvoicesCount: number;
      dailyInvoicesCount: number;
    }

    const createAccum = (): AccumSales => ({
      monthly: emptyCategoryMap(),
      monthlyPostImport: emptyCategoryMap(),
      daily: emptyCategoryMap(),
      monthlyInvoicesCount: 0,
      dailyInvoicesCount: 0,
    });

    const repMap = new Map<string, AccumSales>();
    const supDirectMap = new Map<string, AccumSales>();

    const pickByZone = (candidates: AppUser[] | undefined, invZone: Governorate): AppUser | null => {
      if (!candidates || candidates.length === 0) return null;
      if (candidates.length === 1) return candidates[0];
      return (
        candidates.find((c) => normalizeUserGov(c.assignedZone) === invZone) ||
        candidates[0]
      );
    };

    for (const inv of invoices) {
      if (inv.status === 'cancelled') continue;
      const invGov = normalizeUserGov(inv.zone);
      if (activeGov !== 'ALL' && invGov !== activeGov) continue;

      const dateParts = parseInvoiceLocalDateParts(inv.createdAt);
      if (!dateParts) continue;
      if (dateParts.year !== selectedYear || dateParts.month !== selectedMonth) continue;

      const invTimeMs = new Date(inv.createdAt).getTime();
      const isDailyMatch = dateParts.dateStr === selectedDate;

      let matchedRep: AppUser | null = null;
      let matchedSupDirect: AppUser | null = null;

      if (inv.createdByUserId && repById.has(inv.createdByUserId)) {
        matchedRep = repById.get(inv.createdByUserId) || null;
      } else if (inv.createdByUserId && supById.has(inv.createdByUserId)) {
        matchedSupDirect = supById.get(inv.createdByUserId) || null;
      }

      if (!matchedRep && !matchedSupDirect) {
        const byCreatorName = pickByZone(
          repByNormName.get(normalizeArabicText(inv.createdByName)),
          invGov
        );
        if (byCreatorName) {
          matchedRep = byCreatorName;
        }
      }

      if (!matchedRep && !matchedSupDirect && inv.customerId && inv.customerId !== 'walk_in') {
        const cust = customerMap.get(inv.customerId);
        if (cust?.repId && repById.has(cust.repId)) {
          matchedRep = repById.get(cust.repId) || null;
        } else if (cust?.repName) {
          matchedRep = pickByZone(
            repByNormName.get(normalizeArabicText(cust.repName)),
            invGov
          );
        }
      }

      if (!matchedRep && !matchedSupDirect) {
        matchedSupDirect = pickByZone(
          supByNormName.get(normalizeArabicText(inv.createdByName)),
          invGov
        );
      }

      const targetBucket = matchedRep
        ? (() => {
            const cur = repMap.get(matchedRep.id) || createAccum();
            repMap.set(matchedRep.id, cur);
            return cur;
          })()
        : matchedSupDirect
        ? (() => {
            const cur = supDirectMap.get(matchedSupDirect.id) || createAccum();
            supDirectMap.set(matchedSupDirect.id, cur);
            return cur;
          })()
        : null;

      if (!targetBucket) continue;

      targetBucket.monthlyInvoicesCount += 1;
      if (isDailyMatch) {
        targetBucket.dailyInvoicesCount += 1;
      }

      for (const item of inv.items) {
        const prod = productMap.get(item.productId);
        const cat = normalizeCategoryName(item.category || prod?.category);
        if (!cat) continue;
        const weightKg = calcInvoiceItemWeightKg(item, productMap);
        if (weightKg <= 0) continue;

        targetBucket.monthly[cat] = (targetBucket.monthly[cat] || 0) + weightKg;
        if (matchedRep) {
          const cutoffMs = importCutoffByRepCat.get(`${matchedRep.id}::${cat}`);
          if (cutoffMs !== undefined && Number.isFinite(invTimeMs) && invTimeMs > cutoffMs) {
            targetBucket.monthlyPostImport[cat] =
              (targetBucket.monthlyPostImport[cat] || 0) + weightKg;
          }
        }
        if (isDailyMatch) {
          targetBucket.daily[cat] = (targetBucket.daily[cat] || 0) + weightKg;
        }
      }
    }

    return { repSalesById: repMap, directSupervisorSalesById: supDirectMap };
  }, [
    users,
    invoices,
    activeGov,
    selectedYear,
    selectedMonth,
    selectedDate,
    customerMap,
    productMap,
    uniqueTargetsInScope,
  ]);

  const supervisorNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.role === 'supervisor') map.set(u.id, u.displayName);
    }
    return map;
  }, [users]);

  const resolvedRepStatsById = useMemo(() => {
    const map = new Map<
      string,
      {
        monthlyTargetByCat: Record<TargetCategory, number>;
        monthlySalesByCat: Record<TargetCategory, number>;
        dailySalesByCat: Record<TargetCategory, number>;
        monthlyInvoicesCount: number;
        dailyInvoicesCount: number;
      }
    >();

    for (const rep of allRepsInScope) {
      const sales = repSalesById.get(rep.id);
      const monthlyTargetByCat = emptyCategoryMap();
      const monthlySalesByCat = emptyCategoryMap();
      const dailySalesByCat = emptyCategoryMap();

      for (const cat of TARGET_CATEGORIES) {
        const t = targetByRepCat.get(`${rep.id}::${cat}`);
        monthlyTargetByCat[cat] = t?.monthlyTarget || 0;
        if (t && typeof t.importedMonthlySales === 'number') {
          monthlySalesByCat[cat] =
            t.importedMonthlySales + (sales?.monthlyPostImport[cat] || 0);
        } else {
          monthlySalesByCat[cat] = sales?.monthly[cat] || 0;
        }
        dailySalesByCat[cat] = sales?.daily[cat] || 0;
      }

      map.set(rep.id, {
        monthlyTargetByCat,
        monthlySalesByCat,
        dailySalesByCat,
        monthlyInvoicesCount: sales?.monthlyInvoicesCount || 0,
        dailyInvoicesCount: sales?.dailyInvoicesCount || 0,
      });
    }

    return map;
  }, [allRepsInScope, repSalesById, targetByRepCat]);

  const repByIdMap = useMemo(
    () => new Map<string, AppUser>(allRepsInScope.map((r) => [r.id, r])),
    [allRepsInScope]
  );

  const repPerformances = useMemo<PersonPerformanceSummary[]>(() => {
    return filteredReps.map((rep) => {
      const gov = normalizeUserGov(rep.assignedZone);
      const wd = workingDaysByGov[gov] || 26;
      const stats = resolvedRepStatsById.get(rep.id);

      let totalDailyTarget = 0;
      let totalDailySales = 0;
      let totalMonthlyTarget = 0;
      let totalMonthlySales = 0;
      let totalMonthlyRemaining = 0;

      const rows: CategoryPerformanceRow[] = TARGET_CATEGORIES.map((cat, idx) => {
        const monthlyTargetKg = stats?.monthlyTargetByCat[cat] || 0;
        const dailyTargetKg = calcDaily(monthlyTargetKg, wd);
        const monthlySalesKg = Math.round((stats?.monthlySalesByCat[cat] || 0) * 100) / 100;
        const dailySalesKg = Math.round((stats?.dailySalesByCat[cat] || 0) * 100) / 100;
        const monthlyRemainingKg = Math.max(
          0,
          Math.round((monthlyTargetKg - monthlySalesKg) * 100) / 100
        );
        const dailyPct =
          dailyTargetKg > 0 ? Math.round((dailySalesKg / dailyTargetKg) * 100) : 0;
        const monthlyPct =
          monthlyTargetKg > 0 ? Math.round((monthlySalesKg / monthlyTargetKg) * 100) : 0;

        totalDailyTarget += dailyTargetKg;
        totalDailySales += dailySalesKg;
        totalMonthlyTarget += monthlyTargetKg;
        totalMonthlySales += monthlySalesKg;
        totalMonthlyRemaining += monthlyRemainingKg;

        return {
          category: cat,
          index: idx + 1,
          dailyTargetKg,
          dailySalesKg,
          dailyPct,
          monthlyTargetKg,
          monthlySalesKg,
          monthlyRemainingKg,
          monthlyPct,
        };
      });

      const roundedMonthlyTarget = Math.round(totalMonthlyTarget * 100) / 100;
      const roundedMonthlySales = Math.round(totalMonthlySales * 100) / 100;
      const roundedMonthlyRemaining = Math.round(totalMonthlyRemaining * 100) / 100;
      const roundedDailyTarget = calcDaily(roundedMonthlyTarget, wd);
      const roundedDailySales = Math.round(totalDailySales * 100) / 100;
      const roundedDailyRemaining = Math.max(
        0,
        Math.round((roundedDailyTarget - roundedDailySales) * 100) / 100
      );

      const supName = rep.supervisorId ? supervisorNameMap.get(rep.supervisorId) : undefined;

      return {
        id: rep.id,
        kind: 'rep',
        name: rep.displayName,
        governorateLabel: getGovernorateLabel(gov, governorates),
        subtitle: supName ? `المشرف: ${supName}` : undefined,
        workingDays: wd,
        dailyInvoicesCount: stats?.dailyInvoicesCount || 0,
        monthlyInvoicesCount: stats?.monthlyInvoicesCount || 0,
        rows,
        totals: {
          dailyTargetKg: roundedDailyTarget,
          dailySalesKg: roundedDailySales,
          dailyRemainingKg: roundedDailyRemaining,
          dailyPct:
            roundedDailyTarget > 0
              ? Math.round((roundedDailySales / roundedDailyTarget) * 100)
              : 0,
          monthlyTargetKg: roundedMonthlyTarget,
          monthlySalesKg: roundedMonthlySales,
          monthlyRemainingKg: roundedMonthlyRemaining,
          monthlyPct:
            roundedMonthlyTarget > 0
              ? Math.round((roundedMonthlySales / roundedMonthlyTarget) * 100)
              : 0,
        },
      };
    });
  }, [filteredReps, workingDaysByGov, resolvedRepStatsById, supervisorNameMap]);

  const teamRepsBySupId = useMemo(() => {
    const map = new Map<string, AppUser[]>();
    for (const sup of filteredSupervisors) {
      const gov = normalizeUserGov(sup.assignedZone);
      const teamReps = allRepsInScope.filter(
        (r) =>
          r.supervisorId === sup.id &&
          normalizeUserGov(r.assignedZone) === gov &&
          (!selectedRepFilter || r.id === selectedRepFilter)
      );
      map.set(sup.id, teamReps);
    }
    return map;
  }, [filteredSupervisors, allRepsInScope, selectedRepFilter]);

  const supervisorPerformances = useMemo<PersonPerformanceSummary[]>(() => {
    return filteredSupervisors.map((sup) => {
      const gov = normalizeUserGov(sup.assignedZone);
      const wd = workingDaysByGov[gov] || 26;
      const teamReps = teamRepsBySupId.get(sup.id) || [];

      const monthlyTargetsByCat = emptyCategoryMap();
      const monthlySalesByCat = emptyCategoryMap();
      const dailySalesByCat = emptyCategoryMap();
      let monthlyInvoicesCount = 0;
      let dailyInvoicesCount = 0;

      for (const rep of teamReps) {
        const s = resolvedRepStatsById.get(rep.id);
        if (!s) continue;
        monthlyInvoicesCount += s.monthlyInvoicesCount;
        dailyInvoicesCount += s.dailyInvoicesCount;
        for (const cat of TARGET_CATEGORIES) {
          monthlyTargetsByCat[cat] += s.monthlyTargetByCat[cat] || 0;
          monthlySalesByCat[cat] += s.monthlySalesByCat[cat] || 0;
          dailySalesByCat[cat] += s.dailySalesByCat[cat] || 0;
        }
      }

      const directSupSales = directSupervisorSalesById.get(sup.id);
      if (directSupSales && !selectedRepFilter) {
        monthlyInvoicesCount += directSupSales.monthlyInvoicesCount;
        dailyInvoicesCount += directSupSales.dailyInvoicesCount;
        for (const cat of TARGET_CATEGORIES) {
          monthlySalesByCat[cat] += directSupSales.monthly[cat] || 0;
          dailySalesByCat[cat] += directSupSales.daily[cat] || 0;
        }
      }

      let totalDailyTarget = 0;
      let totalDailySales = 0;
      let totalMonthlyTarget = 0;
      let totalMonthlySales = 0;
      let totalMonthlyRemaining = 0;

      const rows: CategoryPerformanceRow[] = TARGET_CATEGORIES.map((cat, idx) => {
        const monthlyTargetKg = monthlyTargetsByCat[cat] || 0;
        const dailyTargetKg = calcDaily(monthlyTargetKg, wd);
        const monthlySalesKg = Math.round((monthlySalesByCat[cat] || 0) * 100) / 100;
        const dailySalesKg = Math.round((dailySalesByCat[cat] || 0) * 100) / 100;
        const monthlyRemainingKg = Math.max(
          0,
          Math.round((monthlyTargetKg - monthlySalesKg) * 100) / 100
        );
        const dailyPct =
          dailyTargetKg > 0 ? Math.round((dailySalesKg / dailyTargetKg) * 100) : 0;
        const monthlyPct =
          monthlyTargetKg > 0 ? Math.round((monthlySalesKg / monthlyTargetKg) * 100) : 0;

        totalDailyTarget += dailyTargetKg;
        totalDailySales += dailySalesKg;
        totalMonthlyTarget += monthlyTargetKg;
        totalMonthlySales += monthlySalesKg;
        totalMonthlyRemaining += monthlyRemainingKg;

        return {
          category: cat,
          index: idx + 1,
          dailyTargetKg,
          dailySalesKg,
          dailyPct,
          monthlyTargetKg,
          monthlySalesKg,
          monthlyRemainingKg,
          monthlyPct,
        };
      });

      const roundedMonthlyTarget = Math.round(totalMonthlyTarget * 100) / 100;
      const roundedMonthlySales = Math.round(totalMonthlySales * 100) / 100;
      const roundedMonthlyRemaining = Math.round(totalMonthlyRemaining * 100) / 100;
      const roundedDailyTarget = calcDaily(roundedMonthlyTarget, wd);
      const roundedDailySales = Math.round(totalDailySales * 100) / 100;
      const roundedDailyRemaining = Math.max(
        0,
        Math.round((roundedDailyTarget - roundedDailySales) * 100) / 100
      );

      return {
        id: sup.id,
        kind: 'supervisor',
        name: sup.displayName,
        governorateLabel: getGovernorateLabel(gov, governorates),
        subtitle: `فريق المندوبين: ${teamReps.length}`,
        workingDays: wd,
        dailyInvoicesCount,
        monthlyInvoicesCount,
        rows,
        totals: {
          dailyTargetKg: roundedDailyTarget,
          dailySalesKg: roundedDailySales,
          dailyRemainingKg: roundedDailyRemaining,
          dailyPct:
            roundedDailyTarget > 0
              ? Math.round((roundedDailySales / roundedDailyTarget) * 100)
              : 0,
          monthlyTargetKg: roundedMonthlyTarget,
          monthlySalesKg: roundedMonthlySales,
          monthlyRemainingKg: roundedMonthlyRemaining,
          monthlyPct:
            roundedMonthlyTarget > 0
              ? Math.round((roundedMonthlySales / roundedMonthlyTarget) * 100)
              : 0,
        },
      };
    });
  }, [
    filteredSupervisors,
    workingDaysByGov,
    teamRepsBySupId,
    selectedRepFilter,
    resolvedRepStatsById,
    directSupervisorSalesById,
  ]);

  const overallSummary = useMemo(() => {
    let dailySalesKg = 0;
    let monthlyTargetKg = 0;
    let monthlySalesKg = 0;
    const monthlyByGovWd = new Map<string, { monthly: number; wd: number }>();

    for (const r of repPerformances) {
      dailySalesKg += r.totals.dailySalesKg;
      monthlyTargetKg += r.totals.monthlyTargetKg;
      monthlySalesKg += r.totals.monthlySalesKg;
      const key = `${r.governorateLabel}::${r.workingDays}`;
      const prev = monthlyByGovWd.get(key) || { monthly: 0, wd: r.workingDays };
      prev.monthly += r.totals.monthlyTargetKg;
      monthlyByGovWd.set(key, prev);
    }

    let dailyTargetKg = 0;
    const wdValues = new Set<number>();
    for (const { monthly, wd } of monthlyByGovWd.values()) {
      dailyTargetKg += calcDaily(monthly, wd);
      wdValues.add(wd);
    }

    const rDailyTarget = Math.round(dailyTargetKg * 100) / 100;
    const rDailySales = Math.round(dailySalesKg * 100) / 100;
    const rDailyRemaining = Math.max(
      0,
      Math.round((rDailyTarget - rDailySales) * 100) / 100
    );
    const rMonthlyTarget = Math.round(monthlyTargetKg * 100) / 100;
    const rMonthlySales = Math.round(monthlySalesKg * 100) / 100;
    const rMonthlyRemaining = Math.max(
      0,
      Math.round((rMonthlyTarget - rMonthlySales) * 100) / 100
    );

    return {
      dailyTargetKg: rDailyTarget,
      dailySalesKg: rDailySales,
      dailyRemainingKg: rDailyRemaining,
      dailyPct:
        rDailyTarget > 0 ? Math.round((rDailySales / rDailyTarget) * 100) : 0,
      monthlyTargetKg: rMonthlyTarget,
      monthlySalesKg: rMonthlySales,
      monthlyRemainingKg: rMonthlyRemaining,
      monthlyPct:
        rMonthlyTarget > 0 ? Math.round((rMonthlySales / rMonthlyTarget) * 100) : 0,
      uniformWorkingDays: wdValues.size === 1 ? Array.from(wdValues)[0] : null,
    };
  }, [repPerformances]);

  if (loading && invoices.length === 0) {
    return <TableViewSkeleton rows={6} cols={6} />;
  }

  const selectedMonthLabel = `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`;
  const showSupervisorsSection = !isRep && (roleViewFilter === 'all' || roleViewFilter === 'supervisors');
  const showRepsSection = roleViewFilter === 'all' || roleViewFilter === 'reps';

  const handleExportOverallSummaryCsv = () => {
    const people = [...supervisorPerformances, ...repPerformances];
    downloadCsv(
      `kallah-iraq-targets-sales-${selectedDate}.csv`,
      [
        'الصفة',
        'الاسم',
        'المحافظة',
        'الهدف اليومي (كغم)',
        'المبيعات اليومية (كغم)',
        'نسبة اليوم %',
        'الهدف الشهري (كغم)',
        'المبيعات الشهرية (كغم)',
        'المتبقي الشهري (كغم)',
        'نسبة الشهر %',
      ],
      people.map((p) => [
        p.kind === 'supervisor' ? 'مشرف' : 'مندوب',
        p.name,
        p.governorateLabel,
        formatKgValue(p.totals.dailyTargetKg),
        formatKgValue(p.totals.dailySalesKg),
        `${p.totals.dailyPct}%`,
        formatKgValue(p.totals.monthlyTargetKg),
        formatKgValue(p.totals.monthlySalesKg),
        formatKgValue(p.totals.monthlyRemainingKg),
        `${p.totals.monthlyPct}%`,
      ])
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Period / Team Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                مقارنة الأهداف اليومية والشهرية مقابل المبيعات الفعلية (كغم)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                تجميع أوزان الأصناف من فواتير المندوبين والمشرفين خلال اليوم والشهر المحددين
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRep && (
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setRoleViewFilter('all')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    roleViewFilter === 'all'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                  }`}
                >
                  الكل ({supervisorPerformances.length + repPerformances.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRoleViewFilter('supervisors')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    roleViewFilter === 'supervisors'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                  }`}
                >
                  المشرفون ({supervisorPerformances.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRoleViewFilter('reps')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    roleViewFilter === 'reps'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                  }`}
                >
                  المندوبون ({repPerformances.length})
                </button>
              </div>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setExcelImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>استيراد أهداف ومبيعات Excel</span>
              </button>
            )}

            {!isRep && (
              <button
                type="button"
                onClick={handleExportOverallSummaryCsv}
                disabled={supervisorPerformances.length === 0 && repPerformances.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>تصدير CSV</span>
              </button>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Filter className="w-3.5 h-3.5" />
            <span>تصفية حسب التاريخ والفترة والمحافظة والمشرف والمندوب</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                تاريخ اليوم (للمبيعات اليومية)
              </label>
              <input
                type="date"
                lang="en"
                dir="ltr"
                value={selectedDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                الشهر
              </label>
              <select
                value={selectedMonth}
                lang="en"
                dir="ltr"
                onChange={(e) =>
                  handleYearMonthChange(selectedYear, parseInt(e.target.value, 10))
                }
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
                السنة
              </label>
              <select
                value={selectedYear}
                lang="en"
                dir="ltr"
                onChange={(e) =>
                  handleYearMonthChange(parseInt(e.target.value, 10), selectedMonth)
                }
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
                  value={
                    activeGov === 'ALL'
                      ? 'جميع المحافظات'
                      : getGovernorateLabel(activeGov, governorates)
                  }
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

            {!isRep && (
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
              className="cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2"
        >
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Overall Summary Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 bg-teal-50/80 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display font-bold text-sm sm:text-base text-teal-800 dark:text-teal-300">
            <Users className="w-4 h-4" />
            <span>
              {isRep ? 'ملخصي العام للأهداف والمبيعات' : 'الإجمالي العام للمندوبين'}
            </span>
          </div>
          <div className="inline-flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>
              اليوم:{' '}
              <span dir="ltr" className="inline-block font-mono">
                {selectedDate}
              </span>{' '}
              · الشهر:{' '}
              <span dir="ltr" className="inline-block font-mono">
                {selectedMonthLabel}
              </span>
              {overallSummary.uniformWorkingDays !== null && (
                <>
                  {' '}· أيام العمل الحالية:{' '}
                  <span dir="ltr" className="inline-block font-mono font-bold text-teal-700 dark:text-teal-300">
                    {overallSummary.uniformWorkingDays}
                  </span>{' '}
                  يوم
                </>
              )}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100 dark:divide-slate-800 text-center">
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">الهدف اليومي</div>
            <div className="font-mono font-bold text-sm text-teal-700 dark:text-teal-300 tabular-nums mt-0.5">
              {formatKgValue(overallSummary.dailyTargetKg)} كغم
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">المبيعات اليومية</div>
            <div className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
              {formatKgValue(overallSummary.dailySalesKg)} كغم
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">المتبقي اليومي</div>
            <div className="font-mono font-bold text-sm text-rose-700 dark:text-rose-400 tabular-nums mt-0.5">
              {formatKgValue(overallSummary.dailyRemainingKg)} كغم
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">نسبة اليوم</div>
            <div className="mt-1">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono font-bold border tabular-nums ${
                  overallSummary.dailyTargetKg > 0 &&
                  overallSummary.dailySalesKg >= overallSummary.dailyTargetKg
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900'
                }`}
              >
                {overallSummary.dailyTargetKg > 0 &&
                overallSummary.dailySalesKg >= overallSummary.dailyTargetKg ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <AlertTriangle className="w-3 h-3" />
                )}
                {formatPct(overallSummary.dailyPct)}
              </span>
            </div>
          </div>

          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">الهدف الشهري</div>
            <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {formatKgValue(overallSummary.monthlyTargetKg)} كغم
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">المبيعات الشهرية</div>
            <div className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
              {formatKgValue(overallSummary.monthlySalesKg)} كغم
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">المتبقي الشهري</div>
            <div className="font-mono font-bold text-sm text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
              {formatKgValue(overallSummary.monthlyRemainingKg)} كغم
            </div>
          </div>
          <div className="p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">نسبة الشهر</div>
            <div className="mt-1">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono font-bold border tabular-nums ${
                  overallSummary.monthlyTargetKg > 0 &&
                  overallSummary.monthlySalesKg >= overallSummary.monthlyTargetKg
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900'
                }`}
              >
                {formatPct(overallSummary.monthlyPct)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {targetsLoading ? (
        <TableViewSkeleton rows={6} cols={7} showToolbar={false} />
      ) : (
        <div className="space-y-8">
          {showSupervisorsSection && (
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  <span>جداول المشرفين ({supervisorPerformances.length})</span>
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  مجموع أهداف ومبيعات المندوبين التابعين لكل مشرف
                </span>
              </div>

              {supervisorPerformances.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  لا يوجد مشرفون مطابقون لنطاق التصفية الحالي.
                </div>
              ) : (
                <div className="space-y-8">
                  {supervisorPerformances.map((sup) => {
                    const teamReps = teamRepsBySupId.get(sup.id) || [];
                    return (
                      <div key={sup.id} className="space-y-4">
                        <PerformanceTargetsTableCard
                          person={sup}
                          selectedDateLabel={selectedDate}
                          selectedMonthLabel={selectedMonthLabel}
                        />
                        {teamReps.length > 0 && (
                          <>
                            <RepIncentivesSection
                              currentUser={currentUser}
                              reps={teamReps}
                              bonuses={bonuses}
                              titleOverride={`حوافز مندوبي المشرف (${sup.name}) الكلية لحد الآن`}
                              compact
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
                              reps={teamReps}
                              bonuses={bonuses}
                              titleSuffix={`فريق المشرف ${sup.name}`}
                              compact
                              onEditAdditional={
                                isAdmin
                                  ? () =>
                                      setBonusEditModal({
                                        open: true,
                                        gov: normalizeUserGov(teamReps[0]?.assignedZone),
                                        repId: teamReps[0]?.id,
                                      })
                                  : undefined
                              }
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {showRepsSection && (
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Users className="w-5 h-5 text-teal-600 dark:text-teal-400" />
                  <span>
                    {isRep
                      ? 'جدول أهدافي ومبيعاتي (كغم)'
                      : `جداول المندوبين (${repPerformances.length})`}
                  </span>
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  تفاصيل الهدف اليومي والشهري والمبيعات الفعلية لكل صنف
                </span>
              </div>

              {repPerformances.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  لا يوجد مندوبون مطابقون لنطاق التصفية الحالي.
                </div>
              ) : (
                <div className="space-y-8">
                  {repPerformances.map((rep) => {
                    const repUser = repByIdMap.get(rep.id);
                    return (
                      <div key={rep.id} className="space-y-4">
                        <PerformanceTargetsTableCard
                          person={rep}
                          selectedDateLabel={selectedDate}
                          selectedMonthLabel={selectedMonthLabel}
                          hideExport={isRep}
                        />
                        {repUser && (
                          <>
                            <RepIncentivesSection
                              currentUser={currentUser}
                              reps={[repUser]}
                              bonuses={bonuses}
                              titleOverride={
                                isRep
                                  ? 'حوافزي الكلية لحد الآن'
                                  : `الحوافز الكلية للمندوب (${rep.name}) لحد الآن`
                              }
                              compact
                              onEditRepBonus={
                                isAdmin
                                  ? (r) =>
                                      setBonusEditModal({
                                        open: true,
                                        gov: normalizeUserGov(r.assignedZone),
                                        repId: r.id,
                                      })
                                  : undefined
                              }
                            />
                            <AdditionalTargetsSection
                              currentUser={currentUser}
                              reps={[repUser]}
                              bonuses={bonuses}
                              titleSuffix={rep.name}
                              compact
                              onEditAdditional={
                                isAdmin
                                  ? () =>
                                      setBonusEditModal({
                                        open: true,
                                        gov: normalizeUserGov(repUser.assignedZone),
                                        repId: repUser.id,
                                      })
                                  : undefined
                              }
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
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
              handleYearMonthChange(year, month);
              if (activeGov !== 'ALL' && activeGov !== governorate) {
                setSelectedGov(governorate);
              }
              setStatusBanner(message);
              await loadTargetsAndWorkingDays();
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
              setStatusBanner('تم تحديث الحوافز والأهداف الإضافية بنجاح.');
              await loadTargetsAndWorkingDays();
            }}
          />
        </>
      )}
    </div>
  );
};
