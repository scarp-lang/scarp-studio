import { describe, expect, it } from 'vitest';
import {
  EMPTY_MANUAL_VERIFICATION_LEDGER,
  recordManualVerification,
  removeManualVerification,
  projectManualVerification,
  verificationTaskFingerprint,
  manualVerificationSummaryText,
  MAX_MANUAL_VERIFICATION_NOTE,
} from './workspaceArchitectureManualVerification';
import type { VerificationItem, VerificationPlan } from './workspaceArchitectureVerificationPlan';

function task(index = 0): VerificationItem {
  return {
    id: 'item-' + index, category: 'source-verify', phase: 'source', priority: 'high',
    confidence: 'bounded-observation', status: 'proposed',
    title: 'Verify main' + index, instruction: 'Run the installed compiler and inspect diagnostics.',
    explanation: 'An observed source module', sourceIds: ['module-' + index],
    moduleIds: ['module-' + index], depth: 0, risk: 'low',
  };
}
function plan(items: readonly VerificationItem[] = [task()]): VerificationPlan {
  return {
    generation: 'gen-current', rootId: 'main', rootLabel: 'main.srp',
    items, totalCandidates: items.length, omittedCandidates: 0, truncated: false,
    coverageComplete: true, dependencyTraceComplete: true, observedModuleCount: 1,
    warnings: [], categories: { 'source-verify': items.length, 'interface-check': 0,
      'call-review': 0, 'import-review': 0, 'cycle-review': 0, 'risk-review': 0, 'coverage-review': 0 },
  };
}
function command(item: VerificationItem = task()) {
  return { expectedRevision: 0, generation: 'gen-current', rootId: 'main', id: item.id,
    expectedFingerprint: verificationTaskFingerprint(item)!, outcome: 'passed' as const,
    note: 'Compiler verification completed locally without diagnostics.', environment: 'Windows local toolchain', at: 42 };
}
function recorded() {
  const result = recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(), command());
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe('human recorded architecture verification', () => {
  it('has no implicit pass for newly proposed checks', () => {
    const result = projectManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan());
    expect(result.pending).toBe(1);
    expect(result.currentPassed).toBe(0);
    expect(result.complete).toBe(false);
  });
  it('records an explicit self-reported result and audit event', () => {
    const ledger = recorded();
    expect(ledger.records).toHaveLength(1);
    expect(ledger.records[0]?.outcome).toBe('passed');
    expect(ledger.events[0]?.kind).toBe('recorded');
    expect(projectManualVerification(ledger, plan()).currentPassed).toBe(1);
  });
  it('does not imply an actual compiler test occurred', () => {
    expect(manualVerificationSummaryText(projectManualVerification(recorded(), plan())))
      .toContain('Studio has not independently executed');
  });
  it('rejects a stale ledger revision', () => {
    expect(recordManualVerification(recorded(), plan(), command()).ok).toBe(false);
  });
  it('rejects a stale source generation even for an unchanged task', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, { ...plan(), generation: 'new' },
      command()).ok).toBe(false);
    expect(projectManualVerification(recorded(), { ...plan(), generation: 'new' }).stale).toBe(1);
  });
  it('rejects a review after its original task content changes', () => {
    const altered = { ...task(), title: 'Updated title' };
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan([altered]), command()).ok).toBe(false);
    expect(projectManualVerification(recorded(), plan([altered])).stale).toBe(1);
  });
  it('rejects a switch in the selected impact root', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, { ...plan(), rootId: 'other' },
      command()).ok).toBe(false);
    expect(projectManualVerification(recorded(), { ...plan(), rootId: 'other' }).stale).toBe(1);
  });
  it('requires a statement of actual observed evidence', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), note: '  ' }).ok).toBe(false);
  });
  it('rejects oversized notes and bidirectional formatting', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), note: 'x'.repeat(MAX_MANUAL_VERIFICATION_NOTE + 1) }).ok).toBe(false);
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), note: '\u202ereversed' }).ok).toBe(false);
  });
  it('rejects malformed source Unicode in a manual record', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), note: 'bad \ud800' }).ok).toBe(false);
  });
  it('rejects a duplicate task ID rather than recording ambiguous evidence', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan([task(), task()]),
      command()).ok).toBe(false);
  });
  it('rejects unsupported result labels', () => {
    expect(recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), outcome: 'magically-done' as 'passed' }).ok).toBe(false);
  });
  it('does not let source scope truncation count as complete', () => {
    const result = projectManualVerification(recorded(), { ...plan(), truncated: true });
    expect(result.complete).toBe(false);
  });
  it('marks failed manual checks as still needing resolution', () => {
    const result = recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), outcome: 'failed' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const summary = projectManualVerification(result.value, plan());
      expect(summary.currentFailed).toBe(1);
      expect(summary.complete).toBe(false);
    }
  });
  it('marks blocked manual checks as still needing resolution', () => {
    const result = recordManualVerification(EMPTY_MANUAL_VERIFICATION_LEDGER, plan(),
      { ...command(), outcome: 'blocked' });
    if (!result.ok) throw new Error(result.error);
    expect(projectManualVerification(result.value, plan()).currentBlocked).toBe(1);
  });
  it('supports explicit rerun with a new audit event and monotonic timestamp', () => {
    const first = recorded();
    const result = recordManualVerification(first, plan(),
      { ...command(), expectedRevision: 1, outcome: 'failed', at: 10, note: 'Reran and found a regression.' });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.records[0]?.lastRecordedAt).toBe(42);
    expect(result.value.records[0]?.revision).toBe(2);
    expect(result.value.events[1]?.kind).toBe('retested');
  });
  it('keeps historical results even when a task drops out of the bounded plan', () => {
    const result = projectManualVerification(recorded(), plan([]));
    expect(result.unmatched).toBe(1);
    expect(result.stale).toBe(1);
  });
  it('only removes a result through explicit matching revision action', () => {
    const first = recorded();
    const invalid = removeManualVerification(first, { expectedRevision: 0, id: task().id, at: 50 });
    expect(invalid.ok).toBe(false);
    const result = removeManualVerification(first, { expectedRevision: 1, id: task().id, at: 50 });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.records).toHaveLength(0);
    expect(result.value.events[1]?.kind).toBe('removed');
    expect(projectManualVerification(result.value, plan()).pending).toBe(1);
  });
  it('retains full audit ordering for a mixed sequence of manual outcomes', () => {
    const tasks = [task(0),task(1),task(2),task(3)];
    const current = plan(tasks);
    let ledger = EMPTY_MANUAL_VERIFICATION_LEDGER;
    const statuses = ['passed', 'failed', 'blocked', 'passed'] as const;
    for (let i = 0; i < tasks.length; i++) {
      const result = recordManualVerification(ledger, current, {
        ...command(tasks[i]), expectedRevision: ledger.revision, outcome: statuses[i]!, at: 100 + i,
      });
      if (!result.ok) throw new Error(result.error);
      ledger = result.value;
    }
    expect(ledger.events.map(event => event.sequence)).toEqual([1,2,3,4]);
    const result = projectManualVerification(ledger, current);
    expect(result.currentPassed).toBe(2);
    expect(result.currentFailed).toBe(1);
    expect(result.currentBlocked).toBe(1);
  });
});
