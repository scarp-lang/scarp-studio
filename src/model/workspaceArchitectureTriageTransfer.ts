import type { ArchitectureRuleId } from './workspaceArchitectureReview';
import {
  MAX_TRIAGE_EVENTS,
  MAX_TRIAGE_GENERATION_UNITS,
  MAX_TRIAGE_KEY_UNITS,
  MAX_TRIAGE_LEDGER_UNITS,
  MAX_TRIAGE_LABEL_UNITS,
  MAX_TRIAGE_NOTE_UNITS,
  MAX_TRIAGE_RECORDS,
  EMPTY_TRIAGE_LEDGER,
  triageWellFormed,
  validTriageText,
  type TriageDisposition,
  type TriageEvent,
  type TriageEventKind,
  type TriageLedger,
  type TriageRecord,
  type TriageResult,
} from './workspaceArchitectureTriage';

/** Import/export for human-reviewed session state. Never performed implicitly. */
export const MAX_TRIAGE_TRANSFER_UNITS = 512 * 1024;
export const MAX_TRIAGE_SIGNATURE_UNITS = 16 * 1024;
export const TRIAGE_TRANSFER_SCHEMA = 'scarp-studio-architecture-triage/1';

export interface TriageTransferPreview {
  readonly ledger: TriageLedger;
  readonly sourceText: string;
  readonly records: number;
  readonly events: number;
  readonly conflicts: readonly string[];
  readonly newRecords: number;
}

const fail = (error: string): TriageResult<never> => ({ ok: false, error });
const obj = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const time = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const disposition = (value: unknown): value is TriageDisposition =>
  value === 'investigating' || value === 'accepted-risk' || value === 'needs-review';
const eventKind = (value: unknown): value is TriageEventKind =>
  value === 'created' || value === 'updated' || value === 'reconfirmed' || value === 'removed';
const severity = (value: unknown): value is TriageRecord['originalSeverity'] =>
  value === 'info' || value === 'review' || value === 'warning' || value === 'high';

/** Reparse the full unambiguous key, never trust an injected display label. */
function canonicalKey(value: unknown): boolean {
  if (!validTriageText(value, MAX_TRIAGE_KEY_UNITS)) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length !== 3) return false;
    const [rule, category, targetKeys] = parsed;
    if (!validTriageText(rule, 120) || !validTriageText(category, 120) ||
        !Array.isArray(targetKeys) || targetKeys.length > 32) return false;
    const seen = new Set<string>();
    let last = '';
    for (const target of targetKeys) {
      if (!validTriageText(target, 2050)) return false;
      const parts: unknown = JSON.parse(target);
      if (!Array.isArray(parts) || parts.length !== 2 ||
          !validTriageText(parts[0], 100) || !validTriageText(parts[1], 1024)) return false;
      if (JSON.stringify(parts) !== target || seen.has(target) || (last && target < last)) return false;
      last = target;
      seen.add(target);
    }
    return JSON.stringify(parsed) === value;
  } catch { return false; }
}

function parseRecord(value: unknown): TriageResult<TriageRecord> {
  if (!obj(value) || !canonicalKey(value.key)) return fail('A review record has an invalid or noncanonical identity.');
  const parsed = JSON.parse(value.key as string) as readonly [string, string, string[]];
  if (value.rule !== parsed[0] || !validTriageText(value.rule, 120) ||
      !validTriageText(value.label, MAX_TRIAGE_LABEL_UNITS, true) ||
      !severity(value.originalSeverity) || !disposition(value.disposition) ||
      !validTriageText(value.note, MAX_TRIAGE_NOTE_UNITS, true) ||
      !validTriageText(value.evidenceSignature, MAX_TRIAGE_SIGNATURE_UNITS, true) ||
      !validTriageText(value.reviewedGeneration, MAX_TRIAGE_GENERATION_UNITS) ||
      !time(value.firstReviewedAt) || !time(value.lastReviewedAt) ||
      value.lastReviewedAt < value.firstReviewedAt || !positive(value.revision))
    return fail('A review record contains invalid fields or timestamps.');
  if (value.disposition === 'accepted-risk' && !(value.note as string).trim())
    return fail('Imported accepted-risk decisions must provide a reason.');
  return { ok: true, value: Object.freeze({
    key: value.key as string,
    rule: value.rule as ArchitectureRuleId,
    label: value.label as string,
    originalSeverity: value.originalSeverity,
    disposition: value.disposition,
    note: value.note as string,
    evidenceSignature: value.evidenceSignature as string,
    reviewedGeneration: value.reviewedGeneration as string,
    firstReviewedAt: value.firstReviewedAt as number,
    lastReviewedAt: value.lastReviewedAt as number,
    revision: value.revision as number,
  }) };
}

function parseEvent(value: unknown): TriageResult<TriageEvent> {
  if (!obj(value) || !positive(value.sequence) || !eventKind(value.kind) ||
      !canonicalKey(value.key) || !time(value.at) ||
      !(value.disposition === null || disposition(value.disposition)) ||
      !validTriageText(value.generation, MAX_TRIAGE_GENERATION_UNITS))
    return fail('An audit event has invalid identity, timestamp or disposition.');
  if (value.kind === 'removed' && value.disposition !== null)
    return fail('A removal audit event cannot retain an active disposition.');
  if (value.kind !== 'removed' && value.disposition === null)
    return fail('An active audit event must identify its disposition.');
  return { ok: true, value: Object.freeze({
    sequence: value.sequence as number,
    kind: value.kind,
    key: value.key as string,
    at: value.at as number,
    disposition: value.disposition,
    generation: value.generation as string,
  }) };
}

