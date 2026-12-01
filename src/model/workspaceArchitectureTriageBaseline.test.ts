import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARCHITECTURE_REVIEW_SETTINGS,
  type ArchitectureFinding,
  type ArchitectureReview,
} from './workspaceArchitectureReview';
import {
  EMPTY_TRIAGE_BASELINE_STORE,
  MAX_TRIAGE_BASELINES,
  addTriageBaseline,
  captureTriageBaseline,
  compareTriageBaselineToReview,
  compareTriageBaselines,
  exportTriageBaseline,
  filterTriageBaselineChanges,
  removeTriageBaseline,
  triageBaselineDiffSummary,
} from './workspaceArchitectureTriageBaseline';
import type { TriageResult } from './workspaceArchitectureTriage';

function finding(id: string, detail = 'Observed import'): ArchitectureFinding {
  return Object.freeze({
    id, rule: 'unresolved-import', category: 'imports', severity: 'warning',
    title: 'Unresolved ' + id,
    explanation: 'Literal import target unavailable within bounded listing.',
    evidence: [detail], targets: [{ kind: 'import-edge' as const, id, label: 'main:' + id }],
    incompleteEvidence: false,
  });
}
function review(
  findings: readonly ArchitectureFinding[], generation = 'generation-1',
  options: { complete?: boolean; omitted?: number; truncated?: boolean } = {},
): ArchitectureReview {
  return {
    generation, findings, settings: DEFAULT_ARCHITECTURE_REVIEW_SETTINGS,
    omitted: options.omitted ?? 0,
    summary: { total: findings.length, info: 0, review: 0, warning: findings.length, high: 0,
      byCategory: { coverage: 0, imports: findings.length, calls: 0, cycles: 0,
        coupling: 0, entrypoints: 0, structure: 0 },
      complete: options.complete ?? true, truncated: options.truncated ?? false },
  };
}
function unwrap<T>(result: TriageResult<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe('architecture observation baselines', () => {
  it('captures a deterministic, immutable, content-complete snapshot', () => {
    const r = review([finding('a')]);
    const before = JSON.stringify(r);
    const captured = unwrap(captureTriageBaseline(r, 'Before changes', 100, 1));
    expect(captured.findings).toHaveLength(1);
    expect(captured.label).toBe('Before changes');
    expect(captured.generation).toBe('generation-1');
    expect(captured.complete).toBe(true);
    expect(captured.serializedUnits).toBeGreaterThan(0);
    expect(Object.isFrozen(captured.findings)).toBe(true);
    expect(JSON.stringify(r)).toBe(before);
  });

  it('rejects ambiguous review identities rather than inventing a baseline', () => {
    const r = review([finding('a'), { ...finding('a'), id: 'duplicate' }]);
    expect(captureTriageBaseline(r, 'Duplicate', 1, 1).ok).toBe(false);
  });

  it('refuses an already truncated or partially omitted finding inventory', () => {
    const r = review([finding('a')], 'g1', { truncated: true, omitted: 3 });
    expect(captureTriageBaseline(r, 'Truncated', 1, 1).ok).toBe(false);
  });

  it('compares unchanged evidence without depending on graph generation', () => {
    const one = unwrap(captureTriageBaseline(review([finding('a')]), 'Before', 1, 1));
    const two = unwrap(captureTriageBaseline(review([finding('a')], 'g2'), 'After', 2, 2));
    const diff = compareTriageBaselines(one, two);
    expect(diff.added).toBe(0);
    expect(diff.removed).toBe(0);
    expect(diff.changed).toBe(0);
    expect(diff.unchanged).toBe(1);
  });

  it('detects added, removed, and changed observations in one comparison', () => {
    const before = unwrap(captureTriageBaseline(review([finding('a'), finding('b')]), 'Before', 1, 1));
    const after = unwrap(captureTriageBaseline(review([finding('b', 'New target'), finding('c')], 'g2'), 'After', 2, 2));
    const diff = compareTriageBaselines(before, after);
    expect([diff.added, diff.removed, diff.changed, diff.unchanged]).toEqual([1, 1, 1, 0]);
    expect(diff.changes.map(change => change.kind)).toContain('new-observation');
    expect(diff.changes.map(change => change.kind)).toContain('no-longer-observed');
    expect(diff.changes.map(change => change.kind)).toContain('changed-evidence');
  });

  it('does not claim that absent observations are resolved with incomplete coverage', () => {
    const before = unwrap(captureTriageBaseline(review([finding('a')]), 'Before', 1, 1));
    const after = unwrap(captureTriageBaseline(review([], 'g2', { complete: false }), 'After', 2, 2));
    const diff = compareTriageBaselines(before, after);
    expect(diff.complete).toBe(false);
    expect(diff.unverifiable).toBe(1);
    expect(diff.changes[0]!.confidence).toBe('unverifiable');
    expect(triageBaselineDiffSummary(diff)).toContain('Incomplete bounded coverage');
  });

  it('records a separate incomplete confidence level for locally uncertain evidence', () => {
    const before = unwrap(captureTriageBaseline(review([finding('a')]), 'Before', 1, 1));
    const partial = { ...finding('a'), incompleteEvidence: true };
    const after = unwrap(captureTriageBaseline(review([partial], 'g2'), 'After', 2, 2));
    const diff = compareTriageBaselines(before, after);
    expect(diff.changes[0]!.confidence).toBe('incomplete');
  });

  it('compares selected baseline to the current review without changing either', () => {
    const before = unwrap(captureTriageBaseline(review([finding('a')]), 'Before', 1, 1));
    const current = review([finding('a'), finding('b')], 'g2');
    const unchanged = JSON.stringify(current);
    const diff = unwrap(compareTriageBaselineToReview(before, current));
    expect(diff.added).toBe(1);
    expect(JSON.stringify(current)).toBe(unchanged);
  });

  it('filters selected change kinds and title queries deterministically', () => {
    const before = unwrap(captureTriageBaseline(review([finding('a')]), 'Before', 1, 1));
    const after = unwrap(captureTriageBaseline(review([finding('a'), finding('b')]), 'After', 2, 2));
    const diff = compareTriageBaselines(before, after);
    expect(filterTriageBaselineChanges(diff, ['new-observation'], 'Unresolved b')).toHaveLength(1);
    expect(filterTriageBaselineChanges(diff, ['unchanged'], 'Unresolved b')).toHaveLength(0);
  });

  it('supports bounded, auditable session baseline retention', () => {
    let store = EMPTY_TRIAGE_BASELINE_STORE;
    const r = review([finding('a')]);
    for (let index = 0; index < MAX_TRIAGE_BASELINES; index++) {
      store = unwrap(addTriageBaseline(store, r, 'Baseline ' + index, index, store.revision));
    }
    expect(store.baselines).toHaveLength(MAX_TRIAGE_BASELINES);
    expect(addTriageBaseline(store, r, 'Too many', 20, store.revision).ok).toBe(false);
    expect(removeTriageBaseline(store, 1, store.revision - 1).ok).toBe(false);
    const removed = unwrap(removeTriageBaseline(store, 1, store.revision));
    expect(removed.baselines).toHaveLength(MAX_TRIAGE_BASELINES - 1);
    expect(removed.units).toBeLessThan(store.units);
  });

  it('rejects unsafe labels, invalid timestamps and an invalid baseline ID', () => {
    const r = review([]);
    expect(captureTriageBaseline(r, '', 1, 1).ok).toBe(false);
    expect(captureTriageBaseline(r, '\u202eHidden direction', 1, 1).ok).toBe(false);
    expect(captureTriageBaseline(r, 'Good label', -1, 1).ok).toBe(false);
    expect(captureTriageBaseline(r, 'Good label', 1, 0).ok).toBe(false);
  });

  it('provides explicit JSON export with a bounded schema', () => {
    const captured = unwrap(captureTriageBaseline(review([finding('a')]), 'Checkpoint', 1, 1));
    const exported = unwrap(exportTriageBaseline(captured));
    const parsed = JSON.parse(exported) as { schema: string; baseline: { findings: unknown[] } };
    expect(parsed.schema).toBe('scarp-studio-architecture-baseline/1');
    expect(parsed.baseline.findings).toHaveLength(1);
  });
});
