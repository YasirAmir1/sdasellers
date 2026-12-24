import {
  AppUser,
  BusinessSettings,
  Customer,
  DailyStockRow,
  DebtRecord,
  ExcelDebtRow,
  ExcelProductRow,
  ExcelTargetImportRow,
  GovernorateConfig,
  Invoice,
  InvoiceLineItem,
  InvoicePaymentMode,
  MonthlyTarget,
  Payment,
  PriceDiscountOffer,
  Product,
  ProductCategory,
  PromoOffer,
  ReceiptPaymentMethod,
  RepPerformanceBonus,
  TargetCategory,
  UserRole,
  WorkingDays,
} from '../types';

export interface WorkspacePayload {
  settings: BusinessSettings;
  governorates?: GovernorateConfig[];
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  payments: Payment[];
  debts?: DebtRecord[];
  users: AppUser[];
  promos?: PromoOffer[];
  discountOffers?: PriceDiscountOffer[];
}

export type FirestoreErrorCategory =
  | 'iam_permission'
  | 'project_or_api'
  | 'database_not_found'
  | 'unavailable_or_index'
  | 'quota_exceeded'
  | 'unknown';

export interface FirestoreDiagnostic {
  category: FirestoreErrorCategory;
  categoryLabel: string;
  code: string | number;
  projectId: string;
  databaseId: string;
  details: string;
  developerSummary: string;
  developerHint: string;
}

export class ApiError extends Error {
  public status: number;
  public code?: string | number;
  public firestoreDiagnostic?: FirestoreDiagnostic;
  public isTimeout: boolean;
  public canRetry: boolean;
  constructor(
    message: string,
    status: number,
    firestoreDiagnostic?: FirestoreDiagnostic,
    meta?: { isTimeout?: boolean; canRetry?: boolean; code?: string | number }
  ) {
    super(message);
    this.status = status;
    this.code = meta?.code ?? firestoreDiagnostic?.code;
    this.firestoreDiagnostic = firestoreDiagnostic;
    this.isTimeout = Boolean(meta?.isTimeout);
    this.canRetry = Boolean(meta?.canRetry ?? (status === 0 || status === 408 || status === 429 || status >= 500));
  }
}

