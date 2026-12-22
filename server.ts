import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import zlib from 'zlib';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PORT = 3000;

// Session signing secret: use process.env.SESSION_SECRET if provided,
// otherwise lazily load/persist a stable random server secret in Firestore
// so server restarts never invalidate active user sessions.
const ENV_SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : '';
let SESSION_SECRET = ENV_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
let sessionSecretLoadedFromDb = Boolean(ENV_SESSION_SECRET);

const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 365; // 1 year sliding persistent session until explicit logout
const SESSION_COOKIE_NAME = 'kallah_session';

const ENV_ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
const ENV_ADMIN_PASSCODE = (process.env.ADMIN_PASSCODE || '').trim();

const rawEnvProjectId = (
  process.env.CUSTOM_FIREBASE_PROJECT_ID ||
  process.env.FIREBASE_PROJECT_ID ||
  ''
).trim();
const FIREBASE_PROJECT_ID =
  rawEnvProjectId && rawEnvProjectId !== 'gen-lang-client-0763595243'
    ? rawEnvProjectId
    : 'sda-team';

const rawEnvDatabaseId = (
  process.env.CUSTOM_FIREBASE_DATABASE_ID ||
  process.env.FIREBASE_DATABASE_ID ||
  '(default)'
).trim();
const FIREBASE_DATABASE_ID =
  !rawEnvDatabaseId || rawEnvDatabaseId.toLowerCase() === 'default'
    ? '(default)'
    : rawEnvDatabaseId;

let firestoreInitError: unknown = null;
let firestoreInstance: FirebaseFirestore.Firestore | null = null;

try {
  const adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID });

  firestoreInstance =
    FIREBASE_DATABASE_ID && FIREBASE_DATABASE_ID !== '(default)'
      ? getFirestore(adminApp, FIREBASE_DATABASE_ID)
      : getFirestore(adminApp);
} catch (err) {
  firestoreInitError = err;
  const initCode = (err as { code?: number | string } | null)?.code ?? 'INIT_ERROR';
  const initMsg = err instanceof Error ? err.message : String(err);
  console.error(
    `Firestore initialization failed [code=${String(initCode)}] for project "${FIREBASE_PROJECT_ID}" (${FIREBASE_DATABASE_ID}): ${initMsg}`
  );
}

function getFirestoreClient(): FirebaseFirestore.Firestore {
  if (!firestoreInstance) {
    throw firestoreInitError instanceof Error
      ? firestoreInitError
      : new Error(`FAILED_INIT: تعذر تهيئة عميل Firestore لمشروع (${FIREBASE_PROJECT_ID}).`);
  }
  return firestoreInstance;
}

const firestore = new Proxy({} as FirebaseFirestore.Firestore, {
  get(_target, prop) {
    const client = getFirestoreClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

const COL_USERS = 'yasir_tikrit_users';
const COL_SETTINGS = 'yasir_tikrit_settings';
const COL_PRODUCTS = 'yasir_tikrit_products';
const COL_CUSTOMERS = 'yasir_tikrit_customers';
const COL_INVOICES = 'yasir_tikrit_invoices';
const COL_PAYMENTS = 'yasir_tikrit_payments';
const COL_TARGETS = 'yasir_tikrit_monthly_targets';
const COL_WORKING_DAYS = 'yasir_tikrit_working_days';
const COL_PROMOS = 'yasir_tikrit_promos';
const COL_DISCOUNT_OFFERS = 'yasir_tikrit_discount_offers';
const COL_DEBTS = 'yasir_tikrit_debts';
const COL_REP_BONUSES = 'yasir_tikrit_rep_bonuses';
const COL_GOVERNORATES = 'yasir_tikrit_governorates';

const VALID_TARGET_CATEGORIES = [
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

const VALID_ROLES = ['admin', 'sales_manager', 'supervisor', 'data_entry', 'rep'] as const;
type UserRole = (typeof VALID_ROLES)[number];

const VALID_PAYMENT_MODES = ['cash', 'credit', 'partial'];
const VALID_RECEIPT_METHODS = ['نقدي', 'زين كاش', 'ماستر كارد', 'تحويل مصرفي'];

function normalizeApprovedCategory(val: unknown): string | null {
  const s = clampStr(val, 60).replace(/\s+/g, ' ');
  const mapped = s === 'خضراوات مجمدة وفنكر' ? 'خضراوات مجمدة و فنكر' : s;
  if ((VALID_TARGET_CATEGORIES as readonly string[]).includes(mapped)) {
    return mapped;
  }
  return null;
}

function formatPieceWeight(val: unknown): string {
  const raw = String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim();

  if (!raw || raw === '—' || raw === '-') return '';

  const formatGrams = (grams: number): string => {
    if (grams >= 1000) {
      const kg = Math.round((grams / 1000) * 1000) / 1000;
      return `${kg} كيلو`;
    }
    return `${grams} غم`;
  };

  const kgMatch = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*(?:كيلو|كغم|كجم|كغ|kg|kgs)$/i);
  if (kgMatch) {
    const n = Number(kgMatch[1]);
    if (!Number.isFinite(n) || n <= 0) return '';
    const grams = Math.round(n * 1000 * 100) / 100;
    return formatGrams(grams);
  }

  const gMatch = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*(?:غم|غ|جم|gm|gr|g)$/i);
  if (gMatch) {
    const n = Number(gMatch[1]);
    if (!Number.isFinite(n) || n <= 0) return '';
    const grams = n < 1 ? Math.round(n * 1000 * 100) / 100 : Math.round(n * 100) / 100;
    return formatGrams(grams);
  }

  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return '';
    const grams = n < 10 ? Math.round(n * 1000 * 100) / 100 : Math.round(n * 100) / 100;
    return formatGrams(grams);
  }

  return clampStr(raw, 40);
}

interface StoredGovernorate {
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
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_GOVERNORATE_SEEDS: StoredGovernorate[] = [
  { id: 'gov_baghdad', name: 'بغداد', label: 'بغداد', branchName: 'فرع بغداد', phone: '', address: 'بغداد', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_basra', name: 'البصرة', label: 'البصرة', branchName: 'فرع البصرة', phone: '', address: 'البصرة', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_nineveh', name: 'نينوى', label: 'نينوى (الموصل)', branchName: 'فرع نينوى (الموصل)', phone: '', address: 'نينوى - الموصل', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_erbil', name: 'أربيل', label: 'أربيل', branchName: 'فرع أربيل', phone: '', address: 'أربيل', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_sulaymaniyah', name: 'السليمانية', label: 'السليمانية', branchName: 'فرع السليمانية', phone: '', address: 'السليمانية', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_duhok', name: 'دهوك', label: 'دهوك', branchName: 'فرع دهوك', phone: '', address: 'دهوك', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_kirkuk', name: 'كركوك', label: 'كركوك', branchName: 'فرع كركوك', phone: '', address: 'كركوك', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_tikrit', name: 'تكريت', label: 'صلاح الدين (تكريت)', branchName: 'فرع صلاح الدين (تكريت)', phone: '', address: 'تكريت - صلاح الدين', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_diyala', name: 'ديالى', label: 'ديالى', branchName: 'فرع ديالى', phone: '', address: 'ديالى', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_anbar', name: 'الانبار', label: 'الأنبار', branchName: 'فرع الأنبار', phone: '', address: 'الأنبار', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_babylon', name: 'بابل', label: 'بابل', branchName: 'فرع بابل', phone: '', address: 'بابل - الحلة', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_karbala', name: 'كربلاء', label: 'كربلاء', branchName: 'فرع كربلاء', phone: '', address: 'كربلاء المقدسة', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_najaf', name: 'النجف', label: 'النجف', branchName: 'فرع النجف', phone: '', address: 'النجف الأشرف', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_wasit', name: 'واسط', label: 'واسط', branchName: 'فرع واسط', phone: '', address: 'واسط - الكوت', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_qadisiyah', name: 'القادسية', label: 'القادسية (الديوانية)', branchName: 'فرع القادسية (الديوانية)', phone: '', address: 'الديوانية - القادسية', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_dhiqar', name: 'ذي قار', label: 'ذي قار (الناصرية)', branchName: 'فرع ذي قار (الناصرية)', phone: '', address: 'ذي قار - الناصرية', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_maysan', name: 'ميسان', label: 'ميسان (العمارة)', branchName: 'فرع ميسان (العمارة)', phone: '', address: 'ميسان - العمارة', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
  { id: 'gov_muthanna', name: 'المثنى', label: 'المثنى (السماوة)', branchName: 'فرع المثنى (السماوة)', phone: '', address: 'المثنى - السماوة', invoiceFooter: '', defaultWorkingDays: 26, isDefault: true, isActive: true, createdAt: '', updatedAt: '' },
];

let cachedGovernorates: StoredGovernorate[] = DEFAULT_GOVERNORATE_SEEDS.map((g) => ({ ...g }));
let govCacheLoadedAt = 0;
let govLoadPromise: Promise<StoredGovernorate[]> | null = null;
const GOV_CACHE_TTL_MS = 15 * 60 * 1000;
const DATA_CACHE_TTL_MS = 15 * 60 * 1000;

function mergeGovernorateDocs(docs: StoredGovernorate[]): StoredGovernorate[] {
  const byId = new Map<string, StoredGovernorate>();
  const byNameKey = new Map<string, StoredGovernorate>();
  for (const d of docs) {
    if (!d || typeof d !== 'object') continue;
    if (d.id) byId.set(d.id, d);
    if (d.name) byNameKey.set(normalizeMatchText(d.name), d);
  }

  const defaultsMerged: StoredGovernorate[] = DEFAULT_GOVERNORATE_SEEDS.map((seed) => {
    const found = byId.get(seed.id) || byNameKey.get(normalizeMatchText(seed.name));
    if (!found) return { ...seed };
    return {
      ...seed,
      label: clampStr(found.label, 80) || seed.label,
      branchName: clampStr(found.branchName, 120) || seed.branchName,
      phone: clampPhone(found.phone, 30),
      address: clampStr(found.address, 200) || seed.address,
      invoiceFooter: clampStr(found.invoiceFooter, 250),
      defaultWorkingDays: Math.min(
        31,
        Math.max(1, Math.round(clampNum(found.defaultWorkingDays) || seed.defaultWorkingDays || 26))
      ),
      isDefault: true,
      isActive: found.isActive !== false,
      createdAt: found.createdAt || seed.createdAt,
      updatedAt: found.updatedAt || seed.updatedAt,
    };
  });

  const defaultKeys = new Set(defaultsMerged.map((g) => normalizeMatchText(g.name)));
  const defaultIds = new Set(defaultsMerged.map((g) => g.id));

  const customDocs = docs
    .filter(
      (d) =>
        d &&
        typeof d.name === 'string' &&
        d.name.trim().length >= 2 &&
        !defaultIds.has(d.id) &&
        !defaultKeys.has(normalizeMatchText(d.name))
    )
    .map((d) => ({
      id: clampStr(d.id, 128),
      name: clampStr(d.name, 60),
      label: clampStr(d.label, 80) || clampStr(d.name, 60),
      branchName: clampStr(d.branchName, 120) || `فرع ${clampStr(d.name, 60)}`,
      phone: clampPhone(d.phone, 30),
      address: clampStr(d.address, 200) || clampStr(d.name, 60),
      invoiceFooter: clampStr(d.invoiceFooter, 250),
      defaultWorkingDays: Math.min(
        31,
        Math.max(1, Math.round(clampNum(d.defaultWorkingDays) || 26))
      ),
      isDefault: false,
      isActive: d.isActive !== false,
      createdAt: d.createdAt || '',
      updatedAt: d.updatedAt || '',
    }))
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

  return [...defaultsMerged, ...customDocs];
}

async function ensureGovernoratesLoaded(forceRefresh = false): Promise<StoredGovernorate[]> {
  if (!forceRefresh && govCacheLoadedAt > 0 && Date.now() - govCacheLoadedAt < GOV_CACHE_TTL_MS) {
    return cachedGovernorates;
  }
  if (!forceRefresh && govLoadPromise) {
    return govLoadPromise;
  }

  const loader = (async () => {
    try {
      const snap = await firestore.collection(COL_GOVERNORATES).get();
      const docs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StoredGovernorate, 'id'>) } as StoredGovernorate));
      cachedGovernorates = mergeGovernorateDocs(docs);
      govCacheLoadedAt = Date.now();
      return cachedGovernorates;
    } catch (err) {
      if (isQuotaExceededError(err) && cachedGovernorates.length > 0) {
        return cachedGovernorates;
      }
      throw err;
    }
  })();

  govLoadPromise = loader;
  try {
    return await loader;
  } finally {
    if (govLoadPromise === loader) {
      govLoadPromise = null;
    }
  }
}

function isReservedGovernorateName(val: string): boolean {
  const key = normalizeMatchText(val);
  return (
    key === 'كل المحافظات' ||
    key === 'كل المناطق' ||
    key === 'الكل' ||
    key === 'all' ||
    key === 'جميع المحافظات'
  );
}

function normalizeGovernorate(val: unknown): string | null {
  const s = typeof val === 'string' ? val.trim() : '';
  if (!s || isReservedGovernorateName(s)) return null;
  const key = normalizeMatchText(s);

  if (key.includes('بغداد') || key.includes('الكرخ') || key.includes('الرصافه')) return 'بغداد';
  if (key.includes('بصره') || key.includes('الزبير')) return 'البصرة';
  if (key.includes('نينوي') || key.includes('موصل')) return 'نينوى';
  if (key.includes('اربيل')) return 'أربيل';
  if (key.includes('سليمانيه')) return 'السليمانية';
  if (key.includes('دهوك') || key.includes('زاخو')) return 'دهوك';
  if (key.includes('كركوك')) return 'كركوك';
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
  if (key.includes('ديالي') || key.includes('بعقوبه')) return 'ديالى';
  if (key.includes('انبار') || key.includes('الرمادي') || key.includes('الفلوجه')) return 'الانبار';
  if (key.includes('بابل') || key.includes('الحله')) return 'بابل';
  if (key.includes('كربلاء')) return 'كربلاء';
  if (key.includes('نجف')) return 'النجف';
  if (key.includes('واسط') || key.includes('الكوت')) return 'واسط';
  if (key.includes('قادسيه') || key.includes('ديوانيه')) return 'القادسية';
  if (key.includes('ذي قار') || key.includes('ناصريه')) return 'ذي قار';
  if (key.includes('ميسان') || key.includes('عماره')) return 'ميسان';
  if (key.includes('مثني') || key.includes('سماوه')) return 'المثنى';

  const matched = cachedGovernorates.find(
    (g) =>
      normalizeMatchText(g.name) === key ||
      normalizeMatchText(g.label) === key ||
      normalizeMatchText(g.id) === key
  );
  if (matched) return matched.name;

  return null;
}

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  assignedZone: string;
  supervisorId?: string;
  repCode?: string;
  phone?: string;
  isActive: boolean;
  passwordSalt: string;
  passwordHash: string;
  passwordEncrypted?: string;
  createdAt: string;
  updatedAt: string;
}

interface BusinessSettings {
  businessName: string;
  businessPhone: string;
  businessAddress: string;
  invoiceFooter: string;
  exchangeRateIqd: number;
  updatedAt: string;
}

interface StoredProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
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

