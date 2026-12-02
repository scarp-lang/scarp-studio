import type { ArchitectureBoundaryResult } from './workspaceArchitectureBoundaries';
import type { ArchitectureBudgetResult } from './workspaceArchitectureBudgets';
import type { ArchitectureGovernanceDecision } from './workspaceArchitectureDecision';
import type { GovernancePolicyResult } from './workspaceArchitectureGovernance';
import { governanceMetricLabel } from './workspaceArchitectureGovernance';
import type { GovernanceTrendAnalysis } from './workspaceArchitectureTrends';
import { escapeReportMarkdownCell, quoteReportCsvCell } from './boundedReportOutput';

export type ArchitectureGovernanceReportFormat = 'text' | 'markdown' | 'csv' | 'json';
export interface ArchitectureGovernanceReport {
  readonly format: ArchitectureGovernanceReportFormat;
  readonly text: string;
  readonly rows: number;
}

interface GovernanceReportRow {
  readonly section: string;
  readonly item: string;
  readonly status: string;
  readonly value: string;
}

/**
 * Sanitize before escaping CSV so removal of invisible controls cannot
 * introduce a spreadsheet formula after the quoting step.
 */
function cleanCell(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, char =>
      '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

function cells(row: GovernanceReportRow): string[] {
  return [row.section, row.item, row.status, row.value].map(cleanCell);
}

function formatCsv(rows: readonly GovernanceReportRow[]): string {
  return ['section,item,status,value', ...rows.map(row => cells(row).map(quoteReportCsvCell).join(','))].join('\n');
}

function formatMarkdown(
  rows: readonly GovernanceReportRow[], decision: ArchitectureGovernanceDecision,
): string {
  return [
    '# Architecture governance', '',
    '**' + decision.verdict.toUpperCase() + ' · ' + decision.score + '/100**', '',
    '| Section | Item | Status | Value |', '|---|---|---|---|',
    ...rows.map(row => '| ' + cells(row).map(escapeReportMarkdownCell).join(' | ') + ' |'),
  ].join('\n');
}

function formatText(
  rows: readonly GovernanceReportRow[], decision: ArchitectureGovernanceDecision,
): string {
  return [
    'ARCHITECTURE GOVERNANCE', decision.verdict.toUpperCase() + ' · ' + decision.score + '/100', '',
    ...rows.map(row => {
      const [section, item, status, value] = cells(row).map(cell => cell.replace(/\r\n|[\r\n]/g, ' '));
      return '[' + section.toUpperCase() + '] ' + item + ' · ' + status + ' · ' + value;
    }),
  ].join('\n');
}

export function buildArchitectureGovernanceReport(
  policy: GovernancePolicyResult,
  budgets: ArchitectureBudgetResult,
  boundaries: ArchitectureBoundaryResult,
  trends: GovernanceTrendAnalysis | null,
  decision: ArchitectureGovernanceDecision,
  format: ArchitectureGovernanceReportFormat,
): ArchitectureGovernanceReport {
  const rows: GovernanceReportRow[] = [{
    section: 'summary', item: 'decision', status: decision.verdict, value: String(decision.score),
  }];
  for (const item of policy.evaluations) rows.push({
    section: 'policy', item: item.rule.label, status: item.passed ? 'pass' : item.rule.severity,
    value: String(item.actual) + ' ' + item.rule.comparator + ' ' + item.rule.threshold,
  });
  for (const item of budgets.usages) rows.push({
    section: 'budget', item: governanceMetricLabel(item.budget.metric), status: item.status,
    value: String(item.actual) + '/' + item.budget.limit,
  });
  for (const item of boundaries.violations) rows.push({
    section: 'boundary', item: item.fromZone + ' → ' + item.toZone,
    status: 'violation', value: item.edgeKind,
  });
  if (trends) for (const item of trends.metrics) rows.push({
    section: 'trend', item: governanceMetricLabel(item.metric), status: item.direction,
    value: String(item.first) + ' → ' + item.latest,
  });

  // Preserve JSON's source evidence and schema. It does not need CSV escaping.
  const text = format === 'json' ? JSON.stringify({
    decision, policy: policy.evaluations, budgets: budgets.usages,
    boundaries: boundaries.violations, trends: trends?.metrics ?? [],
  }, null, 2) : format === 'csv' ? formatCsv(rows)
    : format === 'markdown' ? formatMarkdown(rows, decision) : formatText(rows, decision);
  return Object.freeze({ format, text, rows: rows.length });
}