function classifyFirestoreError(
  data: Record<string, unknown>,
  status: number
): FirestoreDiagnostic | undefined {
  const nested =
    data?.firestoreError && typeof data.firestoreError === 'object'
      ? (data.firestoreError as Record<string, unknown>)
      : null;

  const rawCategory =
    (typeof nested?.category === 'string' ? nested.category : undefined) ??
    (typeof data?.category === 'string' ? data.category : undefined);

  const code: string | number =
    (nested?.code as string | number | undefined) ??
    (data?.code as string | number | undefined) ??
    (status === 503 || status === 424 ? status : status);

  const projectId =
    (typeof nested?.projectId === 'string' && nested.projectId) ||
    (typeof data?.projectId === 'string' && data.projectId) ||
    'غير محدد';

  const databaseId =
    (typeof nested?.databaseId === 'string' && nested.databaseId) ||
    (typeof data?.databaseId === 'string' && data.databaseId) ||
    '(default)';

  const errText = typeof data?.error === 'string' ? data.error : '';
  const detailsText =
    (typeof nested?.details === 'string' && nested.details) ||
    (typeof data?.details === 'string' && data.details) ||
    errText;

  const combined = `${rawCategory || ''} ${String(code)} ${errText} ${detailsText}`.toLowerCase();

  const looksLikeFirestore =
    Boolean(nested) ||
    data?.firestore === 'error' ||
    combined.includes('firestore') ||
    combined.includes('permission_denied') ||
    combined.includes('not_found') ||
    combined.includes('datastore') ||
    combined.includes('iam') ||
    combined.includes('failed_precondition');

  if (!looksLikeFirestore) {
    return undefined;
  }

  // 1. Project ID mismatch or Firestore API disabled
  if (
    rawCategory === 'project_or_api' ||
    combined.includes('api has not been used') ||
    combined.includes('firestore.googleapis.com') ||
    combined.includes('is disabled') ||
    (combined.includes('project') &&
      (combined.includes('not found') || combined.includes('invalid') || combined.includes('does not exist')))
  ) {
    return {
      category: 'project_or_api',
      categoryLabel: 'مشكلة في معرّف المشروع (Project ID) أو تفعيل Cloud Firestore API',
      code,
      projectId,
      databaseId,
      details: detailsText,
      developerSummary: `الخادم يحاول الاتصال بالمشروع "${projectId}" والقاعدة "${databaseId}"، لكن معرّف المشروع غير صالح/غير موجود أو أن واجهة Cloud Firestore API غير مفعّلة فيه.`,
      developerHint: `تحقق من قيمة CUSTOM_FIREBASE_PROJECT_ID (أو FIREBASE_PROJECT_ID) وتطابقها مع Project ID الفعلي، وفعّل Cloud Firestore API في Google Cloud Console للمشروع (${projectId}).`,
    };
  }

  // 2. Cloud IAM Permissions
  if (
    rawCategory === 'iam_permission' ||
    code === 7 ||
    String(code) === '7' ||
    combined.includes('permission_denied') ||
    combined.includes('missing or insufficient permissions') ||
    combined.includes('iam') ||
    combined.includes('datastore.user')
  ) {
    return {
      category: 'iam_permission',
      categoryLabel: 'نقص في صلاحيات Cloud IAM لحساب الخدمة',
      code: code === 503 || code === 424 ? 7 : code,
      projectId,
      databaseId,
      details: detailsText,
      developerSummary: `تم الوصول إلى المشروع "${projectId}" وقاعدة "${databaseId}"، لكن Google Cloud IAM رفض العملية (PERMISSION_DENIED).`,
      developerHint: `في Google Cloud Console > IAM للمشروع (${projectId})، امنح حساب الخدمة المستخدم دور Cloud Datastore User (roles/datastore.user) أو Firebase Admin؛ ملاحظة: دور Databases Admin وحده لا يمنح صلاحية قراءة/كتابة المستندات.`,
    };
  }

  // 3. Database Not Found (wrong Database ID or wrong Project ID without Firestore DB)
  if (
    rawCategory === 'database_not_found' ||
    code === 5 ||
    String(code) === '5' ||
    combined.includes('not_found')
  ) {
    return {
      category: 'database_not_found',
      categoryLabel: 'قاعدة البيانات غير موجودة أو تعارض في Project ID / Database ID',
      code: code === 503 || code === 424 ? 5 : code,
      projectId,
      databaseId,
      details: detailsText,
      developerSummary: `قاعدة بيانات Firestore "${databaseId}" غير موجودة داخل المشروع "${projectId}" (gRPC 5 NOT_FOUND).`,
      developerHint: `تحقق من إنشاء قاعدة بيانات Cloud Firestore (وضع Native) باسم "(default)" في مشروع (${projectId})، وتأكد من ضبط CUSTOM_FIREBASE_PROJECT_ID و CUSTOM_FIREBASE_DATABASE_ID="(default)".`,
    };
  }

  // 4. Quota Exceeded (429 / gRPC 8 RESOURCE_EXHAUSTED)
  if (
    rawCategory === 'quota_exceeded' ||
    status === 429 ||
    code === 8 ||
    String(code) === '8' ||
    combined.includes('resource_exhausted') ||
    combined.includes('quota exceeded')
  ) {
    return {
      category: 'quota_exceeded',
      categoryLabel: 'تجاوز الحد اليومي لحصة Firestore (Quota Exceeded)',
      code: 8,
      projectId,
      databaseId,
      details: detailsText,
      developerSummary: `تم الوصول إلى الحد اليومي المجاني لطلبات Firestore في المشروع "${projectId}" (${databaseId}).`,
      developerHint: 'تُعاد الحصة تلقائياً في اليوم التالي، ويقلل التخزين المؤقت والاستعلامات المقيدة في server.ts من تكرار المشكلة.',
    };
  }

  // 5. Precondition / Index / Unavailable
  if (
    rawCategory === 'unavailable_or_index' ||
    code === 9 ||
    code === 14 ||
    combined.includes('failed_precondition') ||
    combined.includes('unavailable')
  ) {
    return {
      category: 'unavailable_or_index',
      categoryLabel: 'خدمة Firestore غير متاحة أو تتطلب فهرساً/تهيئة',
      code,
      projectId,
      databaseId,
      details: detailsText,
      developerSummary: `تعذر إتمام الاستعلام على Firestore (${projectId} / ${databaseId}) بسبب حالة الخدمة أو نقص فهرس مركّب.`,
      developerHint: 'تحقق من حالة خدمة Firestore والفهارس المطلوبة (Composite Indexes) في Firebase Console أو أعد المحاولة بعد لحظات.',
    };
  }

  return {
    category: 'unknown',
    categoryLabel: 'خطأ في الاتصال بـ Firestore',
    code,
    projectId,
    databaseId,
    details: detailsText,
    developerSummary: `حدث خطأ غير متوقع أثناء الاتصال بـ Firestore للمشروع "${projectId}" والقاعدة "${databaseId}".`,
    developerHint: 'راجع تفاصيل الخطأ وسجلات الخادم (server.ts) للتحقق من إعدادات البيئة والصلاحيات.',
  };
}

