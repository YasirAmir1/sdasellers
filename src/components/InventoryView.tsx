import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileSpreadsheet,
  Gift,
  ImagePlus,
  Loader2,
  MapPin,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatDate, formatIqd, formatNumber, formatPieceWeight } from '../lib/format';
import { trimCanvasWhitespace } from '../lib/imageTrim';
import { api } from '../services/apiClient';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useProgressiveRender } from '../hooks/useProgressiveRender';
import {
  DailyStockRow,
  ExcelProductRow,
  FIELD_LIMITS,
  Governorate,
  GovernorateConfig,
  PRODUCT_CATEGORIES,
  Product,
  ProductCategory,
  PromoOffer,
  UserRole,
  getGovernorateLabel,
  getGovernorateNames,
  normalizeGovName,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { ProductImage } from './ProductImage';
import { CardsGridSkeleton } from './Skeleton';

interface InventoryViewProps {
  token: string;
  userRole: UserRole;
  userGovernorate: string;
  governorates?: GovernorateConfig[];
  products: Product[];
  promos?: PromoOffer[];
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onOpenOffers?: () => void;
}

type DisplayModeOption = '2' | '3' | '4' | '5' | 'table';
type SortOrderOption = 'upload' | 'stock_desc' | 'stock_asc' | 'name' | 'sku';
type UploadHubTab = 'daily' | 'excel';

function getCellValue(row: Record<string, unknown>, keys: string[]): unknown {
  const entries = Object.entries(row);
  for (const candidate of keys) {
    const target = candidate.trim().toLowerCase();
    for (const [k, v] of entries) {
      if (k.trim().toLowerCase() === target) {
        return v;
      }
    }
  }
  return undefined;
}

function toSafeNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.round(val * 100) / 100);
  const str = String(val ?? '').replace(/,/g, '').trim();
  const n = Number(str);
  if (!str || !Number.isFinite(n)) return fallback;
  return Math.max(0, Math.round(n * 100) / 100);
}

function toSafeInt(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.round(val));
  const str = String(val ?? '').replace(/,/g, '').trim();
  const n = Number(str);
  if (!str || !Number.isFinite(n)) return fallback;
  return Math.max(0, Math.round(n));
}

function normalizeCategory(val: unknown): ProductCategory {
  const s = String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, FIELD_LIMITS.category);
  const mapped = s === 'خضراوات مجمدة وفنكر' ? 'خضراوات مجمدة و فنكر' : s;
  if ((PRODUCT_CATEGORIES as readonly string[]).includes(mapped)) {
    return mapped as ProductCategory;
  }
  return 'منتج جديد';
}



