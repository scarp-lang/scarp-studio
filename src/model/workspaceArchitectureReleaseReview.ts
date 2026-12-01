import type { WorkspaceArchitecture } from './workspaceArchitecture';
import type { ArchitectureReview } from './workspaceArchitectureReview';
import type { TriageProjection } from './workspaceArchitectureTriage';
import type { VerificationPlan } from './workspaceArchitectureVerificationPlan';
import type { ManualVerificationSummary } from './workspaceArchitectureManualVerification';
import type { CanvasGraph } from './workspaceArchitectureGraphCanvas';
import type { GraphHistoryDiff } from './workspaceArchitectureGraphHistory';
import type { ReleaseEvidenceSummary, ReleaseCheckArea } from './workspaceArchitectureReleaseEvidence';

/**
 * Conservative pre-release review of bounded editor observations. This is a
 * checklist aggregator, not a test runner, CI client, or release authorization.
 * Even when every human-entered result says "passed", Studio cannot claim
 * that a release has passed CI without independently verifying those results.
 */
export const MAX_RELEASE_REVIEW_ISSUES = 256;
export const MAX_RELEASE_REVIEW_DETAILS = 480;
export const MAX_RELEASE_REVIEW_ENTITY_IDS = 24;
export type ReleaseReviewSeverity = 'blocking'|'verification-required'|'review';
export type ReleaseReviewArea = ReleaseCheckArea|'architecture'|'governance'|'dependencies'|'observability';
export type ReleaseReviewSource = 'release-evidence'|'architecture'|'triage'|
  'verification-plan'|'human-verification'|'graph'|'graph-comparison';