const DEFAULT_API_TIMEOUT_MS = 15000;
const HEAVY_API_TIMEOUT_MS = 45000;

interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  dedupe?: boolean;
}

const inFlightRequests = new Map<string, Promise<unknown>>();

function buildRequestKey(
  method: string,
  path: string,
  token: string | null,
  body: RequestInit['body']
): string {
  const tokenKey = token ? token.slice(-16) : 'anon';
  const bodyKey = typeof body === 'string' ? body : '';
  return `${method}:${path}:${tokenKey}:${bodyKey}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function executeFetchWithTimeout<T>(
  path: string,
  token: string | null,
  options: ApiRequestOptions
): Promise<T> {
  const { timeoutMs = DEFAULT_API_TIMEOUT_MS, retries: _r, dedupe: _d, signal: externalSignal, ...fetchOptions } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...(fetchOptions.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const controller = new AbortController();
  let timedOut = false;
  let onExternalAbort: (() => void) | null = null;
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      onExternalAbort = () => controller.abort();
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  try {
    res = await fetch(path, {
      ...fetchOptions,
      credentials: 'include',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        `انتهت مهلة الاتصال بالخادم (${Math.round(timeoutMs / 1000)} ثوانٍ). يرجى التحقق من سرعة الإنترنت والمحاولة مرة أخرى.`,
        408,
        undefined,
        { isTimeout: true, canRetry: true }
      );
    }
    if ((err as { name?: string } | null)?.name === 'AbortError') {
      throw new ApiError('تم إلغاء الطلب قبل اكتماله.', 0, undefined, { canRetry: true });
    }
    throw new ApiError(
      'تعذّر الاتصال بخادم الواجهة الخلفية (/api). تأكد من تشغيل الخادم واتصال الشبكة ثم أعد المحاولة.',
      0,
      undefined,
      { canRetry: true }
    );
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      const looksLikeHtml =
        contentType.includes('text/html') || text.trimStart().startsWith('<');
      if (looksLikeHtml) {
        let redirectedCrossOrigin = false;
        if (res.redirected && res.url && typeof window !== 'undefined') {
          try {
            redirectedCrossOrigin = new URL(res.url).origin !== window.location.origin;
          } catch {
            redirectedCrossOrigin = false;
          }
        }
        if (redirectedCrossOrigin) {
          throw new ApiError(
            'انتهت صلاحية جلسة الوصول إلى الخادم أو تم تحويل الطلب لصفحة تسجيل الدخول. يرجى تحديث الصفحة بالكامل ثم إعادة المحاولة.',
            res.status || 401,
            undefined,
            { canRetry: true }
          );
        }
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          throw new ApiError(
            'الخادم الخلفي (/api) قيد التشغيل أو إعادة التشغيل حالياً. يرجى الانتظار بضع ثوانٍ ثم المحاولة مجدداً.',
            res.status,
            undefined,
            { canRetry: true }
          );
        }
        throw new ApiError(
          'تعذّر الوصول إلى خادم الواجهة الخلفية (/api). تأكد من فتح رابط التطوير الحي (Development URL) أو إعادة تشغيل الخادم.',
          res.status || 502,
          undefined,
          { canRetry: true }
        );
      }
      if (res.ok) {
        throw new ApiError('استجابة غير صالحة من الخادم، يرجى إعادة المحاولة.', res.status, undefined, {
          canRetry: true,
        });
      }
    }
  }
  if (!res.ok) {
    const nestedErr =
      data?.firestoreError && typeof data.firestoreError === 'object'
        ? (data.firestoreError as Record<string, unknown>)
        : null;
    const rawCode =
      (nestedErr?.code as string | number | undefined) ??
      (data?.code as string | number | undefined) ??
      `HTTP_${res.status}`;
    const rawDetails =
      (typeof nestedErr?.details === 'string' && nestedErr.details) ||
      (typeof data?.details === 'string' && data.details) ||
      '';
    let errMsg = typeof data?.error === 'string' ? data.error : '';
    if (!errMsg) {
      if (res.status === 404) {
        errMsg =
          'الرابط المطلوب غير متاح على الخادم (/api - رمز 404). يرجى فتح رابط التطوير الحي أو إعادة نشر التطبيق وتحديث الصفحة.';
      } else if (res.status === 502 || res.status === 503 || res.status === 504) {
        errMsg = `الخادم الخلفي غير متاح مؤقتاً أو قيد إعادة التشغيل (رمز ${res.status}). يرجى الانتظار بضع ثوانٍ ثم إعادة المحاولة.`;
      } else if (res.status === 401 || res.status === 403) {
        errMsg = `تعذّر التحقق من صلاحية الوصول إلى الخادم (رمز ${res.status}). يرجى تحديث الصفحة بالكامل ثم إعادة المحاولة.`;
      } else {
        errMsg = `حدث خطأ أثناء الاتصال بالخادم (رمز ${res.status}). يرجى إعادة المحاولة.`;
      }
    }
    if (res.status === 401 && token && !path.startsWith('/api/auth/login')) {
      unauthorizedHandler?.(errMsg);
    }
    const diagnostic = classifyFirestoreError(data, res.status);
    if (!(path.startsWith('/api/auth/login') && res.status === 401)) {
      console.error('[API Error]', {
        path,
        status: res.status,
        code: rawCode,
        message: errMsg,
        ...(rawDetails ? { details: rawDetails } : {}),
        ...(contentType ? { contentType } : {}),
      });
    }
    throw new ApiError(errMsg, res.status, diagnostic, {
      code: rawCode,
      isTimeout: res.status === 408 || res.status === 504,
      canRetry: res.status === 408 || res.status === 429 || res.status >= 500,
    });
  }
  return data as T;
}

async function request<T>(
  path: string,
  token: string | null,
  options: ApiRequestOptions = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const shouldDedupe = options.dedupe !== false && !options.signal;
  const dedupeKey = shouldDedupe ? buildRequestKey(method, path, token, options.body) : '';

  if (dedupeKey) {
    const existing = inFlightRequests.get(dedupeKey);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const maxRetries =
    typeof options.retries === 'number' ? options.retries : method === 'GET' ? 2 : 0;

  const runner = (async () => {
    let attempt = 0;
    while (true) {
      try {
        return await executeFetchWithTimeout<T>(path, token, options);
      } catch (err) {
        const apiErr = err instanceof ApiError ? err : null;
        const canAutoRetry = Boolean(apiErr && apiErr.canRetry && apiErr.status !== 429);
        if (attempt < maxRetries && canAutoRetry) {
          attempt += 1;
          await sleep(800 * attempt);
          continue;
        }
        throw err;
      }
    }
  })();

  if (dedupeKey) {
    inFlightRequests.set(dedupeKey, runner);
  }

  try {
    return await runner;
  } finally {
    if (dedupeKey && inFlightRequests.get(dedupeKey) === runner) {
      inFlightRequests.delete(dedupeKey);
    }
  }
}

let unauthorizedHandler: ((message: string) => void) | null = null;

export function setUnauthorizedHandler(handler: ((message: string) => void) | null) {
  unauthorizedHandler = handler;
}

export const api = {
  getHealth: () =>
    request<{
      ok: boolean;
      api: string;
      firestore: string;
      projectId: string;
      databaseId: string;
      timestamp: string;
    }>('/api/health', null),

  getAuthStatus: () =>
    request<{ needsAdminSetup: boolean; hasEnvAdmin: boolean }>('/api/auth/status', null, {
      retries: 0,
      timeoutMs: 10000,
    }),

  setupAdmin: (payload: { username: string; displayName: string; password: string }) =>
    request<{ token: string; user: AppUser }>('/api/auth/setup-admin', null, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { username: string; password: string }) =>
    request<{ token: string; user: AppUser }>('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSession: () =>
    request<{ authenticated: boolean; token?: string; user?: AppUser }>('/api/auth/session', null, {
      retries: 0,
      timeoutMs: 10000,
    }),

  logout: () =>
    request<{ ok: boolean }>('/api/auth/logout', null, {
      method: 'POST',
    }),

  refreshSession: (token: string) =>
    request<{ token: string }>('/api/auth/refresh', token, {
      method: 'POST',
    }),

  getWorkspace: (token: string) => request<WorkspacePayload>('/api/workspace', token),

  // Users (Admin or scoped Sales Manager)
  listUsers: (token: string) => request<{ users: AppUser[] }>('/api/users', token),

  createUser: (
    token: string,
    payload: {
      username: string;
      displayName: string;
      password: string;
      role: UserRole;
      assignedZone: string;
      supervisorId?: string;
      repCode?: string;
      phone?: string;
    }
  ) =>
    request<{ user: AppUser }>('/api/users', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    token: string,
    id: string,
    payload: {
      username?: string;
      displayName?: string;
      password?: string;
      role?: UserRole;
      assignedZone?: string;
      supervisorId?: string;
      repCode?: string;
      phone?: string;
      isActive?: boolean;
    }
  ) =>
    request<{ user: AppUser }>(`/api/users/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteUser: (token: string, id: string) =>
    request<{ ok: boolean }>(`/api/users/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    }),

  // Settings & Governorates
  updateSettings: (token: string, payload: Omit<BusinessSettings, 'updatedAt'>) =>
    request<{ settings: BusinessSettings }>('/api/settings', token, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getGovernorates: (token: string) =>
    request<{ governorates: GovernorateConfig[] }>('/api/governorates', token),

  createGovernorate: (
    token: string,
    payload: {
      name: string;
      label?: string;
      branchName?: string;
      phone?: string;
      address?: string;
      invoiceFooter?: string;
      defaultWorkingDays?: number;
    }
  ) =>
    request<{ governorate: GovernorateConfig }>('/api/governorates', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateGovernorate: (
    token: string,
    id: string,
    payload: {
      label?: string;
      branchName?: string;
      phone?: string;
      address?: string;
      invoiceFooter?: string;
      defaultWorkingDays?: number;
      isActive?: boolean;
    }
  ) =>
    request<{ governorate: GovernorateConfig }>(
      `/api/governorates/${encodeURIComponent(id)}`,
      token,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  // Products
  saveProduct: (
    token: string,
    payload: {
      id?: string;
      sku: string;
      name: string;
      category: ProductCategory;
      unit?: string;
      unitsPerCarton?: number;
      pieceWeight?: string;
      retailPiecePrice?: number;
      wholesalePiecePrice?: number;
      imageUrl?: string;
      governorate?: string;
      costPrice?: number;
      salePrice?: number;
      stock: number;
      minStock?: number;
      isActive: boolean;
    }
  ) => {
    if (payload.id) {
      return request<{ product: Product }>(`/api/products/${encodeURIComponent(payload.id)}`, token, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request<{ product: Product }>('/api/products', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  importProductsExcel: (
    token: string,
    payload: {
      governorate?: string;
      rows: ExcelProductRow[];
    }
  ) =>
    request<{ created: number; updated: number; governorate: string }>(
      '/api/products/import-excel',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: HEAVY_API_TIMEOUT_MS,
      }
    ),

  dailyStockSync: (
    token: string,
    payload: {
      governorate?: string;
      rows: DailyStockRow[];
    }
  ) =>
    request<{ updated: number; skipped: number; governorate: string; unmatched: string[] }>(
      '/api/products/daily-stock-sync',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: HEAVY_API_TIMEOUT_MS,
      }
    ),

  updateProductImage: (token: string, id: string, imageUrl: string) =>
    request<{ product: Product; syncedCount?: number }>(`/api/products/${encodeURIComponent(id)}/image`, token, {
      method: 'PATCH',
      body: JSON.stringify({ imageUrl }),
    }),

  adjustStock: (token: string, id: string, stock: number) =>
    request<{ product: Product }>(`/api/products/${encodeURIComponent(id)}/stock`, token, {
      method: 'PATCH',
      body: JSON.stringify({ stock }),
    }),

  deleteProduct: (token: string, id: string) =>
    request<{ ok: boolean }>(`/api/products/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    }),

  // Promotional Gift Offers
  createPromoOffer: (
    token: string,
    payload: {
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
      isActive?: boolean;
    }
  ) =>
    request<{ promo: PromoOffer }>('/api/promos', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePromoOffer: (
    token: string,
    id: string,
    payload: {
      title?: string;
      conditionText?: string;
      giftText?: string;
      governorate?: string;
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
      isActive?: boolean;
    }
  ) =>
    request<{ promo: PromoOffer }>(`/api/promos/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deletePromoOffer: (token: string, id: string) =>
    request<{ ok: boolean }>(`/api/promos/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    }),

  // Price Discount Offers (%)
  createDiscountOffer: (
    token: string,
    payload: {
      invoiceType: 'retail' | 'wholesale';
      productSku: string;
      productName: string;
      minQty: number;
      maxQty: number;
      discountPercent: number;
      startDate: string;
      endDate: string;
      notes?: string;
      governorate?: string;
      isActive?: boolean;
    }
  ) =>
    request<{ offer: PriceDiscountOffer }>('/api/discount-offers', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDiscountOffer: (
    token: string,
    id: string,
    payload: {
      invoiceType?: 'retail' | 'wholesale';
      productSku?: string;
      productName?: string;
      minQty?: number;
      maxQty?: number;
      discountPercent?: number;
      startDate?: string;
      endDate?: string;
      notes?: string;
      governorate?: string;
      isActive?: boolean;
    }
  ) =>
    request<{ offer: PriceDiscountOffer }>(`/api/discount-offers/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  bulkUpdateDiscountOfferDates: (
    token: string,
    payload: {
      scope: 'all' | 'retail' | 'wholesale';
      startDate: string;
      endDate: string;
    }
  ) =>
    request<{ ok: boolean; updatedCount: number }>('/api/discount-offers/bulk-dates', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteDiscountOffer: (token: string, id: string) =>
    request<{ ok: boolean }>(`/api/discount-offers/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    }),

  // Customers
  saveCustomer: (
    token: string,
    payload: {
      id?: string;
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
      creditLimit: number;
    }
  ) => {
    if (payload.id) {
      return request<{ customer: Customer }>(
        `/api/customers/${encodeURIComponent(payload.id)}`,
        token,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
    }
    return request<{ customer: Customer }>('/api/customers', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  importCustomersExcel: (
    token: string,
    payload: {
      governorate?: string;
      rows: {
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
      }[];
    }
  ) =>
    request<{ created: number; updated: number; governorate: string }>(
      '/api/customers/import-excel',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: HEAVY_API_TIMEOUT_MS,
      }
    ),

  deleteCustomer: (token: string, id: string) =>
    request<{ ok: boolean }>(`/api/customers/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    }),

  // Invoices
  createInvoice: (
    token: string,
    payload: {
      customerId: string;
      walkInName?: string;
      walkInZone?: string;
      targetGovernorate?: string;
      targetRepId?: string;
      items: InvoiceLineItem[];
      discount: number;
      paymentMethod: InvoicePaymentMode;
      paidAmount: number;
      notes: string;
    }
  ) =>
    request<{ invoice: Invoice }>('/api/invoices', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cancelInvoice: (token: string, id: string) =>
    request<{ invoice: Invoice }>(`/api/invoices/${encodeURIComponent(id)}/cancel`, token, {
      method: 'POST',
    }),

  deleteInvoice: (token: string, id: string) =>
    request<{ ok: boolean }>(`/api/invoices/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    }),

  // Payments & Debts
  recordPayment: (
    token: string,
    payload: {
      customerId: string;
      invoiceId?: string;
      amount: number;
      method: ReceiptPaymentMethod;
      notes: string;
    }
  ) =>
    request<{ payment: Payment }>('/api/payments', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importDebtsExcel: (
    token: string,
    payload: {
      governorate?: string;
      targetRepId?: string;
      replaceMode?: 'matching_reps' | 'governorate' | 'append';
      rows: ExcelDebtRow[];
    }
  ) =>
    request<{
      created: number;
      deleted: number;
      skippedCrossGov: number;
      governorate: string;
    }>('/api/debts/import-excel', token, {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: HEAVY_API_TIMEOUT_MS,
    }),

  createDebt: (
    token: string,
    payload: {
      governorate: string;
      repId?: string;
      repName: string;
      customerId?: string;
      customerCode?: string;
      customerName: string;
      customerPhone?: string;
      amount: number;
      invoiceDate: string;
      dueDate: string;
      notes?: string;
    }
  ) =>
    request<{ debt: DebtRecord }>('/api/debts', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  settleDebt: (
    token: string,
    debtId: string,
    payload: {
      amount: number;
      method: ReceiptPaymentMethod;
      notes?: string;
    }
  ) =>
    request<{ debt: DebtRecord; payment: Payment }>(
      `/api/debts/${encodeURIComponent(debtId)}/settle`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateDebt: (
    token: string,
    debtId: string,
    payload: {
      amount?: number;
      invoiceDate?: string;
      dueDate?: string;
      notes?: string;
      status?: 'open' | 'partial' | 'paid';
      customerPhone?: string;
    }
  ) =>
    request<{ debt: DebtRecord }>(`/api/debts/${encodeURIComponent(debtId)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteDebt: (token: string, debtId: string) =>
    request<{ ok: boolean }>(`/api/debts/${encodeURIComponent(debtId)}`, token, {
      method: 'DELETE',
    }),

  // Monthly Targets & Working Days
  getTargets: (
    token: string,
    year: number,
    month: number,
    governorate?: string,
    supervisorId?: string,
    repId?: string
  ) => {
    const params = new URLSearchParams({ year: String(year), month: String(month) });
    if (governorate) params.append('governorate', governorate);
    if (supervisorId) params.append('supervisorId', supervisorId);
    if (repId) params.append('repId', repId);
    return request<{ targets: MonthlyTarget[]; bonuses?: RepPerformanceBonus[] }>(
      `/api/targets?${params.toString()}`,
      token
    );
  },

  saveTarget: (
    token: string,
    payload: {
      year: number;
      month: number;
      governorate: string;
      repId: string;
      category: TargetCategory;
      monthlyTarget: number;
    }
  ) =>
    request<{ target: MonthlyTarget }>('/api/targets', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveTargetsBulk: (
    token: string,
    payload: {
      year: number;
      month: number;
      governorate: string;
      repId: string;
      items: {
        category: TargetCategory;
        monthlyTarget: number;
        importedMonthlySales?: number;
      }[];
    }
  ) =>
    request<{ targets: MonthlyTarget[] }>('/api/targets/bulk', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importTargetsExcel: (
    token: string,
    payload: {
      year: number;
      month: number;
      governorate: string;
      rows: ExcelTargetImportRow[];
    }
  ) =>
    request<{
      importedReps: number;
      savedTargets: number;
      savedBonuses: number;
      unmatchedReps: string[];
      governorate: string;
    }>('/api/targets/import-excel', token, {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: HEAVY_API_TIMEOUT_MS,
    }),

  saveRepBonus: (
    token: string,
    payload: {
      year: number;
      month: number;
      governorate: string;
      repId: string;
      incentiveAmount: number;
      monetaryTarget: number;
      monetarySales: number;
      requiredShops: number;
      soldShops: number;
      confirmProductName: string;
      confirmCustomersTarget: number;
      confirmCustomersSold: number;
    }
  ) =>
    request<{ bonus: RepPerformanceBonus }>('/api/rep-bonuses', token, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getWorkingDays: (token: string, year: number, month: number, governorate?: string) => {
    const params = new URLSearchParams({ year: String(year), month: String(month) });
    if (governorate) params.append('governorate', governorate);
    return request<{ workingDays: WorkingDays[] }>(`/api/working-days?${params.toString()}`, token);
  },

  saveWorkingDays: (
    token: string,
    payload: {
      year: number;
      month: number;
      governorate: string;
      workingDays: number;
    }
  ) =>
    request<{ workingDays: WorkingDays }>('/api/working-days', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveWorkingDaysBulk: (
    token: string,
    payload: {
      year: number;
      month: number;
      workingDays: number;
      governorates?: string[];
    }
  ) =>
    request<{ workingDays: WorkingDays[]; count: number }>('/api/working-days/bulk', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
