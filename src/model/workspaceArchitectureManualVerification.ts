import type { VerificationItem, VerificationPlan } from './workspaceArchitectureVerificationPlan';

/**
 * Session-only notes recorded by a human after running a suggested check.
 * Recording "pass" is never evidence of Studio having executed that check.
 * Old decisions become stale on any source generation change, even if their
 * lexical task title happens to be identical in a newer capture.
 */
export const MAX_MANUAL_VERIFICATION_RECORDS = 128;
export const MAX_MANUAL_VERIFICATION_EVENTS = 512;
export const MAX_MANUAL_VERIFICATION_UNITS = 256 * 1024;
export const MAX_MANUAL_VERIFICATION_NOTE = 500;
export const MAX_MANUAL_VERIFICATION_ENVIRONMENT = 180;
export const MAX_MANUAL_VERIFICATION_FINGERPRINT = 8192;

export type ManualVerificationOutcome = 'passed' | 'failed' | 'blocked';
export type ManualVerificationEventKind = 'recorded' | 'retested' | 'removed';
export type ManualVerificationEvidence = 'current' | 'stale' | 'not-present';
export interface ManualVerificationRecord {
  readonly id: string;
  readonly title: string;
  readonly outcome: ManualVerificationOutcome;
  readonly planRootId: string;
  readonly generation: string;
  readonly fingerprint: string;
  readonly note: string;
  readonly environment: string;
  readonly firstRecordedAt: number;
  readonly lastRecordedAt: number;
  readonly revision: number;
}
export interface ManualVerificationEvent {
  readonly sequence: number;
  readonly kind: ManualVerificationEventKind;
  readonly id: string;
  readonly at: number;
  readonly outcome: ManualVerificationOutcome | null;
  readonly generation: string;
}
export interface ManualVerificationLedger {
  readonly revision: number;
  readonly nextSequence: number;
  readonly records: readonly ManualVerificationRecord[];
  readonly events: readonly ManualVerificationEvent[];
}
export interface ManualVerificationObservation {
  readonly id: string;
  readonly item: VerificationItem | null;
  readonly record: ManualVerificationRecord | null;
  readonly evidence: ManualVerificationEvidence;
  readonly isCurrent: boolean;
}
export interface ManualVerificationSummary {
  readonly currentPassed: number;
  readonly currentFailed: number;
  readonly currentBlocked: number;
  readonly pending: number;
  readonly stale: number;
  readonly unmatched: number;
  readonly complete: boolean;
  readonly observations: readonly ManualVerificationObservation[];
}
export interface ManualVerificationCommand {
  readonly expectedRevision: number;
  readonly generation: string;
  readonly rootId: string;
  readonly id: string;
  readonly expectedFingerprint: string;
  readonly outcome: ManualVerificationOutcome;
  readonly note: string;
  readonly environment: string;
  readonly at: number;
}
export interface ManualVerificationRemoveCommand {
  readonly expectedRevision: number;
  readonly id: string;
  readonly at: number;
}
export type ManualVerificationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export const EMPTY_MANUAL_VERIFICATION_LEDGER: ManualVerificationLedger = Object.freeze({
  revision: 0, nextSequence: 1, records: Object.freeze([]), events: Object.freeze([]),
});

const reject = (error: string): ManualVerificationResult<never> => Object.freeze({ ok: false, error });
const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
function safeText(value: unknown, limit: number, multiline = false): value is string {
  if (typeof value !== 'string' || value.length > limit || forbidden.test(value) ||
      (!multiline && /[\r\n]/.test(value))) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}
function safeTime(value: number): boolean { return Number.isSafeInteger(value) && value >= 0; }
function knownOutcome(value: unknown): value is ManualVerificationOutcome {
  return value === 'passed' || value === 'failed' || value === 'blocked';
}

