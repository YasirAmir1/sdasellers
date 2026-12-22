import { InvoiceLineItem, Product, TARGET_CATEGORIES, TargetCategory } from '../types';

export function normalizeArabicMatchText(val?: string): string {
  return String(val ?? '')
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

export function normalizeCategoryName(raw?: string): TargetCategory | null {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  const mapped = cleaned === 'خضراوات مجمدة وفنكر' ? 'خضراوات مجمدة و فنكر' : cleaned;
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

export function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function parseInvoiceLocalDateParts(ts?: string): {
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

export function calcDailyTargetValue(monthly: number, workingDays: number): number {
  if (!workingDays || workingDays <= 0) return 0;
  return Math.round((monthly / workingDays) * 100) / 100;
}
