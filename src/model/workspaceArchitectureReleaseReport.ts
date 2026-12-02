import type { ReleaseReview, ReleaseReviewIssue, ReleaseReviewSeverity } from './workspaceArchitectureReleaseReview';
import type { ReleaseEvidenceSummary, ReleaseEvidenceRow } from './workspaceArchitectureReleaseEvidence';

/** Portable report of session-only, human-entered release evidence. */
export const MAX_RELEASE_REPORT_UNITS=256*1024;
export const MAX_RELEASE_REPORT_ROWS=512;
export const MAX_RELEASE_REPORT_CELL=900;
export type ReleaseReportFormat='text'|'markdown'|'csv'|'json';
export type ReleaseReportSection='summary'|'issues'|'checks'|'limitations';
export interface ReleaseReportOptions {
  readonly format:ReleaseReportFormat;
  readonly sections:readonly ReleaseReportSection[];
  readonly maxRows:number;
  readonly includeDetails:boolean;
}
export interface ReleaseReportResult {
  readonly text:string;
  readonly format:ReleaseReportFormat;
  readonly rows:number;
  readonly omittedRows:number;
  readonly truncated:boolean;
  readonly warnings:readonly string[];
  readonly filename:string;
}
export const RELEASE_REPORT_FORMATS:readonly ReleaseReportFormat[]=['text','markdown','csv','json'];
export const RELEASE_REPORT_SECTIONS:readonly ReleaseReportSection[]=['summary','issues','checks','limitations'];
export const DEFAULT_RELEASE_REPORT_OPTIONS:ReleaseReportOptions=Object.freeze({
  format:'markdown',sections:RELEASE_REPORT_SECTIONS,maxRows:180,includeDetails:true,
});
type Row={readonly section:ReleaseReportSection;readonly fields:Readonly<Record<string,string|number|boolean>>};
const forbidden=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
function safe(input:unknown,limit=MAX_RELEASE_REPORT_CELL):string {
  const text=String(input??'').replace(forbidden,' ').replace(/\r?\n/g,' ').trim();
  if(text.length<=limit)return text;
  const at=limit-1;
  return text.slice(0,at-(/[\ud800-\udbff]/.test(text[at-1]??'')?1:0))+'…';
}
function htmlEscape(input:unknown):string {
  return safe(input).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/\|/g,'\\|');
}
function csvCell(value:unknown):string {
  let text=safe(value);
  if(/^[\s\uFEFF]*[=+@-]/u.test(text))text="'"+text;
  if(/[",\r\n]/.test(text))return '"'+text.replace(/"/g,'""')+'"';
  return text;
}
function textCell(value:unknown):string {return safe(value).replace(/\|/g,'¦');}
function columns(rows:readonly Row[]):readonly string[] {
  return Object.freeze([...new Set(rows.flatMap(item=>Object.keys(item.fields)))]);
}
function rowData(row:Row):Record<string,string> {
  return Object.fromEntries(Object.entries(row.fields).map(([name,value])=>[name,safe(value)]));
}
function candidateRows(review:ReleaseReview,evidence:ReleaseEvidenceSummary,detail:boolean):readonly Row[] {
  const records:Row[]=[
    {section:'summary',fields:{metric:'verdict',value:review.verdict}},
    {section:'summary',fields:{metric:'source_generation',value:review.generation}},
    {section:'summary',fields:{metric:'blockers',value:review.blocked}},
    {section:'summary',fields:{metric:'verification_required',value:review.verificationRequired}},
    {section:'summary',fields:{metric:'review_items',value:review.needsReview}},
    {section:'summary',fields:{metric:'required_checks_without_current_results',value:review.missingRequired}},
    {section:'summary',fields:{metric:'independent_checks_verified_by_studio',value:0}},
    {section:'summary',fields:{metric:'human_reported_current_passes',value:review.currentHumanPasses}},
    {section:'summary',fields:{metric:'architecture_complete_within_bounds',value:review.completeWithinEditorBounds}},
    {section:'summary',fields:{metric:'all_evidence_same_generation',value:review.evidenceFresh}},
  ];
  for(const issue of review.issues)records.push({section:'issues',fields:{
    id:issue.id,severity:issue.severity,area:issue.area,source:issue.source,
    title:issue.title,...(detail?{explanation:issue.explanation,nextAction:issue.nextAction}:{}),
    related:issue.relatedIds.join('; '),
  }});
  for(const row of evidence.rows)records.push({section:'checks',fields:{
    id:row.check.id,area:row.check.area,priority:row.check.priority,
    title:row.check.title,status:status(row),source:'human-entered or missing',
    ...(detail?{expectedProof:row.check.expectedProof,note:row.record?.note??''}:{}),
  }});
  for(const line of review.limitations)records.push({section:'limitations',fields:{
    limitation:line,
  }});
  return records;
}
function status(row:ReleaseEvidenceRow):string {
  if(row.visibility==='missing')return 'not-recorded';
  if(row.visibility==='stale')return 'stale-human-record';
  return 'human-reported-'+(row.record?.outcome??'unknown');
}
function normalize(input:Partial<ReleaseReportOptions>):ReleaseReportOptions {
  const format=RELEASE_REPORT_FORMATS.includes(input.format as ReleaseReportFormat)?input.format!:DEFAULT_RELEASE_REPORT_OPTIONS.format;
  const requested=input.sections??DEFAULT_RELEASE_REPORT_OPTIONS.sections;
  const sections=[...new Set(requested.filter(section=>RELEASE_REPORT_SECTIONS.includes(section)))];
  const max=input.maxRows??DEFAULT_RELEASE_REPORT_OPTIONS.maxRows;
  return Object.freeze({format,sections:Object.freeze(sections.length?sections:['summary' as ReleaseReportSection]),
    maxRows:Number.isSafeInteger(max)?Math.min(MAX_RELEASE_REPORT_ROWS,Math.max(1,max)):
      DEFAULT_RELEASE_REPORT_OPTIONS.maxRows,
    includeDetails:input.includeDetails??DEFAULT_RELEASE_REPORT_OPTIONS.includeDetails,
  });
}
function csv(rows:readonly Row[]):string {
  if(!rows.length)return '';
  const names=columns(rows);
  const header=['section',...names].map(csvCell).join(',');
  return [header,...rows.map(row=>[row.section,...names.map(name=>row.fields[name]??'')].map(csvCell).join(','))].join('\n');
}
function text(rows:readonly Row[]):string {
  const lines:string[]=[];
  let last:ReleaseReportSection|null=null;
  for(const row of rows){
    if(last!==row.section){if(last)lines.push('');lines.push('['+row.section.toUpperCase()+']');last=row.section;}
    lines.push(Object.entries(row.fields).map(([name,value])=>name+'='+textCell(value)).join(' · '));
  }
  return lines.join('\n');
}
function markdown(rows:readonly Row[]):string {
  const output:string[]=[];
  for(const section of RELEASE_REPORT_SECTIONS){
    const group=rows.filter(item=>item.section===section);
    if(!group.length)continue;
    const names=columns(group);
    output.push('## '+section,'','| '+names.map(htmlEscape).join(' | ')+' |',
      '| '+names.map(()=>'---').join(' | ')+' |');
    for(const row of group)output.push('| '+names.map(name=>htmlEscape(row.fields[name]??'')).join(' | ')+' |');
    output.push('');
  }
  return output.join('\n').trimEnd();
}
function json(rows:readonly Row[]):string {
  const groups:Record<string,Record<string,string>[]>={};
  for(const section of RELEASE_REPORT_SECTIONS)groups[section]=[];
  for(const row of rows)groups[row.section]!.push(rowData(row));
  return JSON.stringify({schema:'scarp-studio-release-review/1',independentVerification:false,
    disclaimer:'Human-entered records are not CI confirmation.',sections:groups},null,2);
}
/**
 * A report must remain syntactically valid after size limiting. Do not cut
 * structured CSV/JSON/Markdown in the middle of a record. Instead, repeatedly
 * omit complete trailing rows until the serialized document fits.
 */
export function exportArchitectureReleaseReview(
  review:ReleaseReview,evidence:ReleaseEvidenceSummary,
  optionsInput:Partial<ReleaseReportOptions>={},
):ReleaseReportResult {
  const options=normalize(optionsInput);
  const sections=new Set(options.sections);
  const all=candidateRows(review,evidence,options.includeDetails).filter(item=>sections.has(item.section));
  let selected=all.slice(0,options.maxRows);
  const render=(rows:readonly Row[])=>options.format==='csv'?csv(rows):options.format==='json'?json(rows):
    options.format==='markdown'?markdown(rows):text(rows);
  let output=render(selected);
  while(selected.length&&output.length>MAX_RELEASE_REPORT_UNITS){
    selected=selected.slice(0,-1);
    output=render(selected);
  }
  // The empty JSON envelope also has a bounded, fixed size.
  const omittedRows=all.length-selected.length;
  const warnings:string[]=[];
  if(omittedRows)warnings.push(`${omittedRows} complete rows omitted by output limits.`);
  if(!review.evidenceFresh)warnings.push('Evidence generation mismatch.');
  if(!review.completeWithinEditorBounds)warnings.push('Source observations are incomplete.');
  warnings.push('Report is derived from bounded observations and human-entered results; CI not independently verified.');
  return Object.freeze({
    text:output,format:options.format,rows:selected.length,omittedRows,truncated:omittedRows>0,
    warnings:Object.freeze(warnings),filename:releaseReportFilename(options.format),
  });
}
export function releaseReportFilename(format:ReleaseReportFormat):string {
  const extension=format==='markdown'?'md':format==='text'?'txt':format;
  return 'scarp-studio-release-review.'+extension;
}
export function releaseReportSummary(result:ReleaseReportResult):string {
  return `${result.rows} exported records${result.truncated?', '+result.omittedRows+' omitted':''}. `+
    'This report is not independent evidence that a release passed its CI or native checks.';
}
export function releaseReviewSeverityLabel(severity:ReleaseReviewSeverity):string {
  return severity==='blocking'?'Blocking':severity==='verification-required'?'Verification required':'Review';
}
export function releaseReviewIssueDescription(issue:ReleaseReviewIssue):string {
  return `${releaseReviewSeverityLabel(issue.severity)}: ${issue.title}. ${issue.nextAction}`;
}
