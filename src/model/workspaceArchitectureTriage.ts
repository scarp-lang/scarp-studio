import type {
  ArchitectureFinding,
  ArchitectureFindingSeverity,
  ArchitectureReview,
  ArchitectureRuleId,
} from './workspaceArchitectureReview';

/**
 * Session-local human decisions about bounded, lexical architecture evidence.
 * The ledger is deliberately separate from compiler diagnostics and from the
 * governance decision engine. Acknowledgement must NEVER suppress a finding.
 */
export const MAX_TRIAGE_RECORDS = 320;
export const MAX_TRIAGE_EVENTS = 768;
export const MAX_TRIAGE_LEDGER_UNITS = 440 * 1024;
export const MAX_TRIAGE_NOTE_UNITS = 400;
export const MAX_TRIAGE_LABEL_UNITS = 180;
export const MAX_TRIAGE_GENERATION_UNITS = 256;
export const MAX_TRIAGE_TARGETS = 32;
export const MAX_TRIAGE_KEY_UNITS = 4096;

export type TriageDisposition = 'investigating' | 'accepted-risk' | 'needs-review';
export type TriagePresence = 'present' | 'missing' | 'unverified';
export type TriageEvidenceState = 'current' | 'changed' | 'unverified';
export type TriageEventKind = 'created' | 'updated' | 'reconfirmed' | 'removed';

export interface TriageRecord {
  readonly key: string;
  readonly rule: ArchitectureRuleId;
  readonly label: string;
  readonly originalSeverity: ArchitectureFindingSeverity;
  readonly disposition: TriageDisposition;
  readonly note: string;
  readonly evidenceSignature: string;
  readonly reviewedGeneration: string;
  readonly firstReviewedAt: number;
  readonly lastReviewedAt: number;
  readonly revision: number;
}

export interface TriageEvent {
  readonly sequence: number;
  readonly kind: TriageEventKind;
  readonly key: string;
  readonly at: number;
  readonly disposition: TriageDisposition | null;
  readonly generation: string;
}

export interface TriageLedger {
  readonly version: 1;
  readonly revision: number;
  readonly nextSequence: number;
  readonly records: readonly TriageRecord[];
  readonly events: readonly TriageEvent[];
}

export interface TriageObservation {
  readonly key: string;
  readonly finding: ArchitectureFinding | null;
  readonly record: TriageRecord | null;
  readonly presence: TriagePresence;
  readonly evidence: TriageEvidenceState;
  readonly requiresReview: boolean;
  readonly disposition: TriageDisposition | 'unreviewed';
}

export interface TriageProjection {
  readonly generation: string;
  readonly complete: boolean;
  readonly observations: readonly TriageObservation[];
  readonly reviewed: number;
  readonly unreviewed: number;
  readonly changed: number;
  readonly missing: number;
  readonly unverified: number;
  readonly acceptedRisk: number;
  readonly investigating: number;
}

export interface TriageCommand {
  readonly expectedRevision: number;
  readonly generation: string;
  readonly key: string;
  /** The evidence displayed when the human began their review. */
  readonly expectedEvidenceSignature?: string;
  readonly disposition: TriageDisposition;
  readonly note: string;
  readonly at: number;
}

export interface TriageRemoveCommand {
  readonly expectedRevision: number;
  readonly key: string;
  readonly at: number;
}

export type TriageResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export const EMPTY_TRIAGE_LEDGER: TriageLedger = Object.freeze({
  version: 1,
  revision: 0,
  nextSequence: 1,
  records: Object.freeze([]),
  events: Object.freeze([]),
});

const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const fail = (error: string): TriageResult<never> => Object.freeze({ ok: false, error });

