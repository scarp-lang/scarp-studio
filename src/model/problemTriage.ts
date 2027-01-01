import type { ProblemFilter, StudioProblem } from './problems';

interface ProblemGroup {
  kind: StudioProblem['kind'];
  label: string;
  rows: StudioProblem[];
}

/** Present existing, validated targets only. This layer cannot resolve paths
 * or promote a location string into a source navigation target. */
export function summarizeProblemTriage(
  problems: readonly StudioProblem[], filter: ProblemFilter, query: string,
  withSource: boolean, stale: boolean,
) {
  const term = query.slice(0, 160).trim().toLowerCase();
  const compilerGroup: ProblemGroup = { kind: 'compiler', label: 'Compiler diagnostics', rows: [] };
  const testGroup: ProblemGroup = { kind: 'test', label: 'Failed tests', rows: [] };
  let compiler = 0;
  let tests = 0;
  let navigable = 0;
  let shown = 0;
  if (!stale) {
    for (const problem of problems) {
      const group = problem.kind === 'compiler' ? compilerGroup : testGroup;
      if (problem.kind === 'compiler') compiler++;
      else tests++;
      if (problem.target) navigable++;
      if ((filter !== 'all' && filter !== problem.kind) || (withSource && !problem.target)) continue;
      if (term && ![problem.code, problem.message, problem.location, problem.help]
        .some(value => value?.toLowerCase().includes(term))) continue;
      group.rows.push(problem);
      shown++;
    }
  }
  return { groups: [compilerGroup, testGroup].filter(group => group.rows.length > 0), shown, compiler, tests, navigable };
}
