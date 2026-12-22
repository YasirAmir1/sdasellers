import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Banknote,
  Download,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatDateTime, formatIqd, formatNumber } from '../lib/format';
import { api } from '../services/apiClient';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useProgressiveRender } from '../hooks/useProgressiveRender';
import {
  AppUser,
  Customer,
  DebtRecord,
  ExcelDebtRow,
  FIELD_LIMITS,
  Governorate,
  GovernorateConfig,
  Invoice,
  PAYMENT_METHODS_RECEIPT,
  Payment,
  ReceiptPaymentMethod,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { TableViewSkeleton } from './Skeleton';

interface DebtsViewProps {
  token: string;
  currentUser: AppUser;
  governorates?: GovernorateConfig[];
  users: AppUser[];
  debts: DebtRecord[];
  customers: Customer[];
  invoices: Invoice[];
  payments: Payment[];
  loading?: boolean;
  onRefresh: () => Promise<void>;
}

function normalizeArabicText(val?: string): string {
  return String(val ?? '')
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function toLatinDigits(val: unknown): string {
  return String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim();
}

function parseExcelNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = toLatinDigits(val).replace(/,/g, '').replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseExcelDateIso(val: unknown, fallback: string): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const raw = toLatinDigits(val);
  if (!raw) return fallback;
  if (/^\d{5}$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 20000 && serial < 90000) {
      const d = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
  }
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${String(Number(isoMatch[2])).padStart(2, '0')}-${String(
      Number(isoMatch[3])
    ).padStart(2, '0')}`;
  }
  const dmyMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${String(Number(dmyMatch[2])).padStart(2, '0')}-${String(
      Number(dmyMatch[1])
    ).padStart(2, '0')}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return fallback;
}

function getCellValue(row: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const candNorm = normalizeArabicText(cand);
    const hit = keys.find((k) => normalizeArabicText(k) === candNorm);
    if (hit !== undefined && row[hit] !== '' && row[hit] !== undefined && row[hit] !== null) {
      return row[hit];
    }
  }
  return '';
}

function splitCustomerNameAndPhone(
  rawName: string,
  explicitPhone: string
): { customerName: string; customerPhone: string } {
  const cleanName = rawName.trim().replace(/\s+/g, ' ');
  const cleanExplicit = explicitPhone.trim();
  const trailingPhoneMatch = cleanName.match(/^(.+?)\s*[-–—]\s*(0?7\d{8,9}|\d{9,12})\s*$/);
  if (trailingPhoneMatch) {
    const extractedName = trailingPhoneMatch[1].trim();
    const extractedPhone = trailingPhoneMatch[2].trim();
    return {
      customerName: (extractedName || cleanName).slice(0, FIELD_LIMITS.shopName),
      customerPhone: (cleanExplicit || extractedPhone).slice(0, FIELD_LIMITS.phone),
    };
  }
  return {
    customerName: cleanName.slice(0, FIELD_LIMITS.shopName),
    customerPhone: cleanExplicit.slice(0, FIELD_LIMITS.phone),
  };
}

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function parseIsoDateUtc(iso: string): number | null {
  const parts = String(iso || '')
    .trim()
    .split('-')
    .map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function calcDebtDays(
  dueDate: string,
  todayIso: string
): {
  overdueDays: number;
  remainingDays: number;
  isNotYetDue: boolean;
  isDueOrOverdue: boolean;
} {
  const todayUtc = parseIsoDateUtc(todayIso);
  const dueUtc = parseIsoDateUtc(dueDate);
  if (todayUtc === null || dueUtc === null) {
    return { overdueDays: 0, remainingDays: 0, isNotYetDue: false, isDueOrOverdue: false };
  }

  // Positive => dueDate has passed today (1 if 1 day past, 2 if 2 days past, ...)
  // Zero     => dueDate is today
  // Negative => dueDate is in the future (not yet due -> NT in مستحقة, abs in باقي)
  const diffDays = Math.round((todayUtc - dueUtc) / 86400000);
  if (diffDays < 0) {
    return {
      overdueDays: 0,
      remainingDays: Math.abs(diffDays),
      isNotYetDue: true,
      isDueOrOverdue: false,
    };
  }
  return {
    overdueDays: diffDays,
    remainingDays: 0,
    isNotYetDue: false,
    isDueOrOverdue: true,
  };
}

function toWhatsAppIntlPhone(rawPhone?: string): string {
  const digits = toLatinDigits(rawPhone || '').replace(/\D/g, '');
  if (digits.startsWith('00964')) return digits.slice(2);
  if (digits.startsWith('964')) return digits;
  if (digits.startsWith('07') && digits.length >= 10) return `964${digits.slice(1)}`;
  if (digits.startsWith('7') && digits.length >= 9) return `964${digits}`;
  if (digits.length >= 10) return digits;
  return '';
}

function buildWhatsAppUrl(
  debt: DebtRecord,
  days: { overdueDays: number; remainingDays: number; isNotYetDue: boolean },
  repPhone?: string
): string | null {
  const intlPhone = toWhatsAppIntlPhone(repPhone);
  if (!intlPhone) return null;

  const overdueLine = days.isNotYetDue
    ? `تاريخ السداد: ${debt.dueDate} (متبقي ${days.remainingDays} يوم - NT)`
    : days.overdueDays > 0
      ? `حالة السداد: مستحق ومتأخر (${days.overdueDays} يوم بعد تاريخ السداد ${debt.dueDate})`
      : `حالة السداد: مستحق اليوم (${debt.dueDate})`;

  const msg = [
    `السلام عليكم (${debt.repName || 'المندوب'})،`,
    `تفاصيل دين مطلوب متابعة تحصيله:`,
    `الزبون: ${debt.customerName}${debt.customerPhone ? ` (${debt.customerPhone})` : ''}`,
    debt.customerCode ? `كود الزبون: ${debt.customerCode}` : null,
    `المبلغ المستحق: ${formatIqd(debt.amount)}`,
    `تاريخ الفاتورة: ${debt.invoiceDate}`,
    overdueLine,
    `شكراً لتعاونكم.`,
  ]
    .filter(Boolean)
    .join('\n');

  return `https://wa.me/${intlPhone}?text=${encodeURIComponent(msg)}`;
}

function buildRepBulkWhatsAppUrl(
  repName: string,
  repPhone: string | undefined,
  debtsList: DebtRecord[],
  todayIso: string
): string | null {
  const intlPhone = toWhatsAppIntlPhone(repPhone);
  if (!intlPhone || debtsList.length === 0) return null;

  const totalAmount = debtsList.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const maxLines = 25;
  const shown = debtsList.slice(0, maxLines);
  const lines = shown.map((d, idx) => {
    const days = calcDebtDays(d.dueDate, todayIso);
    const statusText = days.isNotYetDue
      ? `باقي ${days.remainingDays} يوم (NT)`
      : days.overdueDays > 0
        ? `متأخر ${days.overdueDays} يوم`
        : 'مستحق اليوم';
    const phonePart = d.customerPhone ? ` - ${d.customerPhone}` : '';
    const codePart = d.customerCode ? ` [${d.customerCode}]` : '';
    return `${idx + 1}. ${d.customerName}${phonePart}${codePart}: ${formatIqd(d.amount)} (${statusText})`;
  });

  if (debtsList.length > maxLines) {
    lines.push(`... و${debtsList.length - maxLines} زبائن آخرين.`);
  }

  const msg = [
    `السلام عليكم (${repName})،`,
    `قائمة الديون المطلوب متابعتها (${debtsList.length} سجل · المجموع: ${formatIqd(totalAmount)}):`,
    ...lines,
    `يرجى المتابعة وتحصيل المبالغ، شكراً لكم.`,
  ].join('\n');

  return `https://wa.me/${intlPhone}?text=${encodeURIComponent(msg)}`;
}

export const DebtsView: React.FC<DebtsViewProps> = ({
  token,
  currentUser,
  governorates = [],
  users,
  debts,
  customers,
  invoices,
  payments,
  loading = false,
  onRefresh,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const isAdmin = currentUser.role === 'admin';
  const isSalesManager = currentUser.role === 'sales_manager';
  const isSupervisor = currentUser.role === 'supervisor';
  const isRep = currentUser.role === 'rep';
  const canImport = isAdmin || isSalesManager || currentUser.role === 'data_entry';

  const userGov = useMemo<Governorate | null>(() => {
    if (isAdmin) return null;
    return normalizeGovName(currentUser.assignedZone, governorates) || 'تكريت';
  }, [isAdmin, currentUser.assignedZone, governorates]);

  const [govFilter, setGovFilter] = useState<'ALL' | Governorate>(isAdmin ? 'ALL' : userGov || 'تكريت');
  const activeGov: 'ALL' | Governorate = isAdmin ? govFilter : userGov || 'تكريت';

  const [selectedRepKey, setSelectedRepKey] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Admin: Settle Modal state
  const [settleTarget, setSettleTarget] = useState<DebtRecord | null>(null);
  const [settleAmount, setSettleAmount] = useState<number>(0);
  const [settleMethod, setSettleMethod] = useState<ReceiptPaymentMethod>('نقدي');
  const [settleNotes, setSettleNotes] = useState('');
  const [settling, setSettling] = useState(false);

  // Admin: Open/Detail & Edit Modal state
  const [openDebt, setOpenDebt] = useState<DebtRecord | null>(null);
  const [editDueDate, setEditDueDate] = useState('');
  const [editAmount, setEditAmount] = useState<number>(0);
  const [editPhone, setEditPhone] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Admin: Manual Add Debt Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newGov, setNewGov] = useState<Governorate>('تكريت');
  const [newRepId, setNewRepId] = useState('');
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerCode, setNewCustomerCode] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [newAmount, setNewAmount] = useState<number>(0);
  const [newInvoiceDate, setNewInvoiceDate] = useState<string>(getTodayIso());
  const [newDueDate, setNewDueDate] = useState<string>(getTodayIso());
  const [newNotes, setNewNotes] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  // Excel Import Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importGov, setImportGov] = useState<Governorate>(userGov || 'تكريت');
  const [importTargetRepId, setImportTargetRepId] = useState<string>('');
  const [importReplaceMode, setImportReplaceMode] = useState<
    'matching_reps' | 'governorate' | 'append'
  >('matching_reps');
  const [excelRows, setExcelRows] = useState<ExcelDebtRow[]>([]);
  const [excelFileName, setExcelFileName] = useState('');
  const [excelParseError, setExcelParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const todayIso = useMemo(() => getTodayIso(), []);

  // Client-side defense-in-depth filtering matching server RBAC & AssignedZone isolation
  const roleScopedDebts = useMemo(() => {
    const supTeamRepIds = new Set(
      isSupervisor
        ? users
            .filter(
              (u) =>
                u.role === 'rep' &&
                u.supervisorId === currentUser.id &&
                Boolean(userGov) &&
                normalizeGovName(u.assignedZone, governorates) === userGov
            )
            .map((u) => u.id)
        : []
    );

    return debts.filter((d) => {
      if (d.status === 'paid' || d.amount <= 0) return false;
      const dGov = normalizeGovName(d.governorate, governorates);
      if (!isAdmin) {
        if (!userGov || dGov !== userGov) return false;
      } else if (activeGov !== 'ALL' && dGov !== activeGov) {
        return false;
      }

      if (isAdmin || isSalesManager || currentUser.role === 'data_entry') {
        return true;
      }
      if (isSupervisor) {
        return d.supervisorId === currentUser.id || (d.repId && supTeamRepIds.has(d.repId));
      }
      if (isRep) {
        if (d.repId) return d.repId === currentUser.id;
        return normalizeArabicText(d.repName) === normalizeArabicText(currentUser.displayName);
      }
      return false;
    });
  }, [
    debts,
    activeGov,
    isAdmin,
    isSalesManager,
    governorates,
    isSupervisor,
    isRep,
    currentUser.id,
    currentUser.displayName,
    currentUser.role,
    users,
    userGov,
  ]);

  const repByIdMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const repByCodeMap = useMemo(() => {
    const map = new Map<string, AppUser>();
    for (const u of users) {
      if (u.role !== 'rep') continue;
      const uGov = normalizeGovName(u.assignedZone, governorates);
      if (!uGov) continue;
      if (u.repCode) {
        const k = toLatinDigits(u.repCode).toLowerCase();
        map.set(`${uGov}::${k}`, u);
        const trimmed = k.replace(/^0+/, '');
        if (trimmed) map.set(`${uGov}::${trimmed}`, u);
      }
      if (u.username) {
        map.set(`${uGov}::${u.username.trim().toLowerCase()}`, u);
      }
    }
    return map;
  }, [users, governorates]);

  const customerByIdMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const customerByCodeMap = useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers) {
      if (!c.customerCode) continue;
      const cGov = normalizeGovName(c.zone, governorates);
      if (!cGov) continue;
      const k = toLatinDigits(c.customerCode).toLowerCase();
      map.set(`${cGov}::${k}`, c);
      const trimmed = k.replace(/^0+/, '');
      if (trimmed) map.set(`${cGov}::${trimmed}`, c);
    }
    return map;
  }, [customers, governorates]);

  const repNameByCodeFromCustomers = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) {
      if (!c.repCode) continue;
      const cGov = normalizeGovName(c.zone, governorates);
      if (!cGov) continue;
      const repFromId = c.repId ? repByIdMap.get(c.repId)?.displayName : undefined;
      const cleanName = (repFromId || c.repName || '').trim();
      if (!cleanName || /^\d+$/.test(cleanName)) continue;
      const k = toLatinDigits(c.repCode).toLowerCase();
      map.set(`${cGov}::${k}`, cleanName);
      const trimmed = k.replace(/^0+/, '');
      if (trimmed) map.set(`${cGov}::${trimmed}`, cleanName);
    }
    return map;
  }, [customers, repByIdMap, governorates]);

  const repByNormNameMap = useMemo(() => {
    const map = new Map<string, AppUser>();
    for (const u of users) {
      if (u.role !== 'rep') continue;
      const uGov = normalizeGovName(u.assignedZone, governorates);
      if (!uGov) continue;
      if (u.displayName) {
        map.set(`${uGov}::${normalizeArabicText(u.displayName)}`, u);
      }
    }
    return map;
  }, [users, governorates]);

  const resolveDebtRepUser = (d: DebtRecord): AppUser | undefined => {
    const dGov = normalizeGovName(d.governorate, governorates);
    if (!dGov) return undefined;

    if (d.repId) {
      const byId = repByIdMap.get(d.repId);
      if (byId && normalizeGovName(byId.assignedZone, governorates) === dGov) {
        return byId;
      }
    }

    const rawName = (d.repName || '').trim();
    const wrappedMatch = rawName.match(/^مندوب\s*\(([^)]+)\)$/);
    const codeCandidate = toLatinDigits(
      d.repCode || wrappedMatch?.[1] || (/^\d+$/.test(rawName) ? rawName : '')
    ).toLowerCase();
    const codeTrimmed = codeCandidate.replace(/^0+/, '');

    if (codeCandidate) {
      const byCode =
        repByCodeMap.get(`${dGov}::${codeCandidate}`) ||
        repByCodeMap.get(`${dGov}::${codeTrimmed}`);
      if (byCode) return byCode;
    }

    if (d.customerId) {
      const cById = customerByIdMap.get(d.customerId);
      if (cById && normalizeGovName(cById.zone, governorates) === dGov) {
        if (cById.repId) {
          const hit = repByIdMap.get(cById.repId);
          if (hit && normalizeGovName(hit.assignedZone, governorates) === dGov) return hit;
        }
        if (cById.repCode) {
          const ck = toLatinDigits(cById.repCode).toLowerCase();
          const hit =
            repByCodeMap.get(`${dGov}::${ck}`) ||
            repByCodeMap.get(`${dGov}::${ck.replace(/^0+/, '')}`);
          if (hit) return hit;
        }
        if (cById.repName) {
          const hit = repByNormNameMap.get(`${dGov}::${normalizeArabicText(cById.repName)}`);
          if (hit) return hit;
        }
      }
    }

    if (d.customerCode) {
      const ck = toLatinDigits(d.customerCode).toLowerCase();
      const cByCode =
        customerByCodeMap.get(`${dGov}::${ck}`) ||
        customerByCodeMap.get(`${dGov}::${ck.replace(/^0+/, '')}`);
      if (cByCode) {
        if (cByCode.repId) {
          const hit = repByIdMap.get(cByCode.repId);
          if (hit && normalizeGovName(hit.assignedZone, governorates) === dGov) return hit;
        }
        if (cByCode.repCode) {
          const rk = toLatinDigits(cByCode.repCode).toLowerCase();
          const hit =
            repByCodeMap.get(`${dGov}::${rk}`) ||
            repByCodeMap.get(`${dGov}::${rk.replace(/^0+/, '')}`);
          if (hit) return hit;
        }
        if (cByCode.repName) {
          const hit = repByNormNameMap.get(`${dGov}::${normalizeArabicText(cByCode.repName)}`);
          if (hit) return hit;
        }
      }
    }

    if (rawName && !/^\d+$/.test(rawName)) {
      const byName = repByNormNameMap.get(`${dGov}::${normalizeArabicText(rawName)}`);
      if (byName) return byName;
    }

    return undefined;
  };

  const resolveDebtRepDisplayName = (d: DebtRecord): string => {
    const matchedUser = resolveDebtRepUser(d);
    if (matchedUser?.displayName) return matchedUser.displayName;

    const dGov = normalizeGovName(d.governorate, governorates);
    const rawName = (d.repName || '').trim();
    const wrappedMatch = rawName.match(/^مندوب\s*\(([^)]+)\)$/);
    const isCodeOnly =
      !rawName ||
      rawName === 'مندوب غير محدد' ||
      rawName === 'غير محدد' ||
      Boolean(wrappedMatch) ||
      /^\d+$/.test(rawName);

    if (!isCodeOnly) {
      return rawName;
    }

    const codeCandidate = toLatinDigits(
      d.repCode || wrappedMatch?.[1] || (/^\d+$/.test(rawName) ? rawName : '')
    ).toLowerCase();
    const codeTrimmed = codeCandidate.replace(/^0+/, '');

    if (d.customerId && dGov) {
      const cById = customerByIdMap.get(d.customerId);
      if (
        cById &&
        normalizeGovName(cById.zone, governorates) === dGov &&
        cById.repName &&
        !/^\d+$/.test(cById.repName.trim())
      ) {
        return cById.repName.trim();
      }
    }

    if (d.customerCode && dGov) {
      const ck = toLatinDigits(d.customerCode).toLowerCase();
      const cByCode =
        customerByCodeMap.get(`${dGov}::${ck}`) ||
        customerByCodeMap.get(`${dGov}::${ck.replace(/^0+/, '')}`);
      if (cByCode?.repName && !/^\d+$/.test(cByCode.repName.trim())) {
        return cByCode.repName.trim();
      }
    }

    if (codeCandidate && dGov) {
      const fromCustRepCode =
        repNameByCodeFromCustomers.get(`${dGov}::${codeCandidate}`) ||
        repNameByCodeFromCustomers.get(`${dGov}::${codeTrimmed}`);
      if (fromCustRepCode) return fromCustRepCode;
    }

    return 'غير محدد';
  };

  // Rep summary chips (computed from roleScopedDebts)
  const repChips = useMemo(() => {
    const map = new Map<string, { key: string; repName: string; total: number; count: number }>();
    for (const d of roleScopedDebts) {
      const label = resolveDebtRepDisplayName(d);
      const key = d.repId || (label !== 'غير محدد' ? `name:${normalizeArabicText(label)}` : `code:${d.repCode || 'none'}`);
      const cur = map.get(key) || { key, repName: label, total: 0, count: 0 };
      cur.total += d.amount;
      cur.count += 1;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleScopedDebts, repByIdMap, repByCodeMap, customerByIdMap, customerByCodeMap, repNameByCodeFromCustomers]);

  const totalAllRepsAmount = useMemo(
    () => roleScopedDebts.reduce((sum, d) => sum + d.amount, 0),
    [roleScopedDebts]
  );

  const overdueCount = useMemo(
    () =>
      roleScopedDebts.filter((d) => calcDebtDays(d.dueDate, todayIso).overdueDays > 0).length,
    [roleScopedDebts, todayIso]
  );

  const filteredDebts = useMemo(() => {
    const q = toLatinDigits(debouncedSearch).trim().toLowerCase();
    return roleScopedDebts
      .filter((d) => {
        const repLabel = resolveDebtRepDisplayName(d);
        if (selectedRepKey !== 'ALL') {
          const dKey =
            d.repId ||
            (repLabel !== 'غير محدد'
              ? `name:${normalizeArabicText(repLabel)}`
              : `code:${d.repCode || 'none'}`);
          if (dKey !== selectedRepKey) return false;
        }
        if (!q) return true;
        return (
          d.customerName.toLowerCase().includes(q) ||
          (d.customerCode || '').toLowerCase().includes(q) ||
          (d.customerPhone || '').toLowerCase().includes(q) ||
          repLabel.toLowerCase().includes(q) ||
          d.invoiceDate.toLowerCase().includes(q) ||
          d.dueDate.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleScopedDebts, selectedRepKey, debouncedSearch, repByIdMap, repByCodeMap, customerByIdMap, customerByCodeMap, repNameByCodeFromCustomers]);

  const filteredTotalAmount = useMemo(
    () => filteredDebts.reduce((sum, d) => sum + d.amount, 0),
    [filteredDebts]
  );

  const {
    visibleItems: visibleDebts,
    hasMore: hasMoreDebts,
    showMore: showMoreDebts,
    showAll: showAllDebts,
    sentinelRef: debtsSentinelRef,
  } = useProgressiveRender(filteredDebts, {
    initialCount: 60,
    step: 60,
    resetKey: `${activeGov}|${selectedRepKey}|${debouncedSearch}`,
  });

  const repsForImportGov = useMemo(
    () =>
      users.filter(
        (u) => u.role === 'rep' && u.isActive && normalizeGovName(u.assignedZone, governorates) === importGov
      ),
    [users, importGov, governorates]
  );

  const repsForNewDebtGov = useMemo(
    () =>
      users.filter(
        (u) => u.role === 'rep' && u.isActive && normalizeGovName(u.assignedZone, governorates) === newGov
      ),
    [users, newGov, governorates]
  );

  const resolveDebtRepCode = (d: DebtRecord): string => {
    const rep = d.repId ? repByIdMap.get(d.repId) : undefined;
    return (rep?.repCode || d.repCode || d.repName || '').trim();
  };

  const handleExportExcel = () => {
    const grouped = new Map<
      string,
      { repCodeSort: string; items: DebtRecord[]; subtotal: number }
    >();

    for (const d of filteredDebts) {
      const repCodeVal = resolveDebtRepCode(d);
      const groupKey = repCodeVal || d.repId || d.repName || 'unassigned';
      const entry = grouped.get(groupKey) || {
        repCodeSort: repCodeVal || d.repName || 'zzz',
        items: [],
        subtotal: 0,
      };
      entry.items.push(d);
      entry.subtotal += Number(d.amount) || 0;
      grouped.set(groupKey, entry);
    }

    const sortedGroups = Array.from(grouped.values()).sort((a, b) =>
      a.repCodeSort.localeCompare(b.repCodeSort, 'en', { numeric: true })
    );

    const aoa: (string | number)[][] = [
      ['اسم الزبون', 'كود الزبون', 'المبلغ', 'كود المندوب', 'تاريخ الفاتورة', 'تاريخ السداد'],
    ];
    for (const grp of sortedGroups) {
      for (const d of grp.items) {
        const repCodeVal = resolveDebtRepCode(d);
        const displayCust = d.customerPhone
          ? `${d.customerName} - ${d.customerPhone}`
          : d.customerName;
        aoa.push([
          displayCust,
          d.customerCode || '',
          Number(d.amount) || 0,
          repCodeVal,
          d.invoiceDate,
          d.dueDate,
        ]);
      }
      aoa.push(['', '', grp.subtotal, '', '', '']);
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!views'] = [{ RTL: true }];
    ws['!cols'] = [
      { wch: 38 },
      { wch: 15 },
      { wch: 15 },
      { wch: 15 },
      { wch: 16 },
      { wch: 16 },
    ];
    for (let r = 1; r < aoa.length; r += 1) {
      const addr = XLSX.utils.encode_cell({ r, c: 2 });
      if (ws[addr] && typeof ws[addr].v === 'number') {
        ws[addr].z = '#,##0';
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الديون المستحقة');
    XLSX.writeFile(wb, `kallah-iraq-debts-${todayIso}.xlsx`);
  };

  const handleDownloadImportTemplate = () => {
    const aoa: (string | number)[][] = [
      ['اسم الزبون', 'كود الزبون', 'المبلغ', 'كود المندوب', 'تاريخ الفاتورة', 'تاريخ السداد'],
      ['ماركت الشلال - 07882157973', '30072885', 47606, '60041445', todayIso, todayIso],
      ['اسواق هلال العبدالله - 07703737643', '30043554', 98230, '60041445', todayIso, todayIso],
      ['ماركت باسم - 07748053257', '30059290', 500000, '60042244', todayIso, todayIso],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!views'] = [{ RTL: true }];
    ws['!cols'] = [
      { wch: 38 },
      { wch: 15 },
      { wch: 15 },
      { wch: 15 },
      { wch: 16 },
      { wch: 16 },
    ];
    for (let r = 1; r < aoa.length; r += 1) {
      const addr = XLSX.utils.encode_cell({ r, c: 2 });
      if (ws[addr] && typeof ws[addr].v === 'number') {
        ws[addr].z = '#,##0';
      }
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'نموذج الديون');
    XLSX.writeFile(wb, 'kallah-iraq-debts-template.xlsx');
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setExcelParseError(null);
    setExcelRows([]);
    setExcelFileName('');
    if (!file) return;

    if (file.size > 8 * 1024 * 1024) {
      setExcelParseError('حجم الملف كبير جداً. الحد الأقصى المسموح هو 8 ميجابايت.');
      return;
    }

    setExcelFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setExcelParseError('ملف Excel فارغ ولا يحتوي على أي ورقة عمل.');
        return;
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const parsed: ExcelDebtRow[] = [];
      for (const raw of rawRows) {
        const customerNameRaw = toLatinDigits(
          getCellValue(raw, [
            'اسم الزبون',
            'الزبون',
            'اسم المحل',
            'العميل',
            'Customer',
            'CustomerName',
            'ShopName',
          ])
        );

        const amount = parseExcelNumber(
          getCellValue(raw, ['المبلغ', 'الدين', 'الرصيد', 'المتبقي', 'Amount', 'Balance', 'Debt'])
        );
        // Skip empty / yellow rep-subtotal rows cleanly
        if (!customerNameRaw || amount <= 0) continue;

        const explicitPhone = toLatinDigits(
          getCellValue(raw, ['الهاتف', 'رقم الهاتف', 'رقم الزبون', 'الموبايل', 'Phone'])
        );
        const { customerName, customerPhone } = splitCustomerNameAndPhone(
          customerNameRaw,
          explicitPhone
        );

        const repName = toLatinDigits(
          getCellValue(raw, ['المندوب', 'اسم المندوب', 'Rep', 'RepName'])
        ).slice(0, FIELD_LIMITS.repName);

        const repCode = toLatinDigits(
          getCellValue(raw, ['كود المندوب', 'رمز المندوب', 'RepCode'])
        ).slice(0, FIELD_LIMITS.repCode);

        const customerCode = toLatinDigits(
          getCellValue(raw, ['كود الزبون', 'الكود', 'كود العميل', 'Code', 'CustomerCode'])
        ).slice(0, FIELD_LIMITS.customerCode);

        const govRaw = toLatinDigits(
          getCellValue(raw, ['المحافظة', 'المنطقة', 'الفرع', 'Governorate', 'Zone'])
        );

        const invoiceDate = parseExcelDateIso(
          getCellValue(raw, ['الفاتورة', 'تاريخ الفاتورة', 'InvoiceDate', 'Date']),
          todayIso
        );
        const dueDate = parseExcelDateIso(
          getCellValue(raw, ['السداد', 'تاريخ السداد', 'تاريخ الاستحقاق', 'DueDate']),
          invoiceDate
        );

        const notes = toLatinDigits(getCellValue(raw, ['ملاحظات', 'Notes'])).slice(
          0,
          FIELD_LIMITS.invoiceNotes
        );

        parsed.push({
          repName,
          repCode,
          governorate: govRaw || undefined,
          customerName,
          customerPhone,
          customerCode,
          amount,
          invoiceDate,
          dueDate,
          notes,
        });
      }

      if (parsed.length === 0) {
        setExcelParseError(
          'لم يتم العثور على صفوف ديون صالحة. تأكد من وجود عمود "اسم الزبون" و"المبلغ" بقيمة أكبر من صفر.'
        );
        return;
      }
      if (parsed.length > 5000) {
        setExcelParseError('الحد الأقصى في الرفعة الواحدة هو 5000 صف.');
        return;
      }
      setExcelRows(parsed);
    } catch {
      setExcelParseError('تعذر قراءة الملف. تأكد من أنه بصيغة Excel صالحة (.xlsx أو .xls أو .csv).');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (excelRows.length === 0) return;
    setImporting(true);
    setExcelParseError(null);
    setActionError(null);
    setSuccessNotice(null);

    try {
      const targetGov = isAdmin ? importGov : userGov || 'تكريت';
      const result = await api.importDebtsExcel(token, {
        governorate: targetGov,
        targetRepId: importTargetRepId || undefined,
        replaceMode: importReplaceMode,
        rows: excelRows,
      });
      await onRefresh();
      setImportModalOpen(false);
      setExcelRows([]);
      setExcelFileName('');
      const crossWarn =
        result.skippedCrossGov > 0
          ? ` (تم استبعاد ${result.skippedCrossGov} صف من محافظة أخرى)`
          : '';
      setSuccessNotice(
        `تم رفع ${formatNumber(result.created)} سجل دين لمحافظة ${getGovernorateLabel(
          result.governorate,
          governorates
        )} بنجاح.${crossWarn}`
      );
    } catch (err) {
      setExcelParseError(err instanceof Error ? err.message : 'تعذر استيراد ملف الديون.');
    } finally {
      setImporting(false);
    }
  };

  const handleOpenSettle = (d: DebtRecord) => {
    if (!isAdmin) return;
    setSettleTarget(d);
    setSettleAmount(d.amount);
    setSettleMethod('نقدي');
    setSettleNotes(`تسديد دين ${d.customerName}`);
    setActionError(null);
  };

  const handleSettleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !settleTarget || settleAmount <= 0) return;
    setSettling(true);
    setActionError(null);
    try {
      await api.settleDebt(token, settleTarget.id, {
        amount: settleAmount,
        method: settleMethod,
        notes: settleNotes,
      });
      await onRefresh();
      setSettleTarget(null);
      setSuccessNotice(`تم تسجيل تسديد مبلغ ${formatIqd(settleAmount)} بنجاح.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تسجيل التسديد.');
    } finally {
      setSettling(false);
    }
  };

  const handleOpenDetail = (d: DebtRecord) => {
    if (!isAdmin) return;
    setOpenDebt(d);
    setEditDueDate(d.dueDate);
    setEditAmount(d.amount);
    setEditPhone(d.customerPhone || '');
    setEditNotes(d.notes || '');
    setActionError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !openDebt) return;
    setSavingEdit(true);
    setActionError(null);
    try {
      await api.updateDebt(token, openDebt.id, {
        amount: editAmount,
        dueDate: editDueDate,
        customerPhone: editPhone,
        notes: editNotes,
      });
      await onRefresh();
      setOpenDebt(null);
      setSuccessNotice('تم تحديث بيانات الدين بنجاح.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تحديث بيانات الدين.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteDebt = async (debtId: string) => {
    if (!isAdmin) return;
    setDeletingId(debtId);
    setActionError(null);
    try {
      await api.deleteDebt(token, debtId);
      await onRefresh();
      setOpenDebt(null);
      setSuccessNotice('تم حذف سجل الدين.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حذف سجل الدين.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreateDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !newCustomerName.trim() || newAmount <= 0) return;
    setSavingNew(true);
    setActionError(null);
    try {
      const repObj = repsForNewDebtGov.find((r) => r.id === newRepId);
      await api.createDebt(token, {
        governorate: newGov,
        repId: repObj?.id,
        repName: repObj?.displayName || 'غير محدد',
        customerName: newCustomerName.trim(),
        customerCode: newCustomerCode.trim(),
        customerPhone: newCustomerPhone.trim(),
        amount: newAmount,
        invoiceDate: newInvoiceDate,
        dueDate: newDueDate,
        notes: newNotes.trim(),
      });
      await onRefresh();
      setAddModalOpen(false);
      setNewCustomerName('');
      setNewCustomerCode('');
      setNewCustomerPhone('');
      setNewAmount(0);
      setNewNotes('');
      setSuccessNotice('تمت إضافة سجل الدين بنجاح.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر إضافة الدين.');
    } finally {
      setSavingNew(false);
    }
  };

  const linkedCustomerStats = useMemo(() => {
    if (!openDebt) return null;
    const dGov = normalizeGovName(openDebt.governorate, governorates);
    const cust = openDebt.customerId
      ? customers.find(
          (c) => c.id === openDebt.customerId && normalizeGovName(c.zone, governorates) === dGov
        )
      : undefined;
    const custInvs = cust ? invoices.filter((i) => i.customerId === cust.id).slice(0, 5) : [];
    return { cust, custInvs };
  }, [openDebt, customers, invoices, governorates]);

  const effectiveImportGov = isAdmin ? importGov : userGov || 'تكريت';

  const importCrossGovWarningCount = useMemo(() => {
    if (excelRows.length === 0) return 0;
    const target = normalizeGovName(effectiveImportGov, governorates);
    let count = 0;
    for (const r of excelRows) {
      if (r.governorate) {
        const rg = normalizeGovName(r.governorate, governorates);
        if (rg && rg !== target) {
          count += 1;
          continue;
        }
      }
      const rk = toLatinDigits(r.repCode || '').toLowerCase();
      const rkTrim = rk.replace(/^0+/, '');
      if (rk) {
        const matchesInTarget =
          repByCodeMap.has(`${target}::${rk}`) || (rkTrim && repByCodeMap.has(`${target}::${rkTrim}`));
        if (!matchesInTarget) {
          const belongsToOtherGov = users.some((u) => {
            if (u.role !== 'rep') return false;
            const uGov = normalizeGovName(u.assignedZone, governorates);
            if (!uGov || uGov === target) return false;
            const uCode = toLatinDigits(u.repCode || '').toLowerCase();
            const uUser = toLatinDigits(u.username || '').toLowerCase();
            return (
              uCode === rk ||
              uUser === rk ||
              (rkTrim.length > 0 && uCode.replace(/^0+/, '') === rkTrim)
            );
          });
          if (belongsToOtherGov) {
            count += 1;
          }
        }
      }
    }
    return count;
  }, [excelRows, effectiveImportGov, governorates, repByCodeMap, users]);

  if (loading && debts.length === 0) {
    return <TableViewSkeleton rows={8} cols={isAdmin ? 9 : 8} />;
  }

  return (
    <div className="space-y-4">
      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{successNotice}</span>
          <button type="button" onClick={() => setSuccessNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Card Matching Screenshot */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 space-y-4">
        {/* Header Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
              الديون المستحقة
            </h2>

            {overdueCount > 0 && (
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-bold">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>تنبيه الديون المتأخرة</span>
                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white font-mono text-[11px] leading-none tabular-nums">
                  {formatNumber(overdueCount)}
                </span>
              </div>
            )}

            {!isAdmin && userGov && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold">
                {getGovernorateLabel(userGov, governorates)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <select
                value={govFilter}
                onChange={(e) => {
                  setGovFilter(e.target.value as 'ALL' | Governorate);
                  setSelectedRepKey('ALL');
                }}
                className="px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="ALL">كل المحافظات</option>
                {govNames.map((g) => (
                  <option key={g} value={g}>
                    {getGovernorateLabel(g, governorates)}
                  </option>
                ))}
              </select>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setNewGov(activeGov === 'ALL' ? 'تكريت' : activeGov);
                  setNewRepId('');
                  setAddModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة دين</span>
              </button>
            )}

            {isAdmin && selectedRepKey !== 'ALL' && filteredDebts.length > 0 && (() => {
              const firstDebt = filteredDebts[0];
              const targetRepUser = resolveDebtRepUser(firstDebt);
              const repLabel = resolveDebtRepDisplayName(firstDebt);
              const bulkUrl = buildRepBulkWhatsAppUrl(
                repLabel,
                targetRepUser?.phone,
                filteredDebts,
                todayIso
              );
              return bulkUrl ? (
                <a
                  href={bulkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>إرسال الديون للمندوب</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setActionError(
                      `لم يتم تسجيل رقم هاتف للمندوب "${repLabel}" بعد. يرجى إضافة رقم هاتفه من صفحة إدارة المستخدمين لإرسال الديون عبر واتساب.`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-600/80 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>إرسال الديون للمندوب</span>
                </button>
              );
            })()}

            {!isRep && (
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredDebts.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير Excel</span>
              </button>
            )}

            {canImport && (
              <button
                type="button"
                onClick={() => {
                  setImportGov(
                    isAdmin ? (activeGov === 'ALL' ? 'تكريت' : activeGov) : userGov || 'تكريت'
                  );
                  setImportTargetRepId('');
                  setExcelRows([]);
                  setExcelFileName('');
                  setExcelParseError(null);
                  setImportModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>استيراد</span>
              </button>
            )}
          </div>
        </div>

        {/* Rep Summary Filter Chips */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedRepKey('ALL')}
            className={`px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer flex flex-col items-center min-w-[96px] ${
              selectedRepKey === 'ALL'
                ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            <span className="font-bold">الكل</span>
            <span
              dir="ltr"
              className={`font-mono text-[11px] tabular-nums ${
                selectedRepKey === 'ALL'
                  ? 'text-emerald-50'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatIqd(totalAllRepsAmount)}
            </span>
          </button>

          {repChips.map((chip) => {
            const active = selectedRepKey === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => setSelectedRepKey(chip.key)}
                className={`px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer flex flex-col items-center min-w-[96px] ${
                  active
                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <span className="font-bold truncate max-w-[140px]">{chip.repName}</span>
                <span
                  dir="ltr"
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-emerald-50' : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {formatIqd(chip.total)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search Box */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث (اسم، كود، مندوب، أو تاريخ)..."
            className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        {/* Main Debts Table */}
        {filteredDebts.length === 0 ? (
          <div className="p-10 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              لا توجد ديون مستحقة مطابقة للصلاحيات أو معايير البحث الحالية.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-right border-collapse text-[11px] sm:text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                  <th className="py-2 px-1.5 font-bold whitespace-nowrap">المندوب</th>
                  <th className="py-2 px-1.5 font-bold">الزبون</th>
                  <th className="py-2 px-1 font-bold text-center whitespace-nowrap">الكود</th>
                  <th className="py-2 px-1.5 font-bold text-center whitespace-nowrap">المبلغ</th>
                  <th className="py-2 px-1 font-bold text-center whitespace-nowrap">الفاتورة</th>
                  <th className="py-2 px-1 font-bold text-center whitespace-nowrap">السداد</th>
                  <th className="py-2 px-1 font-bold text-center whitespace-nowrap">مستحقة</th>
                  <th className="py-2 px-1 font-bold text-center whitespace-nowrap">باقي</th>
                  {isAdmin && (
                    <th className="py-2 px-1.5 font-bold text-center whitespace-nowrap">إجراءات</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleDebts.map((d) => {
                  const days = calcDebtDays(d.dueDate, todayIso);
                  const repUser = resolveDebtRepUser(d);
                  const repDisplayName = resolveDebtRepDisplayName(d);
                  const whatsappUrl = buildWhatsAppUrl(
                    { ...d, repName: repDisplayName },
                    days,
                    repUser?.phone
                  );
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-1.5 font-semibold text-slate-700 dark:text-slate-200 leading-tight max-w-[92px]">
                        <div className="truncate" title={repDisplayName}>
                          {repDisplayName}
                        </div>
                        {isAdmin && activeGov === 'ALL' && (
                          <div className="text-[9px] font-medium text-teal-700 dark:text-teal-400 truncate mt-0.5">
                            {getGovernorateLabel(d.governorate, governorates)}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-1.5 max-w-[175px]">
                        <div className="flex flex-wrap items-center gap-1 leading-tight">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {d.customerName}
                          </span>
                          {days.isDueOrOverdue && (
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[9px] font-bold leading-none shrink-0">
                              مستحق
                            </span>
                          )}
                        </div>
                        {d.customerPhone && (
                          <div
                            dir="ltr"
                            className="font-mono text-[10px] text-slate-500 dark:text-slate-400 text-right mt-0.5 tabular-nums"
                          >
                            {d.customerPhone}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-1 text-center whitespace-nowrap">
                        {d.customerCode ? (
                          <span
                            dir="ltr"
                            className="inline-block px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200 tabular-nums"
                          >
                            {d.customerCode}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-1.5 text-center whitespace-nowrap">
                        <span
                          dir="ltr"
                          className="inline-block font-mono font-bold text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums"
                        >
                          {formatIqd(d.amount)}
                        </span>
                      </td>
                      <td className="py-2 px-1 text-center whitespace-nowrap">
                        <span
                          dir="ltr"
                          className="inline-block font-mono text-[10px] text-slate-600 dark:text-slate-300 tabular-nums"
                        >
                          {d.invoiceDate}
                        </span>
                      </td>
                      <td className="py-2 px-1 text-center whitespace-nowrap">
                        <span
                          dir="ltr"
                          className="inline-block font-mono text-[10px] text-slate-700 dark:text-slate-200 tabular-nums"
                        >
                          {d.dueDate}
                        </span>
                      </td>
                      <td className="py-2 px-0.5 text-center whitespace-nowrap">
                        {days.isNotYetDue ? (
                          <span
                            dir="ltr"
                            className="inline-flex items-center justify-center min-w-[24px] px-1 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono font-bold text-[10px]"
                          >
                            NT
                          </span>
                        ) : (
                          <span
                            dir="ltr"
                            className="inline-flex items-center justify-center min-w-[22px] px-1 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-mono font-bold text-[10px] tabular-nums"
                          >
                            {formatNumber(days.overdueDays)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-0.5 text-center whitespace-nowrap">
                        {days.remainingDays > 0 ? (
                          <span
                            dir="ltr"
                            className="inline-flex items-center justify-center min-w-[22px] px-1 py-0.5 rounded border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-mono font-bold text-[10px] tabular-nums"
                          >
                            {formatNumber(days.remainingDays)}
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] text-slate-400">0</span>
                        )}
                      </td>

                      {/* Admin-Only Action Buttons: WhatsApp (to Rep), Open, Settle */}
                      {isAdmin && (
                        <td className="py-2 px-1 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            {whatsappUrl ? (
                              <a
                                href={whatsappUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`إرسال الدين إلى المندوب (${repDisplayName})`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold transition-colors"
                              >
                                <MessageCircle className="w-2.5 h-2.5" />
                                <span>واتساب</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setActionError(
                                    `لم يتم تسجيل رقم هاتف للمندوب "${repDisplayName}" بعد. يرجى إضافة رقم هاتفه من صفحة إدارة المستخدمين لإرسال الديون عبر واتساب.`
                                  )
                                }
                                title="يرجى تسجيل رقم هاتف المندوب في إدارة المستخدمين"
                                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded bg-emerald-600/75 hover:bg-emerald-700 text-white text-[10px] font-bold transition-colors cursor-pointer"
                              >
                                <MessageCircle className="w-2.5 h-2.5" />
                                <span>واتساب</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(d)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold transition-colors cursor-pointer"
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                              <span>فتح</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenSettle(d)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold transition-colors cursor-pointer"
                            >
                              <Banknote className="w-2.5 h-2.5" />
                              <span>تسديد</span>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-emerald-50/70 dark:bg-emerald-950/30 border-t-2 border-emerald-200 dark:border-emerald-900 font-bold text-slate-900 dark:text-slate-100">
                  <td colSpan={3} className="py-2 px-2">
                    مجموع المبالغ ({formatNumber(filteredDebts.length)})
                  </td>
                  <td className="py-2 px-1.5 text-center whitespace-nowrap">
                    <span
                      dir="ltr"
                      className="inline-block font-mono text-xs font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums"
                    >
                      {formatIqd(filteredTotalAmount)}
                    </span>
                  </td>
                  <td colSpan={isAdmin ? 5 : 4} />
                </tr>
              </tfoot>
            </table>
            {hasMoreDebts && (
              <div
                ref={debtsSentinelRef}
                className="flex flex-wrap items-center justify-center gap-2 p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
              >
                <button
                  type="button"
                  onClick={showMoreDebts}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  عرض المزيد ({formatNumber(visibleDebts.length)} / {formatNumber(filteredDebts.length)})
                </button>
                <button
                  type="button"
                  onClick={showAllDebts}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  عرض الكل
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Excel Import Modal (Governorate & Rep Scoped) */}
      {importModalOpen && canImport && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setImportModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleImportSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  استيراد الديون من ملف Excel
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 text-xs text-teal-800 dark:text-teal-200 font-semibold">
              سيتم رفع الديون حصرياً لمحافظة ({getGovernorateLabel(effectiveImportGov, governorates)}) ولن تُعرض هذه الديون لأي محافظة أخرى.
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة المستهدفة
                </label>
                {isAdmin ? (
                  <select
                    value={importGov}
                    onChange={(e) => {
                      setImportGov(e.target.value as Governorate);
                      setImportTargetRepId('');
                    }}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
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
                    value={getGovernorateLabel(userGov || 'تكريت', governorates)}
                    className="w-full px-3 py-2 text-sm bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg cursor-not-allowed"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المندوب (اختياري)
                </label>
                <select
                  value={importTargetRepId}
                  onChange={(e) => setImportTargetRepId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="">تلقائي من عمود المندوب بالملف</option>
                  {repsForImportGov.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.displayName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                آلية التحديث عند الرفع
              </label>
              <select
                value={importReplaceMode}
                onChange={(e) =>
                  setImportReplaceMode(
                    e.target.value as 'matching_reps' | 'governorate' | 'append'
                  )
                }
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="matching_reps">
                  استبدال ديون المندوب المحدد / المندوبين بالملف فقط (يوصى به)
                </option>
                <option value="governorate">استبدال كافة ديون المحافظة المحددة فقط</option>
                <option value="append">إضافة فوق الديون الحالية دون حذف</option>
              </select>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  ملف Excel (.xlsx / .xls / .csv)
                </span>
                <button
                  type="button"
                  onClick={handleDownloadImportTemplate}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>تحميل نموذج</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                ترتيب الأعمدة في الملف:{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  اسم الزبون · كود الزبون · المبلغ · كود المندوب · تاريخ الفاتورة · تاريخ السداد
                </strong>{' '}
                (مع استخراج رقم الهاتف تلقائياً وتجاهل صفوف المجموع).
              </p>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleExcelFileChange}
                className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-700 file:text-white hover:file:bg-teal-800 cursor-pointer"
              />
              {excelFileName && excelRows.length > 0 && (
                <div className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                  تمت قراءة {formatNumber(excelRows.length)} سجل دين جاهز للرفع ({excelFileName})
                </div>
              )}
              {importCrossGovWarningCount > 0 && (
                <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 font-semibold">
                  تنبيه عزل المحافظات: يوجد {formatNumber(importCrossGovWarningCount)} صف تابع لمحافظة أخرى (سيتم استبعاده تلقائياً عند الرفع).
                </div>
              )}
              {excelParseError && (
                <div className="text-xs text-red-600 dark:text-red-400 font-semibold">
                  {excelParseError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={importing || excelRows.length === 0}
                className="px-4 py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {importing ? 'جاري الرفع...' : 'تأكيد الاستيراد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin-Only: Settle Debt Modal */}
      {settleTarget && isAdmin && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSettleTarget(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSettleSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                تسديد دين — {settleTarget.customerName}
              </h3>
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">المندوب:</span>
                <span className="font-bold">{resolveDebtRepDisplayName(settleTarget)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">المبلغ المتبقي:</span>
                <span dir="ltr" className="font-mono font-bold text-rose-600">
                  {formatIqd(settleTarget.amount)}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المبلغ المقبوض (د.ع)
              </label>
              <input
                type="number"
                required
                min={1}
                max={settleTarget.amount}
                dir="ltr"
                value={settleAmount}
                onChange={(e) => setSettleAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                طريقة التحصيل
              </label>
              <select
                value={settleMethod}
                onChange={(e) => setSettleMethod(e.target.value as ReceiptPaymentMethod)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                {PAYMENT_METHODS_RECEIPT.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                ملاحظات السند
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.paymentNotes}
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={settling}
                className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg cursor-pointer disabled:opacity-60"
              >
                {settling ? 'جاري التسديد...' : 'تأكيد التسديد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin-Only: Open / Edit Debt Details Modal */}
      {openDebt && isAdmin && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpenDebt(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEdit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  تفاصيل الدين — {openDebt.customerName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {getGovernorateLabel(openDebt.governorate, governorates)} · المندوب:{' '}
                  {resolveDebtRepDisplayName(openDebt)}
                  {openDebt.customerCode ? ` · كود: ${openDebt.customerCode}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpenDebt(null)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                <div className="text-slate-500">المبلغ الأصلي</div>
                <div dir="ltr" className="font-mono font-bold text-sm mt-0.5">
                  {formatIqd(openDebt.originalAmount || openDebt.amount)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                <div className="text-slate-500">المبلغ المسدد</div>
                <div dir="ltr" className="font-mono font-bold text-sm text-emerald-700 mt-0.5">
                  {formatIqd(openDebt.paidAmount || 0)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المبلغ المستحق الحالي (د.ع)
                </label>
                <input
                  type="number"
                  min={0}
                  dir="ltr"
                  value={editAmount}
                  onChange={(e) => setEditAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  تاريخ السداد
                </label>
                <input
                  type="date"
                  lang="en"
                  dir="ltr"
                  value={editDueDate}
                  onChange={(e) => setEditDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                رقم الهاتف
              </label>
              <input
                type="text"
                dir="ltr"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                ملاحظات
              </label>
              <input
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            {linkedCustomerStats && linkedCustomerStats.custInvs.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  آخر فواتير الزبون المرتبطة
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
                  {linkedCustomerStats.custInvs.map((inv) => (
                    <div key={inv.id} className="p-2 flex justify-between">
                      <span className="font-mono font-semibold">{inv.invoiceNumber}</span>
                      <span dir="ltr" className="font-mono text-slate-500">
                        {formatDateTime(inv.createdAt)}
                      </span>
                      <span dir="ltr" className="font-mono font-bold">
                        {formatIqd(inv.totalAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={deletingId === openDebt.id}
                onClick={() => handleDeleteDebt(openDebt.id)}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingId === openDebt.id ? 'جاري الحذف...' : 'حذف الدين'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = openDebt;
                    setOpenDebt(null);
                    handleOpenSettle(target);
                  }}
                  className="px-3.5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg cursor-pointer"
                >
                  تسديد
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {savingEdit ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Admin-Only: Add Single Debt Modal */}
      {addModalOpen && isAdmin && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAddModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateDebt}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-3.5 max-h-[92dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                إضافة سجل دين جديد
              </h3>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة
                </label>
                <select
                  value={newGov}
                  onChange={(e) => {
                    setNewGov(e.target.value as Governorate);
                    setNewRepId('');
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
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
                  value={newRepId}
                  onChange={(e) => setNewRepId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="">اختر المندوب</option>
                  {repsForNewDebtGov.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.displayName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                اسم الزبون / المحل
              </label>
              <input
                type="text"
                required
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  الكود
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={newCustomerCode}
                  onChange={(e) => setNewCustomerCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  الهاتف
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={newCustomerPhone}
                  onChange={(e) => setNewCustomerPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المبلغ (د.ع)
              </label>
              <input
                type="number"
                required
                min={1}
                dir="ltr"
                value={newAmount}
                onChange={(e) => setNewAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  تاريخ الفاتورة
                </label>
                <input
                  type="date"
                  lang="en"
                  dir="ltr"
                  value={newInvoiceDate}
                  onChange={(e) => setNewInvoiceDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  تاريخ السداد
                </label>
                <input
                  type="date"
                  lang="en"
                  dir="ltr"
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                ملاحظات
              </label>
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingNew}
                className="px-4 py-2 text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer disabled:opacity-60"
              >
                {savingNew ? 'جاري الحفظ...' : 'إضافة الدين'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