/** All planner inputs used to describe one suggested check are captured. */
export function verificationTaskFingerprint(item: VerificationItem): string | null {
  if (!safeText(item.id, 4096) || !safeText(item.title, 180) ||
      !safeText(item.instruction, 600, true) ||
      !Array.isArray(item.sourceIds) || item.sourceIds.length > 16 ||
      !Array.isArray(item.moduleIds) || item.moduleIds.length > 16 ||
      item.sourceIds.some(id => !safeText(id, 1024)) ||
      item.moduleIds.some(id => !safeText(id, 1024))) return null;
  const fingerprint = JSON.stringify([
    item.id, item.category, item.phase, item.priority, item.confidence,
    item.title, item.instruction, item.explanation,
    item.sourceIds, item.moduleIds, item.depth, item.risk,
  ]);
  return fingerprint.length <= MAX_MANUAL_VERIFICATION_FINGERPRINT ? fingerprint : null;
}

/** Explicit manual recording, never an automatic state transition. */
export function recordManualVerification(
  ledger: ManualVerificationLedger,
  plan: VerificationPlan,
  command: ManualVerificationCommand,
): ManualVerificationResult<ManualVerificationLedger> {
  if (!safeTime(command.expectedRevision) || ledger.revision !== command.expectedRevision)
    return reject('The verification ledger changed; refresh the selected check.');
  if (plan.generation !== command.generation || !safeText(command.generation, 256) ||
      plan.rootId !== command.rootId)
    return reject('The proposed check was generated from a different architecture snapshot.');
  if (!knownOutcome(command.outcome)) return reject('Choose a supported manual verification result.');
  if (!safeText(command.note, MAX_MANUAL_VERIFICATION_NOTE, true) ||
      !safeText(command.environment, MAX_MANUAL_VERIFICATION_ENVIRONMENT, true))
    return reject('The note or environment description contains invalid or oversized text.');
  if (!safeTime(command.at)) return reject('Manual verification time is invalid.');
  if (ledger.revision >= Number.MAX_SAFE_INTEGER || ledger.nextSequence >= Number.MAX_SAFE_INTEGER)
    return reject('The session verification revision reached its safe limit.');
  const matches = plan.items.filter(item => item.id === command.id);
  if (matches.length !== 1) return reject('This suggested check no longer has a unique identity.');
  const item = matches[0]!;
  const fingerprint = verificationTaskFingerprint(item);
  if (!fingerprint || fingerprint !== command.expectedFingerprint)
    return reject('The proposed check changed while being reviewed; inspect its latest evidence.');
  const note = command.note.trim();
  if (!note) return reject('Record what was checked and the observed result before saving a manual decision.');
  const old = ledger.records.find(record => record.id === command.id);
  if (!old && ledger.records.length >= MAX_MANUAL_VERIFICATION_RECORDS)
    return reject('The session verification ledger reached its record limit.');
  const at = Math.max(command.at, old?.lastRecordedAt ?? 0);
  const record: ManualVerificationRecord = Object.freeze({
    id: item.id, title: item.title, outcome: command.outcome,
    planRootId: plan.rootId, generation: plan.generation, fingerprint,
    note, environment: command.environment.trim(),
    firstRecordedAt: old?.firstRecordedAt ?? at, lastRecordedAt: at,
    revision: (old?.revision ?? 0) + 1,
  });
  const records = old ? ledger.records.map(value => value.id === command.id ? record : value)
    : [...ledger.records, record];
  const events = [...ledger.events, Object.freeze({
    sequence: ledger.nextSequence, kind: (old ? 'retested' : 'recorded') as ManualVerificationEventKind,
    id: item.id, at, outcome: command.outcome, generation: plan.generation,
  })].slice(-MAX_MANUAL_VERIFICATION_EVENTS);
  if (JSON.stringify({ records, events }).length > MAX_MANUAL_VERIFICATION_UNITS)
    return reject('The session verification ledger reached its bounded memory capacity.');
  return Object.freeze({ ok: true, value: Object.freeze({
    revision: ledger.revision + 1, nextSequence: ledger.nextSequence + 1,
    records: Object.freeze(records), events: Object.freeze(events),
  }) });
}