interface StoredPromoOffer {
  id: string;
  title: string;
  conditionText: string;
  giftText: string;
  governorate: string;
  customerType?: 'retail' | 'wholesale';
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

interface StoredPriceDiscountOffer {
  id: string;
  invoiceType: 'retail' | 'wholesale';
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

function isValidIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function sanitizeImageUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 200000) return '';
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^\/assets\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

interface StoredCustomer {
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

interface InvoiceLineItem {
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

interface StoredInvoice {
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
  paymentMethod: 'cash' | 'credit' | 'partial';
  status: 'paid' | 'partial' | 'credit' | 'cancelled';
  notes: string;
  createdByUserId?: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredPayment {
  id: string;
  receiptNumber: string;
  customerId: string;
  customerName: string;
  invoiceId: string;
  amount: number;
  method: string;
  notes: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredDebt {
  id: string;
  governorate: string;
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

interface StoredRepBonus {
  id: string;
  governorate: string;
  year: number;
  month: number;
  repId: string;
  repName: string;
  supervisorId: string;
  incentiveAmount: number;
  monetaryTarget: number;
  monetarySales: number;
  requiredShops: number;
  soldShops: number;
  confirmProductName: string;
  confirmCustomersTarget: number;
  confirmCustomersSold: number;
  updatedAt: string;
}

interface StoredMonthlyTarget {
  id: string;
  governorate: string;
  year: number;
  month: number;
  repId: string;
  repName: string;
  supervisorId?: string;
  category: string;
  monthlyTarget: number;
  importedMonthlySales?: number;
  salesImportedAt?: string;
  updatedAt: string;
}

interface StoredWorkingDays {
  id: string;
  governorate: string;
  year: number;
  month: number;
  workingDays: number;
  updatedAt: string;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as { code?: number | string } | null)?.code;
  const msg = err instanceof Error ? err.message : String(err);
  return code === 8 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota exceeded');
}

function isIndexPreconditionError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as { code?: number | string } | null)?.code;
  const msg = err instanceof Error ? err.message : String(err);
  return code === 9 || msg.includes('FAILED_PRECONDITION') || msg.toLowerCase().includes('requires an index');
}

function createCollectionCache<T extends { id: string }>(
  colName: string,
  matchesScope?: (item: T, scopeKey: string) => boolean
) {
  let itemsById: Map<string, T> | null = null;
  let loadedAt = 0;
  let inFlight: Promise<Map<string, T>> | null = null;

  const scopedEntries = new Map<string, { map: Map<string, T>; loadedAt: number }>();
  const scopedInFlight = new Map<string, Promise<Map<string, T>>>();

  const isFresh = (): boolean => itemsById !== null && Date.now() - loadedAt < DATA_CACHE_TTL_MS;

  const loadMap = async (forceRefresh = false): Promise<Map<string, T>> => {
    if (!forceRefresh && isFresh() && itemsById) {
      return itemsById;
    }
    if (!forceRefresh && inFlight) {
      return inFlight;
    }
    const loader = (async () => {
      try {
        const snap = await firestore.collection(colName).get();
        const next = new Map<string, T>();
        for (const doc of snap.docs) {
          const data = doc.data() as T;
          next.set(data.id || doc.id, { ...data, id: data.id || doc.id });
        }
        itemsById = next;
        loadedAt = Date.now();
        scopedEntries.clear();
        return next;
      } catch (err) {
        if (isQuotaExceededError(err) && itemsById !== null) {
          return itemsById;
        }
        throw err;
      }
    })();
    inFlight = loader;
    try {
      return await loader;
    } finally {
      if (inFlight === loader) {
        inFlight = null;
      }
    }
  };

  const syncScopedItem = (item: T) => {
    if (!item?.id) return;
    for (const [scopeKey, entry] of scopedEntries.entries()) {
      const belongs = matchesScope ? matchesScope(item, scopeKey) : true;
      if (belongs) {
        entry.map.set(item.id, item);
      } else {
        entry.map.delete(item.id);
      }
    }
  };

  return {
    isFresh,
    peekAll: (): T[] => (itemsById ? Array.from(itemsById.values()) : []),
    getAll: async (forceRefresh = false): Promise<T[]> => {
      const map = await loadMap(forceRefresh);
      return Array.from(map.values());
    },
    getScoped: async (
      scopeKey: string,
      queryBuilder: () => Promise<FirebaseFirestore.QuerySnapshot>,
      fallbackBuilder?: () => Promise<FirebaseFirestore.QuerySnapshot>
    ): Promise<T[]> => {
      if (isFresh() && itemsById) {
        const all = Array.from(itemsById.values());
        return matchesScope ? all.filter((item) => matchesScope(item, scopeKey)) : all;
      }

      const existing = scopedEntries.get(scopeKey);
      if (existing && Date.now() - existing.loadedAt < DATA_CACHE_TTL_MS) {
        return Array.from(existing.map.values());
      }

      const pending = scopedInFlight.get(scopeKey);
      if (pending) {
        const map = await pending;
        return Array.from(map.values());
      }

      const loader = (async () => {
        try {
          let snap: FirebaseFirestore.QuerySnapshot;
          try {
            snap = await queryBuilder();
          } catch (err) {
            if (fallbackBuilder && isIndexPreconditionError(err)) {
              snap = await fallbackBuilder();
            } else {
              throw err;
            }
          }
          const next = new Map<string, T>();
          for (const doc of snap.docs) {
            const data = doc.data() as T;
            const id = data.id || doc.id;
            next.set(id, { ...data, id });
          }
          scopedEntries.set(scopeKey, { map: next, loadedAt: Date.now() });
          return next;
        } catch (err) {
          if (isQuotaExceededError(err)) {
            if (existing) return existing.map;
            if (itemsById) return itemsById;
          }
          throw err;
        }
      })();

      scopedInFlight.set(scopeKey, loader);
      try {
        const map = await loader;
        return Array.from(map.values());
      } finally {
        if (scopedInFlight.get(scopeKey) === loader) {
          scopedInFlight.delete(scopeKey);
        }
      }
    },
    getById: async (id: string): Promise<T | null> => {
      const map = await loadMap(false);
      return map.get(id) ?? null;
    },
    seedFromDocs: (docs: T[]): void => {
      const next = new Map<string, T>();
      for (const item of docs) {
        if (item?.id) next.set(item.id, item);
      }
      itemsById = next;
      loadedAt = Date.now();
      scopedEntries.clear();
    },
    upsert: (item: T): void => {
      if (!item?.id) return;
      if (itemsById) {
        itemsById.set(item.id, item);
      }
      syncScopedItem(item);
    },
    upsertMany: (items: T[]): void => {
      for (const item of items) {
        if (!item?.id) continue;
        if (itemsById) itemsById.set(item.id, item);
        syncScopedItem(item);
      }
    },
    remove: (id: string): void => {
      if (!id) return;
      if (itemsById) {
        itemsById.delete(id);
      }
      for (const entry of scopedEntries.values()) {
        entry.map.delete(id);
      }
    },
    removeMany: (ids: string[]): void => {
      for (const id of ids) {
        if (!id) continue;
        if (itemsById) itemsById.delete(id);
        for (const entry of scopedEntries.values()) {
          entry.map.delete(id);
        }
      }
    },
    invalidate: (): void => {
      loadedAt = 0;
      scopedEntries.clear();
    },
  };
}

function createMonthCache<T extends { id: string }>(colName: string) {
  const entries = new Map<string, { map: Map<string, T>; loadedAt: number }>();
  const inFlight = new Map<string, Promise<Map<string, T>>>();

  const keyFor = (year: number, month: number) => `${year}_${month}`;

  const getMonthMap = async (year: number, month: number, forceRefresh = false): Promise<Map<string, T>> => {
    const key = keyFor(year, month);
    const existing = entries.get(key);
    if (!forceRefresh && existing && Date.now() - existing.loadedAt < DATA_CACHE_TTL_MS) {
      return existing.map;
    }
    if (!forceRefresh) {
      const pending = inFlight.get(key);
      if (pending) return pending;
    }
    const loader = (async () => {
      try {
        const snap = await firestore
          .collection(colName)
          .where('year', '==', year)
          .where('month', '==', month)
          .get();
        const next = new Map<string, T>();
        for (const doc of snap.docs) {
          const data = doc.data() as T;
          next.set(data.id || doc.id, data);
        }
        entries.set(key, { map: next, loadedAt: Date.now() });
        return next;
      } catch (err) {
        if (isQuotaExceededError(err) && existing) {
          return existing.map;
        }
        throw err;
      }
    })();
    inFlight.set(key, loader);
    try {
      return await loader;
    } finally {
      if (inFlight.get(key) === loader) {
        inFlight.delete(key);
      }
    }
  };

  return {
    getMonth: async (year: number, month: number, forceRefresh = false): Promise<T[]> => {
      const map = await getMonthMap(year, month, forceRefresh);
      return Array.from(map.values());
    },
    upsert: (year: number, month: number, item: T): void => {
      const entry = entries.get(keyFor(year, month));
      if (entry && item?.id) {
        entry.map.set(item.id, item);
      }
    },
    upsertMany: (year: number, month: number, items: T[]): void => {
      const entry = entries.get(keyFor(year, month));
      if (!entry) return;
      for (const item of items) {
        if (item?.id) entry.map.set(item.id, item);
      }
    },
    invalidateMonth: (year: number, month: number): void => {
      entries.delete(keyFor(year, month));
    },
    invalidateAll: (): void => {
      entries.clear();
    },
  };
}

const matchGovScope = (itemGov: unknown, scopeKey: string): boolean => {
  if (scopeKey === '__admin__') return true;
  if (scopeKey.startsWith('gov:')) {
    const targetGov = scopeKey.slice(4);
    return normalizeGovernorate(itemGov) === targetGov;
  }
  return true;
};

const usersCache = createCollectionCache<StoredUser>(COL_USERS);
const productsCache = createCollectionCache<StoredProduct>(COL_PRODUCTS, (item, scopeKey) =>
  matchGovScope(item.governorate, scopeKey)
);
const customersCache = createCollectionCache<StoredCustomer>(COL_CUSTOMERS, (item, scopeKey) =>
  matchGovScope(item.zone, scopeKey)
);
const invoicesCache = createCollectionCache<StoredInvoice>(COL_INVOICES, (item, scopeKey) =>
  matchGovScope(item.zone, scopeKey)
);
const paymentsCache = createCollectionCache<StoredPayment>(COL_PAYMENTS);
const debtsCache = createCollectionCache<StoredDebt>(COL_DEBTS, (item, scopeKey) =>
  item.status !== 'paid' && matchGovScope(item.governorate, scopeKey)
);
const promosCache = createCollectionCache<StoredPromoOffer>(
  COL_PROMOS,
  (item, scopeKey) => item.governorate === 'الكل' || matchGovScope(item.governorate, scopeKey)
);
const discountOffersCache = createCollectionCache<StoredPriceDiscountOffer>(
  COL_DISCOUNT_OFFERS,
  (item, scopeKey) => item.governorate === 'الكل' || matchGovScope(item.governorate, scopeKey)
);

const targetsMonthCache = createMonthCache<StoredMonthlyTarget>(COL_TARGETS);
const bonusesMonthCache = createMonthCache<StoredRepBonus>(COL_REP_BONUSES);
const workingDaysMonthCache = createMonthCache<StoredWorkingDays>(COL_WORKING_DAYS);

function normalizeSkuKey(val: unknown): string {
  return String(val ?? '').trim().toLowerCase();
}

let cachedSharedImagesBySku: Map<string, string> | null = null;
let sharedImagesLoadedAt = 0;

function invalidateSharedImageCache(): void {
  cachedSharedImagesBySku = null;
  sharedImagesLoadedAt = 0;
}

function buildSharedImageMapFromList(items: StoredProduct[]): Map<string, string> {
  const bestBySku = new Map<string, { url: string; updatedAt: string }>();
  for (const item of items) {
    const skuKey = normalizeSkuKey(item.sku);
    const img = sanitizeImageUrl(item.imageUrl);
    if (!skuKey || !img) continue;
    const ts = item.updatedAt || item.createdAt || '';
    const existing = bestBySku.get(skuKey);
    if (!existing || ts > existing.updatedAt) {
      bestBySku.set(skuKey, { url: img, updatedAt: ts });
    }
  }
  const map = new Map<string, string>();
  for (const [k, v] of bestBySku.entries()) {
    map.set(k, v.url);
  }
  return map;
}

async function getSharedImagesBySku(seedProducts: StoredProduct[]): Promise<Map<string, string>> {
  const merged = buildSharedImageMapFromList(seedProducts);
  const peeked = productsCache.peekAll();
  if (peeked.length > 0) {
    for (const [k, v] of buildSharedImageMapFromList(peeked).entries()) {
      if (!merged.has(k)) merged.set(k, v);
    }
    return merged;
  }

  const needsLookup = seedProducts.some(
    (p) => !sanitizeImageUrl(p.imageUrl) && Boolean(normalizeSkuKey(p.sku))
  );
  if (!needsLookup) return merged;

  if (cachedSharedImagesBySku && Date.now() - sharedImagesLoadedAt < DATA_CACHE_TTL_MS) {
    for (const [k, v] of cachedSharedImagesBySku.entries()) {
      if (!merged.has(k)) merged.set(k, v);
    }
    return merged;
  }

  try {
    const allProducts = await productsCache.getAll();
    const freshMap = buildSharedImageMapFromList(allProducts);
    cachedSharedImagesBySku = freshMap;
    sharedImagesLoadedAt = Date.now();
    for (const [k, v] of freshMap.entries()) {
      if (!merged.has(k)) merged.set(k, v);
    }
  } catch {
    // Non-fatal fallback: keep whatever was already resolved
  }

  return merged;
}

async function syncProductImageAcrossBranches(
  sourceProduct: StoredProduct,
  nextImageUrl: string,
  nowIso: string
): Promise<number> {
  const skuKey = normalizeSkuKey(sourceProduct.sku);
  if (!skuKey) {
    return 0;
  }

  invalidateSharedImageCache();

  const allProducts = await productsCache.getAll();
  const updatedDocs: StoredProduct[] = [];
  for (const item of allProducts) {
    if (item.id === sourceProduct.id) continue;
    if (normalizeSkuKey(item.sku) !== skuKey) continue;
    if ((item.imageUrl || '') === nextImageUrl) continue;
    updatedDocs.push({
      ...item,
      imageUrl: nextImageUrl,
      updatedAt: nowIso,
    });
  }

  if (updatedDocs.length === 0) {
    return 0;
  }

  const CHUNK = 450;
  for (let start = 0; start < updatedDocs.length; start += CHUNK) {
    const batch = firestore.batch();
    for (const docItem of updatedDocs.slice(start, start + CHUNK)) {
      batch.set(firestore.collection(COL_PRODUCTS).doc(docItem.id), docItem);
    }
    await batch.commit();
  }
  productsCache.upsertMany(updatedDocs);
  return updatedDocs.length;
}

let cachedMainSettings: BusinessSettings | null = null;
let settingsLoadedAt = 0;
let settingsLoadPromise: Promise<BusinessSettings> | null = null;

function setMainSettingsCache(next: BusinessSettings): void {
  cachedMainSettings = next;
  settingsLoadedAt = Date.now();
}

async function getMainSettingsCached(forceRefresh = false): Promise<BusinessSettings> {
  if (!forceRefresh && cachedMainSettings && Date.now() - settingsLoadedAt < DATA_CACHE_TTL_MS) {
    return cachedMainSettings;
  }
  if (!forceRefresh && settingsLoadPromise) {
    return settingsLoadPromise;
  }
  const loader = (async () => {
    try {
      const snap = await firestore.collection(COL_SETTINGS).doc('main').get();
      const resolved = snap.exists ? (snap.data() as BusinessSettings) : defaultSettings();
      setMainSettingsCache(resolved);
      return resolved;
    } catch (err) {
      if (isQuotaExceededError(err) && cachedMainSettings) {
        return cachedMainSettings;
      }
      throw err;
    }
  })();
  settingsLoadPromise = loader;
  try {
    return await loader;
  } finally {
    if (settingsLoadPromise === loader) {
      settingsLoadPromise = null;
    }
  }
}

let countersInitialized = false;
async function ensureCountersSeeded(): Promise<{ invoiceSeq: number; paymentSeq: number } | null> {
  if (countersInitialized) return null;
  const countersRef = firestore.collection(COL_SETTINGS).doc('counters');
  const snap = await countersRef.get();
  if (snap.exists) {
    countersInitialized = true;
    return null;
  }
  const [invs, pays] = await Promise.all([invoicesCache.getAll(), paymentsCache.getAll()]);
  return {
    invoiceSeq: 1000 + invs.length,
    paymentSeq: 2000 + pays.length,
  };
}

function normalizeIsoDateOnly(val: unknown, fallback?: string): string {
  const todayStr = fallback || new Date().toISOString().slice(0, 10);
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    // Excel serial date
    const utcMs = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const raw = String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim();
  if (!raw) return todayStr;
  if (/^\d{5}$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 20000 && serial < 90000) {
      const d = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
  }
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const dmyMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return todayStr;
}

interface SessionPayload {
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  assignedZone: string;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  user?: SessionPayload;
}

function isScopedToGovernorate(user?: SessionPayload): string | null {
  if (user?.role === 'admin') return null;
  return normalizeGovernorate(user?.assignedZone);
}

function defaultSettings(): BusinessSettings {
  return {
    businessName: 'مكتب Kallah-Iraq للمبيعات والتوزيع',
    businessPhone: '07701234567',
    businessAddress: 'Kallah-Iraq',
    invoiceFooter: 'شكراً لتعاملكم مع مكتب Kallah-Iraq للمبيعات والتوزيع',
    exchangeRateIqd: 1500,
    updatedAt: new Date().toISOString(),
  };
}

function hashPassword(password: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function derivePasswordCipherKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(`kallah_user_pw_v1:${SESSION_SECRET}`, 'utf8')
    .digest();
}

function encryptUserPassword(password: string): string {
  if (!password) return '';
  const key = derivePasswordCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptUserPassword(encryptedPayload?: string): string | undefined {
  if (typeof encryptedPayload !== 'string' || !encryptedPayload.trim()) return undefined;
  const parts = encryptedPayload.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    if (iv.length !== 12 || tag.length !== 16) return undefined;
    const key = derivePasswordCipherKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return undefined;
  }
}

let sessionSecretPromise: Promise<void> | null = null;

async function ensureSessionSecret(): Promise<void> {
  if (sessionSecretLoadedFromDb || ENV_SESSION_SECRET) return;
  if (sessionSecretPromise) return sessionSecretPromise;
  sessionSecretPromise = (async () => {
    try {
      const docRef = firestore.collection(COL_SETTINGS).doc('session_signing');
      const snap = await docRef.get();
      if (snap.exists) {
        const stored = snap.data()?.secret;
        if (typeof stored === 'string' && stored.length >= 32) {
          SESSION_SECRET = stored;
          sessionSecretLoadedFromDb = true;
          return;
        }
      }
      await docRef.set({
        secret: SESSION_SECRET,
        updatedAt: new Date().toISOString(),
      });
      sessionSecretLoadedFromDb = true;
    } catch (err) {
      console.warn(
        'Unable to persist session signing secret in Firestore (will retry):',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      sessionSecretPromise = null;
    }
  })();
  return sessionSecretPromise;
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_DURATION_MS / 1000);
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`
  );
}

function clearSessionCookie(res: Response): void {
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
  );
}

function hasValidCookieCsrf(req: Request): boolean {
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const host = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function extractRequestToken(req: Request): { token: string; source: 'bearer' | 'cookie' | 'none' } {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = (cookies[SESSION_COOKIE_NAME] || '').trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: '', source: 'none' };
}

function signToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clampStr(val: unknown, max: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, max);
}

function clampNum(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function clampTargetNum(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function clampPhone(val: unknown, max = 30): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim()
    .slice(0, max);
}

function sanitizeUser(u: StoredUser) {
  const displayName =
    u.role === 'admin' && u.displayName === 'المدير العام (Admin)'
      ? 'المدير العام للتطبيق (Admin)'
      : u.displayName;
  return {
    id: u.id,
    username: u.username,
    displayName,
    role: u.role,
    assignedZone: u.assignedZone,
    supervisorId: u.supervisorId || '',
    repCode: u.repCode || '',
    phone: u.phone || '',
    isActive: u.isActive,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function sanitizeManagedUser(u: StoredUser) {
  const base = sanitizeUser(u);
  const visiblePassword = decryptUserPassword(u.passwordEncrypted);
  return visiblePassword !== undefined ? { ...base, visiblePassword } : base;
}

type ServerFirestoreCategory =
  | 'iam_permission'
  | 'project_or_api'
  | 'database_not_found'
  | 'unavailable_or_index'
  | 'quota_exceeded'
  | 'server_error';

function sanitizeGrpcDetails(msg: string): string {
  return msg
    .replace(/https?:\/\/\S+/gi, '[URL_OMITTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

function describeFirestoreError(err: unknown): {
  status: number;
  category: ServerFirestoreCategory;
  code: string | number;
  error: string;
  details: string;
} {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: number | string } | null)?.code ?? 'UNKNOWN';
  const lower = rawMsg.toLowerCase();
  const details = sanitizeGrpcDetails(rawMsg);

  const isProjectOrApiIssue =
    lower.includes('api has not been used') ||
    lower.includes('is disabled') ||
    lower.includes('firestore.googleapis.com') ||
    (lower.includes('project') && (lower.includes('not found') || lower.includes('invalid') || lower.includes('does not exist')));

  if (isProjectOrApiIssue || rawMsg.includes('FAILED_INIT')) {
    console.warn(`Firestore project/API error [code=${String(code)}] for project ${FIREBASE_PROJECT_ID} (${FIREBASE_DATABASE_ID}): ${details}`);
    return {
      status: 424,
      category: 'project_or_api',
      code,
      details,
      error: `تم الوصول إلى الخادم (/api) بنجاح، لكن تعذر الاتصال بـ Firestore بسبب معرّف المشروع (${FIREBASE_PROJECT_ID}) أو تهيئة Cloud Firestore API.`,
    };
  }

  if (code === 7 || rawMsg.includes('PERMISSION_DENIED')) {
    console.warn(`Firestore IAM permission denied [code=${String(code)}] for project ${FIREBASE_PROJECT_ID} (${FIREBASE_DATABASE_ID}): ${details}`);
    return {
      status: 424,
      category: 'iam_permission',
      code,
      details,
      error: `تم الوصول إلى الخادم (/api) بنجاح، لكن تعذر الوصول إلى Firestore في مشروع (${FIREBASE_PROJECT_ID}) بسبب إعدادات الصلاحيات في Cloud IAM (PERMISSION_DENIED). تأكد من منح حساب الخدمة دور Cloud Datastore User (roles/datastore.user).`,
    };
  }

  if (code === 8 || rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.includes('Quota exceeded')) {
    console.warn(`Firestore quota exceeded [code=${String(code)}] for project ${FIREBASE_PROJECT_ID}: ${details}`);
    return {
      status: 429,
      category: 'quota_exceeded',
      code,
      details,
      error: 'عذراً، تم تجاوز حد الطلبات اليومي أو حصة قاعدة بيانات Firestore (Quota exceeded). يتم إعادة ضبط الحصة تلقائياً في اليوم التالي، يرجى المحاولة لاحقاً.',
    };
  }

  if (code === 5 || rawMsg.includes('NOT_FOUND')) {
    console.warn(`Firestore database not found [code=${String(code)}] for project ${FIREBASE_PROJECT_ID} (${FIREBASE_DATABASE_ID}): ${details}`);
    return {
      status: 424,
      category: 'database_not_found',
      code,
      details,
      error: `تم الوصول إلى الخادم (/api) بنجاح، لكن قاعدة بيانات Firestore (${FIREBASE_DATABASE_ID}) غير موجودة في مشروع (${FIREBASE_PROJECT_ID}) أو أن معرّف المشروع/القاعدة غير مطابق.`,
    };
  }

  if (code === 9 || code === 14 || rawMsg.includes('UNAVAILABLE') || rawMsg.includes('FAILED_PRECONDITION')) {
    console.warn(`Firestore unavailable/precondition [code=${String(code)}] for project ${FIREBASE_PROJECT_ID}: ${details}`);
    return {
      status: 424,
      category: 'unavailable_or_index',
      code,
      details,
      error: `تم الوصول إلى الخادم (/api) بنجاح، لكن خدمة Firestore في مشروع (${FIREBASE_PROJECT_ID}) غير متاحة حالياً أو تتطلب فهرساً/تهيئة أولية.`,
    };
  }

  console.error(`Server route error [code=${String(code)}]: ${details}`);
  return {
    status: 500,
    category: 'server_error',
    code,
    details,
    error: 'حدث خطأ في الخادم أثناء معالجة الطلب.',
  };
}

function handleRouteError(res: Response, err: unknown): void {
  const info = describeFirestoreError(err);
  res.status(info.status).json({
    error: info.error,
    code: info.code,
    details: info.details,
    firestoreError: {
      category: info.category,
      code: info.code,
      projectId: FIREBASE_PROJECT_ID,
      databaseId: FIREBASE_DATABASE_ID,
      details: info.details,
    },
  });
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await ensureSessionSecret();
  const { token, source } = extractRequestToken(req);
  if (!token) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }
  if (source === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!hasValidCookieCsrf(req)) {
      res.status(403).json({ error: 'طلب غير مصرّح به (فشل التحقق من المصدر).' });
      return;
    }
  }
  const payload = verifyToken(token);
  if (!payload) {
    if (source === 'cookie') clearSessionCookie(res);
    res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.' });
    return;
  }

  try {
    if (payload.userId !== 'env_admin') {
      const user = await usersCache.getById(payload.userId);
      if (!user || !user.isActive) {
        if (source === 'cookie') clearSessionCookie(res);
        res.status(401).json({ error: 'تم إيقاف هذا الحساب من قبل الادمن.' });
        return;
      }
      req.user = {
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        assignedZone: user.assignedZone,
        exp: payload.exp,
      };
    } else {
      req.user = payload;
    }
    next();
  } catch (err) {
    handleRouteError(res, err);
  }
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'هذه الصلاحية مخصصة للمدير العام فقط.' });
    return;
  }
  next();
}

function requireUserManager(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'sales_manager')) {
    res.status(403).json({ error: 'هذه الصلاحية مخصصة للمدير العام أو مدير المبيعات فقط.' });
    return;
  }
  next();
}

function requireInventoryManager(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || (req.user.role !== 'data_entry' && req.user.role !== 'admin')) {
    res.status(403).json({ error: 'هذه الصلاحية مخصصة لمدخل البيانات أو المدير العام فقط.' });
    return;
  }
  next();
}

function requireCustomerImporter(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (
    !req.user ||
    (req.user.role !== 'data_entry' &&
      req.user.role !== 'admin' &&
      req.user.role !== 'sales_manager')
  ) {
    res.status(403).json({
      error: 'رفع ملف زبائن المحافظة مخصص لمدخل البيانات أو مدير المبيعات أو المدير العام فقط.',
    });
    return;
  }
  next();
}

function normalizeMatchText(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function resolveCustomerHierarchy(
  customer: StoredCustomer,
  allUsers: StoredUser[]
): StoredCustomer {
  const custGov = normalizeGovernorate(customer.zone);
  const branchReps = allUsers.filter(
    (u) => u.role === 'rep' && (!custGov || normalizeGovernorate(u.assignedZone) === custGov)
  );

  let matchedRep: StoredUser | undefined;
  if (customer.repId) {
    matchedRep = branchReps.find((u) => u.id === customer.repId);
  }
  if (!matchedRep && customer.repCode) {
    const codeKey = normalizeMatchText(customer.repCode);
    if (codeKey) {
      matchedRep = branchReps.find(
        (u) =>
          (u.repCode && normalizeMatchText(u.repCode) === codeKey) ||
          normalizeMatchText(u.username) === codeKey
      );
    }
  }
  if (!matchedRep && customer.repName) {
    const nameKey = normalizeMatchText(customer.repName);
    if (nameKey) {
      matchedRep = branchReps.find((u) => normalizeMatchText(u.displayName) === nameKey);
    }
  }

  const resolvedRepId = matchedRep ? matchedRep.id : customer.repId || '';
  const resolvedSupervisorId = matchedRep
    ? matchedRep.supervisorId || ''
    : customer.supervisorId || '';

  return {
    ...customer,
    repId: resolvedRepId,
    supervisorId: resolvedSupervisorId,
  };
}

function canAccessCustomer(
  user: SessionPayload | undefined,
  customer: StoredCustomer,
  allUsers: StoredUser[]
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const userGov = isScopedToGovernorate(user);
  const custGov = normalizeGovernorate(customer.zone);
  if (!userGov || custGov !== userGov) return false;

  if (user.role === 'sales_manager' || user.role === 'data_entry') {
    return true;
  }

  const resolved = resolveCustomerHierarchy(customer, allUsers);
  if (user.role === 'supervisor') {
    return resolved.supervisorId === user.userId;
  }
  if (user.role === 'rep') {
    return resolved.repId === user.userId;
  }
  return false;
}

function resolveDebtHierarchy(
  debt: StoredDebt,
  allUsers: StoredUser[],
  allCustomers: StoredCustomer[] = []
): StoredDebt {
  const debtGov = normalizeGovernorate(debt.governorate) || 'تكريت';
  const branchReps = allUsers.filter(
    (u) => u.role === 'rep' && normalizeGovernorate(u.assignedZone) === debtGov
  );

  const rawRepName = (debt.repName || '').trim();
  const wrappedCodeMatch = rawRepName.match(/^مندوب\s*\(([^)]+)\)$/);
  const isNumericOnlyRepName = /^\d+$/.test(rawRepName);
  const isPlaceholderRepName =
    !rawRepName ||
    rawRepName === 'مندوب غير محدد' ||
    rawRepName === 'غير محدد' ||
    Boolean(wrappedCodeMatch) ||
    isNumericOnlyRepName;

  const effectiveRepCode = (
    debt.repCode ||
    wrappedCodeMatch?.[1] ||
    (isNumericOnlyRepName ? rawRepName : '')
  ).trim();

  const findBranchRepByCode = (codeRaw: string): StoredUser | undefined => {
    const codeKey = normalizeMatchText(codeRaw);
    const trimmedCodeKey = codeKey.replace(/^0+/, '');
    if (!codeKey) return undefined;
    return branchReps.find((u) => {
      const uCode = u.repCode ? normalizeMatchText(u.repCode) : '';
      const uUser = normalizeMatchText(u.username);
      return (
        uCode === codeKey ||
        uUser === codeKey ||
        (trimmedCodeKey.length > 0 && uCode.replace(/^0+/, '') === trimmedCodeKey)
      );
    });
  };

  let matchedRep: StoredUser | undefined;
  if (debt.repId) {
    matchedRep = branchReps.find((u) => u.id === debt.repId);
  }
  if (!matchedRep && effectiveRepCode) {
    matchedRep = findBranchRepByCode(effectiveRepCode);
  }
  if (!matchedRep && !isPlaceholderRepName) {
    const nameKey = normalizeMatchText(rawRepName);
    if (nameKey) {
      matchedRep = branchReps.find((u) => normalizeMatchText(u.displayName) === nameKey);
    }
  }

  let matchedCustomer: StoredCustomer | undefined;
  if (debt.customerId) {
    matchedCustomer = allCustomers.find(
      (c) => c.id === debt.customerId && normalizeGovernorate(c.zone) === debtGov
    );
  }
  if (!matchedCustomer && debt.customerCode) {
    const codeKey = normalizeMatchText(debt.customerCode);
    const trimmedCodeKey = codeKey.replace(/^0+/, '');
    if (codeKey) {
      matchedCustomer = allCustomers.find((c) => {
        if (normalizeGovernorate(c.zone) !== debtGov || !c.customerCode) return false;
        const cCode = normalizeMatchText(c.customerCode);
        return (
          cCode === codeKey ||
          (trimmedCodeKey.length > 0 && cCode.replace(/^0+/, '') === trimmedCodeKey)
        );
      });
    }
  }
  if (!matchedCustomer && debt.customerName) {
    const custKey = normalizeMatchText(debt.customerName);
    if (custKey) {
      matchedCustomer = allCustomers.find(
        (c) =>
          normalizeGovernorate(c.zone) === debtGov &&
          (normalizeMatchText(c.shopName) === custKey || normalizeMatchText(c.name) === custKey)
      );
    }
  }

  // Fallback 1: look up any customer in this governorate that carries this repCode
  let repCodeCustomer: StoredCustomer | undefined;
  if (!matchedRep && effectiveRepCode) {
    const codeKey = normalizeMatchText(effectiveRepCode);
    const trimmedCodeKey = codeKey.replace(/^0+/, '');
    if (codeKey) {
      repCodeCustomer = allCustomers.find((c) => {
        if (normalizeGovernorate(c.zone) !== debtGov || !c.repCode) return false;
        const cRepCode = normalizeMatchText(c.repCode);
        return (
          cRepCode === codeKey ||
          (trimmedCodeKey.length > 0 && cRepCode.replace(/^0+/, '') === trimmedCodeKey)
        );
      });
    }
  }

  if (!matchedRep && matchedCustomer?.repId) {
    matchedRep = branchReps.find((u) => u.id === matchedCustomer?.repId);
  }
  if (!matchedRep && matchedCustomer?.repName) {
    const cRepNameKey = normalizeMatchText(matchedCustomer.repName);
    if (cRepNameKey) {
      matchedRep = branchReps.find((u) => normalizeMatchText(u.displayName) === cRepNameKey);
    }
  }
  if (!matchedRep && repCodeCustomer?.repId) {
    matchedRep = branchReps.find((u) => u.id === repCodeCustomer?.repId);
  }
  if (!matchedRep && repCodeCustomer?.repName) {
    const cRepNameKey = normalizeMatchText(repCodeCustomer.repName);
    if (cRepNameKey) {
      matchedRep = branchReps.find((u) => normalizeMatchText(u.displayName) === cRepNameKey);
    }
  }

  const rawDebtRepValid = debt.repId ? branchReps.find((u) => u.id === debt.repId) : undefined;
  const rawDebtSupValid = debt.supervisorId
    ? allUsers.find(
        (u) =>
          u.id === debt.supervisorId &&
          normalizeGovernorate(u.assignedZone) === debtGov
      )
    : undefined;
  const rawDebtCustomerValid =
    debt.customerId &&
    allCustomers.some(
      (c) => c.id === debt.customerId && normalizeGovernorate(c.zone) === debtGov
    );

  const resolvedRepId =
    matchedRep?.id || rawDebtRepValid?.id || matchedCustomer?.repId || repCodeCustomer?.repId || '';
  const resolvedRepCode =
    matchedRep?.repCode ||
    effectiveRepCode ||
    matchedCustomer?.repCode ||
    repCodeCustomer?.repCode ||
    '';
  const resolvedRepName =
    matchedRep?.displayName ||
    (!isPlaceholderRepName ? rawRepName : '') ||
    matchedCustomer?.repName ||
    repCodeCustomer?.repName ||
    'غير محدد';
  const resolvedSupervisorId =
    matchedRep?.supervisorId ||
    rawDebtSupValid?.id ||
    matchedCustomer?.supervisorId ||
    repCodeCustomer?.supervisorId ||
    '';

  return {
    ...debt,
    governorate: debtGov,
    repId: resolvedRepId,
    repName: resolvedRepName,
    repCode: resolvedRepCode,
    supervisorId: resolvedSupervisorId,
    customerId: matchedCustomer ? matchedCustomer.id : rawDebtCustomerValid ? debt.customerId || '' : '',
    customerPhone: debt.customerPhone || matchedCustomer?.phone || '',
    customerCode: debt.customerCode || matchedCustomer?.customerCode || '',
  };
}

function normalizeServerCode(val?: unknown): string {
  return String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\s+/g, '')
    .toLowerCase();
}

function getCustomerRemainingDebtServer(
  customer: StoredCustomer,
  allDebts: StoredDebt[]
): number {
  const baseBalance = Math.max(0, clampNum(customer.balance));
  const custGov = normalizeGovernorate(customer.zone);
  const custCode = normalizeServerCode(customer.customerCode);
  const custCodeTrim = custCode.replace(/^0+/, '');
  const shopKey = normalizeMatchText(customer.shopName);
  const nameKey = normalizeMatchText(customer.name);

  let externalDebtSum = 0;
  let invoiceDebtSum = 0;

  for (const d of allDebts) {
    if (d.status === 'paid' || clampNum(d.amount) <= 0) continue;
    const dGov = normalizeGovernorate(d.governorate);
    if (custGov && dGov && dGov !== custGov) continue;

    let belongs = false;
    if (d.customerId && d.customerId === customer.id) {
      belongs = true;
    } else {
      const dCode = normalizeServerCode(d.customerCode);
      const dCodeTrim = dCode.replace(/^0+/, '');
      if (dCode && custCode && (dCode === custCode || (dCodeTrim && dCodeTrim === custCodeTrim))) {
        belongs = true;
      } else {
        const dName = normalizeMatchText(d.customerName);
        if (dName && ((shopKey && dName === shopKey) || (nameKey && dName === nameKey))) {
          belongs = true;
        }
      }
    }

    if (!belongs) continue;
    const amt = Math.max(0, clampNum(d.amount));
    if (d.source === 'invoice') invoiceDebtSum += amt;
    else externalDebtSum += amt;
  }

  return Math.round(Math.max(baseBalance, invoiceDebtSum) + externalDebtSum);
}

function canAccessDebt(
  user: SessionPayload | undefined,
  debt: StoredDebt,
  allUsers: StoredUser[]
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const userGov = isScopedToGovernorate(user);
  const debtGov = normalizeGovernorate(debt.governorate);
  if (!userGov || debtGov !== userGov) return false;

  if (user.role === 'sales_manager' || user.role === 'data_entry') {
    return true;
  }

  const resolved = resolveDebtHierarchy(debt, allUsers);
  if (user.role === 'supervisor') {
    return resolved.supervisorId === user.userId || resolved.repId === user.userId;
  }
  if (user.role === 'rep') {
    if (resolved.repId) {
      return resolved.repId === user.userId;
    }
    return normalizeMatchText(resolved.repName) === normalizeMatchText(user.displayName);
  }
  return false;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    // Prevent CDNs or shared proxies from caching authenticated/dynamic API payloads
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');

    // Zero-dependency Brotli / Gzip compression for large JSON API responses (/api/workspace, backups, etc.)
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const canBrotli = /\bbr\b/i.test(acceptEncoding);
    const canGzip = /\bgzip\b/i.test(acceptEncoding);
    if ((canBrotli || canGzip) && req.method !== 'HEAD') {
      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        if (res.headersSent || res.getHeader('Content-Encoding')) {
          return originalJson(body);
        }
        const rawText = JSON.stringify(body);
        if (!rawText || rawText.length < 2048) {
          return originalJson(body);
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Vary', 'Accept-Encoding');
        const buf = Buffer.from(rawText, 'utf8');
        if (canBrotli) {
          zlib.brotliCompress(
            buf,
            { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
            (err, compressed) => {
              if (err || res.headersSent) {
                if (!res.headersSent) res.send(buf);
                return;
              }
              res.setHeader('Content-Encoding', 'br');
              res.setHeader('Content-Length', String(compressed.length));
              res.send(compressed);
            }
          );
          return res;
        }
        zlib.gzip(buf, { level: 6 }, (err, compressed) => {
          if (err || res.headersSent) {
            if (!res.headersSent) res.send(buf);
            return;
          }
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Length', String(compressed.length));
          res.send(compressed);
        });
        return res;
      }) as Response['json'];
    }

    if (req.path !== '/health' && req.path !== '/health/live' && req.path !== '/health/ready' && req.path !== '/') {
      try {
        await ensureGovernoratesLoaded();
      } catch {
        // Fallback to cached/default governorates; specific route handlers surface DB errors
      }
    }
    next();
  });

  // ─── Health & API Diagnostics ─────────────────────────────────────────
  app.get('/api', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'kallah-iraq-api',
      healthEndpoint: '/api/health',
      livenessEndpoint: '/api/health/live',
      readinessEndpoint: '/api/health/ready',
      projectId: FIREBASE_PROJECT_ID,
      databaseId: FIREBASE_DATABASE_ID,
    });
  });

  app.get('/api/health/live', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      status: 'alive',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get(['/api/health', '/api/health/ready'], async (_req: Request, res: Response) => {
    const timestamp = new Date().toISOString();
    try {
      await getMainSettingsCached(false);
      res.json({
        ok: true,
        api: 'ok',
        firestore: 'connected',
        projectId: FIREBASE_PROJECT_ID,
        databaseId: FIREBASE_DATABASE_ID,
        timestamp,
      });
    } catch (err) {
      const info = describeFirestoreError(err);
      res.status(info.status).json({
        ok: false,
        api: 'ok',
        firestore: 'error',
        category: info.category,
        code: info.code,
        projectId: FIREBASE_PROJECT_ID,
        databaseId: FIREBASE_DATABASE_ID,
        details: info.details,
        error: info.error,
        firestoreError: {
          category: info.category,
          code: info.code,
          projectId: FIREBASE_PROJECT_ID,
          databaseId: FIREBASE_DATABASE_ID,
          details: info.details,
        },
        timestamp,
      });
    }
  });

  let cachedHasAdminUser: boolean | null = null;
  let hasAdminCheckedAt = 0;

  // ─── Auth Routes ──────────────────────────────────────────────────────
  app.get('/api/auth/status', async (_req: Request, res: Response) => {
    try {
      let hasAdminUser = false;
      if (ENV_ADMIN_PASSCODE.length > 0) {
        hasAdminUser = true;
      } else if (usersCache.isFresh()) {
        hasAdminUser = usersCache.peekAll().some((u) => u.role === 'admin' && u.isActive);
        cachedHasAdminUser = hasAdminUser;
        hasAdminCheckedAt = Date.now();
      } else if (
        cachedHasAdminUser === true &&
        Date.now() - hasAdminCheckedAt < DATA_CACHE_TTL_MS
      ) {
        hasAdminUser = true;
      } else {
        try {
          const adminSnap = await firestore
            .collection(COL_USERS)
            .where('role', '==', 'admin')
            .where('isActive', '==', true)
            .limit(1)
            .get();
          hasAdminUser = !adminSnap.empty;
          cachedHasAdminUser = hasAdminUser;
          hasAdminCheckedAt = Date.now();
        } catch (err) {
          if (isQuotaExceededError(err) && cachedHasAdminUser !== null) {
            hasAdminUser = cachedHasAdminUser;
          } else {
            throw err;
          }
        }
      }
      const needsAdminSetup = !hasAdminUser && ENV_ADMIN_PASSCODE.length === 0;
      res.json({
        needsAdminSetup,
        hasEnvAdmin: ENV_ADMIN_PASSCODE.length > 0,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/setup-admin', async (req: Request, res: Response) => {
    if (ENV_ADMIN_PASSCODE.length > 0) {
      res.status(409).json({ error: 'حساب الادمن مضبوط مسبقاً عبر إعدادات البيئة.' });
      return;
    }

    const username = clampStr(req.body?.username, 40).toLowerCase();
    const displayName = clampStr(req.body?.displayName, 80) || 'مدير النظام (Kallah-Iraq)';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) {
      res.status(400).json({ error: 'اسم المستخدم يجب أن يكون بالإنجليزية (3 إلى 40 حرفاً أو رقماً).' });
      return;
    }
    if (password.length < 4 || password.length > 100) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل.' });
      return;
    }

    try {
      const settingsRef = firestore.collection(COL_SETTINGS).doc('main');
      const [existingAdmins, settingsSnap] = await Promise.all([
        firestore.collection(COL_USERS).where('role', '==', 'admin').limit(1).get(),
        settingsRef.get(),
      ]);
      if (!existingAdmins.empty) {
        res.status(409).json({ error: 'تم إعداد حساب الادمن مسبقاً.' });
        return;
      }

      await ensureSessionSecret();
      const { salt, hash } = hashPassword(password);
      const passwordEncrypted = encryptUserPassword(password);
      const now = new Date().toISOString();
      const adminUser: StoredUser = {
        id: makeId('usr'),
        username,
        displayName,
        role: 'admin',
        assignedZone: 'كل المحافظات',
        isActive: true,
        passwordSalt: salt,
        passwordHash: hash,
        passwordEncrypted,
        createdAt: now,
        updatedAt: now,
      };

      const batch = firestore.batch();
      batch.set(firestore.collection(COL_USERS).doc(adminUser.id), adminUser);
      if (!settingsSnap.exists) {
        batch.set(settingsRef, defaultSettings());
      }
      await batch.commit();
      usersCache.upsert(adminUser);
      cachedHasAdminUser = true;
      hasAdminCheckedAt = Date.now();

      const session: SessionPayload = {
        userId: adminUser.id,
        username: adminUser.username,
        displayName: adminUser.displayName,
        role: adminUser.role,
        assignedZone: adminUser.assignedZone,
        exp: Date.now() + SESSION_DURATION_MS,
      };
      const token = signToken(session);
      setSessionCookie(res, token);
      res.status(201).json({ token, user: sanitizeUser(adminUser) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      await ensureSessionSecret();
      const username = clampStr(req.body?.username, 40).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!username || !password) {
        res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
        return;
      }

      if (ENV_ADMIN_PASSCODE.length > 0 && username === ENV_ADMIN_USERNAME) {
        const a = Buffer.from(password, 'utf8');
        const b = Buffer.from(ENV_ADMIN_PASSCODE, 'utf8');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          const session: SessionPayload = {
            userId: 'env_admin',
            username: ENV_ADMIN_USERNAME,
            displayName: 'المدير العام للتطبيق (Admin)',
            role: 'admin',
            assignedZone: 'كل المحافظات',
            exp: Date.now() + SESSION_DURATION_MS,
          };
          const token = signToken(session);
          setSessionCookie(res, token);
          res.json({
            token,
            user: {
              id: 'env_admin',
              username: ENV_ADMIN_USERNAME,
              displayName: session.displayName,
              role: 'admin',
              assignedZone: 'كل المحافظات',
              isActive: true,
            },
          });
          return;
        }
      }
      let user: StoredUser | null = null;
      if (usersCache.isFresh()) {
        user = usersCache.peekAll().find((u) => u.username === username) || null;
      } else {
        const snap = await firestore
          .collection(COL_USERS)
          .where('username', '==', username)
          .limit(1)
          .get();
        if (!snap.empty) {
          user = snap.docs[0].data() as StoredUser;
        }
      }
      if (!user) {
        res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
        return;
      }
      if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
        res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
        return;
      }
      if (!user.isActive) {
        res.status(403).json({ error: 'تم إيقاف هذا الحساب من قبل الادمن.' });
        return;
      }

      if (decryptUserPassword(user.passwordEncrypted) !== password) {
        try {
          const passwordEncrypted = encryptUserPassword(password);
          await firestore.collection(COL_USERS).doc(user.id).update({ passwordEncrypted });
          const updatedLoginUser: StoredUser = { ...user, passwordEncrypted };
          usersCache.upsert(updatedLoginUser);
          user = updatedLoginUser;
        } catch {
          // Non-fatal: login still succeeds even if opportunistic encryption backfill fails
        }
      }

      const session: SessionPayload = {
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        assignedZone: user.assignedZone,
        exp: Date.now() + SESSION_DURATION_MS,
      };
      const token = signToken(session);
      setSessionCookie(res, token);
      res.json({ token, user: sanitizeUser(user) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    try {
      await ensureSessionSecret();
      const { token, source } = extractRequestToken(req);
      if (!token) {
        res.json({ authenticated: false });
        return;
      }
      const payload = verifyToken(token);
      if (!payload) {
        if (source === 'cookie') clearSessionCookie(res);
        res.json({ authenticated: false });
        return;
      }

      if (payload.userId === 'env_admin') {
        const refreshedSession: SessionPayload = {
          userId: 'env_admin',
          username: ENV_ADMIN_USERNAME,
          displayName: 'المدير العام للتطبيق (Admin)',
          role: 'admin',
          assignedZone: 'كل المحافظات',
          exp: Date.now() + SESSION_DURATION_MS,
        };
        const freshToken = signToken(refreshedSession);
        setSessionCookie(res, freshToken);
        res.json({
          authenticated: true,
          token: freshToken,
          user: {
            id: 'env_admin',
            username: ENV_ADMIN_USERNAME,
            displayName: refreshedSession.displayName,
            role: 'admin',
            assignedZone: 'كل المحافظات',
            isActive: true,
            createdAt: '',
            updatedAt: '',
          },
        });
        return;
      }

      const user = await usersCache.getById(payload.userId);
      if (!user || !user.isActive) {
        if (source === 'cookie') clearSessionCookie(res);
        res.json({ authenticated: false });
        return;
      }

      const refreshedSession: SessionPayload = {
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        assignedZone: user.assignedZone,
        exp: Date.now() + SESSION_DURATION_MS,
      };
      const freshToken = signToken(refreshedSession);
      setSessionCookie(res, freshToken);
      res.json({
        authenticated: true,
        token: freshToken,
        user: sanitizeUser(user),
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!hasValidCookieCsrf(req) && !req.headers.authorization?.startsWith('Bearer ')) {
      res.status(403).json({ error: 'طلب غير مصرّح به.' });
      return;
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/refresh', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.' });
      return;
    }
    const nextSession: SessionPayload = {
      userId: req.user.userId,
      username: req.user.username,
      displayName: req.user.displayName,
      role: req.user.role,
      assignedZone: req.user.assignedZone,
      exp: Date.now() + SESSION_DURATION_MS,
    };
    const token = signToken(nextSession);
    setSessionCookie(res, token);
    res.json({ token });
  });

  // ─── System Backup Export (Admin Only) ────────────────────────────────
  app.get('/api/backup/export', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const [settingsSnap, prodSnap, custSnap, invSnap, paySnap, debtsSnap, usersSnap, govSnap, promosSnap, discountOffersSnap, targetsSnap, workingDaysSnap, bonusesSnap] =
        await Promise.all([
          firestore.collection(COL_SETTINGS).doc('main').get(),
          firestore.collection(COL_PRODUCTS).get(),
          firestore.collection(COL_CUSTOMERS).get(),
          firestore.collection(COL_INVOICES).get(),
          firestore.collection(COL_PAYMENTS).get(),
          firestore.collection(COL_DEBTS).get(),
          firestore.collection(COL_USERS).get(),
          firestore.collection(COL_GOVERNORATES).get(),
          firestore.collection(COL_PROMOS).get(),
          firestore.collection(COL_DISCOUNT_OFFERS).get(),
          firestore.collection(COL_TARGETS).get(),
          firestore.collection(COL_WORKING_DAYS).get(),
          firestore.collection(COL_REP_BONUSES).get(),
        ]);

      const settings = settingsSnap.exists ? (settingsSnap.data() as BusinessSettings) : defaultSettings();
      setMainSettingsCache(settings);
      const usersData = usersSnap.docs.map((d) => d.data() as StoredUser);
      const productsData = prodSnap.docs.map((d) => d.data() as StoredProduct);
      const customersData = custSnap.docs.map((d) => d.data() as StoredCustomer);
      const invoicesData = invSnap.docs.map((d) => d.data() as StoredInvoice);
      const paymentsData = paySnap.docs.map((d) => d.data() as StoredPayment);
      const debtsData = debtsSnap.docs.map((d) => d.data() as StoredDebt);
      const promosData = promosSnap.docs.map((d) => d.data() as StoredPromoOffer);
      const discountOffersData = discountOffersSnap.docs.map((d) => d.data() as StoredPriceDiscountOffer);

      usersCache.seedFromDocs(usersData);
      productsCache.seedFromDocs(productsData);
      customersCache.seedFromDocs(customersData);
      invoicesCache.seedFromDocs(invoicesData);
      paymentsCache.seedFromDocs(paymentsData);
      debtsCache.seedFromDocs(debtsData);
      promosCache.seedFromDocs(promosData);
      discountOffersCache.seedFromDocs(discountOffersData);

      const backup = {
        version: '1.0',
        exportedAt: new Date().toISOString(),
        settings,
        governorates: govSnap.docs.map((d) => d.data()),
        users: usersData,
        products: productsData,
        customers: customersData,
        invoices: invoicesData,
        payments: paymentsData,
        debts: debtsData,
        promos: promosData,
        discountOffers: discountOffersData,
        monthlyTargets: targetsSnap.docs.map((d) => d.data()),
        workingDays: workingDaysSnap.docs.map((d) => d.data()),
        repBonuses: bonusesSnap.docs.map((d) => d.data()),
      };

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=kallah-iraq-system-backup-${new Date().toISOString().slice(0, 10)}.json`);
      res.send(JSON.stringify(backup, null, 2));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Workspace Snapshot ───────────────────────────────────────────────
  app.get('/api/workspace', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const isAdminCaller = req.user?.role === 'admin';
      const userGov = isScopedToGovernorate(req.user);
      const scopeKey = !isAdminCaller && userGov ? `gov:${userGov}` : '__admin__';

      // استعلامات مقيدة بـ Where و Limit مع تخزين مؤقت (TTL 15 دقيقة) ومنع تكرار الطلبات المتزامنة
      const [settings, governorates, rawProducts, rawCustomers, rawInvoices, rawPayments, rawDebts, allUsers, rawPromos, rawDiscountOffers] =
        await Promise.all([
          getMainSettingsCached(false),
          ensureGovernoratesLoaded(false),
          productsCache.getScoped(scopeKey, () =>
            (!isAdminCaller && userGov
              ? firestore.collection(COL_PRODUCTS).where('governorate', '==', userGov).limit(500)
              : firestore.collection(COL_PRODUCTS).limit(2000)
            ).get()
          ),
          customersCache.getScoped(scopeKey, () =>
            (!isAdminCaller && userGov
              ? firestore.collection(COL_CUSTOMERS).where('zone', '==', userGov).limit(400)
              : firestore.collection(COL_CUSTOMERS).limit(1000)
            ).get()
          ),
          invoicesCache.getScoped(
            scopeKey,
            () =>
              (!isAdminCaller && userGov
                ? firestore.collection(COL_INVOICES).where('zone', '==', userGov).orderBy('createdAt', 'desc').limit(150)
                : firestore.collection(COL_INVOICES).orderBy('createdAt', 'desc').limit(200)
              ).get(),
            !isAdminCaller && userGov
              ? () => firestore.collection(COL_INVOICES).where('zone', '==', userGov).limit(250).get()
              : undefined
          ),
          paymentsCache.getScoped('__latest__', () =>
            firestore.collection(COL_PAYMENTS).orderBy('createdAt', 'desc').limit(200).get()
          ),
          debtsCache.getScoped(
            scopeKey,
            () =>
              (!isAdminCaller && userGov
                ? firestore.collection(COL_DEBTS).where('governorate', '==', userGov).where('status', '!=', 'paid').limit(200)
                : firestore.collection(COL_DEBTS).where('status', '!=', 'paid').limit(200)
              ).get(),
            !isAdminCaller && userGov
              ? () => firestore.collection(COL_DEBTS).where('governorate', '==', userGov).limit(250).get()
              : undefined
          ),
          usersCache.getAll(),
          promosCache.getScoped('__all__', () =>
            firestore.collection(COL_PROMOS).limit(200).get()
          ),
          discountOffersCache.getScoped('__all__', () =>
            firestore.collection(COL_DISCOUNT_OFFERS).limit(300).get()
          ),
        ]);

      const sharedImageBySku = await getSharedImagesBySku(rawProducts);

      const products = rawProducts
        .map((item) => {
          const skuKey = normalizeSkuKey(item.sku);
          const ownImage = sanitizeImageUrl(item.imageUrl);
          const inheritedImage = !ownImage && skuKey ? sharedImageBySku.get(skuKey) || '' : '';
          return {
            ...item,
            imageUrl: ownImage || inheritedImage,
            category: normalizeApprovedCategory(item.category) || 'منتج جديد',
            pieceWeight: formatPieceWeight(item.pieceWeight),
          };
        })
        .filter((p) => {
          if (isAdminCaller) return true;
          if (!userGov) return false;
          return normalizeGovernorate(p.governorate) === userGov;
        })
        .sort((a, b) => {
          const orderA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
          const orderB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
          if (orderA !== orderB) return orderA - orderB;
          return a.name.localeCompare(b.name, 'ar');
        });
      const allCustomersRaw = rawCustomers.map((d) =>
        resolveCustomerHierarchy(d, allUsers)
      );
      const isRepOrSup = req.user?.role === 'rep' || req.user?.role === 'supervisor';

      const customers = allCustomersRaw
        .filter((c) => canAccessCustomer(req.user, c, allUsers))
        .sort((a, b) => {
          const orderA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
          const orderB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
          if (orderA !== orderB) return orderA - orderB;
          return a.shopName.localeCompare(b.shopName, 'ar');
        });
      const scopedCustomerIds = new Set(customers.map((c) => c.id));
      const supTeamReps =
        req.user?.role === 'supervisor' && userGov
          ? allUsers.filter(
              (u) =>
                u.role === 'rep' &&
                u.supervisorId === req.user?.userId &&
                normalizeGovernorate(u.assignedZone) === userGov
            )
          : [];
      const supTeamRepIds = new Set(supTeamReps.map((u) => u.id));
      const supTeamRepNames = new Set(supTeamReps.map((u) => u.displayName));

      const invoices = rawInvoices
        .filter((i) => {
          if (isAdminCaller) return true;
          if (!userGov || normalizeGovernorate(i.zone) !== userGov) return false;
          if (req.user?.role === 'rep') {
            if (i.createdByUserId && i.createdByUserId === req.user.userId) return true;
            if (!i.createdByUserId && i.createdByName === req.user.displayName) return true;
            if (i.customerId === 'walk_in') {
              return i.createdByName === req.user.displayName;
            }
            return scopedCustomerIds.has(i.customerId);
          }
          if (req.user?.role === 'supervisor') {
            if (i.customerId === 'walk_in') return true;
            if (scopedCustomerIds.has(i.customerId)) return true;
            if (
              i.createdByUserId &&
              (i.createdByUserId === req.user.userId || supTeamRepIds.has(i.createdByUserId))
            ) {
              return true;
            }
            if (i.createdByName === req.user.displayName || supTeamRepNames.has(i.createdByName)) {
              return true;
            }
            return false;
          }
          return true;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const scopedInvoiceIds = new Set(invoices.map((i) => i.id));
      const payments = rawPayments
        .filter((p) => {
          if (isAdminCaller) return true;
          if (!userGov) return false;
          if (!isRepOrSup) {
            return (
              scopedCustomerIds.has(p.customerId) ||
              (p.invoiceId ? scopedInvoiceIds.has(p.invoiceId) : false)
            );
          }
          return (
            scopedCustomerIds.has(p.customerId) ||
            (p.invoiceId ? scopedInvoiceIds.has(p.invoiceId) : false)
          );
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const debts = rawDebts
        .map((d) => resolveDebtHierarchy(d, allUsers, allCustomersRaw))
        .filter(
          (d) => d.status !== 'paid' && d.amount > 0 && canAccessDebt(req.user, d, allUsers)
        )
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

      const promos = rawPromos
        .filter((pr) => {
          if (isAdminCaller) return true;
          if (!userGov) return false;
          return pr.governorate === 'الكل' || normalizeGovernorate(pr.governorate) === userGov;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const discountOffers = rawDiscountOffers
        .filter((of) => {
          if (isAdminCaller) return true;
          if (!userGov) return false;
          return of.governorate === 'الكل' || normalizeGovernorate(of.governorate) === userGov;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      let scopedUsers: ReturnType<typeof sanitizeUser>[] = [];
      if (isAdminCaller) {
        scopedUsers = allUsers.map(sanitizeUser);
      } else if (req.user?.role === 'sales_manager' && userGov) {
        scopedUsers = allUsers
          .filter(
            (u) =>
              normalizeGovernorate(u.assignedZone) === userGov &&
              (u.role === 'supervisor' || u.role === 'rep' || u.id === req.user?.userId)
          )
          .map(sanitizeUser);
      } else if (req.user?.role === 'supervisor' && userGov) {
        scopedUsers = allUsers
          .filter(
            (u) =>
              normalizeGovernorate(u.assignedZone) === userGov &&
              (u.id === req.user?.userId ||
                (u.role === 'rep' && u.supervisorId === req.user?.userId))
          )
          .map(sanitizeUser);
      } else {
        scopedUsers = allUsers.filter((u) => u.id === req.user?.userId).map(sanitizeUser);
      }

      res.json({
        settings,
        governorates,
        products,
        customers,
        invoices,
        payments,
        debts,
        users: scopedUsers,
        promos,
        discountOffers,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Admin & Scoped Sales Manager User Management ─────────────────────
  app.get('/api/users', requireAuth, requireUserManager, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const allUsers = await usersCache.getAll();
      if (req.user?.role === 'sales_manager') {
        const managerGov = isScopedToGovernorate(req.user);
        const filtered = allUsers
          .filter(
            (u) =>
              normalizeGovernorate(u.assignedZone) === managerGov &&
              (u.role === 'supervisor' || u.role === 'rep' || u.id === req.user?.userId)
          )
          .map(sanitizeManagedUser);
        res.json({ users: filtered });
        return;
      }
      res.json({ users: allUsers.map(sanitizeManagedUser) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/users', requireAuth, requireUserManager, async (req: AuthenticatedRequest, res: Response) => {
    const isManager = req.user?.role === 'sales_manager';
    const managerGov = isScopedToGovernorate(req.user);

    const username = clampStr(req.body?.username, 40).toLowerCase();
    const displayName = clampStr(req.body?.displayName, 80);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawRole = typeof req.body?.role === 'string' ? req.body.role : 'rep';
    const role: UserRole = (VALID_ROLES as readonly string[]).includes(rawRole)
      ? (rawRole as UserRole)
      : 'rep';

    if (isManager && role !== 'supervisor' && role !== 'rep') {
      res.status(403).json({ error: 'مدير المبيعات يمكنه إضافة حسابات المشرفين والمندوبين فقط.' });
      return;
    }

    const reqGov = normalizeGovernorate(req.body?.assignedZone);
    if (isManager && reqGov && reqGov !== managerGov) {
      res.status(403).json({ error: 'لا يمكنك إضافة مستخدم لمحافظة أخرى خارج محافظتك.' });
      return;
    }

    const assignedZone = isManager
      ? managerGov || ''
      : reqGov || (role === 'admin' ? 'كل المحافظات' : '');

    let supervisorId = role === 'rep' ? clampStr(req.body?.supervisorId, 128) : '';
    const repCode = role === 'rep' ? clampStr(req.body?.repCode, 40) : '';
    const phone = clampPhone(req.body?.phone, 30);

    if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) {
      res.status(400).json({ error: 'اسم المستخدم يجب أن يكون بالإنجليزية (3 إلى 40 حرفاً).' });
      return;
    }
    if (!displayName) {
      res.status(400).json({ error: 'يرجى إدخال الاسم الكامل للمستخدم.' });
      return;
    }
    if (!assignedZone) {
      res.status(400).json({ error: 'يرجى تحديد محافظة صالحة مسجلة في النظام.' });
      return;
    }
    if (role === 'rep' && !phone) {
      res.status(400).json({ error: 'يرجى إدخال رقم هاتف المندوب لإرسال الديون عبر واتساب.' });
      return;
    }
    if (password.length < 4 || password.length > 100) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل.' });
      return;
    }

    try {
      const existing = await firestore
        .collection(COL_USERS)
        .where('username', '==', username)
        .limit(1)
        .get();
      if (!existing.empty) {
        res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل، اختر اسماً آخر.' });
        return;
      }

      if (role === 'rep' && supervisorId) {
        const supSnap = await firestore.collection(COL_USERS).doc(supervisorId).get();
        if (!supSnap.exists) {
          res.status(400).json({ error: 'المشرف المحدد غير موجود.' });
          return;
        }
        const supData = supSnap.data() as StoredUser;
        if (supData.role !== 'supervisor') {
          res.status(400).json({ error: 'الحساب المحدد ليس بصلاحية مشرف مبيعات.' });
          return;
        }
        if (normalizeGovernorate(supData.assignedZone) !== normalizeGovernorate(assignedZone)) {
          res.status(400).json({ error: 'يجب أن يكون المشرف والمندوب ضمن نفس المحافظة.' });
          return;
        }
      } else {
        supervisorId = '';
      }

      const { salt, hash } = hashPassword(password);
      const passwordEncrypted = encryptUserPassword(password);
      const now = new Date().toISOString();
      const newUser: StoredUser = {
        id: makeId('usr'),
        username,
        displayName,
        role,
        assignedZone,
        supervisorId,
        repCode,
        phone,
        isActive: true,
        passwordSalt: salt,
        passwordHash: hash,
        passwordEncrypted,
        createdAt: now,
        updatedAt: now,
      };

      await firestore.collection(COL_USERS).doc(newUser.id).set(newUser);
      usersCache.upsert(newUser);
      res.status(201).json({ user: sanitizeManagedUser(newUser) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/users/:id', requireAuth, requireUserManager, async (req: AuthenticatedRequest, res: Response) => {
    const targetId = String(req.params.id);
    const isManager = req.user?.role === 'sales_manager';
    const managerGov = isScopedToGovernorate(req.user);

    try {
      const ref = firestore.collection(COL_USERS).doc(targetId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'المستخدم غير موجود.' });
        return;
      }
      const existing = snap.data() as StoredUser;

      if (isManager) {
        if (normalizeGovernorate(existing.assignedZone) !== managerGov) {
          res.status(403).json({ error: 'لا يمكنك تعديل مستخدمين في محافظة أخرى.' });
          return;
        }
        if (existing.role !== 'supervisor' && existing.role !== 'rep') {
          res.status(403).json({ error: 'مدير المبيعات يمكنه إدارة المشرفين والمندوبين في محافظته فقط.' });
          return;
        }
      }

      if (req.body?.isActive === false && existing.id === req.user?.userId) {
        res.status(400).json({ error: 'لا يمكنك إيقاف حسابك الحالي.' });
        return;
      }

      let username = existing.username;
      if (req.body?.username !== undefined) {
        const nextUsername = clampStr(req.body.username, 40).toLowerCase();
        if (nextUsername !== existing.username) {
          if (req.user?.role !== 'admin') {
            res.status(403).json({ error: 'تعديل اسم المستخدم متاح للمدير العام فقط.' });
            return;
          }
          if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(nextUsername)) {
            res.status(400).json({ error: 'اسم المستخدم يجب أن يكون بالإنجليزية (3 إلى 40 حرفاً).' });
            return;
          }
          if (ENV_ADMIN_PASSCODE.length > 0 && nextUsername === ENV_ADMIN_USERNAME) {
            res.status(409).json({ error: 'اسم المستخدم محجوز لحساب النظام الرئيسي.' });
            return;
          }
          const dupSnap = await firestore
            .collection(COL_USERS)
            .where('username', '==', nextUsername)
            .limit(1)
            .get();
          if (!dupSnap.empty && dupSnap.docs.some((d) => d.id !== existing.id)) {
            res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل، اختر اسماً آخر.' });
            return;
          }
          username = nextUsername;
        }
      }

      const displayName = clampStr(req.body?.displayName, 80) || existing.displayName;
      const rawRole = typeof req.body?.role === 'string' ? req.body.role : existing.role;
      const role: UserRole = (VALID_ROLES as readonly string[]).includes(rawRole)
        ? (rawRole as UserRole)
        : existing.role;

      if (isManager && role !== 'supervisor' && role !== 'rep') {
        res.status(403).json({ error: 'مدير المبيعات يمكنه تعيين صلاحية مشرف أو مندوب فقط.' });
        return;
      }

      let assignedZone = existing.assignedZone;
      if (req.body?.assignedZone !== undefined) {
        const normGov = normalizeGovernorate(req.body.assignedZone);
        if (isManager) {
          if (normGov && normGov !== managerGov) {
            res.status(403).json({ error: 'لا يمكنك نقل مستخدم إلى محافظة أخرى.' });
            return;
          }
          assignedZone = managerGov || existing.assignedZone;
        } else if (normGov) {
          assignedZone = normGov;
        } else if (role === 'admin' && clampStr(req.body.assignedZone, 60) === 'كل المحافظات') {
          assignedZone = 'كل المحافظات';
        } else {
          res.status(400).json({ error: 'يرجى تحديد محافظة صالحة مسجلة في النظام.' });
          return;
        }
      }
      if (role !== 'admin' && !normalizeGovernorate(assignedZone)) {
        res.status(400).json({ error: 'يجب تحديد محافظة صالحة مسجلة في النظام لهذه الصلاحية.' });
        return;
      }

      let supervisorId = existing.supervisorId || '';
      if (role !== 'rep') {
        supervisorId = '';
      } else if (req.body?.supervisorId !== undefined) {
        const nextSupId = clampStr(req.body.supervisorId, 128);
        if (nextSupId) {
          const supSnap = await firestore.collection(COL_USERS).doc(nextSupId).get();
          if (!supSnap.exists) {
            res.status(400).json({ error: 'المشرف المحدد غير موجود.' });
            return;
          }
          const supData = supSnap.data() as StoredUser;
          if (supData.role !== 'supervisor') {
            res.status(400).json({ error: 'الحساب المحدد ليس بصلاحية مشرف مبيعات.' });
            return;
          }
          if (normalizeGovernorate(supData.assignedZone) !== normalizeGovernorate(assignedZone)) {
            res.status(400).json({ error: 'يجب أن يكون المشرف والمندوب ضمن نفس المحافظة.' });
            return;
          }
          supervisorId = nextSupId;
        } else {
          supervisorId = '';
        }
      }

      const repCode =
        role !== 'rep'
          ? ''
          : req.body?.repCode !== undefined
          ? clampStr(req.body.repCode, 40)
          : existing.repCode || '';

      const phone =
        req.body?.phone !== undefined ? clampPhone(req.body.phone, 30) : existing.phone || '';

      if (role === 'rep' && req.body?.phone !== undefined && !phone) {
        res.status(400).json({ error: 'يرجى إدخال رقم هاتف المندوب لإرسال الديون عبر واتساب.' });
        return;
      }

      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : existing.isActive;
      const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

      let passwordSalt = existing.passwordSalt;
      let passwordHash = existing.passwordHash;
      let passwordEncrypted = existing.passwordEncrypted;
      if (newPassword.length > 0) {
        if (newPassword.length < 4 || newPassword.length > 100) {
          res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل.' });
          return;
        }
        const hashed = hashPassword(newPassword);
        passwordSalt = hashed.salt;
        passwordHash = hashed.hash;
        passwordEncrypted = encryptUserPassword(newPassword);
      }

      const now = new Date().toISOString();
      const updated: StoredUser = {
        ...existing,
        username,
        displayName,
        role,
        assignedZone,
        supervisorId,
        repCode,
        phone,
        isActive,
        passwordSalt,
        passwordHash,
        ...(passwordEncrypted ? { passwordEncrypted } : {}),
        updatedAt: now,
      };

      const batch = firestore.batch();
      batch.set(ref, updated);

      // Sync supervisorId / repName on monthly targets if rep updated
      if (role === 'rep' && (supervisorId !== (existing.supervisorId || '') || displayName !== existing.displayName)) {
        const targetsSnap = await firestore.collection(COL_TARGETS).where('repId', '==', existing.id).get();
        for (const tDoc of targetsSnap.docs) {
          batch.update(tDoc.ref, {
            supervisorId,
            repName: displayName,
            updatedAt: now,
          });
        }
      }

      await batch.commit();
      usersCache.upsert(updated);
      if (role === 'rep' && (supervisorId !== (existing.supervisorId || '') || displayName !== existing.displayName)) {
        targetsMonthCache.invalidateAll();
      }
      res.json({ user: sanitizeManagedUser(updated) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/users/:id', requireAuth, requireUserManager, async (req: AuthenticatedRequest, res: Response) => {
    const targetId = String(req.params.id);
    const isManager = req.user?.role === 'sales_manager';
    const managerGov = isScopedToGovernorate(req.user);

    if (targetId === req.user?.userId) {
      res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي.' });
      return;
    }
    try {
      const ref = firestore.collection(COL_USERS).doc(targetId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'المستخدم غير موجود.' });
        return;
      }
      const existing = snap.data() as StoredUser;
      if (isManager) {
        if (normalizeGovernorate(existing.assignedZone) !== managerGov) {
          res.status(403).json({ error: 'لا يمكنك حذف مستخدمين من محافظة أخرى.' });
          return;
        }
        if (existing.role !== 'supervisor' && existing.role !== 'rep') {
          res.status(403).json({ error: 'مدير المبيعات يمكنه حذف المشرفين والمندوبين في محافظته فقط.' });
          return;
        }
      }
      await ref.delete();
      usersCache.remove(targetId);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Settings ─────────────────────────────────────────────────────────
  app.put('/api/settings', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const ref = firestore.collection(COL_SETTINGS).doc('main');
      const prev = await getMainSettingsCached();
      const next: BusinessSettings = {
        businessName: clampStr(req.body?.businessName, 120) || prev.businessName,
        businessPhone: clampStr(req.body?.businessPhone, 30),
        businessAddress: clampStr(req.body?.businessAddress, 200),
        invoiceFooter: clampStr(req.body?.invoiceFooter, 250),
        exchangeRateIqd: Math.max(100, Math.min(100000, clampNum(req.body?.exchangeRateIqd) || 1500)),
        updatedAt: new Date().toISOString(),
      };
      await ref.set(next);
      setMainSettingsCache(next);
      res.json({ settings: next });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Governorates Management ─────────────────────────────────────────
  app.get('/api/governorates', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const governorates = await ensureGovernoratesLoaded(false);
      res.json({ governorates });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/governorates', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const rawName = clampStr(req.body?.name, 60).replace(/\s+/g, ' ');
    if (rawName.length < 2 || isReservedGovernorateName(rawName)) {
      res.status(400).json({ error: 'يرجى إدخال اسم محافظة صحيح (حرفان على الأقل).' });
      return;
    }

    try {
      const current = await ensureGovernoratesLoaded(true);
      const key = normalizeMatchText(rawName);
      const duplicate = current.find(
        (g) =>
          normalizeMatchText(g.name) === key ||
          normalizeMatchText(g.label) === key
      );
      if (duplicate || normalizeGovernorate(rawName)) {
        res.status(409).json({ error: 'هذه المحافظة مسجلة بالفعل في النظام.' });
        return;
      }

      const rawWorkingDays = clampNum(req.body?.defaultWorkingDays);
      const defaultWorkingDays =
        rawWorkingDays > 0 ? Math.min(31, Math.max(1, Math.round(rawWorkingDays))) : 26;
      const label = clampStr(req.body?.label, 80) || rawName;
      const branchName = clampStr(req.body?.branchName, 120) || `فرع ${label}`;
      const phone = clampPhone(req.body?.phone, 30);
      const address = clampStr(req.body?.address, 200) || label;
      const invoiceFooter = clampStr(req.body?.invoiceFooter, 250);
      const now = new Date().toISOString();

      const created: StoredGovernorate = {
        id: makeId('gov'),
        name: rawName,
        label,
        branchName,
        phone,
        address,
        invoiceFooter,
        defaultWorkingDays,
        isDefault: false,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };

      await firestore.collection(COL_GOVERNORATES).doc(created.id).set(created);
      await ensureGovernoratesLoaded(true);
      res.status(201).json({ governorate: created });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/governorates/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const targetParam = clampStr(req.params.id, 128);
    if (!targetParam) {
      res.status(400).json({ error: 'معرّف المحافظة غير صالح.' });
      return;
    }

    try {
      const current = await ensureGovernoratesLoaded(true);
      const existing = current.find(
        (g) =>
          g.id === targetParam ||
          normalizeMatchText(g.name) === normalizeMatchText(targetParam)
      );
      if (!existing) {
        res.status(404).json({ error: 'المحافظة المطلوبة غير موجودة.' });
        return;
      }

      const now = new Date().toISOString();
      const rawDays =
        req.body?.defaultWorkingDays !== undefined
          ? clampNum(req.body.defaultWorkingDays)
          : existing.defaultWorkingDays;
      const defaultWorkingDays =
        rawDays > 0 ? Math.min(31, Math.max(1, Math.round(rawDays))) : existing.defaultWorkingDays || 26;

      const label =
        req.body?.label !== undefined
          ? clampStr(req.body.label, 80) || existing.label
          : existing.label;
      const branchName =
        req.body?.branchName !== undefined
          ? clampStr(req.body.branchName, 120) || existing.branchName
          : existing.branchName;
      const phone =
        req.body?.phone !== undefined ? clampPhone(req.body.phone, 30) : existing.phone || '';
      const address =
        req.body?.address !== undefined
          ? clampStr(req.body.address, 200)
          : existing.address || '';
      const invoiceFooter =
        req.body?.invoiceFooter !== undefined
          ? clampStr(req.body.invoiceFooter, 250)
          : existing.invoiceFooter || '';
      const isActive =
        typeof req.body?.isActive === 'boolean' ? req.body.isActive : existing.isActive;

      const updated: StoredGovernorate = {
        ...existing,
        label,
        branchName,
        phone,
        address,
        invoiceFooter,
        defaultWorkingDays,
        isActive,
        createdAt: existing.createdAt || now,
        updatedAt: now,
      };

      await firestore.collection(COL_GOVERNORATES).doc(updated.id).set(updated);
      await ensureGovernoratesLoaded(true);
      res.json({ governorate: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Products ─────────────────────────────────────────────────────────
  app.post(
    '/api/products',
    requireAuth,
    requireInventoryManager,
    async (req: AuthenticatedRequest, res: Response) => {
      const name = clampStr(req.body?.name, 120);
      const sku = clampStr(req.body?.sku, 40) || `PRD-${Date.now().toString().slice(-4)}`;
      const category = normalizeApprovedCategory(req.body?.category) || 'منتج جديد';
      const unit = clampStr(req.body?.unit, 30) || 'كارتون';
      const unitsPerCarton = Math.max(1, Math.round(clampNum(req.body?.unitsPerCarton) || 1));
      const pieceWeight = clampStr(formatPieceWeight(req.body?.pieceWeight), 40);
      const retailPiecePrice = clampNum(req.body?.retailPiecePrice);
      const wholesalePiecePrice = clampNum(req.body?.wholesalePiecePrice);
      const derivedCartonPrice =
        wholesalePiecePrice > 0
          ? wholesalePiecePrice * unitsPerCarton
          : retailPiecePrice * unitsPerCarton;
      const costPrice =
        req.body?.costPrice !== undefined ? clampNum(req.body.costPrice) : derivedCartonPrice;
      const salePrice =
        req.body?.salePrice !== undefined ? clampNum(req.body.salePrice) : derivedCartonPrice;
      const minStock =
        req.body?.minStock !== undefined ? clampNum(req.body.minStock) : 10;
      const userGov = isScopedToGovernorate(req.user);
      const governorate = userGov || normalizeGovernorate(req.body?.governorate);

      if (!name) {
        res.status(400).json({ error: 'اسم المنتج مطلوب.' });
        return;
      }
      if (!governorate) {
        res.status(400).json({ error: 'يرجى تحديد محافظة صالحة مسجلة في النظام.' });
        return;
      }

      try {
        const now = new Date().toISOString();
        let resolvedImageUrl = sanitizeImageUrl(req.body?.imageUrl);
        if (!resolvedImageUrl) {
          const allProducts = await productsCache.getAll();
          const sharedImageMap = buildSharedImageMapFromList(allProducts);
          resolvedImageUrl = sharedImageMap.get(normalizeSkuKey(sku)) || '';
        }
        const product: StoredProduct = {
          id: makeId('prd'),
          sku,
          name,
          category,
          unit,
          unitsPerCarton,
          pieceWeight,
          retailPiecePrice,
          wholesalePiecePrice,
          imageUrl: resolvedImageUrl,
          governorate,
          costPrice,
          salePrice,
          stock: clampNum(req.body?.stock),
          minStock,
          isActive: req.body?.isActive !== false,
          createdAt: now,
          updatedAt: now,
        };
        await firestore.collection(COL_PRODUCTS).doc(product.id).set(product);
        productsCache.upsert(product);
        if (resolvedImageUrl) {
          await syncProductImageAcrossBranches(product, resolvedImageUrl, now);
        }
        res.status(201).json({ product });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.post(
    '/api/products/import-excel',
    requireAuth,
    requireInventoryManager,
    async (req: AuthenticatedRequest, res: Response) => {
      const userGov = isScopedToGovernorate(req.user);
      const governorate = userGov || normalizeGovernorate(req.body?.governorate);
      if (!governorate) {
        res.status(400).json({ error: 'يرجى تحديد محافظة صالحة مسجلة في النظام.' });
        return;
      }

      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0 || rawRows.length > 1000) {
        res.status(400).json({ error: 'ملف Excel يجب أن يحتوي على منتج واحد على الأقل (حد أقصى 1000 منتج).' });
        return;
      }

      try {
        const allProducts = await productsCache.getAll();

        const bySku = new Map<string, StoredProduct>();
        const byName = new Map<string, StoredProduct>();
        const sharedImageBySku = buildSharedImageMapFromList(allProducts);
        const branchOldDocs: StoredProduct[] = [];
        for (const item of allProducts) {
          if (normalizeGovernorate(item.governorate) !== governorate) continue;
          branchOldDocs.push(item);
          if (item.sku) bySku.set(item.sku.trim().toLowerCase(), item);
          if (item.name) byName.set(item.name.trim().toLowerCase(), item);
        }

        const now = new Date().toISOString();
        const writesMap = new Map<string, StoredProduct>();
        const matchedOldIds = new Set<string>();
        let created = 0;
        let updated = 0;

        for (let i = 0; i < rawRows.length; i += 1) {
          const r = rawRows[i] || {};
          const name = clampStr(r.name, 120);
          if (!name) continue;

          const rawSku = clampStr(r.sku, 40);
          const skuKey = rawSku.toLowerCase();
          const nameKey = name.toLowerCase();
          const existing = (skuKey ? bySku.get(skuKey) : undefined) || byName.get(nameKey);

          const category = normalizeApprovedCategory(r.category) || 'منتج جديد';
          const unit = clampStr(r.unit, 30) || 'كارتون';
          const unitsPerCarton = Math.max(1, Math.round(clampNum(r.unitsPerCarton) || 1));
          const pieceWeight =
            r.pieceWeight !== undefined ? clampStr(formatPieceWeight(r.pieceWeight), 40) : '';
          const retailPiecePrice = clampNum(r.retailPiecePrice);
          const wholesalePiecePrice = clampNum(r.wholesalePiecePrice);

          const derivedCartonPrice =
            wholesalePiecePrice > 0
              ? wholesalePiecePrice * unitsPerCarton
              : retailPiecePrice * unitsPerCarton;

          const costPrice =
            r.costPrice !== undefined ? clampNum(r.costPrice) : derivedCartonPrice;

          const salePrice =
            r.salePrice !== undefined ? clampNum(r.salePrice) : derivedCartonPrice;

          const stock = clampNum(r.stock);
          const minStock = r.minStock !== undefined ? clampNum(r.minStock) : 10;
          const isActive = typeof r.isActive === 'boolean' ? r.isActive : true;

          if (existing) {
            const effectiveSku = rawSku || existing.sku;
            const effectiveSkuKey = normalizeSkuKey(effectiveSku);
            const inheritedImage =
              sanitizeImageUrl(existing.imageUrl) ||
              (effectiveSkuKey ? sharedImageBySku.get(effectiveSkuKey) || '' : '');
            const nextDoc: StoredProduct = {
              ...existing,
              sku: effectiveSku,
              name,
              category,
              unit,
              unitsPerCarton,
              pieceWeight,
              retailPiecePrice,
              wholesalePiecePrice,
              imageUrl: inheritedImage,
              sortOrder: i + 1,
              governorate,
              costPrice,
              salePrice,
              stock,
              minStock,
              isActive,
              updatedAt: now,
            };
            writesMap.set(existing.id, nextDoc);
            matchedOldIds.add(existing.id);
            bySku.set(nextDoc.sku.trim().toLowerCase(), nextDoc);
            byName.set(nextDoc.name.trim().toLowerCase(), nextDoc);
            updated += 1;
          } else {
            const id = makeId('prd');
            const sku = rawSku || `PRD-${Date.now().toString().slice(-4)}-${i + 1}`;
            const inheritedImage = sharedImageBySku.get(normalizeSkuKey(sku)) || '';
            const nextDoc: StoredProduct = {
              id,
              sku,
              name,
              category,
              unit,
              unitsPerCarton,
              pieceWeight,
              retailPiecePrice,
              wholesalePiecePrice,
              imageUrl: inheritedImage,
              sortOrder: i + 1,
              governorate,
              costPrice,
              salePrice,
              stock,
              minStock,
              isActive,
              createdAt: now,
              updatedAt: now,
            };
            writesMap.set(id, nextDoc);
            bySku.set(sku.trim().toLowerCase(), nextDoc);
            byName.set(name.trim().toLowerCase(), nextDoc);
            created += 1;
          }
        }

        if (writesMap.size === 0) {
          res.status(400).json({ error: 'لم يتم العثور على أي منتج صالح في الملف.' });
          return;
        }

        // Do not delete existing branch products; replace unlisted stock values with 0
        for (const oldDoc of branchOldDocs) {
          if (!matchedOldIds.has(oldDoc.id) && oldDoc.stock !== 0) {
            writesMap.set(oldDoc.id, {
              ...oldDoc,
              stock: 0,
              updatedAt: now,
            });
          }
        }

        const writeList = Array.from(writesMap.values());
        const CHUNK = 450;
        for (let start = 0; start < writeList.length; start += CHUNK) {
          const batch = firestore.batch();
          for (const data of writeList.slice(start, start + CHUNK)) {
            batch.set(firestore.collection(COL_PRODUCTS).doc(data.id), data);
          }
          await batch.commit();
        }
        productsCache.upsertMany(writeList);
        invalidateSharedImageCache();

        res.json({ created, updated, deleted: 0, governorate });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.post(
    '/api/products/daily-stock-sync',
    requireAuth,
    requireInventoryManager,
    async (req: AuthenticatedRequest, res: Response) => {
      const userGov = isScopedToGovernorate(req.user);
      const governorate = userGov || normalizeGovernorate(req.body?.governorate);
      if (!governorate) {
        res.status(400).json({ error: 'يرجى تحديد محافظة صالحة مسجلة في النظام.' });
        return;
      }

      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0 || rawRows.length > 1000) {
        res.status(400).json({ error: 'ملف الجرد يجب أن يحتوي على صف واحد على الأقل (حد أقصى 1000 صف).' });
        return;
      }

      try {
        const allProducts = await productsCache.getAll();

        const bySku = new Map<string, StoredProduct>();
        const byName = new Map<string, StoredProduct>();
        const masterBySku = new Map<string, StoredProduct>();
        const masterByName = new Map<string, StoredProduct>();
        const sharedImageBySku = buildSharedImageMapFromList(allProducts);
        const branchOldDocs: StoredProduct[] = [];

        for (const item of allProducts) {
          const itemGov = normalizeGovernorate(item.governorate);
          const skuLower = item.sku ? item.sku.trim().toLowerCase() : '';
          const nameLower = item.name ? item.name.trim().toLowerCase() : '';
          if (itemGov === governorate) {
            branchOldDocs.push(item);
            if (skuLower) bySku.set(skuLower, item);
            if (nameLower) byName.set(nameLower, item);
          } else {
            if (skuLower && !masterBySku.has(skuLower)) masterBySku.set(skuLower, item);
            if (nameLower && !masterByName.has(nameLower)) masterByName.set(nameLower, item);
          }
        }

        const now = new Date().toISOString();
        const writes = new Map<string, StoredProduct>();
        const matchedBranchIds = new Set<string>();
        const unmatched: string[] = [];
        let updated = 0;
        let created = 0;
        let skipped = 0;

        for (let i = 0; i < rawRows.length; i += 1) {
          const r = rawRows[i] || {};
          const skuKey = clampStr(r.sku, 40).toLowerCase();
          const nameKey = clampStr(r.name, 120).toLowerCase();
          if (!skuKey && !nameKey) {
            skipped += 1;
            continue;
          }
          const nextStock = clampNum(r.stock);
          const existing =
            (skuKey ? bySku.get(skuKey) : undefined) ||
            (nameKey ? byName.get(nameKey) : undefined);

          if (existing) {
            const existingSkuKey = normalizeSkuKey(existing.sku);
            const resolvedImage =
              sanitizeImageUrl(existing.imageUrl) ||
              (existingSkuKey ? sharedImageBySku.get(existingSkuKey) || '' : '');
            const nextDoc: StoredProduct = {
              ...existing,
              imageUrl: resolvedImage,
              governorate,
              stock: nextStock,
              updatedAt: now,
            };
            writes.set(existing.id, nextDoc);
            matchedBranchIds.add(existing.id);
            updated += 1;
            continue;
          }

          const masterTemplate =
            (skuKey ? masterBySku.get(skuKey) : undefined) ||
            (nameKey ? masterByName.get(nameKey) : undefined);

          if (masterTemplate) {
            const newId = makeId('prd');
            const masterSkuKey = normalizeSkuKey(masterTemplate.sku);
            const resolvedImage =
              sanitizeImageUrl(masterTemplate.imageUrl) ||
              (masterSkuKey ? sharedImageBySku.get(masterSkuKey) || '' : '');
            const clonedDoc: StoredProduct = {
              ...masterTemplate,
              id: newId,
              imageUrl: resolvedImage,
              governorate,
              stock: nextStock,
              sortOrder: masterTemplate.sortOrder ?? i + 1,
              createdAt: now,
              updatedAt: now,
            };
            writes.set(newId, clonedDoc);
            matchedBranchIds.add(newId);
            if (clonedDoc.sku) bySku.set(clonedDoc.sku.trim().toLowerCase(), clonedDoc);
            if (clonedDoc.name) byName.set(clonedDoc.name.trim().toLowerCase(), clonedDoc);
            created += 1;
            continue;
          }

          skipped += 1;
          if (unmatched.length < 25) {
            unmatched.push(clampStr(r.sku, 40) || clampStr(r.name, 120));
          }
        }

        if (writes.size === 0) {
          res.status(400).json({
            error: `لم يتم مطابقة أي منتج مع مخزون محافظة (${governorate}). إذا كان الفرع جديداً، قم برفع ملف Excel الكامل (8 أعمدة) أولاً.`,
          });
          return;
        }

        // Replace old stock values of unlisted branch products with 0
        for (const oldDoc of branchOldDocs) {
          if (!matchedBranchIds.has(oldDoc.id) && oldDoc.stock !== 0) {
            writes.set(oldDoc.id, {
              ...oldDoc,
              stock: 0,
              updatedAt: now,
            });
          }
        }

        const writeList = Array.from(writes.values());
        const CHUNK = 450;
        for (let start = 0; start < writeList.length; start += CHUNK) {
          const batch = firestore.batch();
          for (const item of writeList.slice(start, start + CHUNK)) {
            batch.set(firestore.collection(COL_PRODUCTS).doc(item.id), item);
          }
          await batch.commit();
        }
        productsCache.upsertMany(writeList);

        res.json({ updated: updated + created, created, skipped, governorate, unmatched });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.put(
    '/api/products/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const prodId = String(req.params.id);
      const userGov = isScopedToGovernorate(req.user);
      try {
        const ref = firestore.collection(COL_PRODUCTS).doc(prodId);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'المنتج غير موجود.' });
          return;
        }
        const cur = snap.data() as StoredProduct;
        if (userGov && normalizeGovernorate(cur.governorate) !== userGov) {
          res.status(403).json({ error: 'لا يمكنك تعديل منتجات محافظة أخرى.' });
          return;
        }
        const nextGov =
          userGov || normalizeGovernorate(req.body?.governorate) || cur.governorate || 'تكريت';
        const unitsPerCarton =
          req.body?.unitsPerCarton !== undefined
            ? Math.max(1, Math.round(clampNum(req.body.unitsPerCarton) || 1))
            : cur.unitsPerCarton ?? 1;
        const pieceWeight =
          req.body?.pieceWeight !== undefined
            ? clampStr(formatPieceWeight(req.body.pieceWeight), 40)
            : formatPieceWeight(cur.pieceWeight);
        const retailPiecePrice =
          req.body?.retailPiecePrice !== undefined
            ? clampNum(req.body.retailPiecePrice)
            : cur.retailPiecePrice ?? 0;
        const wholesalePiecePrice =
          req.body?.wholesalePiecePrice !== undefined
            ? clampNum(req.body.wholesalePiecePrice)
            : cur.wholesalePiecePrice ?? 0;
        const derivedCartonPrice =
          wholesalePiecePrice > 0
            ? wholesalePiecePrice * unitsPerCarton
            : retailPiecePrice * unitsPerCarton;

        const updated: StoredProduct = {
          ...cur,
          sku: clampStr(req.body?.sku, 40) || cur.sku,
          name: clampStr(req.body?.name, 120) || cur.name,
          category:
            (req.body?.category !== undefined ? normalizeApprovedCategory(req.body.category) : null) ||
            normalizeApprovedCategory(cur.category) ||
            'منتج جديد',
          unit: clampStr(req.body?.unit, 30) || cur.unit || 'كارتون',
          unitsPerCarton,
          pieceWeight,
          retailPiecePrice,
          wholesalePiecePrice,
          imageUrl:
            req.body?.imageUrl !== undefined
              ? sanitizeImageUrl(req.body.imageUrl)
              : cur.imageUrl ?? '',
          governorate: nextGov,
          costPrice:
            req.body?.costPrice !== undefined
              ? clampNum(req.body.costPrice)
              : req.body?.wholesalePiecePrice !== undefined
              ? derivedCartonPrice
              : cur.costPrice,
          salePrice:
            req.body?.salePrice !== undefined
              ? clampNum(req.body.salePrice)
              : req.body?.wholesalePiecePrice !== undefined || req.body?.retailPiecePrice !== undefined
              ? derivedCartonPrice
              : cur.salePrice,
          stock: req.body?.stock !== undefined ? clampNum(req.body.stock) : cur.stock,
          minStock: req.body?.minStock !== undefined ? clampNum(req.body.minStock) : cur.minStock,
          isActive: typeof req.body?.isActive === 'boolean' ? req.body.isActive : cur.isActive,
          updatedAt: new Date().toISOString(),
        };
        await ref.set(updated);
        productsCache.upsert(updated);
        if (req.body?.imageUrl !== undefined || (updated.sku !== cur.sku && updated.imageUrl)) {
          await syncProductImageAcrossBranches(
            updated,
            updated.imageUrl || '',
            updated.updatedAt
          );
        }
        res.json({ product: updated });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.patch(
    '/api/products/:id/image',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const prodId = String(req.params.id);
      const userGov = isScopedToGovernorate(req.user);
      try {
        const ref = firestore.collection(COL_PRODUCTS).doc(prodId);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'المنتج غير موجود.' });
          return;
        }
        const cur = snap.data() as StoredProduct;
        if (userGov && normalizeGovernorate(cur.governorate) !== userGov) {
          res.status(403).json({ error: 'لا يمكنك تعديل منتجات محافظة أخرى.' });
          return;
        }
        const nextImageUrl = sanitizeImageUrl(req.body?.imageUrl);
        const now = new Date().toISOString();
        const updated: StoredProduct = {
          ...cur,
          imageUrl: nextImageUrl,
          updatedAt: now,
        };
        await ref.set(updated);
        productsCache.upsert(updated);
        const syncedCount = await syncProductImageAcrossBranches(
          updated,
          nextImageUrl,
          now
        );
        res.json({ product: updated, syncedCount });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.patch(
    '/api/products/:id/stock',
    requireAuth,
    requireInventoryManager,
    async (req: AuthenticatedRequest, res: Response) => {
      const prodId = String(req.params.id);
      const userGov = isScopedToGovernorate(req.user);
      try {
        const ref = firestore.collection(COL_PRODUCTS).doc(prodId);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'المنتج غير موجود.' });
          return;
        }
        const cur = snap.data() as StoredProduct;
        if (userGov && normalizeGovernorate(cur.governorate) !== userGov) {
          res.status(403).json({ error: 'لا يمكنك تعديل منتجات محافظة أخرى.' });
          return;
        }
        const updated: StoredProduct = {
          ...cur,
          stock: clampNum(req.body?.stock),
          updatedAt: new Date().toISOString(),
        };
        await ref.set(updated);
        productsCache.upsert(updated);
        res.json({ product: updated });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.delete('/api/products/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const prodId = String(req.params.id);
    const userGov = isScopedToGovernorate(req.user);
    try {
      const ref = firestore.collection(COL_PRODUCTS).doc(prodId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'المادة غير موجودة.' });
        return;
      }
      const cur = snap.data() as StoredProduct;
      if (userGov && normalizeGovernorate(cur.governorate) !== userGov) {
        res.status(403).json({ error: 'لا يمكنك حذف مواد محافظة أخرى.' });
        return;
      }
      await ref.delete();
      productsCache.remove(prodId);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Promotional Gift Offers ───────────────────────────────────────────
  app.post('/api/promos', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const productSku = clampStr(req.body?.productSku, 40);
    const productName = clampStr(req.body?.productName, 120);
    const giftProductSku = clampStr(req.body?.giftProductSku, 40);
    const giftProductName = clampStr(req.body?.giftProductName, 120);
    const title = clampStr(req.body?.title, 120) || productName;
    const giftText = clampStr(req.body?.giftText, 120) || giftProductName;
    const requiredQty =
      req.body?.requiredQty !== undefined ? Math.max(1, clampNum(req.body.requiredQty)) : undefined;
    const giftQty =
      req.body?.giftQty !== undefined ? Math.max(1, clampNum(req.body.giftQty)) : undefined;
    const rawCustomerType = req.body?.customerType;
    const customerType: 'retail' | 'wholesale' | undefined =
      rawCustomerType === 'retail' || rawCustomerType === 'wholesale' ? rawCustomerType : undefined;
    const startDate = isValidIsoDate(req.body?.startDate) ? req.body.startDate.trim() : '';
    const endDate = isValidIsoDate(req.body?.endDate) ? req.body.endDate.trim() : '';
    if (startDate && endDate && endDate < startDate) {
      res.status(400).json({ error: 'تاريخ نهاية العرض يجب أن يكون مساوياً أو بعد تاريخ البداية.' });
      return;
    }
    const notes = clampStr(req.body?.notes, 250);
    const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : true;
    const defaultCondition =
      requiredQty && giftQty
        ? giftProductName && productName && giftProductName !== productName
          ? `كل ${requiredQty} قطعة هدية ${giftQty} قطعة من (${giftProductName})`
          : `كل ${requiredQty} قطعة هدية ${giftQty} قطعة`
        : 'حسب الكمية المحددة';
    const conditionText = clampStr(req.body?.conditionText, 160) || defaultCondition;
    const rawGov = clampStr(req.body?.governorate, 40);
    const governorate = !rawGov || rawGov === 'الكل' ? 'الكل' : normalizeGovernorate(rawGov) || 'الكل';

    if (!title || !giftText) {
      res.status(400).json({ error: 'يرجى تحديد المنتج المطلوب شراؤه والمنتج المقدم كهدية.' });
      return;
    }

    try {
      const now = new Date().toISOString();
      const promo: StoredPromoOffer = {
        id: makeId('prm'),
        title,
        conditionText,
        giftText,
        governorate,
        ...(customerType ? { customerType } : {}),
        ...(productSku ? { productSku } : {}),
        ...(productName ? { productName } : {}),
        ...(giftProductSku ? { giftProductSku } : {}),
        ...(giftProductName ? { giftProductName } : {}),
        ...(requiredQty !== undefined ? { requiredQty } : {}),
        ...(giftQty !== undefined ? { giftQty } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        ...(notes ? { notes } : {}),
        isActive,
        createdAt: now,
        updatedAt: now,
      };
      await firestore.collection(COL_PROMOS).doc(promo.id).set(promo);
      promosCache.upsert(promo);
      res.status(201).json({ promo });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/promos/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const promoId = String(req.params.id);
    try {
      const ref = firestore.collection(COL_PROMOS).doc(promoId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'العرض غير موجود.' });
        return;
      }
      const existing = snap.data() as StoredPromoOffer;

      const productSku =
        req.body?.productSku !== undefined ? clampStr(req.body.productSku, 40) : existing.productSku;
      const productName =
        req.body?.productName !== undefined ? clampStr(req.body.productName, 120) : existing.productName;
      const giftProductSku =
        req.body?.giftProductSku !== undefined ? clampStr(req.body.giftProductSku, 40) : existing.giftProductSku;
      const giftProductName =
        req.body?.giftProductName !== undefined ? clampStr(req.body.giftProductName, 120) : existing.giftProductName;
      const requiredQty =
        req.body?.requiredQty !== undefined
          ? Math.max(1, clampNum(req.body.requiredQty))
          : existing.requiredQty;
      const giftQty =
        req.body?.giftQty !== undefined
          ? Math.max(1, clampNum(req.body.giftQty))
          : existing.giftQty;
      const customerType: 'retail' | 'wholesale' | undefined =
        req.body?.customerType === 'retail' || req.body?.customerType === 'wholesale'
          ? req.body.customerType
          : existing.customerType;
      const startDate =
        req.body?.startDate !== undefined
          ? isValidIsoDate(req.body.startDate)
            ? req.body.startDate.trim()
            : ''
          : existing.startDate || '';
      const endDate =
        req.body?.endDate !== undefined
          ? isValidIsoDate(req.body.endDate)
            ? req.body.endDate.trim()
            : ''
          : existing.endDate || '';
      if (startDate && endDate && endDate < startDate) {
        res.status(400).json({ error: 'تاريخ نهاية العرض يجب أن يكون مساوياً أو بعد تاريخ البداية.' });
        return;
      }
      const rawGov =
        req.body?.governorate !== undefined ? clampStr(req.body.governorate, 40) : existing.governorate;
      const governorate = !rawGov || rawGov === 'الكل' ? 'الكل' : normalizeGovernorate(rawGov) || 'الكل';
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : existing.isActive;
      const notes = req.body?.notes !== undefined ? clampStr(req.body.notes, 250) : existing.notes;
      const title =
        req.body?.title !== undefined ? clampStr(req.body.title, 120) || productName || existing.title : existing.title;
      const giftText =
        req.body?.giftText !== undefined
          ? clampStr(req.body.giftText, 120) || giftProductName || existing.giftText
          : existing.giftText;

      const qtyChanged = req.body?.requiredQty !== undefined || req.body?.giftQty !== undefined;
      const conditionText =
        req.body?.conditionText !== undefined
          ? clampStr(req.body.conditionText, 160)
          : qtyChanged && requiredQty && giftQty
          ? giftProductName && productName && giftProductName !== productName
            ? `كل ${requiredQty} قطعة هدية ${giftQty} قطعة من (${giftProductName})`
            : `كل ${requiredQty} قطعة هدية ${giftQty} قطعة`
          : existing.conditionText;

      const updated: StoredPromoOffer = {
        ...existing,
        title,
        conditionText: conditionText || 'حسب الكمية المحددة',
        giftText,
        governorate,
        isActive,
        ...(customerType ? { customerType } : {}),
        ...(productSku !== undefined ? { productSku } : {}),
        ...(productName !== undefined ? { productName } : {}),
        ...(giftProductSku !== undefined ? { giftProductSku } : {}),
        ...(giftProductName !== undefined ? { giftProductName } : {}),
        ...(requiredQty !== undefined ? { requiredQty } : {}),
        ...(giftQty !== undefined ? { giftQty } : {}),
        ...(startDate ? { startDate } : { startDate: '' }),
        ...(endDate ? { endDate } : { endDate: '' }),
        ...(notes !== undefined ? { notes } : {}),
        updatedAt: new Date().toISOString(),
      };

      await ref.set(updated);
      promosCache.upsert(updated);
      res.json({ promo: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/promos/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const promoId = String(req.params.id);
    try {
      const ref = firestore.collection(COL_PROMOS).doc(promoId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'العرض غير موجود.' });
        return;
      }
      await ref.delete();
      promosCache.remove(promoId);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Price Discount Offers (%) ─────────────────────────────────────────
  app.post('/api/discount-offers', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const invoiceType: 'retail' | 'wholesale' =
      req.body?.invoiceType === 'wholesale' ? 'wholesale' : 'retail';
    const productSku = clampStr(req.body?.productSku, 40);
    const productName = clampStr(req.body?.productName, 120);
    const minQty = Math.max(1, clampNum(req.body?.minQty));
    const maxQty = Math.max(1, clampNum(req.body?.maxQty));
    const rawPercent = Number(req.body?.discountPercent);
    const discountPercent = Number.isFinite(rawPercent) ? Math.round(rawPercent * 100) / 100 : 0;
    const startDate = isValidIsoDate(req.body?.startDate) ? req.body.startDate.trim() : '';
    const endDate = isValidIsoDate(req.body?.endDate) ? req.body.endDate.trim() : '';
    const notes = clampStr(req.body?.notes, 250);
    const rawGov = clampStr(req.body?.governorate, 40);
    const governorate = !rawGov || rawGov === 'الكل' ? 'الكل' : normalizeGovernorate(rawGov) || 'الكل';
    const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : true;

    if (!productSku || !productName) {
      res.status(400).json({ error: 'يرجى تحديد كود المنتج واسم المنتج.' });
      return;
    }
    if (maxQty < minQty) {
      res.status(400).json({ error: 'الحد الأعلى للكمية (إلى) يجب أن يكون أكبر من أو يساوي (من).' });
      return;
    }
    if (discountPercent <= 0 || discountPercent > 100) {
      res.status(400).json({ error: 'نسبة التخفيض يجب أن تكون بين 0.1% و 100%.' });
      return;
    }
    if (!startDate || !endDate) {
      res.status(400).json({ error: 'يرجى تحديد تاريخ بداية ونهاية العرض.' });
      return;
    }
    if (endDate < startDate) {
      res.status(400).json({ error: 'تاريخ نهاية العرض يجب أن يكون مساوياً أو بعد تاريخ البداية.' });
      return;
    }

    try {
      const now = new Date().toISOString();
      const offer: StoredPriceDiscountOffer = {
        id: makeId('dsc'),
        invoiceType,
        productSku,
        productName,
        minQty,
        maxQty,
        discountPercent,
        startDate,
        endDate,
        notes,
        governorate,
        isActive,
        createdAt: now,
        updatedAt: now,
      };
      await firestore.collection(COL_DISCOUNT_OFFERS).doc(offer.id).set(offer);
      discountOffersCache.upsert(offer);
      res.status(201).json({ offer });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/discount-offers/bulk-dates', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const rawScope = req.body?.scope;
    const scope: 'all' | 'retail' | 'wholesale' =
      rawScope === 'retail' || rawScope === 'wholesale' ? rawScope : 'all';
    const startDate = isValidIsoDate(req.body?.startDate) ? req.body.startDate.trim() : '';
    const endDate = isValidIsoDate(req.body?.endDate) ? req.body.endDate.trim() : '';

    if (!startDate || !endDate) {
      res.status(400).json({ error: 'يرجى تحديد تاريخ البداية والنهاية لتطبيقه على العروض.' });
      return;
    }
    if (endDate < startDate) {
      res.status(400).json({ error: 'تاريخ نهاية العرض يجب أن يكون مساوياً أو بعد تاريخ البداية.' });
      return;
    }

    try {
      const snap = await firestore.collection(COL_DISCOUNT_OFFERS).get();
      const now = new Date().toISOString();
      const batch = firestore.batch();
      const updatedItems: StoredPriceDiscountOffer[] = [];

      for (const docSnap of snap.docs) {
        const data = docSnap.data() as StoredPriceDiscountOffer;
        if (scope !== 'all' && data.invoiceType !== scope) continue;
        const nextOffer: StoredPriceDiscountOffer = {
          ...data,
          startDate,
          endDate,
          updatedAt: now,
        };
        batch.update(docSnap.ref, { startDate, endDate, updatedAt: now });
        updatedItems.push(nextOffer);
      }

      if (updatedItems.length > 0) {
        await batch.commit();
        for (const item of updatedItems) {
          discountOffersCache.upsert(item);
        }
      }
      res.json({ ok: true, updatedCount: updatedItems.length });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/discount-offers/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const offerId = String(req.params.id);
    try {
      const ref = firestore.collection(COL_DISCOUNT_OFFERS).doc(offerId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'عرض التخفيض غير موجود.' });
        return;
      }
      const existing = snap.data() as StoredPriceDiscountOffer;

      const invoiceType: 'retail' | 'wholesale' =
        req.body?.invoiceType === 'retail' || req.body?.invoiceType === 'wholesale'
          ? req.body.invoiceType
          : existing.invoiceType;
      const productSku =
        req.body?.productSku !== undefined ? clampStr(req.body.productSku, 40) : existing.productSku;
      const productName =
        req.body?.productName !== undefined ? clampStr(req.body.productName, 120) : existing.productName;
      const minQty =
        req.body?.minQty !== undefined ? Math.max(1, clampNum(req.body.minQty)) : existing.minQty;
      const maxQty =
        req.body?.maxQty !== undefined ? Math.max(1, clampNum(req.body.maxQty)) : existing.maxQty;
      const discountPercent =
        req.body?.discountPercent !== undefined
          ? Number.isFinite(Number(req.body.discountPercent))
            ? Math.round(Number(req.body.discountPercent) * 100) / 100
            : 0
          : existing.discountPercent;
      const startDate =
        req.body?.startDate !== undefined
          ? isValidIsoDate(req.body.startDate)
            ? req.body.startDate.trim()
            : ''
          : existing.startDate;
      const endDate =
        req.body?.endDate !== undefined
          ? isValidIsoDate(req.body.endDate)
            ? req.body.endDate.trim()
            : ''
          : existing.endDate;
      const notes = req.body?.notes !== undefined ? clampStr(req.body.notes, 250) : existing.notes || '';
      const rawGov =
        req.body?.governorate !== undefined ? clampStr(req.body.governorate, 40) : existing.governorate;
      const governorate = !rawGov || rawGov === 'الكل' ? 'الكل' : normalizeGovernorate(rawGov) || 'الكل';
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : existing.isActive;

      if (!productSku || !productName) {
        res.status(400).json({ error: 'يرجى تحديد كود المنتج واسم المنتج.' });
        return;
      }
      if (maxQty < minQty) {
        res.status(400).json({ error: 'الحد الأعلى للكمية (إلى) يجب أن يكون أكبر من أو يساوي (من).' });
        return;
      }
      if (discountPercent <= 0 || discountPercent > 100) {
        res.status(400).json({ error: 'نسبة التخفيض يجب أن تكون بين 0.1% و 100%.' });
        return;
      }
      if (!startDate || !endDate || endDate < startDate) {
        res.status(400).json({ error: 'يرجى تحديد فترة عرض صالحة (تاريخ النهاية بعد البداية).' });
        return;
      }

      const updated: StoredPriceDiscountOffer = {
        ...existing,
        invoiceType,
        productSku,
        productName,
        minQty,
        maxQty,
        discountPercent,
        startDate,
        endDate,
        notes,
        governorate,
        isActive,
        updatedAt: new Date().toISOString(),
      };
      await ref.set(updated);
      discountOffersCache.upsert(updated);
      res.json({ offer: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/discount-offers/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const offerId = String(req.params.id);
    try {
      const ref = firestore.collection(COL_DISCOUNT_OFFERS).doc(offerId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'عرض التخفيض غير موجود.' });
        return;
      }
      await ref.delete();
      discountOffersCache.remove(offerId);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Customers ────────────────────────────────────────────────────────
  app.post('/api/customers', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const shopName = clampStr(req.body?.shopName || req.body?.name, 120);
    const name = clampStr(req.body?.name || req.body?.shopName, 120);
    if (!name || !shopName) {
      res.status(400).json({ error: 'اسم العميل واسم المحل مطلوبان.' });
      return;
    }

    const userGov = isScopedToGovernorate(req.user);
    const zone = userGov || normalizeGovernorate(req.body?.zone) || 'تكريت';

    try {
      const allUsers = await usersCache.getAll();
      const currentStoredUser = allUsers.find((u) => u.id === req.user?.userId);

      let repName = clampStr(req.body?.repName, 80);
      let repCode = clampStr(req.body?.repCode, 40);
      let repId = clampStr(req.body?.repId, 128);
      let supervisorId = '';

      if (req.user?.role === 'rep') {
        repId = req.user.userId;
        repName = currentStoredUser?.displayName || req.user.displayName;
        repCode = currentStoredUser?.repCode || '';
        supervisorId = currentStoredUser?.supervisorId || '';
      } else if (req.user?.role === 'supervisor') {
        supervisorId = req.user.userId;
      }

      const now = new Date().toISOString();
      const draftCustomer: StoredCustomer = {
        id: makeId('cst'),
        customerCode: clampStr(req.body?.customerCode, 40),
        name,
        shopName,
        phone: clampStr(req.body?.phone, 30),
        zone,
        addressNote: clampStr(req.body?.addressNote, 200),
        location: clampStr(req.body?.location, 300),
        routeDay: clampStr(req.body?.routeDay, 40),
        customerType: clampStr(req.body?.customerType, 30) || 'مفرد',
        repName,
        repCode,
        repId,
        supervisorId,
        creditLimit: clampNum(req.body?.creditLimit),
        balance: 0,
        totalPurchases: 0,
        createdAt: now,
        updatedAt: now,
      };

      const customer = resolveCustomerHierarchy(draftCustomer, allUsers);
      if (req.user?.role === 'supervisor' && customer.supervisorId !== req.user.userId) {
        res.status(403).json({ error: 'لا يمكنك تسجيل زبون لمندوب خارج فريق إشرافك.' });
        return;
      }

      await firestore.collection(COL_CUSTOMERS).doc(customer.id).set(customer);
      customersCache.upsert(customer);
      res.status(201).json({ customer });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post(
    '/api/customers/import-excel',
    requireAuth,
    requireCustomerImporter,
    async (req: AuthenticatedRequest, res: Response) => {
      const userGov = isScopedToGovernorate(req.user);
      const governorate = userGov || normalizeGovernorate(req.body?.governorate) || 'تكريت';
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];

      if (rawRows.length === 0 || rawRows.length > 5000) {
        res.status(400).json({ error: 'ملف Excel يجب أن يحتوي على زبون واحد على الأقل (حد أقصى 5000 زبون).' });
        return;
      }

      try {
        const [allCustomersList, allUsers] = await Promise.all([
          customersCache.getAll(),
          usersCache.getAll(),
        ]);

        const byCode = new Map<string, StoredCustomer>();
        const byNamePhone = new Map<string, StoredCustomer>();
        const byName = new Map<string, StoredCustomer>();
        const branchOldDocs: StoredCustomer[] = [];

        for (const item of allCustomersList) {
          if (normalizeGovernorate(item.zone) !== governorate) continue;
          branchOldDocs.push(item);
          if (item.customerCode) byCode.set(item.customerCode.trim().toLowerCase(), item);
          const shopKey = (item.shopName || item.name || '').trim().toLowerCase();
          const phoneKey = (item.phone || '').trim();
          if (shopKey && phoneKey) byNamePhone.set(`${shopKey}::${phoneKey}`, item);
          if (shopKey) byName.set(shopKey, item);
        }

        const now = new Date().toISOString();
        const writesMap = new Map<string, StoredCustomer>();
        const matchedOldIds = new Set<string>();
        let created = 0;
        let updated = 0;

        for (let i = 0; i < rawRows.length; i += 1) {
          const r = rawRows[i] || {};
          const shopName = clampStr(r.shopName || r.name, 120);
          if (!shopName) continue;

          const name = clampStr(r.name || shopName, 120);
          const customerCode = clampStr(r.customerCode, 40);
          const phone = clampStr(r.phone, 30);
          const addressNote = clampStr(r.addressNote, 200);
          const location = clampStr(r.location, 300);
          const routeDay = clampStr(r.routeDay, 40);
          const customerType = clampStr(r.customerType, 30) || 'مفرد';
          const repName = clampStr(r.repName, 80);
          const repCode = clampStr(r.repCode, 40);

          const codeKey = customerCode.toLowerCase();
          const shopKey = shopName.toLowerCase();
          const existing =
            (codeKey ? byCode.get(codeKey) : undefined) ||
            (phone ? byNamePhone.get(`${shopKey}::${phone}`) : undefined) ||
            byName.get(shopKey);

          if (existing) {
            const nextDraft: StoredCustomer = {
              ...existing,
              customerCode,
              name,
              shopName,
              phone,
              zone: governorate,
              addressNote,
              location,
              routeDay,
              customerType,
              repName,
              repCode,
              repId: '',
              supervisorId: '',
              sortOrder: i + 1,
              updatedAt: now,
            };
            const nextDoc = resolveCustomerHierarchy(nextDraft, allUsers);
            writesMap.set(existing.id, nextDoc);
            matchedOldIds.add(existing.id);
            if (nextDoc.customerCode) byCode.set(nextDoc.customerCode.trim().toLowerCase(), nextDoc);
            byName.set(shopKey, nextDoc);
            updated += 1;
          } else {
            const id = makeId('cst');
            const nextDraft: StoredCustomer = {
              id,
              customerCode,
              name,
              shopName,
              phone,
              zone: governorate,
              addressNote,
              location,
              routeDay,
              customerType,
              repName,
              repCode,
              repId: '',
              supervisorId: '',
              sortOrder: i + 1,
              creditLimit: 2000000,
              balance: 0,
              totalPurchases: 0,
              createdAt: now,
              updatedAt: now,
            };
            const nextDoc = resolveCustomerHierarchy(nextDraft, allUsers);
            writesMap.set(id, nextDoc);
            if (customerCode) byCode.set(codeKey, nextDoc);
            byName.set(shopKey, nextDoc);
            created += 1;
          }
        }

        if (writesMap.size === 0) {
          res.status(400).json({ error: 'لم يتم العثور على أي زبون صالح في الملف.' });
          return;
        }

        const deleteIds = branchOldDocs
          .filter((doc) => !matchedOldIds.has(doc.id))
          .map((doc) => doc.id);

        const ops: (
          | { type: 'set'; id: string; data: StoredCustomer }
          | { type: 'delete'; id: string }
        )[] = [
          ...Array.from(writesMap.values()).map((data) => ({
            type: 'set' as const,
            id: data.id,
            data,
          })),
          ...deleteIds.map((id) => ({ type: 'delete' as const, id })),
        ];

        const CHUNK = 450;
        for (let start = 0; start < ops.length; start += CHUNK) {
          const batch = firestore.batch();
          for (const op of ops.slice(start, start + CHUNK)) {
            const docRef = firestore.collection(COL_CUSTOMERS).doc(op.id);
            if (op.type === 'set') batch.set(docRef, op.data);
            else batch.delete(docRef);
          }
          await batch.commit();
        }
        customersCache.upsertMany(Array.from(writesMap.values()));
        customersCache.removeMany(deleteIds);

        res.status(201).json({ created, updated, deleted: deleteIds.length, governorate });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.put('/api/customers/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const custId = String(req.params.id);
    const userGov = isScopedToGovernorate(req.user);
    try {
      const [snap, allUsers] = await Promise.all([
        firestore.collection(COL_CUSTOMERS).doc(custId).get(),
        usersCache.getAll(),
      ]);
      if (!snap.exists) {
        res.status(404).json({ error: 'العميل غير موجود.' });
        return;
      }
      const ref = snap.ref;
      const cur = snap.data() as StoredCustomer;

      if (!canAccessCustomer(req.user, cur, allUsers)) {
        res.status(403).json({ error: 'ليس لديك صلاحية تعديل بيانات هذا الزبون.' });
        return;
      }

      const isRep = req.user?.role === 'rep';
      const nextDraft: StoredCustomer = {
        ...cur,
        customerCode:
          req.body?.customerCode !== undefined
            ? clampStr(req.body.customerCode, 40)
            : cur.customerCode ?? '',
        name: clampStr(req.body?.name, 120) || cur.name,
        shopName: clampStr(req.body?.shopName, 120) || cur.shopName,
        phone: clampStr(req.body?.phone, 30),
        zone: userGov || normalizeGovernorate(req.body?.zone) || cur.zone,
        addressNote: clampStr(req.body?.addressNote, 200),
        location:
          req.body?.location !== undefined
            ? clampStr(req.body.location, 300)
            : cur.location ?? '',
        routeDay:
          req.body?.routeDay !== undefined
            ? clampStr(req.body.routeDay, 40)
            : cur.routeDay ?? '',
        customerType:
          req.body?.customerType !== undefined
            ? clampStr(req.body.customerType, 30) || 'مفرد'
            : cur.customerType ?? 'مفرد',
        repName: isRep
          ? cur.repName ?? req.user?.displayName ?? ''
          : req.body?.repName !== undefined
          ? clampStr(req.body.repName, 80)
          : cur.repName ?? '',
        repCode: isRep
          ? cur.repCode ?? ''
          : req.body?.repCode !== undefined
          ? clampStr(req.body.repCode, 40)
          : cur.repCode ?? '',
        repId: isRep ? cur.repId ?? req.user?.userId ?? '' : '',
        supervisorId: req.user?.role === 'supervisor' ? req.user.userId : '',
        creditLimit: clampNum(req.body?.creditLimit),
        updatedAt: new Date().toISOString(),
      };
      const updated = resolveCustomerHierarchy(nextDraft, allUsers);
      if (req.user?.role === 'supervisor' && updated.supervisorId !== req.user.userId) {
        res.status(403).json({ error: 'لا يمكنك نقل الزبون إلى مندوب خارج فريق إشرافك.' });
        return;
      }

      await ref.set(updated);
      customersCache.upsert(updated);
      res.json({ customer: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/customers/:id', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const custId = String(req.params.id);
    const userGov = isScopedToGovernorate(req.user);
    try {
      const ref = firestore.collection(COL_CUSTOMERS).doc(custId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'العميل غير موجود.' });
        return;
      }
      const cur = snap.data() as StoredCustomer;
      if (userGov && normalizeGovernorate(cur.zone) !== userGov) {
        res.status(403).json({ error: 'لا يمكنك حذف عملاء محافظة أخرى.' });
        return;
      }
      await ref.delete();
      customersCache.remove(custId);
      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ─── Invoices (Atomic Firestore Transaction) ──────────────────────────
  app.post('/api/invoices', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0 || rawItems.length > 40) {
      res.status(400).json({ error: 'يجب أن تحتوي الفاتورة على مادة واحدة على الأقل (حد أقصى 40 مادة).' });
      return;
    }

    const customerId = clampStr(req.body?.customerId, 128) || 'walk_in';
    const rawTargetGov = clampStr(req.body?.targetGovernorate, 40);
    const rawTargetRepId = clampStr(req.body?.targetRepId, 128);
    const paymentMethod = VALID_PAYMENT_MODES.includes(req.body?.paymentMethod)
      ? (req.body.paymentMethod as 'cash' | 'credit' | 'partial')
      : 'cash';

    const userGov = isScopedToGovernorate(req.user);
    const isAdminCaller = req.user?.role === 'admin';

    if (rawTargetRepId && !isAdminCaller) {
      res.status(403).json({ error: 'فقط المدير العام يمكنه تحديد المندوب المستفيد للفاتورة.' });
      return;
    }

    try {
      await ensureGovernoratesLoaded();
      const [allUsers, seedCounters, cachedDebtsSnapshot] = await Promise.all([
        usersCache.getAll(),
        ensureCountersSeeded(),
        customerId !== 'walk_in' ? debtsCache.getAll() : Promise.resolve([] as StoredDebt[]),
      ]);

      let targetCreatorUser: StoredUser | null = null;
      if (rawTargetRepId) {
        targetCreatorUser =
          allUsers.find(
            (u) =>
              u.id === rawTargetRepId &&
              u.isActive !== false &&
              (u.role === 'rep' || u.role === 'supervisor')
          ) || null;
        if (!targetCreatorUser) {
          res.status(400).json({ error: 'المندوب المختار غير موجود أو غير نشط.' });
          return;
        }
      }

      const txResult = await firestore.runTransaction(async (tx) => {
        const now = new Date().toISOString();
        const items: InvoiceLineItem[] = [];

        const normalizedRawItems = (rawItems as Record<string, unknown>[]).map((raw) => {
          const productId = clampStr(raw?.productId, 128);
          if (!productId) {
            throw new Error('VALIDATION:أحد الأصناف المختارة غير صالح.');
          }
          return {
            raw,
            productId,
            qty: Math.max(1, clampNum(raw?.qty)),
          };
        });

        const uniqueProductIds: string[] = Array.from(
          new Set<string>(normalizedRawItems.map((entry) => entry.productId))
        );
        const productRefsMap = new Map<string, FirebaseFirestore.DocumentReference>();
        for (const pid of uniqueProductIds) {
          productRefsMap.set(pid, firestore.collection(COL_PRODUCTS).doc(pid));
        }

        const custRef =
          customerId !== 'walk_in' ? firestore.collection(COL_CUSTOMERS).doc(customerId) : null;
        const countersRef = firestore.collection(COL_SETTINGS).doc('counters');

        // Batch all independent reads (customer, all unique products, counters) in one round-trip
        const refsToBatch: FirebaseFirestore.DocumentReference[] = [
          countersRef,
          ...(custRef ? [custRef] : []),
          ...Array.from(productRefsMap.values()),
        ];

        const [batchedSnaps, custIdDebtsSnap] = await Promise.all([
          tx.getAll(...refsToBatch),
          custRef
            ? tx.get(firestore.collection(COL_DEBTS).where('customerId', '==', customerId))
            : Promise.resolve(null),
        ]);

        let snapCursor = 0;
        const countersSnap = batchedSnaps[snapCursor++];
        const custSnap = custRef ? batchedSnaps[snapCursor++] : null;

        let customer: StoredCustomer | null = null;
        if (custSnap && custSnap.exists) {
          customer = custSnap.data() as StoredCustomer;
          if (!canAccessCustomer(req.user, customer, allUsers)) {
            throw new Error('VALIDATION:ليس لديك صلاحية إصدار فاتورة لهذا الزبون.');
          }
        }

        const requestedAdminGov = isAdminCaller && rawTargetGov ? normalizeGovernorate(rawTargetGov) : '';
        if (customer && requestedAdminGov && normalizeGovernorate(customer.zone) !== requestedAdminGov) {
          throw new Error(
            `VALIDATION:الزبون المختار يتبع لفرع ${customer.zone} ولا يطابق المحافظة المختارة (${requestedAdminGov}).`
          );
        }

        const targetRepGov = targetCreatorUser
          ? normalizeGovernorate(targetCreatorUser.assignedZone)
          : '';

        const invoiceBranchGov = customer
          ? normalizeGovernorate(customer.zone)
          : userGov ||
            requestedAdminGov ||
            normalizeGovernorate(req.body?.walkInZone) ||
            targetRepGov ||
            'تكريت';

        if (targetCreatorUser && targetRepGov && invoiceBranchGov && targetRepGov !== invoiceBranchGov) {
          throw new Error(
            `VALIDATION:المندوب "${targetCreatorUser.displayName}" يتبع لمحافظة ${targetRepGov}، ولا يمكن ربطه بفاتورة تابعة لمحافظة ${invoiceBranchGov}.`
          );
        }

        const productStateMap = new Map<
          string,
          { ref: FirebaseFirestore.DocumentReference; prod: StoredProduct; dirty: boolean }
        >();
        for (const pid of uniqueProductIds) {
          const pSnap = batchedSnaps[snapCursor++];
          const pRef = productRefsMap.get(pid)!;
          if (!pSnap || !pSnap.exists) {
            throw new Error('VALIDATION:أحد الأصناف المختارة غير موجود في المخزون.');
          }
          productStateMap.set(pid, {
            ref: pRef,
            prod: pSnap.data() as StoredProduct,
            dirty: false,
          });
        }

        for (const { raw, productId, qty } of normalizedRawItems) {
          const state = productStateMap.get(productId)!;
          const prod = state.prod;
          const prodGov = normalizeGovernorate(prod.governorate);
          if (userGov && prodGov && prodGov !== userGov) {
            throw new Error('VALIDATION:لا يمكن بيع مادة لا تتبع لمحافظة حسابك.');
          }
          if (invoiceBranchGov && prodGov && prodGov !== invoiceBranchGov) {
            throw new Error(`VALIDATION:المادة "${prod.name}" تتبع لمخزن ${prod.governorate || 'آخر'}، ولا يمكن بيعها في فاتورة تابعة لفرع ${invoiceBranchGov}.`);
          }
          if (prod.stock < qty) {
            throw new Error(`VALIDATION:الكمية المتوفرة من "${prod.name}" هي ${prod.stock} فقط.`);
          }
          const unitPrice = raw?.unitPrice !== undefined ? clampNum(raw.unitPrice) : prod.salePrice;
          items.push({
            productId: prod.id,
            productName: prod.name,
            unit: prod.unit,
            qty,
            unitPrice,
            lineTotal: qty * unitPrice,
            ...(raw?.cartons !== undefined ? { cartons: clampNum(raw.cartons) } : {}),
            ...(raw?.pieces !== undefined ? { pieces: clampNum(raw.pieces) } : {}),
            ...(raw?.unitsPerCarton !== undefined
              ? { unitsPerCarton: clampNum(raw.unitsPerCarton) }
              : prod.unitsPerCarton !== undefined
              ? { unitsPerCarton: prod.unitsPerCarton }
              : {}),
            ...(raw?.pieceWeight
              ? { pieceWeight: clampStr(raw.pieceWeight, 40) }
              : prod.pieceWeight
              ? { pieceWeight: prod.pieceWeight }
              : {}),
            ...(raw?.category
              ? { category: clampStr(raw.category, 60) }
              : prod.category
              ? { category: prod.category }
              : {}),
            ...(raw?.sku ? { sku: clampStr(raw.sku, 40) } : prod.sku ? { sku: prod.sku } : {}),
          });
          const nextStock = Math.max(0, prod.stock - qty);
          state.prod = { ...prod, stock: nextStock, updatedAt: now };
          state.dirty = true;
        }

        const productUpdates = Array.from(productStateMap.values())
          .filter((entry) => entry.dirty)
          .map((entry) => ({ ref: entry.ref, updatedProd: entry.prod }));

        if ((paymentMethod === 'credit' || paymentMethod === 'partial') && !customer) {
          throw new Error('VALIDATION:البيع الآجل أو الجزئي يتطلب اختيار عميل مسجل.');
        }

        const custCodeDebtsSnap =
          customer && customer.customerCode
            ? await tx.get(
                firestore.collection(COL_DEBTS).where('customerCode', '==', customer.customerCode)
              )
            : null;

        if (customer) {
          const mergedDebtsMap = new Map<string, StoredDebt>();
          for (const d of cachedDebtsSnapshot) {
            mergedDebtsMap.set(d.id, d);
          }
          if (custIdDebtsSnap) {
            for (const doc of custIdDebtsSnap.docs) {
              mergedDebtsMap.set(doc.id, doc.data() as StoredDebt);
            }
          }
          if (custCodeDebtsSnap) {
            for (const doc of custCodeDebtsSnap.docs) {
              mergedDebtsMap.set(doc.id, doc.data() as StoredDebt);
            }
          }
          const remainingDebt = getCustomerRemainingDebtServer(
            customer,
            Array.from(mergedDebtsMap.values())
          );
          if (remainingDebt > 0) {
            throw new Error(
              `VALIDATION:لا يمكن إنشاء فاتورة للزبون "${customer.shopName}" لوجود دين متبقي بقيمة ${remainingDebt.toLocaleString('en-US')} د.ع لحين سداد الدين الخاص به.`
            );
          }
        }

        const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
        const discount = Math.min(subtotal, clampNum(req.body?.discount));
        const totalAmount = Math.max(0, subtotal - discount);
        const paidAmount =
          paymentMethod === 'cash'
            ? totalAmount
            : paymentMethod === 'credit'
            ? 0
            : Math.min(totalAmount, clampNum(req.body?.paidAmount));
        const remainingAmount = Math.max(0, totalAmount - paidAmount);
        const status = remainingAmount === 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'credit';

        const currentCounterData = countersSnap.exists
          ? (countersSnap.data() as { invoiceSeq?: number; paymentSeq?: number })
          : seedCounters || { invoiceSeq: 1000, paymentSeq: 2000 };
        const nextInvSeq = (clampNum(currentCounterData.invoiceSeq) || 1000) + 1;
        const basePaySeq = clampNum(currentCounterData.paymentSeq) || 2000;
        const nextPaySeq = paidAmount > 0 ? basePaySeq + 1 : basePaySeq;

        const invoiceNumber = `YSR-${nextInvSeq}`;
        const customerName = customer
          ? !customer.name?.trim() ||
            customer.name.trim().toLowerCase() === customer.shopName.trim().toLowerCase()
            ? customer.shopName.trim()
            : `${customer.shopName.trim()} (${customer.name.trim()})`
          : clampStr(req.body?.walkInName, 120) || 'زبون نقدي مباشر';
        const zone = invoiceBranchGov || 'تكريت';

        const effectiveCreatorId = targetCreatorUser
          ? targetCreatorUser.id
          : req.user?.userId || '';
        const effectiveCreatorName = targetCreatorUser
          ? targetCreatorUser.displayName
          : req.user?.displayName || 'المندوب';

        const invoice: StoredInvoice = {
          id: makeId('inv'),
          invoiceNumber,
          customerId: customer ? customer.id : 'walk_in',
          customerName,
          zone,
          items,
          subtotal,
          discount,
          totalAmount,
          paidAmount,
          remainingAmount,
          paymentMethod,
          status,
          notes: clampStr(req.body?.notes, 300),
          createdByUserId: effectiveCreatorId,
          createdByName: effectiveCreatorName,
          createdAt: now,
          updatedAt: now,
        };

        tx.set(countersRef, {
          invoiceSeq: nextInvSeq,
          paymentSeq: nextPaySeq,
          updatedAt: now,
        });
        tx.set(firestore.collection(COL_INVOICES).doc(invoice.id), invoice);

        for (const upd of productUpdates) {
          tx.update(upd.ref, { stock: upd.updatedProd.stock, updatedAt: now });
        }

        let updatedCustomer: StoredCustomer | null = null;
        if (custRef && customer) {
          updatedCustomer = {
            ...customer,
            balance: clampNum(customer.balance + remainingAmount),
            totalPurchases: clampNum(customer.totalPurchases + totalAmount),
            updatedAt: now,
          };
          tx.update(custRef, {
            balance: updatedCustomer.balance,
            totalPurchases: updatedCustomer.totalPurchases,
            updatedAt: now,
          });
        }

        let createdPayment: StoredPayment | null = null;
        if (paidAmount > 0) {
          createdPayment = {
            id: makeId('pay'),
            receiptNumber: `RC-${nextPaySeq}`,
            customerId: invoice.customerId,
            customerName: invoice.customerName,
            invoiceId: invoice.id,
            amount: paidAmount,
            method: 'نقدي',
            notes: `دفعة عن فاتورة رقم ${invoiceNumber}`,
            createdByName: effectiveCreatorName,
            createdAt: now,
            updatedAt: now,
          };
          tx.set(firestore.collection(COL_PAYMENTS).doc(createdPayment.id), createdPayment);
        }

        let createdDebt: StoredDebt | null = null;
        if (remainingAmount > 0 && customer) {
          const invDate = now.slice(0, 10);
          const dueObj = new Date(Date.now() + 10 * 86400 * 1000);
          const dueDate = dueObj.toISOString().slice(0, 10);
          createdDebt = {
            id: makeId('dbt'),
            governorate: zone,
            repId: effectiveCreatorId,
            repName: effectiveCreatorName,
            supervisorId:
              targetCreatorUser?.role === 'supervisor'
                ? targetCreatorUser.id
                : targetCreatorUser?.supervisorId || customer.supervisorId || '',
            customerId: customer.id,
            customerCode: customer.customerCode || '',
            customerName: customer.shopName || customer.name,
            customerPhone: customer.phone || '',
            amount: remainingAmount,
            originalAmount: remainingAmount,
            paidAmount: 0,
            invoiceDate: invDate,
            dueDate,
            status: 'open',
            notes: `فاتورة رقم ${invoiceNumber}`,
            source: 'invoice',
            invoiceId: invoice.id,
            createdAt: now,
            updatedAt: now,
          };
          tx.set(firestore.collection(COL_DEBTS).doc(createdDebt.id), createdDebt);
        }

        return {
          invoice,
          payment: createdPayment,
          debt: createdDebt,
          updatedProducts: productUpdates.map((u) => u.updatedProd),
          updatedCustomer,
        };
      });

      countersInitialized = true;
      invoicesCache.upsert(txResult.invoice);
      productsCache.upsertMany(txResult.updatedProducts);
      if (txResult.updatedCustomer) customersCache.upsert(txResult.updatedCustomer);
      if (txResult.payment) paymentsCache.upsert(txResult.payment);
      if (txResult.debt) debtsCache.upsert(txResult.debt);

      res.status(201).json({ invoice: txResult.invoice });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('VALIDATION:')) {
        res.status(400).json({ error: msg.replace('VALIDATION:', '') });
        return;
      }
      handleRouteError(res, err);
    }
  });

  app.post('/api/invoices/:id/cancel', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const invoiceId = String(req.params.id);
    const isAdminCaller = req.user?.role === 'admin';
    const userGov = isScopedToGovernorate(req.user);
    try {
      const cancelResult = await firestore.runTransaction(async (tx) => {
        const invRef = firestore.collection(COL_INVOICES).doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) {
          throw new Error('NOT_FOUND:الفاتورة غير موجودة.');
        }
        const inv = invSnap.data() as StoredInvoice;
        if (!isAdminCaller && (!userGov || normalizeGovernorate(inv.zone) !== userGov)) {
          throw new Error('FORBIDDEN:لا يمكنك إلغاء فاتورة محافظة أخرى.');
        }
        if (inv.status === 'cancelled') {
          throw new Error('VALIDATION:الفاتورة ملغاة مسبقاً.');
        }

        const now = new Date().toISOString();
        const restoreQtyByProduct = new Map<string, number>();
        for (const item of inv.items) {
          if (!item.productId) continue;
          restoreQtyByProduct.set(
            item.productId,
            (restoreQtyByProduct.get(item.productId) || 0) + clampNum(item.qty)
          );
        }

        const productEntries = Array.from(restoreQtyByProduct.entries()).map(([pid, restoreQty]) => ({
          pid,
          restoreQty,
          ref: firestore.collection(COL_PRODUCTS).doc(pid),
        }));
        const custRef =
          inv.customerId !== 'walk_in' ? firestore.collection(COL_CUSTOMERS).doc(inv.customerId) : null;

        const batchRefs: FirebaseFirestore.DocumentReference[] = [
          ...productEntries.map((e) => e.ref),
          ...(custRef ? [custRef] : []),
        ];
        const batchSnaps = batchRefs.length > 0 ? await tx.getAll(...batchRefs) : [];

        const productRestores: { ref: FirebaseFirestore.DocumentReference; updatedProd: StoredProduct }[] = [];
        for (let idx = 0; idx < productEntries.length; idx++) {
          const pSnap = batchSnaps[idx];
          if (pSnap && pSnap.exists) {
            const prod = pSnap.data() as StoredProduct;
            productRestores.push({
              ref: productEntries[idx].ref,
              updatedProd: {
                ...prod,
                stock: prod.stock + productEntries[idx].restoreQty,
                updatedAt: now,
              },
            });
          }
        }

        let cust: StoredCustomer | null = null;
        if (custRef) {
          const cSnap = batchSnaps[productEntries.length];
          if (cSnap && cSnap.exists) {
            cust = cSnap.data() as StoredCustomer;
          }
        }

        const updated: StoredInvoice = {
          ...inv,
          status: 'cancelled',
          remainingAmount: 0,
          notes: inv.notes ? `${inv.notes} (ملغاة)` : 'تم إلغاء الفاتورة واسترجاع المخزون',
          updatedAt: now,
        };
        tx.set(invRef, updated);

        for (const r of productRestores) {
          tx.update(r.ref, { stock: r.updatedProd.stock, updatedAt: now });
        }

        let updatedCustomer: StoredCustomer | null = null;
        if (custRef && cust) {
          updatedCustomer = {
            ...cust,
            balance: Math.max(0, cust.balance - inv.remainingAmount),
            totalPurchases: Math.max(0, cust.totalPurchases - inv.totalAmount),
            updatedAt: now,
          };
          tx.update(custRef, {
            balance: updatedCustomer.balance,
            totalPurchases: updatedCustomer.totalPurchases,
            updatedAt: now,
          });
        }

        return {
          invoice: updated,
          restoredProducts: productRestores.map((r) => r.updatedProd),
          updatedCustomer,
        };
      });

      const [linkedDebtsSnap, linkedPaymentsSnap] = await Promise.all([
        firestore.collection(COL_DEBTS).where('invoiceId', '==', invoiceId).get(),
        firestore.collection(COL_PAYMENTS).where('invoiceId', '==', invoiceId).get(),
      ]);
      const updatedDebts: StoredDebt[] = [];
      const deletedPaymentIds: string[] = [];
      if (!linkedDebtsSnap.empty || !linkedPaymentsSnap.empty) {
        const nowIso = new Date().toISOString();
        const batch = firestore.batch();
        for (const dDoc of linkedDebtsSnap.docs) {
          const dData = dDoc.data() as StoredDebt;
          const nextDebt: StoredDebt = {
            ...dData,
            amount: 0,
            status: 'paid',
            notes: 'ملغاة مع الفاتورة',
            updatedAt: nowIso,
          };
          updatedDebts.push(nextDebt);
          batch.update(dDoc.ref, {
            amount: 0,
            status: 'paid',
            notes: 'ملغاة مع الفاتورة',
            updatedAt: nowIso,
          });
        }
        for (const pDoc of linkedPaymentsSnap.docs) {
          deletedPaymentIds.push(pDoc.id);
          batch.delete(pDoc.ref);
        }
        await batch.commit();
      }

      invoicesCache.upsert(cancelResult.invoice);
      productsCache.upsertMany(cancelResult.restoredProducts);
      if (cancelResult.updatedCustomer) customersCache.upsert(cancelResult.updatedCustomer);
      debtsCache.upsertMany(updatedDebts);
      paymentsCache.removeMany(deletedPaymentIds);

      res.json({ invoice: cancelResult.invoice });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: msg.replace('NOT_FOUND:', '') });
        return;
      }
      if (msg.startsWith('FORBIDDEN:')) {
        res.status(403).json({ error: msg.replace('FORBIDDEN:', '') });
        return;
      }
      if (msg.startsWith('VALIDATION:')) {
        res.status(400).json({ error: msg.replace('VALIDATION:', '') });
        return;
      }
      handleRouteError(res, err);
    }
  });

  app.delete('/api/invoices/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const invoiceId = String(req.params.id);
    const isAdminCaller = req.user?.role === 'admin';
    const userGov = isScopedToGovernorate(req.user);
    try {
      const deleteResult = await firestore.runTransaction(async (tx) => {
        const invRef = firestore.collection(COL_INVOICES).doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) {
          throw new Error('NOT_FOUND:الفاتورة غير موجودة.');
        }
        const inv = invSnap.data() as StoredInvoice;
        if (!isAdminCaller && (!userGov || normalizeGovernorate(inv.zone) !== userGov)) {
          throw new Error('FORBIDDEN:لا يمكنك حذف فاتورة محافظة أخرى.');
        }

        const now = new Date().toISOString();
        const restoredProducts: StoredProduct[] = [];
        let updatedCustomer: StoredCustomer | null = null;
        if (inv.status !== 'cancelled') {
          const restoreQtyByProduct = new Map<string, number>();
          for (const item of inv.items) {
            if (!item.productId) continue;
            restoreQtyByProduct.set(
              item.productId,
              (restoreQtyByProduct.get(item.productId) || 0) + clampNum(item.qty)
            );
          }
          const productEntries = Array.from(restoreQtyByProduct.entries()).map(([pid, restoreQty]) => ({
            pid,
            restoreQty,
            ref: firestore.collection(COL_PRODUCTS).doc(pid),
          }));
          const custRef =
            inv.customerId !== 'walk_in' ? firestore.collection(COL_CUSTOMERS).doc(inv.customerId) : null;

          const batchRefs: FirebaseFirestore.DocumentReference[] = [
            ...productEntries.map((e) => e.ref),
            ...(custRef ? [custRef] : []),
          ];
          const batchSnaps = batchRefs.length > 0 ? await tx.getAll(...batchRefs) : [];

          const productRestores: { ref: FirebaseFirestore.DocumentReference; updatedProd: StoredProduct }[] = [];
          for (let idx = 0; idx < productEntries.length; idx++) {
            const pSnap = batchSnaps[idx];
            if (pSnap && pSnap.exists) {
              const prod = pSnap.data() as StoredProduct;
              productRestores.push({
                ref: productEntries[idx].ref,
                updatedProd: {
                  ...prod,
                  stock: prod.stock + productEntries[idx].restoreQty,
                  updatedAt: now,
                },
              });
            }
          }

          let cust: StoredCustomer | null = null;
          if (custRef) {
            const cSnap = batchSnaps[productEntries.length];
            if (cSnap && cSnap.exists) {
              cust = cSnap.data() as StoredCustomer;
            }
          }

          for (const r of productRestores) {
            tx.update(r.ref, { stock: r.updatedProd.stock, updatedAt: now });
            restoredProducts.push(r.updatedProd);
          }

          if (custRef && cust) {
            updatedCustomer = {
              ...cust,
              balance: Math.max(0, cust.balance - inv.remainingAmount),
              totalPurchases: Math.max(0, cust.totalPurchases - inv.totalAmount),
              updatedAt: now,
            };
            tx.update(custRef, {
              balance: updatedCustomer.balance,
              totalPurchases: updatedCustomer.totalPurchases,
              updatedAt: now,
            });
          }
        }

        tx.delete(invRef);
        return { restoredProducts, updatedCustomer };
      });

      const [linkedDebtsSnap, linkedPaymentsSnap] = await Promise.all([
        firestore.collection(COL_DEBTS).where('invoiceId', '==', invoiceId).get(),
        firestore.collection(COL_PAYMENTS).where('invoiceId', '==', invoiceId).get(),
      ]);
      const refsToDelete = [...linkedDebtsSnap.docs, ...linkedPaymentsSnap.docs];
      for (let i = 0; i < refsToDelete.length; i += 400) {
        const batch = firestore.batch();
        for (const docSnap of refsToDelete.slice(i, i + 400)) {
          batch.delete(docSnap.ref);
        }
        await batch.commit();
      }

      invoicesCache.remove(invoiceId);
      productsCache.upsertMany(deleteResult.restoredProducts);
      if (deleteResult.updatedCustomer) customersCache.upsert(deleteResult.updatedCustomer);
      debtsCache.removeMany(linkedDebtsSnap.docs.map((d) => d.id));
      paymentsCache.removeMany(linkedPaymentsSnap.docs.map((d) => d.id));

      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: msg.replace('NOT_FOUND:', '') });
        return;
      }
      if (msg.startsWith('FORBIDDEN:')) {
        res.status(403).json({ error: msg.replace('FORBIDDEN:', '') });
        return;
      }
      handleRouteError(res, err);
    }
  });

  // ─── Payments / Cash Receipts (Admin-Only Settlement) ─────────────────
  app.post('/api/payments', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const customerId = clampStr(req.body?.customerId, 128);
    const amount = clampNum(req.body?.amount);
    if (amount <= 0) {
      res.status(400).json({ error: 'يرجى إدخال مبلغ صحيح أكبر من صفر.' });
      return;
    }

    const method = VALID_RECEIPT_METHODS.includes(req.body?.method) ? req.body.method : 'نقدي';
    const invoiceId = clampStr(req.body?.invoiceId, 128);

    try {
      const [allUsers, seedCounters] = await Promise.all([
        usersCache.getAll(),
        ensureCountersSeeded(),
      ]);

      const txResult = await firestore.runTransaction(async (tx) => {
        const custRef = firestore.collection(COL_CUSTOMERS).doc(customerId);
        const countersRef = firestore.collection(COL_SETTINGS).doc('counters');
        const invRef = invoiceId ? firestore.collection(COL_INVOICES).doc(invoiceId) : null;

        const batchSnaps = await tx.getAll(
          custRef,
          countersRef,
          ...(invRef ? [invRef] : [])
        );
        const custSnap = batchSnaps[0];
        const countersSnap = batchSnaps[1];
        const invSnap = invRef ? batchSnaps[2] : null;

        if (!custSnap.exists) {
          throw new Error('NOT_FOUND:العميل غير موجود.');
        }
        const cust = custSnap.data() as StoredCustomer;
        if (!canAccessCustomer(req.user, cust, allUsers)) {
          throw new Error('FORBIDDEN:ليس لديك صلاحية تسجيل قبض لهذا الزبون.');
        }

        const inv: StoredInvoice | null =
          invSnap && invSnap.exists ? (invSnap.data() as StoredInvoice) : null;

        const counterData = countersSnap.exists
          ? (countersSnap.data() as { invoiceSeq?: number; paymentSeq?: number })
          : seedCounters || { invoiceSeq: 1000, paymentSeq: 2000 };
        const nextPaySeq = (clampNum(counterData.paymentSeq) || 2000) + 1;
        const now = new Date().toISOString();

        const payment: StoredPayment = {
          id: makeId('pay'),
          receiptNumber: `RC-${nextPaySeq}`,
          customerId,
          customerName:
            !cust.name?.trim() ||
            cust.name.trim().toLowerCase() === cust.shopName.trim().toLowerCase()
              ? cust.shopName.trim()
              : `${cust.shopName.trim()} (${cust.name.trim()})`,
          invoiceId,
          amount,
          method,
          notes: clampStr(req.body?.notes, 250),
          createdByName: req.user?.displayName || 'الإدارة',
          createdAt: now,
          updatedAt: now,
        };

        tx.set(countersRef, {
          invoiceSeq: clampNum(counterData.invoiceSeq) || 1000,
          paymentSeq: nextPaySeq,
          updatedAt: now,
        });
        tx.set(firestore.collection(COL_PAYMENTS).doc(payment.id), payment);

        const updatedCustomer: StoredCustomer = {
          ...cust,
          balance: Math.max(0, cust.balance - amount),
          updatedAt: now,
        };
        tx.update(custRef, {
          balance: updatedCustomer.balance,
          updatedAt: now,
        });

        let updatedInvoice: StoredInvoice | null = null;
        if (invRef && inv && inv.status !== 'cancelled') {
          const applied = Math.min(inv.remainingAmount, amount);
          const nextPaid = inv.paidAmount + applied;
          const nextRemaining = Math.max(0, inv.totalAmount - nextPaid);
          updatedInvoice = {
            ...inv,
            paidAmount: nextPaid,
            remainingAmount: nextRemaining,
            status: nextRemaining === 0 ? 'paid' : 'partial',
            updatedAt: now,
          };
          tx.update(invRef, {
            paidAmount: nextPaid,
            remainingAmount: nextRemaining,
            status: updatedInvoice.status,
            updatedAt: now,
          });
        }

        return { payment, updatedCustomer, updatedInvoice };
      });

      countersInitialized = true;
      paymentsCache.upsert(txResult.payment);
      customersCache.upsert(txResult.updatedCustomer);
      if (txResult.updatedInvoice) invoicesCache.upsert(txResult.updatedInvoice);

      res.status(201).json({ payment: txResult.payment });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: msg.replace('NOT_FOUND:', '') });
        return;
      }
      if (msg.startsWith('FORBIDDEN:')) {
        res.status(403).json({ error: msg.replace('FORBIDDEN:', '') });
        return;
      }
      handleRouteError(res, err);
    }
  });

  // ─── Debts Management & Governorate-Scoped Excel Import ───────────────
  app.post(
    '/api/debts/import-excel',
    requireAuth,
    requireCustomerImporter,
    async (req: AuthenticatedRequest, res: Response) => {
      await ensureGovernoratesLoaded();
      const isAdminCaller = req.user?.role === 'admin';
      const userGov = isScopedToGovernorate(req.user);
      const requestedGov = normalizeGovernorate(req.body?.governorate);

      if (!isAdminCaller) {
        if (!userGov) {
          res.status(403).json({ error: 'حسابك غير مرتبط بمحافظة صالحة لاستيراد الديون.' });
          return;
        }
        if (requestedGov && requestedGov !== userGov) {
          res.status(403).json({ error: 'لا يمكنك رفع ديون لمحافظة أخرى غير محافظتك.' });
          return;
        }
      }

      const governorate = isAdminCaller ? requestedGov : userGov;
      if (!governorate) {
        res.status(400).json({ error: 'يرجى تحديد محافظة صالحة لرفع ملف الديون.' });
        return;
      }

      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0 || rawRows.length > 5000) {
        res
          .status(400)
          .json({ error: 'ملف Excel يجب أن يحتوي على دين واحد على الأقل (حد أقصى 5000 صف).' });
        return;
      }

      const targetRepId = clampStr(req.body?.targetRepId, 128);
      const replaceMode: 'matching_reps' | 'governorate' | 'append' =
        req.body?.replaceMode === 'governorate' || req.body?.replaceMode === 'append'
          ? req.body.replaceMode
          : 'matching_reps';

      try {
        const [allDebtsList, allUsers, allCustomersList] = await Promise.all([
          debtsCache.getAll(),
          usersCache.getAll(),
          customersCache.getAll(),
        ]);

        const branchReps = allUsers.filter(
          (u) => u.role === 'rep' && normalizeGovernorate(u.assignedZone) === governorate
        );
        const otherGovReps = allUsers.filter(
          (u) => {
            if (u.role !== 'rep') return false;
            const uGov = normalizeGovernorate(u.assignedZone);
            return Boolean(uGov) && uGov !== governorate;
          }
        );
        const allCustomers = allCustomersList.map((d) =>
          resolveCustomerHierarchy(d, allUsers)
        );
        const branchCustomers = allCustomers.filter(
          (c) => normalizeGovernorate(c.zone) === governorate
        );
        const otherGovCustomers = allCustomers.filter((c) => {
          const cGov = normalizeGovernorate(c.zone);
          return Boolean(cGov) && cGov !== governorate;
        });

        let forcedRep: StoredUser | undefined;
        if (targetRepId) {
          forcedRep = allUsers.find((u) => u.id === targetRepId && u.role === 'rep');
          if (!forcedRep) {
            res.status(404).json({ error: 'المندوب المحدد غير موجود.' });
            return;
          }
          if (normalizeGovernorate(forcedRep.assignedZone) !== governorate) {
            res.status(400).json({
              error: `لا يمكن رفع ديون المندوب "${forcedRep.displayName}" لمحافظة "${governorate}" لأنه تابع لمحافظة "${forcedRep.assignedZone}".`,
            });
            return;
          }
        }

        const now = new Date().toISOString();
        const todayDate = now.slice(0, 10);
        const createdDocs: StoredDebt[] = [];
        const touchedRepIds = new Set<string>();
        const touchedRepNames = new Set<string>();
        const touchedRepCodes = new Set<string>();
        let skippedCrossGov = 0;

        for (const r of rawRows) {
          if (!r || typeof r !== 'object') continue;
          const rowGovRaw = clampStr(r.governorate, 60);
          if (rowGovRaw) {
            const rowGov = normalizeGovernorate(rowGovRaw);
            if (!rowGov || rowGov !== governorate) {
              skippedCrossGov += 1;
              continue;
            }
          }

          const customerName = clampStr(r.customerName, 120);
          const amount = clampNum(r.amount);
          if (!customerName || amount <= 0) continue;

          const repNameRaw = clampStr(r.repName, 80);
          const repCodeRaw = clampStr(r.repCode, 40);
          const customerCode = clampStr(r.customerCode, 40);
          const customerPhone = clampStr(r.customerPhone, 30);
          const invoiceDate = normalizeIsoDateOnly(r.invoiceDate, todayDate);
          const dueDate = normalizeIsoDateOnly(r.dueDate, invoiceDate);
          const notes = clampStr(r.notes, 300);

          let matchedRep = forcedRep;
          if (!matchedRep && repCodeRaw) {
            const codeKey = normalizeMatchText(repCodeRaw);
            const trimmedCodeKey = codeKey.replace(/^0+/, '');
            matchedRep = branchReps.find((u) => {
              const uCode = u.repCode ? normalizeMatchText(u.repCode) : '';
              const uUser = normalizeMatchText(u.username);
              return (
                uCode === codeKey ||
                uUser === codeKey ||
                (trimmedCodeKey.length > 0 && uCode.replace(/^0+/, '') === trimmedCodeKey)
              );
            });
            if (!matchedRep) {
              const belongsToOtherGovRep = otherGovReps.some((u) => {
                const uCode = u.repCode ? normalizeMatchText(u.repCode) : '';
                const uUser = normalizeMatchText(u.username);
                return (
                  uCode === codeKey ||
                  uUser === codeKey ||
                  (trimmedCodeKey.length > 0 && uCode.replace(/^0+/, '') === trimmedCodeKey)
                );
              });
              if (belongsToOtherGovRep) {
                skippedCrossGov += 1;
                continue;
              }
            }
          }
          if (!matchedRep && repNameRaw) {
            const nameKey = normalizeMatchText(repNameRaw);
            matchedRep = branchReps.find((u) => normalizeMatchText(u.displayName) === nameKey);
          }

          if (!matchedRep && !repCodeRaw && customerCode) {
            const cKey = normalizeMatchText(customerCode);
            const cTrim = cKey.replace(/^0+/, '');
            const inBranch = branchCustomers.some((c) => {
              const cc = c.customerCode ? normalizeMatchText(c.customerCode) : '';
              return cc === cKey || (cTrim.length > 0 && cc.replace(/^0+/, '') === cTrim);
            });
            if (!inBranch) {
              const inOtherGov = otherGovCustomers.some((c) => {
                const cc = c.customerCode ? normalizeMatchText(c.customerCode) : '';
                return cc === cKey || (cTrim.length > 0 && cc.replace(/^0+/, '') === cTrim);
              });
              if (inOtherGov) {
                skippedCrossGov += 1;
                continue;
              }
            }
          }

          const draftDebt: StoredDebt = {
            id: makeId('dbt'),
            governorate,
            repId: matchedRep ? matchedRep.id : '',
            repName: matchedRep ? matchedRep.displayName : repNameRaw,
            repCode: matchedRep?.repCode || repCodeRaw || '',
            supervisorId: matchedRep ? matchedRep.supervisorId || '' : '',
            customerId: '',
            customerCode,
            customerName,
            customerPhone,
            amount,
            originalAmount: amount,
            paidAmount: 0,
            invoiceDate,
            dueDate,
            status: 'open',
            notes,
            source: 'excel',
            createdAt: now,
            updatedAt: now,
          };

          const resolved = resolveDebtHierarchy(draftDebt, allUsers, branchCustomers);
          createdDocs.push(resolved);
          if (resolved.repId) touchedRepIds.add(resolved.repId);
          if (resolved.repName && resolved.repName !== 'غير محدد') {
            touchedRepNames.add(normalizeMatchText(resolved.repName));
          }
          if (resolved.repCode) touchedRepCodes.add(normalizeMatchText(resolved.repCode));
        }

        if (createdDocs.length === 0) {
          res.status(400).json({
            error:
              skippedCrossGov > 0
                ? `جميع الصفوف تنتمي لمحافظة أخرى غير "${governorate}".`
                : 'لم يتم العثور على أي صف دين صالح بمبلغ أكبر من صفر.',
          });
          return;
        }

        const deleteIds: string[] = [];
        if (replaceMode !== 'append') {
          for (const existing of allDebtsList) {
            if (normalizeGovernorate(existing.governorate) !== governorate) continue;
            if (existing.source && existing.source !== 'excel') continue;

            if (forcedRep) {
              const sameRep =
                existing.repId === forcedRep.id ||
                (!existing.repId &&
                  normalizeMatchText(existing.repName) ===
                    normalizeMatchText(forcedRep.displayName));
              if (sameRep) deleteIds.push(existing.id);
            } else if (replaceMode === 'governorate') {
              deleteIds.push(existing.id);
            } else {
              const matchesTouched =
                (existing.repId && touchedRepIds.has(existing.repId)) ||
                (existing.repCode && touchedRepCodes.has(normalizeMatchText(existing.repCode))) ||
                (existing.repName && touchedRepNames.has(normalizeMatchText(existing.repName)));
              if (matchesTouched) deleteIds.push(existing.id);
            }
          }
        }

        const ops: (
          | { type: 'set'; id: string; data: StoredDebt }
          | { type: 'delete'; id: string }
        )[] = [
          ...createdDocs.map((data) => ({ type: 'set' as const, id: data.id, data })),
          ...deleteIds.map((id) => ({ type: 'delete' as const, id })),
        ];

        const CHUNK = 450;
        for (let start = 0; start < ops.length; start += CHUNK) {
          const batch = firestore.batch();
          for (const op of ops.slice(start, start + CHUNK)) {
            const ref = firestore.collection(COL_DEBTS).doc(op.id);
            if (op.type === 'set') batch.set(ref, op.data);
            else batch.delete(ref);
          }
          await batch.commit();
        }
        debtsCache.upsertMany(createdDocs);
        debtsCache.removeMany(deleteIds);

        res.status(201).json({
          created: createdDocs.length,
          deleted: deleteIds.length,
          skippedCrossGov,
          governorate,
        });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.post('/api/debts', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    await ensureGovernoratesLoaded();
    const governorate = normalizeGovernorate(req.body?.governorate);
    if (!governorate) {
      res.status(400).json({ error: 'يرجى تحديد محافظة صالحة.' });
      return;
    }
    const customerName = clampStr(req.body?.customerName, 120);
    const amount = clampNum(req.body?.amount);
    if (!customerName || amount <= 0) {
      res.status(400).json({ error: 'اسم الزبون والمبلغ مطلوبان.' });
      return;
    }

    try {
      const [allUsers, allCustomersList] = await Promise.all([
        usersCache.getAll(),
        customersCache.getAll(),
      ]);
      const branchCustomers = allCustomersList
        .map((d) => resolveCustomerHierarchy(d, allUsers))
        .filter((c) => normalizeGovernorate(c.zone) === governorate);

      const requestedRepId = clampStr(req.body?.repId, 128);
      if (requestedRepId) {
        const repUser = allUsers.find((u) => u.id === requestedRepId && u.role === 'rep');
        if (!repUser || normalizeGovernorate(repUser.assignedZone) !== governorate) {
          res.status(400).json({ error: 'المندوب المختار لا ينتمي للمحافظة المحددة.' });
          return;
        }
      }

      const now = new Date().toISOString();
      const todayDate = now.slice(0, 10);
      const draft: StoredDebt = {
        id: makeId('dbt'),
        governorate,
        repId: requestedRepId,
        repName: clampStr(req.body?.repName, 80),
        supervisorId: '',
        customerId: clampStr(req.body?.customerId, 128),
        customerCode: clampStr(req.body?.customerCode, 40),
        customerName,
        customerPhone: clampStr(req.body?.customerPhone, 30),
        amount,
        originalAmount: amount,
        paidAmount: 0,
        invoiceDate: normalizeIsoDateOnly(req.body?.invoiceDate, todayDate),
        dueDate: normalizeIsoDateOnly(req.body?.dueDate, todayDate),
        status: 'open',
        notes: clampStr(req.body?.notes, 300),
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      };
      const resolved = resolveDebtHierarchy(draft, allUsers, branchCustomers);
      await firestore.collection(COL_DEBTS).doc(resolved.id).set(resolved);
      debtsCache.upsert(resolved);
      res.status(201).json({ debt: resolved });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post(
    '/api/debts/:id/settle',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const debtId = String(req.params.id);
      const amount = clampNum(req.body?.amount);
      if (amount <= 0) {
        res.status(400).json({ error: 'يرجى إدخال مبلغ تسديد صحيح أكبر من صفر.' });
        return;
      }
      const method = VALID_RECEIPT_METHODS.includes(req.body?.method) ? req.body.method : 'نقدي';
      const notes = clampStr(req.body?.notes, 250);

      try {
        const seedCounters = await ensureCountersSeeded();
        const result = await firestore.runTransaction(async (tx) => {
          const debtRef = firestore.collection(COL_DEBTS).doc(debtId);
          const debtSnap = await tx.get(debtRef);
          if (!debtSnap.exists) {
            throw new Error('NOT_FOUND:سجل الدين غير موجود.');
          }
          const debt = debtSnap.data() as StoredDebt;
          if (debt.status === 'paid' || debt.amount <= 0) {
            throw new Error('VALIDATION:تم تسديد هذا الدين بالكامل مسبقاً.');
          }

          const payAmt = Math.min(debt.amount, amount);
          const nextAmount = Math.max(0, debt.amount - payAmt);
          const nextPaid = clampNum(debt.paidAmount + payAmt);
          const nextStatus: StoredDebt['status'] = nextAmount === 0 ? 'paid' : 'partial';
          const now = new Date().toISOString();

          const custRef = debt.customerId
            ? firestore.collection(COL_CUSTOMERS).doc(debt.customerId)
            : null;
          const invRef = debt.invoiceId
            ? firestore.collection(COL_INVOICES).doc(debt.invoiceId)
            : null;
          const countersRef = firestore.collection(COL_SETTINGS).doc('counters');

          const batchRefs: FirebaseFirestore.DocumentReference[] = [
            countersRef,
            ...(custRef ? [custRef] : []),
            ...(invRef ? [invRef] : []),
          ];
          const batchSnaps = await tx.getAll(...batchRefs);

          let cursor = 0;
          const countersSnap = batchSnaps[cursor++];
          const custSnap = custRef ? batchSnaps[cursor++] : null;
          const invSnap = invRef ? batchSnaps[cursor++] : null;

          const cust: StoredCustomer | null =
            custSnap && custSnap.exists ? (custSnap.data() as StoredCustomer) : null;
          const inv: StoredInvoice | null =
            invSnap && invSnap.exists ? (invSnap.data() as StoredInvoice) : null;

          const counterData = countersSnap.exists
            ? (countersSnap.data() as { invoiceSeq?: number; paymentSeq?: number })
            : seedCounters || { invoiceSeq: 1000, paymentSeq: 2000 };
          const nextPaySeq = (clampNum(counterData.paymentSeq) || 2000) + 1;

          const payment: StoredPayment = {
            id: makeId('pay'),
            receiptNumber: `RC-${nextPaySeq}`,
            customerId: debt.customerId || debt.customerCode || debt.id,
            customerName: debt.customerName,
            invoiceId: debt.invoiceId || '',
            amount: payAmt,
            method,
            notes: notes || `تسديد دين (${debt.customerCode || debt.customerName})`,
            createdByName: req.user?.displayName || 'الإدارة',
            createdAt: now,
            updatedAt: now,
          };

          const updatedDebt: StoredDebt = {
            ...debt,
            amount: nextAmount,
            paidAmount: nextPaid,
            status: nextStatus,
            updatedAt: now,
          };

          tx.set(countersRef, {
            invoiceSeq: clampNum(counterData.invoiceSeq) || 1000,
            paymentSeq: nextPaySeq,
            updatedAt: now,
          });
          tx.set(debtRef, updatedDebt);
          tx.set(firestore.collection(COL_PAYMENTS).doc(payment.id), payment);

          let updatedCustomer: StoredCustomer | null = null;
          if (custRef && cust) {
            updatedCustomer = {
              ...cust,
              balance: Math.max(0, cust.balance - payAmt),
              updatedAt: now,
            };
            tx.update(custRef, {
              balance: updatedCustomer.balance,
              updatedAt: now,
            });
          }
          let updatedInvoice: StoredInvoice | null = null;
          if (invRef && inv && inv.status !== 'cancelled') {
            const applied = Math.min(inv.remainingAmount, payAmt);
            const invPaid = inv.paidAmount + applied;
            const invRemaining = Math.max(0, inv.totalAmount - invPaid);
            updatedInvoice = {
              ...inv,
              paidAmount: invPaid,
              remainingAmount: invRemaining,
              status: invRemaining === 0 ? 'paid' : 'partial',
              updatedAt: now,
            };
            tx.update(invRef, {
              paidAmount: invPaid,
              remainingAmount: invRemaining,
              status: updatedInvoice.status,
              updatedAt: now,
            });
          }

          return { debt: updatedDebt, payment, updatedCustomer, updatedInvoice };
        });

        countersInitialized = true;
        debtsCache.upsert(result.debt);
        paymentsCache.upsert(result.payment);
        if (result.updatedCustomer) customersCache.upsert(result.updatedCustomer);
        if (result.updatedInvoice) invoicesCache.upsert(result.updatedInvoice);

        res.json({ debt: result.debt, payment: result.payment });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.startsWith('NOT_FOUND:')) {
          res.status(404).json({ error: msg.replace('NOT_FOUND:', '') });
          return;
        }
        if (msg.startsWith('VALIDATION:')) {
          res.status(400).json({ error: msg.replace('VALIDATION:', '') });
          return;
        }
        handleRouteError(res, err);
      }
    }
  );

  app.patch(
    '/api/debts/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const debtId = String(req.params.id);
      try {
        const ref = firestore.collection(COL_DEBTS).doc(debtId);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'سجل الدين غير موجود.' });
          return;
        }
        const cur = snap.data() as StoredDebt;
        const now = new Date().toISOString();
        const nextAmount =
          req.body?.amount !== undefined ? clampNum(req.body.amount) : cur.amount;
        const nextStatus: StoredDebt['status'] =
          req.body?.status === 'paid' || nextAmount === 0
            ? 'paid'
            : req.body?.status === 'partial'
            ? 'partial'
            : 'open';

        const updated: StoredDebt = {
          ...cur,
          amount: nextAmount,
          invoiceDate:
            req.body?.invoiceDate !== undefined
              ? normalizeIsoDateOnly(req.body.invoiceDate, cur.invoiceDate)
              : cur.invoiceDate,
          dueDate:
            req.body?.dueDate !== undefined
              ? normalizeIsoDateOnly(req.body.dueDate, cur.dueDate)
              : cur.dueDate,
          customerPhone:
            req.body?.customerPhone !== undefined
              ? clampStr(req.body.customerPhone, 30)
              : cur.customerPhone,
          notes: req.body?.notes !== undefined ? clampStr(req.body.notes, 300) : cur.notes,
          status: nextStatus,
          updatedAt: now,
        };
        await ref.set(updated);
        debtsCache.upsert(updated);
        res.json({ debt: updated });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.delete(
    '/api/debts/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const debtId = String(req.params.id);
      try {
        const ref = firestore.collection(COL_DEBTS).doc(debtId);
        const snap = await ref.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'سجل الدين غير موجود.' });
          return;
        }
        await ref.delete();
        debtsCache.remove(debtId);
        res.json({ ok: true });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  // ─── Monthly Targets & Working Days ───────────────────────────────────
  app.get('/api/targets', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Number(req.query.month) || (new Date().getMonth() + 1);
    const govParam = normalizeGovernorate(req.query.governorate);
    const supervisorParam = clampStr(req.query.supervisorId, 128);
    const repParam = clampStr(req.query.repId, 128);
    const userGov = isScopedToGovernorate(req.user);

    if (userGov && govParam && govParam !== userGov) {
      res.status(403).json({ error: 'لا يمكنك عرض أهداف محافظة أخرى.' });
      return;
    }
    if (req.user?.role === 'rep' && repParam && repParam !== req.user.userId) {
      res.status(403).json({ error: 'مندوب المبيعات يطّلع على أهدافه فقط.' });
      return;
    }
    if (req.user?.role === 'supervisor' && supervisorParam && supervisorParam !== req.user.userId) {
      res.status(403).json({ error: 'مشرف المبيعات يطّلع على أهداف فريقه فقط.' });
      return;
    }

    try {
      const targetGov = userGov || govParam;
      const [monthTargetsRaw, monthBonusesRaw, allUsers] = await Promise.all([
        targetsMonthCache.getMonth(year, month),
        bonusesMonthCache.getMonth(year, month),
        usersCache.getAll(),
      ]);

      const repMetaById = new Map<string, StoredUser>();
      for (const u of allUsers) {
        repMetaById.set(u.id, u);
      }

      const dedupTargets = new Map<string, StoredMonthlyTarget>();
      for (const raw of monthTargetsRaw) {
        if (targetGov && normalizeGovernorate(raw.governorate) !== targetGov) continue;
        const normalizedCat = normalizeApprovedCategory(raw.category);
        if (!normalizedCat) continue;
        const liveRep = repMetaById.get(raw.repId);
        const item: StoredMonthlyTarget = {
          ...raw,
          category: normalizedCat,
          repName: liveRep?.displayName || raw.repName,
          supervisorId: liveRep ? liveRep.supervisorId || '' : raw.supervisorId || '',
        };
        const dedupKey = `${item.governorate}_${item.year}_${item.month}_${item.repId}_${normalizedCat}`;
        const prev = dedupTargets.get(dedupKey);
        if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
          dedupTargets.set(dedupKey, item);
        }
      }
      let targets = Array.from(dedupTargets.values());

      let bonuses = monthBonusesRaw
        .filter((raw) => !targetGov || normalizeGovernorate(raw.governorate) === targetGov)
        .map((raw) => {
          const liveRep = repMetaById.get(raw.repId);
          return {
            ...raw,
            repName: liveRep?.displayName || raw.repName,
            supervisorId: liveRep ? liveRep.supervisorId || '' : raw.supervisorId || '',
          };
        });

      // Strict server-side role isolation
      if (req.user?.role === 'rep') {
        targets = targets.filter((t) => t.repId === req.user?.userId);
        bonuses = bonuses.filter((b) => b.repId === req.user?.userId);
      } else if (req.user?.role === 'supervisor') {
        targets = targets.filter((t) => t.supervisorId === req.user?.userId);
        bonuses = bonuses.filter((b) => b.supervisorId === req.user?.userId);
      }

      if (supervisorParam) {
        targets = targets.filter((t) => t.supervisorId === supervisorParam);
        bonuses = bonuses.filter((b) => b.supervisorId === supervisorParam);
      }
      if (repParam) {
        targets = targets.filter((t) => t.repId === repParam);
        bonuses = bonuses.filter((b) => b.repId === repParam);
      }

      res.json({ targets, bonuses });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/targets', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const year = clampNum(req.body?.year);
    const month = clampNum(req.body?.month);
    const governorate = normalizeGovernorate(req.body?.governorate);
    const repId = clampStr(req.body?.repId, 128);
    const category = normalizeApprovedCategory(req.body?.category);
    const monthlyTarget = clampTargetNum(req.body?.monthlyTarget);

    if (!year || month < 1 || month > 12 || !governorate || !repId || !category) {
      res.status(400).json({ error: 'يرجى إكمال بيانات الهدف بصنف معتمد (السنة، الشهر، المحافظة، المندوب، والصنف).' });
      return;
    }

    try {
      const repUser = await usersCache.getById(repId);
      if (!repUser) {
        res.status(404).json({ error: 'المندوب غير موجود.' });
        return;
      }
      if (repUser.role !== 'rep') {
        res.status(400).json({ error: 'يمكن تحديد الأهداف الشهرية لحسابات مندوبي المبيعات فقط.' });
        return;
      }
      if (normalizeGovernorate(repUser.assignedZone) !== governorate) {
        res.status(400).json({ error: 'المندوب المحدد لا ينتمي إلى هذه المحافظة.' });
        return;
      }

      const targetId = `${governorate}_${year}_${month}_${repId}_${category}`.replace(/\s+/g, '_');
      const monthTargets = await targetsMonthCache.getMonth(year, month);
      const existingData = monthTargets.find((t) => t.id === targetId);
      const now = new Date().toISOString();
      const targetDoc: StoredMonthlyTarget = {
        id: targetId,
        governorate,
        year,
        month,
        repId: repUser.id,
        repName: repUser.displayName,
        supervisorId: repUser.supervisorId || '',
        category,
        monthlyTarget,
        updatedAt: now,
      };
      if (existingData && typeof existingData.importedMonthlySales === 'number') {
        targetDoc.importedMonthlySales = existingData.importedMonthlySales;
      }
      if (existingData && typeof existingData.salesImportedAt === 'string') {
        targetDoc.salesImportedAt = existingData.salesImportedAt;
      }

      await firestore.collection(COL_TARGETS).doc(targetId).set(targetDoc);
      targetsMonthCache.upsert(year, month, targetDoc);
      res.status(201).json({ target: targetDoc });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/targets/bulk', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const year = clampNum(req.body?.year);
    const month = clampNum(req.body?.month);
    const governorate = normalizeGovernorate(req.body?.governorate);
    const repId = clampStr(req.body?.repId, 128);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];

    if (!year || month < 1 || month > 12 || !governorate || !repId || items.length === 0) {
      res.status(400).json({ error: 'يرجى تحديد السنة والشهر والمحافظة والمندوب وقيم الأصناف.' });
      return;
    }

    try {
      const repUser = await usersCache.getById(repId);
      if (!repUser) {
        res.status(404).json({ error: 'المندوب غير موجود.' });
        return;
      }
      if (repUser.role !== 'rep') {
        res.status(400).json({ error: 'يمكن تحديد الأهداف الشهرية لحسابات مندوبي المبيعات فقط.' });
        return;
      }
      if (normalizeGovernorate(repUser.assignedZone) !== governorate) {
        res.status(400).json({ error: 'المندوب المحدد لا ينتمي إلى هذه المحافظة.' });
        return;
      }

      const monthTargets = await targetsMonthCache.getMonth(year, month);
      const existingById = new Map<string, StoredMonthlyTarget>();
      for (const d of monthTargets) {
        if (d.governorate === governorate && d.repId === repUser.id) {
          existingById.set(d.id, d);
        }
      }

      const now = new Date().toISOString();
      const batch = firestore.batch();
      const savedTargets: StoredMonthlyTarget[] = [];

      for (const item of items) {
        const category = normalizeApprovedCategory(item?.category);
        if (!category) {
          continue;
        }
        const monthlyTarget = clampTargetNum(item?.monthlyTarget);
        const targetId = `${governorate}_${year}_${month}_${repId}_${category}`.replace(/\s+/g, '_');
        const prev = existingById.get(targetId);
        const targetDoc: StoredMonthlyTarget = {
          id: targetId,
          governorate,
          year,
          month,
          repId: repUser.id,
          repName: repUser.displayName,
          supervisorId: repUser.supervisorId || '',
          category,
          monthlyTarget,
          updatedAt: now,
        };
        if (typeof item?.importedMonthlySales === 'number' && Number.isFinite(item.importedMonthlySales)) {
          targetDoc.importedMonthlySales = Math.max(0, item.importedMonthlySales);
          targetDoc.salesImportedAt = now;
        } else if (prev) {
          if (typeof prev.importedMonthlySales === 'number') {
            targetDoc.importedMonthlySales = prev.importedMonthlySales;
          }
          if (typeof prev.salesImportedAt === 'string') {
            targetDoc.salesImportedAt = prev.salesImportedAt;
          }
        }
        batch.set(firestore.collection(COL_TARGETS).doc(targetId), targetDoc);
        savedTargets.push(targetDoc);
      }

      if (savedTargets.length === 0) {
        res.status(400).json({ error: 'لا توجد أصناف صالحة للحفظ.' });
        return;
      }

      await batch.commit();
      targetsMonthCache.upsertMany(year, month, savedTargets);
      res.status(201).json({ targets: savedTargets });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Admin-only Excel Import: Monthly Targets, Monthly Sales, Incentives, & Additional Targets
  app.post(
    '/api/targets/import-excel',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const year = clampNum(req.body?.year);
      const month = clampNum(req.body?.month);
      const governorate = normalizeGovernorate(req.body?.governorate);
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];

      if (!year || month < 1 || month > 12 || !governorate || rawRows.length === 0 || rawRows.length > 5000) {
        res.status(400).json({
          error: 'يرجى تحديد السنة والشهر والمحافظة ورفع ملف Excel يحتوي على صف واحد على الأقل.',
        });
        return;
      }

      try {
        const allUsers = await usersCache.getAll();
        const branchReps = allUsers.filter(
          (u) => u.role === 'rep' && normalizeGovernorate(u.assignedZone) === governorate
        );

        const repByNormName = new Map<string, StoredUser>();
        const repByCode = new Map<string, StoredUser>();
        for (const rep of branchReps) {
          const nk = normalizeMatchText(rep.displayName);
          if (nk && !repByNormName.has(nk)) repByNormName.set(nk, rep);
          if (rep.repCode) {
            const ck = normalizeMatchText(rep.repCode);
            if (ck) repByCode.set(ck, rep);
          }
        }

        interface GroupedRepImport {
          rep: StoredUser;
          categories: Map<string, { monthlyTarget: number; monthlySales: number }>;
          incentiveAmount: number;
          monetaryTarget: number;
          monetarySales: number;
          requiredShops: number;
          soldShops: number;
          confirmProductName: string;
          confirmCustomersTarget: number;
          confirmCustomersSold: number;
          hasBonusMetric: {
            incentiveAmount: boolean;
            monetaryTarget: boolean;
            monetarySales: boolean;
            requiredShops: boolean;
            soldShops: boolean;
            confirmProductName: boolean;
            confirmCustomersTarget: boolean;
            confirmCustomersSold: boolean;
          };
        }

        const groupedByRepId = new Map<string, GroupedRepImport>();
        const unmatchedSet = new Set<string>();

        for (const r of rawRows) {
          if (!r || typeof r !== 'object') continue;
          const repNameRaw = clampStr(r.repName, 80);
          if (!repNameRaw) continue;

          const normKey = normalizeMatchText(repNameRaw);
          const matchedRep = repByNormName.get(normKey) || repByCode.get(normKey);
          if (!matchedRep) {
            unmatchedSet.add(repNameRaw);
            continue;
          }

          let group = groupedByRepId.get(matchedRep.id);
          if (!group) {
            group = {
              rep: matchedRep,
              categories: new Map(),
              incentiveAmount: 0,
              monetaryTarget: 0,
              monetarySales: 0,
              requiredShops: 0,
              soldShops: 0,
              confirmProductName: '',
              confirmCustomersTarget: 0,
              confirmCustomersSold: 0,
              hasBonusMetric: {
                incentiveAmount: false,
                monetaryTarget: false,
                monetarySales: false,
                requiredShops: false,
                soldShops: false,
                confirmProductName: false,
                confirmCustomersTarget: false,
                confirmCustomersSold: false,
              },
            };
            groupedByRepId.set(matchedRep.id, group);
          }

          const category = normalizeApprovedCategory(r.category);
          if (category) {
            const monthlyTarget = clampTargetNum(r.monthlyTarget);
            const monthlySales = clampTargetNum(r.monthlySales);
            group.categories.set(category, { monthlyTarget, monthlySales });
          }

          // Take first non-empty / non-null value for rep-level metrics (first row of each rep or repeated rows)
          if (!group.hasBonusMetric.incentiveAmount && r.incentiveAmount !== undefined && r.incentiveAmount !== null && r.incentiveAmount !== '') {
            group.incentiveAmount = clampNum(r.incentiveAmount);
            group.hasBonusMetric.incentiveAmount = true;
          }
          if (!group.hasBonusMetric.monetaryTarget && r.monetaryTarget !== undefined && r.monetaryTarget !== null && r.monetaryTarget !== '') {
            group.monetaryTarget = clampNum(r.monetaryTarget);
            group.hasBonusMetric.monetaryTarget = true;
          }
          if (!group.hasBonusMetric.monetarySales && r.monetarySales !== undefined && r.monetarySales !== null && r.monetarySales !== '') {
            group.monetarySales = clampNum(r.monetarySales);
            group.hasBonusMetric.monetarySales = true;
          }
          if (!group.hasBonusMetric.requiredShops && r.requiredShops !== undefined && r.requiredShops !== null && r.requiredShops !== '') {
            group.requiredShops = Math.round(clampNum(r.requiredShops));
            group.hasBonusMetric.requiredShops = true;
          }
          if (!group.hasBonusMetric.soldShops && r.soldShops !== undefined && r.soldShops !== null && r.soldShops !== '') {
            group.soldShops = Math.round(clampNum(r.soldShops));
            group.hasBonusMetric.soldShops = true;
          }
          if (!group.hasBonusMetric.confirmProductName && r.confirmProductName) {
            group.confirmProductName = clampStr(r.confirmProductName, 120);
            group.hasBonusMetric.confirmProductName = true;
          }
          if (!group.hasBonusMetric.confirmCustomersTarget && r.confirmCustomersTarget !== undefined && r.confirmCustomersTarget !== null && r.confirmCustomersTarget !== '') {
            group.confirmCustomersTarget = Math.round(clampNum(r.confirmCustomersTarget));
            group.hasBonusMetric.confirmCustomersTarget = true;
          }
          if (!group.hasBonusMetric.confirmCustomersSold && r.confirmCustomersSold !== undefined && r.confirmCustomersSold !== null && r.confirmCustomersSold !== '') {
            group.confirmCustomersSold = Math.round(clampNum(r.confirmCustomersSold));
            group.hasBonusMetric.confirmCustomersSold = true;
          }
        }

        if (groupedByRepId.size === 0) {
          const sample = Array.from(unmatchedSet).slice(0, 6).join('، ');
          res.status(400).json({
            error: sample
              ? `لم يتطابق أي مندوب مع مندوبي محافظة "${governorate}": (${sample}).`
              : `لم يتم العثور على صفوف صالحة لمندوبي محافظة "${governorate}".`,
          });
          return;
        }

        const now = new Date().toISOString();
        const writes: { ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }[] = [];
        const cachedTargetsToUpsert: StoredMonthlyTarget[] = [];
        const cachedBonusesToUpsert: StoredRepBonus[] = [];
        let savedTargets = 0;
        let savedBonuses = 0;

        for (const group of groupedByRepId.values()) {
          for (const [category, vals] of group.categories.entries()) {
            const targetId = `${governorate}_${year}_${month}_${group.rep.id}_${category}`.replace(/\s+/g, '_');
            const targetItem: StoredMonthlyTarget = {
              id: targetId,
              governorate,
              year,
              month,
              repId: group.rep.id,
              repName: group.rep.displayName,
              supervisorId: group.rep.supervisorId || '',
              category,
              monthlyTarget: vals.monthlyTarget,
              importedMonthlySales: vals.monthlySales,
              salesImportedAt: now,
              updatedAt: now,
            };
            writes.push({
              ref: firestore.collection(COL_TARGETS).doc(targetId),
              data: targetItem as unknown as Record<string, unknown>,
            });
            cachedTargetsToUpsert.push(targetItem);
            savedTargets += 1;
          }

          const bonusId = `${governorate}_${year}_${month}_${group.rep.id}`;
          const bonusDoc: StoredRepBonus = {
            id: bonusId,
            governorate,
            year,
            month,
            repId: group.rep.id,
            repName: group.rep.displayName,
            supervisorId: group.rep.supervisorId || '',
            incentiveAmount: group.incentiveAmount,
            monetaryTarget: group.monetaryTarget,
            monetarySales: group.monetarySales,
            requiredShops: group.requiredShops,
            soldShops: group.soldShops,
            confirmProductName: group.confirmProductName,
            confirmCustomersTarget: group.confirmCustomersTarget,
            confirmCustomersSold: group.confirmCustomersSold,
            updatedAt: now,
          };
          writes.push({
            ref: firestore.collection(COL_REP_BONUSES).doc(bonusId),
            data: bonusDoc as unknown as Record<string, unknown>,
          });
          cachedBonusesToUpsert.push(bonusDoc);
          savedBonuses += 1;
        }

        const CHUNK = 400;
        for (let i = 0; i < writes.length; i += CHUNK) {
          const batch = firestore.batch();
          for (const w of writes.slice(i, i + CHUNK)) {
            batch.set(w.ref, w.data);
          }
          await batch.commit();
        }
        targetsMonthCache.upsertMany(year, month, cachedTargetsToUpsert);
        bonusesMonthCache.upsertMany(year, month, cachedBonusesToUpsert);

        res.status(201).json({
          importedReps: groupedByRepId.size,
          savedTargets,
          savedBonuses,
          unmatchedReps: Array.from(unmatchedSet),
          governorate,
        });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.put(
    '/api/rep-bonuses',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const year = clampNum(req.body?.year);
      const month = clampNum(req.body?.month);
      const governorate = normalizeGovernorate(req.body?.governorate);
      const repId = clampStr(req.body?.repId, 128);

      if (!year || month < 1 || month > 12 || !governorate || !repId) {
        res.status(400).json({ error: 'يرجى تحديد السنة والشهر والمحافظة والمندوب.' });
        return;
      }

      try {
        const repUser = await usersCache.getById(repId);
        if (!repUser) {
          res.status(404).json({ error: 'المندوب غير موجود.' });
          return;
        }
        if (repUser.role !== 'rep') {
          res.status(400).json({ error: 'يمكن تعديل الحوافز والأهداف الإضافية للمندوبين فقط.' });
          return;
        }
        if (normalizeGovernorate(repUser.assignedZone) !== governorate) {
          res.status(400).json({ error: 'المندوب المحدد لا ينتمي إلى هذه المحافظة.' });
          return;
        }

        const now = new Date().toISOString();
        const bonusId = `${governorate}_${year}_${month}_${repUser.id}`;
        const bonusDoc: StoredRepBonus = {
          id: bonusId,
          governorate,
          year,
          month,
          repId: repUser.id,
          repName: repUser.displayName,
          supervisorId: repUser.supervisorId || '',
          incentiveAmount: clampNum(req.body?.incentiveAmount),
          monetaryTarget: clampNum(req.body?.monetaryTarget),
          monetarySales: clampNum(req.body?.monetarySales),
          requiredShops: Math.round(clampNum(req.body?.requiredShops)),
          soldShops: Math.round(clampNum(req.body?.soldShops)),
          confirmProductName: clampStr(req.body?.confirmProductName, 120),
          confirmCustomersTarget: Math.round(clampNum(req.body?.confirmCustomersTarget)),
          confirmCustomersSold: Math.round(clampNum(req.body?.confirmCustomersSold)),
          updatedAt: now,
        };

        await firestore.collection(COL_REP_BONUSES).doc(bonusId).set(bonusDoc);
        bonusesMonthCache.upsert(year, month, bonusDoc);
        res.json({ bonus: bonusDoc });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.get('/api/working-days', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Number(req.query.month) || (new Date().getMonth() + 1);
    const govParam = normalizeGovernorate(req.query.governorate);
    const userGov = isScopedToGovernorate(req.user);

    if (userGov && govParam && govParam !== userGov) {
      res.status(403).json({ error: 'لا يمكنك الاطلاع على أيام عمل محافظة أخرى.' });
      return;
    }

    try {
      const targetGov = userGov || govParam;
      const monthWorkingDays = await workingDaysMonthCache.getMonth(year, month);
      const workingDays = targetGov
        ? monthWorkingDays.filter((w) => normalizeGovernorate(w.governorate) === targetGov)
        : monthWorkingDays;
      res.json({ workingDays });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/working-days', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const year = clampNum(req.body?.year);
    const month = clampNum(req.body?.month);
    const governorate = normalizeGovernorate(req.body?.governorate);
    const days = clampNum(req.body?.workingDays);

    if (!year || month < 1 || month > 12 || !governorate || days <= 0 || days > 31) {
      res.status(400).json({ error: 'يرجى إدخال سنة وشهر ومحافظة وعدد أيام عمل صحيحة (بين 1 و 31).' });
      return;
    }

    try {
      const docId = `${governorate}_${year}_${month}`;
      const now = new Date().toISOString();
      const docData: StoredWorkingDays = {
        id: docId,
        governorate,
        year,
        month,
        workingDays: days,
        updatedAt: now,
      };
      await firestore.collection(COL_WORKING_DAYS).doc(docId).set(docData);
      workingDaysMonthCache.upsert(year, month, docData);
      res.json({ workingDays: docData });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/working-days/bulk', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const year = clampNum(req.body?.year);
    const month = clampNum(req.body?.month);
    const days = clampNum(req.body?.workingDays);
    const rawGovs = Array.isArray(req.body?.governorates) ? req.body.governorates : [];

    if (!year || month < 1 || month > 12 || days <= 0 || days > 31) {
      res.status(400).json({ error: 'يرجى إدخال سنة وشهر وعدد أيام عمل صحيحة (بين 1 و 31).' });
      return;
    }

    try {
      const govConfigs = await ensureGovernoratesLoaded();
      const targetGovs = new Set<string>();

      for (const g of rawGovs) {
        const norm = normalizeGovernorate(g);
        if (norm) targetGovs.add(norm);
      }
      if (targetGovs.size === 0) {
        for (const cfg of govConfigs) {
          if (cfg.isActive !== false && cfg.name) {
            targetGovs.add(cfg.name);
          }
        }
      }
      if (targetGovs.size === 0) {
        for (const seed of DEFAULT_GOVERNORATE_SEEDS) {
          targetGovs.add(seed.name);
        }
      }

      const now = new Date().toISOString();
      const batch = firestore.batch();
      const saved: StoredWorkingDays[] = [];

      for (const governorate of targetGovs) {
        const docId = `${governorate}_${year}_${month}`;
        const docData: StoredWorkingDays = {
          id: docId,
          governorate,
          year,
          month,
          workingDays: days,
          updatedAt: now,
        };
        batch.set(firestore.collection(COL_WORKING_DAYS).doc(docId), docData);
        saved.push(docData);
      }

      await batch.commit();
      workingDaysMonthCache.upsertMany(year, month, saved);
      res.json({ workingDays: saved, count: saved.length });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.all(['/api', '/api/*'], (_req: Request, res: Response) => {
    res.status(404).json({ error: 'نقطة النهاية المطلوبة غير موجودة.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'تنسيق بيانات الطلب (JSON) غير صالح.' });
      return;
    }
    if (req.path.startsWith('/api')) {
      handleRouteError(res, err);
      return;
    }
    next(err);
  });

  // ─── Vite Dev Middleware or Static Prod Serving ───────────────────────
  const distPath = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.resolve(distPath, 'index.html');
  const lifecycle = (process.env.npm_lifecycle_event || '').trim().toLowerCase();
  const isProdMode =
    process.env.NODE_ENV === 'production' ||
    lifecycle === 'start' ||
    lifecycle === 'preview';

  const mountStaticDist = () => {
    app.use(
      express.static(distPath, {
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (
            filePath.includes(`${path.sep}assets${path.sep}`) ||
            /\.(?:js|css|woff2?|png|jpe?g|webp|svg|ico)$/i.test(filePath)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(distIndexPath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ error: 'ملفات الواجهة المبنية غير موجودة. يرجى تشغيل npm run build.' });
        }
      });
    });
  };

  if (!isProdMode) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      if (fs.existsSync(distIndexPath)) {
        console.warn(
          'Vite middleware unavailable, falling back to built dist/:',
          viteErr instanceof Error ? viteErr.message : String(viteErr)
        );
        mountStaticDist();
      } else {
        throw viteErr;
      }
    }
  } else {
    mountStaticDist();
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Kallah-Iraq Sales App server listening on http://0.0.0.0:${PORT} (Firebase project: ${FIREBASE_PROJECT_ID}, database: ${FIREBASE_DATABASE_ID})`
    );
    // Warm session secret & governorates asynchronously after port is open
    void ensureSessionSecret();
    void ensureGovernoratesLoaded(false).catch((err) => {
      console.warn(
        'Unable to preload governorates on startup (will retry on requests):',
        err instanceof Error ? err.message : String(err)
      );
    });
  });

  // In Cloud Run / production deployments, process.env.PORT (e.g. 8080) may be used directly
  // without an outer nginx proxy; bind it gracefully if free while ignoring EADDRINUSE.
  if (isProdMode && process.env.PORT) {
    const envPort = Number(process.env.PORT);
    if (Number.isInteger(envPort) && envPort > 0 && envPort !== PORT) {
      const secondaryServer = http.createServer(app);
      secondaryServer.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code !== 'EADDRINUSE') {
          console.warn(`Secondary production listener error on port ${envPort}:`, err.message);
        }
      });
      secondaryServer.listen(envPort, '0.0.0.0', () => {
        console.log(`Kallah-Iraq Sales App also listening on http://0.0.0.0:${envPort}`);
      });
    }
  }
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason instanceof Error ? reason.message : String(reason));
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err instanceof Error ? err.message : String(err));
});

startServer().catch((err) => {
  console.error('Fatal error starting server:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
