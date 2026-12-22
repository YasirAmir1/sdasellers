import React from 'react';
import { Award, Edit2 } from 'lucide-react';
import { formatIqd } from '../lib/format';
import { AppUser, RepPerformanceBonus } from '../types';

interface RepIncentivesSectionProps {
  currentUser: AppUser;
  reps: AppUser[];
  bonuses: RepPerformanceBonus[];
  titleOverride?: string;
  subtitleOverride?: string;
  compact?: boolean;
  onEditRepBonus?: (rep: AppUser) => void;
}

export const RepIncentivesSection: React.FC<RepIncentivesSectionProps> = ({
  currentUser,
  reps,
  bonuses,
  titleOverride,
  subtitleOverride,
  compact = false,
  onEditRepBonus,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const isRep = currentUser.role === 'rep';
  const isSupervisor = currentUser.role === 'supervisor';

  const bonusByRepId = new Map<string, RepPerformanceBonus>();
  for (const b of bonuses) {
    bonusByRepId.set(b.repId, b);
  }

  const items = reps.map((rep) => {
    const b = bonusByRepId.get(rep.id);
    return {
      rep,
      amount: b ? Number(b.incentiveAmount) || 0 : 0,
    };
  });

  const totalIncentive = items.reduce((s, x) => s + x.amount, 0);

  const defaultTitle = isRep
    ? 'حوافزي الكلية لحد الآن'
    : isSupervisor
    ? 'حوافز المندوبين التابعين الكلية لحد الآن'
    : 'إدارة حوافز المندوبين الكلية لحد الآن';

  const defaultSubtitle = isRep
    ? 'إجمالي الحوافز المسجلة لك بالدينار العراقي لحد الآن. يتم تحديث مبالغ الحوافز من خلال ملف الإكسل.'
    : 'تظهر الحوافز لكل مندوب على حدة في حسابه الخاص. يتم تحديث مبالغ الحوافز من خلال رفع ملف الإكسل.';

  if (items.length === 0) return null;

  return (
    <div
      className={`bg-white dark:bg-slate-900 border-2 border-amber-300/90 dark:border-amber-700/70 rounded-xl shadow-xs ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Award className="w-5 h-5 text-amber-500 shrink-0" />
            <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100">
              {titleOverride || defaultTitle}
            </h3>
            {!isRep && (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                {isAdmin ? 'لوحة تحكم الإدارة' : isSupervisor ? 'نطاق المشرف' : 'نطاق المحافظة'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {subtitleOverride || defaultSubtitle}
          </p>
        </div>

        {items.length > 1 && (
          <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs flex items-center gap-2">
            <span className="font-semibold text-amber-900 dark:text-amber-300">المجموع الكلي:</span>
            <span dir="ltr" className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {formatIqd(totalIncentive)}
            </span>
          </div>
        )}
      </div>

      {!isRep && items.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>أسماء المندوبين والحوافز المسجلة لكل مندوب لحد الآن:</span>
          <span>تظهر هذه المبالغ في حساب كل مندوب على حدة</span>
        </div>
      )}

      <div
        className={`grid gap-3 ${
          items.length === 1
            ? 'grid-cols-1 max-w-md'
            : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
        }`}
      >
        {items.map(({ rep, amount }) => (
          <div
            key={rep.id}
            className="flex items-center justify-between gap-2 px-4 py-3 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 shadow-2xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-slate-100 truncate">
                {rep.displayName}
              </span>
              {isAdmin && onEditRepBonus && (
                <button
                  type="button"
                  onClick={() => onEditRepBonus(rep)}
                  title={`تعديل حوافز ${rep.displayName}`}
                  className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors cursor-pointer shrink-0"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <span
              dir="ltr"
              className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0"
            >
              {formatIqd(amount)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
