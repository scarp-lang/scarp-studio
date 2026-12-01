import {useMemo,useState} from 'react';
import {calculateReleaseCoverageMatrix,releaseCoverageSummary,exportReleaseCoverageMatrix,
  type ReleaseCoverageFormat} from '../model/workspaceArchitectureReleaseCoverage';
import {exportReleaseEvidenceTransfer,importReleaseEvidenceTransfer,releaseTransferSummary}
  from '../model/workspaceArchitectureReleaseEvidenceTransfer';
import type {WorkspaceArchitecture} from '../model/workspaceArchitecture';
import {reviewWorkspaceArchitecture} from '../model/workspaceArchitectureReview';
import {projectArchitectureTriage,type TriageLedger} from '../model/workspaceArchitectureTriage';
import {analyzeWorkspaceImpact} from '../model/workspaceImpact';
import {buildArchitectureVerificationPlan} from '../model/workspaceArchitectureVerificationPlan';
import {projectManualVerification,type ManualVerificationLedger} from '../model/workspaceArchitectureManualVerification';
import {buildWorkspaceArchitectureCanvas} from '../model/workspaceArchitectureGraphCanvas';
import {
  MAX_RELEASE_EVIDENCE_ENVIRONMENT,MAX_RELEASE_EVIDENCE_NOTE,
  projectReleaseEvidence,recordReleaseEvidence,removeReleaseEvidence,
  releaseEvidenceSummaryText,type ReleaseEvidenceOutcome,type ReleaseEvidenceStore,
  type ReleaseEvidenceRow,type ReleaseCheckArea,
} from '../model/workspaceArchitectureReleaseEvidence';
import {
  filterReleaseReviewIssues,reviewArchitectureRelease,releaseReviewSummary,
  type ReleaseReviewSeverity,type ReleaseReviewArea,type ReleaseReviewSource,
} from '../model/workspaceArchitectureReleaseReview';
import {
  exportArchitectureReleaseReview,releaseReportSummary,RELEASE_REPORT_FORMATS,
  RELEASE_REPORT_SECTIONS,type ReleaseReportFormat,type ReleaseReportSection,
} from '../model/workspaceArchitectureReleaseReport';

/**
 * Release qualification is a manual checklist, not an automatic release gate.
 * Even a fully checked page never certifies CI or a native Windows build.
 * All evidence remains session-only and is invalidated by source generation.
 */
export interface WorkspaceArchitectureReleaseReviewProps {
  readonly architecture:WorkspaceArchitecture;
  readonly stale:boolean;
  readonly triageLedger:TriageLedger;
  readonly manualLedger:ManualVerificationLedger;
  readonly evidenceStore:ReleaseEvidenceStore;
  readonly onEvidenceStoreChange:(next:ReleaseEvidenceStore)=>void;
}
const PAGE_SIZE=12;
const SEVERITIES:readonly ReleaseReviewSeverity[]=['blocking','verification-required','review'];
const SOURCES:readonly ReleaseReviewSource[]=['release-evidence','architecture','triage',
  'verification-plan','human-verification','graph','graph-comparison'];
const AREAS:readonly ReleaseReviewArea[]=['frontend','compiler','workspace','desktop',
  'packaging','security','architecture','governance','dependencies','observability'];
