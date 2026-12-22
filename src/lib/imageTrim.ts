const trimmedImageCache = new Map<string, string>();
const MAX_TRIM_CACHE = 400;

function setCacheEntry(key: string, value: string): void {
  if (trimmedImageCache.size >= MAX_TRIM_CACHE) {
    const oldest = trimmedImageCache.keys().next().value;
    if (oldest !== undefined) {
      trimmedImageCache.delete(oldest);
    }
  }
  trimmedImageCache.set(key, value);
}

export function getCachedTrimmedImage(src: string): string | undefined {
  return trimmedImageCache.get(src);
}

/**
 * Crops outer near-white or transparent whitespace around an item on a canvas.
 * Preserves a tiny ~1.5% margin so product edges are never clipped.
 */
export function trimCanvasWhitespace(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w < 16 || h < 16) return sourceCanvas;

  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceCanvas;

  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return sourceCanvas;
  }

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  // Threshold 240 cleanly strips #ffffff and light JPEG white compression artifacts
  // while keeping pale shadows, light grays, and product edges intact.
  const WHITE_THRESHOLD = 240;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      const idx = rowOffset + x * 4;
      const a = data[idx + 3];
      if (a <= 20) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r < WHITE_THRESHOLD || g < WHITE_THRESHOLD || b < WHITE_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return sourceCanvas;
  }

  const rawW = maxX - minX + 1;
  const rawH = maxY - minY + 1;

  // Guard against degenerate tiny speckles
  if (rawW < w * 0.08 && rawH < h * 0.08) {
    return sourceCanvas;
  }

  const pad = Math.max(2, Math.round(Math.max(rawW, rawH) * 0.015));
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const ex = Math.min(w - 1, maxX + pad);
  const ey = Math.min(h - 1, maxY + pad);

  const cropW = ex - sx + 1;
  const cropH = ey - sy + 1;

  // Skip re-encoding if whitespace is already minimal (< 4% reduction on all sides)
  if (cropW >= w * 0.96 && cropH >= h * 0.96) {
    return sourceCanvas;
  }

  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext('2d');
  if (!outCtx) return sourceCanvas;
  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, cropW, cropH);
  outCtx.drawImage(sourceCanvas, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
  return out;
}

export async function trimProductImageUrl(src: string): Promise<string> {
  if (!src) return src;
  const cached = trimmedImageCache.get(src);
  if (cached) return cached;

  // Only process data URLs or same-origin images to avoid CORS canvas tainting
  const isDataUrl = src.startsWith('data:image/');
  const isSameOrigin = typeof window !== 'undefined' && src.startsWith(window.location.origin);
  const isRelative = src.startsWith('/');
  if (!isDataUrl && !isSameOrigin && !isRelative) {
    return src;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!isDataUrl) {
        el.crossOrigin = 'anonymous';
      }
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image_load_failed'));
      el.src = src;
    });

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return src;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return src;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const trimmed = trimCanvasWhitespace(canvas);
    if (trimmed === canvas) {
      setCacheEntry(src, src);
      return src;
    }

    const result = trimmed.toDataURL('image/jpeg', 0.88);
    setCacheEntry(src, result);
    return result;
  } catch {
    return src;
  }
}
