import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Check, FileDown, FileSpreadsheet, Upload, X } from 'lucide-react';
import { formatIqd, formatNumber } from '../lib/format';
import { api } from '../services/apiClient';
import {
  ExcelTargetImportRow,
  Governorate,
  GovernorateConfig,
  TARGET_CATEGORIES,
  TargetCategory,
  getGovernorateLabel,
  getGovernorateNames,
} from '../types';

interface TargetsExcelImportModalProps {
  open: boolean;
  token: string;
  defaultYear: number;
  defaultMonth: number;
  defaultGovernorate: Governorate;
  governorates?: GovernorateConfig[];
  onClose: () => void;
  onImported: (info: {
    year: number;
    month: number;
    governorate: Governorate;
    message: string;
  }) => Promise<void>;
}

const MONTH_NAMES = [
  'January (1)',
  'February (2)',
  'March (3)',
  'April (4)',
  'May (5)',
  'June (6)',
  'July (7)',
  'August (8)',
  'September (9)',
  'October (10)',
  'November (11)',
  'December (12)',
];

function toLatinDigits(val: unknown): string {
  return String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim();
}

function parseExcelNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, val) : undefined;
  const cleaned = toLatinDigits(val).replace(/,/g, '').replace(/[^\d.-]/g, '');
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.max(0, n) : undefined;
}

function normalizeCategoryName(raw: unknown): TargetCategory | null {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const mapped = cleaned === 'خضراوات مجمدة وفنكر' ? 'خضراوات مجمدة و فنكر' : cleaned;
  return TARGET_CATEGORIES.includes(mapped as TargetCategory)
    ? (mapped as TargetCategory)
    : null;
}

function getCellValue(row: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const normCand = cand.trim().replace(/\s+/g, ' ').toLowerCase();
    const hit = keys.find((k) => k.trim().replace(/\s+/g, ' ').toLowerCase() === normCand);
    if (hit !== undefined && row[hit] !== '' && row[hit] !== undefined && row[hit] !== null) {
      return row[hit];
    }
  }
  return undefined;
}

