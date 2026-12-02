// Read-only PR dependency and exact-head CI audit. Requires authenticated gh CLI.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'scarp-lang/scarp-studio';
const SHA = /^[a-f0-9]{40}$/i;
const validNumber = n => Number.isSafeInteger(n) && n > 0;

export function buildStack(pulls, target, defaultBranch = 'main') {
  if (!Array.isArray(pulls) || !validNumber(target)) throw new Error('Invalid PR inventory or target');
  const byHead = new Map(), byNumber = new Map();
  for (const p of pulls) {
    if (!validNumber(p.number) || typeof p.head?.ref !== 'string' ||
        typeof p.base?.ref !== 'string' || !SHA.test(p.head?.sha ?? '') ||
        !SHA.test(p.base?.sha ?? '')) throw new Error('Malformed PR record');
    if (byNumber.has(p.number)) throw new Error('Duplicate PR #' + p.number);
    byNumber.set(p.number, p);
    // A fork's identically named branch is not an in-repository dependency.
    if (p.head.repo?.full_name?.toLowerCase() !== REPO) continue;
    const candidates = byHead.get(p.head.ref) ?? [];
    candidates.push(p);
    byHead.set(p.head.ref, candidates);
  }
  const stack = [], blockers = [], seen = new Set();
  let current = byNumber.get(target);
  if (!current) throw new Error('Open PR #' + target + ' not found');
  while (current) {
    if (seen.has(current.number)) { blockers.push('Dependency cycle at #' + current.number); break; }
    seen.add(current.number);
    stack.push(current);
    if (current.base.repo?.full_name?.toLowerCase() !== REPO) {
      blockers.push('#' + current.number + ' targets another repository'); break;
    }
    if (current.base.ref === defaultBranch) break;
    const candidates = byHead.get(current.base.ref) ?? [];
    if (candidates.length !== 1) {
      blockers.push('#' + current.number + ': ' + (candidates.length ? 'ambiguous' : 'missing') + ' parent PR for ' + current.base.ref); break;
    }
    const parent = candidates[0];
    if (parent.head.sha !== current.base.sha) {
      blockers.push('#' + current.number + ': base SHA differs from parent #' + parent.number + ' head; refresh and review');
    }
    current = parent;
  }
  return { stack: stack.reverse(), blockers };
}

export function classifyCI(runs, sha, workflow = 'Scarp Studio CI') {
  if (!Array.isArray(runs) || !SHA.test(sha)) throw new Error('Invalid workflow data');
  const exact = runs.filter(r => r.head_sha === sha && r.event === 'pull_request' && r.name === workflow);
  if (exact.some(r => !validNumber(r.id) || !validNumber(r.run_number))) return { state: 'unknown', reason: 'Malformed run identity' };
  exact.sort((a,b) => b.run_number - a.run_number || b.id - a.id);
  const latest = exact[0];
  if (!latest) return { state: 'missing' };
  if (latest.status !== 'completed') return { state: 'pending', run: latest.id };
  return { state: latest.conclusion === 'success' ? 'passed' : 'not-passed', run: latest.id, conclusion: latest.conclusion };
}

export function reportStack(pulls, target, runMap) {
  const { stack, blockers } = buildStack(pulls, target);
  const rows = stack.map(p => {
    const ci = classifyCI(runMap.get(p.head.sha) ?? [], p.head.sha);
    return { number:p.number, base:p.base.ref, head:p.head.ref, sha:p.head.sha,
      draft:p.draft === true, ci, url:p.html_url };
  });
  for (const row of rows) {
    if (row.draft) blockers.push('#' + row.number + ' is draft');
    if (row.ci.state !== 'passed') blockers.push('#' + row.number + ' exact-head CI: ' + row.ci.state);
  }
  const included = new Set(stack.map(p => p.number));
  const alternateMainTargets = pulls.filter(p => p.base?.ref === 'main' &&
    p.base?.repo?.full_name?.toLowerCase() === REPO && !included.has(p.number))
    .map(p => ({number:p.number, head:p.head.ref, url:p.html_url}));
  return { repository:REPO, target, rows, blockers, alternateMainTargets,
    automatedChecksClear: blockers.length === 0,
    releaseAuthorized: false,
    note:'Alternate main-targeted PRs may overlap. Review diffs and current main ancestry before merging. This audit does not prove mergeability, all required checks, or Windows GUI acceptance.' };
}

function ghPages(path) {
  // execFileSync passes literal argv without a shell. No API mutation methods.
  const raw = execFileSync('gh', ['api','--method','GET','--paginate','--slurp',path],
    {encoding:'utf8', timeout:60000, maxBuffer:64*1024*1024});
  const pages = JSON.parse(raw);
  if (!Array.isArray(pages)) throw new Error('Expected paginated JSON array; update gh CLI if --slurp is unavailable');
  return pages;
}
function main() {
  if (process.argv.length !== 3 || !/^[1-9][0-9]*$/.test(process.argv[2])) throw new Error('Usage: node scripts/audit-pr-stack.mjs <open-pr-number>');
  const target = Number(process.argv[2]);
  if (!validNumber(target)) throw new Error('Invalid PR number');
  const pages = ghPages('repos/' + REPO + '/pulls?state=open&per_page=100');
  if (!pages.every(Array.isArray)) throw new Error('Malformed pull request pages');
  const pulls = pages.flat();
  const {stack} = buildStack(pulls,target);
  const runMap = new Map();
  for (const p of stack) {
    if (runMap.has(p.head.sha)) continue;
    const runs = ghPages('repos/' + REPO + '/actions/runs?event=pull_request&head_sha=' + p.head.sha + '&per_page=100');
    if (!runs.every(page => Array.isArray(page.workflow_runs))) throw new Error('Malformed workflow pages');
    runMap.set(p.head.sha,runs.flatMap(page => page.workflow_runs));
  }
  const report = reportStack(pulls,target,runMap);
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if (!report.automatedChecksClear) process.exitCode=2;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch(error) { process.stderr.write('Audit failed: ' + error.message + '\n'); process.exitCode=1; }
}
