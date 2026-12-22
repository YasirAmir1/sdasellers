import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Download,
  LayoutGrid,
  ShieldCheck,
  Table2,
  User,
} from 'lucide-react';
import { downloadCsv } from '../lib/format';
import { TargetCategory } from '../types';

export interface CategoryPerformanceRow {
  category: TargetCategory;
  index: number;
  dailyTargetKg: number;
  dailySalesKg: number;
  dailyPct: number;
  monthlyTargetKg: number;
  monthlySalesKg: number;
  monthlyRemainingKg: number;
  monthlyPct: number;
}

export interface PersonPerformanceSummary {
  id: string;
  kind: 'supervisor' | 'rep';
  name: string;
  governorateLabel: string;
  subtitle?: string;
  workingDays: number;
  dailyInvoicesCount: number;
  monthlyInvoicesCount: number;
  rows: CategoryPerformanceRow[];
  totals: {
    dailyTargetKg: number;
    dailySalesKg: number;
    dailyRemainingKg: number;
    dailyPct: number;
    monthlyTargetKg: number;
    monthlySalesKg: number;
    monthlyRemainingKg: number;
    monthlyPct: number;
  };
}

type ViewMode = 'table' | 'list';
type SortMode = 'default' | 'monthlyTargetDesc' | 'monthlySalesDesc' | 'remainingDesc' | 'monthlyPctDesc';

export function formatKgValue(val: number): string {
  const safe = Number.isFinite(val) ? Math.round(val) : 0;
  return safe.toLocaleString('en-US-u-nu-latn', { maximumFractionDigits: 0 });
}

export function formatPct(val: number): string {
  const safe = Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
  return `${safe}%`;
}

function getPctBadgeClass(pct: number, hasTarget: boolean): string {
  if (!hasTarget) {
    return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
  }
  if (pct >= 100) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800';
  }
  if (pct >= 75) {
    return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700';
  }
  return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900';
}

interface PerformanceTargetsTableCardProps {
  person: PersonPerformanceSummary;
  selectedDateLabel: string;
  selectedMonthLabel: string;
  hideExport?: boolean;
}

