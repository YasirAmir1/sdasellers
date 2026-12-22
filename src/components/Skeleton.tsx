import React from 'react';

interface SkeletonBoxProps {
  className?: string;
}

export const SkeletonBox: React.FC<SkeletonBoxProps> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`skeleton-shimmer bg-slate-200/80 dark:bg-slate-800 rounded-md ${className}`}
  />
);

export const DashboardSkeleton: React.FC = () => (
  <div className="space-y-6" aria-busy="true" aria-label="جاري تحميل لوحة التحكم">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[1, 2, 3, 4].map((i) => (
        <div
          key={i}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
        >
          <SkeletonBox className="h-3.5 w-24" />
          <SkeletonBox className="h-7 w-36" />
          <SkeletonBox className="h-3 w-20" />
        </div>
      ))}
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <SkeletonBox className="h-5 w-40" />
          <SkeletonBox className="h-4 w-20" />
        </div>
        {[1, 2, 3, 4].map((row) => (
          <div key={row} className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
            <div className="space-y-2 flex-1">
              <SkeletonBox className="h-4 w-48" />
              <SkeletonBox className="h-3 w-28" />
            </div>
            <SkeletonBox className="h-5 w-24" />
          </div>
        ))}
      </div>

      <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <SkeletonBox className="h-5 w-36" />
        {[1, 2, 3].map((bar) => (
          <div key={bar} className="space-y-2">
            <div className="flex justify-between">
              <SkeletonBox className="h-3.5 w-24" />
              <SkeletonBox className="h-3.5 w-16" />
            </div>
            <SkeletonBox className="h-2.5 w-full rounded-full" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const PosSkeleton: React.FC = () => (
  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start" aria-busy="true" aria-label="جاري تحميل نقطة البيع">
    <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <SkeletonBox className="h-8 w-48 rounded-xl" />
        <SkeletonBox className="h-4 w-24" />
      </div>
      <div className="flex gap-2">
        <SkeletonBox className="h-10 flex-1 rounded-lg" />
        <SkeletonBox className="h-10 w-36 rounded-lg" />
      </div>
      <div className="flex gap-2 overflow-hidden">
        {[1, 2, 3, 4, 5].map((i) => (
          <SkeletonBox key={i} className="h-8 w-20 rounded-md shrink-0" />
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
          >
            <div className="flex justify-between">
              <SkeletonBox className="h-6 w-20 rounded-xl" />
              <SkeletonBox className="h-6 w-16 rounded-xl" />
            </div>
            <SkeletonBox className="h-3.5 w-20" />
            <SkeletonBox className="h-5 w-4/5" />
            <SkeletonBox className="h-28 w-full rounded-2xl" />
            <div className="grid grid-cols-2 gap-2">
              <SkeletonBox className="h-12 rounded-xl" />
              <SkeletonBox className="h-12 rounded-xl" />
            </div>
            <SkeletonBox className="h-10 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>

    <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
        <SkeletonBox className="h-5 w-36" />
        <SkeletonBox className="h-4 w-20" />
      </div>
      <SkeletonBox className="h-10 w-full rounded-lg" />
      <SkeletonBox className="h-10 w-full rounded-lg" />
      <SkeletonBox className="h-24 w-full rounded-lg" />
      <SkeletonBox className="h-20 w-full rounded-lg" />
      <SkeletonBox className="h-11 w-full rounded-lg" />
    </div>
  </div>
);

export const TableViewSkeleton: React.FC<{ rows?: number; cols?: number; showToolbar?: boolean }> = ({
  rows = 6,
  cols = 5,
  showToolbar = true,
}) => (
  <div className="space-y-4" aria-busy="true" aria-label="جاري تحميل البيانات">
    {showToolbar && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <SkeletonBox className="h-9 w-64 rounded-lg" />
        <div className="flex gap-2">
          <SkeletonBox className="h-9 w-28 rounded-lg" />
          <SkeletonBox className="h-9 w-28 rounded-lg" />
        </div>
      </div>
    )}

    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 grid gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: cols }).map((_, idx) => (
          <SkeletonBox key={idx} className="h-4 w-20" />
        ))}
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {Array.from({ length: rows }).map((_, r) => (
          <div
            key={r}
            className="px-4 py-3.5 grid gap-4 items-center"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: cols }).map((_, c) => (
              <SkeletonBox
                key={c}
                className={`h-4 ${c === 0 ? 'w-32' : c === cols - 1 ? 'w-16' : 'w-24'}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const CardsGridSkeleton: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div className="space-y-4" aria-busy="true" aria-label="جاري تحميل البطاقات">
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
      <SkeletonBox className="h-9 w-64 rounded-lg" />
      <div className="flex gap-2">
        <SkeletonBox className="h-9 w-24 rounded-lg" />
        <SkeletonBox className="h-9 w-28 rounded-lg" />
      </div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
        >
          <div className="flex justify-between">
            <SkeletonBox className="h-6 w-20 rounded-xl" />
            <SkeletonBox className="h-6 w-16 rounded-xl" />
          </div>
          <SkeletonBox className="h-4 w-3/4" />
          <SkeletonBox className="h-28 w-full rounded-xl" />
          <div className="grid grid-cols-2 gap-2">
            <SkeletonBox className="h-10 rounded-lg" />
            <SkeletonBox className="h-10 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const LoginSkeleton: React.FC = () => (
  <div className="py-6 space-y-4" aria-busy="true" aria-label="جاري التحقق من حالة النظام">
    <SkeletonBox className="h-6 w-48" />
    <SkeletonBox className="h-4 w-full" />
    <SkeletonBox className="h-4 w-3/4" />
    <div className="pt-2 space-y-3">
      <SkeletonBox className="h-10 w-full rounded-lg" />
      <SkeletonBox className="h-10 w-full rounded-lg" />
      <SkeletonBox className="h-11 w-full rounded-lg" />
    </div>
  </div>
);
