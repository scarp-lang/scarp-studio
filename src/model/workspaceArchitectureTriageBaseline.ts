import type { ArchitectureFindingSeverity, ArchitectureReview } from './workspaceArchitectureReview';
import {
  architectureFindingEvidenceSignature,
  architectureFindingTriageKey,
  MAX_TRIAGE_LABEL_UNITS,
  triageWellFormed,
  validTriageText,
  type TriageResult,
} from './workspaceArchitectureTriage';

/**
 * Portable session baselines for observed finding identities and exact evidence.
 * Do not equate a disappeared lexical observation with a compiler fix.
 */
export const MAX_TRIAGE_BASELINES = 12;
export const MAX_TRIAGE_BASELINE_FINDINGS = 320;
export const MAX_TRIAGE_BASELINE_BYTES = 1024 * 1024;
export const MAX_TRIAGE_DIFF_ITEMS = 320;

export interface TriageBaselineFinding {
  readonly key: string;
  readonly signature: string;
  readonly severity: ArchitectureFindingSeverity;
  readonly title: string;
  readonly incompleteEvidence: boolean;
}
export interface TriageBaseline {
  readonly id: number;
  readonly label: string;
  readonly capturedAt: number;
  readonly generation: string;
  readonly complete: boolean;
  readonly omitted: number;
  readonly findings: readonly TriageBaselineFinding[];
  readonly serializedUnits: number;
}
export interface TriageBaselineStore {
  readonly revision: number;
  readonly nextId: number;
  readonly units: number;
  readonly baselines: readonly TriageBaseline[];
}
export type TriageBaselineChangeKind =
  | 'new-observation' | 'no-longer-observed' | 'changed-evidence' | 'unchanged';
export type TriageBaselineConfidence = 'observed' | 'incomplete' | 'unverifiable';
export interface TriageBaselineChange {
  readonly key: string;
  readonly kind: TriageBaselineChangeKind;
  readonly confidence: TriageBaselineConfidence;
  readonly before: TriageBaselineFinding | null;
  readonly after: TriageBaselineFinding | null;
}
export interface TriageBaselineDiff {
  readonly beforeId: number;
  readonly afterId: number;
  readonly beforeGeneration: string;
  readonly afterGeneration: string;
  readonly complete: boolean;
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly unchanged: number;
  readonly unverifiable: number;
  readonly truncated: boolean;
  readonly changes: readonly TriageBaselineChange[];
}

export const EMPTY_TRIAGE_BASELINE_STORE: TriageBaselineStore = Object.freeze({
  revision: 0, nextId: 1, units: 0, baselines: Object.freeze([]),
});

const fail = (error: string): TriageResult<never> => ({ ok: false, error });
const positive = (value: number): boolean => Number.isSafeInteger(value) && value > 0;
const timestamp = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const sourceComplete = (review: ArchitectureReview): boolean =>
  review.summary.complete && !review.summary.truncated && review.omitted === 0;

function boundedFindings(review: ArchitectureReview): TriageResult<readonly TriageBaselineFinding[]> {
  if (review.findings.length > MAX_TRIAGE_BASELINE_FINDINGS || review.summary.truncated || review.omitted > 0)
    return fail('A truncated architecture review cannot be used for an exact baseline.');
  const found: TriageBaselineFinding[] = [];
  const seen = new Set<string>();
  for (const finding of review.findings) {
    const key = architectureFindingTriageKey(finding);
    const signature = architectureFindingEvidenceSignature(finding);
    if (!key || !signature || seen.has(key))
      return fail('Architecture review contains ambiguous identities or unsupported evidence.');
    seen.add(key);
    found.push(Object.freeze({
      key, signature, severity: finding.severity,
      title: finding.title.slice(0, MAX_TRIAGE_LABEL_UNITS),
      incompleteEvidence: finding.incompleteEvidence,
    }));
  }
  found.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return { ok: true, value: Object.freeze(found) };
}

export function captureTriageBaseline(
  review: ArchitectureReview, label: string, at: number, id: number,
): TriageResult<TriageBaseline> {
  if (!positive(id)) return fail('Baseline identity must be a positive safe integer.');
  if (!timestamp(at)) return fail('Baseline capture time must be a nonnegative safe integer.');
  if (!validTriageText(label, MAX_TRIAGE_LABEL_UNITS) || !label.trim())
    return fail('Use a nonempty baseline label of at most 180 characters without controls.');
  if (!validTriageText(review.generation, 256)) return fail('Architecture generation is invalid.');
  const bounded = boundedFindings(review);
  if (!bounded.ok) return bounded;
  const candidate = {
    id, label: label.trim(), capturedAt: at, generation: review.generation,
    complete: sourceComplete(review), omitted: review.omitted,
    findings: bounded.value,
  };
  const units = JSON.stringify(candidate).length;
  if (units > MAX_TRIAGE_BASELINE_BYTES)
    return fail('A single baseline exceeds the bounded session memory capacity.');
  return { ok: true, value: Object.freeze({ ...candidate, serializedUnits: units }) };
}

