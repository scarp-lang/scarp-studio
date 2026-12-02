import { describe, expect, it } from 'vitest';
import type { WorkspaceArchitecture } from './workspaceArchitecture';
import type { ImpactReview } from './workspaceImpact';
import type { ArchitectureReview } from './workspaceArchitectureReview';
import { DEFAULT_ARCHITECTURE_REVIEW_SETTINGS } from './workspaceArchitectureReview';
import {
  MAX_VERIFICATION_ITEMS,
  buildArchitectureVerificationPlan,
  filterVerificationItems,
  verificationPlanSummary,
} from './workspaceArchitectureVerificationPlan';
import {
  MAX_VERIFICATION_EXPORT_UNITS,
  VERIFICATION_EXPORT_FORMATS,
  exportArchitectureVerificationPlan,
  verificationExportFilename,
} from './workspaceArchitectureVerificationExport';

function architecture(): WorkspaceArchitecture {
  return {
    generation: 'gen-1',
    modules: [
      { id: 'main', documentId: 'main-doc', name: 'main.srp', listedName: 'main.srp', incomplete: false, functionIds: ['main-func'] },
      { id: 'service', documentId: 'service-doc', name: 'service.srp', listedName: 'src/service.srp', incomplete: false, functionIds: ['load'] },
      { id: 'util', documentId: 'util-doc', name: 'util.srp', listedName: 'src/util.srp', incomplete: true, functionIds: ['helper'] },
    ],
    symbols: [ { id: 'main-func', moduleId: 'main' }, { id: 'load', moduleId: 'service' }, { id: 'helper', moduleId: 'util' } ],
    importEdges: [
      { id: 'import-main-service', fromModuleId: 'main', toModuleId: 'service', status: 'open', specifier: 'src/service.srp' },
      { id: 'import-service-util', fromModuleId: 'service', toModuleId: null, status: 'missing', specifier: 'missing.srp' },
    ],
    callSites: [
      { id: 'call-main', moduleId: 'main', status: 'multiple-candidates', name: 'load', candidateSymbolIds: ['load','helper'] },
      { id: 'call-load', moduleId: 'service', status: 'same-source-unique', name: 'helper', candidateSymbolIds: ['helper'] },
    ],
    cycles: [
      { id: 'service-cycle', kind: 'import', memberIds: ['service','util'], edgeIds: ['cycle-edge'], size: 2 },
    ],
    hotspots: [
      { id: 'service', kind: 'module', label: 'Service coupling', risk: 'high', score: 40 },
    ],
    summary: { complete: true },
  } as unknown as WorkspaceArchitecture;
}
function impact(rootId = 'main', rootKind: 'module' | 'symbol' = 'module'): ImpactReview {
  return {
    rootId, rootKind, rootLabel: 'main.srp',
    nodes: [ { id: 'service', kind: 'module', depth: 1 }, { id: 'util', kind: 'module', depth: 2 } ],
    boundaries: [ { id: 'boundary-ambiguous', edgeId: 'call-main', reason: 'ambiguous-call-excluded' } ],
    complete: false, maxObservedDepth: 2,
  } as unknown as ImpactReview;
}
function review(): ArchitectureReview {
  return {
    generation: 'gen-1', settings: DEFAULT_ARCHITECTURE_REVIEW_SETTINGS, omitted: 0,
    findings: [ {
      id: 'finding-load', rule: 'ambiguous-call', category: 'calls', severity: 'high',
      title: 'Ambiguous service call', explanation: 'Observed multiple lexical candidates',
      evidence: ['load and helper'],
      targets: [{ kind: 'symbol', id: 'load', label: 'load' }], incompleteEvidence: false,
    } ],
    summary: { total: 1, info: 0, review: 0, warning: 0, high: 1,
      byCategory: { coverage:0,imports:0,calls:1,cycles:0,coupling:0,entrypoints:0,structure:0 },
      truncated: false, complete: true },
  };
}
function plan() {
  const result = buildArchitectureVerificationPlan(architecture(), impact(), review());
  if (!result) throw new Error('Expected a proposed plan');
  return result;
}

