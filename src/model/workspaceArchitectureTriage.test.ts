import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARCHITECTURE_REVIEW_SETTINGS,
  type ArchitectureFinding,
  type ArchitectureReview,
} from './workspaceArchitectureReview';
import {
  EMPTY_TRIAGE_LEDGER,
  MAX_TRIAGE_NOTE_UNITS,
  architectureFindingEvidenceSignature,
  architectureFindingTriageKey,
  projectArchitectureTriage,
  recordArchitectureTriage,
  removeArchitectureTriage,
  triageEvidenceLabel,
  triageWellFormed,
  validTriageText,
  type TriageCommand,
  type TriageLedger,
  type TriageResult,
} from './workspaceArchitectureTriage';

function observation(options: Partial<ArchitectureFinding> = {}): ArchitectureFinding {
  return Object.freeze({
    id: 'example',
    rule: 'ambiguous-call', category: 'calls', severity: 'warning',
    title: 'Observed ambiguous call', explanation: 'Two lexical candidates are possible.',
    evidence: ['Two candidate symbols'],
    targets: [{ kind: 'symbol' as const, id: 'symbol-a', label: 'main::calculate' }],
    incompleteEvidence: false,
    ...options,
  });
}
function review(
  findings: readonly ArchitectureFinding[] = [observation()],
  options: { generation?: string; complete?: boolean; truncated?: boolean; omitted?: number } = {},
): ArchitectureReview {
  const count = (severity: ArchitectureFinding['severity']) => findings.filter(f => f.severity === severity).length;
  return Object.freeze({
    generation: options.generation ?? 'generation-1',
    findings, settings: DEFAULT_ARCHITECTURE_REVIEW_SETTINGS,
    omitted: options.omitted ?? 0,
    summary: {
      total: findings.length, info: count('info'), review: count('review'),
      warning: count('warning'), high: count('high'),
      byCategory: { coverage: 0, imports: 0, calls: findings.length, cycles: 0,
        coupling: 0, entrypoints: 0, structure: 0 },
      truncated: options.truncated ?? false,
      complete: options.complete ?? true,
    },
  });
}
function unwrap<T>(result: TriageResult<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
function command(finding: ArchitectureFinding, overrides: Partial<TriageCommand> = {}): TriageCommand {
  return {
    expectedRevision: 0, generation: 'generation-1',
    key: architectureFindingTriageKey(finding)!,
    disposition: 'investigating', note: 'Requires compiler confirmation.', at: 100,
    ...overrides,
  };
}
function ledgerFor(finding = observation()): TriageLedger {
  return unwrap(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, review([finding]), command(finding)));
}

describe('architecture triage identity and evidence', () => {
  it('derives a stable identity from rule/category/target kind and ID', () => {
    const original = observation();
    const changed = observation({ title: 'Different title', severity: 'high', evidence: ['New'] });
    expect(architectureFindingTriageKey(original)).toBe(architectureFindingTriageKey(changed));
    expect(architectureFindingEvidenceSignature(original)).not.toBe(architectureFindingEvidenceSignature(changed));
  });

  it('normalizes the order of independent targets without relying on display labels', () => {
    const targets = [
      { kind: 'module' as const, id: 'module-1', label: 'First' },
      { kind: 'symbol' as const, id: 'symbol-2', label: 'Second' },
    ];
    expect(architectureFindingTriageKey(observation({ targets })))
      .toBe(architectureFindingTriageKey(observation({ targets: [...targets].reverse() })));
  });

  it('does not accept malformed target or evidence identities', () => {
    expect(architectureFindingTriageKey(observation({ targets: [
      { kind: 'module', id: '\u202e', label: 'spoofed' },
    ] }))).toBeNull();
    expect(architectureFindingEvidenceSignature(observation({ evidence: ['\ud800'] }))).toBeNull();
  });

  it('rejects duplicate review identities rather than applying a decision ambiguously', () => {
    const first = observation();
    const second = observation({ id: 'other', title: 'Different evidence' });
    const current = review([first, second]);
    expect(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, current, command(first)).ok).toBe(false);
    const projection = projectArchitectureTriage(EMPTY_TRIAGE_LEDGER, current);
    expect(projection.observations).toHaveLength(1);
    expect(projection.observations[0]!.presence).toBe('unverified');
  });

  it('rejects unpaired surrogates and invisible directional controls', () => {
    expect(triageWellFormed('\ud800')).toBe(false);
    expect(triageWellFormed('\udc00')).toBe(false);
    expect(triageWellFormed('𐀀')).toBe(true);
    expect(validTriageText('a\u202eb', 100)).toBe(false);
    expect(validTriageText('valid\nline', 100, true)).toBe(true);
  });
});

