import {
  type VerificationItem,
  type VerificationPhase,
  type VerificationPlan,
} from './workspaceArchitectureVerificationPlan';

/** Export only the complete selected rows; never cut JSON or CSV mid-record. */
export const MAX_VERIFICATION_EXPORT_UNITS = 256 * 1024;
export const VERIFICATION_EXPORT_FORMATS = ['markdown', 'csv', 'json', 'text'] as const;
export type VerificationExportFormat = typeof VERIFICATION_EXPORT_FORMATS[number];
export interface VerificationExport {
  readonly format: VerificationExportFormat;
  readonly text: string;
  readonly rows: number;
  readonly omittedRows: number;
  readonly truncated: boolean;
  readonly warning: string | null;
}

interface ExportRow {
  readonly phase: VerificationPhase;
  readonly priority: string;
  readonly confidence: string;
  readonly category: string;
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly explanation: string;
  readonly modules: string;
  readonly sourceIds: string;
  readonly status: 'proposed';
}

/** A UTF-16 text export must not contain Bidi controls or invalid surrogate halves. */
function safe(value: unknown): string {
  const text = String(value ?? '');
  let result = '';
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += text.slice(index, index + 2);
        index++;
      } else result += '\ufffd';
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) { result += '\ufffd'; continue; }
    if (code < 32 && code !== 10 && code !== 13 && code !== 9 ||
        code === 0x7f || code >= 0x202a && code <= 0x202e ||
        code >= 0x2066 && code <= 0x2069 ||
        code === 0x061c || code === 0x200e || code === 0x200f) {
      result += '\\u' + code.toString(16).padStart(4, '0');
      continue;
    }
    result += text[index];
  }
  return result;
}

function csv(value: unknown): string {
  const clean = safe(value).replace(/\r?\n/g, ' ');
  // Apostrophe prefixes prevent spreadsheet viewers from interpreting a task
  // label beginning with = + - @ or invisible whitespace as a formula.
  const guarded = /^[\s\u0009\u000d\u000a]*[=+\-@]/.test(clean) ? "'" + clean : clean;
  return /[",\r\n]/.test(guarded) ? '"' + guarded.replace(/"/g, '""') + '"' : guarded;
}

function md(value: unknown): string {
  return safe(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .replace(/[<>]/g, value => value === '<' ? '&lt;' : '&gt;');
}

function rowsOf(items: readonly VerificationItem[]): ExportRow[] {
  return items.map(item => ({
    phase: item.phase, priority: item.priority,
    confidence: item.confidence, category: item.category,
    id: item.id, title: item.title,
    instruction: item.instruction, explanation: item.explanation,
    modules: item.moduleIds.join(', '), sourceIds: item.sourceIds.join(', '),
    status: 'proposed',
  }));
}

function formattedRows(format: VerificationExportFormat, plan: VerificationPlan, rows: readonly ExportRow[]): string {
  if (format === 'json') {
    return JSON.stringify({
      schema: 'scarp-studio-architecture-verification-plan/1',
      generatedFrom: 'bounded-lexical-architecture',
      status: 'proposed',
      rootId: safe(plan.rootId), rootLabel: safe(plan.rootLabel),
      generation: safe(plan.generation),
      coverageComplete: plan.coverageComplete,
      dependencyTraceComplete: plan.dependencyTraceComplete,
      totalCandidates: plan.totalCandidates,
      warnings: plan.warnings.map(safe),
      items: rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, safe(v)]))),
    }, null, 2);
  }
  if (format === 'csv') {
    const names: readonly (keyof ExportRow)[] = [
      'phase', 'priority', 'confidence', 'category', 'id', 'title',
      'instruction', 'explanation', 'modules', 'sourceIds', 'status',
    ];
    return [names.join(','), ...rows.map(row => names.map(key => csv(row[key])).join(','))].join('\n');
  }
  if (format === 'markdown') {
    return [
      '# Proposed Scarp Studio architecture verification plan',
      '',
      `Root: ${md(plan.rootLabel)} · ${rows.length} proposed tasks`,
      '',
      '> This checklist was generated from bounded lexical observations. No test was executed.',
      '',
      '| Priority | Phase | Task | Suggested check | Confidence |',
      '| --- | --- | --- | --- | --- |',
      ...rows.map(row => `| ${md(row.priority)} | ${md(row.phase)} | ${md(row.title)} | ${md(row.instruction)} | ${md(row.confidence)} |`),
    ].join('\n');
  }
  return [
    'PROPOSED ARCHITECTURE VERIFICATION PLAN',
    'Root: ' + safe(plan.rootLabel),
    'No test has been run by the planner.', '',
    ...rows.map((row, index) =>
      `${index + 1}. [${safe(row.priority)}] ${safe(row.title)}\n` +
      `   ${safe(row.instruction)}\n` +
      `   Confidence: ${safe(row.confidence)} · Phase: ${safe(row.phase)}`),
  ].join('\n');
}

/**
 * Fits an export via monotonic prefix binary search. Serializing an explicit
 * complete prefix is preferable to slicing 256 Ki units through a JSON token,
 * CSV quote, or Markdown row, which produces unusable and potentially unsafe
 * output. Text and headers are always generated before measuring the cap.
 */
export function exportArchitectureVerificationPlan(
  plan: VerificationPlan,
  format: VerificationExportFormat,
  maxUnits = MAX_VERIFICATION_EXPORT_UNITS,
): VerificationExport {
  if (!VERIFICATION_EXPORT_FORMATS.includes(format)) throw new Error('Unsupported verification export format.');
  const limit = Number.isSafeInteger(maxUnits) ? Math.max(0, Math.min(MAX_VERIFICATION_EXPORT_UNITS, maxUnits))
    : MAX_VERIFICATION_EXPORT_UNITS;
  const rows = rowsOf(plan.items);
  const render = (count: number) => formattedRows(format, plan, rows.slice(0, count));
  let low = 0, high = rows.length;
  if (render(0).length > limit) return Object.freeze({
    format, text: '', rows: 0, omittedRows: rows.length + plan.omittedCandidates,
    truncated: true, warning: 'The configured export limit is too small even for metadata.',
  });
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (render(middle).length <= limit) low = middle;
    else high = middle - 1;
  }
  const omittedRows = (rows.length - low) + plan.omittedCandidates;
  return Object.freeze({
    format, text: render(low), rows: low,
    omittedRows, truncated: omittedRows > 0,
    warning: omittedRows ? `${omittedRows} proposed tasks omitted by row or output limits.` : null,
  });
}

export function verificationExportFilename(format: VerificationExportFormat): string {
  return 'scarp-architecture-verification-plan.' +
    (format === 'markdown' ? 'md' : format === 'text' ? 'txt' : format);
}