describe('architecture verification planning', () => {
  it('builds explainable proposed tasks without executing code', () => {
    const output = plan();
    expect(output.items.length).toBeGreaterThan(0);
    expect(output.items.every(item => item.status === 'proposed')).toBe(true);
    expect(output.warnings.join(' ')).toContain('No test');
    expect(verificationPlanSummary(output)).toContain('proposed checks');
  });

  it('preserves the selected root and transitive module coverage', () => {
    const output = plan();
    expect(output.rootId).toBe('main');
    expect(output.observedModuleCount).toBe(3);
    expect(output.items.some(item => item.moduleIds.includes('main'))).toBe(true);
    expect(output.items.some(item => item.moduleIds.includes('service'))).toBe(true);
  });

  it('distinguishes compiler verification suggestions from compiler results', () => {
    const tasks = plan().items.filter(item => item.category === 'source-verify');
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every(item => item.phase === 'source')).toBe(true);
    expect(tasks.every(item => item.instruction.includes('Run compiler verification'))).toBe(true);
  });

  it('flags ambiguous calls for manual confirmation', () => {
    const task = plan().items.find(item => item.category === 'call-review');
    expect(task?.confidence).toBe('uncertain-evidence');
    expect(task?.sourceIds).toContain('call-main');
  });

  it('flags unresolved import paths without claiming a compiler failure', () => {
    const task = plan().items.find(item => item.category === 'import-review' && item.sourceIds.includes('import-service-util'));
    expect(task?.phase).toBe('manual');
    expect(task?.explanation).toContain('Observed import status');
  });

  it('elevates cycles, hotspots, and impact boundaries', () => {
    const output = plan();
    expect(output.items.some(item => item.category === 'cycle-review' && item.priority === 'critical')).toBe(true);
    expect(output.items.some(item => item.category === 'risk-review')).toBe(true);
    expect(output.items.some(item => item.category === 'coverage-review')).toBe(true);
  });

  it('does not fabricate a plan for an unknown root', () => {
    expect(buildArchitectureVerificationPlan(architecture(), impact('missing'), review())).toBeNull();
  });

  it('does not confuse a symbol root with a module root', () => {
    const output = buildArchitectureVerificationPlan(architecture(), impact('load', 'symbol'), review());
    expect(output?.rootId).toBe('load');
    expect(output?.items.some(item => item.moduleIds.includes('service'))).toBe(true);
  });

  it('rejects a review from a different captured generation by default', () => {
    const oldReview = { ...review(), generation: 'old' };
    expect(buildArchitectureVerificationPlan(architecture(), impact(), oldReview)).toBeNull();
    expect(buildArchitectureVerificationPlan(architecture(), impact(), oldReview,
      { requireFreshGeneration: false })).not.toBeNull();
  });

  it('remains explicitly incomplete if dependency tracing stopped at limits', () => {
    const output = plan();
    expect(output.dependencyTraceComplete).toBe(false);
    expect(output.warnings.join(' ')).toContain('incomplete');
  });

  it('never includes uncertain manual tasks if filtered out', () => {
    const output = buildArchitectureVerificationPlan(architecture(), impact(), review(),
      { includeUncertain: false });
    expect(output?.items.every(item => item.confidence === 'bounded-observation')).toBe(true);
  });

  it('caps results and reports omitted candidates accurately', () => {
    const output = buildArchitectureVerificationPlan(architecture(), impact(), review(), { maxItems: 2 })!;
    expect(output.items).toHaveLength(2);
    expect(output.totalCandidates).toBe(output.items.length + output.omittedCandidates);
    expect(output.truncated).toBe(true);
    expect(output.items.length).toBeLessThan(MAX_VERIFICATION_ITEMS);
  });

  it('is deterministic for repeated source, impact, and review snapshots', () => {
    const a = architecture(), b = impact(), c = review();
    expect(buildArchitectureVerificationPlan(a,b,c)).toEqual(buildArchitectureVerificationPlan(a,b,c));
  });

  it('supports filtering by phase, priority and keyword', () => {
    const output = plan();
    expect(filterVerificationItems(output, 'compiler', ['source']).length).toBeGreaterThan(0);
    expect(filterVerificationItems(output, 'definitely-not-in-plan')).toHaveLength(0);
    expect(filterVerificationItems(output, '', ['manual']).every(item => item.phase === 'manual')).toBe(true);
    expect(filterVerificationItems(output, '', [], ['critical']).every(item => item.priority === 'critical')).toBe(true);
  });
});

describe('bounded architecture verification export', () => {
  it('produces valid JSON that explicitly labels every row as proposed', () => {
    const report = exportArchitectureVerificationPlan(plan(), 'json');
    const parsed = JSON.parse(report.text) as { status: string; items: { status: string }[] };
    expect(parsed.status).toBe('proposed');
    expect(parsed.items.every(item => item.status === 'proposed')).toBe(true);
    expect(report.rows).toBe(parsed.items.length);
  });

  it('provides a safe filename for every format', () => {
    for (const format of VERIFICATION_EXPORT_FORMATS) {
      expect(verificationExportFilename(format)).toContain('scarp-architecture-verification-plan.');
    }
  });

  it('quotes commas and escapes spreadsheet formula prefixes', () => {
    const output = plan();
    const injected = { ...output, items: [{ ...output.items[0]!, title: '=CMD(1), "quoted"' }] };
    const report = exportArchitectureVerificationPlan(injected, 'csv');
    expect(report.text).toContain("'=CMD(1)");
    expect(report.text).toContain('""quoted""');
  });

  it('escapes Markdown table pipes, angle brackets, and newlines', () => {
    const output = plan();
    const injected = { ...output, items: [{ ...output.items[0]!, title: 'a|b <danger>\nsecond' }] };
    const report = exportArchitectureVerificationPlan(injected, 'markdown');
    expect(report.text).toContain('a\\|b &lt;danger&gt; second');
  });

  it('never slices through a JSON token when output is size-bounded', () => {
    const output = plan();
    for (const limit of [1024, 2048, 4096, 8192, MAX_VERIFICATION_EXPORT_UNITS]) {
      const report = exportArchitectureVerificationPlan(output, 'json', limit);
      expect(report.text.length).toBeLessThan(limit + 1);
      if (report.text) {
        const parsed = JSON.parse(report.text) as { items: unknown[] };
        expect(parsed.items).toHaveLength(report.rows);
      }
    }
  });

  it('reports a tiny output limit as unavailable rather than malformed JSON', () => {
    const report = exportArchitectureVerificationPlan(plan(), 'json', 10);
    expect(report.text).toBe('');
    expect(report.warning).not.toBeNull();
  });

  it('includes a human-readable no-execution disclaimer in text and Markdown', () => {
    for (const format of ['markdown', 'text'] as const) {
      const report = exportArchitectureVerificationPlan(plan(), format);
      expect(report.text.toLowerCase()).toContain('no test');
    }
  });
});
