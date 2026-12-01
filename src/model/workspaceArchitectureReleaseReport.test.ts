import {describe,it,expect} from 'vitest';
import {EMPTY_RELEASE_EVIDENCE_STORE,recordReleaseEvidence,projectReleaseEvidence,
  type ReleaseEvidenceStore} from './workspaceArchitectureReleaseEvidence';
import {exportArchitectureReleaseReview,releaseReportFilename,
  releaseReviewIssueDescription,releaseReportSummary,MAX_RELEASE_REPORT_UNITS,
  RELEASE_REPORT_FORMATS,RELEASE_REPORT_SECTIONS} from './workspaceArchitectureReleaseReport';
import type {ReleaseReview,ReleaseReviewIssue} from './workspaceArchitectureReleaseReview';

const generation='g1';
function evidence(store=EMPTY_RELEASE_EVIDENCE_STORE){return projectReleaseEvidence(store,generation);}
function issue(index:number,changes:Partial<ReleaseReviewIssue>={}):ReleaseReviewIssue {
  return {id:'test-'+index,severity:index%2===0?'blocking':'review',area:'frontend',
    source:'release-evidence',title:'Test '+index,explanation:'Observed behavior '+index,
    nextAction:'Run the relevant check.',relatedIds:['check-'+index],generation,...changes};
}
function review(issues:readonly ReleaseReviewIssue[]=[issue(1)]):ReleaseReview {
  return {generation,issues,totalCandidates:issues.length,omitted:0,
    blocked:issues.filter(item=>item.severity==='blocking').length,
    verificationRequired:0,needsReview:issues.filter(item=>item.severity==='review').length,
    missingRequired:10,currentHumanPasses:0,independentChecksConfirmed:0,evidenceFresh:true,
    completeWithinEditorBounds:true,verdict:'needs-independent-verification',
    coveredAreas:['frontend'],limitations:['Not independently tested or released.']};
}
function recorded(note:string):ReleaseEvidenceStore {
  const result=recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{
    checkId:'frontend-unit',outcome:'passed',generation,expectedRevision:0,
    note,environment:'Windows',at:1,
  });
  if(!result.ok)throw new Error(result.error);
  return result.value;
}

describe('architecture release report supports four valid document formats',()=>{
  for(const format of RELEASE_REPORT_FORMATS){
    it('exports '+format+' with nonempty actionable content',()=>{
      const result=exportArchitectureReleaseReview(review(),evidence(),{format});
      expect(result.text.length).toBeGreaterThan(30);
      expect(result.filename).toBe(releaseReportFilename(format));
      expect(result.omittedRows).toBe(0);
      expect(result.warnings.join(' ')).toContain('not independently verified');
    });
  }
  it('keeps JSON parseable with structured evidence provenance',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{format:'json'});
    const parsed=JSON.parse(result.text) as {
      schema:string;independentVerification:boolean;sections:Record<string,unknown[]>};
    expect(parsed.schema).toBe('scarp-studio-release-review/1');
    expect(parsed.independentVerification).toBe(false);
    expect((parsed.sections.issues??[]).length).toBe(1);
    expect((parsed.sections.checks??[]).length).toBeGreaterThan(10);
  });
  it('includes human-reported verification provenance in JSON rows',()=>{
    const parsed=JSON.parse(exportArchitectureReleaseReview(review(),evidence(recorded('actual test')),{
      format:'json',sections:['checks'],maxRows:80,
    }).text) as {sections:{checks:{status:string;id:string}[]}};
    expect(parsed.sections.checks.find(item=>item.id==='frontend-unit')?.status).toBe('human-reported-passed');
  });
  it('uses headers and readable sections in Markdown',()=>{
    const text=exportArchitectureReleaseReview(review(),evidence(),{format:'markdown'}).text;
    expect(text).toContain('## summary');
    expect(text).toContain('## issues');
    expect(text).toContain('| id |');
  });
  it('uses CSV rows with an explicit source section',()=>{
    const text=exportArchitectureReleaseReview(review(),evidence(),{format:'csv'}).text;
    expect(text.split('\n')[0]).toContain('section');
    expect(text).toContain('issues');
  });
  it('uses plain text markers in text format',()=>{
    const text=exportArchitectureReleaseReview(review(),evidence(),{format:'text'}).text;
    expect(text).toContain('[SUMMARY]');
    expect(text).toContain('[ISSUES]');
  });
});