/** Reject lone surrogates; TextEncoder would silently replace them. */
export function triageWellFormed(value: string): boolean {
  for (let offset = 0; offset < value.length; offset++) {
    const unit = value.charCodeAt(offset);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(++offset);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

export function validTriageText(value: unknown, maximum: number, allowLineBreak = false): value is string {
  return typeof value === 'string' && value.length <= maximum && triageWellFormed(value) &&
    !forbidden.test(value) && (allowLineBreak || !/[\r\n]/.test(value));
}

/** A deterministic identity; no checksum collisions and no lexical title dependency. */
export function architectureFindingTriageKey(finding: ArchitectureFinding): string | null {
  if (!validTriageText(finding.rule, 120) || !validTriageText(finding.category, 120) ||
      !Array.isArray(finding.targets) || finding.targets.length > MAX_TRIAGE_TARGETS) return null;
  const targets: string[] = [];
  const seen = new Set<string>();
  for (const target of finding.targets) {
    if (!validTriageText(target.kind, 100) || !validTriageText(target.id, 1024)) return null;
    const key = JSON.stringify([target.kind, target.id]);
    if (!seen.has(key)) targets.push(key);
    seen.add(key);
  }
  targets.sort();
  // Non-empty targetless findings use the rule and category, never a changing
  // title or generated finding position. When multiple targetless findings
  // share a rule this intentionally makes their review ambiguous and refuses
  // to apply a decision to either one.
  const key = JSON.stringify([finding.rule, finding.category, targets]);
  return key.length <= MAX_TRIAGE_KEY_UNITS ? key : null;
}

function safeEvidence(value: string, maximum = 1024): string | null {
  return validTriageText(value, maximum, true) ? value : null;
}

/**
 * Evidence signature contains actual observed evidence, not the graph-wide
 * generation. A change in unrelated source must not invalidate this review.
 * Incomplete observations can never be reconfirmed as fully verified.
 */
export function architectureFindingEvidenceSignature(finding: ArchitectureFinding): string | null {
  if (!safeEvidence(finding.title) || !safeEvidence(finding.explanation, 3000) ||
      !validTriageText(finding.severity, 32) || !Array.isArray(finding.evidence) ||
      finding.evidence.length > MAX_TRIAGE_TARGETS) return null;
  if (finding.evidence.some(item => safeEvidence(item, 2000) === null)) return null;
  if (finding.targets.some(item => safeEvidence(item.label, 300) === null)) return null;
  const sortedTargets = finding.targets.map(target => [target.kind, target.id, target.label])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const signature = JSON.stringify([
    finding.rule, finding.category, finding.severity, finding.title, finding.explanation,
    finding.evidence, sortedTargets,
    finding.incompleteEvidence,
  ]);
  // Do not build a large retained ledger from arbitrary source strings.
  return signature.length <= 16 * 1024 ? signature : null;
}

function finiteTime(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validDisposition(value: unknown): value is TriageDisposition {
  return value === 'investigating' || value === 'accepted-risk' || value === 'needs-review';
}

function reviewIsComplete(review: ArchitectureReview): boolean {
  return review.summary.complete && !review.summary.truncated && review.omitted === 0;
}

interface IndexedFinding {
  readonly key: string;
  readonly finding: ArchitectureFinding;
  readonly signature: string;
}

/** Protect actions against identity collisions within one review generation. */
function indexFindings(review: ArchitectureReview): Map<string, IndexedFinding | null> {
  const indexed = new Map<string, IndexedFinding | null>();
  for (const finding of review.findings) {
    const key = architectureFindingTriageKey(finding);
    if (key === null) continue;
    const signature = architectureFindingEvidenceSignature(finding);
    if (signature === null || indexed.has(key)) {
      indexed.set(key, null);
      continue;
    }
    indexed.set(key, { key, finding, signature });
  }
  return indexed;
}

/** No implicit decisions: untracked findings remain visible as unreviewed. */
export function projectArchitectureTriage(ledger: TriageLedger, review: ArchitectureReview): TriageProjection {
  const lookup = indexFindings(review);
  const records = new Map(ledger.records.map(record => [record.key, record]));
  const observations: TriageObservation[] = [];
  for (const [key, indexed] of lookup) {
    const record = records.get(key) ?? null;
    const finding = indexed?.finding ?? null;
    const presence: TriagePresence = indexed ? 'present' : 'unverified';
    const evidence: TriageEvidenceState = !indexed || indexed.finding.incompleteEvidence
      ? 'unverified' : !record || record.evidenceSignature === indexed.signature ? 'current' : 'changed';
    observations.push(Object.freeze({
      key, finding, record, presence, evidence,
      requiresReview: !record || evidence !== 'current',
      disposition: record?.disposition ?? 'unreviewed',
    }));
  }
  for (const record of ledger.records) {
    if (lookup.has(record.key)) continue;
    const complete = reviewIsComplete(review);
    observations.push(Object.freeze({
      key: record.key, finding: null, record,
      presence: complete ? 'missing' : 'unverified',
      evidence: 'unverified', requiresReview: true, disposition: record.disposition,
    }));
  }
  observations.sort((a, b) => {
    const priority = (item: TriageObservation) => !item.record ? 0 : item.requiresReview ? 1 : 2;
    return priority(a) - priority(b) || a.key.localeCompare(b.key);
  });
  const tracked = observations.filter(item => item.record !== null);
  return Object.freeze({
    generation: review.generation,
    complete: reviewIsComplete(review),
    observations: Object.freeze(observations),
    reviewed: tracked.length,
    unreviewed: observations.filter(item => item.record === null).length,
    changed: observations.filter(item => item.evidence === 'changed').length,
    missing: observations.filter(item => item.presence === 'missing').length,
    unverified: observations.filter(item => item.presence === 'unverified' || item.evidence === 'unverified').length,
    acceptedRisk: tracked.filter(item => item.record?.disposition === 'accepted-risk').length,
    investigating: tracked.filter(item => item.record?.disposition === 'investigating').length,
  });
}

function appendEvent(ledger: TriageLedger, event: Omit<TriageEvent, 'sequence'>): readonly TriageEvent[] {
  const next = Object.freeze({ ...event, sequence: ledger.nextSequence });
  return Object.freeze([...ledger.events, next].slice(-MAX_TRIAGE_EVENTS));
}

/**
 * Commit a human decision only for an *exact* live finding. The caller passes
 * its rendered review generation; deferred UI refreshes cannot silently
 * approve evidence which the user did not see.
 */
export function recordArchitectureTriage(
  ledger: TriageLedger,
  review: ArchitectureReview,
  command: TriageCommand,
): TriageResult<TriageLedger> {
  if (!Number.isSafeInteger(command.expectedRevision) || command.expectedRevision !== ledger.revision)
    return fail('The triage ledger changed. Review the latest state before trying again.');
  if (command.generation !== review.generation ||
      !validTriageText(command.generation, MAX_TRIAGE_GENERATION_UNITS))
    return fail('The architecture observation changed. Refresh the review before recording a decision.');
  if (!validDisposition(command.disposition)) return fail('Choose a supported triage disposition.');
  if (!validTriageText(command.note, MAX_TRIAGE_NOTE_UNITS, true))
    return fail('Review note must be valid Unicode, at most 400 characters, without invisible controls.');
  if (!finiteTime(command.at)) return fail('Review time must be a nonnegative safe integer.');
  if (ledger.revision >= Number.MAX_SAFE_INTEGER || ledger.nextSequence >= Number.MAX_SAFE_INTEGER)
    return fail('Review ledger revision capacity was reached.');
  const indexed = indexFindings(review).get(command.key);
  if (!indexed) return fail('The selected finding is absent, ambiguous, or has unsupported evidence.');
  if (command.expectedEvidenceSignature !== undefined && command.expectedEvidenceSignature !== indexed.signature)
    return fail('The finding evidence changed while it was being reviewed. Open the latest observation again.');
  if (indexed.finding.incompleteEvidence && command.disposition === 'accepted-risk')
    return fail('Incomplete evidence cannot be accepted as a reviewed risk.');
  const previous = ledger.records.find(record => record.key === command.key);
  if (!previous && ledger.records.length >= MAX_TRIAGE_RECORDS)
    return fail('The session triage ledger reached its 320-finding limit.');
  const note = command.note.trim();
  if (command.disposition === 'accepted-risk' && !note)
    return fail('State the reason before accepting an observed architecture risk.');
  const eventKind: TriageEventKind = previous
    ? previous.evidenceSignature !== indexed.signature ? 'reconfirmed' : 'updated' : 'created';
  const label = indexed.finding.title.slice(0, MAX_TRIAGE_LABEL_UNITS);
  const timestamp = Math.max(command.at, previous?.lastReviewedAt ?? 0);
  const nextRecord: TriageRecord = Object.freeze({
    key: command.key,
    rule: indexed.finding.rule,
    label,
    originalSeverity: indexed.finding.severity,
    disposition: command.disposition,
    note,
    evidenceSignature: indexed.signature,
    reviewedGeneration: review.generation,
    firstReviewedAt: previous?.firstReviewedAt ?? timestamp,
    lastReviewedAt: timestamp,
    revision: (previous?.revision ?? 0) + 1,
  });
  const records = previous
    ? ledger.records.map(record => record.key === command.key ? nextRecord : record)
    : [...ledger.records, nextRecord];
  const events = appendEvent(ledger, {
    key: command.key, kind: eventKind, at: timestamp,
    disposition: command.disposition, generation: review.generation,
  });
  if (JSON.stringify({ records, events }).length > MAX_TRIAGE_LEDGER_UNITS)
    return fail('The session review ledger reached its bounded memory capacity.');
  return Object.freeze({ ok: true, value: Object.freeze({
    version: 1, revision: ledger.revision + 1,
    nextSequence: ledger.nextSequence + 1,
    records: Object.freeze(records),
    events,
  }) });
}

/** Remove is a separate, explicit action, never an implicit UI filter. */
export function removeArchitectureTriage(
  ledger: TriageLedger, command: TriageRemoveCommand,
): TriageResult<TriageLedger> {
  if (!Number.isSafeInteger(command.expectedRevision) || command.expectedRevision !== ledger.revision)
    return fail('The triage ledger changed. Refresh before removing a decision.');
  if (!finiteTime(command.at)) return fail('Removal time must be a nonnegative safe integer.');
  if (ledger.revision >= Number.MAX_SAFE_INTEGER || ledger.nextSequence >= Number.MAX_SAFE_INTEGER)
    return fail('Review ledger revision capacity was reached.');
  const previous = ledger.records.find(record => record.key === command.key);
  if (!previous) return fail('This triage record is no longer present.');
  const at = Math.max(previous.lastReviewedAt, command.at);
  return Object.freeze({ ok: true, value: Object.freeze({
    version: 1, revision: ledger.revision + 1,
    nextSequence: ledger.nextSequence + 1,
    records: Object.freeze(ledger.records.filter(record => record.key !== command.key)),
    events: appendEvent(ledger, {
      key: command.key, kind: 'removed', at, disposition: null,
      generation: previous.reviewedGeneration,
    }),
  }) });
}

export function triageDispositionLabel(value: TriageDisposition | 'unreviewed'): string {
  switch (value) {
    case 'unreviewed': return 'Not yet reviewed';
    case 'investigating': return 'Investigating';
    case 'accepted-risk': return 'Accepted risk (manual decision)';
    case 'needs-review': return 'Needs follow-up review';
  }
}

export function triageEvidenceLabel(item: TriageObservation): string {
  if (item.presence === 'missing') return 'No longer observed in this complete bounded capture';
  if (item.presence === 'unverified') return 'Cannot verify presence from the current bounded capture';
  if (item.evidence === 'changed') return 'Observed evidence changed since the human decision';
  if (item.evidence === 'unverified') return 'Observed evidence is incomplete';
  return 'Observed evidence matches the reviewed record';
}

export function triageSummary(projection: TriageProjection): string {
  const total = projection.observations.length;
  return `${total} findings and tracked identities · ${projection.unreviewed} unreviewed · ` +
    `${projection.changed} changed evidence · ${projection.missing} not observed · ` +
    `${projection.unverified} unverifiable`;
}