export const PerformanceTargetsTableCard: React.FC<PerformanceTargetsTableCardProps> = ({
  person,
  selectedDateLabel,
  selectedMonthLabel,
  hideExport = false,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [sortMode, setSortMode] = useState<SortMode>('default');

  const isSupervisor = person.kind === 'supervisor';
  const hasDailyTarget = person.totals.dailyTargetKg > 0;
  const dailyAchieved = hasDailyTarget && person.totals.dailySalesKg >= person.totals.dailyTargetKg;

  const sortedRows = useMemo(() => {
    const copy = [...person.rows];
    switch (sortMode) {
      case 'monthlyTargetDesc':
        return copy.sort((a, b) => b.monthlyTargetKg - a.monthlyTargetKg || a.index - b.index);
      case 'monthlySalesDesc':
        return copy.sort((a, b) => b.monthlySalesKg - a.monthlySalesKg || a.index - b.index);
      case 'remainingDesc':
        return copy.sort((a, b) => b.monthlyRemainingKg - a.monthlyRemainingKg || a.index - b.index);
      case 'monthlyPctDesc':
        return copy.sort((a, b) => b.monthlyPct - a.monthlyPct || a.index - b.index);
      case 'default':
      default:
        return copy.sort((a, b) => a.index - b.index);
    }
  }, [person.rows, sortMode]);

  const handleExportCsv = () => {
    const rolePrefix = isSupervisor ? 'مشرف' : 'مندوب';
    downloadCsv(
      `kallah-iraq-${person.kind}-${person.name}-${selectedDateLabel}.csv`,
      [
        'الصفة',
        'الاسم',
        'الصنف',
        'الهدف اليومي (كغم)',
        'المبيعات اليومية (كغم)',
        'نسبة اليوم %',
        'الهدف الشهري (كغم)',
        'المبيعات الشهرية (كغم)',
        'المتبقي الشهري (كغم)',
        'نسبة الشهر %',
      ],
      [
        ...sortedRows.map((r) => [
          rolePrefix,
          person.name,
          r.category,
          formatKgValue(r.dailyTargetKg),
          formatKgValue(r.dailySalesKg),
          `${r.dailyPct}%`,
          formatKgValue(r.monthlyTargetKg),
          formatKgValue(r.monthlySalesKg),
          formatKgValue(r.monthlyRemainingKg),
          `${r.monthlyPct}%`,
        ]),
        [
          rolePrefix,
          person.name,
          'المجموع الكلي',
          formatKgValue(person.totals.dailyTargetKg),
          formatKgValue(person.totals.dailySalesKg),
          `${person.totals.dailyPct}%`,
          formatKgValue(person.totals.monthlyTargetKg),
          formatKgValue(person.totals.monthlySalesKg),
          formatKgValue(person.totals.monthlyRemainingKg),
          `${person.totals.monthlyPct}%`,
        ],
      ]
    );
  };

  const titleLabel = isSupervisor ? `جدول المشرف: ${person.name}` : `جدول المندوب: ${person.name}`;
  const roleSubject = isSupervisor ? `للمشرف (${person.name})` : `للمندوب (${person.name})`;

  return (
    <section className="space-y-2.5">
      {/* External Title & Status Header matching reference screenshot */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg ${
              isSupervisor
                ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                : 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300'
            }`}
          >
            {isSupervisor ? <ShieldCheck className="w-4 h-4" /> : <User className="w-4 h-4" />}
          </span>
          <h3 className="font-display font-bold text-sm sm:text-base text-teal-800 dark:text-teal-300">
            {titleLabel}
          </h3>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
            {person.governorateLabel}
          </span>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 tabular-nums">
            أيام العمل الحالية: <span dir="ltr" className="font-mono font-bold">{formatKgValue(person.workingDays)}</span> يوم
          </span>
          {person.subtitle && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {person.subtitle}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {hasDailyTarget ? (
            dailyAchieved ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>تم تحقيق التاركت اليومي</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  لم يحقق التاركت اليومي (متبقي {formatKgValue(person.totals.dailyRemainingKg)} كغم)
                </span>
              </span>
            )
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
              لا توجد أهداف محددة لهذا الشهر
            </span>
          )}
        </div>
      </div>

      {/* Main Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        {/* Daily Alert Strip */}
        <div
          className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
            hasDailyTarget && !dailyAchieved
              ? 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-200/80 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
              : dailyAchieved
              ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300'
              : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            {dailyAchieved ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {!hasDailyTarget
                ? `تنبيه ${roleSubject}: لم يتم تحديد تاركت شهري أو يومي بعد (${selectedMonthLabel})`
                : dailyAchieved
                ? `إنجاز ${roleSubject}: تم تحقيق التاركت اليومي لليوم (${selectedDateLabel})`
                : `تنبيه ${roleSubject}: لم يتم تحقيق التاركت اليومي حتى الآن`}
            </span>
          </div>

          <div className="flex items-center gap-3 font-mono font-bold tabular-nums">
            <span>
              المتبقي لليوم: {formatKgValue(person.totals.dailyRemainingKg)} كغم
            </span>
            <span className="text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">
              ({person.dailyInvoicesCount} فاتورة اليوم · {person.monthlyInvoicesCount} بالشهر)
            </span>
          </div>
        </div>

        {/* Toolbar: View Switcher + Sort + CSV */}
        <div className="px-4 py-2.5 bg-slate-50/60 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              طريقة العرض:
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>الجدول الكلاسيكي</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>تصميم القوائم</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="ترتيب الأصناف"
                className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="default">الترتيب القياسي للأصناف ({person.rows.length} صنف)</option>
                <option value="monthlyTargetDesc">الأعلى هدفاً شهرياً</option>
                <option value="monthlySalesDesc">الأعلى مبيعاً شهرياً</option>
                <option value="remainingDesc">الأعلى متبقياً للشهر</option>
                <option value="monthlyPctDesc">الأعلى نسبة تحقيق شهري</option>
              </select>
            </div>

            {!hideExport && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                title="تصدير تفاصيل الجدول CSV"
              >
                <Download className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span className="hidden sm:inline">تصدير</span>
              </button>
            )}
          </div>
        </div>

        {/* Classic Table View */}
        {viewMode === 'table' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-center border-collapse text-xs sm:text-[13px] min-w-[760px]">
              <thead>
                <tr className="bg-teal-50/90 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700">
                  <th
                    rowSpan={2}
                    className="py-2.5 px-2.5 font-semibold border-l border-slate-200 dark:border-slate-700 w-10"
                  >
                    ت
                  </th>
                  <th
                    rowSpan={2}
                    className="py-2.5 px-3 font-bold text-right border-l border-slate-200 dark:border-slate-700 min-w-[155px]"
                  >
                    الصنف
                  </th>
                  <th
                    colSpan={3}
                    className="py-2 px-3 font-bold bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 border-b border-l border-slate-200 dark:border-slate-700"
                  >
                    القسم اليومي (الشهري ÷ {formatKgValue(person.workingDays)} يوم)
                  </th>
                  <th
                    colSpan={4}
                    className="py-2 px-3 font-bold bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-b border-slate-200 dark:border-slate-700"
                  >
                    القسم الشهري (الشهر)
                  </th>
                </tr>
                <tr className="bg-slate-50 dark:bg-slate-800/70 text-[11px] font-semibold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                  <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-700">ت.ي</th>
                  <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-700">م.ي</th>
                  <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-700">ن.ي%</th>
                  <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-700">ت.ش</th>
                  <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-700">م.ش</th>
                  <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-700">متبقي</th>
                  <th className="py-2 px-2.5">ن.ش%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sortedRows.map((row) => {
                  const monthlyMet = row.monthlyTargetKg > 0 && row.monthlySalesKg >= row.monthlyTargetKg;
                  return (
                    <tr
                      key={row.category}
                      className={
                        monthlyMet
                          ? 'bg-emerald-50/90 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/45 transition-colors'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors'
                      }
                    >
                      <td className="py-2.5 px-2.5 font-mono text-slate-400 dark:text-slate-500 tabular-nums border-l border-slate-100 dark:border-slate-800">
                        {row.index}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-slate-100 border-l border-slate-100 dark:border-slate-800">
                        <div className="flex flex-col items-start gap-1">
                          <span>{row.category}</span>
                          {monthlyMet && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>تم التحقيق الشهري</span>
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Daily Target, Daily Sales, Daily % */}
                      <td className="py-2.5 px-2.5 font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums border-l border-slate-100 dark:border-slate-800">
                        {formatKgValue(row.dailyTargetKg)}
                      </td>
                      <td className="py-2.5 px-2.5 font-mono font-semibold text-teal-700 dark:text-teal-300 tabular-nums border-l border-slate-100 dark:border-slate-800">
                        {formatKgValue(row.dailySalesKg)}
                      </td>
                      <td className="py-2.5 px-2.5 border-l border-slate-100 dark:border-slate-800">
                        <span
                          className={`inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-bold border tabular-nums ${getPctBadgeClass(
                            row.dailyPct,
                            row.dailyTargetKg > 0
                          )}`}
                        >
                          {formatPct(row.dailyPct)}
                        </span>
                      </td>

                      {/* Monthly Target, Monthly Sales, Remaining, Monthly % */}
                      <td className="py-2.5 px-2.5 font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums border-l border-slate-100 dark:border-slate-800">
                        {formatKgValue(row.monthlyTargetKg)}
                      </td>
                      <td className="py-2.5 px-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums border-l border-slate-100 dark:border-slate-800">
                        {formatKgValue(row.monthlySalesKg)}
                      </td>
                      <td className="py-2.5 px-2.5 font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums border-l border-slate-100 dark:border-slate-800">
                        {formatKgValue(row.monthlyRemainingKg)}
                      </td>
                      <td className="py-2.5 px-2.5">
                        <span
                          className={`inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-bold border tabular-nums ${getPctBadgeClass(
                            row.monthlyPct,
                            row.monthlyTargetKg > 0
                          )}`}
                        >
                          {formatPct(row.monthlyPct)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100/90 dark:bg-slate-800/90 border-t-2 border-slate-300 dark:border-slate-700 font-bold text-slate-900 dark:text-slate-100">
                  <td colSpan={2} className="py-3 px-3 text-right border-l border-slate-200 dark:border-slate-700">
                    <div className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>المجموع الكلي</span>
                    </div>
                  </td>
                  <td className="py-3 px-2.5 font-mono tabular-nums text-teal-800 dark:text-teal-300 border-l border-slate-200 dark:border-slate-700">
                    {formatKgValue(person.totals.dailyTargetKg)} كغم
                  </td>
                  <td className="py-3 px-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-300 border-l border-slate-200 dark:border-slate-700">
                    {formatKgValue(person.totals.dailySalesKg)} كغم
                  </td>
                  <td className="py-3 px-2.5 border-l border-slate-200 dark:border-slate-700">
                    <span
                      className={`inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold border tabular-nums ${getPctBadgeClass(
                        person.totals.dailyPct,
                        person.totals.dailyTargetKg > 0
                      )}`}
                    >
                      {formatPct(person.totals.dailyPct)}
                    </span>
                  </td>
                  <td className="py-3 px-2.5 font-mono tabular-nums border-l border-slate-200 dark:border-slate-700">
                    {formatKgValue(person.totals.monthlyTargetKg)} كغم
                  </td>
                  <td className="py-3 px-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-300 border-l border-slate-200 dark:border-slate-700">
                    {formatKgValue(person.totals.monthlySalesKg)} كغم
                  </td>
                  <td className="py-3 px-2.5 font-mono tabular-nums text-amber-700 dark:text-amber-400 border-l border-slate-200 dark:border-slate-700">
                    {formatKgValue(person.totals.monthlyRemainingKg)} كغم
                  </td>
                  <td className="py-3 px-2.5">
                    <span
                      className={`inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold border tabular-nums ${getPctBadgeClass(
                        person.totals.monthlyPct,
                        person.totals.monthlyTargetKg > 0
                      )}`}
                    >
                      {formatPct(person.totals.monthlyPct)}
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          /* List / Card Grid View */
          <div className="p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  الهدف اليومي (÷ {formatKgValue(person.workingDays)} يوم)
                </div>
                <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {formatKgValue(person.totals.dailyTargetKg)} كغم
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">المبيعات اليومية</div>
                <div className="font-mono font-bold text-teal-700 dark:text-teal-300 tabular-nums mt-0.5">
                  {formatKgValue(person.totals.dailySalesKg)} كغم ({formatPct(person.totals.dailyPct)})
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">الهدف الشهري</div>
                <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {formatKgValue(person.totals.monthlyTargetKg)} كغم
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">المبيعات / المتبقي الشهري</div>
                <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                  {formatKgValue(person.totals.monthlySalesKg)} / {formatKgValue(person.totals.monthlyRemainingKg)} كغم
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {sortedRows.map((row) => {
                const monthlyMet = row.monthlyTargetKg > 0 && row.monthlySalesKg >= row.monthlyTargetKg;
                const barWidth = Math.min(100, Math.max(0, row.monthlyPct));
                return (
                  <div
                    key={row.category}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${
                      monthlyMet
                        ? 'bg-emerald-50/80 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-mono text-slate-400">#{row.index}</span>
                        <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                          {row.category}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold border tabular-nums ${getPctBadgeClass(
                          row.monthlyPct,
                          row.monthlyTargetKg > 0
                        )}`}
                      >
                        {formatPct(row.monthlyPct)}
                      </span>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          monthlyMet ? 'bg-emerald-600' : 'bg-teal-600'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="space-y-0.5">
                        <div className="text-slate-500 dark:text-slate-400 font-semibold">اليوم</div>
                        <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          هدف: {formatKgValue(row.dailyTargetKg)} كغم
                        </div>
                        <div className="font-mono tabular-nums text-teal-700 dark:text-teal-300 font-bold">
                          مبيع: {formatKgValue(row.dailySalesKg)} كغم ({formatPct(row.dailyPct)})
                        </div>
                      </div>
                      <div className="space-y-0.5 border-r border-slate-100 dark:border-slate-800 pr-2">
                        <div className="text-slate-500 dark:text-slate-400 font-semibold">الشهر</div>
                        <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          هدف: {formatKgValue(row.monthlyTargetKg)} · مبيع: {formatKgValue(row.monthlySalesKg)}
                        </div>
                        <div className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-bold">
                          متبقي: {formatKgValue(row.monthlyRemainingKg)} كغم
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
