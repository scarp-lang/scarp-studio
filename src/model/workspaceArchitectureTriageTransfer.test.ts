import { describe, expect, it } from 'vitest';
import type { ArchitectureFinding, ArchitectureReview } from './workspaceArchitectureReview';
import { DEFAULT_ARCHITECTURE_REVIEW_SETTINGS } from './workspaceArchitectureReview';
import {
  EMPTY_TRIAGE_LEDGER,
  architectureFindingTriageKey,
  recordArchitectureTriage,
  type TriageLedger,
  type TriageResult,
} from './workspaceArchitectureTriage';
import {
  TRIAGE_TRANSFER_SCHEMA,
  MAX_TRIAGE_TRANSFER_UNITS,
  architectureTriageTransferNotice,
  commitArchitectureTriageImport,
  exportArchitectureTriageTransfer,
  parseArchitectureTriageTransfer,
  previewArchitectureTriageImport,
} from './workspaceArchitectureTriageTransfer';

function unwrap<T>(result: TriageResult<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
function fixtureLedger(): TriageLedger {
  const finding: ArchitectureFinding = {
    id: 'review-1', rule: 'import-cycle', category: 'cycles', severity: 'high',
    title: 'Observed import cycle', explanation: 'A cycle was detected in the bounded import graph.',
    evidence: ['main → service → main'],
    targets: [{ kind: 'module', id: 'module-main', label: 'main.srp' }],
    incompleteEvidence: false,
  };
  const review: ArchitectureReview = {
    generation: 'gen-1', findings: [finding], settings: DEFAULT_ARCHITECTURE_REVIEW_SETTINGS,
    omitted: 0,
    summary: { total: 1, info: 0, review: 0, warning: 0, high: 1,
      byCategory: { coverage: 0, imports: 0, calls: 0, cycles: 1, coupling: 0,
        entrypoints: 0, structure: 0 }, truncated: false, complete: true },
  };
  return unwrap(recordArchitectureTriage(EMPTY_TRIAGE_LEDGER, review, {
    expectedRevision: 0, generation: 'gen-1',
    key: architectureFindingTriageKey(finding)!,
    disposition: 'accepted-risk', note: 'Reviewed the complete observed import cycle.', at: 42,
  }));
}
interface MutableTransfer {
  schema: string;
  ledger: {
    version: number;
    revision: number;
    nextSequence: number;
    records: Array<Record<string, unknown>>;
    events: Array<Record<string, unknown>>;
  };
}
function raw(ledger: TriageLedger): MutableTransfer {
  return JSON.parse(unwrap(exportArchitectureTriageTransfer(ledger))) as MutableTransfer;
}
function modified(ledger: TriageLedger, edit: (payload: MutableTransfer) => void): string {
  const payload = raw(ledger);
  edit(payload);
  return JSON.stringify(payload);
}

describe('architecture review transfer', () => {
  it('exports a versioned and parseable JSON ledger with unchanged timestamps', () => {
    const ledger = fixtureLedger();
    const text = unwrap(exportArchitectureTriageTransfer(ledger));
    expect(text).toContain(TRIAGE_TRANSFER_SCHEMA);
    expect(unwrap(parseArchitectureTriageTransfer(text))).toEqual(ledger);
  });

  it('supports an intentionally empty session export', () => {
    const text = unwrap(exportArchitectureTriageTransfer(EMPTY_TRIAGE_LEDGER));
    expect(unwrap(parseArchitectureTriageTransfer(text))).toEqual(EMPTY_TRIAGE_LEDGER);
  });

  it('rejects malformed JSON and unsupported version tags', () => {
    expect(parseArchitectureTriageTransfer('{not-json').ok).toBe(false);
    expect(parseArchitectureTriageTransfer('{"schema":"unknown","ledger":{}}').ok).toBe(false);
  });

  it('rejects oversized input without parsing the contents', () => {
    expect(parseArchitectureTriageTransfer(' '.repeat(MAX_TRIAGE_TRANSFER_UNITS + 1)).ok).toBe(false);
  });

  it('cannot use a compact import to exceed the interactive ledger memory budget', () => {
    const payload = raw(fixtureLedger());
    const base = payload.ledger.records[0]!;
    payload.ledger.records = Array.from({ length: 30 }, (_, index) => ({
      ...base,
      key: JSON.stringify(['import-cycle', 'cycles', [JSON.stringify(['module', 'module-' + index])]]),
      evidenceSignature: 'e'.repeat(15_500),
    }));
    payload.ledger.revision = 30;
    const text = JSON.stringify(payload);
    expect(text.length).toBeLessThan(MAX_TRIAGE_TRANSFER_UNITS);
    expect(parseArchitectureTriageTransfer(text).ok).toBe(false);
  });

  it('rejects duplicate record identities', () => {
    const ledger = fixtureLedger();
    const text = modified(ledger, payload => {
      payload.ledger.records.push(payload.ledger.records[0]!);
    });
    expect(parseArchitectureTriageTransfer(text).ok).toBe(false);
  });

  it('rejects forged, noncanonical and mismatched identity strings', () => {
    const ledger = fixtureLedger();
    for (const identity of ['arbitrary', '["rule","category",["untyped"]]', '["x","x",[]]']) {
      expect(parseArchitectureTriageTransfer(modified(ledger, payload => {
        payload.ledger.records[0]!.key = identity;
      })).ok).toBe(false);
    }
  });

  it('rejects a risk acceptance with no recorded reason', () => {
    const text = modified(fixtureLedger(), payload => {
      payload.ledger.records[0]!.note = '   ';
    });
    expect(parseArchitectureTriageTransfer(text).ok).toBe(false);
  });

  it('rejects hidden Unicode controls in imported review notes', () => {
    const text = modified(fixtureLedger(), payload => {
      payload.ledger.records[0]!.note = 'review\u202ebut hidden direction';
    });
    expect(parseArchitectureTriageTransfer(text).ok).toBe(false);
  });

  it('rejects inconsistent audit event sequence and next sequence', () => {
    const ledger = fixtureLedger();
    expect(parseArchitectureTriageTransfer(modified(ledger, payload => {
      payload.ledger.nextSequence = 1;
    })).ok).toBe(false);
    expect(parseArchitectureTriageTransfer(modified(ledger, payload => {
      payload.ledger.events[0]!.sequence = 0;
    })).ok).toBe(false);
  });

  it('validates event disposition semantics for removals', () => {
    const ledger = fixtureLedger();
    const text = modified(ledger, payload => {
      payload.ledger.events[0]!.kind = 'removed';
    });
    expect(parseArchitectureTriageTransfer(text).ok).toBe(false);
  });

  it('previews an incoming replacement without changing current decisions', () => {
    const current = fixtureLedger();
    const next: TriageLedger = {
      ...current, records: current.records.map(item => ({ ...item, note: 'Different conclusion' })),
    };
    const text = unwrap(exportArchitectureTriageTransfer(next));
    const preview = unwrap(previewArchitectureTriageImport(current, text));
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.newRecords).toBe(0);
    expect(current.records[0]!.note).not.toBe(next.records[0]!.note);
    expect(architectureTriageTransferNotice(preview)).toContain('REPLACE');
  });

  it('requires a fresh ledger revision at import commit time', () => {
    const ledger = fixtureLedger();
    const text = unwrap(exportArchitectureTriageTransfer(ledger));
    const preview = unwrap(previewArchitectureTriageImport(EMPTY_TRIAGE_LEDGER, text));
    expect(commitArchitectureTriageImport(ledger, preview, text, 0).ok).toBe(false);
  });

  it('requires the exact reviewed JSON bytes, including whitespace', () => {
    const ledger = fixtureLedger();
    const text = unwrap(exportArchitectureTriageTransfer(ledger));
    const preview = unwrap(previewArchitectureTriageImport(EMPTY_TRIAGE_LEDGER, text));
    expect(commitArchitectureTriageImport(EMPTY_TRIAGE_LEDGER, preview, text + ' ', 0).ok).toBe(false);
  });

  it('accepts an exact, explicitly previewed replacement', () => {
    const ledger = fixtureLedger();
    const text = unwrap(exportArchitectureTriageTransfer(ledger));
    const preview = unwrap(previewArchitectureTriageImport(EMPTY_TRIAGE_LEDGER, text));
    const imported = unwrap(commitArchitectureTriageImport(EMPTY_TRIAGE_LEDGER, preview, text, 0));
    expect(imported).toEqual(ledger);
  });
});
