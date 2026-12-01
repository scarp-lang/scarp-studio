import type {
  ArchitectureRiskLevel,
  WorkspaceArchitecture,
} from './workspaceArchitecture';
import type { ImpactReview } from './workspaceImpact';
import type { ArchitectureReview } from './workspaceArchitectureReview';

/**
 * Bounded suggested verification tasks based on lexical observations only.
 * No generated task claims that a compiler, test runner or program has run.
 * This planner does not execute code or inspect unopened source files.
 */
export const MAX_VERIFICATION_ITEMS = 128;
export const MAX_VERIFICATION_SUBJECTS = 320;
export const MAX_VERIFICATION_EXPLANATION_UNITS = 600;

export type VerificationCategory =
  | 'source-verify' | 'interface-check' | 'call-review' | 'import-review'
  | 'cycle-review' | 'risk-review' | 'coverage-review';
export type VerificationPhase = 'source' | 'dependency' | 'regression' | 'manual';
export type VerificationPriority = 'critical' | 'high' | 'normal' | 'low';
export type VerificationConfidence = 'bounded-observation' | 'uncertain-evidence';
export type VerificationStatus = 'proposed';

export interface VerificationItem {
  readonly id: string;
  readonly category: VerificationCategory;
  readonly phase: VerificationPhase;
  readonly priority: VerificationPriority;
  readonly confidence: VerificationConfidence;
  readonly status: VerificationStatus;
  readonly title: string;
  readonly instruction: string;
  readonly explanation: string;
  readonly sourceIds: readonly string[];
  readonly moduleIds: readonly string[];
  readonly depth: number;
  readonly risk: ArchitectureRiskLevel;
}

export interface VerificationPlan {
  readonly generation: string;
  readonly rootId: string;
  readonly rootLabel: string;
  readonly items: readonly VerificationItem[];
  readonly totalCandidates: number;
  readonly omittedCandidates: number;
  readonly truncated: boolean;
  readonly coverageComplete: boolean;
  readonly dependencyTraceComplete: boolean;
  readonly observedModuleCount: number;
  readonly categories: Readonly<Record<VerificationCategory, number>>;
  readonly warnings: readonly string[];
}

export interface VerificationPlanOptions {
  readonly maxItems: number;
  readonly includeLowPriority: boolean;
  readonly includeUncertain: boolean;
  readonly requireFreshGeneration: boolean;
}

export const DEFAULT_VERIFICATION_PLAN_OPTIONS: VerificationPlanOptions = Object.freeze({
  maxItems: 80,
  includeLowPriority: true,
  includeUncertain: true,
  requireFreshGeneration: true,
});

const ALL_CATEGORIES: readonly VerificationCategory[] = Object.freeze([
  'source-verify', 'interface-check', 'call-review', 'import-review',
  'cycle-review', 'risk-review', 'coverage-review',
]);
const PRIORITY_RANK: Readonly<Record<VerificationPriority, number>> = {
  critical: 0, high: 1, normal: 2, low: 3,
};
const RISK_RANK: Readonly<Record<ArchitectureRiskLevel, number>> = {
  critical: 4, high: 3, medium: 2, low: 1,
};

function severityForRisk(risk: ArchitectureRiskLevel): VerificationPriority {
  return risk === 'critical' ? 'critical' : risk === 'high' ? 'high' :
    risk === 'medium' ? 'normal' : 'low';
}
function boundedText(value: string, limit = MAX_VERIFICATION_EXPLANATION_UNITS): string {
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean;
}
function validOptions(input: Partial<VerificationPlanOptions>): VerificationPlanOptions {
  const limit = input.maxItems ?? DEFAULT_VERIFICATION_PLAN_OPTIONS.maxItems;
  return Object.freeze({
    maxItems: Number.isSafeInteger(limit) ? Math.min(MAX_VERIFICATION_ITEMS, Math.max(1, limit)) :
      DEFAULT_VERIFICATION_PLAN_OPTIONS.maxItems,
    includeLowPriority: input.includeLowPriority ?? true,
    includeUncertain: input.includeUncertain ?? true,
    requireFreshGeneration: input.requireFreshGeneration ?? true,
  });
}

