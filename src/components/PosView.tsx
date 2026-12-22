import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Minus, Package, Plus, Receipt, Search, ShieldCheck, ShoppingBag, Store, Trash2, UserCheck } from 'lucide-react';
import { getCustomerRemainingDebt } from '../lib/customerDebt';
import { formatIqd, formatNumber, formatPieceWeight } from '../lib/format';
import { api } from '../services/apiClient';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useProgressiveRender } from '../hooks/useProgressiveRender';
import {
  AppUser,
  Customer,
  DebtRecord,
  FIELD_LIMITS,
  Governorate,
  GovernorateConfig,
  Invoice,
  InvoiceLineItem,
  PRODUCT_CATEGORIES,
  Product,
  UserRole,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { ProductImage } from './ProductImage';
import { PosSkeleton } from './Skeleton';

export function normalizeGov(
  val?: string,
  governorates?: GovernorateConfig[]
): Governorate | '' {
  return normalizeGovName(val, governorates);
}

export function getProductPricing(prod: Product, customerType?: string) {
  const isWholesale = (customerType || '').trim() === 'جملة';
  const upc = Math.max(1, prod.unitsPerCarton || 1);

  let retailPiece = prod.retailPiecePrice ?? 0;
  let wholesalePiece = prod.wholesalePiecePrice ?? 0;

  // Infer from salePrice if specific piece prices are not set
  if (retailPiece <= 0 && wholesalePiece <= 0) {
    if (prod.salePrice > 0) {
      if (upc > 1 && prod.salePrice >= 1000) {
        retailPiece = Math.round((prod.salePrice / upc) * 100) / 100;
      } else {
        retailPiece = prod.salePrice;
      }
      wholesalePiece = retailPiece;
    }
  } else if (retailPiece <= 0 && wholesalePiece > 0) {
    retailPiece = wholesalePiece;
  } else if (wholesalePiece <= 0 && retailPiece > 0) {
    wholesalePiece = retailPiece;
  }

  const piecePrice = isWholesale ? wholesalePiece : retailPiece;
  const cartonPrice = Math.round(piecePrice * upc * 100) / 100;

  return {
    isWholesale,
    piecePrice,
    cartonPrice,
    upc,
    retailPiece,
    wholesalePiece,
  };
}

interface PosViewProps {
  token: string;
  userRole?: UserRole;
  userGovernorate?: string;
  governorates?: GovernorateConfig[];
  users?: AppUser[];
  products: Product[];
  customers: Customer[];
  debts?: DebtRecord[];
  loading?: boolean;
  initialCustomerId?: string | null;
  onClearInitialCustomer?: () => void;
  nextInvoiceNumber: string;
  onRefresh: () => Promise<void>;
  onInvoiceCreated: (invoice: Invoice) => void;
}

export const PosView: React.FC<PosViewProps> = ({
  token,
  userRole,
  userGovernorate,
  governorates = [],
  users = [],
  products,
  customers,
  debts = [],
  loading = false,
  initialCustomerId,
  onClearInitialCustomer,
  nextInvoiceNumber,
  onRefresh,
  onInvoiceCreated,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const isAdmin = userRole === 'admin';
  const isRepOrSupervisor = userRole === 'rep' || userRole === 'supervisor';
  const defaultZone = normalizeGovName(userGovernorate, governorates) || 'تكريت';
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [categoryFilter, setCategoryFilter] = useState<string>('الكل');
  const [inStockOnly, setInStockOnly] = useState<boolean>(true);
  const effectiveInStockOnly = isRepOrSupervisor || inStockOnly;
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
    if (initialCustomerId) return initialCustomerId;
    const stored = localStorage.getItem('pos_selected_customer_id');
    if (stored) {
      localStorage.removeItem('pos_selected_customer_id');
      return stored;
    }
    return 'walk_in';
  });
  const [walkInName, setWalkInName] = useState('زبون نقدي مباشر');
  const [walkInZone, setWalkInZone] = useState<string>(defaultZone);
  const [adminGov, setAdminGov] = useState<Governorate>(defaultZone);
  const [adminRepId, setAdminRepId] = useState<string>('');
  const [cart, setCart] = useState<InvoiceLineItem[]>([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [cardCartons, setCardCartons] = useState<number>(0);
  const [cardPieces, setCardPieces] = useState<number>(1);

  const debtByCustomerId = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of customers) {
      map.set(c.id, getCustomerRemainingDebt(c, debts, governorates));
    }
    return map;
  }, [customers, debts, governorates]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const selectedCustomerDebt = useMemo(() => {
    if (!selectedCustomer) return 0;
    return debtByCustomerId.get(selectedCustomer.id) ?? Math.max(0, Number(selectedCustomer.balance) || 0);
  }, [selectedCustomer, debtByCustomerId]);

  // Active branch warehouse determined by Admin's selected governorate or selected customer's governorate
  const activeBranchGov: Governorate = useMemo(() => {
    if (selectedCustomer) {
      const g = normalizeGovName(selectedCustomer.zone, governorates);
      if (g) return g;
    }
    if (isAdmin) return adminGov;
    const gWalk = normalizeGovName(walkInZone, governorates);
    if (gWalk) return gWalk;
    const gUser = normalizeGovName(userGovernorate, governorates);
    if (gUser) return gUser;
    return 'تكريت';
  }, [selectedCustomer, isAdmin, adminGov, walkInZone, userGovernorate, governorates]);

  const adminRepsInGov = useMemo(() => {
    if (!isAdmin) return [];
    return users
      .filter(
        (u) =>
          u.isActive !== false &&
          u.role === 'rep' &&
          normalizeGovName(u.assignedZone, governorates) === activeBranchGov
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ar'));
  }, [isAdmin, users, activeBranchGov, governorates]);

  const adminSupervisorsInGov = useMemo(() => {
    if (!isAdmin) return [];
    return users
      .filter(
        (u) =>
          u.isActive !== false &&
          u.role === 'supervisor' &&
          normalizeGovName(u.assignedZone, governorates) === activeBranchGov
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ar'));
  }, [isAdmin, users, activeBranchGov, governorates]);

  const selectedAdminBeneficiary = useMemo(
    () =>
      isAdmin && adminRepId
        ? users.find(
            (u) =>
              u.id === adminRepId &&
              u.isActive !== false &&
              normalizeGovName(u.assignedZone, governorates) === activeBranchGov
          ) || null
        : null,
    [isAdmin, adminRepId, users, activeBranchGov, governorates]
  );

  const handleAdminGovChange = (nextGov: Governorate) => {
    setAdminGov(nextGov);
    setWalkInZone(nextGov);
    if (selectedCustomer && normalizeGovName(selectedCustomer.zone, governorates) !== nextGov) {
      setSelectedCustomerId('walk_in');
    }
    if (adminRepId) {
      const repUser = users.find((u) => u.id === adminRepId);
      if (!repUser || normalizeGovName(repUser.assignedZone, governorates) !== nextGov) {
        setAdminRepId('');
      }
    }
  };

  const handleCustomerChange = (nextId: string) => {
    setSelectedCustomerId(nextId);
    if (!isAdmin || nextId === 'walk_in') return;
    const cust = customers.find((c) => c.id === nextId);
    if (!cust) return;
    const custGov = normalizeGovName(cust.zone, governorates);
    if (custGov) {
      setAdminGov(custGov);
      setWalkInZone(custGov);
      const currentRep = users.find((u) => u.id === adminRepId);
      if (cust.repId && (!currentRep || normalizeGovName(currentRep.assignedZone, governorates) !== custGov)) {
        const custRep = users.find(
          (u) =>
            u.id === cust.repId &&
            u.isActive !== false &&
            normalizeGovName(u.assignedZone, governorates) === custGov
        );
        setAdminRepId(custRep ? custRep.id : '');
      } else if (currentRep && normalizeGovName(currentRep.assignedZone, governorates) !== custGov) {
        setAdminRepId('');
      }
    }
  };

  // If customer changes and belongs to a different branch warehouse, clear cart to avoid mixing stock
  const prevBranchRef = useRef<Governorate>(activeBranchGov);
  useEffect(() => {
    if (prevBranchRef.current !== activeBranchGov) {
      prevBranchRef.current = activeBranchGov;
      if (cart.length > 0) {
        setCart([]);
        setErrorMsg(
          `تم تفريغ السلة لتغيير فرع الزبون إلى مخزن (${getGovernorateLabel(activeBranchGov, governorates)}).`
        );
      }
    }
  }, [activeBranchGov, cart.length, governorates]);

  // Sync initialCustomerId prop when navigated from CustomersView
  useEffect(() => {
    if (initialCustomerId) {
      handleCustomerChange(initialCustomerId);
      onClearInitialCustomer?.();
    }
  }, [initialCustomerId, onClearInitialCustomer]);

  // Check if a customer was chosen from CustomersView modal via localStorage fallback
  useEffect(() => {
    const handleCheckCustomer = () => {
      const stored = localStorage.getItem('pos_selected_customer_id');
      if (stored) {
        localStorage.removeItem('pos_selected_customer_id');
        setSelectedCustomerId(stored);
      }
    };
    handleCheckCustomer();
    window.addEventListener('focus', handleCheckCustomer);
    return () => window.removeEventListener('focus', handleCheckCustomer);
  }, []);

  // Recalculate cart prices automatically when customer changes (Wholesale vs Retail)
  useEffect(() => {
    if (cart.length === 0) return;
    const custType = selectedCustomer?.customerType;
    setCart((prev) =>
      prev.map((item) => {
        const prod = products.find((p) => p.id === item.productId);
        if (!prod) return item;
        const { piecePrice, cartonPrice } = getProductPricing(prod, custType);
        const isCarton = item.unit === 'كارتون';
        const unitPrice = isCarton ? cartonPrice : piecePrice;
        const lineTotal = Math.round(item.qty * unitPrice);
        return {
          ...item,
          unitPrice,
          lineTotal,
        };
      })
    );
  }, [selectedCustomerId, selectedCustomer?.customerType]);

  const addProductWithQuantities = (prod: Product, cartons: number, pieces: number) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const { piecePrice, cartonPrice, upc } = getProductPricing(prod, selectedCustomer?.customerType);
    const totalPieces = cartons * upc + pieces;
    const isOnlyCartons = cartons > 0 && pieces === 0;
    const unit = isOnlyCartons ? 'كارتون' : 'قطعة';
    const qty = isOnlyCartons ? cartons : totalPieces;
    if (totalPieces <= 0) {
      setErrorMsg('يرجى إدخال كمية صحيحة.');
      return;
    }
    if (qty > prod.stock) {
      setErrorMsg(`الكمية المطلوبة أكبر من المخزون المتوفر (${prod.stock} ${prod.unit}).`);
      return;
    }

    const unitPrice = isOnlyCartons ? cartonPrice : piecePrice;
    const lineTotal = Math.round(qty * unitPrice);

    setCart((prev) => {
      const existing = prev.find((i) => i.productId === prod.id);
      if (existing) {
        return prev.map((i) =>
          i.productId === prod.id
            ? {
                ...i,
                unit,
                qty,
                unitPrice,
                lineTotal,
                cartons,
                pieces: totalPieces,
                unitsPerCarton: upc,
                pieceWeight: prod.pieceWeight,
                category: prod.category,
                sku: prod.sku,
              }
            : i
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          category: prod.category,
          unit,
          qty,
          unitPrice,
          lineTotal,
          cartons,
          pieces: totalPieces,
          unitsPerCarton: upc,
          pieceWeight: prod.pieceWeight,
        },
      ];
    });
    setActiveCardId(null);
    setCardCartons(0);
    setCardPieces(1);
  };

  const posCategories = useMemo(() => ['الكل', ...PRODUCT_CATEGORIES], []);

  const activeProducts = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.isActive) return false;

      // Filter products strictly to the active branch warehouse
      const prodGov = normalizeGovName(p.governorate, governorates);
      if (prodGov !== activeBranchGov) return false;

      // Show only available in-stock products when effectiveInStockOnly is enabled
      if (effectiveInStockOnly && p.stock <= 0) return false;

      const rawCat = String(p.category ?? '').trim().replace(/\s+/g, ' ');
      const normalizedCat =
        rawCat === 'خضراوات مجمدة وفنكر' ? 'خضراوات مجمدة و فنكر' : rawCat;
      if (categoryFilter !== 'الكل' && normalizedCat !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (normalizedCat || '').toLowerCase().includes(q)
      );
    });
  }, [products, debouncedSearch, categoryFilter, activeBranchGov, effectiveInStockOnly, governorates]);

  const {
    visibleItems: visibleProducts,
    hasMore: hasMoreProducts,
    showMore: showMoreProducts,
    totalCount: totalActiveProductsCount,
    sentinelRef: productsSentinelRef,
  } = useProgressiveRender(activeProducts, {
    initialCount: 36,
    step: 36,
    resetKey: `${activeBranchGov}|${categoryFilter}|${debouncedSearch}|${effectiveInStockOnly}`,
  });

  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.lineTotal, 0),
    [cart]
  );
  const totalAmount = Math.max(0, subtotal);
  const effectivePaid = totalAmount; // All sales are cash
  const remainingAmount = 0; // All sales are cash

  const addToCart = (product: Product) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (product.stock <= 0) {
      setErrorMsg(`المادة "${product.name}" نفذت من المخزون حالياً.`);
      return;
    }
    const { piecePrice, upc } = getProductPricing(product, selectedCustomer?.customerType);
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        const nextQty = existing.qty + 1;
        if (nextQty > product.stock) {
          setErrorMsg(`الكمية المتوفرة في المخزون من "${product.name}" هي ${product.stock} فقط.`);
          return prev;
        }
        return prev.map((i) =>
          i.productId === product.id
            ? { ...i, qty: nextQty, lineTotal: Math.round(nextQty * i.unitPrice) }
            : i
        );
      }
      if (prev.length >= FIELD_LIMITS.maxInvoiceItems) {
        setErrorMsg(`الحد الأقصى للبنود في الفاتورة الواحدة هو ${FIELD_LIMITS.maxInvoiceItems} مادة.`);
        return prev;
      }
      return [
        ...prev,
        {
          productId: product.id,
          productName: product.name,
          sku: product.sku,
          category: product.category,
          unit: 'قطعة',
          qty: 1,
          unitPrice: piecePrice,
          lineTotal: piecePrice,
          cartons: 0,
          pieces: 1,
          unitsPerCarton: upc,
          pieceWeight: product.pieceWeight,
        },
      ];
    });
  };

  const updateCartQty = (productId: string, nextQty: number) => {
    setErrorMsg(null);
    const prod = products.find((p) => p.id === productId);
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    if (prod) {
      if (nextQty > prod.stock) {
        setErrorMsg(`الرصيد المتاح في المخزون من "${prod.name}" هو ${prod.stock} فقط.`);
        return;
      }
    }
    setCart((prev) =>
      prev.map((i) => {
        if (i.productId !== productId) return i;
        const lineTotal = Math.round(nextQty * i.unitPrice);
        const upc = Math.max(1, i.unitsPerCarton || 1);
        const cartons = i.unit === 'كارتون' ? nextQty : Math.floor(nextQty / upc);
        const pieces = i.unit === 'كارتون' ? nextQty * upc : nextQty;
        return {
          ...i,
          qty: nextQty,
          lineTotal,
          cartons,
          pieces,
        };
      })
    );
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (selectedCustomer && selectedCustomerDebt > 0) {
      setErrorMsg(
        `لا يمكن إنشاء فاتورة للزبون "${selectedCustomer.shopName}" لوجود دين متبقي (${formatIqd(selectedCustomerDebt)}) لحين سداد الدين الخاص به.`
      );
      return;
    }

    if (cart.length === 0) {
      setErrorMsg('يرجى إضافة مادة واحدة على الأقل إلى الفاتورة.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await api.createInvoice(token, {
        customerId: selectedCustomer ? selectedCustomer.id : 'walk_in',
        walkInName,
        walkInZone: activeBranchGov,
        targetGovernorate: isAdmin ? activeBranchGov : undefined,
        targetRepId: isAdmin && selectedAdminBeneficiary ? selectedAdminBeneficiary.id : undefined,
        items: cart,
        discount: 0,
        paymentMethod: 'cash',
        paidAmount: totalAmount,
        notes,
      });

      setCart([]);
      setNotes('');
      setSuccessMsg(
        `تم حفظ الفاتورة رقم ${res.invoice.invoiceNumber} وإضافتها لحساب (${res.invoice.createdByName}) بنجاح.`
      );
      await onRefresh();
      onInvoiceCreated(res.invoice);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الفاتورة.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading && products.length === 0) {
    return <PosSkeleton />;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-5 items-start">
      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 sm:p-4 space-y-2 sm:space-y-2.5">
        {/* Mobile Quick Admin / Customer & Warehouse Selector */}
        <div className="lg:hidden pb-2 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
          {isAdmin && (
            <div className="p-2 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/80 space-y-1">
              <div className="flex items-center gap-1 text-[11px] font-bold text-teal-800 dark:text-teal-300">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>توجيه الفاتورة والمبيعات (للإدارة)</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={activeBranchGov}
                  onChange={(e) => handleAdminGovChange(e.target.value as Governorate)}
                  aria-label="المحافظة"
                  className="w-full px-2 py-1.5 text-[11px] sm:text-xs font-semibold bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {govNames.map((gov) => (
                    <option key={gov} value={gov}>
                      محافظة: {getGovernorateLabel(gov, governorates)}
                    </option>
                  ))}
                </select>
                <select
                  value={adminRepId}
                  onChange={(e) => setAdminRepId(e.target.value)}
                  aria-label="المندوب المستفيد"
                  className="w-full px-2 py-1.5 text-[11px] sm:text-xs font-semibold bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="">— اختر المندوب (أو الإدارة) —</option>
                  {adminRepsInGov.length > 0 && (
                    <optgroup label={`مندوبو ${getGovernorateLabel(activeBranchGov, governorates)}`}>
                      {adminRepsInGov.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.displayName} {r.repCode ? `(${r.repCode})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {adminSupervisorsInGov.length > 0 && (
                    <optgroup label={`مشرفو ${getGovernorateLabel(activeBranchGov, governorates)}`}>
                      {adminSupervisorsInGov.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.displayName} (مشرف)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">
              اختر العميل / الفرع لعرض مخزنه الخاص
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => handleCustomerChange(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600 font-medium"
            >
              <option value="walk_in">زبون نقدي مباشر (مبيعات مباشرة - مفرد)</option>
              {(isAdmin ? [activeBranchGov] : govNames).map((gov) => {
                const govCustomers = customers.filter((c) => normalizeGovName(c.zone, governorates) === gov);
                if (govCustomers.length === 0) return null;
                return (
                  <optgroup key={gov} label={`فرع ${getGovernorateLabel(gov, governorates)} (${govCustomers.length} زبون)`}>
                    {govCustomers.map((c) => {
                      const custDebt = debtByCustomerId.get(c.id) ?? Math.max(0, Number(c.balance) || 0);
                      return (
                        <option key={c.id} value={c.id} disabled={custDebt > 0}>
                          {c.shopName}
                          {c.name?.trim() && c.name.trim().toLowerCase() !== c.shopName.trim().toLowerCase()
                            ? ` — ${c.name}`
                            : ''}{' '}
                          ({c.customerType || 'مفرد'})
                          {custDebt > 0 ? ` [عليه دين: ${formatIqd(custDebt)} - موقوف]` : ''}
                        </option>
                      );
                    })}
                  </optgroup>
                );
              })}
            </select>
          </div>
        </div>

        {/* Active Branch Warehouse Banner */}
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 shrink-0">
              <Store className="w-3 h-3 text-teal-600 dark:text-teal-400" />
              <span>مخزن: {getGovernorateLabel(activeBranchGov, governorates)}</span>
            </span>
            {selectedCustomer ? (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                (<strong className="text-slate-800 dark:text-slate-200">{selectedCustomer.shopName}</strong>)
              </span>
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                (مباشرة)
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 font-semibold tabular-nums shrink-0 whitespace-nowrap">
            {formatNumber(activeProducts.length)} مادة
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث بالاسم أو SKU..."
              className="w-full pr-8 pl-2.5 py-1.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          {!isRepOrSupervisor && (
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setInStockOnly(true)}
                className={`px-2 py-1 text-[11px] sm:text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  inStockOnly
                    ? 'bg-white dark:bg-slate-700 text-teal-700 dark:text-teal-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                الموجودة فقط
              </button>
              <button
                type="button"
                onClick={() => setInStockOnly(false)}
                className={`px-2 py-1 text-[11px] sm:text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  !inStockOnly
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                كل المواد
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 p-0.5 sm:p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
          {posCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 text-[11px] sm:text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                categoryFilter === cat
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {activeProducts.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400 space-y-1">
            <div>لا توجد مواد في مخزن فرع ({getGovernorateLabel(activeBranchGov, governorates)}) مطابقة للبحث.</div>
            <div className="text-xs text-slate-400">تأكد من اختيار المحافظة الصحيحة أو توفر مواد في هذا المخزن.</div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-2 xl:grid-cols-3 gap-2 max-h-[540px] sm:max-h-[580px] lg:max-h-[calc(100dvh-220px)] overflow-y-auto pl-1">
            {visibleProducts.map((prod) => {
              const outOfStock = prod.stock <= 0;
              const isExpanded = activeCardId === prod.id;
              const { piecePrice, cartonPrice, upc, isWholesale, retailPiece, wholesalePiece } =
                getProductPricing(prod, selectedCustomer?.customerType);
              const stockCartons = prod.stock;

              return (
                <div
                  key={prod.id}
                  role={!outOfStock && !isExpanded ? 'button' : undefined}
                  tabIndex={!outOfStock && !isExpanded ? 0 : undefined}
                  onClick={() => {
                    if (outOfStock || isExpanded) return;
                    setActiveCardId(prod.id);
                    setCardCartons(0);
                    setCardPieces(1);
                  }}
                  onKeyDown={(e) => {
                    if (outOfStock || isExpanded) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveCardId(prod.id);
                      setCardCartons(0);
                      setCardPieces(1);
                    }
                  }}
                  title={!outOfStock && !isExpanded ? 'اضغط لإضافة المادة إلى الفاتورة' : undefined}
                  className={`relative text-right p-2 sm:p-2.5 rounded-2xl border transition-all flex flex-col justify-between gap-1.5 ${
                    outOfStock
                      ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-65'
                      : isExpanded
                      ? 'bg-white dark:bg-slate-900 border-teal-500 ring-2 ring-teal-500/20 shadow-md'
                      : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-teal-500 cursor-pointer active:scale-[0.99]'
                  }`}
                >
                  {/* Top unified green/rose bar: Stock */}
                  <div
                    className={`w-full rounded-xl border px-2 py-1 flex items-center justify-center gap-1.5 ${
                      outOfStock
                        ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                        : 'bg-emerald-50/75 dark:bg-emerald-950/40 border-emerald-400/80 dark:border-emerald-700 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <Package
                      className={`w-3.5 h-3.5 shrink-0 ${
                        outOfStock ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    />
                    <span className="font-extrabold text-[11px] sm:text-xs tabular-nums whitespace-nowrap">
                      {outOfStock ? 'نفذ المخزون' : `${formatNumber(stockCartons)} كارتون`}
                    </span>
                  </div>

                  {/* Category pill + SKU + Product Name */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1 px-0.5">
                      <span
                        className={`px-1.5 sm:px-2 py-0.5 rounded-full border text-[9.5px] sm:text-[10px] font-bold leading-tight ${
                          outOfStock
                            ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 text-rose-700 dark:border-rose-800 dark:text-rose-300'
                            : 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-300/80 text-teal-800 dark:border-emerald-800 dark:text-teal-300'
                        }`}
                      >
                        {prod.category}
                      </span>
                      <span
                        dir="ltr"
                        className="tabular-nums text-[10px] sm:text-[11px] font-bold text-sky-700 dark:text-sky-300 leading-none shrink-0"
                      >
                        {prod.sku}
                      </span>
                    </div>
                    <div className="text-center font-display font-extrabold text-xs sm:text-sm text-orange-600 dark:text-orange-400 line-clamp-2 leading-snug px-0.5">
                      {prod.name}
                    </div>
                  </div>

                  {/* Product Image Frame */}
                  {prod.imageUrl ? (
                    <div className="w-full h-44 sm:h-40 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white flex items-center justify-center overflow-hidden p-0">
                      <ProductImage
                        src={prod.imageUrl}
                        alt={prod.name}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-full h-28 sm:h-28 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 flex flex-col items-center justify-center gap-1 text-slate-300 dark:text-slate-600">
                      <Package className="w-8 h-8 stroke-[1.5]" />
                      <span className="text-[10px] text-slate-400">بدون صورة</span>
                    </div>
                  )}

                  {/* Specs Box: العدد بالكارتون | وزن القطعة */}
                  <div className="bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/75 dark:border-slate-700/75 rounded-xl py-1.5 grid grid-cols-2 divide-x divide-x-reverse divide-slate-200 dark:divide-slate-700 text-center items-stretch">
                    <div className="px-1 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                      <span className="text-[9.5px] sm:text-[10px] font-semibold text-slate-500 dark:text-slate-400 leading-tight text-center sm:whitespace-nowrap">
                        العدد بالكارتون
                      </span>
                      <span className="font-bold text-xs sm:text-sm text-orange-600 dark:text-orange-400 tabular-nums leading-tight whitespace-nowrap">
                        {formatNumber(upc)}
                      </span>
                    </div>
                    <div className="px-1 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                      <span className="text-[9.5px] sm:text-[10px] font-semibold text-slate-500 dark:text-slate-400 leading-tight text-center sm:whitespace-nowrap">
                        وزن القطعة
                      </span>
                      <span className="font-bold text-xs sm:text-sm text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight whitespace-nowrap">
                        {formatPieceWeight(prod.pieceWeight) || '—'}
                      </span>
                    </div>
                  </div>

                  {/* Prices Box: سعر (مفرد/جملة) | الكارتون + سطر الجملة */}
                  <div className="bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/75 dark:border-slate-700/75 rounded-xl overflow-hidden">
                    <div className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-200 dark:divide-slate-700 text-center items-stretch py-1.5">
                      <div className="px-1 sm:px-2 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                        <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 leading-tight text-center sm:whitespace-nowrap">
                          سعر ({isWholesale ? 'جملة' : 'مفرد'})
                        </span>
                        <span className="font-extrabold text-[15px] sm:text-lg text-emerald-700 dark:text-emerald-400 tabular-nums tracking-tight leading-tight whitespace-nowrap">
                          {formatNumber(piecePrice)}
                        </span>
                      </div>
                      <div className="px-1 sm:px-2 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                        <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 leading-tight text-center sm:whitespace-nowrap">
                          الكارتون
                        </span>
                        <span className="font-extrabold text-[15px] sm:text-lg text-violet-700 dark:text-violet-400 tabular-nums tracking-tight leading-tight whitespace-nowrap">
                          {formatNumber(cartonPrice)}
                        </span>
                      </div>
                    </div>
                    <div className="px-2 py-1 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-1 text-[10px] sm:text-[11px] bg-slate-100/50 dark:bg-slate-800/80">
                      <span className="font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {isWholesale ? 'سعر المفرد:' : 'سعر الجملة:'}
                      </span>
                      <span className="font-bold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                        {formatNumber(isWholesale ? retailPiece : wholesalePiece)} د.ع
                      </span>
                    </div>
                  </div>

                  {/* Inline Quantity Selector (opens when card is tapped) */}
                  {isExpanded && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="space-y-1.5 p-2 bg-teal-50/90 dark:bg-teal-950/50 rounded-xl border border-teal-200 dark:border-teal-800"
                    >
                      <div className="grid grid-cols-2 gap-1.5 text-xs">
                        <div>
                          <label className="block text-[10px] text-slate-600 dark:text-slate-300 mb-0.5 font-semibold">
                            كارتون
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={cardCartons}
                            onChange={(e) => setCardCartons(Math.max(0, Number(e.target.value)))}
                            className="w-full text-center py-1 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 dark:text-slate-300 mb-0.5 font-semibold">
                            قطعة
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={cardPieces}
                            onChange={(e) => setCardPieces(Math.max(0, Number(e.target.value)))}
                            className="w-full text-center py-1 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveCardId(null)}
                          className="flex-1 py-1.5 text-[11px] font-semibold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          onClick={() => addProductWithQuantities(prod, cardCartons, cardPieces)}
                          className="flex-1 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer shadow-sm"
                        >
                          إضافة
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {hasMoreProducts && (
              <div
                ref={productsSentinelRef}
                className="col-span-full flex items-center justify-center py-3"
              >
                <button
                  type="button"
                  onClick={showMoreProducts}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  عرض المزيد من المواد ({visibleProducts.length} / {formatNumber(totalActiveProductsCount)})
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={handleCheckout}
        className="lg:col-span-5 lg:sticky lg:top-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-5 space-y-5 mb-4 lg:mb-0"
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-teal-700 dark:text-teal-400" />
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              فاتورة مبيعات جديدة
            </h2>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums" dir="ltr">
            {nextInvoiceNumber}
          </span>
        </div>

        <div className="space-y-3">
          {/* Admin Governorate & Beneficiary Rep Selector */}
          {isAdmin && (
            <div className="p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-teal-800 dark:text-teal-300">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>تحديد المحافظة والمندوب المستفيد</span>
                </div>
                {selectedAdminBeneficiary && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <UserCheck className="w-3 h-3" />
                    <span>{selectedAdminBeneficiary.displayName}</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    المحافظة / مخزن الفرع
                  </label>
                  <select
                    value={activeBranchGov}
                    onChange={(e) => handleAdminGovChange(e.target.value as Governorate)}
                    className="w-full px-2.5 py-2 text-xs sm:text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {govNames.map((gov) => (
                      <option key={gov} value={gov}>
                        {getGovernorateLabel(gov, governorates)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    المندوب (إضافة المبيعات والفاتورة له)
                  </label>
                  <select
                    value={adminRepId}
                    onChange={(e) => setAdminRepId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs sm:text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    <option value="">— باسم الإدارة العامة —</option>
                    {adminRepsInGov.length > 0 && (
                      <optgroup label={`مندوبو ${getGovernorateLabel(activeBranchGov, governorates)}`}>
                        {adminRepsInGov.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.displayName} {r.repCode ? `(${r.repCode})` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {adminSupervisorsInGov.length > 0 && (
                      <optgroup label={`مشرفو ${getGovernorateLabel(activeBranchGov, governorates)}`}>
                        {adminSupervisorsInGov.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.displayName} (مشرف)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>
              <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80">
                {selectedAdminBeneficiary
                  ? `سيتم تسجيل الفاتورة واحتساب أوزان مبيعاتها ضمن تقارير وأهداف (${selectedAdminBeneficiary.displayName}) في ${getGovernorateLabel(activeBranchGov, governorates)}.`
                  : `اختر المندوب لإضافة الفاتورة وأوزان مبيعاتها مباشرة إلى تقريره وأهدافه في ${getGovernorateLabel(activeBranchGov, governorates)}.`}
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              العميل / المحل التجاري
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => handleCustomerChange(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600 font-medium"
            >
              <option value="walk_in">زبون نقدي مباشر (مبيعات مباشرة - مفرد)</option>
              {(isAdmin ? [activeBranchGov] : govNames).map((gov) => {
                const govCustomers = customers.filter((c) => normalizeGovName(c.zone, governorates) === gov);
                if (govCustomers.length === 0) return null;
                return (
                  <optgroup key={gov} label={`فرع ${getGovernorateLabel(gov, governorates)} (${govCustomers.length} زبون)`}>
                    {govCustomers.map((c) => {
                      const custDebt = debtByCustomerId.get(c.id) ?? Math.max(0, Number(c.balance) || 0);
                      return (
                        <option key={c.id} value={c.id} disabled={custDebt > 0}>
                          {c.shopName}
                          {c.name?.trim() && c.name.trim().toLowerCase() !== c.shopName.trim().toLowerCase()
                            ? ` — ${c.name}`
                            : ''}{' '}
                          ({c.customerType || 'مفرد'})
                          {custDebt > 0 ? ` [عليه دين: ${formatIqd(custDebt)} - موقوف]` : ''}
                        </option>
                      );
                    })}
                  </optgroup>
                );
              })}
            </select>
          </div>

          {selectedCustomer ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold ${
                      selectedCustomer.customerType === 'جملة'
                        ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    نوع الزبون: {selectedCustomer.customerType || 'مفرد'}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    الدين السابق:{' '}
                    <strong
                      dir="ltr"
                      className={`font-mono tabular-nums ${
                        selectedCustomerDebt > 0 ? 'text-rose-600 dark:text-rose-400' : ''
                      }`}
                    >
                      {formatIqd(selectedCustomerDebt)}
                    </strong>
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 font-semibold border border-teal-200 dark:border-teal-800">
                  مخزن {getGovernorateLabel(activeBranchGov, governorates)}
                </span>
              </div>
              {selectedCustomerDebt > 0 && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    لا يمكن إنشاء فاتورة لهذا الزبون لوجود دين متبقي بقيمة{' '}
                    <strong dir="ltr" className="font-mono tabular-nums">
                      {formatIqd(selectedCustomerDebt)}
                    </strong>{' '}
                    لحين سداد الدين الخاص به.
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className={isAdmin ? '' : 'grid grid-cols-1 sm:grid-cols-2 gap-2'}>
              <input
                type="text"
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
                maxLength={FIELD_LIMITS.customerName}
                placeholder="اسم الزبون"
                className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              {!isAdmin && (
                <select
                  value={walkInZone}
                  onChange={(e) => setWalkInZone(e.target.value)}
                  disabled={govNames.includes(normalizeGovName(userGovernorate, governorates))}
                  className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-75 font-semibold"
                >
                  {govNames.map((z) => (
                    <option key={z} value={z}>
                      مخزن {getGovernorateLabel(z, governorates)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            المواد المختارة ({formatNumber(cart.length)})
          </div>
          {cart.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
              اضغط على أي مادة من القائمة لإضافتها إلى الفاتورة
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              {cart.map((item) => (
                <div key={item.productId} className="p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.productName}
                      <span className="text-slate-400 font-normal mx-1">· {item.unit}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.productId, 0)}
                      aria-label="حذف المادة"
                      className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.productId, item.qty - 1)}
                        className="w-7 h-7 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        value={item.qty}
                        onChange={(e) => updateCartQty(item.productId, Number(e.target.value))}
                        className="w-14 text-center py-1 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded"
                      />
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.productId, item.qty + 1)}
                        className="w-7 h-7 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-400 tabular-nums px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded">
                        {formatIqd(item.unitPrice)}
                      </span>
                      <span className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 tabular-nums min-w-[78px] text-left">
                        {formatIqd(item.lineTotal)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between px-3 py-2 text-xs font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg">
            <span>طريقة الدفع</span>
            <span className="inline-flex items-center gap-1.5">
              <Receipt className="w-3.5 h-3.5" />
              <span>نقد (نقدي بالكامل)</span>
            </span>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={FIELD_LIMITS.invoiceNotes}
            placeholder="ملاحظات التوصيل أو الفاتورة (اختياري)..."
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
          />

          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-3.5 space-y-1.5 text-xs sm:text-sm">
            <div className="flex justify-between font-bold text-base text-slate-900 dark:text-slate-100">
              <span>الصافي المطلوب (نقد)</span>
              <span className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">{formatIqd(totalAmount)}</span>
            </div>
            <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-semibold">
              <span>المبلغ الواصل (نقد)</span>
              <span className="font-mono tabular-nums">{formatIqd(effectivePaid)}</span>
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {successMsg}
            </div>
          )}

          {selectedCustomerDebt > 0 ? (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-semibold text-center">
              تم إخفاء زر إنشاء الفاتورة لحين سداد دين الزبون المتبقي (
              <span dir="ltr" className="font-mono tabular-nums">
                {formatIqd(selectedCustomerDebt)}
              </span>
              ).
            </div>
          ) : (
            <button
              type="submit"
              disabled={submitting || cart.length === 0}
              aria-busy={submitting}
              className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Receipt className="w-4 h-4 shrink-0" />
              )}
              <span>
                {submitting
                  ? 'جاري حفظ الفاتورة...'
                  : cart.length === 0
                  ? 'أضف مواد أولاً لحفظ ومعاينة الفاتورة'
                  : 'حفظ ومعاينة الفاتورة'}
              </span>
            </button>
          )}
        </div>
      </form>

      {/* Mobile Floating Save & Preview Bar sitting cleanly above the mobile bottom navigation bar */}
      {cart.length > 0 && selectedCustomerDebt <= 0 && (
        <div className="no-print lg:hidden fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] inset-x-0 z-30 px-3 py-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 shadow-lg flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatNumber(cart.length)} مادة · نقدي
            </div>
            <div className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums truncate">
              {formatIqd(totalAmount)}
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            aria-busy={submitting}
            onClick={(e) => {
              if (submitLockRef.current || submitting) return;
              const form = (e.currentTarget.closest('div.grid')?.querySelector('form')) as HTMLFormElement | null;
              form?.requestSubmit();
            }}
            className="px-4 py-2.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Receipt className="w-4 h-4 shrink-0" />
            )}
            <span>{submitting ? 'جاري حفظ الفاتورة...' : 'حفظ ومعاينة الفاتورة'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
