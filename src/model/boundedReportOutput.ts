/** Format-preserving, bounded local report serialization. */
export interface BoundedReportOutput {
  readonly text: string;
  readonly rows: number;
  readonly truncated: boolean;
}

/** Never slice serialized JSON, CSV, Markdown, or plain text mid-record. */
export function fitReportRows<T>(
  rows: readonly T[],
  format: (rows: readonly T[]) => string,
  maxUnits: number,
): BoundedReportOutput {
  if (!Number.isSafeInteger(maxUnits) || maxUnits < 0) {
    throw new RangeError('Report output budget must be a nonnegative safe integer.');
  }
  const full = format(rows);
  if (full.length <= maxUnits) {
    return Object.freeze({ text: full, rows: rows.length, truncated: false });
  }
  let bestText = format([]);
  if (bestText.length > maxUnits) {
    throw new RangeError('Report budget cannot contain the empty format.');
  }
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const midpoint = low + Math.ceil((high - low) / 2);
    const candidate = format(rows.slice(0, midpoint));
    if (candidate.length <= maxUnits) {
      low = midpoint;
      bestText = candidate;
    } else high = midpoint - 1;
  }
  return Object.freeze({ text: bestText, rows: low, truncated: true });
}

/**
 * CSV quoting does not prevent spreadsheet formula interpretation.
 * Keep typed numbers intact but prefix formula-like source text.
 * Flatten line breaks so each observation occupies one physical line.
 */
export function spreadsheetSafeCell(value: unknown): string {
  const text = String(value ?? '');
  const formulaLike = typeof value !== 'number' &&
    (/^[\t\r\n]/u.test(text) || /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text));
  const flattened = text.replace(/\r\n|[\r\n]/g, ' ');
  return formulaLike ? "'" + flattened : flattened;
}

export function quoteReportCsvCell(value: unknown): string {
  const text = spreadsheetSafeCell(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** Escape untrusted source text in Markdown tables, not just pipes. */
export function escapeReportMarkdownCell(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\')
    .replace(/[|\x60*[\]~!]/g, '\\$&')
    .replace(/\r\n|[\r\n]/g, '<br>');
}
