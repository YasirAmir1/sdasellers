import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Calendar,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  MapPin,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { getCustomerRemainingDebt } from '../lib/customerDebt';
import { downloadCsv, formatDateTime, formatIqd, formatNumber } from '../lib/format';
import { api } from '../services/apiClient';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import {
  AppUser,
  Customer,
  DebtRecord,
  ExcelCustomerRow,
  FIELD_LIMITS,
  Governorate,
  GovernorateConfig,
  Invoice,
  NavSection,
  Payment,
  UserRole,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { TableViewSkeleton } from './Skeleton';

interface CustomersViewProps {
  token: string;
  isAdmin: boolean;
  userRole: UserRole;
  currentUserName?: string;
  currentUserRepCode?: string;
  userGovernorate?: string;
  governorates?: GovernorateConfig[];
  customers: Customer[];
  debts?: DebtRecord[];
  invoices: Invoice[];
  payments: Payment[];
  users?: AppUser[];
  loading?: boolean;
  onStartPosForCustomer?: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNavigate?: (section: NavSection) => void;
}

const ROUTE_DAYS = [
  'السبت',
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
] as const;



function normalizeRouteDay(val?: string): string {
  const s = (val || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  if (s === 'الاحد' || s === 'الأحد' || s === 'احد') return 'الأحد';
  if (s === 'الاثنين' || s === 'الإثنين' || s === 'اثنين') return 'الاثنين';
  if (s === 'الاربعاء' || s === 'الأربعاء' || s === 'اربعاء') return 'الأربعاء';
  if (s === 'السبت' || s === 'سبت') return 'السبت';
  if (s === 'الثلاثاء' || s === 'ثلاثاء') return 'الثلاثاء';
  if (s === 'الخميس' || s === 'خميس') return 'الخميس';
  if (s === 'الجمعة' || s === 'جمعة') return 'الجمعة';
  return s;
}

function normalizeCustomerType(val?: string): string {
  const s = (val || '').trim();
  if (!s) return 'مفرد';
  if (s.includes('جملة') || s.toLowerCase() === 'wholesale') return 'جملة';
  if (s.includes('مفرد') || s.toLowerCase() === 'retail') return 'مفرد';
  return s;
}

function getCellValue(row: Record<string, unknown>, keys: string[]): unknown {
  const normalizedEntries = Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v] as const);
  for (const key of keys) {
    const target = key.trim().toLowerCase();
    const match = normalizedEntries.find(([k]) => k === target);
    if (match && match[1] !== undefined && match[1] !== null && String(match[1]).trim() !== '') {
      return match[1];
    }
  }
  return undefined;
}