describe('release report escaping and privacy',()=>{
  it('neutralizes spreadsheet formula injection from a human note',()=>{
    const text=exportArchitectureReleaseReview(review(),evidence(recorded('=SUM(1+1)')),{format:'csv'}).text;
    expect(text).not.toContain(',=SUM(1+1)');
    expect(text).toContain("'=SUM(1+1)");
  });
  it('escapes quotes and commas in CSV issue titles',()=>{
    const title='Problem, "build"';
    const text=exportArchitectureReleaseReview(review([issue(1,{title})]),evidence(),{format:'csv'}).text;
    expect(text).toContain('"Problem, ""build"""');
  });
  it('escapes pipes inside Markdown cells',()=>{
    const text=exportArchitectureReleaseReview(review([issue(1,{title:'unsafe|label'})]),evidence(),{
      format:'markdown',sections:['issues'],
    }).text;
    expect(text).toContain('unsafe\\|label');
  });
  it('escapes HTML brackets in Markdown cells',()=>{
    const text=exportArchitectureReleaseReview(review([issue(1,{title:'<script>alert</script>'})]),evidence(),{
      format:'markdown',sections:['issues'],
    }).text;
    expect(text).not.toContain('<script>');
    expect(text).toContain('&lt;script&gt;');
  });
  it('removes bidirectional controls from report output',()=>{
    const text=exportArchitectureReleaseReview(review([issue(1,{title:'safe\u202Eevil'})]),evidence(),{
      format:'text',sections:['issues'],
    }).text;
    expect(text).not.toContain('\u202E');
  });
  it('limits oversized source-supplied report cells',()=>{
    const text=exportArchitectureReleaseReview(review([issue(1,{explanation:'q'.repeat(20000)})]),evidence(),{
      format:'markdown',sections:['issues'],
    }).text;
    expect(text.length).toBeLessThan(5000);
  });
  it('does not fabricate a native file path in default reports',()=>{
    const text=exportArchitectureReleaseReview(review(),evidence(),{format:'text'}).text;
    expect(text).not.toContain('C:\\');
  });
});

describe('release report bounds and section configuration',()=>{
  it('restricts a selected export to its requested sections',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{format:'json',sections:['issues']});
    const parsed=JSON.parse(result.text) as {sections:{summary:unknown[];issues:unknown[]}};
    expect(parsed.sections.summary).toEqual([]);
    expect(parsed.sections.issues).toHaveLength(1);
  });
  it('provides a nonempty safe default if the selection is empty',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{format:'text',sections:[]});
    expect(result.text).toContain('[SUMMARY]');
  });
  it('clamps row selection to a bounded positive value',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{format:'json',maxRows:0});
    expect(result.rows).toBe(1);
    expect(result.truncated).toBe(true);
  });
  it('keeps JSON valid under a restrictive row budget',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{format:'json',maxRows:3});
    expect(Boolean(JSON.parse(result.text))).toBe(true);
    expect(result.rows).toBe(3);
    expect(result.omittedRows).toBeGreaterThan(0);
  });
  it('preserves an exact omitted-record count',()=>{
    const full=exportArchitectureReleaseReview(review(),evidence(),{format:'json',maxRows:500});
    const small=exportArchitectureReleaseReview(review(),evidence(),{format:'json',maxRows:4});
    expect(small.rows+small.omittedRows).toBe(full.rows);
  });
  it('never exceeds the bounded unit budget for a large issue set',()=>{
    const issues=Array.from({length:400},(_,i)=>issue(i,{explanation:'R'.repeat(2000)}));
    const result=exportArchitectureReleaseReview(review(issues),evidence(),{format:'json',maxRows:512});
    expect(result.text.length<=MAX_RELEASE_REPORT_UNITS).toBe(true);
    expect(Boolean(JSON.parse(result.text))).toBe(true);
    expect(result.truncated).toBe(true);
  });
  it('supports detail omission without dropping issue identity',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{
      format:'json',sections:['issues'],includeDetails:false,
    });
    expect(result.text).toContain('test-1');
    expect(result.text).not.toContain('Observed behavior');
  });
  it('has the four known sections with unique names',()=>{
    expect(new Set(RELEASE_REPORT_SECTIONS).size).toBe(4);
  });
  it('summarizes export completeness without claiming CI readiness',()=>{
    const result=exportArchitectureReleaseReview(review(),evidence(),{format:'text'});
    expect(releaseReportSummary(result)).toContain('not independent');
  });
  it('renders a readable issue description',()=>{
    expect(releaseReviewIssueDescription(issue(2))).toContain('Blocking');
  });
});