const CHECK_AREAS:readonly ReleaseCheckArea[]=['frontend','compiler','workspace','desktop','packaging','security'];
function pageIndex(index:number,total:number):number {
  return Math.min(Math.max(0,index),Math.max(0,Math.ceil(total/PAGE_SIZE)-1));
}
function visibilityText(row:ReleaseEvidenceRow):string {
  if(row.visibility==='missing')return 'Not recorded';
  if(row.visibility==='stale')return 'Stale human record';
  return 'Human-reported '+(row.record?.outcome??'unknown');
}
function timestamp(value:number):string {
  try{return new Date(value).toLocaleString();}catch{return 'Invalid time';}
}
function ReleaseCheckEditor({row,store,generation,stale,onChange,onClose}: {
  readonly row:ReleaseEvidenceRow;
  readonly store:ReleaseEvidenceStore;
  readonly generation:string;
  readonly stale:boolean;
  readonly onChange:(next:ReleaseEvidenceStore)=>void;
  readonly onClose:()=>void;
}) {
  // Capture the exact generation when the editor opens. If source changes,
  // silently reusing the text to record a new generation would be misleading.
  const [startGeneration]=useState(generation);
  const [observedOutcome,setObservedOutcome]=useState<ReleaseEvidenceOutcome>(row.record?.outcome??'blocked');
  const [environment,setEnvironment]=useState(row.record?.environment??'');
  const [note,setNote]=useState(row.record?.note??'');
  const [error,setError]=useState('');
  const fresh=!stale&&startGeneration===generation;
  function save():void {
    setError('');
    if(!fresh){setError('Source observations changed. Reopen this checklist item before saving.');return;}
    const result=recordReleaseEvidence(store,{checkId:row.check.id,outcome:observedOutcome,
      generation:startGeneration,expectedRevision:store.revision,
      environment,note,at:Date.now()});
    if(!result.ok){setError(result.error);return;}
    onChange(result.value);onClose();
  }
  function clear():void {
    setError('');
    if(!fresh){setError('The check changed. Reopen this form before removing evidence.');return;}
    const result=removeReleaseEvidence(store,row.check.id,store.revision,Date.now());
    if(!result.ok){setError(result.error);return;}
    onChange(result.value);onClose();
  }
  return <section className="insights-notes" aria-label="Human release evidence editor">
    <strong>{row.check.title}</strong>
    <p>{row.check.instructions}</p>
    <p><strong>Expected proof:</strong> {row.check.expectedProof}</p>
    <p>This form records an observation made outside Studio. It does not execute or verify a test.</p>
    <label>Actual observed status
      <select aria-label="Human release verification outcome" value={observedOutcome}
        onChange={event=>setObservedOutcome(event.target.value as ReleaseEvidenceOutcome)}>
        <option value="blocked">Blocked or unable to verify</option>
        <option value="failed">Failed after running the test</option>
        <option value="passed">Passed after running the test</option>
      </select>
    </label>
    <label>Evidence and exact observed result (required)
      <textarea aria-label="Release evidence note" rows={5} maxLength={MAX_RELEASE_EVIDENCE_NOTE}
        value={note} onChange={event=>setNote(event.target.value)}
        placeholder="Describe the exact command, commit, test output and limitations" />
    </label>
    <label>Environment or compiler version
      <input type="text" aria-label="Release evidence environment" value={environment}
        maxLength={MAX_RELEASE_EVIDENCE_ENVIRONMENT}
        onChange={event=>setEnvironment(event.target.value)}
        placeholder="Windows 11, compiler version, test runner" />
    </label>
    <div className="insights-filter">
      <button type="button" disabled={!fresh||!note.trim()} onClick={save}>Record observed result</button>
      {row.record&&<button type="button" disabled={!fresh} onClick={clear}>Remove evidence</button>}
      <button type="button" onClick={onClose}>Cancel</button>
    </div>
    {error&&<p role="alert">{error}</p>}
  </section>;
}

