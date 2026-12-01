import { describe, expect, it } from 'vitest';
import { buildArchitectureReport, MAX_ARCHITECTURE_REPORT_UNITS } from './workspaceArchitectureReport';
import { smallArchitectureFixture } from '../test/workspaceArchitectureFixtures';

describe('workspace architecture export safety', () => {
  it('keeps large JSON reports parseable and counts omitted complete records', () => {
    const { architecture } = smallArchitectureFixture();
    const exemplar = architecture.modules[0];
    const modules = Array.from({ length: 1000 }, (_, index) => ({
      ...exemplar, id: 'large-' + index, name: 'source-' + index + '-' + 'x'.repeat(990), listedName: null,
    }));
    const result = buildArchitectureReport({ ...architecture, modules }, {
      format: 'json', sections: ['modules'], maxRows: 1000,
    });
    const rows = JSON.parse(result.text).modules;
    expect(result.text.length).toBeLessThanOrEqual(MAX_ARCHITECTURE_REPORT_UNITS);
    expect(result.truncated).toBe(true);
    expect(result.rows).toBe(rows.length);
    expect(result.rows + result.omittedRows).toBe(modules.length);
  });

  it('neutralizes formulas only in CSV serialization', () => {
    const { architecture } = smallArchitectureFixture();
    const source = { ...architecture, modules: [{ ...architecture.modules[0], name: '=1+1', listedName: null }] };
    const csv = buildArchitectureReport(source, { format: 'csv', sections: ['modules'] });
    const json = buildArchitectureReport(source, { format: 'json', sections: ['modules'] });
    expect(csv.text).toContain("'=1+1");
    expect(JSON.parse(json.text).modules[0].module).toBe('=1+1');
  });

  it('escapes source-derived HTML and Markdown links', () => {
    const { architecture } = smallArchitectureFixture();
    const source = { ...architecture, modules: [{ ...architecture.modules[0], name: '<img src=x> [label](url)', listedName: null }] };
    const report = buildArchitectureReport(source, { format: 'markdown', sections: ['modules'] });
    expect(report.text).toContain('&lt;img src=x&gt;');
    expect(report.text).toContain('\\[label\\](url)');
  });
});
