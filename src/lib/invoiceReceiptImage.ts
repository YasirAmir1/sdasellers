import { formatNumber } from './format';
import {
  AppUser,
  BusinessSettings,
  Customer,
  GovernorateConfig,
  Invoice,
  Product,
  getGovernorateLabel,
  normalizeGovName,
} from '../types';

export interface ReceiptImageItem {
  productName: string;
  rowCartons: number;
  rowPieces: number;
  lineTotal: number;
}

export interface ReceiptImagePayload {
  branchLogoName: string;
  branchTitle: string;
  customerName: string;
  dateStr: string;
  timeStr: string;
  customerPhone: string;
  repName: string;
  customerCode: string;
  address: string;
  customerType: string;
  items: ReceiptImageItem[];
  totalAmount: number;
  totalExactCartons: number;
  totalPieces: number;
  salesPhone: string;
}

export function formatCustomerDisplayName(rawName: string, customer?: Customer): string {
  if (customer) {
    const shop = (customer.shopName || '').trim();
    const owner = (customer.name || '').trim();
    if (shop && owner) {
      return shop.toLowerCase() === owner.toLowerCase() ? shop : `${shop} (${owner})`;
    }
    if (shop || owner) return shop || owner;
  }
  const trimmed = (rawName || '').trim();
  const parenMatch = trimmed.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (
    parenMatch &&
    parenMatch[1].trim().toLowerCase() === parenMatch[2].trim().toLowerCase()
  ) {
    return parenMatch[1].trim();
  }
  return trimmed;
}

export function formatReceiptDateParts(ts: string | Date | null | undefined): {
  date: string;
  time: string;
} {
  if (!ts) return { date: '—', time: '' };
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  if (Number.isNaN(d.getTime())) return { date: '—', time: '' };
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  let hours = d.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const hoursStr = String(hours).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return {
    date: `${day}/${month}/${year}`,
    time: `${hoursStr}:${minutes}:${seconds} ${ampm}`,
  };
}