async function compressImageFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('ملف الصورة غير صالح.'));
    image.src = dataUrl;
  });

  const rawW = Math.max(1, img.width || 1);
  const rawH = Math.max(1, img.height || 1);
  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = rawW;
  rawCanvas.height = rawH;
  const rawCtx = rawCanvas.getContext('2d');
  if (!rawCtx) return dataUrl;
  rawCtx.fillStyle = '#ffffff';
  rawCtx.fillRect(0, 0, rawW, rawH);
  rawCtx.drawImage(img, 0, 0, rawW, rawH);

  const trimmedCanvas = trimCanvasWhitespace(rawCanvas);
  const MAX_DIM = 360;
  const scale = Math.min(1, MAX_DIM / Math.max(trimmedCanvas.width || 1, trimmedCanvas.height || 1));
  const width = Math.max(1, Math.round(trimmedCanvas.width * scale));
  const height = Math.max(1, Math.round(trimmedCanvas.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(trimmedCanvas, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  token,
  userRole,
  userGovernorate,
  governorates = [],
  products,
  promos = [],
  loading = false,
  onRefresh,
  onOpenOffers,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const isAdmin = userRole === 'admin';
  const scopedGov = !isAdmin ? normalizeGovName(userGovernorate, governorates) : '';
  const isScopedGov = scopedGov !== '';
  const canManageInventory = userRole === 'data_entry' || isAdmin;

  // Display, filter & sort controls
  const [displayMode, setDisplayMode] = useState<DisplayModeOption>('5');
  const [sortOrder, setSortOrder] = useState<SortOrderOption>('upload');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [categoryFilter, setCategoryFilter] = useState<string>('الكل');
  const [govFilter, setGovFilter] = useState<string>(isScopedGov ? scopedGov : 'الكل');
  const [inStockOnly, setInStockOnly] = useState<boolean>(userRole === 'rep');

  // Promotional Gift Offers banner & modal
  const [promoOpen, setPromoOpen] = useState(false);
  const [addPromoOpen, setAddPromoOpen] = useState(false);
  const [promoTitle, setPromoTitle] = useState('');
  const [promoCondition, setPromoCondition] = useState('');
  const [promoGift, setPromoGift] = useState('');
  const [promoGov, setPromoGov] = useState<string>('الكل');
  const [savingPromo, setSavingPromo] = useState(false);
  const [deletingPromoId, setDeletingPromoId] = useState<string | null>(null);

  // Add / Edit Product modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('قشطة');
  const [unitsPerCarton, setUnitsPerCarton] = useState<number>(12);
  const [pieceWeight, setPieceWeight] = useState<string>('');
  const [retailPiecePrice, setRetailPiecePrice] = useState<number>(0);
  const [wholesalePiecePrice, setWholesalePiecePrice] = useState<number>(0);
  const [imageUrl, setImageUrl] = useState<string>('');
  const [productGov, setProductGov] = useState<Governorate>(
    isScopedGov ? (userGovernorate as Governorate) : 'تكريت'
  );
  const [stock, setStock] = useState<number>(0);
  const [minStock, setMinStock] = useState<number>(10);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const saveLockRef = useRef(false);

  // Upload Hub modal (Daily Stock Sync OR Full Excel Import)
  const [uploadHubOpen, setUploadHubOpen] = useState(false);
  const [uploadTab, setUploadTab] = useState<UploadHubTab>('daily');

  // Full Excel import state
  const [excelGov, setExcelGov] = useState<Governorate>(
    isScopedGov ? (userGovernorate as Governorate) : 'تكريت'
  );
  const [excelFileName, setExcelFileName] = useState('');
  const [excelRows, setExcelRows] = useState<ExcelProductRow[]>([]);
  const [excelParseError, setExcelParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const importLockRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Daily Stock Sync state
  const [dailyGov, setDailyGov] = useState<Governorate>(
    isScopedGov ? (userGovernorate as Governorate) : 'تكريت'
  );
  const [dailyFileName, setDailyFileName] = useState('');
  const [dailyRows, setDailyRows] = useState<DailyStockRow[]>([]);
  const [dailyParseError, setDailyParseError] = useState<string | null>(null);
  const [syncingDaily, setSyncingDaily] = useState(false);
  const dailySyncLockRef = useRef(false);
  const dailyFileInputRef = useRef<HTMLInputElement | null>(null);

  // Quick card image upload (inline on card)
  const [imageUploadProduct, setImageUploadProduct] = useState<Product | null>(null);
  const cardImageInputRef = useRef<HTMLInputElement | null>(null);

  // Header "تغيير صورة" modal (Admin only)
  const [changeImageModalOpen, setChangeImageModalOpen] = useState(false);
  const [imagePickerSearch, setImagePickerSearch] = useState('');
  const debouncedImagePickerSearch = useDebouncedValue(imagePickerSearch, 300);
  const [selectedImageProductId, setSelectedImageProductId] = useState('');
  const [pendingQuickImage, setPendingQuickImage] = useState('');
  const [updatingQuickImage, setUpdatingQuickImage] = useState(false);

  const [adjustingStockId, setAdjustingStockId] = useState<string | null>(null);
  const adjustingLockRef = useRef<Set<string>>(new Set());

  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const categoryOptions = useMemo(() => [...PRODUCT_CATEGORIES], []);

  const branchStats = useMemo(() => {
    const map: Record<string, { count: number; cartons: number }> = {};
    for (const g of govNames) {
      map[g] = { count: 0, cartons: 0 };
    }
    for (const p of products) {
      const g = normalizeGovName(p.governorate, governorates);
      if (g) {
        if (!map[g]) map[g] = { count: 0, cartons: 0 };
        map[g].count += 1;
        map[g].cartons += p.stock ?? 0;
      }
    }
    return map;
  }, [products, govNames, governorates]);

  const activeGovForActions: Governorate = useMemo(() => {
    if (isScopedGov && scopedGov) return scopedGov as Governorate;
    const g = normalizeGovName(govFilter, governorates);
    return (g || 'تكريت') as Governorate;
  }, [isScopedGov, scopedGov, govFilter, governorates]);

  const productsInSelectedGov = useMemo(() => {
    let list = isScopedGov ? products.filter((p) => normalizeGovName(p.governorate, governorates) === scopedGov) : (govFilter === 'الكل' ? products : products.filter((p) => normalizeGovName(p.governorate, governorates) === govFilter));
    if (userRole !== 'data_entry') {
      list = list.filter((p) => p.stock > 0);
    }
    return list;
  }, [products, isScopedGov, scopedGov, govFilter, governorates, userRole]);

  const visiblePromos = useMemo(() => {
    if (isScopedGov) {
      return promos.filter(
        (pr) => pr.governorate === 'الكل' || normalizeGovName(pr.governorate, governorates) === scopedGov
      );
    }
    if (govFilter !== 'الكل') {
      return promos.filter(
        (pr) => pr.governorate === 'الكل' || normalizeGovName(pr.governorate, governorates) === govFilter
      );
    }
    return promos;
  }, [promos, isScopedGov, scopedGov, govFilter, governorates]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    const base = products.filter((p) => {
      if (isScopedGov && normalizeGovName(p.governorate, governorates) !== scopedGov) return false;
      if (!isScopedGov && govFilter !== 'الكل' && normalizeGovName(p.governorate, governorates) !== govFilter) return false;
      if (categoryFilter !== 'الكل' && normalizeCategory(p.category) !== categoryFilter) return false;
      if (userRole !== 'data_entry' && p.stock <= 0) return false;
      if (inStockOnly && p.stock <= 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        normalizeCategory(p.category).toLowerCase().includes(q)
      );
    });

    const sorted = [...base];
    sorted.sort((a, b) => {
      if (sortOrder === 'stock_desc') {
        return (b.stock ?? 0) - (a.stock ?? 0);
      }
      if (sortOrder === 'stock_asc') {
        return (a.stock ?? 0) - (b.stock ?? 0);
      }
      if (sortOrder === 'name') {
        return (a.name || '').localeCompare(b.name || '', 'ar');
      }
      if (sortOrder === 'sku') {
        return (a.sku || '').localeCompare(b.sku || '', 'en');
      }
      // 'upload' (ترتيب الملف المرفوع)
      const orderA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
      const orderB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return (a.name || '').localeCompare(b.name || '', 'ar');
    });
    return sorted;
  }, [products, debouncedSearch, categoryFilter, govFilter, isScopedGov, scopedGov, inStockOnly, sortOrder, governorates, userRole]);

  const {
    visibleItems: visibleProducts,
    hasMore: hasMoreProducts,
    showMore: showMoreProducts,
    showAll: showAllProducts,
    sentinelRef: productsSentinelRef,
  } = useProgressiveRender(filtered, {
    initialCount: 40,
    step: 40,
    resetKey: `${govFilter}|${categoryFilter}|${debouncedSearch}|${sortOrder}|${inStockOnly}|${displayMode}`,
  });

  const inventoryValue = useMemo(
    () =>
      filtered.reduce((sum, p) => {
        const cartonQty = p.stock ?? 0;
        const perCarton = Math.max(1, p.unitsPerCarton ?? 1);
        const wholesaleCartonValue =
          (p.wholesalePiecePrice ?? 0) > 0
            ? (p.wholesalePiecePrice ?? 0) * perCarton
            : p.costPrice ?? 0;
        return sum + wholesaleCartonValue * cartonQty;
      }, 0),
    [filtered]
  );

  const dailyMatchedPreview = useMemo(() => {
    const targetGov = isScopedGov ? scopedGov : dailyGov;
    const bySku = new Map<string, Product>();
    const byName = new Map<string, Product>();
    const masterBySku = new Map<string, Product>();
    const masterByName = new Map<string, Product>();
    for (const p of products) {
      const pGov = normalizeGovName(p.governorate, governorates);
      const skuLower = p.sku ? p.sku.trim().toLowerCase() : '';
      const nameLower = p.name ? p.name.trim().toLowerCase() : '';
      if (pGov === targetGov) {
        if (skuLower) bySku.set(skuLower, p);
        if (nameLower) byName.set(nameLower, p);
      } else {
        if (skuLower && !masterBySku.has(skuLower)) masterBySku.set(skuLower, p);
        if (nameLower && !masterByName.has(nameLower)) masterByName.set(nameLower, p);
      }
    }
    return dailyRows.map((row) => {
      const skuKey = row.sku.trim().toLowerCase();
      const nameKey = row.name.trim().toLowerCase();
      const branchMatch =
        (skuKey ? bySku.get(skuKey) : undefined) ||
        (nameKey ? byName.get(nameKey) : undefined) ||
        null;
      const masterMatch = !branchMatch
        ? (skuKey ? masterBySku.get(skuKey) : undefined) ||
          (nameKey ? masterByName.get(nameKey) : undefined) ||
          null
        : null;
      return {
        ...row,
        match: branchMatch || masterMatch,
        matchType: branchMatch ? ('branch' as const) : masterMatch ? ('clone' as const) : ('none' as const),
      };
    });
  }, [dailyRows, dailyGov, isScopedGov, scopedGov, products, governorates]);

  const dailyMatchedCount = useMemo(
    () => dailyMatchedPreview.filter((item) => item.match !== null).length,
    [dailyMatchedPreview]
  );

  const imagePickerProducts = useMemo(() => {
    const q = debouncedImagePickerSearch.trim().toLowerCase();
    const pool = productsInSelectedGov;
    if (!q) return pool;
    return pool.filter(
      (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
    );
  }, [productsInSelectedGov, debouncedImagePickerSearch]);

  const cardsGridClass = useMemo(() => {
    switch (displayMode) {
      case '2':
        return 'grid grid-cols-1 sm:grid-cols-2 gap-4';
      case '3':
        return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4';
      case '4':
        return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5';
      case '5':
      default:
        return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5';
    }
  }, [displayMode]);

  const openAdd = () => {
    if (!canManageInventory) return;
    setEditing(null);
    setSku('');
    setName('');
    setCategory('قشطة');
    setUnitsPerCarton(12);
    setPieceWeight('');
    setRetailPiecePrice(0);
    setWholesalePiecePrice(0);
    setImageUrl('');
    setProductGov(activeGovForActions);
    setStock(0);
    setMinStock(10);
    setIsActive(true);
    setFormOpen(true);
  };

  const openEdit = (p: Product) => {
    if (!isAdmin) return;
    const perCarton = Math.max(1, p.unitsPerCarton ?? 1);
    const fallbackWholesale =
      p.wholesalePiecePrice !== undefined
        ? p.wholesalePiecePrice
        : perCarton > 0
        ? Math.round(((p.costPrice || p.salePrice || 0) / perCarton) * 100) / 100
        : 0;
    const fallbackRetail =
      p.retailPiecePrice !== undefined
        ? p.retailPiecePrice
        : perCarton > 0
        ? Math.round(((p.salePrice || 0) / perCarton) * 100) / 100
        : 0;

    setEditing(p);
    setSku(p.sku);
    setName(p.name);
    setCategory(normalizeCategory(p.category));
    setUnitsPerCarton(perCarton);
    setPieceWeight(formatPieceWeight(p.pieceWeight));
    setRetailPiecePrice(fallbackRetail);
    setWholesalePiecePrice(fallbackWholesale);
    setImageUrl(p.imageUrl ?? '');
    setProductGov((normalizeGovName(p.governorate, governorates) || activeGovForActions) as Governorate);
    setStock(p.stock);
    setMinStock(p.minStock ?? 10);
    setIsActive(p.isActive);
    setFormOpen(true);
  };

  const openUploadHub = (initialTab: UploadHubTab) => {
    if (!canManageInventory) return;
    setUploadTab(initialTab);
    setDailyGov(activeGovForActions);
    setDailyFileName('');
    setDailyRows([]);
    setDailyParseError(null);
    setExcelGov(activeGovForActions);
    setExcelFileName('');
    setExcelRows([]);
    setExcelParseError(null);
    setUploadHubOpen(true);
  };

  const openAddPromo = () => {
    if (!isAdmin) return;
    setPromoTitle('');
    setPromoCondition('');
    setPromoGift('');
    setPromoGov('الكل');
    setAddPromoOpen(true);
  };

  const openChangeImageModal = () => {
    if (!isAdmin) return;
    setImagePickerSearch('');
    const first = productsInSelectedGov[0] || products[0];
    setSelectedImageProductId(first?.id || '');
    setPendingQuickImage(first?.imageUrl || '');
    setChangeImageModalOpen(true);
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        'صنف المنتج': 'قشطة',
        'كود المنتج': '30011211',
        'عدد بالكارتون': 12,
        'اسم المنتج': 'قشطة تتراباك 1 لتر',
        'وزن القطعة الواحدة': '1000 غم',
        'سعر القطعة مفرد': 3585,
        'سعر القطعة جملة': 3400,
        'عدد الكارتون المتوفر بالمخزن': 50,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'المنتجات');
    XLSX.writeFile(wb, 'kallah-iraq-inventory-template.xlsx');
  };

  const handleDownloadDailyTemplate = () => {
    const targetGov = isScopedGov ? scopedGov : dailyGov;
    const branchProducts = products.filter((p) => normalizeGovName(p.governorate, governorates) === targetGov);
    const uniqueCatalogFallback = (() => {
      const seen = new Set<string>();
      const list: Product[] = [];
      for (const p of products) {
        const key = (p.sku || p.name).trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(p);
      }
      return list;
    })();

    const rows =
      branchProducts.length > 0
        ? branchProducts.map((p) => ({
            'كود المنتج': p.sku,
            'اسم المنتج': p.name,
            'صنف المنتج': normalizeCategory(p.category),
            'عدد الكارتون المتوفر بالمخزن': p.stock,
          }))
        : uniqueCatalogFallback.length > 0
        ? uniqueCatalogFallback.map((p) => ({
            'كود المنتج': p.sku,
            'اسم المنتج': p.name,
            'صنف المنتج': normalizeCategory(p.category),
            'عدد الكارتون المتوفر بالمخزن': 0,
          }))
        : [
            {
              'كود المنتج': '30011211',
              'اسم المنتج': 'قشطة تتراباك 1 لتر',
              'صنف المنتج': 'قشطة',
              'عدد الكارتون المتوفر بالمخزن': 25,
            },
          ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الجرد_اليومي');
    XLSX.writeFile(wb, `kallah-daily-stock-${targetGov}.xlsx`);
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setExcelParseError(null);
    setExcelRows([]);
    setExcelFileName('');
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      setExcelParseError('حجم الملف كبير جداً. الحد الأقصى المسموح هو 4 ميجابايت.');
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

      const parsed: ExcelProductRow[] = [];
      for (const raw of rawRows) {
        const itemName = String(
          getCellValue(raw, [
            'اسم المنتج',
            'اسم المادة',
            'المادة',
            'الاسم',
            'Name',
            'Product',
            'Item',
          ]) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.productName);
        if (!itemName) continue;

        const itemSku = String(
          getCellValue(raw, ['كود المنتج', 'SKU', 'كود', 'رمز المادة', 'الرمز', 'Code']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.sku);

        const itemCategory = normalizeCategory(
          getCellValue(raw, ['صنف المنتج', 'التصنيف', 'الصنف', 'الفئة', 'Category'])
        );

        const cartonCount = Math.max(
          1,
          toSafeInt(
            getCellValue(raw, [
              'عدد بالكارتون',
              'العدد بالكارتون',
              'عدد القطع بالكارتون',
              'UnitsPerCarton',
            ]),
            1
          )
        );

        const weightRaw = getCellValue(raw, [
          'وزن القطعة الواحدة',
          'وزن القطعة',
          'الوزن',
          'PieceWeight',
          'Weight',
        ]);
        const itemPieceWeight = formatPieceWeight(weightRaw).slice(0, FIELD_LIMITS.pieceWeight);

        const retailVal = getCellValue(raw, [
          'سعر القطعة مفرد',
          'سعر المفرد',
          'سعر القطعة',
          'RetailPrice',
          'سعر البيع',
        ]);
        const retailPrice = toSafeNum(retailVal, 0);

        const wholesaleVal = getCellValue(raw, [
          'سعر القطعة جملة',
          'سعر الجملة',
          'WholesalePrice',
          'التكلفة',
        ]);
        const wholesalePrice = toSafeNum(wholesaleVal, 0);

        const qty = toSafeInt(
          getCellValue(raw, [
            'عدد الكارتون المتوفر بالمخزن',
            'عدد الكارتون',
            'الكمية',
            'الرصيد',
            'المخزون',
            'Stock',
            'Qty',
            'Quantity',
          ]),
          0
        );

        const activeVal = String(getCellValue(raw, ['الحالة', 'نشط', 'Active']) ?? '')
          .trim()
          .toLowerCase();
        const active =
          activeVal === 'لا' ||
          activeVal === 'false' ||
          activeVal === '0' ||
          activeVal === 'موقف'
            ? false
            : true;

        parsed.push({
          sku: itemSku,
          name: itemName,
          category: itemCategory,
          unitsPerCarton: cartonCount,
          pieceWeight: itemPieceWeight,
          retailPiecePrice: retailPrice,
          wholesalePiecePrice: wholesalePrice,
          stock: qty,
          unit: 'كارتون',
          isActive: active,
        });
      }

      if (parsed.length === 0) {
        setExcelParseError(
          'لم يتم العثور على صفوف صالحة. تأكد من وجود عمود "اسم المنتج" والأعمدة المعتمدة.'
        );
        return;
      }
      if (parsed.length > 1000) {
        setExcelParseError('الحد الأقصى في الرفعة الواحدة هو 1000 منتج.');
        return;
      }

      setExcelRows(parsed);
    } catch {
      setExcelParseError('تعذر قراءة الملف. تأكد من أن الملف بصيغة Excel صالحة (.xlsx أو .xls أو .csv).');
    }
  };

  const handleDailyFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setDailyParseError(null);
    setDailyRows([]);
    setDailyFileName('');
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      setDailyParseError('حجم الملف كبير جداً. الحد الأقصى المسموح هو 4 ميجابايت.');
      return;
    }

    setDailyFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setDailyParseError('ملف Excel فارغ ولا يحتوي على أي ورقة عمل.');
        return;
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const parsed: DailyStockRow[] = [];
      for (const raw of rawRows) {
        const itemSku = String(
          getCellValue(raw, ['كود المنتج', 'SKU', 'كود', 'رمز المادة', 'الرمز', 'Code']) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.sku);

        const itemName = String(
          getCellValue(raw, [
            'اسم المنتج',
            'اسم المادة',
            'المادة',
            'الاسم',
            'Name',
            'Product',
            'Item',
          ]) ?? ''
        )
          .trim()
          .slice(0, FIELD_LIMITS.productName);

        if (!itemSku && !itemName) continue;

        const qtyVal = getCellValue(raw, [
          'عدد الكارتون المتوفر بالمخزن',
          'عدد الكارتون',
          'الكمية بالكارتون',
          'الكمية',
          'الجرد',
          'الرصيد',
          'المخزون',
          'Stock',
          'Qty',
          'Quantity',
        ]);
        if (qtyVal === undefined || qtyVal === '') continue;

        parsed.push({
          sku: itemSku,
          name: itemName,
          stock: toSafeInt(qtyVal, 0),
        });
      }

      if (parsed.length === 0) {
        setDailyParseError(
          'لم يتم العثور على صفوف صالحة. تأكد من وجود عمود "كود المنتج" أو "اسم المنتج" مع عمود "عدد الكارتون المتوفر بالمخزن".'
        );
        return;
      }
      if (parsed.length > 1000) {
        setDailyParseError('الحد الأقصى في ملف الجرد اليومي هو 1000 منتج.');
        return;
      }

      setDailyRows(parsed);
    } catch {
      setDailyParseError('تعذر قراءة الملف. تأكد من أن الملف بصيغة Excel صالحة (.xlsx أو .xls أو .csv).');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (importLockRef.current || importing) return;
    if (!canManageInventory || excelRows.length === 0) return;

    importLockRef.current = true;
    setImporting(true);
    setExcelParseError(null);
    setActionError(null);
    setSuccessNotice(null);

    try {
      const result = await api.importProductsExcel(token, {
        governorate: isScopedGov ? scopedGov : excelGov,
        rows: excelRows,
      });
      await onRefresh();
      if (!isScopedGov && result.governorate) {
        setGovFilter(result.governorate);
      }
      setUploadHubOpen(false);
      setSuccessNotice(
        `تم استبدال قيم جرد فرع (${getGovernorateLabel(result.governorate, governorates)}) بنجاح دون حذف أي منتج: إضافة ${formatNumber(
          result.created
        )} منتج جديد وتحديث ${formatNumber(result.updated)} منتج.`
      );
    } catch (err) {
      setExcelParseError(err instanceof Error ? err.message : 'تعذر رفع بيانات Excel.');
    } finally {
      importLockRef.current = false;
      setImporting(false);
    }
  };

  const handleDailySyncSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dailySyncLockRef.current || syncingDaily) return;
    if (!canManageInventory || dailyRows.length === 0) return;

    dailySyncLockRef.current = true;
    setSyncingDaily(true);
    setDailyParseError(null);
    setActionError(null);
    setSuccessNotice(null);

    try {
      const result = await api.dailyStockSync(token, {
        governorate: isScopedGov ? scopedGov : dailyGov,
        rows: dailyRows,
      });
      await onRefresh();
      if (!isScopedGov && result.governorate) {
        setGovFilter(result.governorate);
      }
      setUploadHubOpen(false);
      setSuccessNotice(
        `تم تحديث الجرد اليومي لفرع (${getGovernorateLabel(result.governorate, governorates)}): تم تحديث كمية الكارتون لـ ${formatNumber(
          result.updated
        )} منتج${result.skipped > 0 ? ` (تم تجاهل ${formatNumber(result.skipped)} صف غير مطابق)` : ''}.`
      );
    } catch (err) {
      setDailyParseError(err instanceof Error ? err.message : 'تعذر تحديث الجرد اليومي.');
    } finally {
      dailySyncLockRef.current = false;
      setSyncingDaily(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current || saving) return;
    if (!canManageInventory || (editing && !isAdmin) || !name.trim() || !sku.trim()) return;
    saveLockRef.current = true;
    setSaving(true);
    setActionError(null);
    setSuccessNotice(null);
    try {
      const safeUnits = Math.max(1, Math.round(unitsPerCarton || 1));
      await api.saveProduct(token, {
        id: editing?.id,
        sku: sku.trim(),
        name: name.trim(),
        category: normalizeCategory(category),
        unit: 'كارتون',
        unitsPerCarton: safeUnits,
        pieceWeight: formatPieceWeight(pieceWeight).slice(0, FIELD_LIMITS.pieceWeight),
        retailPiecePrice,
        wholesalePiecePrice,
        imageUrl: isAdmin ? imageUrl.trim() : undefined,
        governorate: isScopedGov ? userGovernorate : productGov,
        stock,
        minStock: Math.max(0, Math.round(minStock || 0)),
        isActive,
      });
      await onRefresh();
      setFormOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حفظ المنتج.');
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !promoTitle.trim() || !promoGift.trim()) return;
    setSavingPromo(true);
    setActionError(null);
    try {
      await api.createPromoOffer(token, {
        title: promoTitle.trim(),
        conditionText: promoCondition.trim() || 'حسب الكمية المحددة',
        giftText: promoGift.trim(),
        governorate: promoGov,
      });
      await onRefresh();
      setAddPromoOpen(false);
      setPromoOpen(true);
      setSuccessNotice('تمت إضافة العرض الترويجي بنجاح.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر إضافة العرض الترويجي.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleDeletePromo = async (promoId: string) => {
    if (!isAdmin) return;
    setDeletingPromoId(promoId);
    setActionError(null);
    try {
      await api.deletePromoOffer(token, promoId);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حذف العرض.');
    } finally {
      setDeletingPromoId(null);
    }
  };

  const handleModalImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isAdmin) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setImageUrl(compressed);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تحميل الصورة.');
    }
  };

  const handleQuickModalFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isAdmin) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setPendingQuickImage(compressed);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر معالجة الصورة.');
    }
  };

  const handleSaveQuickImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !selectedImageProductId) return;
    setUpdatingQuickImage(true);
    setActionError(null);
    try {
      const res = await api.updateProductImage(token, selectedImageProductId, pendingQuickImage);
      await onRefresh();
      setChangeImageModalOpen(false);
      setSuccessNotice(
        res.syncedCount && res.syncedCount > 0
          ? `تم تحديث صورة المنتج ومزامنتها مع ${formatNumber(res.syncedCount)} منتج بنفس الكود في المحافظات الأخرى.`
          : 'تم تحديث صورة المنتج بنجاح.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حفظ صورة المنتج.');
    } finally {
      setUpdatingQuickImage(false);
    }
  };

  const triggerCardImageUpload = (p: Product) => {
    if (!isAdmin) return;
    setImageUploadProduct(p);
    cardImageInputRef.current?.click();
  };

  const handleCardImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = imageUploadProduct;
    setImageUploadProduct(null);
    if (!file || !target || !isAdmin) return;
    setActionError(null);
    try {
      const compressed = await compressImageFile(file);
      const res = await api.updateProductImage(token, target.id, compressed);
      await onRefresh();
      setSuccessNotice(
        res.syncedCount && res.syncedCount > 0
          ? `تم تحديث صورة المنتج "${target.name}" ومزامنتها مع ${formatNumber(res.syncedCount)} منتج بنفس الكود في المحافظات الأخرى.`
          : `تم تحديث صورة المنتج "${target.name}".`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تحديث صورة المنتج.');
    }
  };

  const handleAdjustStock = async (p: Product, nextStock: number) => {
    if (!canManageInventory) return;
    if (adjustingLockRef.current.has(p.id)) return;
    adjustingLockRef.current.add(p.id);
    setAdjustingStockId(p.id);
    setActionError(null);
    try {
      await api.adjustStock(token, p.id, Math.max(0, nextStock));
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تحديث الرصيد.');
    } finally {
      adjustingLockRef.current.delete(p.id);
      setAdjustingStockId((prev) => (prev === p.id ? null : prev));
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isAdmin) return;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteProduct(token, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر حذف المنتج.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && products.length === 0) {
    return <CardsGridSkeleton count={6} />;
  }

  return (
    <div className="space-y-4">
      <input
        ref={cardImageInputRef}
        type="file"
        accept="image/*"
        onChange={handleCardImagePick}
        className="hidden"
      />

      {actionError && (
        <div
          role="alert"
          className="no-print p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successNotice && (
        <div
          role="status"
          className="no-print p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successNotice}</span>
          </div>
          <button type="button" onClick={() => setSuccessNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ─── 1. Top 50/50 Split: قائمة المنتجات والأصناف | جدول عروض الهدايا الترويجية ─── */}
      <div className="no-print grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        {/* ─── Right Half: قائمة المنتجات والأصناف ────────────────────────── */}
        <div className="bg-gradient-to-l from-emerald-50/60 via-white to-white dark:from-emerald-950/20 dark:via-slate-900 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/70 rounded-2xl px-4 sm:px-5 py-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3 min-h-[76px]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                قائمة المنتجات والأصناف
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                إدارة الأصناف، رفع الجرد، والتسعير
                {isScopedGov
                  ? ` • جرد فرع ${getGovernorateLabel(scopedGov || userGovernorate, governorates)} (مفصول)`
                  : govFilter !== 'الكل'
                  ? ` • فرع ${getGovernorateLabel(govFilter, governorates)} (مفصول)`
                  : ' • كل الفروع'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canManageInventory && (
              <button
                type="button"
                onClick={() => openUploadHub('daily')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>رفع جرد</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={openChangeImageModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer transition-colors whitespace-nowrap"
              >
                <ImagePlus className="w-4 h-4 shrink-0" />
                <span>تغيير صورة</span>
              </button>
            )}
          </div>
        </div>

        {/* ─── Left Half: جدول عروض الهدايا الترويجية ─────────────────────── */}
        <div className="bg-amber-50/90 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/70 rounded-2xl shadow-sm overflow-hidden min-h-[76px]">
          <div className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 min-h-[76px]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/50 border border-amber-200 dark:border-amber-700/60 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                <Gift className="w-5 h-5" />
              </div>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                  جدول عروض الهدايا الترويجية
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-bold tabular-nums shrink-0">
                  {formatNumber(visiblePromos.length)} عروض
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenOffers && (
                <button
                  type="button"
                  onClick={onOpenOffers}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer transition-colors whitespace-nowrap"
                >
                  <span>صفحة العروض والتخفيضات</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={openAddPromo}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-l from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer transition-all whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة عرض</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPromoOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-100/80 dark:bg-amber-900/40 hover:bg-amber-200/80 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap"
              >
                <span>{promoOpen ? 'إخفاء' : 'عرض'}</span>
                {promoOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {promoOpen && (
            <div className="border-t border-amber-200/80 dark:border-amber-800/60 bg-white/80 dark:bg-slate-900/80 px-4 sm:px-5 py-3">
              {visiblePromos.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-3">
                  لا توجد عروض هدايا ترويجية مضافة حالياً.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-amber-200/70 dark:border-amber-800/50 text-slate-500 dark:text-slate-400 text-xs">
                        <th className="py-2 px-3 font-semibold">العرض / المادة</th>
                        <th className="py-2 px-3 font-semibold">الشرط / الكمية</th>
                        <th className="py-2 px-3 font-semibold">الهدية الترويجية</th>
                        <th className="py-2 px-3 font-semibold">النطاق</th>
                        {isAdmin && <th className="py-2 px-3 font-semibold text-center">إجراء</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100 dark:divide-amber-900/40">
                      {visiblePromos.map((pr) => (
                        <tr key={pr.id}>
                          <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100">
                            {pr.title}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                            {pr.conditionText}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-amber-700 dark:text-amber-400">
                            {pr.giftText}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="inline-block px-2 py-0.5 rounded-full text-[11px] bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-medium">
                              {pr.governorate === 'الكل' ? 'كل المحافظات' : pr.governorate}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                disabled={deletingPromoId === pr.id}
                                onClick={() => handleDeletePromo(pr.id)}
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg cursor-pointer disabled:opacity-50"
                                title="حذف العرض"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ─── 2.5 Branch Separation Bar (جميع محافظات العراق) ──────────── */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>جرد الفروع (مفصول لكل محافظة):</span>
        </div>

        {isScopedGov ? (
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300">
            <span>فرع {getGovernorateLabel(scopedGov || userGovernorate, governorates)}</span>
            <span className="font-mono tabular-nums text-[11px] bg-emerald-600 text-white px-2 py-0.5 rounded-full">
              {formatNumber(productsInSelectedGov.length)} مادة
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {govNames.map((g) => {
              const active = govFilter === g;
              const stat = branchStats[g] || { count: 0, cartons: 0 };
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGovFilter(g)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>فرع {getGovernorateLabel(g, governorates)}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {formatNumber(stat.count)} مادة
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setGovFilter('الكل')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                govFilter === 'الكل'
                  ? 'bg-slate-800 dark:bg-slate-200 border-slate-800 dark:border-slate-200 text-white dark:text-slate-900 shadow-sm'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span>كل الفروع</span>
              <span className="text-[10px] font-mono tabular-nums opacity-80">
                ({formatNumber(products.length)})
              </span>
            </button>
          </div>
        )}
      </div>

      {/* ─── 3. Category Pills + Search + Display & Sort Controls ─────────── */}
      <div className="no-print space-y-3">
        {/* Search + Category Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {searchOpen || search ? (
            <div className="relative min-w-[200px] sm:w-60">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus={searchOpen}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم المنتج أو الكود..."
                className="w-full pr-9 pl-8 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm"
              />
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSearchOpen(false);
                }}
                aria-label="إغلاق البحث"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="بحث باسم المنتج أو الكود"
              className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>
          )}

          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-1">
            الصنف:
          </span>

          <button
            type="button"
            onClick={() => setCategoryFilter('الكل')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === 'الكل'
                ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
            }`}
          >
            الكل
          </button>

          {categoryOptions.map((c) => {
            const active = categoryFilter === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategoryFilter(c)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                }`}
              >
                {c}
              </button>
            );
          })}
        </div>

        {/* Display Mode + Sort Order + Admin Governorate + Value */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                طريقة العرض:
              </span>
              <select
                value={displayMode}
                onChange={(e) => setDisplayMode(e.target.value as DisplayModeOption)}
                className="px-3 py-1.5 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="2">عرض 2 بطاقة</option>
                <option value="3">عرض 3 بطاقات</option>
                <option value="4">عرض 4 بطاقات</option>
                <option value="5">عرض 5 بطاقات</option>
                <option value="table">عرض جدول</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                الترتيب حسب:
              </span>
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrderOption)}
                className="px-3 py-1.5 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="upload">ترتيب الملف المرفوع</option>
                <option value="stock_desc">الأكثر توفراً (كارتون)</option>
                <option value="stock_asc">الأقل توفراً (النواقص أولاً)</option>
                <option value="name">الاسم (أ - ي)</option>
                <option value="sku">كود المنتج</option>
              </select>
            </div>

            {!isScopedGov && (
              <select
                value={govFilter}
                onChange={(e) => setGovFilter(e.target.value)}
                className="px-3 py-1.5 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="الكل">كل المحافظات</option>
                {govNames.map((g) => (
                  <option key={g} value={g}>
                    {getGovernorateLabel(g, governorates)}
                  </option>
                ))}
              </select>
            )}

            {userRole !== 'rep' && userRole !== 'supervisor' && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setInStockOnly(true)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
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
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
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

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>
              العدد:{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                {formatNumber(filtered.length)}
              </strong>
            </span>
            <span>
              قيمة المخزون (جملة):{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                {formatIqd(inventoryValue)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* ─── Product Grid / Table ─────────────────────────────────────────── */}
      {filtered.length === 0 ? (
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-3">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {canManageInventory
              ? `لا يوجد جرد مرفوع لفرع (${getGovernorateLabel(activeGovForActions, governorates)}) مطابق للبحث الحالي. يمكنك رفع جرد هذا الفرع الآن.`
              : `لا يوجد جرد مرفوع لمحافظة ${getGovernorateLabel(scopedGov || activeGovForActions || userGovernorate, governorates)} حالياً. يظهر الجرد هنا فور رفعه من مدخل بيانات المحافظة أو الأدمن.`}
          </p>
          {canManageInventory && (
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => openUploadHub('daily')}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>رفع جرد فرع {getGovernorateLabel(activeGovForActions, governorates)}</span>
              </button>
              <button
                type="button"
                onClick={() => openUploadHub('excel')}
                className="inline-flex items-center gap-2 px-4 py-2 bg-slate-800 dark:bg-slate-700 text-white text-sm font-semibold rounded-xl cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>رفع ملف Excel (8 أعمدة)</span>
              </button>
            </div>
          )}
        </div>
      ) : displayMode !== 'table' ? (
        <>
          <div className={`no-print ${cardsGridClass}`}>
            {visibleProducts.map((p) => {
            const perCarton = Math.max(1, p.unitsPerCarton ?? 1);
            const retailDisplay =
              p.retailPiecePrice !== undefined
                ? p.retailPiecePrice
                : Math.round(((p.salePrice || 0) / perCarton) * 100) / 100;
            const wholesaleDisplay =
              p.wholesalePiecePrice !== undefined
                ? p.wholesalePiecePrice
                : Math.round(((p.costPrice || p.salePrice || 0) / perCarton) * 100) / 100;
            const cartonTotal =
              (wholesaleDisplay > 0 ? wholesaleDisplay : retailDisplay) * perCarton;

            const isOut = p.stock <= 0;
            const isLow = p.stock > 0 && p.stock <= (p.minStock ?? 10);

            const stockBadgeCls = isOut
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : isLow
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300';

            return (
              <div
                key={p.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-2.5 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1.5">
                  <div
                    className={`w-full px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-1.5 text-xs font-bold ${stockBadgeCls}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Package className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-mono tabular-nums truncate">
                        {formatNumber(p.stock)} كارتون
                      </span>
                    </div>
                    {isOut && (
                      <span className="text-[10px] font-bold shrink-0">نفذ المخزون</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
                      {normalizeCategory(p.category)}
                    </span>
                    {!isScopedGov && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {p.governorate}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    {isAdmin ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(p)}
                          title="حذف المنتج"
                          className="w-7 h-7 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerCardImageUpload(p)}
                          title="رفع / تغيير صورة المنتج"
                          className="w-7 h-7 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-teal-700 hover:border-teal-300 cursor-pointer"
                        >
                          <ImagePlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          title="تعديل بيانات المنتج"
                          className="w-7 h-7 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-sky-700 hover:border-sky-300 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <span />
                    )}
                    <span className="font-mono text-[11px] font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                      {p.sku}
                    </span>
                  </div>
                </div>

                <h4 className="text-center font-bold text-sm text-orange-600 dark:text-orange-400 leading-snug line-clamp-2 min-h-[2.2rem] flex items-center justify-center px-1">
                  {p.name}
                </h4>

                <div className="rounded-xl border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-950/50 h-44 sm:h-40 p-0 flex items-center justify-center overflow-hidden">
                  {p.imageUrl ? (
                    <ProductImage
                      src={p.imageUrl}
                      alt={p.name}
                      className="w-full h-full object-contain"
                    />
                  ) : isAdmin ? (
                    <button
                      type="button"
                      onClick={() => triggerCardImageUpload(p)}
                      className="flex flex-col items-center justify-center gap-1 text-slate-300 dark:text-slate-600 hover:text-teal-600 transition-colors cursor-pointer"
                    >
                      <Package className="w-10 h-10 stroke-[1.5]" />
                      <span className="text-[10px] text-slate-400">إضافة صورة</span>
                    </button>
                  ) : (
                    <div className="flex flex-col items-center justify-center text-slate-300 dark:text-slate-600">
                      <Package className="w-10 h-10 stroke-[1.5]" />
                    </div>
                  )}
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-xl py-1.5 grid grid-cols-2 divide-x divide-x-reverse divide-slate-200 dark:divide-slate-700 text-center items-stretch">
                  <div className="px-1 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                    <div className="text-[9.5px] sm:text-[10px] text-slate-500 dark:text-slate-400 leading-tight text-center sm:whitespace-nowrap">العدد بالكارتون</div>
                    <div className="font-bold text-xs sm:text-sm text-orange-600 dark:text-orange-400 tabular-nums leading-tight whitespace-nowrap">
                      {formatNumber(perCarton)}
                    </div>
                  </div>
                  <div className="px-1 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                    <div className="text-[9.5px] sm:text-[10px] text-slate-500 dark:text-slate-400 leading-tight text-center sm:whitespace-nowrap">وزن القطعة</div>
                    <div className="font-bold text-xs sm:text-sm text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight whitespace-nowrap">
                      {formatPieceWeight(p.pieceWeight) || '—'}
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-xl overflow-hidden text-center">
                  <div className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-200 dark:divide-slate-700 items-stretch py-1.5">
                    <div className="px-1 sm:px-2 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                      <div className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 leading-tight text-center sm:whitespace-nowrap">سعر (مفرد)</div>
                      <div className="font-extrabold text-[15px] sm:text-lg text-emerald-700 dark:text-emerald-400 tabular-nums tracking-tight leading-tight whitespace-nowrap">
                        {formatNumber(retailDisplay)}
                      </div>
                    </div>
                    <div className="px-1 sm:px-2 min-w-0 overflow-hidden flex flex-col items-center justify-between gap-0.5">
                      <div className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 leading-tight text-center sm:whitespace-nowrap">الكارتون</div>
                      <div className="font-extrabold text-[15px] sm:text-lg text-violet-700 dark:text-violet-400 tabular-nums tracking-tight leading-tight whitespace-nowrap">
                        {formatNumber(cartonTotal)}
                      </div>
                    </div>
                  </div>
                  <div className="px-2 py-1 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-1 text-[10px] sm:text-xs bg-slate-100/50 dark:bg-slate-800/80">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">سعر القطعة جملة:</span>
                    <span className="font-extrabold text-xs sm:text-sm text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                      {formatIqd(wholesaleDisplay)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          {hasMoreProducts && (
            <div
              ref={productsSentinelRef}
              className="no-print flex flex-wrap items-center justify-center gap-2 py-3"
            >
              <button
                type="button"
                onClick={showMoreProducts}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                عرض المزيد ({formatNumber(visibleProducts.length)} / {formatNumber(filtered.length)})
              </button>
              <button
                type="button"
                onClick={showAllProducts}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                عرض الكل
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">صنف المنتج</th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">كود المنتج</th>
                  <th className="py-3 px-3 font-semibold text-center whitespace-nowrap">عدد بالكارتون</th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">اسم المنتج</th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">وزن القطعة الواحدة</th>
                  <th className="py-3 px-3 font-semibold text-left whitespace-nowrap">سعر القطعة مفرد</th>
                  <th className="py-3 px-3 font-semibold text-left whitespace-nowrap">سعر القطعة جملة</th>
                  <th className="py-3 px-3 font-semibold text-center whitespace-nowrap">عدد الكارتون المتوفر بالمخزن</th>
                  {!isScopedGov && <th className="py-3 px-3 font-semibold whitespace-nowrap">المحافظة</th>}
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">الحالة</th>
                  {isAdmin && (
                    <th className="py-3 px-3 font-semibold text-center whitespace-nowrap">إجراءات</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleProducts.map((p) => {
                  const perCarton = Math.max(1, p.unitsPerCarton ?? 1);
                  const retailDisplay =
                    p.retailPiecePrice !== undefined
                      ? p.retailPiecePrice
                      : Math.round(((p.salePrice || 0) / perCarton) * 100) / 100;
                  const wholesaleDisplay =
                    p.wholesalePiecePrice !== undefined
                      ? p.wholesalePiecePrice
                      : Math.round(((p.costPrice || p.salePrice || 0) / perCarton) * 100) / 100;

                  const statusLabel =
                    p.stock <= 0
                      ? { text: 'نفذ المخزون', cls: 'text-red-700 dark:text-red-400' }
                      : p.stock <= (p.minStock ?? 10)
                      ? { text: 'مخزون منخفض', cls: 'text-amber-700 dark:text-amber-400' }
                      : { text: 'متوفر', cls: 'text-emerald-700 dark:text-emerald-400' };
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {normalizeCategory(p.category)}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-sky-600 dark:text-sky-400 tabular-nums whitespace-nowrap">
                        {p.sku}
                      </td>
                      <td className="py-3 px-3 text-center font-mono tabular-nums text-orange-600 dark:text-orange-400 font-bold">
                        {formatNumber(perCarton)}
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-900 dark:text-slate-100">
                        {p.name}
                      </td>
                      <td className="py-3 px-3 text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
                        {formatPieceWeight(p.pieceWeight) || '—'}
                      </td>
                      <td className="py-3 px-3 text-left font-mono text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums whitespace-nowrap">
                        {formatIqd(retailDisplay)}
                      </td>
                      <td className="py-3 px-3 text-left font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                        {formatIqd(wholesaleDisplay)}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-center gap-1.5">
                          {canManageInventory && (
                            <button
                              type="button"
                              disabled={adjustingStockId === p.id}
                              aria-busy={adjustingStockId === p.id}
                              onClick={() => handleAdjustStock(p, p.stock - 1)}
                              aria-label="إنقاص المخزون"
                              className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                          )}
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums min-w-[36px] text-center inline-flex items-center justify-center">
                            {adjustingStockId === p.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600" />
                            ) : (
                              formatNumber(p.stock)
                            )}
                          </span>
                          {canManageInventory && (
                            <button
                              type="button"
                              disabled={adjustingStockId === p.id}
                              aria-busy={adjustingStockId === p.id}
                              onClick={() => handleAdjustStock(p, p.stock + 1)}
                              aria-label="زيادة المخزون"
                              className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                      {!isScopedGov && (
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {p.governorate || '—'}
                        </td>
                      )}
                      <td className={`py-3 px-3 font-semibold text-xs whitespace-nowrap ${statusLabel.cls}`}>
                        {statusLabel.text}
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => triggerCardImageUpload(p)}
                              title="صورة المنتج"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                            >
                              <ImagePlus className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(p)}
                              title="تعديل"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              title="حذف"
                              className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {hasMoreProducts && (
            <div
              ref={productsSentinelRef}
              className="flex flex-wrap items-center justify-center gap-2 p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
            >
              <button
                type="button"
                onClick={showMoreProducts}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                عرض المزيد ({formatNumber(visibleProducts.length)} / {formatNumber(filtered.length)})
              </button>
              <button
                type="button"
                onClick={showAllProducts}
                className="px-3 py-1.5 text-xs font-medium rounded-lg text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                عرض الكل
              </button>
            </div>
          )}
        </div>
      )}

      {/* ─── Printable PDF Cards Sheet ──────────────────────────────────── */}
      <div id="printable-inventory-cards" className="hidden print:block" dir="rtl">
        <div className="mb-4 pb-3 border-b-2 border-slate-900 flex items-center justify-between">
          <div>
            <h1 className="font-display font-bold text-xl text-slate-900">
              Kallah-Iraq — كتالوج وجرد المنتجات
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              الصنف: {categoryFilter} • المحافظة: {isScopedGov ? userGovernorate : govFilter} • عدد المواد:{' '}
              {formatNumber(filtered.length)}
            </p>
          </div>
          <div dir="ltr" className="text-xs text-slate-500 font-mono">
            {formatDate(new Date())}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {filtered.map((p) => {
            const perCarton = Math.max(1, p.unitsPerCarton ?? 1);
            const retailDisplay =
              p.retailPiecePrice !== undefined
                ? p.retailPiecePrice
                : Math.round(((p.salePrice || 0) / perCarton) * 100) / 100;
            const wholesaleDisplay =
              p.wholesalePiecePrice !== undefined
                ? p.wholesalePiecePrice
                : Math.round(((p.costPrice || p.salePrice || 0) / perCarton) * 100) / 100;
            const cartonTotal =
              (wholesaleDisplay > 0 ? wholesaleDisplay : retailDisplay) * perCarton;
            return (
              <div
                key={`print-${p.id}`}
                className="border border-slate-300 rounded-xl p-2.5 break-inside-avoid flex flex-col gap-1.5 text-center bg-white"
              >
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {formatNumber(p.stock)} كارتون
                  </span>
                  <span className="text-sky-700 font-mono">{p.sku}</span>
                </div>
                <div className="text-xs font-bold text-orange-600 leading-tight min-h-[2rem] flex items-center justify-center">
                  {p.name}
                </div>
                {p.imageUrl ? (
                  <ProductImage src={p.imageUrl} alt={p.name} className="h-20 mx-auto object-contain" />
                ) : (
                  <div className="h-20 flex items-center justify-center text-[10px] text-slate-400 border border-slate-100 rounded">
                    {normalizeCategory(p.category)}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1 text-[10px] bg-slate-50 p-1.5 rounded border border-slate-200">
                  <div>بالكارتون: {formatNumber(perCarton)}</div>
                  <div>الوزن: {formatPieceWeight(p.pieceWeight) || '—'}</div>
                  <div>مفرد: {formatNumber(retailDisplay)}</div>
                  <div>الكارتون: {formatNumber(cartonTotal)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ─── Add Promo Offer Modal (Admin Only) ───────────────────────────── */}
      {addPromoOpen && isAdmin && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAddPromoOpen(false);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreatePromo}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                إضافة عرض هدايا ترويجية
              </h3>
              <button
                type="button"
                onClick={() => setAddPromoOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اسم العرض / الصنف المشمول *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={promoTitle}
                  onChange={(e) => setPromoTitle(e.target.value)}
                  placeholder="مثال: عرض قشطة تتراباك"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  الشرط / الكمية المطلوبة
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={promoCondition}
                  onChange={(e) => setPromoCondition(e.target.value)}
                  placeholder="مثال: عند شراء 10 كارتون"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  الهدية الترويجية *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={promoGift}
                  onChange={(e) => setPromoGift(e.target.value)}
                  placeholder="مثال: 1 كارتون مجاناً"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة / النطاق
                </label>
                <select
                  value={promoGov}
                  onChange={(e) => setPromoGov(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="الكل">كل المحافظات</option>
                  {govNames.map((g) => (
                    <option key={g} value={g}>
                      {getGovernorateLabel(g, governorates)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAddPromoOpen(false)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingPromo}
                aria-busy={savingPromo}
                className="px-4 py-2 text-sm font-bold bg-amber-500 hover:bg-amber-600 text-white rounded-lg cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
              >
                {savingPromo && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{savingPromo ? 'جاري الحفظ...' : 'حفظ العرض'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── Quick Change Image Modal (Admin Only) ────────────────────────── */}
      {changeImageModalOpen && isAdmin && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setChangeImageModalOpen(false);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveQuickImage}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                تغيير صورة منتج
              </h3>
              <button
                type="button"
                onClick={() => setChangeImageModalOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  البحث عن المنتج
                </label>
                <input
                  type="text"
                  value={imagePickerSearch}
                  onChange={(e) => setImagePickerSearch(e.target.value)}
                  placeholder="ابحث بالاسم أو الكود..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اختر المنتج *
                </label>
                <select
                  required
                  value={selectedImageProductId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedImageProductId(id);
                    const found = products.find((item) => item.id === id);
                    setPendingQuickImage(found?.imageUrl || '');
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="">-- اختر منتجاً --</option>
                  {imagePickerProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku}) - {p.governorate}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <div className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {pendingQuickImage ? (
                    <img
                      src={pendingQuickImage}
                      alt="معاينة"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <Package className="w-7 h-7 text-slate-300" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg cursor-pointer">
                    <ImagePlus className="w-4 h-4" />
                    <span>اختيار صورة جديدة</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleQuickModalFilePick}
                      className="hidden"
                    />
                  </label>
                  {pendingQuickImage && (
                    <button
                      type="button"
                      onClick={() => setPendingQuickImage('')}
                      className="px-3 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg cursor-pointer"
                    >
                      إزالة الصورة
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setChangeImageModalOpen(false)}
                className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={updatingQuickImage || !selectedImageProductId}
                aria-busy={updatingQuickImage}
                className="px-4 py-2 text-sm font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
              >
                {updatingQuickImage && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{updatingQuickImage ? 'جاري الحفظ...' : 'حفظ الصورة'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── Add / Edit Single Product Modal ──────────────────────────────── */}
      {formOpen && canManageInventory && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setFormOpen(false);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                {editing ? 'تعديل بيانات المنتج' : 'إضافة منتج جديد'}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  اسم المنتج *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.productName}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  صنف المنتج *
                </label>
                <select
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ProductCategory)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  كود المنتج *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.sku}
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  عدد بالكارتون *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={unitsPerCarton}
                  onChange={(e) => setUnitsPerCarton(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  وزن القطعة الواحدة
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.pieceWeight}
                  value={pieceWeight}
                  onChange={(e) => setPieceWeight(e.target.value)}
                  placeholder="مثال: 90 غم أو 1000 غم"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  سعر القطعة مفرد (د.ع)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={retailPiecePrice}
                  onChange={(e) => setRetailPiecePrice(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  سعر القطعة جملة (د.ع) *
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  step="any"
                  value={wholesalePiecePrice}
                  onChange={(e) => setWholesalePiecePrice(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  عدد الكارتون المتوفر بالمخزن
                </label>
                <input
                  type="number"
                  min={0}
                  value={stock}
                  onChange={(e) => setStock(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  حد التنبيه التلقائي لنفاد المخزون (كارتون)
                </label>
                <input
                  type="number"
                  min={0}
                  value={minStock}
                  onChange={(e) => setMinStock(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  المحافظة / الفرع *
                </label>
                <select
                  value={isScopedGov ? userGovernorate : productGov}
                  disabled={isScopedGov}
                  onChange={(e) => setProductGov(e.target.value as Governorate)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                >
                  {govNames.map((g) => (
                    <option key={g} value={g}>
                      {getGovernorateLabel(g, governorates)}
                    </option>
                  ))}
                </select>
              </div>

              {isAdmin && (
                <div className="sm:col-span-2 space-y-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    صورة المنتج (اختياري)
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden shrink-0">
                      {imageUrl ? (
                        <img src={imageUrl} alt="معاينة" className="max-h-full max-w-full object-contain" />
                      ) : (
                        <Package className="w-6 h-6 text-slate-300" />
                      )}
                    </div>
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer">
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>اختيار صورة</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleModalImagePick}
                          className="hidden"
                        />
                      </label>
                      {imageUrl && (
                        <button
                          type="button"
                          onClick={() => setImageUrl('')}
                          className="px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg cursor-pointer"
                        >
                          حذف الصورة
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="sm:col-span-2 flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    id="product-active"
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="w-4 h-4 accent-teal-700"
                  />
                  <label htmlFor="product-active" className="text-sm text-slate-700 dark:text-slate-300">
                    ظاهرة في نقطة البيع
                  </label>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  سعر الكارتون:{' '}
                  <strong className="font-mono text-violet-700 dark:text-violet-400 tabular-nums">
                    {formatIqd(
                      (wholesalePiecePrice > 0 ? wholesalePiecePrice : retailPiecePrice) *
                        Math.max(1, unitsPerCarton)
                    )}
                  </strong>
                </span>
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
                aria-busy={saving}
                className="px-4 py-2 text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{saving ? 'جاري الحفظ...' : 'حفظ المنتج'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── Upload Hub Modal (Daily Stock Sync + Full 8-Column Excel Import) */}
      {uploadHubOpen && canManageInventory && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setUploadHubOpen(false);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  رفع وتحديث الجرد والمخزون
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  اختر بين التحديث اليومي السريع لكمية الكارتون أو استيراد/تحديث جدول المنتجات الكامل
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadHubOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Switch Tabs */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setUploadTab('daily')}
                className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                  uploadTab === 'daily'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
                }`}
              >
                <RefreshCw className="w-4 h-4" />
                <span>تحديث الجرد اليومي (كارتون فقط)</span>
              </button>
              <button
                type="button"
                onClick={() => setUploadTab('excel')}
                className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                  uploadTab === 'excel'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>استيراد وتحديث كامل Excel (8 أعمدة)</span>
              </button>
            </div>

            {uploadTab === 'daily' ? (
              <form onSubmit={handleDailySyncSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      الفرع / المحافظة *
                    </label>
                    <select
                      value={isScopedGov ? userGovernorate : dailyGov}
                      disabled={isScopedGov}
                      onChange={(e) => setDailyGov(e.target.value as Governorate)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                    >
                      {govNames.map((g) => (
                        <option key={g} value={g}>
                          {getGovernorateLabel(g, governorates)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={handleDownloadDailyTemplate}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>تحميل ملف جرد الفرع الحالي (.xlsx)</span>
                    </button>
                  </div>
                </div>

                <div className="border-2 border-dashed border-emerald-200 dark:border-emerald-800 rounded-xl p-5 text-center space-y-2 bg-emerald-50/40 dark:bg-emerald-950/20">
                  <input
                    ref={dailyFileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleDailyFileChange}
                    className="hidden"
                  />
                  <RefreshCw className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
                  <div className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
                    {dailyFileName
                      ? `الملف المختار: ${dailyFileName}`
                      : 'اختر ملف الجرد اليومي (.xlsx / .xls / .csv)'}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    يقوم بتحديث عدد الكارتون المتوفر بالمخزن أعلى بطاقة كل منتج دون تغيير الأسعار
                  </p>
                  <button
                    type="button"
                    onClick={() => dailyFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>اختيار ملف الجرد اليومي</span>
                  </button>
                </div>

                {dailyParseError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                  >
                    {dailyParseError}
                  </div>
                )}

                {dailyRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      معاينة تحديث الجرد ({formatNumber(dailyMatchedCount)} منتج مطابق من أصل{' '}
                      {formatNumber(dailyRows.length)} صف):
                    </div>
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-60">
                      <table className="w-full text-right border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-500">
                            <th className="py-2 px-3 whitespace-nowrap">كود المنتج</th>
                            <th className="py-2 px-3 whitespace-nowrap">اسم المنتج</th>
                            <th className="py-2 px-3 text-center whitespace-nowrap">الكمية السابقة</th>
                            <th className="py-2 px-3 text-center whitespace-nowrap">الكمية الجديدة (كارتون)</th>
                            <th className="py-2 px-3 text-center whitespace-nowrap">المطابقة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {dailyMatchedPreview.slice(0, 15).map((row, idx) => (
                            <tr key={`${row.sku}-${idx}`}>
                              <td className="py-2 px-3 font-mono text-sky-600 dark:text-sky-400">
                                {row.sku || row.match?.sku || '—'}
                              </td>
                              <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                                {row.match?.name || row.name || '—'}
                              </td>
                              <td className="py-2 px-3 text-center font-mono tabular-nums text-slate-500">
                                {row.matchType === 'branch' && row.match
                                  ? formatNumber(row.match.stock)
                                  : 'جديد بالفرع'}
                              </td>
                              <td className="py-2 px-3 text-center font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                {formatNumber(row.stock)}
                              </td>
                              <td className="py-2 px-3 text-center">
                                {row.matchType === 'branch' ? (
                                  <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
                                    مطابق بالفرع
                                  </span>
                                ) : row.matchType === 'clone' ? (
                                  <span className="inline-block px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-semibold">
                                    سيُضاف للفرع
                                  </span>
                                ) : (
                                  <span className="inline-block px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-semibold">
                                    غير موجود
                                  </span>
                                )}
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
                    onClick={() => setUploadHubOpen(false)}
                    className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={syncingDaily || dailyMatchedCount === 0}
                    aria-busy={syncingDaily}
                    className="px-4 py-2 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg cursor-pointer inline-flex items-center gap-2"
                  >
                    {syncingDaily && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                    <span>{syncingDaily ? 'جاري تحديث الجرد...' : 'اعتماد تحديث الجرد اليومي'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleImportSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      المحافظة المستهدفة *
                    </label>
                    <select
                      value={isScopedGov ? userGovernorate : excelGov}
                      disabled={isScopedGov}
                      onChange={(e) => setExcelGov(e.target.value as Governorate)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-75"
                    >
                      {govNames.map((g) => (
                        <option key={g} value={g}>
                          {getGovernorateLabel(g, governorates)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={handleDownloadTemplate}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>تحميل نموذج Excel الجاهز</span>
                    </button>
                  </div>
                </div>

                <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-5 text-center space-y-2 bg-slate-50/50 dark:bg-slate-800/30">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelFileChange}
                    className="hidden"
                  />
                  <FileSpreadsheet className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
                  <div className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
                    {excelFileName
                      ? `الملف المختار: ${excelFileName}`
                      : 'اختر ملف Excel (.xlsx / .xls / .csv)'}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    الأعمدة المدعومة: صنف المنتج، كود المنتج، عدد بالكارتون، اسم المنتج، وزن القطعة الواحدة، سعر القطعة مفرد، سعر القطعة جملة، عدد الكارتون المتوفر بالمخزن
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>اختيار ملف من الجهاز</span>
                  </button>
                </div>

                {excelParseError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                  >
                    {excelParseError}
                  </div>
                )}

                {excelRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      معاينة المنتجات المستخرجة ({formatNumber(excelRows.length)} منتج):
                    </div>
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-56">
                      <table className="w-full text-right border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-500">
                            <th className="py-2 px-2.5 whitespace-nowrap">صنف المنتج</th>
                            <th className="py-2 px-2.5 whitespace-nowrap">كود المنتج</th>
                            <th className="py-2 px-2.5 text-center whitespace-nowrap">عدد بالكارتون</th>
                            <th className="py-2 px-2.5 whitespace-nowrap">اسم المنتج</th>
                            <th className="py-2 px-2.5 whitespace-nowrap">وزن القطعة الواحدة</th>
                            <th className="py-2 px-2.5 text-left whitespace-nowrap">سعر القطعة مفرد</th>
                            <th className="py-2 px-2.5 text-left whitespace-nowrap">سعر القطعة جملة</th>
                            <th className="py-2 px-2.5 text-center whitespace-nowrap">عدد الكارتون المتوفر بالمخزن</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {excelRows.slice(0, 10).map((row, idx) => (
                            <tr key={`${row.sku}-${idx}`}>
                              <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {row.category}
                              </td>
                              <td className="py-2 px-2.5 font-mono text-slate-500 whitespace-nowrap">
                                {row.sku || 'تلقائي'}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono tabular-nums">
                                {formatNumber(row.unitsPerCarton)}
                              </td>
                              <td className="py-2 px-2.5 font-medium text-slate-800 dark:text-slate-200">
                                {row.name}
                              </td>
                              <td className="py-2 px-2.5 text-slate-500 whitespace-nowrap">
                                {formatPieceWeight(row.pieceWeight) || '—'}
                              </td>
                              <td className="py-2 px-2.5 text-left font-mono tabular-nums whitespace-nowrap">
                                {formatIqd(row.retailPiecePrice)}
                              </td>
                              <td className="py-2 px-2.5 text-left font-mono tabular-nums whitespace-nowrap">
                                {formatIqd(row.wholesalePiecePrice)}
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono tabular-nums">
                                {formatNumber(row.stock)}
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
                    onClick={() => setUploadHubOpen(false)}
                    className="px-4 py-2 text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={importing || excelRows.length === 0}
                    aria-busy={importing}
                    className="px-4 py-2 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg cursor-pointer inline-flex items-center gap-2"
                  >
                    {importing && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                    <span>{importing ? 'جاري الرفع والتحديث...' : 'اعتماد ورفع المنتجات'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="حذف المنتج من المخزون"
        message={
          deleteTarget
            ? `هل تريد حذف "${deleteTarget.name}" نهائياً من كتالوج المنتجات؟`
            : ''
        }
        confirmLabel="حذف المنتج"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