export function removeManualVerification(
  ledger: ManualVerificationLedger,
  command: ManualVerificationRemoveCommand,
): ManualVerificationResult<ManualVerificationLedger> {
  if (!safeTime(command.expectedRevision) || ledger.revision !== command.expectedRevision)
    return reject('The session verification ledger changed; refresh before removing a record.');
  if (!safeTime(command.at)) return reject('Manual verification removal time is invalid.');
  if (ledger.revision >= Number.MAX_SAFE_INTEGER || ledger.nextSequence >= Number.MAX_SAFE_INTEGER)
    return reject('The session verification revision reached its safe limit.');
  const old = ledger.records.find(item => item.id === command.id);
  if (!old) return reject('The selected manual verification is no longer present.');
  const at = Math.max(command.at, old.lastRecordedAt);
  return Object.freeze({ ok: true, value: Object.freeze({
    revision: ledger.revision + 1, nextSequence: ledger.nextSequence + 1,
    records: Object.freeze(ledger.records.filter(record => record.id !== old.id)),
    events: Object.freeze([...ledger.events, Object.freeze({
      sequence: ledger.nextSequence, kind: 'removed' as const,
      id: old.id, at, outcome: null, generation: old.generation,
    })].slice(-MAX_MANUAL_VERIFICATION_EVENTS)),
  }) });
}

/** A pass is current only for the exact source generation that was reviewed. */
export function projectManualVerification(
  ledger: ManualVerificationLedger,
  plan: VerificationPlan,
): ManualVerificationSummary {
  const observations: ManualVerificationObservation[] = [];
  const known = new Set<string>();
  for (const item of plan.items) {
    if (known.has(item.id)) continue;
    known.add(item.id);
    const record = ledger.records.find(value => value.id === item.id) ?? null;
    const fingerprint = verificationTaskFingerprint(item);
    const isCurrent = !!record && record.generation === plan.generation &&
      record.fingerprint === fingerprint && record.planRootId === plan.rootId;
    observations.push(Object.freeze({
      id: item.id, item, record, isCurrent,
      evidence: !record ? 'not-present' : isCurrent ? 'current' : 'stale',
    }));
  }
  for (const record of ledger.records) {
    if (known.has(record.id)) continue;
    observations.push(Object.freeze({
      id: record.id, item: null, record, evidence: 'not-present', isCurrent: false,
    }));
  }
  const currentPassed = observations.filter(item => item.isCurrent && item.record?.outcome === 'passed').length;
  const currentFailed = observations.filter(item => item.isCurrent && item.record?.outcome === 'failed').length;
  const currentBlocked = observations.filter(item => item.isCurrent && item.record?.outcome === 'blocked').length;
  const pending = observations.filter(item => item.item && !item.isCurrent).length;
  const stale = observations.filter(item => item.record && !item.isCurrent).length;
  const unmatched = observations.filter(item => !item.item && item.record).length;
  // This is completeness of self-reported entries, NOT evidence of any run.
  const complete = !plan.truncated && plan.coverageComplete && plan.dependencyTraceComplete &&
    pending === 0 && currentFailed === 0 && currentBlocked === 0 && stale === 0;
  return Object.freeze({
    currentPassed, currentFailed, currentBlocked, pending, stale, unmatched, complete,
    observations: Object.freeze(observations),
  });
}

export function manualVerificationSummaryText(summary: ManualVerificationSummary): string {
  return `${summary.currentPassed} self-reported passed · ${summary.currentFailed} failed · ` +
    `${summary.currentBlocked} blocked · ${summary.pending} pending checks · ` +
    `${summary.stale} outdated records · ${summary.unmatched} unmatched records. ` +
    'Studio has not independently executed or verified these results.';
}