export function buildReceiptPayloadFromInvoice(params: {
  invoice: Invoice;
  customer?: Customer;
  repUser?: AppUser;
  productById: Map<string, Product>;
  productBySku: Map<string, Product>;
  governorates?: GovernorateConfig[];
  settings?: BusinessSettings | null;
}): ReceiptImagePayload {
  const {
    invoice,
    customer,
    repUser,
    productById,
    productBySku,
    governorates = [],
    settings = null,
  } = params;

  const customerGov = normalizeGovName(customer?.zone, governorates);
  const repGov = normalizeGovName(repUser?.assignedZone, governorates);
  const invoiceGov = normalizeGovName(invoice.zone, governorates);
  const effectiveGovName =
    customerGov ||
    repGov ||
    invoiceGov ||
    (customer?.zone || '').trim() ||
    (invoice.zone || '').trim();

  const matchedGovConfig = governorates.find(
    (g) =>
      (effectiveGovName &&
        (g.name === effectiveGovName ||
          g.label === effectiveGovName ||
          normalizeGovName(g.name, governorates) === effectiveGovName)) ||
      (invoice.zone && (g.label === invoice.zone || g.name === invoice.zone))
  );
  const displayZone = getGovernorateLabel(effectiveGovName || invoice.zone, governorates);

  const rawBranchName = matchedGovConfig?.branchName?.trim() || '';
  const branchTitle = rawBranchName
    ? rawBranchName.includes('كالة')
      ? rawBranchName
      : `كالة ${rawBranchName}`
    : displayZone
    ? `كالة فرع ${displayZone}`
    : settings?.businessName?.trim() || 'كالة للمبيعات';

  const displayCustomerName = formatCustomerDisplayName(invoice.customerName, customer);
  const customerCode =
    customer?.customerCode?.trim() ||
    (invoice.customerId !== 'walk_in' ? invoice.customerId.slice(0, 8) : '—');
  const customerType = customer?.customerType?.trim() || 'مفرد';
  const customerPhone = customer?.phone?.trim() || '';
  const customerAddress =
    customer?.addressNote?.trim() || customer?.location?.trim() || displayZone || '—';
  const salesPhone =
    matchedGovConfig?.phone?.trim() || settings?.businessPhone?.trim() || '07718458337';
  const dateParts = formatReceiptDateParts(invoice.createdAt);

  let totalExactCartonsRaw = 0;
  let totalPieces = 0;

  const items: ReceiptImageItem[] = invoice.items.map((item) => {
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
    const exactCartons =
      rowCartons > 0 ? rowCartons : upc > 1 ? rowPieces / upc : rowCartons;

    totalExactCartonsRaw += exactCartons;
    totalPieces += rowPieces;

    return {
      productName: item.productName,
      rowCartons,
      rowPieces,
      lineTotal: item.lineTotal,
    };
  });

  return {
    branchLogoName: matchedGovConfig?.name || effectiveGovName || 'العراق',
    branchTitle,
    customerName: displayCustomerName,
    dateStr: dateParts.date,
    timeStr: dateParts.time,
    customerPhone,
    repName: invoice.createdByName || '—',
    customerCode,
    address: customerAddress,
    customerType,
    items,
    totalAmount: invoice.totalAmount,
    totalExactCartons: Math.round(totalExactCartonsRaw * 100) / 100,
    totalPieces,
    salesPhone,
  };
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

export async function renderInvoiceReceiptPngBlob(
  data: ReceiptImagePayload
): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font loading rejections and proceed with fallback system fonts
    }
  }

  const width = 560;
  const padX = 22;
  const innerW = width - padX * 2;
  const fontDisplay = "'Cairo', 'Tajawal', Arial, sans-serif";
  const fontSans = "'Tajawal', 'Cairo', Arial, sans-serif";
  const fontMono = "'IBM Plex Mono', 'Tajawal', monospace";

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('تعذر تهيئة أداة رسم صورة الفاتورة.');
  }

  const colHashW = Math.round(innerW * 0.08);
  const colNameW = Math.round(innerW * 0.44);
  const colQtyW = Math.round(innerW * 0.23);

  mctx.font = `800 22px ${fontDisplay}`;
  const headerTitle = `تطبيق كالة للمبيعات | ${data.branchTitle}`;
  const headerLines = wrapLines(mctx, headerTitle, innerW);

  mctx.font = `800 23px ${fontDisplay}`;
  const dateColW = 136;
  const custTitleLines = wrapLines(
    mctx,
    data.customerName,
    innerW - dateColW - 12
  );

  mctx.font = `600 17px ${fontSans}`;
  const addressLines = wrapLines(mctx, `العنوان: ${data.address}`, innerW);

  mctx.font = `700 17px ${fontSans}`;
  const measuredRows = data.items.map((item) => {
    const nameLines = wrapLines(mctx, item.productName, colNameW - 12);
    const qtyLinesCount = item.rowCartons > 0 ? 2 : 1;
    const contentH = Math.max(nameLines.length * 24, qtyLinesCount * 22);
    const rowH = Math.max(46, contentH + 16);
    return { item, nameLines, rowH };
  });

  mctx.font = `700 16px ${fontSans}`;
  const noteText = 'ملاحظة: قد تختلف الكميات أعلاه لنفاد المخزون.';
  const noteLines = wrapLines(mctx, noteText, innerW - 24);

  const logoBlockH = 92;
  const headerBlockH = headerLines.length * 30 + 14;
  const custBlockH = Math.max(custTitleLines.length * 30, 44) + 8;
  const repRowH = 28;
  const addrBlockH = addressLines.length * 24 + 14;
  const tableHeaderH = 54;
  const rowsTotalH = measuredRows.reduce((s, r) => s + r.rowH, 0);
  const totalRowH = 52;
  const summaryRowH = 38;
  const noteBoxH = noteLines.length * 24 + 16;
  const salesBoxH = 40;
  const totalHeight =
    20 +
    logoBlockH +
    headerBlockH +
    14 +
    custBlockH +
    repRowH +
    addrBlockH +
    tableHeaderH +
    rowsTotalH +
    totalRowH +
    summaryRowH +
    noteBoxH +
    10 +
    salesBoxH +
    24;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر إنشاء صورة الفاتورة.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, totalHeight);
  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';

  let y = 20;

  // 1. Logo
  const cx = width / 2;
  ctx.save();
  ctx.fillStyle = '#c81e2b';
  ctx.beginPath();
  ctx.moveTo(cx - 40, y + 26);
  ctx.bezierCurveTo(cx - 20, y + 4, cx + 20, y + 4, cx + 40, y + 24);
  ctx.bezierCurveTo(cx + 20, y + 14, cx - 20, y + 14, cx - 40, y + 26);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1b8f4c';
  ctx.beginPath();
  ctx.ellipse(cx, y + 40, 52, 22, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 20px ${fontDisplay}`;
  ctx.textAlign = 'center';
  ctx.fillText('مبيعات', cx, y + 41);

  ctx.fillStyle = '#1b8f4c';
  ctx.font = `700 14px ${fontDisplay}`;
  ctx.fillText(`كالة ${data.branchLogoName}`, cx, y + 76);
  ctx.restore();
  y += logoBlockH;

  // 2. Header Title
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 22px ${fontDisplay}`;
  ctx.textAlign = 'center';
  for (const line of headerLines) {
    ctx.fillText(line, cx, y + 15);
    y += 30;
  }
  y += 14;

  // 3. Dashed Divider
  ctx.save();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();
  ctx.restore();
  y += 14;

  // 4. Customer Name + Timestamp
  const rightX = width - padX;
  const leftX = padX;

  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1e293b';
  ctx.font = `600 15px ${fontMono}`;
  ctx.fillText(data.dateStr, leftX, y + 11);
  if (data.timeStr) {
    ctx.fillText(data.timeStr, leftX, y + 31);
  }
  ctx.restore();

  ctx.fillStyle = '#0f172a';
  ctx.font = `800 23px ${fontDisplay}`;
  ctx.textAlign = 'right';
  let custLineY = y + 14;
  for (const line of custTitleLines) {
    ctx.fillText(line, rightX, custLineY);
    custLineY += 30;
  }
  y += Math.max(custTitleLines.length * 30, 44) + 8;

  // 5. Rep Name & Customer Code
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 17px ${fontSans}`;
  ctx.textAlign = 'right';
  ctx.fillText(`المندوب: ${data.repName}`, rightX, y + 12);

  ctx.textAlign = 'left';
  ctx.fillText(`كود : ${data.customerCode}`, leftX, y + 12);
  y += repRowH;

  // 7. Address
  ctx.textAlign = 'right';
  ctx.font = `700 17px ${fontSans}`;
  for (const line of addressLines) {
    ctx.fillText(line, rightX, y + 12);
    y += 24;
  }
  y += 14;

  // 8. Table Header
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  const colHashRight = rightX;
  const colNameRight = colHashRight - colHashW;
  const colQtyCenter = colNameRight - colNameW - colQtyW / 2;
  const colPriceLeft = leftX;

  ctx.fillStyle = '#0f172a';
  ctx.font = `800 17px ${fontDisplay}`;
  ctx.textAlign = 'center';
  ctx.fillText('#', colHashRight - colHashW / 2, y + tableHeaderH / 2);

  ctx.textAlign = 'right';
  ctx.fillText('المنتج', colNameRight - 4, y + tableHeaderH / 2);

  ctx.textAlign = 'center';
  ctx.fillText('الكمية', colQtyCenter, y + tableHeaderH / 2);

  ctx.textAlign = 'left';
  ctx.fillText('السعر', colPriceLeft, y + 18);
  ctx.font = `700 14px ${fontSans}`;
  ctx.fillText(`(${data.customerType})`, colPriceLeft, y + 38);

  y += tableHeaderH;

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  // 9. Table Rows
  measuredRows.forEach(({ item, nameLines, rowH }, idx) => {
    const rowMidY = y + rowH / 2;

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 17px ${fontSans}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(idx + 1), colHashRight - colHashW / 2, rowMidY);

    ctx.textAlign = 'right';
    ctx.font = `700 17px ${fontSans}`;
    const nameBlockH = nameLines.length * 24;
    let nameY = rowMidY - nameBlockH / 2 + 12;
    for (const line of nameLines) {
      ctx.fillText(line, colNameRight - 4, nameY);
      nameY += 24;
    }

    ctx.textAlign = 'center';
    if (item.rowCartons > 0) {
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 17px ${fontSans}`;
      ctx.fillText(`${formatNumber(item.rowCartons)} كارتون`, colQtyCenter, rowMidY - 10);
      ctx.fillStyle = '#475569';
      ctx.font = `600 14px ${fontSans}`;
      ctx.fillText(`(${formatNumber(item.rowPieces)} قطعة)`, colQtyCenter, rowMidY + 12);
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 17px ${fontSans}`;
      ctx.fillText(`${formatNumber(item.rowPieces)} قطعة`, colQtyCenter, rowMidY);
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 17px ${fontSans}`;
    ctx.textAlign = 'left';
    ctx.fillText(`${formatNumber(item.lineTotal)} د.ع`, colPriceLeft, rowMidY);

    y += rowH;

    if (idx < measuredRows.length - 1) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(width - padX, y);
      ctx.stroke();
    }
  });

  // 10. Grand Total
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `800 24px ${fontDisplay}`;
  ctx.textAlign = 'right';
  ctx.fillText('الإجمالي الكلي', rightX, y + totalRowH / 2);

  ctx.textAlign = 'left';
  ctx.fillText(`${formatNumber(data.totalAmount)} د.ع`, leftX, y + totalRowH / 2);
  y += totalRowH;

  // 11. Cartons & Pieces Summary
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  ctx.fillStyle = '#334155';
  ctx.font = `600 15.5px ${fontSans}`;
  ctx.textAlign = 'right';
  const cartonsLabel = data.totalExactCartons.toLocaleString('en-US-u-nu-latn', {
    maximumFractionDigits: 2,
  });
  ctx.fillText(`إجمالي الكراتين: ${cartonsLabel} كارتون`, rightX, y + summaryRowH / 2);
  ctx.textAlign = 'left';
  ctx.fillText(`إجمالي القطع: ${formatNumber(data.totalPieces)} قطعة`, leftX, y + summaryRowH / 2);
  y += summaryRowH;

  // 12. Footer Boxes
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(padX, y, innerW, noteBoxH);
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 16px ${fontSans}`;
  ctx.textAlign = 'center';
  let noteY = y + 20;
  for (const line of noteLines) {
    ctx.fillText(line, cx, noteY);
    noteY += 24;
  }
  y += noteBoxH + 10;

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(padX, y, innerW, salesBoxH);
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 17px ${fontDisplay}`;
  ctx.textAlign = 'center';
  ctx.fillText(`رقم المبيعات: ${data.salesPhone}`, cx, y + salesBoxH / 2 + 1);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('فشل تحويل الفاتورة إلى صورة PNG.'));
      },
      'image/png',
      1
    );
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareInvoiceImageFileOrFallback(params: {
  blob: Blob;
  filename: string;
  title: string;
}): Promise<{ status: 'shared' | 'cancelled' | 'copied_and_downloaded' | 'downloaded'; message: string }> {
  const { blob, filename, title } = params;
  const file = new File([blob], filename, { type: 'image/png' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        files: [file],
        title,
      });
      return {
        status: 'shared',
        message: 'تمت مشاركة صورة الفاتورة بنجاح.',
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { status: 'cancelled', message: '' };
      }
      // Fall through if iframe blocks Web Share API
    }
  }

  let copied = false;
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    } catch {
      copied = false;
    }
  }

  triggerBlobDownload(blob, filename);

  // Open WhatsApp Web/App without pre-filling text so the user sends the image directly
  const a = document.createElement('a');
  a.href = 'https://wa.me/';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  return {
    status: copied ? 'copied_and_downloaded' : 'downloaded',
    message: copied
      ? 'تم تحويل الفاتورة إلى صورة ونسخها للحافظة وتنزيلها؛ الصق الصورة (Ctrl+V) أو أرفقها مباشرة داخل واتساب.'
      : 'تم تحويل الفاتورة إلى صورة وتنزيلها على جهازك؛ أرفق الصورة مباشرة داخل محادثة واتساب.',
  };
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildInvoicePrintHtml(
  data: ReceiptImagePayload,
  invoiceNumber: string
): string {
  const cartonsLabel = data.totalExactCartons.toLocaleString('en-US-u-nu-latn', {
    maximumFractionDigits: 2,
  });

  // Compute exact portrait receipt height in mm so browsers do NOT fall back to A4
  // (CSS `@page { size: 55mm auto; }` is invalid in Chromium and forces A4 fallback).
  const headerWrappedLines = Math.max(1, Math.ceil((data.branchTitle.length + 22) / 26));
  const custWrappedLines = Math.max(1, Math.ceil(data.customerName.length / 20));
  const addrWrappedLines = Math.max(1, Math.ceil((data.address.length + 9) / 28));
  const itemsHeightMm = data.items.reduce((sum, item) => {
    const nameLines = Math.max(1, Math.ceil(item.productName.length / 15));
    const qtyLines = item.rowCartons > 0 ? 2 : 1;
    const rowLines = Math.max(nameLines, qtyLines);
    return sum + 3.2 + rowLines * 3.8;
  }, 0);
  const baseHeightMm =
    56 +
    (headerWrappedLines - 1) * 4 +
    (custWrappedLines - 1) * 4.2 +
    (addrWrappedLines - 1) * 3.5;
  const pageHeightMm = Math.max(85, Math.ceil(baseHeightMm + itemsHeightMm + 14));

  const rowsHtml = data.items
    .map((item, idx) => {
      const qtyHtml =
        item.rowCartons > 0
          ? `<div class="qty-main">${escapeHtml(formatNumber(item.rowCartons))} كارتون</div><div class="qty-sub">(${escapeHtml(formatNumber(item.rowPieces))} قطعة)</div>`
          : `<div class="qty-main">${escapeHtml(formatNumber(item.rowPieces))} قطعة</div>`;
      return `
        <tr>
          <td class="col-num">${idx + 1}</td>
          <td class="col-name">${escapeHtml(item.productName)}</td>
          <td class="col-qty">${qtyHtml}</td>
          <td class="col-price">${escapeHtml(formatNumber(item.lineTotal))} د.ع</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>فاتورة ${escapeHtml(invoiceNumber)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800&family=Tajawal:wght@500;700;800&display=swap" rel="stylesheet" />
  <style>
    @page {
      size: 55mm ${pageHeightMm}mm;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #f1f5f9;
      color: #020617;
      font-family: 'Tajawal', 'Cairo', Tahoma, Arial, sans-serif;
      direction: rtl;
    }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 10px 12px;
      background: #0f172a;
      color: #ffffff;
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .toolbar button {
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-family: 'Cairo', 'Tajawal', sans-serif;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-print {
      background: #0f766e;
      color: #ffffff;
    }
    .btn-close {
      background: #334155;
      color: #ffffff;
    }
    .sheet-wrap {
      display: flex;
      justify-content: center;
      padding: 12px 8px 24px;
    }
    .receipt {
      width: 55mm;
      max-width: 100%;
      background: #ffffff;
      padding: 2mm;
      border: 1px solid #cbd5e1;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
    }
    .logo-wrap {
      display: flex;
      justify-content: center;
      margin-bottom: 3px;
    }
    .logo-wrap svg {
      width: 44px;
      height: 28px;
    }
    .header-title {
      text-align: center;
      font-family: 'Cairo', 'Tajawal', sans-serif;
      font-weight: 800;
      font-size: 10.5px;
      line-height: 1.35;
      margin-bottom: 5px;
    }
    .dashed-sep {
      border-top: 1px dashed #020617;
      margin-bottom: 5px;
    }
    .cust-row {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 4px;
    }
    .cust-name {
      font-family: 'Cairo', 'Tajawal', sans-serif;
      font-weight: 800;
      font-size: 11px;
      line-height: 1.3;
      word-break: break-word;
      flex: 1;
      min-width: 0;
    }
    .dt-box {
      direction: ltr;
      text-align: left;
      font-size: 7.5px;
      font-weight: 700;
      line-height: 1.25;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }
    .meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 8px;
      margin-top: 3px;
    }
    .addr-row {
      font-size: 8px;
      line-height: 1.3;
      margin: 2px 0 5px;
      word-break: break-word;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      border-top: 1.5px solid #020617;
    }
    thead tr {
      border-bottom: 1.5px solid #020617;
      font-size: 8px;
      font-weight: 800;
    }
    th, td {
      padding: 4px 2px;
      vertical-align: middle;
    }
    tbody tr {
      border-bottom: 1px solid #e2e8f0;
      font-size: 8px;
    }
    .col-num {
      width: 8%;
      text-align: center;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .col-name {
      width: 44%;
      text-align: right;
      font-weight: 700;
      line-height: 1.3;
      word-break: break-word;
    }
    .col-qty {
      width: 23%;
      text-align: center;
      line-height: 1.2;
    }
    .qty-main {
      font-weight: 700;
      white-space: nowrap;
    }
    .qty-sub {
      font-size: 6.5px;
      color: #475569;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .col-price {
      width: 25%;
      text-align: left;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .price-type {
      font-size: 7px;
      font-weight: 700;
    }
    .total-row {
      border-top: 1.5px solid #020617;
      padding: 5px 0 4px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: 'Cairo', 'Tajawal', sans-serif;
      font-size: 11px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
    }
    .summary-row {
      border-top: 1px solid #cbd5e1;
      padding: 4px 0 5px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 7.5px;
      font-weight: 700;
      color: #334155;
      font-variant-numeric: tabular-nums;
    }
    .footer-box {
      border: 1px solid #020617;
      padding: 3px 4px;
      text-align: center;
      font-size: 7.5px;
      font-weight: 700;
      line-height: 1.3;
      margin-top: 3px;
    }
    .sales-box {
      font-size: 8.5px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
    }
    @media print {
      html, body {
        background: #ffffff !important;
        width: 55mm !important;
        min-width: 55mm !important;
        max-width: 55mm !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .toolbar {
        display: none !important;
      }
      .sheet-wrap {
        padding: 0 !important;
        margin: 0 !important;
        width: 55mm !important;
        display: block !important;
      }
      .receipt {
        width: 55mm !important;
        max-width: 55mm !important;
        border: none !important;
        box-shadow: none !important;
        padding: 1.5mm !important;
        margin: 0 !important;
        break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <button type="button" class="btn-print" onclick="window.print()">طباعة الفاتورة</button>
    <button type="button" class="btn-close" onclick="window.close()">إغلاق</button>
  </div>
  <div class="sheet-wrap">
    <div class="receipt">
      <div class="logo-wrap">
        <svg viewBox="0 0 120 74" aria-label="شعار مبيعات كالة">
          <path d="M28 24 C42 6, 78 6, 92 22 C77 14, 43 14, 28 24 Z" fill="#c81e2b" />
          <ellipse cx="60" cy="36" rx="42" ry="18" fill="#1b8f4c" />
          <text x="60" y="41" text-anchor="middle" fill="#ffffff" font-size="16" font-weight="800" font-family="Cairo, Tajawal, sans-serif">مبيعات</text>
          <text x="60" y="66" text-anchor="middle" fill="#1b8f4c" font-size="11" font-weight="700" font-family="Cairo, Tajawal, sans-serif">كالة ${escapeHtml(data.branchLogoName)}</text>
        </svg>
      </div>
      <div class="header-title">تطبيق كالة للمبيعات | ${escapeHtml(data.branchTitle)}</div>
      <div class="dashed-sep"></div>
      <div class="cust-row">
        <div class="cust-name">${escapeHtml(data.customerName)}</div>
        <div class="dt-box">
          <div>${escapeHtml(data.dateStr)}</div>
          <div>${escapeHtml(data.timeStr)}</div>
        </div>
      </div>
      <div class="meta-row">
        <div><strong>المندوب:</strong> ${escapeHtml(data.repName)}</div>
        <div><strong>كود :</strong> ${escapeHtml(data.customerCode)}</div>
      </div>
      <div class="addr-row"><strong>العنوان:</strong> ${escapeHtml(data.address)}</div>
      <table>
        <thead>
          <tr>
            <th class="col-num">#</th>
            <th class="col-name">المنتج</th>
            <th class="col-qty">الكمية</th>
            <th class="col-price">
              <div>السعر</div>
              <div class="price-type">(${escapeHtml(data.customerType)})</div>
            </th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
      <div class="total-row">
        <span>الإجمالي الكلي</span>
        <span>${escapeHtml(formatNumber(data.totalAmount))} د.ع</span>
      </div>
      <div class="summary-row">
        <span>إجمالي الكراتين: ${escapeHtml(cartonsLabel)} كارتون</span>
        <span>إجمالي القطع: ${escapeHtml(formatNumber(data.totalPieces))} قطعة</span>
      </div>
      <div class="footer-box">ملاحظة: قد تختلف الكميات أعلاه لنفاد المخزون.</div>
      <div class="footer-box sales-box">رقم المبيعات: <span dir="ltr">${escapeHtml(data.salesPhone)}</span></div>
    </div>
  </div>
  <script>
    (function () {
      var printed = false;
      function runPrint() {
        if (printed) return;
        printed = true;
        try { window.focus(); } catch (e) {}
        try { window.print(); } catch (e) {}
      }
      var ready = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
      Promise.race([ready, new Promise(function (r) { setTimeout(r, 450); })]).then(function () {
        setTimeout(runPrint, 120);
      });
    })();
  </script>
</body>
</html>`;
}