export const TargetsExcelImportModal: React.FC<TargetsExcelImportModalProps> = ({
  open,
  token,
  defaultYear,
  defaultMonth,
  defaultGovernorate,
  governorates = [],
  onClose,
  onImported,
}) => {
  const govNames = useMemo(() => getGovernorateNames(governorates), [governorates]);
  const [year, setYear] = useState<number>(defaultYear);
  const [month, setMonth] = useState<number>(defaultMonth);
  const [governorate, setGovernorate] = useState<Governorate>(defaultGovernorate);
  const [rows, setRows] = useState<ExcelTargetImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setYear(defaultYear);
    setMonth(defaultMonth);
    setGovernorate(defaultGovernorate);
    setRows([]);
    setFileName('');
    setParseError(null);
  }, [open, defaultYear, defaultMonth, defaultGovernorate]);

  if (!open) return null;

  const uniqueRepsCount = new Set(rows.map((r) => r.repName)).size;

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        'اسم المندوب': 'بكر بدران',
        'الصنف': 'لبن',
        'الهدف الشهري': 529,
        'المبيعات الشهرية': 176,
        'الحوافز لحد الان': 538500,
        'تاركت ديناري شهري': 105370088,
        'مبيعات ديناري شهري': 83431580,
        'مطلوب تبيع لعدد محلات': 97,
        'تم بيع لعدد محلات': 79,
        'اسم المنتج التأكيدي': 'جبن اماه 200 غم',
        'تاركت زبائن شهري': 29,
        'تم بيع لهم': 3,
      },
      {
        'اسم المندوب': 'بكر بدران',
        'الصنف': 'قشطة',
        'الهدف الشهري': 6343,
        'المبيعات الشهرية': 4662,
        'الحوافز لحد الان': 538500,
        'تاركت ديناري شهري': 105370088,
        'مبيعات ديناري شهري': 83431580,
        'مطلوب تبيع لعدد محلات': 97,
        'تم بيع لعدد محلات': 79,
        'اسم المنتج التأكيدي': 'جبن اماه 200 غم',
        'تاركت زبائن شهري': 29,
        'تم بيع لهم': 3,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الأهداف والمبيعات');
    XLSX.writeFile(wb, 'kallah-iraq-targets-sales-template.xlsx');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setParseError(null);
    setRows([]);
    setFileName('');
    if (!file) return;

    if (file.size > 8 * 1024 * 1024) {
      setParseError('حجم الملف كبير جداً. الحد الأقصى هو 8 ميجابايت.');
      return;
    }

    setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) {
        setParseError('ملف Excel فارغ ولا يحتوي على أي ورقة عمل.');
        return;
      }
      const sheet = workbook.Sheets[firstSheet];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const parsed: ExcelTargetImportRow[] = [];
      let lastRepName = '';

      for (const raw of rawRows) {
        const repVal = toLatinDigits(
          getCellValue(raw, ['اسم المندوب', 'المندوب', 'RepName', 'Rep'])
        );
        const category = normalizeCategoryName(
          getCellValue(raw, ['الصنف', 'الفئة', 'Category'])
        );
        if (!category) continue;

        const repName = repVal || lastRepName;
        if (!repName) continue;
        lastRepName = repName;

        const monthlyTarget =
          parseExcelNumber(
            getCellValue(raw, ['الهدف الشهري', 'الهدف', 'التاركت الشهري', 'MonthlyTarget'])
          ) ?? 0;
        const monthlySales =
          parseExcelNumber(
            getCellValue(raw, ['المبيعات الشهرية', 'المبيعات', 'MonthlySales'])
          ) ?? 0;

        const incentiveAmount = parseExcelNumber(
          getCellValue(raw, ['الحوافز لحد الان', 'الحوافز لحد الآن', 'الحوافز', 'Incentives'])
        );
        const monetaryTarget = parseExcelNumber(
          getCellValue(raw, ['تاركت ديناري شهري', 'التاركت الديناري الشهري', 'MonetaryTarget'])
        );
        const monetarySales = parseExcelNumber(
          getCellValue(raw, ['مبيعات ديناري شهري', 'المبيعات الدينارية الشهرية', 'MonetarySales'])
        );
        const requiredShops = parseExcelNumber(
          getCellValue(raw, ['مطلوب تبيع لعدد محلات', 'عدد المحلات المطلوب', 'RequiredShops'])
        );
        const soldShops = parseExcelNumber(
          getCellValue(raw, ['تم بيع لعدد محلات', 'المحلات المباع لها', 'SoldShops'])
        );
        const confirmProductRaw = getCellValue(raw, [
          'اسم المنتج التأكيدي',
          'المنتج التأكيدي',
          'ConfirmProduct',
        ]);
        const confirmProductName =
          confirmProductRaw !== undefined ? toLatinDigits(confirmProductRaw).slice(0, 120) : undefined;
        const confirmCustomersTarget = parseExcelNumber(
          getCellValue(raw, ['تاركت زبائن شهري', 'تاركت الزبائن', 'ConfirmCustomersTarget'])
        );
        const confirmCustomersSold = parseExcelNumber(
          getCellValue(raw, ['تم بيع لهم', 'عدد الزبائن المباع لهم', 'ConfirmCustomersSold'])
        );

        parsed.push({
          repName,
          category,
          monthlyTarget,
          monthlySales,
          incentiveAmount,
          monetaryTarget,
          monetarySales,
          requiredShops,
          soldShops,
          confirmProductName,
          confirmCustomersTarget,
          confirmCustomersSold,
        });
      }

      if (parsed.length === 0) {
        setParseError(
          'لم يتم العثور على صفوف صالحة. تأكد من وجود أعمدة: "اسم المندوب"، "الصنف"، "الهدف الشهري"، "المبيعات الشهرية".'
        );
        return;
      }

      setRows(parsed);
    } catch {
      setParseError('تعذر قراءة الملف. تأكد من أنه ملف Excel صالح (.xlsx أو .xls).');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rows.length === 0) return;
    setImporting(true);
    setParseError(null);
    try {
      const res = await api.importTargetsExcel(token, {
        year,
        month,
        governorate,
        rows,
      });
      const unmatchedMsg =
        res.unmatchedReps.length > 0
          ? ` (أسماء لم تطابق مندوبي المحافظة: ${res.unmatchedReps.slice(0, 5).join('، ')})`
          : '';
      const msg = `تم رفع أهداف ومبيعات وحوافز ${formatNumber(res.importedReps)} مندوب (${formatNumber(
        res.savedTargets
      )} سجل صنف) لمحافظة ${getGovernorateLabel(governorate, governorates)} بنجاح.${unmatchedMsg}`;
      await onImported({ year, month, governorate, message: msg });
      onClose();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'تعذر استيراد ملف الأهداف.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-5 sm:p-6 space-y-4 shadow-xl max-h-[92dvh] flex flex-col">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              استيراد الأهداف والمبيعات الشهرية والحوافز من Excel
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto flex-1 pl-1">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>
              الأعمدة المدعومة: اسم المندوب، الصنف، الهدف الشهري، المبيعات الشهرية، الحوافز لحد الان، تاركت ديناري شهري، مبيعات ديناري شهري، مطلوب تبيع لعدد محلات، تم بيع لعدد محلات، اسم المنتج التأكيدي، تاركت زبائن شهري، تم بيع لهم.
            </span>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 font-semibold text-teal-700 dark:text-teal-400 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>تحميل نموذج Excel</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                المحافظة المستهدفة
              </label>
              <select
                value={governorate}
                onChange={(e) => setGovernorate(e.target.value as Governorate)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {govNames.map((g) => (
                  <option key={g} value={g}>
                    {getGovernorateLabel(g, governorates)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                الشهر
              </label>
              <select
                value={month}
                lang="en"
                dir="ltr"
                onChange={(e) => setMonth(parseInt(e.target.value, 10))}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {MONTH_NAMES.map((m, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                السنة
              </label>
              <select
                value={year}
                lang="en"
                dir="ltr"
                onChange={(e) => setYear(parseInt(e.target.value, 10))}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="block border-2 border-dashed border-emerald-300 dark:border-emerald-800 rounded-xl p-5 text-center cursor-pointer hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 transition-colors">
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-emerald-600 mx-auto mb-2" />
            <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
              {fileName || 'اضغط لاختيار ملف Excel (.xlsx / .xls)'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              يتم حفظ الأهداف الشهرية، المبيعات الشهرية، الحوافز، والتاركت الإضافي لكل مندوب تلقائياً
            </div>
          </label>

          {parseError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {parseError}
            </div>
          )}

          {rows.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                <span>
                  تم تحليل {formatNumber(rows.length)} صف لعدد {formatNumber(uniqueRepsCount)} مندوب بنجاح
                </span>
                <span>معاينة أول {Math.min(5, rows.length)} صفوف:</span>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="p-2">المندوب</th>
                      <th className="p-2">الصنف</th>
                      <th className="p-2">الهدف الشهري</th>
                      <th className="p-2">المبيعات الشهرية</th>
                      <th className="p-2">الحوافز</th>
                      <th className="p-2">تاركت ديناري</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.slice(0, 5).map((r, i) => (
                      <tr key={i}>
                        <td className="p-2 font-semibold">{r.repName}</td>
                        <td className="p-2">{r.category}</td>
                        <td dir="ltr" className="p-2 font-mono text-right">
                          {formatNumber(r.monthlyTarget)}
                        </td>
                        <td dir="ltr" className="p-2 font-mono text-right text-teal-700 dark:text-teal-400">
                          {formatNumber(r.monthlySales)}
                        </td>
                        <td dir="ltr" className="p-2 font-mono text-right text-emerald-700 dark:text-emerald-400">
                          {r.incentiveAmount !== undefined ? formatIqd(r.incentiveAmount) : '—'}
                        </td>
                        <td dir="ltr" className="p-2 font-mono text-right">
                          {r.monetaryTarget !== undefined ? formatIqd(r.monetaryTarget) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={importing || rows.length === 0}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{importing ? 'جاري الاستيراد...' : 'اعتماد ورفع الملف'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