describe('architecture triage decisions', () => {
  it('records explicit human review without mutating the source review', () => {
    const finding = observation();
    const current = review([finding]);
    const before = JSON.stringify(current);
    const ledger = unwrap(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, current, command(finding)));
    expect(JSON.stringify(current)).toBe(before);
    expect(ledger.revision).toBe(1);
    expect(ledger.nextSequence).toBe(2);
    expect(ledger.records).toHaveLength(1);
    expect(ledger.events[0]!.kind).toBe('created');
    expect(Object.isFrozen(ledger.records[0]!)).toBe(true);
  });

  it('rejects stale user actions against the state revision and graph generation', () => {
    const finding = observation();
    const current = review([finding]);
    const ledger = ledgerFor(finding);
    expect(recordArchitectureTriage(ledger, current, command(finding)).ok).toBe(false);
    expect(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, current,
      command(finding, { generation: 'old-generation' })).ok).toBe(false);
  });

  it('requires an explanation before accepting a risk', () => {
    const finding = observation();
    const result = recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, review([finding]),
      command(finding, { disposition: 'accepted-risk', note: '   ' }));
    expect(result.ok).toBe(false);
  });

  it('refuses accepted-risk decisions when the source evidence is incomplete', () => {
    const finding = observation({ incompleteEvidence: true });
    expect(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, review([finding]),
      command(finding, { disposition: 'accepted-risk', note: 'Reason supplied' })).ok).toBe(false);
  });

  it('bounds and validates review notes before recording them', () => {
    const finding = observation();
    for (const note of ['x'.repeat(MAX_TRIAGE_NOTE_UNITS + 1), 'spoof\u202e', 'bad\ud800']) {
      expect(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, review([finding]),
        command(finding, { note })).ok).toBe(false);
    }
  });

  it('keeps review current when unrelated generation changes without evidence changes', () => {
    const ledger = ledgerFor();
    const projection = projectArchitectureTriage(ledger, review([observation()], { generation: 'generation-2' }));
    expect(projection.changed).toBe(0);
    expect(projection.observations[0]!.requiresReview).toBe(false);
  });

  it('flags changed evidence and allows an explicit reconfirmation', () => {
    const ledger = ledgerFor();
    const changed = observation({ evidence: ['Three ambiguous candidates'] });
    const current = review([changed], { generation: 'generation-2' });
    expect(projectArchitectureTriage(ledger, current).changed).toBe(1);
    const next = unwrap(recordArchitectureTriage(ledger, current, command(changed, {
      generation: 'generation-2', expectedRevision: 1, disposition: 'needs-review', at: 101,
    })));
    expect(next.events.at(-1)?.kind).toBe('reconfirmed');
    expect(next.records[0]!.firstReviewedAt).toBe(100);
    expect(projectArchitectureTriage(next, current).changed).toBe(0);
  });

  it('does not interpret disappearance in partial coverage as resolution', () => {
    const ledger = ledgerFor();
    const projection = projectArchitectureTriage(ledger, review([], { complete: false }));
    expect(projection.complete).toBe(false);
    expect(projection.missing).toBe(0);
    expect(projection.unverified).toBe(1);
  });

  it('describes disappearance from a complete capture as not observed', () => {
    const ledger = ledgerFor();
    const projection = projectArchitectureTriage(ledger, review([]));
    expect(projection.missing).toBe(1);
    expect(triageEvidenceLabel(projection.observations[0]!)).toContain('No longer observed');
  });

  it('keeps a bounded removal event when a decision is explicitly forgotten', () => {
    const ledger = ledgerFor();
    const result = unwrap(removeArchitectureTriage(ledger, {
      expectedRevision: ledger.revision, key: ledger.records[0]!.key, at: 123,
    }));
    expect(result.records).toHaveLength(0);
    expect(result.events).toHaveLength(2);
    expect(result.events.at(-1)?.kind).toBe('removed');
  });

  it('protects session state against replayed removal commands', () => {
    const ledger = ledgerFor();
    const key = ledger.records[0]!.key;
    const removed = unwrap(removeArchitectureTriage(ledger, { expectedRevision: 1, key, at: 125 }));
    expect(removeArchitectureTriage(removed, { expectedRevision: 1, key, at: 126 }).ok).toBe(false);
  });

  it('uses deterministic distinct identities for 128 different observed targets', () => {
    const keys = new Set<string>();
    for (let index = 0; index < 128; index++) {
      keys.add(architectureFindingTriageKey(observation({
        targets: [{ kind: 'module', id: `module-${index}`, label: 'Module' }],
      }))!);
    }
    expect(keys.size).toBe(128);
  });
});
