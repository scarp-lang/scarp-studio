import type {ReleaseEvidenceSummary,ReleaseCheckArea,ReleaseEvidenceRow} from './workspaceArchitectureReleaseEvidence';
import type {ReleaseReview,ReleaseReviewArea,ReleaseReviewIssue} from './workspaceArchitectureReleaseReview';
/**
 * Area-level pre-release evidence accounting. These percentages describe only
 * the human-recorded checklist, never independent CI or release readiness.
 */
export const RELEASE_CHECK_AREAS:readonly ReleaseCheckArea[]=[
  'frontend','compiler','workspace','desktop','packaging','security',
];
export const MAX_RELEASE_COVERAGE_REPORT_UNITS=48*1024;
export type ReleaseAreaState='reported-failure'|'missing-evidence'|'human-reported-only';
export interface ReleaseAreaCoverage {
  readonly area:ReleaseCheckArea;
  readonly required:number;
  readonly recommended:number;
  readonly requiredHumanPasses:number;
  readonly recommendedHumanPasses:number;
  readonly humanFailures:number;
  readonly humanBlocked:number;
  readonly missingRequired:number;
  readonly missingRecommended:number;
  readonly staleRecords:number;
  readonly blockingConcerns:number;
  readonly verificationConcerns:number;
  readonly advisoryConcerns:number;
  readonly selfReportedPercent:number;
  readonly state:ReleaseAreaState;
  readonly issueIds:readonly string[];
  readonly checkIds:readonly string[];
}
export interface ReleaseCoverageMatrix {
  readonly generation:string;
  readonly areas:readonly ReleaseAreaCoverage[];
  readonly requiredTotal:number;
  readonly requiredHumanPasses:number;
  readonly missingRequired:number;
  readonly failures:number;
  readonly stale:number;
  readonly needsIndependentVerification:true;
  readonly warning:string;
}
export interface ReleaseCoverageChange {
  readonly area:ReleaseCheckArea;
  readonly before:ReleaseAreaCoverage;
  readonly after:ReleaseAreaCoverage;
  readonly humanPassDelta:number;
  readonly missingRequiredDelta:number;
  readonly blockerDelta:number;
  readonly changed:boolean;
}
export interface ReleaseCoverageComparison {
  readonly sourceChanged:boolean;
  readonly changes:readonly ReleaseCoverageChange[];
  readonly improvedHumanCoverage:number;
  readonly reducedHumanCoverage:number;
  readonly newBlockers:number;
  readonly removedBlockers:number;
  readonly warning:string;
}
function compare(left:string,right:string):number{return left<right?-1:left>right?1:0;}
function areaState(area:Omit<ReleaseAreaCoverage,'state'>):ReleaseAreaState {
  if(area.humanFailures>0||area.humanBlocked>0||area.blockingConcerns>0)return 'reported-failure';
  if(area.missingRequired>0||area.verificationConcerns>0)return 'missing-evidence';
  return 'human-reported-only';
}
function issuesFor(review:ReleaseReview,area:ReleaseReviewArea):readonly ReleaseReviewIssue[]{
  return review.issues.filter(item=>item.area===area);
}
function rowsFor(evidence:ReleaseEvidenceSummary,area:ReleaseCheckArea):readonly ReleaseEvidenceRow[]{
  return evidence.rows.filter(item=>item.check.area===area);
}
function humanPassed(item:ReleaseEvidenceRow):boolean {
  return item.visibility==='current'&&item.record?.origin==='human-entered'&&item.record.outcome==='passed';
}
function percent(passes:number,total:number):number {
  return total>0?Math.min(100,Math.max(0,Math.round(passes/total*100))):0;
}
export function calculateReleaseCoverageMatrix(
  evidence:ReleaseEvidenceSummary,review:ReleaseReview,
):ReleaseCoverageMatrix {
  const generation=review.generation;
  const areas=RELEASE_CHECK_AREAS.map(area=>{
    const rows=rowsFor(evidence,area),concerns=issuesFor(review,area);
    const required=rows.filter(item=>item.check.priority==='required');
    const recommended=rows.filter(item=>item.check.priority==='recommended');
    const countPass=(values:readonly ReleaseEvidenceRow[])=>values.filter(humanPassed).length;
    const missing=(values:readonly ReleaseEvidenceRow[])=>values.filter(item=>
      !humanPassed(item)).length;
    const stats={area,required:required.length,recommended:recommended.length,
      requiredHumanPasses:countPass(required),recommendedHumanPasses:countPass(recommended),
      humanFailures:rows.filter(item=>item.visibility==='current'&&item.record?.outcome==='failed').length,
      humanBlocked:rows.filter(item=>item.visibility==='current'&&item.record?.outcome==='blocked').length,
      missingRequired:missing(required),missingRecommended:missing(recommended),
      staleRecords:rows.filter(item=>item.visibility==='stale').length,
      blockingConcerns:concerns.filter(item=>item.severity==='blocking').length,
      verificationConcerns:concerns.filter(item=>item.severity==='verification-required').length,
      advisoryConcerns:concerns.filter(item=>item.severity==='review').length,
      selfReportedPercent:percent(countPass(required),required.length),
      issueIds:Object.freeze(concerns.map(item=>item.id).sort(compare)),
      checkIds:Object.freeze(rows.map(item=>item.check.id).sort(compare)),
    };
    return Object.freeze({...stats,state:areaState(stats)});
  });
  return Object.freeze({generation,areas:Object.freeze(areas),
    requiredTotal:areas.reduce((sum,item)=>sum+item.required,0),
    requiredHumanPasses:areas.reduce((sum,item)=>sum+item.requiredHumanPasses,0),
    missingRequired:areas.reduce((sum,item)=>sum+item.missingRequired,0),
    failures:areas.reduce((sum,item)=>sum+item.humanFailures+item.humanBlocked,0),
    stale:areas.reduce((sum,item)=>sum+item.staleRecords,0),
    needsIndependentVerification:true as const,
    warning:evidence.generation!==review.generation?
      'Source generations differ. Counts are not comparable until evidence is refreshed.':
      'All coverage percentages count human-entered results only; no CI, native build or compiler check was independently verified.',
  });
}
/** Compare two captured human-checklist summaries without overwriting either. */
export function compareReleaseCoverageMatrices(
  before:ReleaseCoverageMatrix,after:ReleaseCoverageMatrix,
):ReleaseCoverageComparison {
  const changes=RELEASE_CHECK_AREAS.map(area=>{
    const oldArea=before.areas.find(item=>item.area===area);
    const newArea=after.areas.find(item=>item.area===area);
    if(!oldArea||!newArea)throw new Error('Release coverage matrix is missing a known area.');
    const humanPassDelta=newArea.requiredHumanPasses-oldArea.requiredHumanPasses;
    const missingRequiredDelta=newArea.missingRequired-oldArea.missingRequired;
    const blockerDelta=newArea.blockingConcerns-oldArea.blockingConcerns;
    return Object.freeze({area,before:oldArea,after:newArea,
      humanPassDelta,missingRequiredDelta,blockerDelta,
      changed:humanPassDelta!==0||missingRequiredDelta!==0||blockerDelta!==0||
        oldArea.staleRecords!==newArea.staleRecords||oldArea.humanFailures!==newArea.humanFailures||
        oldArea.humanBlocked!==newArea.humanBlocked||oldArea.verificationConcerns!==newArea.verificationConcerns});
  });
  const totals=changes.reduce((value,item)=>({
    improvedHumanCoverage:value.improvedHumanCoverage+Math.max(0,item.humanPassDelta),
    reducedHumanCoverage:value.reducedHumanCoverage+Math.max(0,-item.humanPassDelta),
    newBlockers:value.newBlockers+Math.max(0,item.blockerDelta),
    removedBlockers:value.removedBlockers+Math.max(0,-item.blockerDelta),
  }),{improvedHumanCoverage:0,reducedHumanCoverage:0,newBlockers:0,removedBlockers:0});
  return Object.freeze({sourceChanged:before.generation!==after.generation,
    changes:Object.freeze(changes),...totals,
    warning:'Changes describe human-recorded evidence and observed concerns, not new CI successes.',
  });
}
export type ReleaseCoverageFormat='text'|'markdown'|'csv'|'json';
const control=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
function safe(value:unknown):string {
  return String(value??'').replace(control,' ').replace(/[\r\n\t]+/g,' ').slice(0,900);
}
function csv(value:unknown):string {
  let text=safe(value);
  if(/^[\s\uFEFF]*[=+@-]/u.test(text))text="'"+text;
  return /[",]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;
}
function md(value:unknown):string {
  return safe(value).replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/\|/g,'\\|');
}
export function exportReleaseCoverageMatrix(matrix:ReleaseCoverageMatrix,
  format:ReleaseCoverageFormat):string {
  const headers=['area','state','required','humanPasses','missingRequired',
    'failures','stale','blockers','verificationGaps','humanPercent'] as const;
  const rows=matrix.areas.map(item=>[
    item.area,item.state,item.required,item.requiredHumanPasses,item.missingRequired,
    item.humanFailures+item.humanBlocked,item.staleRecords,item.blockingConcerns,
    item.verificationConcerns,item.selfReportedPercent,
  ]);
  let output:string;
  if(format==='json')output=JSON.stringify({schema:'scarp-studio-release-coverage/1',
    independentVerification:false,generation:matrix.generation,warning:matrix.warning,
    columns:headers,rows},null,2);
  else if(format==='csv')output=[headers.map(csv).join(','),...rows.map(row=>row.map(csv).join(','))].join('\n');
  else if(format==='markdown')output=[
    '## Scarp Studio human release coverage','',md(matrix.warning),'',
    '| '+headers.map(md).join(' | ')+' |','| '+headers.map(()=>'---').join(' | ')+' |',
    ...rows.map(row=>'| '+row.map(md).join(' | ')+' |'),
  ].join('\n');
  else output=['Scarp Studio human evidence coverage',safe(matrix.warning),
    ...rows.map(row=>headers.map((column,index)=>column+'='+safe(row[index])).join(' · '))].join('\n');
  if(output.length>MAX_RELEASE_COVERAGE_REPORT_UNITS)
    throw new Error('Release coverage export exceeds the maximum bounded size.');
  return output;
}
export function releaseCoverageSummary(matrix:ReleaseCoverageMatrix):string {
  return `${matrix.requiredHumanPasses}/${matrix.requiredTotal} required checks have human-reported passes; `+
    `${matrix.missingRequired} have no current human pass and ${matrix.failures} were reported failed or blocked. `+
    'Independent CI verification remains required.';
}
