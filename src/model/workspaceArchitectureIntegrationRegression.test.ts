import { describe, expect, it } from 'vitest';
import { parseArchitectureQuery, searchWorkspaceArchitecture, MAX_ARCHITECTURE_QUERY_UNITS } from './workspaceArchitectureQuery';
import { analyzeWorkspaceImpact } from './workspaceImpact';
import { captureArchitectureSnapshot, compareArchitectureSnapshots } from './workspaceArchitectureSnapshot';
import { buildArchitectureReport, buildSelectedArchitectureReport } from './workspaceArchitectureReport';
import { calculateArchitectureMetrics, compareModuleArchitectureMetrics } from './workspaceArchitectureMetrics';
import { architectureBoundaryZoneForModule, deriveArchitectureBoundaryZones } from './workspaceArchitectureBoundaries';
import { ambiguousCallFixture, changedFixture, functionId, moduleId, smallArchitectureFixture } from '../test/workspaceArchitectureFixtures';

describe('architecture cross-feature integration regressions', () => {
  it('uses real module IDs for search-to-impact and route navigation', () => {
    const { architecture } = smallArchitectureFixture();
    const hit = searchWorkspaceArchitecture(architecture, 'kind:module name:main').matches[0];
    const id = moduleId(architecture, 'main');
    expect(hit.item.id).toBe(id);
    expect(analyzeWorkspaceImpact(architecture, hit.item.id)?.rootId).toBe(id);
  });

  it('uses real symbol and import IDs in search results', () => {
    const { architecture } = smallArchitectureFixture();
    const symbol = searchWorkspaceArchitecture(architecture, 'kind:symbol name:load').matches[0];
    expect(architecture.symbols.some(item => item.id === symbol.item.id)).toBe(true);
    const imported = searchWorkspaceArchitecture(architecture, 'kind:import').matches[0];
    expect(architecture.importEdges.some(item => item.id === imported.item.id)).toBe(true);
  });

  it('retains explanations for excluded ambiguous call dependencies', () => {
    const { architecture } = ambiguousCallFixture();
    const root = functionId(architecture, 'main', 'caller');
    const result = analyzeWorkspaceImpact(architecture, root, {
      direction: 'outgoing', edgeMode: 'calls', maxDepth: 2, includeAmbiguousCalls: false,
    })!;
    expect(result.nodes).toEqual([]);
    expect(result.boundaries.some(item => item.reason === 'ambiguous-call-excluded')).toBe(true);
    expect(result.complete).toBe(false);
  });

  it('separates diff-row IDs from stable graph IDs when exporting selected symbols', () => {
    const before = smallArchitectureFixture();
    const after = changedFixture(before);
    const diff = compareArchitectureSnapshots(
      captureArchitectureSnapshot(before.architecture, 'Before', 1),
      captureArchitectureSnapshot(after.architecture, 'After', 2),
    );
    const added = diff.items.find(item => item.entity === 'symbol' && item.label === 'newly_added')!;
    expect(added).toBeDefined();
    expect(added.entityId).not.toBe(added.id);
    const report = buildSelectedArchitectureReport(after.architecture, { symbolIds: [added.entityId] }, {
      format: 'json', sections: ['symbols'], includeIds: true,
    });
    expect(JSON.parse(report.text).symbols[0].symbol).toBe('newly_added');
  });

  it('reports newly added declarations and source growth in metric comparisons', () => {
    const before = smallArchitectureFixture();
    const after = changedFixture(before);
    const compared = compareModuleArchitectureMetrics(
      calculateArchitectureMetrics(before.architecture), calculateArchitectureMetrics(after.architecture),
    );
    const main = compared.find(item => item.after?.moduleId === moduleId(after.architecture, 'main'))!;
    expect(main.changed).toBe(true);
    expect(main.deltas).toEqual(expect.arrayContaining([
      expect.objectContaining({ metric: 'declarations', delta: 1 }),
      expect.objectContaining({ metric: 'functions', delta: 1 }),
      expect.objectContaining({ metric: 'sourceUnits', direction: 'up' }),
    ]));
  });

  it('classifies listed root sources in the derived root zone only', () => {
    const { architecture } = smallArchitectureFixture();
    const root = architecture.modules.find(module => module.documentId === 'main')!;
    const nested = architecture.modules.find(module => module.documentId === 'service')!;
    const zones = deriveArchitectureBoundaryZones(architecture);
    const rootZone = zones.find(zone => zone.label === 'Root sources')!;
    expect(rootZone).toBeDefined();
    expect(architectureBoundaryZoneForModule(root, [rootZone])?.id).toBe(rootZone.id);
    expect(architectureBoundaryZoneForModule(nested, [rootZone])).toBeNull();
  });

  it('does not report incomplete quoted terms as complete', () => {
    const parsed = parseArchitectureQuery('name:"' + String.fromCharCode(92, 34));
    expect(parsed.complete).toBe(false);
    expect(parsed.issues.some(issue => /quoted/i.test(issue.message))).toBe(true);
  });

  it('reports trimmed-away query text instead of treating it as complete', () => {
    const parsed = parseArchitectureQuery('a'.repeat(MAX_ARCHITECTURE_QUERY_UNITS + 9));
    expect(parsed.issues.some(issue => /source limit/i.test(issue.message))).toBe(true);
  });

  it('keeps readable summary and coverage while retaining structured JSON output', () => {
    const { architecture } = smallArchitectureFixture();
    const text = buildArchitectureReport(architecture, { sections: ['summary', 'coverage'], format: 'text' });
    expect(text.text).toContain('Open modules=' + architecture.summary.moduleCount);
    expect(text.text).toContain('Coverage ·');
    const json = buildArchitectureReport(architecture, { sections: ['summary'], format: 'json' });
    expect(JSON.parse(json.text).summary.some((row: { metric: string }) => row.metric === 'Open modules')).toBe(true);
  });
});
