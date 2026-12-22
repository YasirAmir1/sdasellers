export const DEFAULT_GOVERNORATES = [
  'بغداد',
  'البصرة',
  'نينوى',
  'أربيل',
  'السليمانية',
  'دهوك',
  'كركوك',
  'تكريت',
  'ديالى',
  'الانبار',
  'بابل',
  'كربلاء',
  'النجف',
  'واسط',
  'القادسية',
  'ذي قار',
  'ميسان',
  'المثنى',
] as const;
export const GOVERNORATES = DEFAULT_GOVERNORATES;

export type Governorate = string;

export const GOVERNORATE_LABELS: Record<string, string> = {
  بغداد: 'بغداد',
  البصرة: 'البصرة',
  نينوى: 'نينوى (الموصل)',
  أربيل: 'أربيل',
  السليمانية: 'السليمانية',
  دهوك: 'دهوك',
  كركوك: 'كركوك',
  تكريت: 'صلاح الدين (تكريت)',
  ديالى: 'ديالى',
  الانبار: 'الأنبار',
  بابل: 'بابل',
  كربلاء: 'كربلاء',
  النجف: 'النجف',
  واسط: 'واسط',
  القادسية: 'القادسية (الديوانية)',
  'ذي قار': 'ذي قار (الناصرية)',
  ميسان: 'ميسان (العمارة)',
  المثنى: 'المثنى (السماوة)',
};

export interface GovernorateConfig {
  id: string;
  name: string;
  label: string;
  branchName: string;
  phone: string;
  address: string;
  invoiceFooter: string;
  defaultWorkingDays: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

function normalizeGovArabicKey(val?: string): string {
  return String(val ?? '')
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeGovName(
  val?: string,
  governorates?: GovernorateConfig[]
): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (
    s === 'كل المحافظات' ||
    s === 'كل المناطق' ||
    s === 'الكل' ||
    s.toLowerCase() === 'all'
  ) {
    return '';
  }

  const key = normalizeGovArabicKey(s);

  if (key.includes('بغداد') || key.includes('الكرخ') || key.includes('الرصافه')) {
    return 'بغداد';
  }
  if (key.includes('بصره') || key.includes('الزبير')) {
    return 'البصرة';
  }
  if (key.includes('نينوي') || key.includes('موصل')) {
    return 'نينوى';
  }
  if (key.includes('اربيل')) {
    return 'أربيل';
  }
  if (key.includes('سليمانيه')) {
    return 'السليمانية';
  }
  if (key.includes('دهوك') || key.includes('زاخو')) {
    return 'دهوك';
  }
  if (key.includes('كركوك')) {
    return 'كركوك';
  }
  if (
    key.includes('تكريت') ||
    key.includes('صلاح الدين') ||
    key.includes('بيجي') ||
    key.includes('سامراء') ||
    key.includes('الدور') ||
    key.includes('بلد') ||
    key.includes('الشرقاط')
  ) {
    return 'تكريت';
  }
  if (key.includes('ديالي') || key.includes('بعقوبه')) {
    return 'ديالى';
  }
  if (key.includes('انبار') || key.includes('الرمادي') || key.includes('الفلوجه')) {
    return 'الانبار';
  }
  if (key.includes('بابل') || key.includes('الحله')) {
    return 'بابل';
  }
  if (key.includes('كربلاء')) {
    return 'كربلاء';
  }
  if (key.includes('نجف')) {
    return 'النجف';
  }
  if (key.includes('واسط') || key.includes('الكوت')) {
    return 'واسط';
  }
  if (key.includes('قادسيه') || key.includes('ديوانيه')) {
    return 'القادسية';
  }
  if (key.includes('ذي قار') || key.includes('ناصريه')) {
    return 'ذي قار';
  }
  if (key.includes('ميسان') || key.includes('عماره')) {
    return 'ميسان';
  }
  if (key.includes('مثني') || key.includes('سماوه')) {
    return 'المثنى';
  }

  if (governorates && governorates.length > 0) {
    const exact = governorates.find(
      (g) =>
        normalizeGovArabicKey(g.name) === key ||
        normalizeGovArabicKey(g.label) === key ||
        normalizeGovArabicKey(g.id) === key
    );
    if (exact) return exact.name;
  }

  return s;
}

export function getGovernorateNames(governorates?: GovernorateConfig[]): string[] {
  if (!governorates || governorates.length === 0) {
    return [...DEFAULT_GOVERNORATES];
  }
  const active = governorates.filter((g) => g.isActive !== false).map((g) => g.name);
  return active.length > 0 ? active : [...DEFAULT_GOVERNORATES];
}

export function getGovernorateLabel(
  zone?: string,
  governorates?: GovernorateConfig[]
): string {
  const clean = String(zone ?? '').trim();
  if (!clean) return '';
  if (governorates && governorates.length > 0) {
    const key = normalizeGovArabicKey(clean);
    const match = governorates.find(
      (g) =>
        normalizeGovArabicKey(g.name) === key ||
        normalizeGovArabicKey(g.label) === key
    );
    if (match) return match.label || match.name;
  }
  return GOVERNORATE_LABELS[clean] || clean;
}

export type UserRole = 'admin' | 'sales_manager' | 'supervisor' | 'data_entry' | 'rep';

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدير عام التطبيق',
  sales_manager: 'مدير مبيعات',
  supervisor: 'مشرف مبيعات',
  data_entry: 'مدخل بيانات',
  rep: 'مندوب مبيعات',
};

