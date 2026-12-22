import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Edit3,
  Gift,
  Loader2,
  Percent,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { formatNumber } from '../lib/format';
import { api } from '../services/apiClient';
import {
  GovernorateConfig,
  OfferAudienceType,
  PriceDiscountOffer,
  Product,
  PromoOffer,
  UserRole,
  getGovernorateLabel,
  getGovernorateNames,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { TableViewSkeleton } from './Skeleton';

interface OffersViewProps {
  token: string;
  userRole: UserRole;
  userGovernorate: string;
  governorates?: GovernorateConfig[];
  products: Product[];
  promos: PromoOffer[];
  discountOffers: PriceDiscountOffer[];
  loading?: boolean;
  initialTab?: 'discounts' | 'gifts';
  onRefresh: () => Promise<void>;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysIso(baseIso: string, days: number): string {
  const d = new Date(`${baseIso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return baseIso;
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

type OfferStatusKey = 'active' | 'expired' | 'upcoming' | 'disabled';

function getOfferStatus(
  isActive: boolean,
  startDate?: string,
  endDate?: string
): { key: OfferStatusKey; label: string } {
  if (!isActive) return { key: 'disabled', label: 'معطّل' };
  const today = getTodayIso();
  if (endDate && endDate < today) return { key: 'expired', label: 'منتهي' };
  if (startDate && startDate > today) return { key: 'upcoming', label: 'قادم' };
  return { key: 'active', label: 'سارٍ' };
}

function StatusBadge({
  status,
}: {
  status: { key: OfferStatusKey; label: string };
}) {
  if (status.key === 'active') {
    return (
      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 whitespace-nowrap">
        <Check className="w-3.5 h-3.5 shrink-0" />
        <span>{status.label}</span>
      </span>
    );
  }
  if (status.key === 'expired') {
    return (
      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 whitespace-nowrap">
        <span>{status.label}</span>
      </span>
    );
  }
  if (status.key === 'upcoming') {
    return (
      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800 whitespace-nowrap">
        <span>{status.label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800 whitespace-nowrap">
      <X className="w-3.5 h-3.5 shrink-0" />
      <span>{status.label}</span>
    </span>
  );
}

export const OffersView: React.FC<OffersViewProps> = ({
  token,
  userRole,
  governorates = [],
  products,
  promos,
  discountOffers,
  loading = false,
  initialTab = 'discounts',
  onRefresh,
}) => {
  const isAdmin = userRole === 'admin';
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);

  const [activeTab, setActiveTab] = useState<'discounts' | 'gifts'>(initialTab);
  const [discountFilter, setDiscountFilter] = useState<'all' | OfferAudienceType>('all');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Deduplicated product list by SKU for clean selection dropdowns
  const uniqueProducts = useMemo(() => {
    const seen = new Map<string, Product>();
    for (const p of products) {
      const key = (p.sku || p.id).trim().toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, p);
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [products]);

  const productBySku = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of uniqueProducts) {
      if (p.sku) {
        map.set(p.sku.trim().toLowerCase(), p);
      }
    }
    return map;
  }, [uniqueProducts]);

  // Bulk date update bar (Price Discounts tab)
  const todayIso = getTodayIso();
  const [bulkScope, setBulkScope] = useState<'all' | OfferAudienceType>('wholesale');
  const [bulkStartDate, setBulkStartDate] = useState(todayIso);
  const [bulkEndDate, setBulkEndDate] = useState(addDaysIso(todayIso, 7));
  const [applyingBulkDates, setApplyingBulkDates] = useState(false);

  // Discount Modal State (Screenshot 1)
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<PriceDiscountOffer | null>(null);
  const [dInvoiceType, setDInvoiceType] = useState<OfferAudienceType>('retail');
  const [dSku, setDSku] = useState('');
  const [dName, setDName] = useState('');
  const [dMinQty, setDMinQty] = useState('1');
  const [dMaxQty, setDMaxQty] = useState('500');
  const [dPercent, setDPercent] = useState('2');
  const [dStartDate, setDStartDate] = useState(todayIso);
  const [dEndDate, setDEndDate] = useState(addDaysIso(todayIso, 7));
  const [dNotes, setDNotes] = useState('');
  const [dGov, setDGov] = useState('الكل');
  const [savingDiscount, setSavingDiscount] = useState(false);

  // Gift Promo Modal State (Screenshot 3)
  const [giftModalOpen, setGiftModalOpen] = useState(false);
  const [editingGift, setEditingGift] = useState<PromoOffer | null>(null);
  const [gCustomerType, setGCustomerType] = useState<OfferAudienceType>('retail');
  const [gProductSku, setGProductSku] = useState('');
  const [gProductName, setGProductName] = useState('');
  const [gSameAsProduct, setGSameAsProduct] = useState(true);
  const [gGiftSku, setGGiftSku] = useState('');
  const [gGiftName, setGGiftName] = useState('');
  const [gRequiredQty, setGRequiredQty] = useState('10');
  const [gGiftQty, setGGiftQty] = useState('1');
  const [gStartDate, setGStartDate] = useState(todayIso);
  const [gEndDate, setGEndDate] = useState(addDaysIso(todayIso, 30));
  const [gGov, setGGov] = useState('الكل');
  const [gNotes, setGNotes] = useState('');
  const [savingGift, setSavingGift] = useState(false);

  // Inline busy / confirm delete states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'discount' | 'gift';
    id: string;
    label: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const retailDiscountsCount = useMemo(
    () => discountOffers.filter((d) => d.invoiceType === 'retail').length,
    [discountOffers]
  );
  const wholesaleDiscountsCount = useMemo(
    () => discountOffers.filter((d) => d.invoiceType === 'wholesale').length,
    [discountOffers]
  );

  const filteredDiscounts = useMemo(() => {
    const list =
      discountFilter === 'all'
        ? discountOffers
        : discountOffers.filter((d) => d.invoiceType === discountFilter);
    return [...list].sort((a, b) => {
      const nameCmp = a.productName.localeCompare(b.productName, 'ar');
      if (nameCmp !== 0) return nameCmp;
      return a.minQty - b.minQty;
    });
  }, [discountOffers, discountFilter]);

  const sortedPromos = useMemo(() => {
    return [...promos].sort((a, b) => {
      const aActive = getOfferStatus(a.isActive, a.startDate, a.endDate).key === 'active' ? 0 : 1;
      const bActive = getOfferStatus(b.isActive, b.startDate, b.endDate).key === 'active' ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [promos]);

  // Helpers for notices
  const flashSuccess = (msg: string) => {
    setErrorMsg(null);
    setSuccessMsg(msg);
  };

  // Discount Modal Handlers
  const openAddDiscount = () => {
    if (!isAdmin) return;
    setEditingDiscount(null);
    setDInvoiceType(discountFilter === 'wholesale' ? 'wholesale' : 'retail');
    const first = uniqueProducts[0];
    setDSku(first?.sku || '');
    setDName(first?.name || '');
    setDMinQty('1');
    setDMaxQty('500');
    setDPercent('2');
    const t = getTodayIso();
    setDStartDate(t);
    setDEndDate(addDaysIso(t, 7));
    setDNotes('');
    setDGov('الكل');
    setErrorMsg(null);
    setDiscountModalOpen(true);
  };

  const openEditDiscount = (offer: PriceDiscountOffer) => {
    if (!isAdmin) return;
    setEditingDiscount(offer);
    setDInvoiceType(offer.invoiceType);
    setDSku(offer.productSku);
    setDName(offer.productName);
    setDMinQty(String(offer.minQty));
    setDMaxQty(String(offer.maxQty));
    setDPercent(String(offer.discountPercent));
    setDStartDate(offer.startDate);
    setDEndDate(offer.endDate);
    setDNotes(offer.notes || '');
    setDGov(offer.governorate || 'الكل');
    setErrorMsg(null);
    setDiscountModalOpen(true);
  };

  const handleSelectDiscountProduct = (skuVal: string) => {
    setDSku(skuVal);
    const match = productBySku.get(skuVal.trim().toLowerCase());
    if (match) setDName(match.name);
  };

  const handleDiscountSkuChange = (val: string) => {
    setDSku(val);
    const match = productBySku.get(val.trim().toLowerCase());
    if (match) setDName(match.name);
  };

  const handleSaveDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setErrorMsg(null);
    const minQty = Math.max(1, Math.round(Number(dMinQty) || 0));
    const maxQty = Math.max(1, Math.round(Number(dMaxQty) || 0));
    const percent = Number(dPercent);

    if (!dSku.trim() || !dName.trim()) {
      setErrorMsg('يرجى تحديد كود المنتج واسم المنتج.');
      return;
    }
    if (maxQty < minQty) {
      setErrorMsg('الحد الأعلى للكمية (إلى) يجب أن يكون أكبر من أو يساوي الحد الأدنى (من).');
      return;
    }
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
      setErrorMsg('يرجى إدخال نسبة تخفيض صحيحة بين 0.1% و 100%.');
      return;
    }
    if (!dStartDate || !dEndDate || dEndDate < dStartDate) {
      setErrorMsg('تاريخ نهاية العرض يجب أن يكون بعد أو مساوياً لتاريخ البداية.');
      return;
    }

    setSavingDiscount(true);
    try {
      const payload = {
        invoiceType: dInvoiceType,
        productSku: dSku.trim(),
        productName: dName.trim(),
        minQty,
        maxQty,
        discountPercent: percent,
        startDate: dStartDate,
        endDate: dEndDate,
        notes: dNotes.trim(),
        governorate: dGov,
      };
      if (editingDiscount) {
        await api.updateDiscountOffer(token, editingDiscount.id, payload);
        flashSuccess('تم تحديث عرض التخفيض بنجاح.');
      } else {
        await api.createDiscountOffer(token, payload);
        flashSuccess('تمت إضافة عرض التخفيض بنجاح.');
      }
      await onRefresh();
      setDiscountModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ عرض التخفيض.');
    } finally {
      setSavingDiscount(false);
    }
  };

  const handleToggleDiscountActive = async (offer: PriceDiscountOffer) => {
    if (!isAdmin) return;
    setBusyId(offer.id);
    setErrorMsg(null);
    try {
      await api.updateDiscountOffer(token, offer.id, { isActive: !offer.isActive });
      await onRefresh();
      flashSuccess(offer.isActive ? 'تم تعطيل عرض التخفيض.' : 'تم تفعيل عرض التخفيض.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تغيير حالة العرض.');
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyBulkDates = async () => {
    if (!isAdmin) return;
    if (!bulkStartDate || !bulkEndDate || bulkEndDate < bulkStartDate) {
      setErrorMsg('يرجى اختيار فترة تاريخ صالحة (تاريخ النهاية بعد البداية).');
      return;
    }
    setApplyingBulkDates(true);
    setErrorMsg(null);
    try {
      const res = await api.bulkUpdateDiscountOfferDates(token, {
        scope: bulkScope,
        startDate: bulkStartDate,
        endDate: bulkEndDate,
      });
      await onRefresh();
      flashSuccess(`تم تطبيق التاريخ الجديد على ${formatNumber(res.updatedCount)} عرض بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تطبيق التاريخ على العروض.');
    } finally {
      setApplyingBulkDates(false);
    }
  };

  // Gift Modal Handlers
  const openAddGift = () => {
    if (!isAdmin) return;
    setEditingGift(null);
    setGCustomerType('retail');
    const first = uniqueProducts[0];
    setGProductSku(first?.sku || '');
    setGProductName(first?.name || '');
    setGSameAsProduct(true);
    setGGiftSku(first?.sku || '');
    setGGiftName(first?.name || '');
    setGRequiredQty('10');
    setGGiftQty('1');
    const t = getTodayIso();
    setGStartDate(t);
    setGEndDate(addDaysIso(t, 30));
    setGGov('الكل');
    setGNotes('');
    setErrorMsg(null);
    setGiftModalOpen(true);
  };

  const openEditGift = (pr: PromoOffer) => {
    if (!isAdmin) return;
    setEditingGift(pr);
    setGCustomerType(pr.customerType || 'retail');
    const prodSku = pr.productSku || '';
    const prodName = pr.productName || pr.title || '';
    const giftSku = pr.giftProductSku || prodSku;
    const giftName = pr.giftProductName || pr.giftText || prodName;
    setGProductSku(prodSku);
    setGProductName(prodName);
    const same =
      (!prodSku && !giftSku ? prodName === giftName : prodSku === giftSku && prodName === giftName);
    setGSameAsProduct(same);
    setGGiftSku(giftSku);
    setGGiftName(giftName);
    setGRequiredQty(String(pr.requiredQty || 10));
    setGGiftQty(String(pr.giftQty || 1));
    const t = getTodayIso();
    setGStartDate(pr.startDate || t);
    setGEndDate(pr.endDate || addDaysIso(t, 30));
    setGGov(pr.governorate || 'الكل');
    setGNotes(pr.notes || '');
    setErrorMsg(null);
    setGiftModalOpen(true);
  };

  const handleSelectGiftSourceProduct = (skuVal: string) => {
    setGProductSku(skuVal);
    const match = productBySku.get(skuVal.trim().toLowerCase());
    if (match) {
      setGProductName(match.name);
      if (gSameAsProduct) {
        setGGiftSku(match.sku);
        setGGiftName(match.name);
      }
    }
  };

  const handleSelectGiftItemProduct = (skuVal: string) => {
    setGGiftSku(skuVal);
    const match = productBySku.get(skuVal.trim().toLowerCase());
    if (match) {
      setGGiftName(match.name);
    }
  };

  const handleSaveGift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setErrorMsg(null);
    const pName = gProductName.trim();
    const pSku = gProductSku.trim();
    const effGiftSku = gSameAsProduct ? pSku : gGiftSku.trim();
    const effGiftName = gSameAsProduct ? pName : gGiftName.trim();
    const reqQty = Math.max(1, Math.round(Number(gRequiredQty) || 1));
    const gQty = Math.max(1, Math.round(Number(gGiftQty) || 1));

    if (!pName || !effGiftName) {
      setErrorMsg('يرجى تحديد المنتج المطلوب شراؤه والمنتج المقدم كهدية.');
      return;
    }
    if (gStartDate && gEndDate && gEndDate < gStartDate) {
      setErrorMsg('تاريخ نهاية العرض يجب أن يكون بعد أو مساوياً لتاريخ البداية.');
      return;
    }

    const condText =
      effGiftName !== pName
        ? `كل ${reqQty} قطعة هدية ${gQty} قطعة من (${effGiftName})`
        : `كل ${reqQty} قطعة هدية ${gQty} قطعة`;

    setSavingGift(true);
    try {
      const payload = {
        title: pName,
        conditionText: condText,
        giftText: effGiftName,
        governorate: gGov,
        customerType: gCustomerType,
        productSku: pSku,
        productName: pName,
        giftProductSku: effGiftSku,
        giftProductName: effGiftName,
        requiredQty: reqQty,
        giftQty: gQty,
        startDate: gStartDate,
        endDate: gEndDate,
        notes: gNotes.trim(),
      };
      if (editingGift) {
        await api.updatePromoOffer(token, editingGift.id, payload);
        flashSuccess('تم تحديث عرض الهدية الترويجية بنجاح.');
      } else {
        await api.createPromoOffer(token, payload);
        flashSuccess('تمت إضافة عرض الهدية الترويجية بنجاح.');
      }
      await onRefresh();
      setGiftModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ عرض الهدية.');
    } finally {
      setSavingGift(false);
    }
  };

  const handleStepGiftOffer = async (
    pr: PromoOffer,
    field: 'requiredQty' | 'giftQty',
    delta: number
  ) => {
    if (!isAdmin) return;
    const currentVal =
      field === 'requiredQty' ? pr.requiredQty || 1 : pr.giftQty || 1;
    const nextVal = Math.max(1, currentVal + delta);
    if (nextVal === currentVal) return;

    setBusyId(pr.id);
    setErrorMsg(null);
    try {
      await api.updatePromoOffer(token, pr.id, {
        [field]: nextVal,
      });
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث الكمية.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleGiftActive = async (pr: PromoOffer) => {
    if (!isAdmin) return;
    setBusyId(pr.id);
    setErrorMsg(null);
    try {
      await api.updatePromoOffer(token, pr.id, { isActive: !pr.isActive });
      await onRefresh();
      flashSuccess(pr.isActive ? 'تم تعطيل عرض الهدية.' : 'تم تفعيل عرض الهدية.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تغيير حالة العرض.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      if (deleteTarget.type === 'discount') {
        await api.deleteDiscountOffer(token, deleteTarget.id);
        flashSuccess('تم حذف عرض التخفيض بنجاح.');
      } else {
        await api.deletePromoOffer(token, deleteTarget.id);
        flashSuccess('تم حذف عرض الهدية بنجاح.');
      }
      await onRefresh();
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف العرض.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && promos.length === 0 && discountOffers.length === 0) {
    return <TableViewSkeleton rows={7} cols={7} showToolbar />;
  }

  return (
    <div className="space-y-4">
      {/* Alerts */}
      {errorMsg && !discountModalOpen && !giftModalOpen && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs sm:text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs sm:text-sm text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Card Shell matching Screenshots 2 & 3 */}
      <div
        className={`bg-white dark:bg-slate-900 rounded-2xl shadow-sm border ${
          activeTab === 'gifts'
            ? 'border-amber-200 dark:border-amber-800/60'
            : 'border-emerald-200 dark:border-emerald-800/60'
        } overflow-hidden`}
      >
        {/* Top Segmented Tabs + Primary Add Action */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('discounts');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'discounts'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Percent className="w-4 h-4 shrink-0" />
              <span>عروض تخفيضات الأسعار % (مفرد / جملة)</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums ${
                  activeTab === 'discounts'
                    ? 'bg-white/25 text-white'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                }`}
              >
                {formatNumber(discountOffers.length)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('gifts');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'gifts'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Gift className="w-4 h-4 shrink-0" />
              <span>عروض الهدايا الترويجية</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums ${
                  activeTab === 'gifts'
                    ? 'bg-white/25 text-white'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {formatNumber(promos.length)}
              </span>
            </button>
          </div>

          {isAdmin &&
            (activeTab === 'discounts' ? (
              <button
                type="button"
                onClick={openAddDiscount}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>إضافة تخفيض %</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={openAddGift}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-500 hover:bg-amber-600 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>إضافة هدية</span>
              </button>
            ))}
        </div>

        {/* ═══════════════════ TAB 1: Price Discounts % ═══════════════════ */}
        {activeTab === 'discounts' && (
          <div className="p-4 space-y-4">
            {/* Green Informational Banner */}
            <div className="flex items-start sm:items-center gap-2.5 px-4 py-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
              <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
              <p className="font-medium leading-relaxed">
                تُطبق هذه التخفيضات كنسبة مئوية من سعر القطعة عند طلب الكمية المحددة (محددة من قبل
                الأدمن فقط، ولا تُحسب كهدايا): عروض <strong className="font-bold">المفرد</strong>{' '}
                لفواتير المفرد فقط، وعروض <strong className="font-bold">الجملة</strong> لفواتير
                الجملة فقط خلال فترة التاريخ المحددة.
              </p>
            </div>

            {/* Filter Pills + Bulk Date Applicator Bar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDiscountFilter('all')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    discountFilter === 'all'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                  }`}
                >
                  الكل ({formatNumber(discountOffers.length)})
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountFilter('retail')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    discountFilter === 'retail'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 hover:bg-blue-100'
                  }`}
                >
                  مفرد فقط ({formatNumber(retailDiscountsCount)})
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountFilter('wholesale')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    discountFilter === 'wholesale'
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-purple-50/70 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800 hover:bg-purple-100'
                  }`}
                >
                  جملة فقط ({formatNumber(wholesaleDiscountsCount)})
                </button>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-2xl bg-purple-50/50 dark:bg-purple-950/20 border border-purple-200 dark:border-purple-800/70">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-purple-700 dark:text-purple-300 whitespace-nowrap">
                    <Calendar className="w-3.5 h-3.5 shrink-0" />
                    <span>تحديد فترة العرض:</span>
                  </span>

                  <select
                    value={bulkScope}
                    onChange={(e) => setBulkScope(e.target.value as 'all' | OfferAudienceType)}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    <option value="wholesale">عروض الجملة</option>
                    <option value="retail">عروض المفرد</option>
                    <option value="all">كل العروض</option>
                  </select>

                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <span>من:</span>
                    <input
                      type="date"
                      dir="ltr"
                      value={bulkStartDate}
                      onChange={(e) => setBulkStartDate(e.target.value)}
                      className="px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <span>إلى:</span>
                    <input
                      type="date"
                      dir="ltr"
                      value={bulkEndDate}
                      onChange={(e) => setBulkEndDate(e.target.value)}
                      className="px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={applyingBulkDates || discountOffers.length === 0}
                    onClick={handleApplyBulkDates}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
                  >
                    {applyingBulkDates && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                    <span>تطبيق التاريخ</span>
                  </button>
                </div>
              )}
            </div>

            {/* Discounts Table */}
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-2xl">
              {filteredDiscounts.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Percent className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    لا توجد عروض تخفيضات أسعار مضافة حالياً.
                  </p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={openAddDiscount}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة أول عرض تخفيض</span>
                    </button>
                  )}
                </div>
              ) : (
                <table className="w-full text-right border-collapse text-xs sm:text-sm min-w-[820px]">
                  <thead>
                    <tr className="bg-[#fdf1e2] dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 border-b border-amber-200/80 dark:border-slate-700">
                      <th rowSpan={2} className="py-2.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        كود المنتج
                      </th>
                      <th rowSpan={2} className="py-2.5 px-4 font-bold whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        اسم المنتج
                      </th>
                      <th colSpan={2} className="py-1.5 px-3 font-bold text-center border-b border-l border-amber-200/60 dark:border-slate-700">
                        العدد المطلوب
                      </th>
                      <th rowSpan={2} className="py-2.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        نسبة التخفيض
                      </th>
                      <th rowSpan={2} className="py-2.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        النوع
                      </th>
                      <th rowSpan={2} className="py-2.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        فترة العرض (من — إلى)
                      </th>
                      <th rowSpan={2} className="py-2.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        الحالة
                      </th>
                      {isAdmin && (
                        <th rowSpan={2} className="py-2.5 px-3 font-bold text-center whitespace-nowrap">
                          الإجراءات
                        </th>
                      )}
                    </tr>
                    <tr className="bg-[#fdf1e2] dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 border-b border-amber-200/80 dark:border-slate-700 text-xs">
                      <th className="py-1.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        من
                      </th>
                      <th className="py-1.5 px-3 font-bold text-center whitespace-nowrap border-l border-amber-200/60 dark:border-slate-700">
                        إلى
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {filteredDiscounts.map((offer) => {
                      const status = getOfferStatus(offer.isActive, offer.startDate, offer.endDate);
                      const isWholesale = offer.invoiceType === 'wholesale';
                      const isRowBusy = busyId === offer.id;
                      return (
                        <tr
                          key={offer.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-3 text-center font-mono text-xs text-sky-600 dark:text-sky-400 font-semibold whitespace-nowrap">
                            {offer.productSku}
                          </td>
                          <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100">
                            <div>{offer.productName}</div>
                            {offer.governorate && offer.governorate !== 'الكل' && (
                              <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                فرع {getGovernorateLabel(offer.governorate, governorates)}
                              </span>
                            )}
                            {offer.notes && (
                              <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 mt-0.5">
                                {offer.notes}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                            {formatNumber(offer.minQty)} قطعة
                          </td>
                          <td className="py-3 px-3 text-center font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                            {formatNumber(offer.maxQty)} قطعة
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-extrabold text-white font-mono tabular-nums ${
                                isWholesale ? 'bg-purple-600' : 'bg-blue-600'
                              }`}
                            >
                              {offer.discountPercent}%
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-3 py-1 rounded-lg text-xs font-bold border ${
                                isWholesale
                                  ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
                                  : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                              }`}
                            >
                              {isWholesale ? 'جملة' : 'مفرد'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <div className="inline-flex flex-col text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums leading-snug">
                              <span dir="ltr">من: {offer.startDate}</span>
                              <span dir="ltr">إلى: {offer.endDate}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <StatusBadge status={status} />
                          </td>
                          {isAdmin && (
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <div className="inline-flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => openEditDiscount(offer)}
                                  title="تعديل العرض"
                                  className="p-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 dark:text-amber-300 dark:border-amber-800 cursor-pointer disabled:opacity-50"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => handleToggleDiscountActive(offer)}
                                  title={offer.isActive ? 'تعطيل العرض' : 'تفعيل العرض'}
                                  className={`p-2 rounded-lg border cursor-pointer disabled:opacity-50 ${
                                    offer.isActive
                                      ? 'bg-purple-50 hover:bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:hover:bg-purple-900/60 dark:text-purple-300 dark:border-purple-800'
                                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-800'
                                  }`}
                                >
                                  {offer.isActive ? (
                                    <X className="w-3.5 h-3.5" />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() =>
                                    setDeleteTarget({
                                      type: 'discount',
                                      id: offer.id,
                                      label: `${offer.productName} (${offer.discountPercent}%)`,
                                    })
                                  }
                                  title="حذف العرض"
                                  className="p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 dark:bg-red-950/40 dark:hover:bg-red-900/60 dark:text-red-400 dark:border-red-800 cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* ═══════════════════ TAB 2: Promotional Gift Offers ═══════════════════ */}
        {activeTab === 'gifts' && (
          <div className="overflow-x-auto">
            {sortedPromos.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Gift className="w-8 h-8 mx-auto text-amber-300 dark:text-amber-700" />
                <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                  لا توجد عروض هدايا ترويجية مضافة حالياً.
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={openAddGift}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة أول عرض هدية</span>
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full text-right border-collapse text-xs sm:text-sm min-w-[920px]">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                    <th className="py-3 px-4 font-bold whitespace-nowrap">المنتج المطلوب شراؤه</th>
                    <th className="py-3 px-4 font-bold whitespace-nowrap">المنتج المقدم كهدية</th>
                    <th className="py-3 px-4 font-bold whitespace-nowrap">الشرط المراد تحقيقه</th>
                    <th className="py-3 px-3 font-bold text-center whitespace-nowrap">نوع الزبون</th>
                    <th className="py-3 px-3 font-bold text-center whitespace-nowrap">الكمية المشروطة</th>
                    <th className="py-3 px-3 font-bold text-center whitespace-nowrap">كمية الهدية (بالقطع)</th>
                    <th className="py-3 px-3 font-bold text-center whitespace-nowrap">تاريخ التنفيذ</th>
                    <th className="py-3 px-3 font-bold text-center whitespace-nowrap">الحالة</th>
                    {isAdmin && (
                      <th className="py-3 px-3 font-bold text-center whitespace-nowrap">إجراءات</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {sortedPromos.map((pr) => {
                    const status = getOfferStatus(pr.isActive, pr.startDate, pr.endDate);
                    const isWholesale = pr.customerType === 'wholesale';
                    const isRowBusy = busyId === pr.id;
                    const displayProdName = pr.productName || pr.title;
                    const displayProdSku = pr.productSku || '';
                    const displayGiftName = pr.giftProductName || pr.giftText;
                    const displayGiftSku = pr.giftProductSku || displayProdSku;
                    const reqQty = pr.requiredQty;
                    const giftQty = pr.giftQty;

                    return (
                      <tr
                        key={pr.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-start gap-2">
                            <Sparkles className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                            <div>
                              <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                {displayProdName}
                              </div>
                              {displayProdSku && (
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                  كود : {displayProdSku}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-start gap-2">
                            <Gift className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <div>
                              <div className="font-bold text-amber-700 dark:text-amber-400 leading-snug">
                                {displayGiftName}
                              </div>
                              {displayGiftSku && (
                                <div className="text-[11px] font-mono text-amber-600/80 dark:text-amber-400/80 mt-0.5">
                                  كود : {displayGiftSku}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-bold text-amber-700 dark:text-amber-400">
                          {pr.conditionText}
                        </td>
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          {pr.customerType ? (
                            <span
                              className={`inline-flex items-center px-3 py-1 rounded-lg text-xs font-bold border ${
                                isWholesale
                                  ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
                                  : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                              }`}
                            >
                              {isWholesale ? 'جملة' : 'مفرد'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              الكل
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          {reqQty !== undefined ? (
                            isAdmin ? (
                              <div className="inline-flex items-center gap-1" dir="ltr">
                                <button
                                  type="button"
                                  disabled={isRowBusy || reqQty <= 1}
                                  onClick={() => handleStepGiftOffer(pr, 'requiredQty', -1)}
                                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm cursor-pointer disabled:opacity-40"
                                >
                                  -
                                </button>
                                <span
                                  dir="rtl"
                                  className="px-2.5 py-1 min-w-[68px] rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 tabular-nums"
                                >
                                  {formatNumber(reqQty)} قطعة
                                </span>
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => handleStepGiftOffer(pr, 'requiredQty', 1)}
                                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm cursor-pointer disabled:opacity-40"
                                >
                                  +
                                </button>
                              </div>
                            ) : (
                              <span className="inline-block px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                                {formatNumber(reqQty)} قطعة
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          {giftQty !== undefined ? (
                            isAdmin ? (
                              <div className="inline-flex items-center gap-1" dir="ltr">
                                <button
                                  type="button"
                                  disabled={isRowBusy || giftQty <= 1}
                                  onClick={() => handleStepGiftOffer(pr, 'giftQty', -1)}
                                  className="w-7 h-7 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-bold text-sm cursor-pointer disabled:opacity-40"
                                >
                                  -
                                </button>
                                <span
                                  dir="rtl"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 min-w-[74px] justify-center rounded-lg bg-amber-500 text-white text-xs font-bold tabular-nums shadow-sm"
                                >
                                  <Gift className="w-3 h-3 shrink-0" />
                                  <span>{formatNumber(giftQty)} قطعة</span>
                                </span>
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => handleStepGiftOffer(pr, 'giftQty', 1)}
                                  className="w-7 h-7 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-bold text-sm cursor-pointer disabled:opacity-40"
                                >
                                  +
                                </button>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-500 text-white text-xs font-bold tabular-nums">
                                <Gift className="w-3 h-3 shrink-0" />
                                <span>{formatNumber(giftQty)} قطعة</span>
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          {pr.startDate || pr.endDate ? (
                            <div className="inline-flex flex-col text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums leading-snug">
                              {pr.startDate && <span dir="ltr">من: {pr.startDate}</span>}
                              {pr.endDate && <span dir="ltr">إلى: {pr.endDate}</span>}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">مفتوح</span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          <StatusBadge status={status} />
                        </td>
                        {isAdmin && (
                          <td className="py-3.5 px-3 text-center whitespace-nowrap">
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => openEditGift(pr)}
                                title="تعديل عرض الهدية"
                                className="p-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 dark:text-amber-300 dark:border-amber-800 cursor-pointer disabled:opacity-50"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => handleToggleGiftActive(pr)}
                                title={pr.isActive ? 'تعطيل العرض' : 'تفعيل العرض'}
                                className={`p-2 rounded-lg border cursor-pointer disabled:opacity-50 ${
                                  pr.isActive
                                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                }`}
                              >
                                {pr.isActive ? (
                                  <X className="w-3.5 h-3.5" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() =>
                                  setDeleteTarget({
                                    type: 'gift',
                                    id: pr.id,
                                    label: displayProdName,
                                  })
                                }
                                title="حذف عرض الهدية"
                                className="p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 dark:bg-red-950/40 dark:hover:bg-red-900/60 dark:text-red-400 dark:border-red-800 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* ═══════════════ MODAL 1: Add/Edit Price Discount % (Screenshot 1) ═══════════════ */}
      {discountModalOpen && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDiscountModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveDiscount}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl max-w-md w-full p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                  <Percent className="w-5 h-5" />
                </div>
                <h3 className="font-display font-extrabold text-base sm:text-lg text-emerald-700 dark:text-emerald-400">
                  {editingDiscount ? 'تعديل عرض تخفيض سعر (%)' : 'إضافة عرض تخفيض سعر (%)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDiscountModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Invoice Type Toggle */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                نوع الفاتورة المشمولة بالعرض (محددة من قبل الأدمن فقط)
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDInvoiceType('retail')}
                  className={`py-2.5 px-3 rounded-xl text-sm font-bold transition-all cursor-pointer border ${
                    dInvoiceType === 'retail'
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  مفرد فقط
                </button>
                <button
                  type="button"
                  onClick={() => setDInvoiceType('wholesale')}
                  className={`py-2.5 px-3 rounded-xl text-sm font-bold transition-all cursor-pointer border ${
                    dInvoiceType === 'wholesale'
                      ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  جملة فقط
                </button>
              </div>
            </div>

            {/* Product Picker Card */}
            <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/30 space-y-3">
              <div>
                <label className="block text-xs font-bold text-emerald-700 dark:text-emerald-400 mb-1.5">
                  اختيار المنتج من القائمة (أو إدخال الكود مباشرة)
                </label>
                <select
                  value={productBySku.has(dSku.trim().toLowerCase()) ? dSku : ''}
                  onChange={(e) => {
                    if (e.target.value) handleSelectDiscountProduct(e.target.value);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  <option value="">— اختر منتجاً من القائمة —</option>
                  {uniqueProducts.map((p) => (
                    <option key={p.id} value={p.sku}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    كود المنتج
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={dSku}
                    onChange={(e) => handleDiscountSkuChange(e.target.value)}
                    placeholder="30014880"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    اسم المنتج
                  </label>
                  <input
                    type="text"
                    required
                    value={dName}
                    onChange={(e) => setDName(e.target.value)}
                    placeholder="قشطة وردية 90 غم"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* Qty Range + Discount % Row */}
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  من (قطعة)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  dir="ltr"
                  value={dMinQty}
                  onChange={(e) => setDMinQty(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-center tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  إلى (قطعة)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  dir="ltr"
                  value={dMaxQty}
                  onChange={(e) => setDMaxQty(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-center tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  نسبة التخفيض %
                </label>
                <input
                  type="number"
                  required
                  min={0.1}
                  max={100}
                  step="any"
                  dir="ltr"
                  value={dPercent}
                  onChange={(e) => setDPercent(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-extrabold text-center tabular-nums text-emerald-600 dark:text-emerald-400"
                />
              </div>
            </div>

            {/* Date Range Row */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>تاريخ بداية العرض</span>
                </label>
                <input
                  type="date"
                  required
                  dir="ltr"
                  value={dStartDate}
                  onChange={(e) => setDStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>تاريخ نهاية العرض</span>
                </label>
                <input
                  type="date"
                  required
                  dir="ltr"
                  value={dEndDate}
                  onChange={(e) => setDEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Contextual Info Box */}
            <div
              className={`p-3 rounded-xl border text-center text-xs font-bold leading-relaxed ${
                dInvoiceType === 'retail'
                  ? 'bg-blue-50/80 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
                  : 'bg-purple-50/80 border-purple-200 text-purple-800 dark:bg-purple-950/40 dark:border-purple-800 dark:text-purple-200'
              }`}
            >
              {dInvoiceType === 'retail'
                ? 'النوع: مفرد فقط (يُطبّق التخفيض على سعر القطعة الواحدة في فواتير المفرد فقط)'
                : 'النوع: جملة فقط (يُطبّق التخفيض على سعر القطعة الواحدة في فواتير الجملة فقط)'}
            </div>

            {/* Scope + Notes */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  نطاق المحافظة
                </label>
                <select
                  value={dGov}
                  onChange={(e) => setDGov(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="الكل">كل المحافظات</option>
                  {govNames.map((g) => (
                    <option key={g} value={g}>
                      {getGovernorateLabel(g, governorates)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  value={dNotes}
                  onChange={(e) => setDNotes(e.target.value)}
                  placeholder="ملاحظات إضافية..."
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            {/* Footer Actions */}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="submit"
                disabled={savingDiscount}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold shadow-sm cursor-pointer transition-colors"
              >
                {savingDiscount ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Check className="w-4 h-4 shrink-0" />
                )}
                <span>{editingDiscount ? 'حفظ التعديلات' : 'إضافة التخفيض'}</span>
              </button>
              <button
                type="button"
                onClick={() => setDiscountModalOpen(false)}
                className="py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-bold cursor-pointer transition-colors"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ═══════════════ MODAL 2: Add/Edit Promotional Gift Offer ═══════════════ */}
      {giftModalOpen && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setGiftModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveGift}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl max-w-md w-full p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <Gift className="w-5 h-5" />
                </div>
                <h3 className="font-display font-extrabold text-base sm:text-lg text-amber-700 dark:text-amber-400">
                  {editingGift ? 'تعديل عرض هدية ترويجية' : 'إضافة عرض هدية ترويجية'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setGiftModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Customer Type Toggle */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                نوع الزبون المشمول بعرض الهدية
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setGCustomerType('retail')}
                  className={`py-2.5 px-3 rounded-xl text-sm font-bold transition-all cursor-pointer border ${
                    gCustomerType === 'retail'
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  مفرد
                </button>
                <button
                  type="button"
                  onClick={() => setGCustomerType('wholesale')}
                  className={`py-2.5 px-3 rounded-xl text-sm font-bold transition-all cursor-pointer border ${
                    gCustomerType === 'wholesale'
                      ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  جملة
                </button>
              </div>
            </div>

            {/* Source Product */}
            <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/30 space-y-2.5">
              <label className="block text-xs font-bold text-amber-700 dark:text-amber-400">
                المنتج المطلوب شراؤه
              </label>
              <select
                value={productBySku.has(gProductSku.trim().toLowerCase()) ? gProductSku : ''}
                onChange={(e) => {
                  if (e.target.value) handleSelectGiftSourceProduct(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold"
              >
                <option value="">— اختر منتجاً من القائمة —</option>
                {uniqueProducts.map((p) => (
                  <option key={p.id} value={p.sku}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={gProductSku}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGProductSku(val);
                    const match = productBySku.get(val.trim().toLowerCase());
                    if (match) setGProductName(match.name);
                    if (gSameAsProduct) {
                      setGGiftSku(val);
                      if (match) setGGiftName(match.name);
                    }
                  }}
                  placeholder="كود المنتج"
                  className="px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
                <input
                  type="text"
                  required
                  value={gProductName}
                  onChange={(e) => {
                    setGProductName(e.target.value);
                    if (gSameAsProduct) setGGiftName(e.target.value);
                  }}
                  placeholder="اسم المنتج"
                  className="px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                />
              </div>
            </div>

            {/* Gift Product */}
            <div className="p-3.5 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-amber-800 dark:text-amber-300">
                  المنتج المقدم كهدية
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gSameAsProduct}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setGSameAsProduct(checked);
                      if (checked) {
                        setGGiftSku(gProductSku);
                        setGGiftName(gProductName);
                      }
                    }}
                    className="rounded border-amber-400 text-amber-600"
                  />
                  <span>نفس المنتج</span>
                </label>
              </div>
              {!gSameAsProduct && (
                <>
                  <select
                    value={productBySku.has(gGiftSku.trim().toLowerCase()) ? gGiftSku : ''}
                    onChange={(e) => {
                      if (e.target.value) handleSelectGiftItemProduct(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-200 dark:border-slate-700 text-sm font-bold"
                  >
                    <option value="">— اختر منتج الهدية —</option>
                    {uniqueProducts.map((p) => (
                      <option key={p.id} value={p.sku}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={gGiftSku}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGGiftSku(val);
                        const match = productBySku.get(val.trim().toLowerCase());
                        if (match) setGGiftName(match.name);
                      }}
                      placeholder="كود الهدية"
                      className="px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-200 dark:border-slate-700 text-xs font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={gGiftName}
                      onChange={(e) => setGGiftName(e.target.value)}
                      placeholder="اسم منتج الهدية"
                      className="px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-200 dark:border-slate-700 text-xs font-bold"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Required Qty & Gift Qty */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الكمية المشروطة (قطعة)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  dir="ltr"
                  value={gRequiredQty}
                  onChange={(e) => setGRequiredQty(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-center tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-amber-700 dark:text-amber-400 mb-1">
                  كمية الهدية (بالقطع)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  dir="ltr"
                  value={gGiftQty}
                  onChange={(e) => setGGiftQty(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm font-extrabold text-center tabular-nums text-amber-700 dark:text-amber-300"
                />
              </div>
            </div>

            {/* Live Condition Preview */}
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-center text-xs font-bold text-amber-800 dark:text-amber-200">
              {`الشرط: كل ${gRequiredQty || 1} قطعة هدية ${gGiftQty || 1} قطعة${
                !gSameAsProduct && gGiftName.trim() ? ` من (${gGiftName.trim()})` : ''
              }`}
            </div>

            {/* Date Range */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>من تاريخ</span>
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={gStartDate}
                  onChange={(e) => setGStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span>إلى تاريخ</span>
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={gEndDate}
                  onChange={(e) => setGEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                نطاق المحافظة
              </label>
              <select
                value={gGov}
                onChange={(e) => setGGov(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm"
              >
                <option value="الكل">كل المحافظات</option>
                {govNames.map((g) => (
                  <option key={g} value={g}>
                    {getGovernorateLabel(g, governorates)}
                  </option>
                ))}
              </select>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="submit"
                disabled={savingGift}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white text-sm font-bold shadow-sm cursor-pointer transition-colors"
              >
                {savingGift ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Check className="w-4 h-4 shrink-0" />
                )}
                <span>{editingGift ? 'حفظ التعديلات' : 'إضافة الهدية'}</span>
              </button>
              <button
                type="button"
                onClick={() => setGiftModalOpen(false)}
                className="py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-bold cursor-pointer transition-colors"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.type === 'discount' ? 'حذف عرض التخفيض' : 'حذف عرض الهدية الترويجية'}
        message={
          deleteTarget
            ? `هل تريد حذف العرض الخاص بـ "${deleteTarget.label}" نهائياً؟`
            : ''
        }
        confirmLabel="حذف العرض"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