interface Candidate {
  category: VerificationCategory;
  phase: VerificationPhase;
  priority: VerificationPriority;
  confidence: VerificationConfidence;
  subjectId: string;
  title: string;
  instruction: string;
  explanation: string;
  sourceIds: string[];
  moduleIds: string[];
  depth: number;
  risk: ArchitectureRiskLevel;
}

function toItem(candidate: Candidate): VerificationItem {
  return Object.freeze({
    id: JSON.stringify(['architecture-verification', candidate.category, candidate.subjectId]),
    category: candidate.category,
    phase: candidate.phase,
    priority: candidate.priority,
    confidence: candidate.confidence,
    status: 'proposed',
    title: boundedText(candidate.title, 180),
    instruction: boundedText(candidate.instruction),
    explanation: boundedText(candidate.explanation),
    sourceIds: Object.freeze([...new Set(candidate.sourceIds)].slice(0, 16)),
    moduleIds: Object.freeze([...new Set(candidate.moduleIds)].slice(0, 16)),
    depth: Math.max(0, Math.min(12, candidate.depth)),
    risk: candidate.risk,
  });
}

/** No file paths are required to build an actionable, explainable review list. */
export function buildArchitectureVerificationPlan(
  architecture: WorkspaceArchitecture,
  impact: ImpactReview,
  review: ArchitectureReview,
  optionsInput: Partial<VerificationPlanOptions> = {},
): VerificationPlan | null {
  const options = validOptions(optionsInput);
  const rootModule = architecture.modules.find(module => module.id === impact.rootId);
  const rootSymbol = architecture.symbols.find(symbol => symbol.id === impact.rootId);
  if (!rootModule && !rootSymbol) return null;
  if (impact.rootKind === 'module' && !rootModule || impact.rootKind === 'symbol' && !rootSymbol) return null;
  if (options.requireFreshGeneration && review.generation !== architecture.generation) return null;

  const moduleDepth = new Map<string, number>();
  const addModule = (id: string, depth: number): void => {
    if (!architecture.modules.some(module => module.id === id)) return;
    const previous = moduleDepth.get(id);
    if (previous === undefined || previous > depth) moduleDepth.set(id, depth);
  };
  if (rootModule) addModule(rootModule.id, 0);
  if (rootSymbol) addModule(rootSymbol.moduleId, 0);
  for (const node of impact.nodes.slice(0, MAX_VERIFICATION_SUBJECTS)) {
    if (node.kind === 'module') addModule(node.id, node.depth);
    else {
      const symbol = architecture.symbols.find(item => item.id === node.id);
      if (symbol) addModule(symbol.moduleId, node.depth);
    }
  }
  const included = new Set(moduleDepth.keys());
  const priorityRisk = new Map<string, ArchitectureRiskLevel>();
  for (const hotspot of architecture.hotspots) {
    const symbol = architecture.symbols.find(item => item.id === hotspot.id);
    const moduleId = hotspot.kind === 'module' ? hotspot.id : symbol?.moduleId;
    if (!moduleId || !included.has(moduleId)) continue;
    const old = priorityRisk.get(moduleId);
    if (!old || RISK_RANK[hotspot.risk] > RISK_RANK[old]) priorityRisk.set(moduleId, hotspot.risk);
  }

  const candidates = new Map<string, Candidate>();
  const submit = (candidate: Candidate): void => {
    if (candidate.priority === 'low' && !options.includeLowPriority) return;
    if (candidate.confidence === 'uncertain-evidence' && !options.includeUncertain) return;
    const id = JSON.stringify([candidate.category, candidate.subjectId]);
    const previous = candidates.get(id);
    if (!previous || PRIORITY_RANK[candidate.priority] < PRIORITY_RANK[previous.priority])
      candidates.set(id, candidate);
  };

  for (const module of architecture.modules) {
    if (!included.has(module.id)) continue;
    const risk = priorityRisk.get(module.id) ?? 'low';
    const label = boundedText(module.listedName ?? module.name, 120);
    const depth = moduleDepth.get(module.id) ?? 0;
    submit({
      category: 'source-verify', phase: 'source',
      priority: depth === 0 ? 'high' : severityForRisk(risk),
      confidence: module.incomplete ? 'uncertain-evidence' : 'bounded-observation',
      subjectId: module.id, title: 'Verify ' + label,
      instruction: 'Run compiler verification for this open Scarp source and inspect the actual diagnostics.',
      explanation: `This module is ${depth === 0 ? 'the selected root or its owner' :
        `within ${depth} observed dependency steps`} of the selected architecture item. ` +
        'No compiler invocation has been performed by this planner.',
      sourceIds: [module.id], moduleIds: [module.id], depth, risk,
    });
    if (module.functionIds.length > 0) submit({
      category: 'interface-check', phase: 'regression',
      priority: depth < 2 ? 'high' : severityForRisk(risk),
      confidence: module.incomplete ? 'uncertain-evidence' : 'bounded-observation',
      subjectId: module.id, title: 'Exercise function interfaces in ' + label,
      instruction: 'Run existing unit and integration tests for exported functions, parameters, and return behavior.',
      explanation: `${module.functionIds.length} function declarations were observed in open source; ` +
        'lexical observations do not prove compiled signatures or runtime behavior.',
      sourceIds: module.functionIds.slice(0, 8), moduleIds: [module.id], depth, risk,
    });
  }

  for (const edge of architecture.importEdges) {
    if (!included.has(edge.fromModuleId) && (!edge.toModuleId || !included.has(edge.toModuleId))) continue;
    const uncertain = edge.status !== 'open' && edge.status !== 'listed';
    const risk = uncertain ? 'high' : 'medium';
    submit({
      category: 'import-review', phase: uncertain ? 'manual' : 'dependency',
      priority: uncertain ? 'high' : 'normal',
      confidence: uncertain ? 'uncertain-evidence' : 'bounded-observation',
      subjectId: edge.id,
      title: (uncertain ? 'Investigate import ' : 'Test import relationship ') + boundedText(edge.specifier, 120),
      instruction: uncertain
        ? 'Confirm the literal import against the current project layout and compiler diagnostics.'
        : 'Exercise the importing module and validate its dependency with the installed compiler.',
      explanation: 'Observed import status: ' + edge.status + '. This is a lexical source observation.',
      sourceIds: [edge.id],
      moduleIds: [edge.fromModuleId, ...(edge.toModuleId ? [edge.toModuleId] : [])],
      depth: moduleDepth.get(edge.fromModuleId) ?? moduleDepth.get(edge.toModuleId ?? '') ?? 0,
      risk,
    });
  }

  for (const site of architecture.callSites) {
    if (!included.has(site.moduleId)) continue;
    if (!['multiple-candidates', 'non-function-shadow', 'unmatched', 'index-incomplete'].includes(site.status)) continue;
    submit({
      category: 'call-review', phase: 'manual',
      priority: site.status === 'unmatched' ? 'normal' : 'high',
      confidence: 'uncertain-evidence',
      subjectId: site.id, title: 'Inspect lexical call candidate ' + boundedText(site.name, 120),
      instruction: 'Verify this call with the current compiler, module imports, and exact source context.',
      explanation: `${site.status}: a lexical call site has ${site.candidateSymbolIds.length} ` +
        'candidate declarations. A call-shaped name is not proof of runtime reachability.',
      sourceIds: [site.id, ...site.candidateSymbolIds.slice(0, 8)],
      moduleIds: [site.moduleId], depth: moduleDepth.get(site.moduleId) ?? 0,
      risk: site.status === 'unmatched' ? 'medium' : 'high',
    });
  }

  for (const cycle of architecture.cycles) {
    const members = new Set(cycle.memberIds);
    const affected = architecture.modules.filter(module => included.has(module.id) &&
      (members.has(module.id) || architecture.symbols.some(symbol =>
        symbol.moduleId === module.id && members.has(symbol.id))));
    if (!affected.length) continue;
    submit({
      category: 'cycle-review', phase: 'regression',
      priority: cycle.kind === 'import' ? 'critical' : 'high',
      confidence: 'uncertain-evidence',
      subjectId: cycle.id, title: 'Review observed ' + cycle.kind + ' cycle',
      instruction: 'Test initialization and repeated calls around the cycle and inspect compiler and runtime behavior.',
      explanation: `${cycle.size} observed members in a lexical dependency cycle; verify whether it is semantically valid.`,
      sourceIds: [cycle.id, ...cycle.edgeIds.slice(0, 8)],
      moduleIds: affected.map(module => module.id).slice(0, 16),
      depth: Math.min(...affected.map(module => moduleDepth.get(module.id) ?? 0)),
      risk: cycle.kind === 'import' ? 'critical' : 'high',
    });
  }

  for (const hotspot of architecture.hotspots) {
    const affected = hotspot.kind === 'module' ? hotspot.id :
      architecture.symbols.find(symbol => symbol.id === hotspot.id)?.moduleId;
    if (!affected || !included.has(affected) || !['high', 'critical'].includes(hotspot.risk)) continue;
    submit({
      category: 'risk-review', phase: 'regression',
      priority: severityForRisk(hotspot.risk), confidence: 'uncertain-evidence',
      subjectId: hotspot.id, title: 'Regression review: ' + boundedText(hotspot.label, 100),
      instruction: 'Run focused regression tests and inspect callers, dependents and expected behavior before release.',
      explanation: 'Observed architecture hotspot score ' + hotspot.score +
        ' from bounded lexical evidence, not measured runtime risk.',
      sourceIds: [hotspot.id], moduleIds: [affected], depth: moduleDepth.get(affected) ?? 0,
      risk: hotspot.risk,
    });
  }

  const relevantIds = new Set<string>([
    impact.rootId,
    ...impact.nodes.map(node => node.id),
    ...architecture.importEdges.filter(edge => included.has(edge.fromModuleId) ||
      (edge.toModuleId !== null && included.has(edge.toModuleId))).map(edge => edge.id),
  ]);
  for (const finding of review.findings) {
    const involved = finding.targets.some(target => relevantIds.has(target.id) ||
      architecture.symbols.some(symbol => symbol.id === target.id && included.has(symbol.moduleId)));
    if (!involved || finding.severity === 'info') continue;
    const modules = finding.targets.flatMap(target => {
      const symbol = architecture.symbols.find(item => item.id === target.id);
      return symbol ? [symbol.moduleId] : architecture.modules.some(module => module.id === target.id) ? [target.id] : [];
    }).filter(id => included.has(id));
    submit({
      category: 'risk-review', phase: 'manual',
      priority: finding.severity === 'high' ? 'critical' : finding.severity === 'warning' ? 'high' : 'normal',
      confidence: 'uncertain-evidence', subjectId: finding.id,
      title: boundedText(finding.title, 180),
      instruction: 'Inspect the finding evidence and confirm it with compiler diagnostics or focused tests.',
      explanation: finding.explanation,
      sourceIds: finding.targets.map(target => target.id).slice(0, 16),
      moduleIds: modules, depth: Math.min(12, ...modules.map(id => moduleDepth.get(id) ?? 12)),
      risk: finding.severity === 'high' ? 'high' : 'medium',
    });
  }

  for (const boundary of impact.boundaries) {
    submit({
      category: 'coverage-review', phase: 'manual',
      priority: boundary.reason === 'ambiguous-call-excluded' ? 'high' : 'normal',
      confidence: 'uncertain-evidence', subjectId: boundary.id,
      title: 'Review bounded trace: ' + boundary.reason,
      instruction: 'Inspect the excluded dependency and repeat the trace with appropriate depth, result, or ambiguity settings.',
      explanation: 'The architecture impact traversal stopped at a boundary; missing results do not prove absence.',
      sourceIds: [boundary.edgeId], moduleIds: [], depth: impact.maxObservedDepth,
      risk: 'medium',
    });
  }

  if (!impact.complete || !architecture.summary.complete || !review.summary.complete) submit({
    category: 'coverage-review', phase: 'manual', priority: 'critical',
    confidence: 'uncertain-evidence', subjectId: 'incomplete-coverage',
    title: 'Verify source and dependency coverage before release',
    instruction: 'Refresh the Explorer listing, open relevant source files, and compare results with compiler-aware analysis.',
    explanation: 'A bounded lexical analysis cannot establish complete dependency coverage.',
    sourceIds: [], moduleIds: [...included].slice(0, 16), depth: 0, risk: 'critical',
  });

  const sorted = [...candidates.values()].sort((a, b) =>
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.depth - b.depth ||
    a.category.localeCompare(b.category) || a.subjectId.localeCompare(b.subjectId));
  const candidatesFiltered = sorted.slice(0, MAX_VERIFICATION_SUBJECTS);
  const items = candidatesFiltered.slice(0, options.maxItems).map(toItem);
  const omittedCandidates = Math.max(0, sorted.length - items.length);
  const categories = Object.fromEntries(ALL_CATEGORIES.map(name =>
    [name, items.filter(item => item.category === name).length])) as Record<VerificationCategory, number>;
  const coverageComplete = architecture.summary.complete && review.summary.complete &&
    !review.summary.truncated && review.omitted === 0;
  const warnings: string[] = [
    'No test was executed by the planner; these are proposed verification tasks only.',
    'Review lexical call candidates with the installed Scarp compiler before relying on them.',
  ];
  if (!coverageComplete) warnings.push('Source or findings coverage is incomplete; excluded modules may need tests.');
  if (!impact.complete) warnings.push('The observed impact trace is incomplete; expand the search scope as needed.');
  if (omittedCandidates) warnings.push(`${omittedCandidates} suggested tasks were omitted by the bounded result limit.`);
  return Object.freeze({
    generation: architecture.generation,
    rootId: impact.rootId, rootLabel: impact.rootLabel,
    items: Object.freeze(items),
    totalCandidates: sorted.length,
    omittedCandidates,
    truncated: omittedCandidates > 0,
    coverageComplete,
    dependencyTraceComplete: impact.complete,
    observedModuleCount: moduleDepth.size,
    categories: Object.freeze(categories),
    warnings: Object.freeze(warnings),
  });
}

export function verificationPlanSummary(plan: VerificationPlan): string {
  return `${plan.items.length} proposed checks for ${boundedText(plan.rootLabel, 120)} · ` +
    `${plan.observedModuleCount} observed modules · ` +
    `${plan.omittedCandidates} omitted · ` +
    (plan.coverageComplete && plan.dependencyTraceComplete ?
      'bounded coverage complete' : 'coverage requires review');
}

export function filterVerificationItems(
  plan: VerificationPlan,
  query: string,
  phases: readonly VerificationPhase[] = [],
  priorities: readonly VerificationPriority[] = [],
): readonly VerificationItem[] {
  const needle = query.trim().toLocaleLowerCase().slice(0, 120);
  const phaseSet = new Set(phases), prioritySet = new Set(priorities);
  return Object.freeze(plan.items.filter(item =>
    (!phaseSet.size || phaseSet.has(item.phase)) &&
    (!prioritySet.size || prioritySet.has(item.priority)) &&
    (!needle || item.title.toLocaleLowerCase().includes(needle) ||
      item.instruction.toLocaleLowerCase().includes(needle) || item.category.includes(needle))));
}