export const PRODUCT_CATEGORIES = [
  'قشطة',
  'جبن بيتزا',
  'جبن 1',
  'جبن ويلي',
  'لبن',
  'حليب بطل',
  'حليب باكيت',
  'عصير',
  'دوغ',
  'دانيت',
  'حلويات',
  'صوصج',
  'بيتزا جاهز وبركر ومقرمش',
  'صلصات',
  'منتجات بروتين',
  'خضراوات مجمدة و فنكر',
  'منتج جديد',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const PAYMENT_METHODS_RECEIPT = [
  'نقدي',
  'زين كاش',
  'ماستر كارد',
  'تحويل مصرفي',
] as const;

export type ReceiptPaymentMethod = (typeof PAYMENT_METHODS_RECEIPT)[number];

export type InvoicePaymentMode = 'cash' | 'credit' | 'partial';
export type InvoiceStatus = 'paid' | 'partial' | 'credit' | 'cancelled';

export interface AppUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  assignedZone: string;
  supervisorId?: string;
  repCode?: string;
  phone?: string;
  isActive: boolean;
  visiblePassword?: string;
  createdAt?: string;
  updatedAt?: string;
}

export const TARGET_CATEGORIES = PRODUCT_CATEGORIES;

export type TargetCategory = (typeof TARGET_CATEGORIES)[number];

export interface MonthlyTarget {
  id: string;
  governorate: Governorate;
  year: number;
  month: number; // 1-12
  repId: string;
  repName: string;
  supervisorId: string;
  category: TargetCategory;
  monthlyTarget: number;
  importedMonthlySales?: number;
  salesImportedAt?: string;
  updatedAt: string;
}

export interface RepPerformanceBonus {
  id: string; // `${governorate}_${year}_${month}_${repId}`
  governorate: Governorate;
  year: number;
  month: number;
  repId: string;
  repName: string;
  supervisorId: string;
  incentiveAmount: number; // الحوافز لحد الان (د.ع)
  monetaryTarget: number; // تاركت ديناري شهري (د.ع)
  monetarySales: number; // مبيعات ديناري شهري (د.ع)
  requiredShops: number; // مطلوب تبيع لعدد محلات
  soldShops: number; // تم بيع لعدد محلات
  confirmProductName: string; // اسم المنتج التأكيدي
  confirmCustomersTarget: number; // تاركت زبائن شهري
  confirmCustomersSold: number; // تم بيع لهم
  updatedAt: string;
}

export interface ExcelTargetImportRow {
  repName: string;
  category: TargetCategory;
  monthlyTarget: number;
  monthlySales: number;
  incentiveAmount?: number;
  monetaryTarget?: number;
  monetarySales?: number;
  requiredShops?: number;
  soldShops?: number;
  confirmProductName?: string;
  confirmCustomersTarget?: number;
  confirmCustomersSold?: number;
}

export interface WorkingDays {
  id: string; // `${governorate}_${year}_${month}`
  governorate: Governorate;
  year: number;
  month: number;
  workingDays: number;
  updatedAt: string;
}

