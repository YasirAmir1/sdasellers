import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  MessageCircle,
  Phone,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { downloadCsv, formatDateTime, formatIqd, formatNumber } from '../lib/format';
import {
  buildReceiptPayloadFromInvoice,
  formatCustomerDisplayName,
  renderInvoiceReceiptPngBlob,
  shareInvoiceImageFileOrFallback,
} from '../lib/invoiceReceiptImage';
import { api } from '../services/apiClient';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useProgressiveRender } from '../hooks/useProgressiveRender';
import {
  AppUser,
  BusinessSettings,
  Customer,
  GovernorateConfig,
  Invoice,
  InvoiceStatus,
  PAYMENT_METHODS_RECEIPT,
  Product,
  ReceiptPaymentMethod,
  UserRole,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { TableViewSkeleton } from './Skeleton';

interface InvoicesViewProps {
  token: string;
  isAdmin?: boolean;
  userRole?: UserRole;
  governorates?: GovernorateConfig[];
  invoices: Invoice[];
  customers?: Customer[];
  products?: Product[];
  users?: AppUser[];
  settings?: BusinessSettings | null;
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onPrintInvoice: (invoice: Invoice) => void;
}

const STATUS_LABELS: Record<InvoiceStatus, { label: string; cls: string }> = {
  paid: { label: 'مدفوعة', cls: 'text-emerald-700 dark:text-emerald-400' },
  partial: { label: 'دفع جزئي', cls: 'text-amber-700 dark:text-amber-400' },
  credit: { label: 'آجل (دين)', cls: 'text-red-700 dark:text-red-400' },
  cancelled: { label: 'ملغاة', cls: 'text-slate-500 dark:text-slate-400 line-through' },
};

function formatInvoiceDateTime(ts: string | Date | null | undefined): string {
  if (!ts) return '—';
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  if (Number.isNaN(d.getTime())) return '—';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${year}-${month}-${day} ${hours}:${minutes} ${ampm}`;
}

function parsePieceWeightGrams(
  pieceWeight?: string,
  piecesCount: number = 1,
  fallbackName?: string
): number {
  const tryParse = (rawStr?: string, allowBare = false): number => {
    if (!rawStr) return 0;
    const s = String(rawStr)
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/٫/g, '.')
      .replace(/,/g, '')
      .trim();
    if (!s) return 0;

    const kgMatch = s.match(
      /((?:\d+(?:\.\d+)?|\.\d+))\s*(?:كيلو|كغم|كجم|كغ|لتر|kg|kgs|ltr|l)(?=$|[\s).,،×x/\-])/i
    );
    if (kgMatch) {
      const val = parseFloat(kgMatch[1]) || 0;
      return val * 1000 * piecesCount;
    }

    const gMatch = s.match(
      /((?:\d+(?:\.\d+)?|\.\d+))\s*(?:غم|غ|جم|مل|gm|gr|ml|g)(?=$|[\s).,،×x/\-])/i
    );
    if (gMatch) {
      const val = parseFloat(gMatch[1]) || 0;
      return val * piecesCount;
    }

    if (allowBare) {
      const bareMatch = s.match(/^((?:\d+(?:\.\d+)?|\.\d+))$/);
      if (bareMatch) {
        const val = parseFloat(bareMatch[1]) || 0;
        return (val >= 10 ? val : val * 1000) * piecesCount;
      }
    }

    return 0;
  };

  const fromWeight = tryParse(pieceWeight, true);
  if (fromWeight > 0) return fromWeight;
  return tryParse(fallbackName, false);
}

function formatWeightGramsNumber(weightGrams: number): string {
  const rounded = Math.round(weightGrams * 100) / 100;
  return rounded.toLocaleString('en-US-u-nu-latn', { maximumFractionDigits: 2 });
}

function formatWeightCell(weightGrams: number): string {
  if (weightGrams <= 0) return '—';
  return formatWeightGramsNumber(weightGrams);
}

function formatTotalWeight(weightGrams: number): string {
  if (weightGrams <= 0) return '0 غم';
  return `${formatWeightGramsNumber(weightGrams)} غم`;
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  token,
  isAdmin = false,
  userRole,
  governorates = [],
  invoices,
  customers = [],
  products = [],
  users = [],
  settings = null,
  loading = false,
  onRefresh,
  onPrintInvoice,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [zoneFilter, setZoneFilter] = useState<string>('الكل');
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState<ReceiptPaymentMethod>('نقدي');
  const [payNotes, setPayNotes] = useState('');
  const [paying, setPaying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sharingInvoiceId, setSharingInvoiceId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const customerById = useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers) {
      map.set(c.id, c);
    }
    return map;
  }, [customers]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const productBySku = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.sku) map.set(p.sku.trim(), p);
    }
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (
        zoneFilter !== 'الكل' &&
        (normalizeGovName(inv.zone, governorates) || inv.zone) !== zoneFilter
      ) {
        return false;
      }
      if (!q) return true;
      const cust = customerById.get(inv.customerId);
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.zone.toLowerCase().includes(q) ||
        (inv.createdByName || '').toLowerCase().includes(q) ||
        (cust?.customerCode || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, debouncedSearch, statusFilter, zoneFilter, governorates, customerById]);

  const {
    visibleItems: visibleInvoices,
    hasMore: hasMoreInvoices,
    showMore: showMoreInvoices,
    showAll: showAllInvoices,
    sentinelRef: invoicesSentinelRef,
  } = useProgressiveRender(filtered, {
    initialCount: 24,
    step: 24,
    resetKey: `${statusFilter}|${zoneFilter}|${debouncedSearch}`,
  });

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteInvoice(token, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حذف الفاتورة.');
    } finally {
      setDeleting(false);
    }
  };

  const handleOpenPay = (inv: Invoice) => {
    setPayTarget(inv);
    setPayAmount(inv.remainingAmount);
    setPayMethod('نقدي');
    setPayNotes(`تسديد عن فاتورة ${inv.invoiceNumber}`);
  };

  const handleSubmitPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || payAmount <= 0) return;

    setPaying(true);
    setActionError(null);
    try {
      await api.recordPayment(token, {
        customerId: payTarget.customerId,
        invoiceId: payTarget.id,
        amount: Math.min(payTarget.remainingAmount, payAmount),
        method: payMethod,
        notes: payNotes,
      });
      await onRefresh();
      setPayTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تسجيل الدفعة.');
    } finally {
      setPaying(false);
    }
  };

  const handleExport = () => {
    downloadCsv(
      'kallah-iraq-invoices.csv',
      ['رقم الفاتورة', 'العميل', 'المنطقة', 'المندوب', 'الحالة', 'الإجمالي', 'الواصل', 'المتبقي', 'التاريخ'],
      filtered.map((inv) => [
        inv.invoiceNumber,
        inv.customerName,
        inv.zone,
        inv.createdByName || '',
        STATUS_LABELS[inv.status].label,
        inv.totalAmount,
        inv.paidAmount,
        inv.remainingAmount,
        formatDateTime(inv.createdAt),
      ])
    );
  };

  const handleShareInvoiceImageWhatsApp = async (inv: Invoice) => {
    setSharingInvoiceId(inv.id);
    setActionError(null);
    setShareNotice(null);
    try {
      const customer = inv.customerId !== 'walk_in' ? customerById.get(inv.customerId) : undefined;
      const repUser = users.find(
        (u) =>
          (inv.createdByUserId && u.id === inv.createdByUserId) ||
          (inv.createdByName && (u.displayName || '').trim() === inv.createdByName.trim())
      );
      const payload = buildReceiptPayloadFromInvoice({
        invoice: inv,
        customer,
        repUser,
        productById,
        productBySku,
        governorates,
        settings,
      });
      const blob = await renderInvoiceReceiptPngBlob(payload);
      const res = await shareInvoiceImageFileOrFallback({
        blob,
        filename: `فاتورة-${inv.invoiceNumber}.png`,
        title: `فاتورة ${payload.customerName} - ${inv.invoiceNumber}`,
      });
      if (res.message) setShareNotice(res.message);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر مشاركة صورة الفاتورة.');
    } finally {
      setSharingInvoiceId(null);
    }
  };

  if (loading && invoices.length === 0) {
    return <TableViewSkeleton rows={6} cols={6} />;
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

      {shareNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{shareNotice}</span>
          <button type="button" onClick={() => setShareNotice(null)} className="cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 w-full sm:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث برقم الفاتورة، اسم العميل، الكود أو المندوب..."
              className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            <option value="الكل">كل المحافظات / القواطع</option>
            {govNames.map((z) => (
              <option key={z} value={z}>
                {getGovernorateLabel(z, governorates)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: 'الكل' },
                { id: 'paid', label: 'مدفوعة' },
                { id: 'partial', label: 'جزئي' },
                { id: 'credit', label: 'آجل' },
                { id: 'cancelled', label: 'ملغاة' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {userRole !== 'rep' && (
            <button
              type="button"
              onClick={handleExport}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Invoices Detailed Cards Grid */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          لا توجد فواتير مطابقة لمعايير التصفية الحالية.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {visibleInvoices.map((inv) => {
              const customer = inv.customerId !== 'walk_in' ? customerById.get(inv.customerId) : undefined;
              const customerCode =
                customer?.customerCode?.trim() ||
                (inv.customerId !== 'walk_in' ? inv.customerId.slice(0, 8) : '—');
              const customerType = customer?.customerType?.trim() || 'مفرد';
              const customerPhone = customer?.phone?.trim() || '';
              const statusMeta = STATUS_LABELS[inv.status];
              const canPay =
                isAdmin &&
                (inv.status === 'credit' || inv.status === 'partial') &&
                inv.remainingAmount > 0 &&
                inv.customerId !== 'walk_in';

              const computedItems = inv.items.map((item) => {
                const matchedProd =
                  productById.get(item.productId) ||
                  (item.sku ? productBySku.get(item.sku.trim()) : undefined);
                const upc = Math.max(1, item.unitsPerCarton || matchedProd?.unitsPerCarton || 1);
                const rowPieces =
                  typeof item.pieces === 'number' && item.pieces > 0
                    ? item.pieces
                    : item.unit === 'كارتون'
                    ? item.qty * upc
                    : item.qty;
                const rowCartons =
                  typeof item.cartons === 'number'
                    ? item.cartons
                    : item.unit === 'كارتون'
                    ? item.qty
                    : Math.floor(rowPieces / upc);
                const piecePrice =
                  rowPieces > 0 && item.lineTotal > 0
                    ? Math.round(item.lineTotal / rowPieces)
                    : item.unitPrice;
                const weightGrams = parsePieceWeightGrams(
                  item.pieceWeight || matchedProd?.pieceWeight,
                  rowPieces,
                  item.productName
                );
                const sku = item.sku || matchedProd?.sku || '';
                const category = item.category || matchedProd?.category || '';

                return {
                  item,
                  rowPieces,
                  rowCartons,
                  piecePrice,
                  weightGrams,
                  sku,
                  category,
                };
              });

              const totalCartons = computedItems.reduce((sum, x) => sum + x.rowCartons, 0);
              const totalPieces = computedItems.reduce((sum, x) => sum + x.rowPieces, 0);
              const totalWeightGrams = computedItems.reduce((sum, x) => sum + x.weightGrams, 0);

              const displayCustomerName = formatCustomerDisplayName(inv.customerName, customer);

              return (
                <div
                  key={inv.id}
                  className={`bg-white dark:bg-slate-900 border rounded-2xl shadow-sm overflow-hidden flex flex-col ${
                    inv.status === 'cancelled'
                      ? 'border-rose-200 dark:border-rose-900/60 opacity-80'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {/* Card Header: Customer Name + Phone icon | Print, WhatsApp, Delete */}
                  <div className="px-3 sm:px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="font-display font-extrabold text-sm sm:text-lg text-[#1e3a5f] dark:text-slate-100 truncate">
                        {displayCustomerName}
                      </h3>
                      {customerPhone ? (
                        <a
                          href={`tel:${customerPhone}`}
                          title={`اتصال بالزبون: ${customerPhone}`}
                          aria-label={`اتصال بالزبون ${inv.customerName}`}
                          className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border-2 border-emerald-500 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center justify-center shrink-0 transition-colors"
                        >
                          <Phone className="w-4 h-4" />
                        </a>
                      ) : (
                        <span
                          title="لا يوجد رقم هاتف مسجل"
                          className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border-2 border-emerald-500/50 text-emerald-600/60 dark:border-emerald-500/40 dark:text-emerald-400/50 flex items-center justify-center shrink-0"
                        >
                          <Phone className="w-4 h-4" />
                        </span>
                      )}
                      {inv.status !== 'paid' && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 shrink-0 ${statusMeta.cls}`}
                        >
                          {statusMeta.label}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                      {canPay && (
                        <button
                          type="button"
                          onClick={() => handleOpenPay(inv)}
                          title="تسجيل دفعة"
                          className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 flex items-center justify-center cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onPrintInvoice(inv)}
                        title="عرض وطباعة الفاتورة"
                        aria-label="عرض وطباعة الفاتورة"
                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100/60 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShareInvoiceImageWhatsApp(inv)}
                        disabled={sharingInvoiceId === inv.id}
                        title="مشاركة صورة الفاتورة عبر واتساب"
                        aria-label="مشاركة صورة الفاتورة عبر واتساب"
                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-100/60 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-60"
                      >
                        {sharingInvoiceId === inv.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <MessageCircle className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(inv)}
                        title="حذف الفاتورة نهائياً"
                        aria-label="حذف الفاتورة نهائياً"
                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 hover:bg-rose-100/60 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* 2x2 Info Cards: كود الزبون | نوع الزبون / وقت وتاريخ | اسم المندوب */}
                  <div className="p-2 sm:p-3 grid grid-cols-2 gap-1.5 sm:gap-2">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 sm:px-2.5 py-1.5 sm:py-2 flex items-center justify-between gap-1 text-[11px] sm:text-xs min-w-0">
                      <span className="font-bold text-[#1e3a5f] dark:text-sky-300 shrink-0">
                        كود الزبون:
                      </span>
                      <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200 truncate">
                        {customerCode}
                      </span>
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 sm:px-2.5 py-1.5 sm:py-2 flex items-center justify-between gap-1 text-[11px] sm:text-xs min-w-0">
                      <span className="font-bold text-[#1e3a5f] dark:text-sky-300 shrink-0">
                        نوع الزبون:
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {customerType}
                      </span>
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 sm:px-2.5 py-1.5 sm:py-2 flex items-center justify-between gap-1 text-[11px] sm:text-xs min-w-0">
                      <span className="font-bold text-[#1e3a5f] dark:text-sky-300 leading-tight shrink-0">
                        وقت وتاريخ:
                      </span>
                      <span
                        dir="ltr"
                        className="tabular-nums text-[10px] sm:text-[11px] font-medium text-slate-700 dark:text-slate-300 text-left leading-tight"
                      >
                        {formatInvoiceDateTime(inv.createdAt)}
                      </span>
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 sm:px-2.5 py-1.5 sm:py-2 flex items-center justify-between gap-1 text-[11px] sm:text-xs min-w-0">
                      <span className="font-bold text-[#1e3a5f] dark:text-sky-300 shrink-0">
                        اسم المندوب:
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {inv.createdByName || '—'}
                      </span>
                    </div>
                  </div>

                  {/* Items Table (fits mobile cleanly with minimal/no horizontal scroll) */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-right border-collapse">
                      <thead>
                        <tr className="bg-[#1e3a5f] dark:bg-slate-800 text-white text-[10px] sm:text-xs">
                          <th className="py-1.5 sm:py-2 px-1 sm:px-1.5 font-bold text-center w-5 sm:w-7">ت</th>
                          <th className="py-1.5 sm:py-2 px-1.5 sm:px-2 font-bold">اسم المنتج</th>
                          <th className="py-1 sm:py-1.5 px-1 sm:px-1.5 font-bold text-center whitespace-nowrap">
                            <div>الكمية</div>
                            <div className="text-[8.5px] sm:text-[9.5px] font-normal text-slate-200 leading-tight">
                              كارتون (قطع)
                            </div>
                          </th>
                          <th className="py-1 sm:py-1.5 px-1 sm:px-1.5 font-bold text-center whitespace-nowrap">
                            <div>الوزن</div>
                            <div className="text-[8.5px] sm:text-[9.5px] font-normal text-slate-200 leading-tight">
                              (غم)
                            </div>
                          </th>
                          <th className="py-1 sm:py-1.5 px-1 sm:px-1.5 font-bold text-center whitespace-nowrap">
                            <div>السعر</div>
                            <div className="text-[8.5px] sm:text-[9.5px] font-normal text-slate-200 leading-tight">
                              (د.ع)
                            </div>
                          </th>
                          <th className="py-1 sm:py-1.5 px-1.5 sm:px-2 font-bold text-left whitespace-nowrap">
                            <div>المبلغ</div>
                            <div className="text-[8.5px] sm:text-[9.5px] font-normal text-slate-200 leading-tight">
                              (د.ع)
                            </div>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800 text-[10.5px] sm:text-xs">
                        {computedItems.map(({ item, rowPieces, rowCartons, piecePrice, weightGrams, sku, category }, idx) => (
                          <tr
                            key={`${item.productId}-${idx}`}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-1.5 sm:py-2 px-1 sm:px-1.5 text-center tabular-nums text-slate-500 dark:text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-1.5 sm:py-2 px-1 sm:px-2 min-w-[92px]">
                              <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                                {item.productName}
                              </div>
                              {(sku || category) && (
                                <div className="text-[9.5px] sm:text-[10.5px] tabular-nums text-slate-600 dark:text-slate-400 leading-tight mt-0.5 break-words">
                                  {sku}
                                  {category ? ` (${category})` : ''}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 sm:py-2 px-1 sm:px-1.5 text-center whitespace-nowrap">
                              <div className="font-semibold text-slate-800 dark:text-slate-200 leading-tight">
                                {rowCartons > 0 ? `${formatNumber(rowCartons)} كارتون` : '—'}
                              </div>
                              <div className="text-[9.5px] sm:text-[10.5px] tabular-nums text-slate-600 dark:text-slate-400 leading-tight">
                                ({formatNumber(rowPieces)})
                              </div>
                            </td>
                            <td className="py-1.5 sm:py-2 px-1 sm:px-1.5 text-center font-bold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                              {formatWeightCell(weightGrams)}
                            </td>
                            <td className="py-1.5 sm:py-2 px-1 sm:px-1.5 text-center font-semibold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                              {formatNumber(piecePrice)}
                            </td>
                            <td className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-left font-bold text-indigo-700 dark:text-indigo-400 tabular-nums whitespace-nowrap">
                              {formatNumber(item.lineTotal)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100/90 dark:bg-slate-800/80 border-t border-slate-300 dark:border-slate-700 font-bold text-[10.5px] sm:text-xs">
                          <td
                            colSpan={2}
                            className="py-2 px-2 sm:px-3 text-right font-extrabold text-[#1e3a5f] dark:text-slate-100"
                          >
                            الإجمالي
                          </td>
                          <td className="py-1.5 sm:py-2 px-1 sm:px-1.5 text-center whitespace-nowrap text-slate-800 dark:text-slate-200">
                            <div className="leading-tight">{formatNumber(totalCartons)} كارتون</div>
                            <div className="text-[9.5px] sm:text-[10.5px] tabular-nums text-slate-600 dark:text-slate-400 leading-tight">
                              ({formatNumber(totalPieces)})
                            </div>
                          </td>
                          <td className="py-1.5 sm:py-2 px-1 sm:px-1.5 text-center font-semibold text-slate-800 dark:text-slate-200 tabular-nums leading-tight">
                            <span>{formatWeightGramsNumber(totalWeightGrams)}</span>{' '}
                            <span className="text-[9.5px] sm:text-[11px]">غم</span>
                          </td>
                          <td className="py-1.5 sm:py-2 px-1 text-center text-slate-500">—</td>
                          <td className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-left font-extrabold text-rose-700 dark:text-rose-400 tabular-nums leading-tight">
                            <span>{formatNumber(inv.totalAmount)}</span>{' '}
                            <span className="text-[9.5px] sm:text-xs">د.ع</span>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>

          {hasMoreInvoices && (
            <div
              ref={invoicesSentinelRef}
              className="flex flex-wrap items-center justify-center gap-2 p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <button
                type="button"
                onClick={showMoreInvoices}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                عرض المزيد ({formatNumber(visibleInvoices.length)} / {formatNumber(filtered.length)})
              </button>
              <button
                type="button"
                onClick={showAllInvoices}
                className="px-3 py-1.5 text-xs font-medium rounded-lg text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                عرض الكل
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="تأكيد حذف الفاتورة"
        message={
          deleteTarget
            ? `هل أنت متأكد من حذف الفاتورة رقم ${deleteTarget.invoiceNumber} نهائياً؟ سيتم حذفها من قيم مبيعات الأفرع والرئيسية واسترجاع المخزون وتحديث رصيد العميل.`
            : ''
        }
        confirmLabel="نعم، حذف الفاتورة"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {payTarget && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPayTarget(null);
          }}
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitPay}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                تسديد فاتورة {payTarget.invoiceNumber}
              </h3>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400">
              العميل: <strong className="text-slate-900 dark:text-slate-100">{payTarget.customerName}</strong>
              <span className="mx-2">·</span>
              المتبقي: <strong className="font-mono tabular-nums">{formatIqd(payTarget.remainingAmount)}</strong>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المبلغ المقبوض (د.ع)
              </label>
              <input
                type="number"
                required
                min={1}
                max={payTarget.remainingAmount}
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                طريقة الاستلام
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as ReceiptPaymentMethod)}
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
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-4 py-2 text-sm text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={paying}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {paying ? 'جاري الحفظ...' : 'حفظ سند القبض'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