export type ReleaseReviewVerdict = 'blocked'|'needs-independent-verification';
export interface ReleaseReviewIssue {
  readonly id:string;
  readonly severity:ReleaseReviewSeverity;
  readonly area:ReleaseReviewArea;
  readonly source:ReleaseReviewSource;
  readonly title:string;
  readonly explanation:string;
  readonly nextAction:string;
  readonly relatedIds:readonly string[];
  readonly generation:string;
}
export interface ReleaseReviewInput {
  readonly architecture:WorkspaceArchitecture;
  readonly review:ArchitectureReview;
  readonly triage:TriageProjection|null;
  readonly verificationPlan:VerificationPlan|null;
  readonly manualVerification:ManualVerificationSummary|null;
  readonly canvas:CanvasGraph|null;
  readonly graphComparison:GraphHistoryDiff|null;
  readonly releaseEvidence:ReleaseEvidenceSummary;
}
export interface ReleaseReview {
  readonly generation:string;
  readonly issues:readonly ReleaseReviewIssue[];
  readonly totalCandidates:number;
  readonly omitted:number;
  readonly blocked:number;
  readonly verificationRequired:number;
  readonly needsReview:number;
  readonly coveredAreas:readonly ReleaseReviewArea[];
  readonly missingRequired:number;
  readonly currentHumanPasses:number;
  readonly independentChecksConfirmed:0;
  readonly evidenceFresh:boolean;
  readonly completeWithinEditorBounds:boolean;
  readonly verdict:ReleaseReviewVerdict;
  readonly limitations:readonly string[];
}
export interface ReleaseReviewFilter {
  readonly severity:ReleaseReviewSeverity|'all';
  readonly area:ReleaseReviewArea|'all';
  readonly source:ReleaseReviewSource|'all';
  readonly query:string;
}
export const DEFAULT_RELEASE_REVIEW_FILTER:ReleaseReviewFilter=Object.freeze({
  severity:'all',area:'all',source:'all',query:'',
});
const rank:Readonly<Record<ReleaseReviewSeverity,number>>={
  blocking:0,'verification-required':1,review:2,
};
const sourceOrder:readonly ReleaseReviewSource[]=[
  'release-evidence','architecture','triage','verification-plan',
  'human-verification','graph','graph-comparison',
];
const forbidden=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
function safe(value:unknown,limit=MAX_RELEASE_REVIEW_DETAILS):string {
  const text=String(value??'').replace(forbidden,' ').replace(/[\r\n\t]+/g,' ').trim();
  if(text.length<=limit)return text;
  const cut=limit-1;
  return text.slice(0,cut-(/[\ud800-\udbff]/.test(text[cut-1]??'')?1:0))+'…';
}
function compare(left:string,right:string):number{return left<right?-1:left>right?1:0;}
function message(key:unknown,...items:unknown[]):string {
  return safe([key,...items].map(value=>String(value??'')).join(' '));
}
function generationMatches(value:{generation:string}|null,generation:string):boolean {
  return value===null||value.generation===generation;
}
function collectUniqueIds(ids:readonly string[]):readonly string[] {
  return Object.freeze([...new Set(ids.filter(Boolean).map(id=>safe(id,200)))].slice(0,MAX_RELEASE_REVIEW_ENTITY_IDS));
}
function makeIssue(id:string,severity:ReleaseReviewSeverity,area:ReleaseReviewArea,
  source:ReleaseReviewSource,title:string,explanation:string,nextAction:string,
  generation:string,relatedIds:readonly string[]=[]):ReleaseReviewIssue {
  return Object.freeze({id:safe(id,320),severity,area,source,title:safe(title,160),
    explanation:safe(explanation),nextAction:safe(nextAction),
    relatedIds:collectUniqueIds(relatedIds),generation});
}
/** Generate a bounded, deduplicated list of actionable release concerns. */
export function reviewArchitectureRelease(input:ReleaseReviewInput):ReleaseReview {
  const {architecture,review,triage,verificationPlan,manualVerification,canvas,
    graphComparison,releaseEvidence}=input;
  const generation=architecture.generation;
  const candidates:ReleaseReviewIssue[]=[];
  const add=(id:string,severity:ReleaseReviewSeverity,area:ReleaseReviewArea,
    source:ReleaseReviewSource,title:string,explanation:string,nextAction:string,
    ids:readonly string[]=[])=>{
    if(candidates.length>=MAX_RELEASE_REVIEW_ISSUES*3)return;
    candidates.push(makeIssue(id,severity,area,source,title,explanation,nextAction,generation,ids));
  };
  const related=[review,triage,verificationPlan,canvas,releaseEvidence];
  const fresh=related.every(item=>generationMatches(item,generation))&&
    (!graphComparison||graphComparison.afterGeneration===generation);
  if(!fresh)add('source-generation-mismatch','blocking','observability','architecture',
    'Mismatched architecture evidence generations',
    'One or more reports refer to a different source generation. Combining them would produce misleading conclusions.',
    'Rebuild the affected review surfaces from the current open source buffers.');
  if(!architecture.summary.complete)add('source-coverage-incomplete','blocking','observability','architecture',
    'Architecture capture does not cover every relevant source',
    'The bounded open-buffer graph is incomplete. Missing nodes and dependencies cannot be assumed absent.',
    'Open or inspect the missing sources and verify dependencies with the compiler.');
  if(!review.summary.complete||review.summary.truncated||review.omitted>0)
    add('review-coverage-limited','verification-required','architecture','architecture',
      'Architecture findings were truncated or incomplete',
      message('The review omitted',review.omitted,'findings or has incomplete coverage.'),
      'Narrow the review and investigate omitted findings before release.');
  for(const row of releaseEvidence.rows){
    const {check,record,visibility}=row;
    if(visibility!=='current'){
      add('release:'+check.id,check.priority==='required'?'verification-required':'review',
        check.area,'release-evidence',check.title,
        visibility==='stale'?'Previously recorded result belongs to an older architecture generation.':
          'No human-recorded result exists for this release check.',
        check.instructions,[check.id]);
      continue;
    }
    if(record?.outcome==='failed'||record?.outcome==='blocked'){
      add('release:'+check.id,check.priority==='required'?'blocking':'verification-required',
        check.area,'release-evidence',check.title,
        'Human-recorded status: '+record.outcome+'. '+safe(record.note,240),
        'Investigate, rerun the check and record the new observed result.',[check.id]);
    }
  }
  if(releaseEvidence.generation!==generation)
    add('release-evidence-stale','blocking','observability','release-evidence',
      'Release evidence does not describe this architecture generation',
      'The evidence summary and current graph have different source generations.',
      'Reopen the release checklist for the current source revision.');
  const unresolved=architecture.importEdges.filter(edge=>!edge.toModuleId);
  if(unresolved.length)add('unresolved-imports','verification-required','dependencies','architecture',
    'Unresolved literal imports',
    message(unresolved.length,'literal import observations have no unique resolved target.'),
    'Use compiler diagnostics and verify the import paths against the complete project listing.',
    unresolved.map(item=>item.id));
  const ambiguous=architecture.callSites.filter(site=>[
    'multiple-candidates','non-function-shadow','index-incomplete',
  ].includes(site.status));
  if(ambiguous.length)add('ambiguous-calls','verification-required','dependencies','architecture',
    'Ambiguous lexical call candidates',
    message(ambiguous.length,'call sites were not uniquely resolved by bounded lexical inspection.'),
    'Confirm intended call targets using compiler-aware tools and representative execution tests.',
    ambiguous.map(site=>site.id));
  const cycles=architecture.cycles.filter(cycle=>cycle.memberIds.length>1||cycle.edgeIds.length>0&&cycle.memberIds.length===1);
  if(cycles.length)add('dependency-cycles','review','dependencies','architecture',
    'Observed dependency cycles',message(cycles.length,'call/import cycles may increase coupling and test scope.'),
    'Review cycle members and run focused regression checks.',cycles.map(item=>item.id));
  const hotspots=architecture.hotspots.filter(item=>item.risk==='high'||item.risk==='critical');
  if(hotspots.length)add('high-risk-hotspots','review','architecture','architecture',
    'High-risk architecture hotspots',message(hotspots.length,'observed hotspots require change-impact review.'),
    'Review coupling, interfaces and tests for the affected modules and functions.',
    hotspots.map(item=>item.id));
  const highFindings=review.findings.filter(item=>item.severity==='high');
  if(highFindings.length)add('high-priority-findings','review','architecture','architecture',
    'High-priority architecture review findings',
    message(highFindings.length,'high-priority review items were observed.'),
    'Inspect the full finding evidence and verify whether the behavior remains relevant.',
    highFindings.map(item=>item.id));
  if(triage){
    if(!triage.complete||triage.unverified>0)
      add('triage-incomplete','verification-required','governance','triage',
        'Triage contains unverified observations',
        message(triage.unverified,'triage observations are not verified in the current capture.'),
        'Review findings against current source, retaining original compiler diagnostics.');
    if(triage.changed>0||triage.missing>0)
      add('triage-changed','verification-required','governance','triage',
        'Previously reviewed finding evidence changed',
        message(triage.changed,'changed and',triage.missing,'missing observations require re-review.'),
        'Reopen each decision and confirm its evidence signature.');
    if(triage.unreviewed>0)
      add('triage-open','review','governance','triage',
        'Unreviewed architecture findings',message(triage.unreviewed,'findings have no human review record.'),
        'Triage important findings and record a reason for each decision.');
    if(triage.acceptedRisk>0)
      add('triage-accepted-risk','review','governance','triage',
        'Explicitly accepted architecture risks',message(triage.acceptedRisk,'records accept risk without suppressing findings.'),
        'Confirm accepted risks are appropriate for this pre-release.');
  }
  if(verificationPlan){
    if(verificationPlan.truncated||verificationPlan.omittedCandidates>0)
      add('plan-truncated','verification-required','observability','verification-plan',
        'Suggested verification plan is truncated',
        message(verificationPlan.omittedCandidates,'test suggestions are omitted from the bounded plan.'),
        'Review smaller targeted plans for the important modules.');
    if(!verificationPlan.coverageComplete||!verificationPlan.dependencyTraceComplete)
      add('plan-incomplete','verification-required','observability','verification-plan',
        'Dependency-aware test planning is incomplete',
        'Some sources or dependency paths could not be included in the bounded proposal.',
        'Use the compiler and full project tests to complete verification.');
  }
  if(manualVerification){
    if(manualVerification.currentFailed>0||manualVerification.currentBlocked>0)
      add('manual-failures','blocking','frontend','human-verification',
        'Failed or blocked human-recorded verification tasks',
        message(manualVerification.currentFailed,'reported failures and',manualVerification.currentBlocked,'blocked tasks.'),
        'Investigate and rerun the affected checks before considering a release.');
    if(manualVerification.pending>0||manualVerification.stale>0||manualVerification.unmatched>0)
      add('manual-pending','verification-required','frontend','human-verification',
        'Proposed checks without current human evidence',
        message(manualVerification.pending,'pending,',manualVerification.stale,'stale,',
          manualVerification.unmatched,'unmatched task records.'),
        'Run the pending tests and explicitly record the actual results.');
  }
  if(canvas){
    if(!canvas.complete||canvas.omittedNodes>0||canvas.omittedEdges>0)
      add('graph-limited','verification-required','observability','graph',
        'Dependency visualization omits graph observations',
        message(canvas.omittedNodes,'nodes and',canvas.omittedEdges,'edges were omitted.'),
        'Narrow the graph focus and review omitted dependencies.');
    if(canvas.unresolvedImports>0||canvas.excludedAmbiguousCalls>0)
      add('graph-uncertainty','review','dependencies','graph',
        'Graph contains unresolved or intentionally excluded dependencies',
        message(canvas.unresolvedImports,'unresolved imports and',
          canvas.excludedAmbiguousCalls,'excluded lexical call candidates.'),
        'Compare the inclusive view and verify candidate edges with the compiler.');
  }
  if(graphComparison){
    if(!graphComparison.afterComplete||!graphComparison.exactCaptureComparable)
      add('graph-history-incomplete','verification-required','observability','graph-comparison',
        'Graph comparison has incomplete evidence',
        'Historical graph and current observations may not represent equivalent capture boundaries.',
        'Use identical graph options and review the current bounded coverage.');
    if(graphComparison.riskIncreases>0||graphComparison.newlyCyclic>0)
      add('graph-regression','review','architecture','graph-comparison',
        'Newly observed graph risks',
        message(graphComparison.riskIncreases,'risk increases and',graphComparison.newlyCyclic,'new cycles.'),
        'Investigate newly introduced dependencies and run targeted regressions.');
  }
  const seen=new Set<string>();
  const unique=candidates.filter(issue=>{
    if(seen.has(issue.id))return false;
    seen.add(issue.id);return true;
  }).sort((a,b)=>rank[a.severity]-rank[b.severity]||
    sourceOrder.indexOf(a.source)-sourceOrder.indexOf(b.source)||compare(a.area,b.area)||compare(a.id,b.id));
  const issues=Object.freeze(unique.slice(0,MAX_RELEASE_REVIEW_ISSUES));
  const blocking=issues.filter(issue=>issue.severity==='blocking').length;
  const verify=issues.filter(issue=>issue.severity==='verification-required').length;
  const reviewCount=issues.length-blocking-verify;
  const omitted=unique.length-issues.length;
  const complete=architecture.summary.complete&&review.summary.complete&&fresh&&
    !review.summary.truncated&&!omitted;
  const limits=[
    'Evidence shown here is derived from bounded open source buffers, not the entire repository.',
    'No tests, compiler commands, CI jobs, package builds, signatures, or releases are executed or verified here.',
    'Human-entered results are self-reported; verify independent CI and native Windows tests before publishing.',
  ];
  if(omitted)limits.push(`${omitted} release concerns were omitted by the issue limit.`);
  return Object.freeze({
    generation,issues,totalCandidates:unique.length,omitted,blocked:blocking,
    verificationRequired:verify,needsReview:reviewCount,
    coveredAreas:Object.freeze([...new Set(issues.map(item=>item.area))]),
    missingRequired:releaseEvidence.missingRequired,
    currentHumanPasses:releaseEvidence.currentPass,
    independentChecksConfirmed:0 as const,
    evidenceFresh:fresh,completeWithinEditorBounds:complete,
    verdict:blocking?'blocked' as const:'needs-independent-verification' as const,
    limitations:Object.freeze(limits),
  });
}
/** Search only the bounded, already-derived in-memory review. */
export function filterReleaseReviewIssues(review:ReleaseReview,input:Partial<ReleaseReviewFilter>={}):readonly ReleaseReviewIssue[] {
  const severity=input.severity??'all',area=input.area??'all',source=input.source??'all';
  const query=safe(input.query??'',160).toLocaleLowerCase();
  return Object.freeze(review.issues.filter(item=>(severity==='all'||item.severity===severity)&&
    (area==='all'||item.area===area)&&(source==='all'||item.source===source)&&
    (!query||[item.title,item.explanation,item.nextAction,item.id,...item.relatedIds]
      .some(value=>value.toLocaleLowerCase().includes(query)))));
}
export function releaseReviewSummary(review:ReleaseReview):string {
  return `${review.verdict==='blocked'?'Blocked':'Requires independent checks'} · `+
    `${review.blocked} blockers · ${review.verificationRequired} verification gaps · `+
    `${review.needsReview} review items · ${review.missingRequired} missing required release checks. `+
    'This view does not independently verify CI or native builds.';
}