/** Strict, size-bounded import which never reads the filesystem. */
export function parseArchitectureTriageTransfer(text: string): TriageResult<TriageLedger> {
  if (!validTriageText(text, MAX_TRIAGE_TRANSFER_UNITS, true))
    return fail('The pasted triage export is oversized or contains unsupported Unicode controls.');
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { return fail('Triage export must be valid JSON.'); }
  if (!obj(data) || data.schema !== TRIAGE_TRANSFER_SCHEMA || !obj(data.ledger))
    return fail('Triage export uses an unsupported schema version.');
  const ledger = data.ledger;
  if (ledger.version !== 1 || !time(ledger.revision) || !positive(ledger.nextSequence) ||
      !Array.isArray(ledger.records) || ledger.records.length > MAX_TRIAGE_RECORDS ||
      !Array.isArray(ledger.events) || ledger.events.length > MAX_TRIAGE_EVENTS)
    return fail('The triage export has invalid revision fields or exceeds session limits.');

  const records: TriageRecord[] = [];
  const seen = new Set<string>();
  for (const value of ledger.records) {
    const result = parseRecord(value);
    if (!result.ok) return result;
    if (seen.has(result.value.key)) return fail('The triage export has duplicate record identities.');
    records.push(result.value);
    seen.add(result.value.key);
  }
  const events: TriageEvent[] = [];
  let previous = 0;
  for (const value of ledger.events) {
    const result = parseEvent(value);
    if (!result.ok) return result;
    if (result.value.sequence <= previous) return fail('Audit event sequences must increase strictly.');
    events.push(result.value);
    previous = result.value.sequence;
  }
  if (ledger.nextSequence <= previous) return fail('The next event sequence must be ahead of the audit log.');
  if (ledger.revision < events.length && events.length <= MAX_TRIAGE_EVENTS)
    return fail('The ledger revision is inconsistent with its audit events.');
  // An import must observe the same memory bound as an interactive review.
  // The transfer format has extra whitespace/header room but the stored
  // session ledger must not bypass that independent capacity check.
  if (JSON.stringify({ records, events }).length > MAX_TRIAGE_LEDGER_UNITS)
    return fail('Imported triage ledger exceeds the bounded session memory limit.');
  return { ok: true, value: Object.freeze({
    version: 1,
    revision: ledger.revision as number,
    nextSequence: ledger.nextSequence as number,
    records: Object.freeze(records),
    events: Object.freeze(events),
  }) };
}

export function exportArchitectureTriageTransfer(ledger: TriageLedger): TriageResult<string> {
  if (!ledger.records.length && !ledger.events.length) return { ok: true, value: JSON.stringify({
    schema: TRIAGE_TRANSFER_SCHEMA, ledger: EMPTY_TRIAGE_LEDGER,
  }, null, 2) };
  const output = JSON.stringify({ schema: TRIAGE_TRANSFER_SCHEMA, ledger }, null, 2);
  if (output.length > MAX_TRIAGE_TRANSFER_UNITS)
    return fail('The session ledger exceeds the 512 Ki UTF-16 export capacity. Remove obsolete reviews first.');
  if (!triageWellFormed(output)) return fail('The session ledger contains invalid Unicode.');
  const checked = parseArchitectureTriageTransfer(output);
  return checked.ok ? { ok: true, value: output } : fail('Cannot export an invalid review ledger: ' + checked.error);
}

/** Preview an import without mutating the current session. */
export function previewArchitectureTriageImport(
  current: TriageLedger,
  json: string,
): TriageResult<TriageTransferPreview> {
  const parsed = parseArchitectureTriageTransfer(json);
  if (!parsed.ok) return parsed;
  const currentRecords = new Map(current.records.map(record => [record.key, record]));
  const conflicts: string[] = [];
  let newRecords = 0;
  for (const incoming of parsed.value.records) {
    const existing = currentRecords.get(incoming.key);
    if (!existing) newRecords++;
    else if (existing.evidenceSignature !== incoming.evidenceSignature ||
             existing.disposition !== incoming.disposition || existing.note !== incoming.note) {
      conflicts.push(incoming.key);
    }
  }
  return { ok: true, value: Object.freeze({
    ledger: parsed.value,
    sourceText: json,
    records: parsed.value.records.length,
    events: parsed.value.events.length,
    conflicts: Object.freeze(conflicts),
    newRecords,
  }) };
}

/** Replace only the exact previewed JSON; never merge conflicting audit chains. */
export function commitArchitectureTriageImport(
  current: TriageLedger,
  preview: TriageTransferPreview,
  pastedJson: string,
  expectedRevision: number,
): TriageResult<TriageLedger> {
  if (current.revision !== expectedRevision)
    return fail('The current review ledger changed after the import preview.');
  if (pastedJson !== preview.sourceText)
    return fail('The pasted export changed after the preview.');
  const parsed = parseArchitectureTriageTransfer(pastedJson);
  if (!parsed.ok) return parsed;
  if (JSON.stringify(parsed.value) !== JSON.stringify(preview.ledger))
    return fail('The pasted export changed after the preview.');
  // An imported ledger may have a lower revision; the session caller must
  // explicitly treat this as a new ledger rather than reuse an old command.
  return { ok: true, value: parsed.value };
}

export function architectureTriageTransferNotice(preview: TriageTransferPreview): string {
  return `Import will REPLACE all session triage decisions and their audit history. ` +
    `${preview.records} imported decisions, ${preview.newRecords} new identities, ` +
    `${preview.conflicts.length} conflicting identities and ${preview.events} audit events. ` +
    'No code, files, compiler diagnostics or governance checks will be changed.';
}
