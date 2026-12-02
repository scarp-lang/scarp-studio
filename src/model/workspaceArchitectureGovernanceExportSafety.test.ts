import { describe, expect, it } from 'vitest';
import { buildArchitectureGovernanceReport } from './workspaceArchitectureGovernanceReport';
import { createGovernanceProfile, evaluateGovernancePolicy } from './workspaceArchitectureGovernance';
import { createDefaultArchitectureBudgets, evaluateArchitectureBudgets } from './workspaceArchitectureBudgets';
import { evaluateArchitectureBoundaries } from './workspaceArchitectureBoundaries';
import { decideArchitectureGovernance } from './workspaceArchitectureDecision';
import { architectureFixture } from '../test/workspaceArchitectureGovernanceFixtures';

function fixture(label: string) {
  const architecture = architectureFixture({ modules: 3 });
  const base = evaluateGovernancePolicy(architecture, createGovernanceProfile('balanced'));
  const policy = { ...base, evaluations: base.evaluations.map((item, index) => index === 0
    ? { ...item, rule: { ...item.rule, label } } : item) };
  const budgets = evaluateArchitectureBudgets(policy.facts, createDefaultArchitectureBudgets());
  const boundaries = evaluateArchitectureBoundaries(architecture, [], []);
  const decision = decideArchitectureGovernance(policy, budgets, boundaries, null);
  return { policy, budgets, boundaries, decision };
}

describe('governance report encoding safeguards', () => {
  it('neutralizes control-prefixed formulas after sanitization', () => {
    const { policy, budgets, boundaries, decision } = fixture('\u0001=1+1');
    const report = buildArchitectureGovernanceReport(policy, budgets, boundaries, null, decision, 'csv');
    expect(report.text).toContain("policy,'=1+1,");
    expect(report.text).not.toContain('\u0001');
  });

  it('escapes HTML, Markdown links and table delimiters', () => {
    const { policy, budgets, boundaries, decision } = fixture('<img src=x> | [link](url)');
    const report = buildArchitectureGovernanceReport(policy, budgets, boundaries, null, decision, 'markdown');
    expect(report.text).toContain('&lt;img src=x&gt;');
    expect(report.text).toContain('\\|');
    expect(report.text).toContain('\\[link\\](url)');
    expect(report.text).not.toContain('<img');
  });

  it('preserves original source evidence in JSON', () => {
    const label = '\u0001=1+1';
    const { policy, budgets, boundaries, decision } = fixture(label);
    const report = buildArchitectureGovernanceReport(policy, budgets, boundaries, null, decision, 'json');
    expect(JSON.parse(report.text).policy[0].rule.label).toBe(label);
  });

  it('prevents source text from forging report rows', () => {
    const { policy, budgets, boundaries, decision } = fixture('one\r\n[SUMMARY] forged');
    const report = buildArchitectureGovernanceReport(policy, budgets, boundaries, null, decision, 'text');
    expect(report.text).toContain('one [SUMMARY] forged');
    expect(report.text).not.toContain('\n[SUMMARY] forged');
  });
});
