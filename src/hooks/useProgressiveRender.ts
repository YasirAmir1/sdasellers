import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface ProgressiveRenderOptions {
  initialCount?: number;
  step?: number;
  resetKey?: string | number;
}

export function useProgressiveRender<T>(
  items: readonly T[],
  options: ProgressiveRenderOptions = {}
) {
  const { initialCount = 48, step = 48, resetKey } = options;
  const [visibleCount, setVisibleCount] = useState<number>(initialCount);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(initialCount);
  }, [initialCount, resetKey]);

  const hasMore = visibleCount < items.length;

  const showMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(items.length, prev + step));
  }, [items.length, step]);

  const showAll = useCallback(() => {
    setVisibleCount(items.length);
  }, [items.length]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(items.length, prev + step));
        }
      },
      { rootMargin: '320px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, items.length, step]);

  const visibleItems = useMemo(
    () => (items.length <= visibleCount ? items : items.slice(0, visibleCount)),
    [items, visibleCount]
  );

  return {
    visibleItems,
    visibleCount: Math.min(visibleCount, items.length),
    totalCount: items.length,
    hasMore,
    showMore,
    showAll,
    sentinelRef,
  };
}
