import {describe,it,expect} from 'vitest';
import {EMPTY_RELEASE_EVIDENCE_STORE,recordReleaseEvidence,projectReleaseEvidence,
  type ReleaseEvidenceStore} from './workspaceArchitectureReleaseEvidence';
import {reviewArchitectureRelease,type ReleaseReview} from './workspaceArchitectureReleaseReview';
import type {WorkspaceArchitecture} from './workspaceArchitecture';
import type {ArchitectureReview} from './workspaceArchitectureReview';
import {RELEASE_CHECK_AREAS,calculateReleaseCoverageMatrix,compareReleaseCoverageMatrices,
  releaseCoverageSummary,exportReleaseCoverageMatrix} from './workspaceArchitectureReleaseCoverage';
const gen='g';
function evidence(store=EMPTY_RELEASE_EVIDENCE_STORE){return projectReleaseEvidence(store,gen);}
function actual(store:ReleaseEvidenceStore,id:string,status:'passed'|'failed'|'blocked',generation=gen){
  const result=recordReleaseEvidence(store,{checkId:id,outcome:status,generation,
    expectedRevision:store.revision,note:'Command and exit status observed',environment:'Win11',at:1});
  if(!result.ok)throw new Error(result.error);
  return result.value;
}
function review(store=EMPTY_RELEASE_EVIDENCE_STORE):ReleaseReview {
  const architecture={generation:gen,summary:{complete:true},modules:[],symbols:[],importEdges:[],callSites:[],
    callEdges:[],cycles:[],hotspots:[]} as unknown as WorkspaceArchitecture;
  const findings={generation:gen,omitted:0,findings:[],summary:{complete:true,truncated:false}} as unknown as ArchitectureReview;
  return reviewArchitectureRelease({architecture,review:findings,triage:null,verificationPlan:null,
    manualVerification:null,canvas:null,graphComparison:null,releaseEvidence:evidence(store)});
}
const coverage=(store=EMPTY_RELEASE_EVIDENCE_STORE)=>calculateReleaseCoverageMatrix(evidence(store),review(store));

describe('area-level human release evidence accounting',()=>{
  it('preserves the six expected checklist areas',()=>{
    expect(coverage().areas.map(item=>item.area)).toEqual(RELEASE_CHECK_AREAS);
  });
  it('does not count missing checks as passed',()=>{
    const output=coverage();expect(output.requiredHumanPasses).toBe(0);
    expect(output.missingRequired).toBe(output.requiredTotal);
  });
  it('counts only current human-entered outcomes',()=>{
    const output=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','passed'));
    expect(output.areas.find(item=>item.area==='frontend')?.requiredHumanPasses).toBe(1);
  });
  it('does not count a stale human pass as current',()=>{
    const output=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','passed','old'));
    expect(output.requiredHumanPasses).toBe(0);
    expect(output.stale).toBe(1);
  });
  it('reports required human failures separately',()=>{
    const output=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'compiler-execution','failed'));
    expect(output.failures).toBe(1);
    expect(output.areas.find(item=>item.area==='compiler')?.state).toBe('reported-failure');
  });
  it('reports blocked native checks',()=>{
    const output=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'tauri-windows-build','blocked'));
    expect(output.areas.find(item=>item.area==='desktop')?.humanBlocked).toBe(1);
  });
  it('treats recommendation passes separately from required passes',()=>{
    const output=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'workspace-switch','passed'));
    expect(output.areas.find(item=>item.area==='workspace')?.recommendedHumanPasses).toBe(1);
    expect(output.areas.find(item=>item.area==='workspace')?.requiredHumanPasses).toBe(0);
  });
  it('counts required passes as a percentage of that area only',()=>{
    const output=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','passed'));
    const item=output.areas.find(item=>item.area==='frontend')!;
    expect(item.selfReportedPercent).toBe(Math.round(100/item.required));
  });
  it('never declares independent verification complete',()=>{
    expect(coverage().needsIndependentVerification).toBe(true);
  });
  it('preserves independent CI caveat in summaries',()=>{
    expect(releaseCoverageSummary(coverage())).toContain('Independent CI');
  });
  it('links each area to the full check catalog',()=>{
    const output=coverage();
    expect(new Set(output.areas.flatMap(item=>item.checkIds)).size).toBe(evidence().rows.length);
  });
});

describe('human evidence coverage comparisons',()=>{
  it('reports an added human pass without claiming a new CI success',()=>{
    const before=coverage(),after=coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','passed'));
    const comparison=compareReleaseCoverageMatrices(before,after);
    expect(comparison.improvedHumanCoverage).toBe(1);
    expect(comparison.reducedHumanCoverage).toBe(0);
    expect(comparison.warning).toContain('not new CI successes');
  });
  it('records a removed human pass',()=>{
    const passed=actual(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-unit','passed');
    const comparison=compareReleaseCoverageMatrices(coverage(passed),coverage());
    expect(comparison.reducedHumanCoverage).toBe(1);
  });
  it('records changed reported blocker counts',()=>{
    const comparison=compareReleaseCoverageMatrices(coverage(),coverage(actual(EMPTY_RELEASE_EVIDENCE_STORE,
      'compiler-execution','failed')));
    expect(comparison.newBlockers).toBe(1);
  });
  it('has no reported coverage changes between identical inputs',()=>{
    const output=coverage();const comparison=compareReleaseCoverageMatrices(output,output);
    expect(comparison.changes.every(item=>!item.changed)).toBe(true);
  });
  it('detects when the source generation differs',()=>{
    const before=coverage(),after={...coverage(),generation:'new'};
    expect(compareReleaseCoverageMatrices(before,after).sourceChanged).toBe(true);
  });
  it('does not mutate earlier captured matrices',()=>{
    const output=coverage(),before=JSON.stringify(output);
    compareReleaseCoverageMatrices(output,coverage());
    expect(JSON.stringify(output)).toBe(before);
  });
});

describe('coverage export is bounded and format-safe',()=>{
  for(const format of ['text','markdown','csv','json'] as const){
    it('exports '+format+' without claiming independent verification',()=>{
      const output=exportReleaseCoverageMatrix(coverage(),format);
      expect(output.length).toBeGreaterThan(15);
      expect(output).not.toContain('C:\\');
    });
  }
  it('uses a parseable JSON envelope and all area rows',()=>{
    const parsed=JSON.parse(exportReleaseCoverageMatrix(coverage(),'json')) as {
      independentVerification:boolean;rows:unknown[]};
    expect(parsed.independentVerification).toBe(false);
    expect(parsed.rows).toHaveLength(6);
  });
  it('uses meaningful human-only percentage headings',()=>{
    expect(exportReleaseCoverageMatrix(coverage(),'markdown')).toContain('humanPercent');
  });
  it('escapes dangerous CSV headings rather than formulas',()=>{
    const text=exportReleaseCoverageMatrix(coverage(),'csv');
    expect(text).toContain('required');expect(text).not.toContain(',=');
  });
  it('preserves deterministic output for the same matrix',()=>{
    const input=coverage();
    expect(exportReleaseCoverageMatrix(input,'text')).toBe(exportReleaseCoverageMatrix(input,'text'));
  });
});