export function addTriageBaseline(
  store: TriageBaselineStore, review: ArchitectureReview, label: string, at: number,
  expectedRevision: number,
): TriageResult<TriageBaselineStore> {
  if (store.revision !== expectedRevision) return fail('The baseline store changed before capture.');
  if (store.baselines.length >= MAX_TRIAGE_BASELINES)
    return fail('The session already holds 12 baselines. Remove an obsolete one first.');
  const created = captureTriageBaseline(review, label, at, store.nextId);
  if (!created.ok) return created;
  const units = store.units + created.value.serializedUnits;
  if (units > MAX_TRIAGE_BASELINE_BYTES)
    return fail('Session baselines exceed their 1 Mi UTF-16 memory limit.');
  return { ok: true, value: Object.freeze({
    revision: store.revision + 1,
    nextId: store.nextId + 1,
    units,
    baselines: Object.freeze([created.value, ...store.baselines]),
  }) };
}

export function removeTriageBaseline(
  store: TriageBaselineStore, id: number, expectedRevision: number,
): TriageResult<TriageBaselineStore> {
  if (store.revision !== expectedRevision) return fail('The baseline store changed before removal.');
  const entry = store.baselines.find(item => item.id === id);
  if (!entry) return fail('That baseline no longer exists in this session.');
  return { ok: true, value: Object.freeze({
    revision: store.revision + 1,
    nextId: store.nextId,
    units: Math.max(0, store.units - entry.serializedUnits),
    baselines: Object.freeze(store.baselines.filter(item => item.id !== id)),
  }) };
}

export function compareTriageBaselines(
  before: TriageBaseline, after: TriageBaseline,
): TriageBaselineDiff {
  const old = new Map(before.findings.map(item => [item.key, item]));
  const current = new Map(after.findings.map(item => [item.key, item]));
  const keys = [...new Set([...old.keys(), ...current.keys()])].sort();
  const complete = before.complete && after.complete && before.omitted === 0 && after.omitted === 0;
  const changes: TriageBaselineChange[] = [];
  let added = 0, removed = 0, changed = 0, unchanged = 0, unverifiable = 0;
  for (const key of keys) {
    const left = old.get(key) ?? null;
    const right = current.get(key) ?? null;
    let kind: TriageBaselineChangeKind;
    if (!left) { kind = 'new-observation'; added++; }
    else if (!right) { kind = 'no-longer-observed'; removed++; }
    else if (left.signature !== right.signature) { kind = 'changed-evidence'; changed++; }
    else { kind = 'unchanged'; unchanged++; }
    const confidence: TriageBaselineConfidence = !complete && (left === null || right === null)
      ? 'unverifiable' : (left?.incompleteEvidence || right?.incompleteEvidence)
        ? 'incomplete' : 'observed';
    if (confidence === 'unverifiable') unverifiable++;
    if (changes.length < MAX_TRIAGE_DIFF_ITEMS) {
      changes.push(Object.freeze({ key, kind, confidence, before: left, after: right }));
    }
  }
  return Object.freeze({
    beforeId: before.id, afterId: after.id,
    beforeGeneration: before.generation, afterGeneration: after.generation,
    complete,
    added, removed, changed, unchanged, unverifiable,
    truncated: keys.length > MAX_TRIAGE_DIFF_ITEMS,
    changes: Object.freeze(changes),
  });
}

export function compareTriageBaselineToReview(
  baseline: TriageBaseline, review: ArchitectureReview,
): TriageResult<TriageBaselineDiff> {
  const current = captureTriageBaseline(review, 'Current observation', 0, Number.MAX_SAFE_INTEGER);
  if (!current.ok) return current;
  return { ok: true, value: compareTriageBaselines(baseline, current.value) };
}

/** Single human-readable sentence, intentionally not a claim of resolved bugs. */
export function triageBaselineDiffSummary(diff: TriageBaselineDiff): string {
  const quality = diff.complete ? 'Complete within bounded editor coverage' : 'Incomplete bounded coverage';
  return `${diff.added} new observations · ${diff.removed} no longer observed · ` +
    `${diff.changed} changed evidence · ${diff.unchanged} unchanged · ` +
    `${diff.unverifiable} unverifiable · ${quality}`;
}

/**
 * Explicit JSON baseline export. Kept separate from the triage-decision
 * transfer because source evidence signatures may contain source snippets.
 */
export function exportTriageBaseline(baseline: TriageBaseline): TriageResult<string> {
  const text = JSON.stringify({ schema: 'scarp-studio-architecture-baseline/1', baseline }, null, 2);
  if (text.length > MAX_TRIAGE_BASELINE_BYTES || !triageWellFormed(text))
    return fail('The selected baseline cannot fit the bounded JSON export.');
  return { ok: true, value: text };
}

/** Visible comparison rows can be filtered by change kind without recompute. */
export function filterTriageBaselineChanges(
  diff: TriageBaselineDiff,
  kinds: readonly TriageBaselineChangeKind[],
  search: string,
): readonly TriageBaselineChange[] {
  const accepted = new Set(kinds);
  const query = search.trim().toLocaleLowerCase().slice(0, 120);
  return Object.freeze(diff.changes.filter(item => {
    if (accepted.size > 0 && !accepted.has(item.kind)) return false;
    if (!query) return true;
    const label = item.after?.title ?? item.before?.title ?? '';
    return label.toLocaleLowerCase().includes(query) || item.key.toLocaleLowerCase().includes(query);
  }));
}