function buildMapHref(location?: string): string | null {
  const s = (location || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(s)) {
    return `https://www.google.com/maps?q=${encodeURIComponent(s.replace(/\s+/g, ''))}`;
  }
  return null;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  token,
  isAdmin,
  userRole,
  currentUserName,
  currentUserRepCode,
  userGovernorate,
  governorates = [],
  customers,
  debts = [],
  invoices,
  payments,
  users = [],
  loading = false,
  onStartPosForCustomer,
  onRefresh,
  onNavigate,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const scopedGov = !isAdmin ? normalizeGovName(userGovernorate, governorates) : '';
  const isScopedGov = scopedGov !== '';
  const defaultZone: Governorate = (scopedGov || 'تكريت') as Governorate;
  const canImportCustomers =
    isAdmin || userRole === 'data_entry' || userRole === 'sales_manager';
  const isRepUser = userRole === 'rep';

  const [govFilter, setGovFilter] = useState<string>(isScopedGov ? scopedGov : 'الكل');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [typeFilter, setTypeFilter] = useState<string>('الكل');
  const [routeFilter, setRouteFilter] = useState<string>('الكل');
  const [repFilter, setRepFilter] = useState<string>('الكل');
  const [visibleLimit, setVisibleLimit] = useState<number>(100);

  // Add / Edit Customer modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [customerCode, setCustomerCode] = useState('');
  const [shopName, setShopName] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [zone, setZone] = useState<string>(defaultZone);
  const [addressNote, setAddressNote] = useState('');
  const [location, setLocation] = useState('');
  const [routeDay, setRouteDay] = useState<string>('السبت');
  const [customerType, setCustomerType] = useState<string>('مفرد');
  const [repName, setRepName] = useState('');
  const [repCode, setRepCode] = useState('');
  const [creditLimit, setCreditLimit] = useState<number>(2000000);
  const [saving, setSaving] = useState(false);

  // Excel import modal
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [excelGov, setExcelGov] = useState<Governorate>(defaultZone);
  const [excelFileName, setExcelFileName] = useState('');
  const [excelRows, setExcelRows] = useState<ExcelCustomerRow[]>([]);
  const [excelParseError, setExcelParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [ledgerCustomer, setLedgerCustomer] = useState<Customer | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [locationInput, setLocationInput] = useState('');
  const [showNoteEditor, setShowNoteEditor] = useState(false);
  const [showLocationEditor, setShowLocationEditor] = useState(false);
  const [updatingInfo, setUpdatingInfo] = useState(false);

  useEffect(() => {
    if (ledgerCustomer) {
      setNoteInput(ledgerCustomer.addressNote || '');
      setLocationInput(ledgerCustomer.location || '');
      setShowNoteEditor(false);
      setShowLocationEditor(false);
    }
  }, [ledgerCustomer]);

  const openLedgerModal = (c: Customer) => {
    setLedgerCustomer(c);
  };

  const debtByCustomerId = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of customers) {
      map.set(c.id, getCustomerRemainingDebt(c, debts, governorates));
    }
    return map;
  }, [customers, debts, governorates]);

  const handleCreateInvoice = (c: Customer) => {
    const custDebt = debtByCustomerId.get(c.id) ?? Math.max(0, Number(c.balance) || 0);
    if (custDebt > 0) {
      setActionError(
        `لا يمكن إنشاء فاتورة للزبون "${c.shopName}" لوجود دين متبقي (${formatIqd(custDebt)}) لحين سداد الدين الخاص به.`
      );
      return;
    }
    setLedgerCustomer(null);
    if (onStartPosForCustomer) {
      onStartPosForCustomer(c.id);
      return;
    }
    localStorage.setItem('pos_selected_customer_id', c.id);
    if (onNavigate) {
      onNavigate('pos');
    }
  };

  const handleSaveCustomerNote = async (c: Customer) => {
    setUpdatingInfo(true);
    setActionError(null);
    try {
      await api.saveCustomer(token, {
        id: c.id,
        customerCode: c.customerCode,
        shopName: c.shopName,
        name: c.name,
        phone: c.phone,
        zone: c.zone,
        addressNote: noteInput.trim(),
        location: c.location,
        routeDay: c.routeDay,
        customerType: c.customerType,
        repName: c.repName,
        repCode: c.repCode,
        creditLimit: c.creditLimit,
      });
      await onRefresh();
      setLedgerCustomer({ ...c, addressNote: noteInput.trim() });
      setShowNoteEditor(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حفظ الملاحظة');
    } finally {
      setUpdatingInfo(false);
    }
  };

  const handleSaveCustomerLocation = async (c: Customer) => {
    setUpdatingInfo(true);
    setActionError(null);
    try {
      await api.saveCustomer(token, {
        id: c.id,
        customerCode: c.customerCode,
        shopName: c.shopName,
        name: c.name,
        phone: c.phone,
        zone: c.zone,
        addressNote: c.addressNote,
        location: locationInput.trim(),
        routeDay: c.routeDay,
        customerType: c.customerType,
        repName: c.repName,
        repCode: c.repCode,
        creditLimit: c.creditLimit,
      });
      await onRefresh();
      setLedgerCustomer({ ...c, location: locationInput.trim() });
      setShowLocationEditor(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حفظ موقع المحل');
    } finally {
      setUpdatingInfo(false);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Base pool scoped by governorate
  const customersInGov = useMemo(() => {
    return customers.filter((c) => {
      if (isScopedGov) return normalizeGovName(c.zone, governorates) === scopedGov;
      if (govFilter !== 'الكل') return normalizeGovName(c.zone, governorates) === govFilter;
      return true;
    });
  }, [customers, isScopedGov, scopedGov, govFilter, governorates]);

  // Dynamic counts for filter pills (matching screenshot style)
  const typeCounts = useMemo(() => {
    let retail = 0;
    let wholesale = 0;
    for (const c of customersInGov) {
      const t = normalizeCustomerType(c.customerType);
      if (t === 'جملة') wholesale += 1;
      else retail += 1;
    }
    return { total: customersInGov.length, retail, wholesale };
  }, [customersInGov]);

  const routeOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of ROUTE_DAYS) counts.set(d, 0);
    for (const c of customersInGov) {
      const day = normalizeRouteDay(c.routeDay);
      if (!day) continue;
      counts.set(day, (counts.get(day) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([day, count]) => ({ day, count }));
  }, [customersInGov]);

  const repOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of customersInGov) {
      const r = (c.repName || '').trim();
      if (!r) continue;
      counts.set(r, (counts.get(r) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'ar'))
      .map(([rep, count]) => ({ rep, count }));
  }, [customersInGov]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return customersInGov.filter((c) => {
      if (typeFilter !== 'الكل' && normalizeCustomerType(c.customerType) !== typeFilter) {
        return false;
      }
      if (routeFilter !== 'الكل' && normalizeRouteDay(c.routeDay) !== routeFilter) {
        return false;
      }
      if (repFilter !== 'الكل' && (c.repName || '').trim() !== repFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (c.customerCode || '').toLowerCase().includes(q) ||
        c.shopName.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.addressNote || '').toLowerCase().includes(q) ||
        (c.location || '').toLowerCase().includes(q) ||
        normalizeRouteDay(c.routeDay).toLowerCase().includes(q) ||
        (c.repName || '').toLowerCase().includes(q) ||
        (c.repCode || '').toLowerCase().includes(q)
      );
    });
  }, [customersInGov, debouncedSearch, typeFilter, routeFilter, repFilter]);

  const visibleCustomers = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);

  // Group visible rows by routeDay for clean day header sections
  const groupedVisible = useMemo(() => {
    const groups: { routeLabel: string; items: Customer[] }[] = [];
    const indexByDay = new Map<string, number>();
    for (const c of visibleCustomers) {
      const day = normalizeRouteDay(c.routeDay) || 'مسار غير محدد';
      const idx = indexByDay.get(day);
      if (idx === undefined) {
        indexByDay.set(day, groups.length);
        groups.push({ routeLabel: day, items: [c] });
      } else {
        groups[idx].items.push(c);
      }
    }
    return groups;
  }, [visibleCustomers]);

  const openAdd = () => {
    setEditing(null);
    setCustomerCode('');
    setShopName('');
    setName('');
    setPhone('');
    setZone(isScopedGov ? scopedGov : govFilter !== 'الكل' ? govFilter : 'تكريت');
    setAddressNote('');
    setLocation('');
    setRouteDay('السبت');
    setCustomerType('مفرد');
    setRepName(isRepUser ? currentUserName || '' : '');
    setRepCode(isRepUser ? currentUserRepCode || '' : '');
    setCreditLimit(2000000);
    setFormOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setCustomerCode(c.customerCode || '');
    setShopName(c.shopName);
    setName(c.name);
    setPhone(c.phone);
    setZone(c.zone);
    setAddressNote(c.addressNote || '');
    setLocation(c.location || '');
    setRouteDay(normalizeRouteDay(c.routeDay) || 'السبت');
    setCustomerType(normalizeCustomerType(c.customerType));
    setRepName(c.repName || '');
    setRepCode(c.repCode || '');
    setCreditLimit(c.creditLimit);
    setFormOpen(true);
  };

  const openExcelModal = () => {
    setExcelGov(
      (isScopedGov ? scopedGov : govFilter !== 'الكل' ? govFilter : 'تكريت') as Governorate
    );
    setExcelFileName('');
    setExcelRows([]);
    setExcelParseError(null);
    setExcelModalOpen(true);
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        'كود الزبون': '30039006',
        'اسم الزبون': 'اسواق الحجي',
        'رقم الزبون': '07705688889',
        'العنوان': 'تكريت القادسية شارع الكراج',
        'موقع المحل': '34.6112, 43.6791',
        'المسار': 'الاثنين',
        'نوع الزبون': 'مفرد',
        'اسم المندوب': 'خلدون جمال',
        'كود المندوب': 'REP-01',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الزبائن');
    XLSX.writeFile(wb, 'kallah-iraq-customers-template.xlsx');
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

      const parsed: ExcelCustomerRow[] = [];
      for (const raw of rawRows) {
        const rawCustomerName = String(
          getCellValue(raw, ['اسم الزبون', 'اسم المحل', 'الزبون', 'العميل', 'الاسم', 'Name', 'ShopName']) ??
            ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.shopName);
        if (!rawCustomerName) continue;

        const codeVal = String(
          getCellValue(raw, ['كود الزبون', 'كود العميل', 'رمز الزبون', 'الكود', 'Code', 'CustomerCode']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.customerCode);

        const phoneVal = String(
          getCellValue(raw, ['رقم الزبون', 'رقم الهاتف', 'الهاتف', 'الموبايل', 'الرقم', 'Phone']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.phone);

        const addressVal = String(
          getCellValue(raw, ['العنوان', 'عنوان المحل', 'نقطة دالة', 'Address']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.addressNote);

        const locationVal = String(
          getCellValue(raw, ['موقع المحل', 'الموقع', 'الخريطة', 'Location', 'GPS']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.location);

        const routeVal = normalizeRouteDay(
          String(getCellValue(raw, ['المسار', 'اليوم', 'اليوم / المسار', 'خط السير', 'Route']) ?? '')
        ).slice(0, FIELD_LIMITS.routeDay);

        const typeVal = normalizeCustomerType(
          String(getCellValue(raw, ['نوع الزبون', 'النوع', 'التصنيف', 'CustomerType', 'Type']) ?? '')
        ).slice(0, FIELD_LIMITS.customerType);

        const repNameVal = String(
          getCellValue(raw, ['اسم المندوب', 'المندوب', 'RepName', 'Rep']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.repName);

        const repCodeVal = String(
          getCellValue(raw, ['كود المندوب', 'رمز المندوب', 'RepCode']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.repCode);

        parsed.push({
          customerCode: codeVal,
          shopName: rawCustomerName,
          name: rawCustomerName,
          phone: phoneVal,
          addressNote: addressVal,
          location: locationVal,
          routeDay: routeVal,
          customerType: typeVal,
          repName: repNameVal,
          repCode: repCodeVal,
        });
      }

      if (parsed.length === 0) {
        setExcelParseError(
          'لم يتم العثور على صفوف صالحة. تأكد من وجود عمود "اسم الزبون" والأعمدة المعتمدة.'
        );
        return;
      }
      if (parsed.length > 5000) {
        setExcelParseError('الحد الأقصى في الرفعة الواحدة هو 5000 زبون.');
        return;
      }

      setExcelRows(parsed);
    } catch {
      setExcelParseError('تعذر قراءة الملف. تأكد من أن الملف بصيغة Excel صالحة (.xlsx أو .xls أو .csv).');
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
      const result = await api.importCustomersExcel(token, {
        governorate: isScopedGov ? scopedGov : excelGov,
        rows: excelRows,
      });
      await onRefresh();
      if (!isScopedGov && result.governorate) {
        setGovFilter(result.governorate);
      }
      setExcelModalOpen(false);
      setSuccessNotice(
        `تم رفع قائمة الزبائن لفرع (${getGovernorateLabel(result.governorate, governorates)}) بنجاح: إضافة ${formatNumber(
          result.created
        )} زبون جديد وتحديث ${formatNumber(result.updated)} زبون.`
      );
    } catch (err) {
      setExcelParseError(err instanceof Error ? err.message : 'تعذر استيراد ملف الزبائن.');
    } finally {
      setImporting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      await api.saveCustomer(token, {
        id: editing?.id,
        customerCode: customerCode.trim(),
        shopName: shopName.trim(),
        name: name.trim() || shopName.trim(),
        phone: phone.trim(),
        zone,
        addressNote: addressNote.trim(),
        location: location.trim(),
        routeDay: normalizeRouteDay(routeDay),
        customerType: normalizeCustomerType(customerType),
        repName: repName.trim(),
        repCode: repCode.trim(),
        creditLimit,
      });
      await onRefresh();
      setFormOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الزبون.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteCustomer(token, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حذف الزبون.');
    } finally {
      setDeleting(false);
    }
  };

  const ledgerCustomerDebt = useMemo(() => {
    if (!ledgerCustomer) return 0;
    return debtByCustomerId.get(ledgerCustomer.id) ?? Math.max(0, Number(ledgerCustomer.balance) || 0);
  }, [ledgerCustomer, debtByCustomerId]);

  const ledgerEntries = useMemo(() => {
    if (!ledgerCustomer) return { custInvoices: [], custPayments: [] };
    return {
      custInvoices: invoices.filter((i) => i.customerId === ledgerCustomer.id),
      custPayments: payments.filter((p) => p.customerId === ledgerCustomer.id),
    };
  }, [ledgerCustomer, invoices, payments]);

  if (loading && customers.length === 0) {
    return <TableViewSkeleton rows={7} cols={6} />;
  }

  return (
    <div className="space-y-4">
      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successNotice && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{successNotice}</span>
          <button type="button" onClick={() => setSuccessNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Action & Branch Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {!isScopedGov ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setGovFilter('الكل');
                  setRepFilter('الكل');
                  setVisibleLimit(100);
                }}
                className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                  govFilter === 'الكل'
                    ? 'bg-teal-700 border-teal-700 text-white'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                كل المحافظات ({formatNumber(customers.length)})
              </button>
              {govNames.map((gov) => {
                const count = customers.filter((c) => normalizeGovName(c.zone, governorates) === gov).length;
                const active = govFilter === gov;
                return (
                  <button
                    key={gov}
                    type="button"
                    onClick={() => {
                      setGovFilter(gov);
                      setRepFilter('الكل');
                      setVisibleLimit(100);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-teal-700 border-teal-700 text-white'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {getGovernorateLabel(gov, governorates)} ({formatNumber(count)})
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs font-bold text-teal-800 dark:text-teal-200">
              <MapPin className="w-3.5 h-3.5" />
              <span>
                فرع: {getGovernorateLabel(scopedGov || userGovernorate, governorates)} (
                {formatNumber(customersInGov.length)} زبون)
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canImportCustomers && (
            <button
              type="button"
              onClick={openExcelModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Upload className="w-4 h-4" />
              <span>رفع ملف اكسل للزبائن</span>
            </button>
          )}

          {!isRepUser && (
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-xl cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة زبون</span>
            </button>
          )}

          {!isRepUser && (
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'kallah-iraq-customers.csv',
                  [
                    'كود الزبون',
                    'اسم الزبون',
                    'رقم الزبون',
                    'العنوان',
                    'موقع المحل',
                    'المسار',
                    'نوع الزبون',
                    'اسم المندوب',
                    'كود المندوب',
                    'المحافظة',
                    'سقف الائتمان',
                    'إجمالي المشتريات',
                  ],
                  filtered.map((c) => [
                    c.customerCode || '',
                    c.shopName,
                    c.phone,
                    c.addressNote,
                    c.location || '',
                    normalizeRouteDay(c.routeDay),
                    normalizeCustomerType(c.customerType),
                    c.repName || '',
                    c.repCode || '',
                    c.zone,
                    c.creditLimit,
                    c.totalPurchases,
                  ])
                )
              }
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Search & Multi-Row Filter Panel (matching screenshot layout) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleLimit(100);
            }}
            placeholder="بحث عن زبون (الاسم، الكود، العنوان، الهاتف، المسار)..."
            className="w-full pr-11 pl-4 py-2.5 text-sm bg-slate-50/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
          />
        </div>

        {/* Customer Type Filter Row */}
        <div className="pt-1 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
            <Users className="w-4 h-4" />
            <span>نوع الزبون:</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: 'الكل', label: 'الكل', count: typeCounts.total },
              { key: 'مفرد', label: 'مفرد', count: typeCounts.retail },
              { key: 'جملة', label: 'جملة', count: typeCounts.wholesale },
            ].map((item) => {
              const active = typeFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setTypeFilter(item.key);
                    setVisibleLimit(100);
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                      active
                        ? 'bg-emerald-700/80 text-white'
                        : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {formatNumber(item.count)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Route / Day Filter Row */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
            <Calendar className="w-4 h-4" />
            <span>اليوم / المسار:</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRouteFilter('الكل');
                setVisibleLimit(100);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                routeFilter === 'الكل'
                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span>كل الأيام</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                  routeFilter === 'الكل'
                    ? 'bg-emerald-700/80 text-white'
                    : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {formatNumber(customersInGov.length)}
              </span>
            </button>

            {routeOptions.map(({ day, count }) => {
              const active = routeFilter === day;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => {
                    setRouteFilter(day);
                    setVisibleLimit(100);
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{day}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                      active
                        ? 'bg-emerald-700/80 text-white'
                        : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {formatNumber(count)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Rep Filter Row (hidden for individual sales reps) */}
        {!isRepUser && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-blue-700 dark:text-blue-400">
              <UserCheck className="w-4 h-4" />
              <span>المندوب:</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setRepFilter('الكل');
                  setVisibleLimit(100);
                }}
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  repFilter === 'الكل'
                    ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <span>كل المندوبين</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                    repFilter === 'الكل'
                      ? 'bg-blue-700/80 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {formatNumber(customersInGov.length)}
                </span>
              </button>

              {repOptions.map(({ rep, count }) => {
                const active = repFilter === rep;
                return (
                  <button
                    key={rep}
                    type="button"
                    onClick={() => {
                      setRepFilter(rep);
                      setVisibleLimit(100);
                    }}
                    className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>{rep}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                        active
                          ? 'bg-blue-700/80 text-white'
                          : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {formatNumber(count)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Customers Cards Grouped by Route Day */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center space-y-3 shadow-sm">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            لا يوجد زبائن مسجلون مطابقون لمعايير البحث الحالية.
          </p>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {canImportCustomers && (
              <button
                type="button"
                onClick={openExcelModal}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>رفع ملف اكسل للزبائن</span>
              </button>
            )}
            {!isRepUser && (
              <button
                type="button"
                onClick={openAdd}
                className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة زبون</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {groupedVisible.map((group) => (
            <div
              key={group.routeLabel}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm"
            >
              {/* Route Day Header */}
              <div className="bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-200/80 dark:border-slate-800 px-3 sm:px-4 py-2 flex items-center justify-between">
                <h3 className="font-display font-bold text-sm sm:text-base text-emerald-700 dark:text-emerald-400">
                  {group.routeLabel}
                </h3>
                <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatNumber(group.items.length)} زبون
                </span>
              </div>

              {/* Customer Cards Stack */}
              <div className="p-2 sm:p-3 space-y-1.5 sm:space-y-2 bg-slate-50/30 dark:bg-slate-950/20">
                {group.items.map((c) => {
                  const normalizedDay = normalizeRouteDay(c.routeDay);
                  const normalizedType = normalizeCustomerType(c.customerType);
                  const mapHref = buildMapHref(c.location);
                  const custDebt = debtByCustomerId.get(c.id) ?? Math.max(0, Number(c.balance) || 0);
                  return (
                    <div
                      key={c.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl px-3 sm:px-3.5 py-2 shadow-xs hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors space-y-1"
                    >
                      {/* Row 1: Code + Shop Name (+ Debt) | فاتورة Button */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {c.customerCode && (
                            <span
                              dir="ltr"
                              className="font-mono text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0"
                            >
                              {c.customerCode}
                            </span>
                          )}

                          <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-slate-100 leading-snug break-words">
                            {c.shopName}
                          </span>

                          {custDebt > 0 && (
                            <span
                              dir="ltr"
                              title="الرصيد المتبقي (الدين) - موقوف من الفوترة لحين السداد"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[10.5px] font-mono font-bold tabular-nums shrink-0"
                            >
                              دين: {formatIqd(custDebt)}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleCreateInvoice(c)}
                          title={
                            custDebt > 0
                              ? 'موقوف من الفوترة لحين سداد الدين'
                              : 'إنشاء فاتورة لهذا الزبون'
                          }
                          className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-xl text-xs font-bold shadow-sm transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            custDebt > 0
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-rose-50 hover:text-rose-700'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                          <span>فاتورة</span>
                        </button>
                      </div>

                      {/* Row 2: Full-width Address + Optional Map Link */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="break-words leading-tight">{c.addressNote || '—'}</span>
                        {c.location && (
                          mapHref ? (
                            <a
                              href={mapHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline shrink-0"
                            >
                              (فتح الموقع)
                            </a>
                          ) : (
                            <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
                              · {c.location}
                            </span>
                          )
                        )}
                      </div>

                      {/* Row 3: Phone + Day + Type | Rep Name + Admin Actions */}
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={c.phone ? `tel:${c.phone}` : undefined}
                            onClick={(e) => {
                              if (!c.phone) e.preventDefault();
                            }}
                            dir="ltr"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-400/80 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-mono font-semibold hover:bg-emerald-100/80 tabular-nums"
                          >
                            <Phone className="w-3 h-3 shrink-0" />
                            <span>{c.phone || '0'}</span>
                          </a>

                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            <Calendar className="w-3 h-3 text-amber-500 shrink-0" />
                            <span>{normalizedDay || '—'}</span>
                          </span>

                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            • {normalizedType}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 mr-auto">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {c.repName || '—'}
                          </span>
                          {isAdmin && (
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => openEdit(c)}
                                title="تعديل"
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer transition-colors"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(c)}
                                title="حذف"
                                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Pagination Footer for large datasets (e.g. 1300+ customers) */}
          {filtered.length > visibleLimit && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                يتم عرض {formatNumber(visibleCustomers.length)} من أصل{' '}
                {formatNumber(filtered.length)} زبون
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((v) => v + 100)}
                  className="px-3.5 py-1.5 text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer"
                >
                  عرض 100 إضافي
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filtered.length)}
                  className="px-3.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
                >
                  عرض الكل ({formatNumber(filtered.length)})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Customer Modal */}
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
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                {editing ? 'تعديل بيانات الزبون' : 'إضافة زبون جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  كود الزبون
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.customerCode}
                  value={customerCode}
                  onChange={(e) => setCustomerCode(e.target.value)}
                  dir="ltr"
                  placeholder="30039006"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اسم الزبون / المحل *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.shopName}
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  رقم الزبون (الهاتف)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.phone}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  dir="ltr"
                  placeholder="0770..."
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اسم المالك / المسؤول
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.customerName}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="اختياري (يطابق اسم الزبون افتراضياً)"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  نوع الزبون
                </label>
                <select
                  value={customerType}
                  onChange={(e) => setCustomerType(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="مفرد">مفرد</option>
                  <option value="جملة">جملة</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المسار (اليوم)
                </label>
                <select
                  value={routeDay}
                  onChange={(e) => setRouteDay(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="">بدون مسار</option>
                  {ROUTE_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اسم المندوب
                </label>
                <input
                  type="text"
                  list="branch-rep-names"
                  maxLength={FIELD_LIMITS.repName}
                  value={repName}
                  disabled={isRepUser}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRepName(val);
                    const matched = users.find(
                      (u) => u.role === 'rep' && u.displayName === val
                    );
                    if (matched?.repCode) setRepCode(matched.repCode);
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                />
                <datalist id="branch-rep-names">
                  {users
                    .filter((u) => u.role === 'rep' && (!zone || normalizeGovName(u.assignedZone, governorates) === normalizeGovName(zone, governorates)))
                    .map((u) => (
                      <option key={u.id} value={u.displayName} />
                    ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  كود المندوب
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.repCode}
                  value={repCode}
                  disabled={isRepUser}
                  onChange={(e) => setRepCode(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة / القاطع
                </label>
                <select
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  disabled={isScopedGov}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                >
                  {govNames.map((z) => (
                    <option key={z} value={z}>
                      {getGovernorateLabel(z, governorates)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  سقف الائتمان (د.ع)
                </label>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  العنوان
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.addressNote}
                  value={addressNote}
                  onChange={(e) => setAddressNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  موقع المحل (رابط خرائط جوجل أو إحداثيات GPS)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.location}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="مثال: 34.6112, 43.6791 أو https://maps.google.com/..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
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
                {saving ? 'جاري الحفظ...' : 'حفظ البيانات'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Excel Customer Upload Modal */}
      {excelModalOpen && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setExcelModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleImportSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  رفع ملف Excel للزبائن
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setExcelModalOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                الأعمدة المدعومة في ملف الزبائن:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'كود الزبون',
                  'اسم الزبون',
                  'رقم الزبون',
                  'العنوان',
                  'موقع المحل',
                  'المسار',
                  'نوع الزبون',
                  'اسم المندوب',
                  'كود المندوب',
                ].map((col) => (
                  <span
                    key={col}
                    className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-300"
                  >
                    {col}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة / الفرع المستهدف
                </label>
                <select
                  value={isScopedGov ? scopedGov : excelGov}
                  onChange={(e) => setExcelGov(e.target.value as Governorate)}
                  disabled={isScopedGov}
                  className="px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                >
                  {govNames.map((g) => (
                    <option key={g} value={g}>
                      {getGovernorateLabel(g, governorates)}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تحميل نموذج Excel للزبائن</span>
              </button>
            </div>

            <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center space-y-2 bg-slate-50/60 dark:bg-slate-800/30">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleExcelFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>اختيار ملف Excel</span>
              </button>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {excelFileName
                  ? `الملف المختار: ${excelFileName} (${formatNumber(excelRows.length)} زبون)`
                  : 'يدعم صيغ .xlsx و .xls و .csv حتى 5000 زبون'}
              </p>
            </div>

            {excelParseError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {excelParseError}
              </div>
            )}

            {excelRows.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  معاينة أول {Math.min(10, excelRows.length)} صفوف من أصل{' '}
                  {formatNumber(excelRows.length)} زبون:
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 px-2.5 whitespace-nowrap">كود الزبون</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">اسم الزبون</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">رقم الزبون</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">العنوان</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">موقع المحل</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">المسار</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">نوع الزبون</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">اسم المندوب</th>
                        <th className="py-2 px-2.5 whitespace-nowrap">كود المندوب</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {excelRows.slice(0, 10).map((row, idx) => (
                        <tr key={`${row.customerCode}-${idx}`}>
                          <td className="py-2 px-2.5 font-mono text-slate-500 whitespace-nowrap">
                            {row.customerCode || '—'}
                          </td>
                          <td className="py-2 px-2.5 font-semibold text-slate-800 dark:text-slate-200">
                            {row.shopName}
                          </td>
                          <td className="py-2 px-2.5 font-mono whitespace-nowrap" dir="ltr">
                            {row.phone || '—'}
                          </td>
                          <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">
                            {row.addressNote || '—'}
                          </td>
                          <td className="py-2 px-2.5 text-slate-500 max-w-[140px] truncate">
                            {row.location || '—'}
                          </td>
                          <td className="py-2 px-2.5 whitespace-nowrap">{row.routeDay || '—'}</td>
                          <td className="py-2 px-2.5 whitespace-nowrap">{row.customerType}</td>
                          <td className="py-2 px-2.5 whitespace-nowrap">{row.repName || '—'}</td>
                          <td className="py-2 px-2.5 font-mono whitespace-nowrap">
                            {row.repCode || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setExcelModalOpen(false)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={importing || excelRows.length === 0}
                className="px-4 py-2 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {importing
                  ? 'جاري استيراد الزبائن...'
                  : `تأكيد رفع (${formatNumber(excelRows.length)} زبون)`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Action & Ledger Modal ("إجراء على المحل") */}
      {ledgerCustomer && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLedgerCustomer(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full p-5 sm:p-6 space-y-5 max-h-[90dvh] overflow-y-auto shadow-2xl">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-300">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                    إجراء على المحل
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {ledgerCustomer.shopName}
                    {ledgerCustomer.phone ? ` - ${ledgerCustomer.phone}` : ''}
                    {ledgerCustomer.customerCode ? ` (${ledgerCustomer.customerCode})` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLedgerCustomer(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Action Buttons */}
            <div className="space-y-3">
              {/* 1. Create Invoice Button (hidden whenever customer has remaining debt) */}
              {ledgerCustomerDebt > 0 ? (
                <div className="w-full p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 text-xs sm:text-sm">
                    <div className="font-bold">
                      تم إيقاف إنشاء الفواتير لهذا الزبون مؤقتاً
                    </div>
                    <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                      يوجد على الزبون دين متبقي غير مسدد بقيمة{' '}
                      <strong dir="ltr" className="font-mono tabular-nums">
                        {formatIqd(ledgerCustomerDebt)}
                      </strong>
                      . تم إخفاء زر إنشاء فاتورة من الزبون والمندوب لحين سداد الدين الخاص به.
                    </p>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleCreateInvoice(ledgerCustomer)}
                  className="w-full py-4 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-between shadow-lg shadow-emerald-600/20 transition-all cursor-pointer group"
                >
                  <div className="flex items-center gap-3 font-display font-bold text-base sm:text-lg">
                    <ShoppingBag className="w-6 h-6 text-emerald-100" />
                    <span>إنشاء فاتورة</span>
                  </div>
                  <span className="px-3 py-1 rounded-lg bg-emerald-700/80 text-emerald-100 text-xs font-semibold">
                    طلب فاتورة
                  </span>
                </button>
              )}

              {/* 2. Notes Button */}
              <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/40 dark:bg-blue-950/20 p-3 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowNoteEditor(!showNoteEditor)}
                  className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-between shadow-md shadow-blue-600/20 transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3 font-display font-bold text-base sm:text-lg">
                    <FileText className="w-5 h-5 text-blue-100" />
                    <span>ملاحظات</span>
                  </div>
                  <span className="px-3 py-1 rounded-lg bg-blue-700/80 text-blue-100 text-xs font-semibold">
                    تسجيل ملاحظة
                  </span>
                </button>

                {showNoteEditor && (
                  <div className="p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                    <textarea
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      rows={2}
                      maxLength={FIELD_LIMITS.addressNote}
                      placeholder="اكتب ملاحظات العنوان أو العميل..."
                      className="w-full p-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowNoteEditor(false)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={updatingInfo}
                        onClick={() => handleSaveCustomerNote(ledgerCustomer)}
                        className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                      >
                        {updatingInfo ? 'جاري الحفظ...' : 'حفظ الملاحظة'}
                      </button>
                    </div>
                  </div>
                )}
                {ledgerCustomer.addressNote && !showNoteEditor && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 px-1">
                    <span className="font-semibold">الملاحظة الحالية:</span> {ledgerCustomer.addressNote}
                  </div>
                )}
              </div>

              {/* 3. Location Button */}
              <div className="rounded-xl border border-teal-200 dark:border-teal-900/50 bg-teal-50/40 dark:bg-teal-950/20 p-3 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowLocationEditor(!showLocationEditor)}
                  className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white flex items-center justify-between shadow-md shadow-teal-600/20 transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3 font-display font-bold text-base sm:text-lg">
                    <MapPin className="w-5 h-5 text-teal-100" />
                    <span>موقع المحل</span>
                  </div>
                  <span className="px-3 py-1 rounded-lg bg-teal-700/80 text-teal-100 text-xs font-semibold">
                    تحديد وحفظ الموقع
                  </span>
                </button>

                {showLocationEditor && (
                  <div className="p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                    <input
                      type="text"
                      value={locationInput}
                      onChange={(e) => setLocationInput(e.target.value)}
                      maxLength={FIELD_LIMITS.location}
                      placeholder="رابط خرائط جوجل أو إحداثيات GPS..."
                      className="w-full p-2 text-xs sm:text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowLocationEditor(false)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={updatingInfo}
                        onClick={() => handleSaveCustomerLocation(ledgerCustomer)}
                        className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white disabled:opacity-50"
                      >
                        {updatingInfo ? 'جاري الحفظ...' : 'حفظ الموقع'}
                      </button>
                    </div>
                  </div>
                )}
                {ledgerCustomer.location && !showLocationEditor && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 px-1 truncate">
                    <span className="font-semibold">الموقع الحالي:</span> {ledgerCustomer.location}
                  </div>
                )}
              </div>
            </div>

            {/* Financial Ledger Summary & Details */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h4 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                كشف الحساب المالي
              </h4>
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي المشتريات</div>
                  <div className="font-mono font-bold text-base text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                    {formatIqd(ledgerCustomer.totalPurchases)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-xs text-slate-500 dark:text-slate-400">الرصيد المتبقي (الدين)</div>
                  <div
                    dir="ltr"
                    className={`font-mono font-bold text-base tabular-nums mt-1 text-right ${
                      ledgerCustomerDebt > 0
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatIqd(ledgerCustomerDebt)}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <h5 className="font-display font-bold text-xs text-slate-700 dark:text-slate-300">
                  سجل الفواتير ({ledgerEntries.custInvoices.length})
                </h5>
                {ledgerEntries.custInvoices.length === 0 ? (
                  <p className="text-xs text-slate-500">لا توجد فواتير مسجلة لهذا العميل.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-40 overflow-y-auto">
                    {ledgerEntries.custInvoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="p-2.5 flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-mono font-semibold">{inv.invoiceNumber}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span dir="ltr" className="inline-block font-mono text-slate-500 tabular-nums">
                            {formatDateTime(inv.createdAt)}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums">
                          <span className="font-semibold">{formatIqd(inv.totalAmount)}</span>
                          {inv.remainingAmount > 0 && (
                            <span className="text-red-600 dark:text-red-400 mr-2">
                              (متبقي {formatIqd(inv.remainingAmount)})
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="حذف سجل الزبون"
        message={
          deleteTarget
            ? `هل تريد حذف "${deleteTarget.shopName}" من قائمة الزبائن؟ الفواتير السابقة ستبقى محفوظة في الأرشيف.`
            : ''
        }
        confirmLabel="حذف الزبون"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
