import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, MessageCircle, Printer, X } from 'lucide-react';
import { formatNumber } from '../lib/format';
import {
  buildInvoicePrintHtml,
  buildReceiptPayloadFromInvoice,
  renderInvoiceReceiptPngBlob,
  shareInvoiceImageFileOrFallback,
  triggerBlobDownload,
} from '../lib/invoiceReceiptImage';
import {
  AppUser,
  BusinessSettings,
  Customer,
  GovernorateConfig,
  Invoice,
  Product,
} from '../types';

interface InvoicePrintModalProps {
  invoice: Invoice | null;
  customers?: Customer[];
  products?: Product[];
  users?: AppUser[];
  settings: BusinessSettings | null;
  governorates?: GovernorateConfig[];
  onClose: () => void;
}

export const InvoicePrintModal: React.FC<InvoicePrintModalProps> = ({
  invoice,
  customers = [],
  products = [],
  users = [],
  settings,
  governorates = [],
  onClose,
}) => {
  const [sharingWhatsApp, setSharingWhatsApp] = useState(false);
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const cachedBlobRef = useRef<{ invoiceId: string; blob: Blob } | null>(null);

  const customerById = useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers) map.set(c.id, c);
    return map;
  }, [customers]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const productBySku = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.sku) map.set(p.sku.trim(), p);
    }
    return map;
  }, [products]);

  const receiptPayload = useMemo(() => {
    if (!invoice) return null;
    const customer =
      invoice.customerId !== 'walk_in' ? customerById.get(invoice.customerId) : undefined;
    const repUser = users.find(
      (u) =>
        (invoice.createdByUserId && u.id === invoice.createdByUserId) ||
        (invoice.createdByName &&
          (u.displayName || '').trim() === invoice.createdByName.trim())
    );
    return buildReceiptPayloadFromInvoice({
      invoice,
      customer,
      repUser,
      productById,
      productBySku,
      governorates,
      settings,
    });
  }, [invoice, customerById, users, productById, productBySku, governorates, settings]);

  // Pre-render PNG receipt immediately so navigator.share keeps transient user activation on click
  useEffect(() => {
    if (!invoice || !receiptPayload) {
      cachedBlobRef.current = null;
      return;
    }
    let cancelled = false;
    cachedBlobRef.current = null;
    renderInvoiceReceiptPngBlob(receiptPayload)
      .then((blob) => {
        if (!cancelled) {
          cachedBlobRef.current = { invoiceId: invoice.id, blob };
        }
      })
      .catch(() => {
        // Fallback renders on demand if pre-render fails
      });
    return () => {
      cancelled = true;
    };
  }, [invoice, receiptPayload]);

  if (!invoice || !receiptPayload) return null;

  const imageFilename = `فاتورة-${invoice.invoiceNumber}.png`;

  const getReceiptBlob = async (): Promise<Blob> => {
    if (cachedBlobRef.current && cachedBlobRef.current.invoiceId === invoice.id) {
      return cachedBlobRef.current.blob;
    }
    const blob = await renderInvoiceReceiptPngBlob(receiptPayload);
    cachedBlobRef.current = { invoiceId: invoice.id, blob };
    return blob;
  };

  const handleDownloadImage = async () => {
    setDownloadingImage(true);
    setActionNotice(null);
    try {
      const blob = await getReceiptBlob();
      triggerBlobDownload(blob, imageFilename);
      setActionNotice('تم حفظ صورة الفاتورة بنجاح.');
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'تعذر تحويل الفاتورة إلى صورة.');
    } finally {
      setDownloadingImage(false);
    }
  };

  const handlePrint = () => {
    setActionNotice(null);
    const html = buildInvoicePrintHtml(receiptPayload, invoice.invoiceNumber);
    const htmlBlob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const printUrl = URL.createObjectURL(htmlBlob);

    const a = document.createElement('a');
    a.href = printUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    window.setTimeout(() => URL.revokeObjectURL(printUrl), 60_000);
  };

  const handleWhatsAppShare = async () => {
    setActionNotice(null);
    // Use pre-cached blob synchronously on first tick so iOS/Android navigator.share preserves user gesture
    const cached =
      cachedBlobRef.current && cachedBlobRef.current.invoiceId === invoice.id
        ? cachedBlobRef.current.blob
        : null;

    setSharingWhatsApp(true);
    try {
      const blob = cached || (await getReceiptBlob());
      const res = await shareInvoiceImageFileOrFallback({
        blob,
        filename: imageFilename,
        title: `فاتورة ${receiptPayload.customerName} - ${invoice.invoiceNumber}`,
      });
      if (res.message) setActionNotice(res.message);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'تعذر مشاركة صورة الفاتورة.');
    } finally {
      setSharingWhatsApp(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:inset-auto print:bg-transparent print:backdrop-blur-none print:p-0 print:block print:overflow-visible"
      role="dialog"
      aria-modal="true"
      aria-label="معاينة وطباعة الفاتورة"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md max-h-[95dvh] overflow-y-auto my-auto shadow-2xl print:border-0 print:rounded-none print:shadow-none print:max-h-none print:overflow-visible print:max-w-none print:bg-transparent">
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 sticky top-0 z-10">
          <div className="flex items-center gap-2">
            <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
              معاينة الفاتورة
            </h3>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
              · حراري 55mm
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleWhatsAppShare}
              disabled={sharingWhatsApp}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {sharingWhatsApp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <MessageCircle className="w-3.5 h-3.5" />
              )}
              <span>واتساب (صورة)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadImage}
              disabled={downloadingImage}
              title="حفظ الفاتورة كصورة PNG"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {downloadingImage ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>صورة</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {actionNotice && (
          <div className="no-print mx-3 mt-2.5 px-3 py-2 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-[11px] font-medium text-sky-800 dark:text-sky-200 flex items-start justify-between gap-2 leading-relaxed">
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-sky-600 dark:text-sky-300 shrink-0 cursor-pointer"
              aria-label="إغلاق التنبيه"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="p-3 sm:p-5 bg-slate-100 dark:bg-slate-950 flex justify-center overflow-x-hidden print:p-0 print:bg-transparent print:block print:overflow-visible">
          <div
            id="printable-invoice"
            className="bg-white text-slate-950 border border-slate-200 shadow-sm w-full max-w-[270px] px-2 py-2.5 overflow-hidden flex flex-col font-sans"
          >
            {/* Top Brand Emblem */}
            <div className="flex flex-col items-center justify-center mb-1">
              <svg
                viewBox="0 0 120 74"
                className="w-12 h-8 print:w-10 print:h-7"
                aria-label="شعار مبيعات كالة"
              >
                <path
                  d="M28 24 C42 6, 78 6, 92 22 C77 14, 43 14, 28 24 Z"
                  fill="#c81e2b"
                />
                <ellipse cx="60" cy="36" rx="42" ry="18" fill="#1b8f4c" />
                <text
                  x="60"
                  y="41"
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="16"
                  fontWeight="800"
                  fontFamily="Cairo, Tajawal, sans-serif"
                >
                  مبيعات
                </text>
                <text
                  x="60"
                  y="66"
                  textAnchor="middle"
                  fill="#1b8f4c"
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="Cairo, Tajawal, sans-serif"
                >
                  كالة {receiptPayload.branchLogoName}
                </text>
              </svg>
            </div>

            {/* App & Branch Title */}
            <div className="text-center font-display font-extrabold text-[12px] print:text-[10.5px] text-slate-950 leading-snug mb-1.5">
              تطبيق كالة للمبيعات | {receiptPayload.branchTitle}
            </div>

            {/* Dashed Divider */}
            <div className="border-t border-dashed border-slate-900 mb-1.5" />

            {/* Customer Name + Timestamp */}
            <div className="flex items-start justify-between gap-2 mb-1">
              <div className="font-display font-extrabold text-[13px] print:text-[11px] text-slate-950 leading-snug break-words flex-1 min-w-0">
                {receiptPayload.customerName}
              </div>
              <div
                dir="ltr"
                className="text-left text-[8.5px] print:text-[7.5px] font-mono tabular-nums font-semibold text-slate-800 leading-tight shrink-0 pt-0.5"
              >
                <div>{receiptPayload.dateStr}</div>
                <div>{receiptPayload.timeStr}</div>
              </div>
            </div>

            {/* Rep Name & Customer Code */}
            <div className="flex items-center justify-between gap-2 text-[9.5px] print:text-[8px] text-slate-900 mt-1">
              <div className="truncate">
                <span className="font-bold">المندوب:</span>{' '}
                <span>{receiptPayload.repName}</span>
              </div>
              <div className="tabular-nums shrink-0">
                <span className="font-bold">كود :</span>{' '}
                <span>{receiptPayload.customerCode}</span>
              </div>
            </div>

            {/* Address */}
            <div className="text-[9.5px] print:text-[8px] text-slate-900 mt-0.5 mb-1.5 leading-snug break-words">
              <span className="font-bold">العنوان:</span>{' '}
              <span>{receiptPayload.address}</span>
            </div>

            {/* Items Table (4 columns matching thermal layout) */}
            <div className="w-full overflow-hidden border-t-[1.5px] border-slate-950">
              <table className="w-full text-right border-collapse table-fixed">
                <thead>
                  <tr className="border-b-[1.5px] border-slate-950 text-[9.5px] print:text-[8px] font-extrabold text-slate-950">
                    <th className="py-1.5 px-0.5 text-center w-[8%]">#</th>
                    <th className="py-1.5 px-0.5 text-right w-[44%]">المنتج</th>
                    <th className="py-1.5 px-0.5 text-center w-[23%]">الكمية</th>
                    <th className="py-1.5 px-0.5 text-left w-[25%] leading-tight">
                      <div>السعر</div>
                      <div className="text-[8px] print:text-[7px]">
                        ({receiptPayload.customerType})
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[9.5px] print:text-[8px] text-slate-950">
                  {receiptPayload.items.map((item, idx) => (
                    <tr key={`${item.productName}-${idx}`}>
                      <td className="py-1.5 px-0.5 text-center font-bold tabular-nums align-middle">
                        {idx + 1}
                      </td>
                      <td className="py-1.5 px-0.5 font-bold leading-snug break-words align-middle">
                        {item.productName}
                      </td>
                      <td className="py-1.5 px-0.5 text-center align-middle leading-tight">
                        {item.rowCartons > 0 ? (
                          <>
                            <div className="font-bold whitespace-nowrap">
                              {formatNumber(item.rowCartons)} كارتون
                            </div>
                            <div className="text-[8px] print:text-[6.5px] text-slate-600 tabular-nums whitespace-nowrap">
                              ({formatNumber(item.rowPieces)} قطعة)
                            </div>
                          </>
                        ) : (
                          <div className="font-bold whitespace-nowrap">
                            {formatNumber(item.rowPieces)} قطعة
                          </div>
                        )}
                      </td>
                      <td className="py-1.5 px-0.5 text-left font-bold tabular-nums align-middle whitespace-nowrap">
                        {formatNumber(item.lineTotal)} د.ع
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Grand Total Row */}
            <div className="border-t-[1.5px] border-slate-950 pt-1.5 pb-1 flex items-center justify-between gap-2 text-[13px] print:text-[11px] font-extrabold text-slate-950">
              <span>الإجمالي الكلي</span>
              <span className="tabular-nums">
                {formatNumber(receiptPayload.totalAmount)} د.ع
              </span>
            </div>

            {/* Cartons & Pieces Summary Row */}
            <div className="border-t border-slate-300 py-1.5 flex items-center justify-between gap-2 text-[9px] print:text-[7.5px] font-semibold text-slate-700 tabular-nums">
              <span>
                إجمالي الكراتين:{' '}
                {receiptPayload.totalExactCartons.toLocaleString('en-US-u-nu-latn', {
                  maximumFractionDigits: 2,
                })}{' '}
                كارتون
              </span>
              <span>إجمالي القطع: {formatNumber(receiptPayload.totalPieces)} قطعة</span>
            </div>

            {/* Two Bordered Footer Boxes */}
            <div className="space-y-1 mt-0.5">
              <div className="border border-slate-950 px-1.5 py-1 text-center text-[8.5px] print:text-[7px] font-bold text-slate-950 leading-snug">
                ملاحظة: قد تختلف الكميات أعلاه لنفاد المخزون.
              </div>
              <div className="border border-slate-950 px-1.5 py-1 text-center text-[9.5px] print:text-[8px] font-extrabold text-slate-950 tabular-nums">
                رقم المبيعات: <span dir="ltr">{receiptPayload.salesPhone}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
