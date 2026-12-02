import {describe,it,expect} from 'vitest';
import type {WorkspaceArchitecture} from './workspaceArchitecture';
import type {ArchitectureReview} from './workspaceArchitectureReview';
import type {TriageProjection} from './workspaceArchitectureTriage';
import type {VerificationPlan} from './workspaceArchitectureVerificationPlan';
import type {ManualVerificationSummary} from './workspaceArchitectureManualVerification';
import type {CanvasGraph} from './workspaceArchitectureGraphCanvas';
import type {GraphHistoryDiff} from './workspaceArchitectureGraphHistory';
import {EMPTY_RELEASE_EVIDENCE_STORE,RELEASE_CHECKS,recordReleaseEvidence,
  projectReleaseEvidence,type ReleaseEvidenceStore} from './workspaceArchitectureReleaseEvidence';
import {reviewArchitectureRelease,filterReleaseReviewIssues,releaseReviewSummary,
  MAX_RELEASE_REVIEW_ISSUES,type ReleaseReviewInput} from './workspaceArchitectureReleaseReview';

const GEN='source-g1';
function graph():WorkspaceArchitecture {
  return {generation:GEN,summary:{complete:true},modules:[
    {id:'main',documentId:'main',name:'main.srp',listedName:'main.srp',incomplete:false,functionIds:[]},
  ],symbols:[],callSites:[],callEdges:[],importEdges:[],cycles:[],hotspots:[]} as unknown as WorkspaceArchitecture;
}
function review():ArchitectureReview {
  return {generation:GEN,omitted:0,findings:[],summary:{complete:true,truncated:false,total:0}} as unknown as ArchitectureReview;
}
function setup(extra:Partial<ReleaseReviewInput>={}):ReleaseReviewInput {
  const architecture=extra.architecture??graph();
  return {architecture,review:review(),triage:null,verificationPlan:null,
    manualVerification:null,canvas:null,graphComparison:null,
    releaseEvidence:projectReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,architecture.generation),...extra};
}
function record(store:ReleaseEvidenceStore,checkId:string,outcome:'passed'|'failed'|'blocked',
  generation=GEN):ReleaseEvidenceStore {
  const changed=recordReleaseEvidence(store,{checkId,outcome,generation,expectedRevision:store.revision,
    note:'Observed output and command were checked.',environment:'Windows 11',at:100});
  if(!changed.ok)throw new Error(changed.error);
  return changed.value;
}
function allPassed():ReleaseEvidenceStore {
  return RELEASE_CHECKS.reduce((state,check)=>record(state,check.id,'passed'),EMPTY_RELEASE_EVIDENCE_STORE);
}
function withGraph(changes:Record<string, unknown>):WorkspaceArchitecture {
  return {...graph(),...changes};
}
function mockTriage(changes:Partial<TriageProjection>):TriageProjection {
  return {generation:GEN,complete:true,observations:[],reviewed:0,unreviewed:0,changed:0,
    missing:0,unverified:0,acceptedRisk:0,investigating:0,...changes};
}
function mockPlan(changes:Partial<VerificationPlan>):VerificationPlan {
  return {generation:GEN,rootId:'main',rootLabel:'main',items:[],totalCandidates:0,omittedCandidates:0,
    truncated:false,coverageComplete:true,dependencyTraceComplete:true,observedModuleCount:1,
    categories:{} as VerificationPlan['categories'],warnings:[],...changes};
}
function mockManual(changes:Partial<ManualVerificationSummary>):ManualVerificationSummary {
  return {currentPassed:0,currentFailed:0,currentBlocked:0,pending:0,stale:0,unmatched:0,
    complete:true,observations:[],...changes};
}
function mockCanvas(changes:Partial<CanvasGraph>):CanvasGraph {
  return {generation:GEN,level:'modules',mode:'combined',focusId:null,width:200,height:200,
    nodes:[],edges:[],sourceNodes:0,sourceEdges:0,omittedNodes:0,omittedEdges:0,
    unresolvedImports:0,excludedAmbiguousCalls:0,complete:true,warnings:[],...changes};
}
function mockDiff(changes:Partial<GraphHistoryDiff>):GraphHistoryDiff {
  return {beforeSnapshotId:1,beforeGeneration:GEN,afterGeneration:GEN,level:'modules',mode:'combined',
    beforeComplete:true,afterComplete:true,exactCaptureComparable:true,nodeAdded:0,nodeRemoved:0,
    nodeChanged:0,edgeAdded:0,edgeRemoved:0,edgeChanged:0,riskIncreases:0,newlyCyclic:0,
    newAmbiguity:0,omittedItems:0,items:[],warnings:[],...changes};
}
const has=(input:ReleaseReviewInput,id:string)=>reviewArchitectureRelease(input).issues.some(item=>item.id===id);