export interface BusinessSettings {
  businessName: string;
  businessPhone: string;
  businessAddress: string;
  invoiceFooter: string;
  exchangeRateIqd: number;
  updatedAt: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: ProductCategory;
  unit: string;
  unitsPerCarton?: number;
  pieceWeight?: string;
  retailPiecePrice?: number;
  wholesalePiecePrice?: number;
  imageUrl?: string;
  sortOrder?: number;
  governorate: string;
  costPrice: number;
  salePrice: number;
  stock: number;
  minStock: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type OfferAudienceType = 'retail' | 'wholesale';

export interface PromoOffer {
  id: string;
  title: string;
  conditionText: string;
  giftText: string;
  governorate: string;
  customerType?: OfferAudienceType;
  productSku?: string;
  productName?: string;
  giftProductSku?: string;
  giftProductName?: string;
  requiredQty?: number;
  giftQty?: number;
  startDate?: string;
  endDate?: string;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PriceDiscountOffer {
  id: string;
  invoiceType: OfferAudienceType;
  productSku: string;
  productName: string;
  minQty: number;
  maxQty: number;
  discountPercent: number;
  startDate: string;
  endDate: string;
  notes?: string;
  governorate: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExcelProductRow {
  sku: string;
  name: string;
  category: ProductCategory;
  unitsPerCarton: number;
  pieceWeight: string;
  retailPiecePrice: number;
  wholesalePiecePrice: number;
  stock: number;
  imageUrl?: string;
  unit?: string;
  costPrice?: number;
  salePrice?: number;
  minStock?: number;
  isActive?: boolean;
}

export interface DailyStockRow {
  sku: string;
  name: string;
  stock: number;
}

export interface Customer {
  id: string;
  customerCode?: string;
  name: string;
  shopName: string;
  phone: string;
  zone: string;
  addressNote: string;
  location?: string;
  routeDay?: string;
  customerType?: string;
  repName?: string;
  repCode?: string;
  repId?: string;
  supervisorId?: string;
  sortOrder?: number;
  creditLimit: number;
  balance: number;
  totalPurchases: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExcelCustomerRow {
  customerCode: string;
  shopName: string;
  name: string;
  phone: string;
  addressNote: string;
  location: string;
  routeDay: string;
  customerType: string;
  repName: string;
  repCode: string;
}

export interface InvoiceLineItem {
  productId: string;
  productName: string;
  unit: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  cartons?: number;
  pieces?: number;
  unitsPerCarton?: number;
  pieceWeight?: string;
  category?: string;
  sku?: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  zone: string;
  items: InvoiceLineItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  paymentMethod: InvoicePaymentMode;
  status: InvoiceStatus;
  notes: string;
  createdByUserId?: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  receiptNumber: string;
  customerId: string;
  customerName: string;
  invoiceId: string;
  amount: number;
  method: ReceiptPaymentMethod;
  notes: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface DebtRecord {
  id: string;
  governorate: Governorate;
  repId: string;
  repName: string;
  repCode?: string;
  supervisorId: string;
  customerId?: string;
  customerCode: string;
  customerName: string;
  customerPhone: string;
  amount: number;
  originalAmount: number;
  paidAmount: number;
  invoiceDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  status: 'open' | 'partial' | 'paid';
  notes: string;
  source?: 'excel' | 'invoice' | 'manual';
  invoiceId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExcelDebtRow {
  repName: string;
  repCode?: string;
  governorate?: string;
  customerName: string;
  customerPhone: string;
  customerCode: string;
  amount: number;
  invoiceDate: string;
  dueDate: string;
  notes?: string;
}

export type NavSection =
  | 'dashboard'
  | 'pos'
  | 'invoices'
  | 'customers'
  | 'debts'
  | 'inventory'
  | 'offers'
  | 'reps_reports'
  | 'supervisors_reports'
  | 'managers_reports'
  | 'performance_reports'
  | 'targets'
  | 'users'
  | 'settings';

export const FIELD_LIMITS = {
  username: 40,
  displayName: 80,
  businessName: 120,
  businessPhone: 30,
  businessAddress: 200,
  invoiceFooter: 250,
  sku: 40,
  productName: 120,
  category: 60,
  pieceWeight: 40,
  unit: 30,
  customerName: 120,
  shopName: 120,
  phone: 30,
  zone: 60,
  addressNote: 200,
  customerCode: 40,
  location: 300,
  routeDay: 40,
  customerType: 30,
  repName: 80,
  repCode: 40,
  invoiceNotes: 300,
  paymentNotes: 250,
  maxInvoiceItems: 40,
} as const;