export function WorkspaceArchitectureReleaseReviewPanel({
  architecture,stale,triageLedger,manualLedger,evidenceStore,onEvidenceStoreChange,
}:WorkspaceArchitectureReleaseReviewProps) {
  const [view,setView]=useState<'issues'|'checklist'|'coverage'|'audit'|'export'>('issues');
  const [severity,setSeverity]=useState<ReleaseReviewSeverity|'all'>('all');
  const [area,setArea]=useState<ReleaseReviewArea|'all'>('all');
  const [source,setSource]=useState<ReleaseReviewSource|'all'>('all');
  const [query,setQuery]=useState('');
  const [checkArea,setCheckArea]=useState<ReleaseCheckArea|'all'>('all');
  const [checkStatus,setCheckStatus]=useState<'all'|'current'|'stale'|'missing'>('all');
  const [page,setPage]=useState(0);
  const [selectedCheck,setSelectedCheck]=useState<string|null>(null);
  const [format,setFormat]=useState<ReleaseReportFormat>('markdown');
  const [coverageFormat,setCoverageFormat]=useState<ReleaseCoverageFormat>('markdown');
  const [sections,setSections]=useState<readonly ReleaseReportSection[]>(RELEASE_REPORT_SECTIONS);
  const [includeDetails,setIncludeDetails]=useState(true);
  const [transferText,setTransferText]=useState('');
  const [transferMessage,setTransferMessage]=useState('');
  const [showTransfer,setShowTransfer]=useState(false);
  const [maxRows,setMaxRows]=useState(180);
  const architectureReview=useMemo(()=>reviewWorkspaceArchitecture(architecture),[architecture]);
  const triage=useMemo(()=>projectArchitectureTriage(triageLedger,architectureReview),
    [triageLedger,architectureReview]);
  const graph=useMemo(()=>buildWorkspaceArchitectureCanvas(architecture,{level:'modules',mode:'combined'}),
    [architecture]);
  const rootId=architecture.modules[0]?.id??architecture.symbols.find(item=>item.kind==='function')?.id??null;
  const impact=useMemo(()=>rootId?analyzeWorkspaceImpact(architecture,rootId,{edgeMode:'combined',direction:'both',maxDepth:4}):null,
    [architecture,rootId]);
  const plan=useMemo(()=>impact?buildArchitectureVerificationPlan(architecture,impact,architectureReview):null,
    [architecture,impact,architectureReview]);
  const manual=useMemo(()=>plan?projectManualVerification(manualLedger,plan):null,[manualLedger,plan]);
  const releaseEvidence=useMemo(()=>projectReleaseEvidence(evidenceStore,architecture.generation),
    [evidenceStore,architecture.generation]);
  const review=useMemo(()=>reviewArchitectureRelease({architecture,review:architectureReview,
    triage,verificationPlan:plan,manualVerification:manual,canvas:graph,
    graphComparison:null,releaseEvidence}),
    [architecture,architectureReview,triage,plan,manual,graph,releaseEvidence]);
  const coverage=useMemo(()=>calculateReleaseCoverageMatrix(releaseEvidence,review),
    [releaseEvidence,review]);
  const coverageText=useMemo(()=>exportReleaseCoverageMatrix(coverage,coverageFormat),
    [coverage,coverageFormat]);
  const issues=useMemo(()=>filterReleaseReviewIssues(review,{severity,area,source,query}),
    [review,severity,area,source,query]);
  const checklist=useMemo(()=>releaseEvidence.rows.filter(row=>
    (checkArea==='all'||row.check.area===checkArea)&&
    (checkStatus==='all'||row.visibility===checkStatus)),[releaseEvidence,checkArea,checkStatus]);
  const report=useMemo(()=>exportArchitectureReleaseReview(review,releaseEvidence,{format,sections,maxRows,includeDetails}),
    [review,releaseEvidence,format,sections,maxRows,includeDetails]);
  const transfer=useMemo(()=>exportReleaseEvidenceTransfer(evidenceStore,architecture.generation,Date.now()),
    [evidenceStore,architecture.generation]);
  const results=view==='checklist'?checklist.length:issues.length;
  const safePage=pageIndex(page,results);
  const pageStart=safePage*PAGE_SIZE;
  const edited=releaseEvidence.rows.find(row=>row.check.id===selectedCheck)??null;
  const canEdit=!stale&&review.evidenceFresh;
  function switchView(next:typeof view):void {
    setView(next);setSelectedCheck(null);setPage(0);
  }
  function toggleSection(section:ReleaseReportSection,enabled:boolean):void {
    const next=enabled?[...sections,section]:sections.filter(item=>item!==section);
    setSections(next.length?next:['summary']);
  }
  function importHumanEvidence():void {
    setTransferMessage('');
    if(!canEdit){setTransferMessage('Source observations are stale; importing is disabled.');return;}
    const result=importReleaseEvidenceTransfer(evidenceStore,transferText,evidenceStore.revision,Date.now());
    if(!result.ok){setTransferMessage(result.error);return;}
    onEvidenceStoreChange(result.value.store);
    setTransferMessage(releaseTransferSummary(result.value));
    setTransferText('');
  }
  return <div className="references-content workspace-architecture-release-review">
    <p className="insights-disclaimer">
      Read-only pre-release risk review with a separate human-entered evidence ledger.
      This does not run CI, the Scarp compiler, or native Windows builds. No publication is authorized here.
    </p>
    <p role="status">{releaseReviewSummary(review)}</p>
    <p role="status">{releaseEvidenceSummaryText(releaseEvidence)}</p>
    <div className="insights-metrics" aria-label="Release preflight totals">
      <div><strong>{review.blocked}</strong><span>Blocking</span></div>
      <div><strong>{review.verificationRequired}</strong><span>Verification gaps</span></div>
      <div><strong>{releaseEvidence.missingRequired}</strong><span>Missing required</span></div>
      <div><strong>{releaseEvidence.stale}</strong><span>Stale human records</span></div>
    </div>
    {stale&&<p role="alert">Editor changes are newer than this architecture capture. Evidence entry is disabled until refreshed.</p>}
    {!review.evidenceFresh&&<p role="alert">Observed generations differ. Rebuild each review before recording evidence.</p>}
    <div className="tool-directory-shortcuts" role="tablist" aria-label="Architecture release review views">
      {(['issues','checklist','coverage','audit','export'] as const).map(value=><button type="button"
        role="tab" key={value} aria-selected={view===value} onClick={()=>switchView(value)}>
        {value==='issues'?'Review concerns':value==='checklist'?'Release checks':value==='coverage'?'Coverage matrix':value==='audit'?'Human evidence history':'Export report'}
      </button>)}
    </div>
    {view==='issues'&&<>
      <div className="insights-filter">
        <input type="search" aria-label="Search release concerns" maxLength={160} value={query}
          placeholder="Search observed concerns" onChange={event=>{setQuery(event.target.value);setPage(0);}} />
        <select aria-label="Release concern severity" value={severity}
          onChange={event=>{setSeverity(event.target.value as typeof severity);setPage(0);}}>
          <option value="all">All severities</option>
          {SEVERITIES.map(value=><option key={value} value={value}>{value}</option>)}
        </select>
        <select aria-label="Release concern area" value={area}
          onChange={event=>{setArea(event.target.value as typeof area);setPage(0);}}>
          <option value="all">All areas</option>
          {AREAS.map(value=><option key={value} value={value}>{value}</option>)}
        </select>
        <select aria-label="Release concern source" value={source}
          onChange={event=>{setSource(event.target.value as typeof source);setPage(0);}}>
          <option value="all">All evidence types</option>
          {SOURCES.map(value=><option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <p role="status">{issues.length} concerns matching filters. Page {safePage+1} of {Math.max(1,Math.ceil(issues.length/PAGE_SIZE))}.</p>
      <div className="references-list">
        {issues.slice(pageStart,pageStart+PAGE_SIZE).map(issue=><div className="references-row" key={issue.id}>
          <div className="references-title"><strong>{issue.title}</strong><span>{issue.severity} · {issue.area}</span></div>
          <p>{issue.explanation}</p>
          <small>Source: {issue.source} · What to do: {issue.nextAction}</small>
          {!!issue.relatedIds.length&&<small>Related observed IDs: {issue.relatedIds.join(' · ')}</small>}
        </div>)}
        {!issues.length&&<p className="sidebar-note">No concerns match these filters. This does not establish release readiness.</p>}
      </div>
    </>}
    {view==='checklist'&&<>
      <p>Required checks are distinct from suggested architecture tests. A pass here is an explicit human claim, not a verified CI status.</p>
      <div className="insights-filter">
        <select aria-label="Filter release check area" value={checkArea}
          onChange={event=>{setCheckArea(event.target.value as typeof checkArea);setPage(0);}}>
          <option value="all">All check areas</option>
          {CHECK_AREAS.map(value=><option key={value} value={value}>{value}</option>)}
        </select>
        <select aria-label="Filter release check evidence" value={checkStatus}
          onChange={event=>{setCheckStatus(event.target.value as typeof checkStatus);setPage(0);}}>
          <option value="all">All statuses</option>
          <option value="current">Current human evidence</option>
          <option value="stale">Stale human evidence</option>
          <option value="missing">Not recorded</option>
        </select>
      </div>
      <div className="references-list">
        {checklist.slice(pageStart,pageStart+PAGE_SIZE).map(row=><div className="references-row" key={row.check.id}>
          <div className="references-title"><strong>{row.check.title}</strong>
            <span>{row.check.area} · {row.check.priority} · {visibilityText(row)}</span></div>
          <p>{row.check.instructions}</p>
          <small>Expected evidence: {row.check.expectedProof}</small>
          {row.record&&<small>Last human entry: {timestamp(row.record.lastRecordedAt)} · {row.record.environment}</small>}
          <button type="button" disabled={!canEdit} onClick={()=>setSelectedCheck(row.check.id)}>
            {row.record?'Review or update result':'Record result'}
          </button>
          {edited?.check.id===row.check.id&&<ReleaseCheckEditor key={row.check.id+'-'+releaseEvidence.generation}
            row={row} store={evidenceStore} generation={releaseEvidence.generation} stale={!canEdit}
            onChange={onEvidenceStoreChange} onClose={()=>setSelectedCheck(null)} />}
        </div>)}
      </div>
    </>}
    {(view==='issues'||view==='checklist')&&results>PAGE_SIZE&&<div className="insights-filter">
      <button type="button" disabled={safePage===0} onClick={()=>setPage(safePage-1)}>Previous page</button>
      <span>Page {safePage+1}/{Math.ceil(results/PAGE_SIZE)}</span>
      <button type="button" disabled={safePage+1>=Math.ceil(results/PAGE_SIZE)} onClick={()=>setPage(safePage+1)}>Next page</button>
    </div>}
    {view==='coverage'&&<>
      <p role="status">{releaseCoverageSummary(coverage)}</p>
      <p className="insights-disclaimer">Coverage is calculated from current human-entered results, not from GitHub CI or native build logs.</p>
      <div className="references-list">
        {coverage.areas.map(item=><div className="references-row" key={item.area}>
          <div className="references-title"><strong>{item.area}</strong><span>{item.state}</span></div>
          <p>{item.requiredHumanPasses}/{item.required} required checks have human-reported passes ({item.selfReportedPercent}%).</p>
          <small>{item.missingRequired} without a current human pass · {item.humanFailures} failed ·
            {item.humanBlocked} blocked · {item.staleRecords} stale · {item.verificationConcerns} evidence gaps</small>
          {!!item.issueIds.length&&<small>Related concerns: {item.issueIds.slice(0,6).join(' · ')}</small>}
        </div>)}
      </div>
      <label>Coverage report format
        <select aria-label="Release coverage export format" value={coverageFormat}
          onChange={event=>setCoverageFormat(event.target.value as ReleaseCoverageFormat)}>
          {(['markdown','json','csv','text'] as const).map(value=><option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <textarea readOnly rows={13} aria-label="Release area coverage export" value={coverageText}/>
      <p>{coverage.warning}</p>
    </>}
    {view==='audit'&&<>
      <p role="status">{evidenceStore.events.length} retained human entry events. History remains in this session only.</p>
      <button type="button" aria-expanded={showTransfer} onClick={()=>setShowTransfer(value=>!value)}>
        {showTransfer?'Hide evidence portability':'Import or export human evidence'}
      </button>
      {showTransfer&&<section className="insights-notes" aria-label="Human release evidence portability">
        <strong>Portable human evidence — never verified CI results</strong>
        <p>These records may include test output and environment details you entered. Review privacy before sharing.
          Imported checks are always marked unverified, including when source generation matches.</p>
        <p>Export the text below and save it only where you trust the recipient.</p>
        <textarea aria-label="Export human release evidence" readOnly rows={7}
          value={transfer.ok?transfer.value:transfer.error} />
        <label>Import human evidence JSON
          <textarea aria-label="Paste human release evidence" rows={7} maxLength={128*1024}
            placeholder="Paste a Scarp Studio human evidence transfer document"
            value={transferText} onChange={event=>setTransferText(event.target.value)} />
        </label>
        <button type="button" disabled={!canEdit||!transferText.trim()} onClick={importHumanEvidence}>
          Import as unverified human records
        </button>
        {transferMessage&&<p role="status">{transferMessage}</p>}
      </section>}
      <div className="references-list">
        {[...evidenceStore.events].reverse().slice(0,80).map(event=><div className="references-row" key={event.sequence}>
          <strong>{event.kind} · {event.checkId}</strong>
          <small>{timestamp(event.at)} · {event.outcome??'removed'} · generation {event.generation}</small>
        </div>)}
        {!evidenceStore.events.length&&<p className="sidebar-note">No human-recorded release checks yet.</p>}
      </div>
    </>}
    {view==='export'&&<>
      <div className="insights-filter">
        <select aria-label="Release review report format" value={format}
          onChange={event=>setFormat(event.target.value as ReleaseReportFormat)}>
          {RELEASE_REPORT_FORMATS.map(value=><option key={value} value={value}>{value}</option>)}
        </select>
        <label>Maximum report rows
          <input type="number" min={1} max={512} value={maxRows}
            onChange={event=>setMaxRows(Number(event.target.value))} />
        </label>
        <label><input type="checkbox" checked={includeDetails} onChange={event=>setIncludeDetails(event.target.checked)} />Detailed explanations and notes</label>
      </div>
      <fieldset className="insights-notes"><legend>Include sections</legend>
        {RELEASE_REPORT_SECTIONS.map(section=><label key={section}>
          <input type="checkbox" checked={sections.includes(section)}
            onChange={event=>toggleSection(section,event.target.checked)} />{section}
        </label>)}
      </fieldset>
      <p role="status">{releaseReportSummary(report)}</p>
      <p>Suggested filename: <code>{report.filename}</code></p>
      <textarea readOnly rows={20} aria-label="Human release review export" value={report.text} />
      {!!report.warnings.length&&<ul>{report.warnings.map(warning=><li key={warning}>{warning}</li>)}</ul>}
    </>}
    <div className="insights-notes"><strong>Release decision boundary</strong>
      <p>Studio has independently verified <strong>zero</strong> checks in this view. Before publication, inspect actual
        GitHub Actions results, test the native Windows build and validate release artifacts at the exact target commit.
        Human-entered results must be compared with authoritative logs.</p>
      <ul>{review.limitations.map(item=><li key={item}>{item}</li>)}</ul>
    </div>
  </div>;
}
