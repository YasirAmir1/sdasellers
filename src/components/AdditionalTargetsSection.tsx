import React from 'react';
import { Coins, Edit2, PackagePlus, Store, TrendingUp } from 'lucide-react';
import { formatIqd, formatNumber } from '../lib/format';
import { AppUser, RepPerformanceBonus } from '../types';

interface AdditionalTargetsSectionProps {
  currentUser: AppUser;
  reps: AppUser[];
  bonuses: RepPerformanceBonus[];
  titleSuffix?: string;
  compact?: boolean;
  onEditAdditional?: () => void;
}

export const AdditionalTargetsSection: React.FC<AdditionalTargetsSectionProps> = ({
  currentUser,
  reps,
  bonuses,
  titleSuffix,
  compact = false,
  onEditAdditional,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const repIds = new Set(reps.map((r) => r.id));
  const scopedBonuses = bonuses.filter((b) => repIds.has(b.repId));

  let monetaryTarget = 0;
  let monetarySales = 0;
  let requiredShops = 0;
  let soldShops = 0;
  let confirmCustomersTarget = 0;
  let confirmCustomersSold = 0;
  const productNames: string[] = [];

  for (const b of scopedBonuses) {
    monetaryTarget += Number(b.monetaryTarget) || 0;
    monetarySales += Number(b.monetarySales) || 0;
    requiredShops += Number(b.requiredShops) || 0;
    soldShops += Number(b.soldShops) || 0;
    confirmCustomersTarget += Number(b.confirmCustomersTarget) || 0;
    confirmCustomersSold += Number(b.confirmCustomersSold) || 0;
    const pName = (b.confirmProductName || '').trim();
    if (pName && !productNames.includes(pName)) {
      productNames.push(pName);
    }
  }

  const monetaryPct =
    monetaryTarget > 0 ? Math.round((monetarySales / monetaryTarget) * 100) : 0;
  const shopsPct =
    requiredShops > 0 ? Math.round((soldShops / requiredShops) * 100) : 0;
  const confirmPct =
    confirmCustomersTarget > 0
      ? Math.round((confirmCustomersSold / confirmCustomersTarget) * 100)
      : 0;

  const confirmProductDisplay =
    productNames.length === 0
      ? 'غير محدد'
      : productNames.length === 1
      ? productNames[0]
      : productNames.join(' · ');

  return (
    <div
      className={`bg-white dark:bg-slate-900 border-2 border-emerald-300/90 dark:border-emerald-800 rounded-xl shadow-xs ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4'
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
              الأهداف والمبيعات التراكمية الإضافية{titleSuffix ? ` — ${titleSuffix}` : ''}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              متابعة التاركت الديناري، تغطية المحلات، وأداء زبائن الصنف التأكيدي للشهر الحالي
            </p>
          </div>
        </div>

        {isAdmin && onEditAdditional && (
          <button
            type="button"
            onClick={onEditAdditional}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0 shadow-xs"
          >
            <Edit2 className="w-3.5 h-3.5" />
            <span>تعديل الأهداف الإضافية</span>
          </button>
        )}
      </div>

      {/* 3 Sub-cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: التاركت الديناري الشهري */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                التاركت الديناري الشهري
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                المبيعات النقدية بالدينار
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">تاركت ديناري شهري:</span>
              <span dir="ltr" className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatIqd(monetaryTarget)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">مبيعات ديناري شهري:</span>
              <span dir="ltr" className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatIqd(monetarySales)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">النسبة %:</span>
              <span dir="ltr" className="font-mono font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                {monetaryPct}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, monetaryPct))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 2: تغطية عدد المحلات */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                تغطية عدد المحلات
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                الانتشار وعدد المحلات
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">مطلوب تبيع لعدد محلات:</span>
              <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                <span dir="ltr" className="font-mono">{formatNumber(requiredShops)}</span> محل
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">تم بيع لعدد محلات:</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                <span dir="ltr" className="font-mono">{formatNumber(soldShops)}</span> محل
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">النسبة %:</span>
              <span dir="ltr" className="font-mono font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                {shopsPct}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, shopsPct))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 3: المنتج التأكيدي */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-purple-100 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
              <PackagePlus className="w-5 h-5" />
            </div>
            <div>
              <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                المنتج التأكيدي
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                هدف الصنف الترويجي
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium shrink-0">اسم المنتج التأكيدي:</span>
              <span className="px-2.5 py-0.5 rounded-md bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 font-bold text-[11px] truncate max-w-[160px]">
                {confirmProductDisplay}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">تاركت زبائن شهري:</span>
              <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                <span dir="ltr" className="font-mono">{formatNumber(confirmCustomersTarget)}</span> زبون
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">تم بيع لهم:</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                <span dir="ltr" className="font-mono">{formatNumber(confirmCustomersSold)}</span> زبون
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-400 font-medium">النسبة %:</span>
              <span dir="ltr" className="font-mono font-bold text-purple-700 dark:text-purple-400 tabular-nums">
                {confirmPct}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-purple-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, confirmPct))}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