describe('release preflight is conservatively evidence-bound',()=>{
  it('does not mark release ready with no recorded checks',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(output.verdict).toBe('needs-independent-verification');
    expect(output.missingRequired).toBeGreaterThan(0);
    expect(output.independentChecksConfirmed).toBe(0);
  });
  it('does not claim independent CI even if every check is manually passed',()=>{
    const output=reviewArchitectureRelease(setup({releaseEvidence:projectReleaseEvidence(allPassed(),GEN)}));
    expect(output.verdict).toBe('needs-independent-verification');
    expect(output.independentChecksConfirmed).toBe(0);
    expect(output.missingRequired).toBe(0);
    expect(output.issues.some(issue=>issue.source==='release-evidence')).toBe(false);
  });
  it('blocks a required test recorded as failed',()=>{
    const state=record(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','failed');
    const output=reviewArchitectureRelease(setup({releaseEvidence:projectReleaseEvidence(state,GEN)}));
    expect(output.verdict).toBe('blocked');
    expect(output.issues.find(item=>item.id==='release:frontend-unit')?.severity).toBe('blocking');
  });
  it('blocks a required check recorded as blocked',()=>{
    const state=record(EMPTY_RELEASE_EVIDENCE_STORE,'tauri-windows-build','blocked');
    const output=reviewArchitectureRelease(setup({releaseEvidence:projectReleaseEvidence(state,GEN)}));
    expect(output.issues.find(item=>item.id==='release:tauri-windows-build')?.severity).toBe('blocking');
  });
  it('requires review but does not block on a missing recommended check',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(output.issues.find(item=>item.id==='release:security-export')?.severity).toBe('review');
  });
  it('requires verification for missing required native execution',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(output.issues.find(item=>item.id==='release:compiler-execution')?.severity).toBe('verification-required');
  });
  it('marks an older run as stale rather than passed',()=>{
    const state=record(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','passed','old-source');
    const output=reviewArchitectureRelease(setup({releaseEvidence:projectReleaseEvidence(state,GEN)}));
    expect(output.issues.find(item=>item.id==='release:frontend-unit')?.explanation).toContain('older');
  });
  it('refuses a report with incompatible graph generations',()=>{
    const output=reviewArchitectureRelease(setup({review:{...review(),generation:'old-generation'}}));
    expect(output.verdict).toBe('blocked');
    expect(output.evidenceFresh).toBe(false);
    expect(has(setup({review:{...review(),generation:'old-generation'}}),'source-generation-mismatch')).toBe(true);
  });
  it('requires complete capture to avoid false missing-dependency conclusions',()=>{
    const output=reviewArchitectureRelease(setup({architecture:withGraph({summary:{complete:false}})}));
    expect(output.verdict).toBe('blocked');
    expect(output.completeWithinEditorBounds).toBe(false);
  });
  it('notices a truncated finding review',()=>{
    const limited={...review(),omitted:12,summary:{...review().summary,truncated:true}};
    expect(has(setup({review:limited}),'review-coverage-limited')).toBe(true);
  });
});

describe('observed dependency checks are explicit and actionable',()=>{
  it('reports unresolved imports without treating them as confirmed compiler errors',()=>{
    const architecture=withGraph({importEdges:[{id:'imp',fromModuleId:'main',toModuleId:null,status:'missing',specifier:'dep'}]});
    const output=reviewArchitectureRelease(setup({architecture}));
    expect(output.issues.find(item=>item.id==='unresolved-imports')?.nextAction).toContain('compiler');
  });
  it('reports lexical candidate ambiguity',()=>{
    const architecture=withGraph({callSites:[{id:'call',moduleId:'main',status:'multiple-candidates',name:'load',candidateSymbolIds:['a','b']}]});
    const output=reviewArchitectureRelease(setup({architecture}));
    expect(output.issues.find(item=>item.id==='ambiguous-calls')?.relatedIds).toContain('call');
  });
  it('does not invent ambiguity for unique targets',()=>{
    const architecture=withGraph({callSites:[{id:'call',moduleId:'main',status:'same-source-unique',name:'load',candidateSymbolIds:['a']}]});
    expect(has(setup({architecture}),'ambiguous-calls')).toBe(false);
  });
  it('reports strongly cyclic topology',()=>{
    const architecture=withGraph({cycles:[{id:'cycle',kind:'import',memberIds:['a','b'],edgeIds:['e'],size:2}]});
    expect(has(setup({architecture}),'dependency-cycles')).toBe(true);
  });
  it('reports a recursive self-cycle',()=>{
    const architecture=withGraph({cycles:[{id:'self',kind:'call',memberIds:['a'],edgeIds:['self'],size:1}]});
    expect(has(setup({architecture}),'dependency-cycles')).toBe(true);
  });
  it('reports high-risk hotspots but not low-risk hotspots',()=>{
    const architecture=withGraph({hotspots:[
      {id:'h',kind:'module',risk:'high',label:'hot',score:45},
      {id:'l',kind:'module',risk:'low',label:'low',score:1},
    ]});
    expect(reviewArchitectureRelease(setup({architecture})).issues
      .find(item=>item.id==='high-risk-hotspots')?.relatedIds).toEqual(['h']);
  });
  it('reports high finding priority without mutating original findings',()=>{
    const original=review();const candidate={...original,findings:[{
      id:'f',severity:'high',title:'Examine call',category:'calls',rule:'ambiguous-call',
      targets:[],explanation:'Observed candidates',evidence:[],incompleteEvidence:false,
    }] as unknown as ArchitectureReview['findings']};
    expect(has(setup({review:candidate}),'high-priority-findings')).toBe(true);
    expect(original.findings).toHaveLength(0);
  });
});

