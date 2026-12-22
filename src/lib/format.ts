export function formatIqd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('en-US-u-nu-latn')} د.ع`;
}

export function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return safe.toLocaleString('en-US-u-nu-latn', { maximumFractionDigits: 0 });
}

export function formatPieceWeight(val: unknown): string {
  const raw = String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim();

  if (!raw || raw === '—' || raw === '-') return '';

  const formatGrams = (grams: number): string => {
    if (grams >= 1000) {
      const kg = Math.round((grams / 1000) * 1000) / 1000;
      return `${kg} كيلو`;
    }
    return `${grams} غم`;
  };

  const kgMatch = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*(?:كيلو|كغم|كجم|كغ|kg|kgs)$/i);
  if (kgMatch) {
    const n = Number(kgMatch[1]);
    if (!Number.isFinite(n) || n <= 0) return '';
    const grams = Math.round(n * 1000 * 100) / 100;
    return formatGrams(grams);
  }

  const gMatch = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*(?:غم|غ|جم|gm|gr|g)$/i);
  if (gMatch) {
    const n = Number(gMatch[1]);
    if (!Number.isFinite(n) || n <= 0) return '';
    const grams = n < 1 ? Math.round(n * 1000 * 100) / 100 : Math.round(n * 100) / 100;
    return formatGrams(grams);
  }

  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return '';
    const grams = n < 10 ? Math.round(n * 1000 * 100) / 100 : Math.round(n * 100) / 100;
    return formatGrams(grams);
  }

  return raw;
}

export function formatDateTime(ts: string | Date | null | undefined): string {
  if (!ts) return 'الآن';
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB-u-nu-latn', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    hourCycle: 'h12',
  })
    .format(d)
    .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
}

export function formatDate(ts: string | Date | null | undefined): string {
  if (!ts) return '—';
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB-u-nu-latn', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function formatShortDate(ts: string | Date | null | undefined): string {
  if (!ts) return '—';
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB-u-nu-latn', {
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function isSameDay(ts: string | null | undefined, refDate: Date): boolean {
  if (!ts) return false;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number)[][]
): void {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvBody = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