describe('cross-feature release evidence aggregation',()=>{
  it('exposes changed triage signatures',()=>{
    expect(has(setup({triage:mockTriage({changed:2})}),'triage-changed')).toBe(true);
  });
  it('tracks unverified and incomplete triage separately',()=>{
    const output=reviewArchitectureRelease(setup({triage:mockTriage({complete:false,unverified:2})}));
    expect(output.issues.find(item=>item.id==='triage-incomplete')?.severity).toBe('verification-required');
  });
  it('does not suppress accepted-risk findings',()=>{
    expect(has(setup({triage:mockTriage({acceptedRisk:1})}),'triage-accepted-risk')).toBe(true);
  });
  it('reports unreviewed findings',()=>{
    expect(has(setup({triage:mockTriage({unreviewed:2})}),'triage-open')).toBe(true);
  });
  it('detects truncated test plans',()=>{
    expect(has(setup({verificationPlan:mockPlan({truncated:true,omittedCandidates:4})}),'plan-truncated')).toBe(true);
  });
  it('detects incomplete dependency tracing',()=>{
    expect(has(setup({verificationPlan:mockPlan({dependencyTraceComplete:false})}),'plan-incomplete')).toBe(true);
  });
  it('blocks reported manual test failures',()=>{
    const output=reviewArchitectureRelease(setup({manualVerification:mockManual({currentFailed:1})}));
    expect(output.verdict).toBe('blocked');
  });
  it('does not treat pending manual checks as passed',()=>{
    expect(has(setup({manualVerification:mockManual({pending:5})}),'manual-pending')).toBe(true);
  });
  it('detects graph omissions',()=>{
    expect(has(setup({canvas:mockCanvas({complete:false,omittedEdges:5})}),'graph-limited')).toBe(true);
  });
  it('explains omitted ambiguous call candidates',()=>{
    expect(has(setup({canvas:mockCanvas({excludedAmbiguousCalls:2})}),'graph-uncertainty')).toBe(true);
  });
  it('reports risk increases in historical graph comparison',()=>{
    expect(has(setup({graphComparison:mockDiff({riskIncreases:2,newlyCyclic:1})}),'graph-regression')).toBe(true);
  });
  it('marks incompatible historical comparison source',()=>{
    const output=reviewArchitectureRelease(setup({graphComparison:mockDiff({afterGeneration:'old'})}));
    expect(output.evidenceFresh).toBe(false);
    expect(output.verdict).toBe('blocked');
  });
  it('recognizes graph history comparability limits',()=>{
    expect(has(setup({graphComparison:mockDiff({exactCaptureComparable:false})}),'graph-history-incomplete')).toBe(true);
  });
});

describe('bounded, deterministic, privacy-preserving review result',()=>{
  it('sorts blockers before verification gaps and advisory findings',()=>{
    const state=record(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','failed');
    const output=reviewArchitectureRelease(setup({releaseEvidence:projectReleaseEvidence(state,GEN)}));
    const severities=output.issues.map(item=>item.severity);
    expect(severities[0]).toBe('blocking');
    expect(severities.lastIndexOf('blocking')).toBeLessThan(severities.indexOf('verification-required'));
  });
  it('uses unique identifiers and has an explicit maximum',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(output.issues.length<=MAX_RELEASE_REVIEW_ISSUES).toBe(true);
    expect(new Set(output.issues.map(item=>item.id)).size).toBe(output.issues.length);
  });
  it('produces repeatable output for equal inputs',()=>{
    const input=setup();
    expect(JSON.stringify(reviewArchitectureRelease(input))).toBe(JSON.stringify(reviewArchitectureRelease(input)));
  });
  it('does not mutate input arrays or release evidence',()=>{
    const input=setup();const before=JSON.stringify(input);
    reviewArchitectureRelease(input);
    expect(JSON.stringify(input)).toBe(before);
  });
  it('allows filtering by severity',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(filterReleaseReviewIssues(output,{severity:'review'}).every(item=>item.severity==='review')).toBe(true);
  });
  it('allows filtering by source and area',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(filterReleaseReviewIssues(output,{source:'release-evidence',area:'security'})
      .every(item=>item.source==='release-evidence'&&item.area==='security')).toBe(true);
  });
  it('finds exact check IDs and ignores case for search',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(filterReleaseReviewIssues(output,{query:'TAURI-WINDOWS-BUILD'}).some(item=>item.id.includes('tauri'))).toBe(true);
  });
  it('includes independent-verification caveat in human readable summary',()=>{
    expect(releaseReviewSummary(reviewArchitectureRelease(setup()))).toContain('independently verify');
  });
  it('does not expose a native path in default issue titles',()=>{
    const output=reviewArchitectureRelease(setup());
    expect(output.issues.map(item=>item.title).join(' ')).not.toContain('C:\\');
  });
});
