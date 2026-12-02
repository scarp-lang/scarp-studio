/**
 * Human-entered release checklist evidence for Scarp Studio desktop builds.
 * These entries do not run tests, poll CI, or certify release readiness.
 * They are invalidated when the source architecture generation changes.
 */
export const RELEASE_EVIDENCE_SCHEMA = 'scarp-studio-release-evidence/1';
export const MAX_RELEASE_EVIDENCE_NOTE = 600;
export const MAX_RELEASE_EVIDENCE_ENVIRONMENT = 180;
export const MAX_RELEASE_EVIDENCE_EVENTS = 256;
export const MAX_RELEASE_EVIDENCE_UNITS = 128 * 1024;

export type ReleaseCheckArea = 'frontend'|'compiler'|'workspace'|'desktop'|'packaging'|'security';
export type ReleaseCheckPriority = 'required'|'recommended';
export type ReleaseEvidenceOutcome = 'passed'|'failed'|'blocked';
export type ReleaseEvidenceVisibility = 'current'|'stale'|'missing';
export interface ReleaseCheck {
  readonly id: string;
  readonly area: ReleaseCheckArea;
  readonly priority: ReleaseCheckPriority;
  readonly title: string;
  readonly instructions: string;
  readonly expectedProof: string;
}
export const RELEASE_CHECKS: readonly ReleaseCheck[] = Object.freeze([
  {id:'frontend-typecheck',area:'frontend',priority:'required',title:'Frontend strict type-check',
    instructions:'Run the current frontend TypeScript type-check without skipping warnings.',
    expectedProof:'Exact checked commit and passing type-check output.'},
  {id:'frontend-unit',area:'frontend',priority:'required',title:'Frontend unit and integration tests',
    instructions:'Run the whole frontend test suite and inspect failures rather than silently excluding them.',
    expectedProof:'Test command, number of passed and failed cases, matching source revision.'},
  {id:'frontend-production-build',area:'frontend',priority:'required',title:'Production frontend bundle',
    instructions:'Build the production frontend and inspect bundle errors and asset references.',
    expectedProof:'Successful production build against the exact target commit.'},
  {id:'browser-workflow',area:'frontend',priority:'required',title:'Browser interaction smoke checks',
    instructions:'Exercise editor commands, panels, navigation and keyboard workflows in a real browser.',
    expectedProof:'Browser run details and any screenshots or failure IDs.'},
  {id:'compiler-discovery',area:'compiler',priority:'required',title:'Compiler path autodetection',
    instructions:'Verify that installed Scarp compiler locations are discovered without manual file entry.',
    expectedProof:'Compiler version, detected location and validated platform.'},
  {id:'compiler-execution',area:'compiler',priority:'required',title:'Compiler execution and diagnostics',
    instructions:'Run both input and non-input Scarp programs and verify stdout, stderr and exit codes.',
    expectedProof:'Compiler version, representative programs, actual output and exit status.'},
  {id:'compiler-input',area:'compiler',priority:'required',title:'Interactive and redirected input',
    instructions:'Verify console input and redirected stdin in the Windows desktop runtime.',
    expectedProof:'Terminal mode and a reproducible I/O program result.'},
  {id:'workspace-nested-folders',area:'workspace',priority:'required',title:'Nested Explorer folders',
    instructions:'Open a workspace containing nested folders and multiple .srp files; edit, save, and reopen them.',
    expectedProof:'Nested folder tree, actual file edits and saved disk content.'},
  {id:'workspace-autosave',area:'workspace',priority:'required',title:'Autosave and disk reconciliation',
    instructions:'Edit source, autosave and reload; separately test external disk changes and conflict handling.',
    expectedProof:'Editor buffer, saved file contents and conflict-handling outcome.'},
  {id:'workspace-switch',area:'workspace',priority:'recommended',title:'Workspace switching and state isolation',
    instructions:'Switch projects and confirm that session-only review state and paths do not leak into the next workspace.',
    expectedProof:'Observed state before and after switching workspace roots.'},
  {id:'tauri-windows-build',area:'desktop',priority:'required',title:'Native Windows Tauri build',
    instructions:'Build the Windows desktop application and verify startup on the target OS.',
    expectedProof:'Native build logs, binary hash and launch smoke result.'},
  {id:'tauri-runtime',area:'desktop',priority:'required',title:'Native file dialogs and permissions',
    instructions:'Exercise source open/save dialogs, cancellation, permission failures and error messages.',
    expectedProof:'Tested Windows build and observed error handling.'},
  {id:'packaging-artifacts',area:'packaging',priority:'required',title:'Release artifacts and provenance',
    instructions:'Verify package names, versions, checksums, platform compatibility and download paths.',
    expectedProof:'Artifact names, SHA-256 checksums, manifest and release-link evidence.'},
  {id:'packaging-upgrade',area:'packaging',priority:'recommended',title:'Previous-version upgrade',
    instructions:'Install or run the previous build and test upgrading without unexpected data loss.',
    expectedProof:'Upgrade route, settings preservation and version verification.'},
  {id:'security-paths',area:'security',priority:'required',title:'Workspace path and input boundaries',
    instructions:'Test path traversal, symlink boundaries, unsafe filenames and native command argument construction.',
    expectedProof:'Negative security cases and exact behavior for denied paths.'},
  {id:'security-export',area:'security',priority:'recommended',title:'Privacy and report export',
    instructions:'Inspect exported reports for native-path disclosure, malformed JSON and spreadsheet formula injection.',
    expectedProof:'Export samples and verified handling of crafted source labels.'},
]);

export interface ReleaseEvidenceRecord {
  readonly checkId: string;
  readonly outcome: ReleaseEvidenceOutcome;
  readonly generation: string;
  readonly environment: string;
  readonly note: string;
  readonly firstRecordedAt: number;
  readonly lastRecordedAt: number;
  readonly revision: number;
  readonly origin: 'human-entered'|'imported-human-record';
}
export interface ReleaseEvidenceEvent {
  readonly sequence: number;
  readonly kind: 'recorded'|'retested'|'removed'|'imported';
  readonly checkId: string;
  readonly outcome: ReleaseEvidenceOutcome|null;
  readonly generation: string;
  readonly at: number;
}
export interface ReleaseEvidenceStore {
  readonly revision: number;
  readonly nextSequence: number;
  readonly records: readonly ReleaseEvidenceRecord[];
  readonly events: readonly ReleaseEvidenceEvent[];
}
export interface ReleaseEvidenceRow {
  readonly check: ReleaseCheck;
  readonly record: ReleaseEvidenceRecord|null;
  readonly visibility: ReleaseEvidenceVisibility;
}
export interface ReleaseEvidenceSummary {
  readonly generation: string;
  readonly rows: readonly ReleaseEvidenceRow[];
  readonly currentPass: number;
  readonly currentFail: number;
  readonly currentBlock: number;
  readonly stale: number;
  readonly missingRequired: number;
  readonly missingRecommended: number;
  readonly pending: number;
  readonly requiredCurrentPass: number;
  readonly allRequiredSelfReported: boolean;
}
export interface ReleaseEvidenceCommand {
  readonly checkId: string;
  readonly outcome: ReleaseEvidenceOutcome;
  readonly generation: string;
  readonly expectedRevision: number;
  readonly environment: string;
  readonly note: string;
  readonly at: number;
}
export type ReleaseEvidenceResult<T> = {readonly ok:true;readonly value:T}|
  {readonly ok:false;readonly error:string};
export const EMPTY_RELEASE_EVIDENCE_STORE: ReleaseEvidenceStore = Object.freeze({
  revision:0,nextSequence:1,records:Object.freeze([]),events:Object.freeze([]),
});

const fail=(error:string):ReleaseEvidenceResult<never>=>Object.freeze({ok:false,error});
const forbidden=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
function safeText(value:unknown,max:number,multiline=false):value is string {
  if(typeof value!=='string'||value.length>max||forbidden.test(value)||
     (!multiline&&/[\r\n]/.test(value)))return false;
  for(let i=0;i<value.length;i++){
    const unit=value.charCodeAt(i);
    if(unit>=0xd800&&unit<=0xdbff){
      const next=value.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))return false;
    }else if(unit>=0xdc00&&unit<=0xdfff)return false;
  }
  return true;
}
function timestamp(value:number):boolean {return Number.isSafeInteger(value)&&value>=0;}
function outcome(value:unknown):value is ReleaseEvidenceOutcome {
  return value==='passed'||value==='failed'||value==='blocked';
}

export function recordReleaseEvidence(
  store:ReleaseEvidenceStore,command:ReleaseEvidenceCommand,
):ReleaseEvidenceResult<ReleaseEvidenceStore> {
  if(!timestamp(command.expectedRevision)||store.revision!==command.expectedRevision)
    return fail('The release evidence store changed. Review the current session first.');
  if(!RELEASE_CHECKS.some(check=>check.id===command.checkId))return fail('Unknown release verification item.');
  if(!outcome(command.outcome))return fail('Choose a supported observed result.');
  if(!safeText(command.generation,256)||!command.generation.trim())
    return fail('The observed source generation is required.');
  if(!safeText(command.note,MAX_RELEASE_EVIDENCE_NOTE,true)||!command.note.trim()||
     !safeText(command.environment,MAX_RELEASE_EVIDENCE_ENVIRONMENT,true))
    return fail('Provide a valid observed result and an optional platform description.');
  if(!timestamp(command.at))return fail('The verification timestamp is invalid.');
  if(store.revision>=Number.MAX_SAFE_INTEGER||store.nextSequence>=Number.MAX_SAFE_INTEGER)
    return fail('The session evidence revision limit was reached.');
  const previous=store.records.find(item=>item.checkId===command.checkId);
  const at=Math.max(previous?.lastRecordedAt??0,command.at);
  const record:ReleaseEvidenceRecord=Object.freeze({
    checkId:command.checkId,outcome:command.outcome,generation:command.generation,
    environment:command.environment.trim(),note:command.note.trim(),
    firstRecordedAt:previous?.firstRecordedAt??at,lastRecordedAt:at,
    revision:(previous?.revision??0)+1,origin:'human-entered',
  });
  const records=previous?store.records.map(item=>item.checkId===command.checkId?record:item):
    [...store.records,record];
  const events=[...store.events,Object.freeze({
    sequence:store.nextSequence,kind:(previous?'retested':'recorded') as 'retested'|'recorded',
    checkId:command.checkId,outcome:command.outcome,generation:command.generation,at,
  })].slice(-MAX_RELEASE_EVIDENCE_EVENTS);
  if(JSON.stringify({records,events}).length>MAX_RELEASE_EVIDENCE_UNITS)
    return fail('The evidence audit log reached its bounded session memory limit.');
  return Object.freeze({ok:true,value:Object.freeze({
    revision:store.revision+1,nextSequence:store.nextSequence+1,
    records:Object.freeze(records),events:Object.freeze(events),
  })});
}
export function removeReleaseEvidence(
  store:ReleaseEvidenceStore,checkId:string,expectedRevision:number,at:number,
):ReleaseEvidenceResult<ReleaseEvidenceStore> {
  if(!timestamp(expectedRevision)||store.revision!==expectedRevision)
    return fail('The session evidence ledger changed before removal.');
  if(!timestamp(at))return fail('Invalid release evidence removal time.');
  if(store.revision>=Number.MAX_SAFE_INTEGER||store.nextSequence>=Number.MAX_SAFE_INTEGER)
    return fail('The session evidence revision limit was reached.');
  const old=store.records.find(item=>item.checkId===checkId);
  if(!old)return fail('The selected evidence record was not found.');
  const event=Object.freeze({
    sequence:store.nextSequence,kind:'removed' as const,checkId,outcome:null,
    generation:old.generation,at:Math.max(old.lastRecordedAt,at),
  });
  return Object.freeze({ok:true,value:Object.freeze({
    revision:store.revision+1,nextSequence:store.nextSequence+1,
    records:Object.freeze(store.records.filter(item=>item.checkId!==checkId)),
    events:Object.freeze([...store.events,event].slice(-MAX_RELEASE_EVIDENCE_EVENTS)),
  })});
}

/** No implicit passes, even when the source looks structurally complete. */
export function projectReleaseEvidence(
  store:ReleaseEvidenceStore,generation:string,
):ReleaseEvidenceSummary {
  const rows=RELEASE_CHECKS.map(check=>{
    const record=store.records.find(item=>item.checkId===check.id)??null;
    return Object.freeze({check,record,visibility:!record?'missing' as const:
      record.generation===generation&&record.origin==='human-entered'?'current' as const:'stale' as const});
  });
  const current=rows.filter(row=>row.visibility==='current');
  const counts=(status:ReleaseEvidenceOutcome)=>current.filter(row=>row.record?.outcome===status).length;
  const required=rows.filter(row=>row.check.priority==='required');
  const missingRequired=required.filter(row=>row.visibility!=='current').length;
  const missingRecommended=rows.filter(row=>row.check.priority==='recommended'&&row.visibility!=='current').length;
  const requiredCurrentPass=required.filter(row=>row.visibility==='current'&&row.record?.outcome==='passed').length;
  const currentFail=counts('failed'),currentBlock=counts('blocked');
  return Object.freeze({
    generation,rows:Object.freeze(rows),currentPass:counts('passed'),currentFail,currentBlock,
    stale:rows.filter(row=>row.visibility==='stale').length,
    missingRequired,missingRecommended,
    pending:rows.filter(row=>row.visibility!=='current'||row.record?.outcome!=='passed').length,
    requiredCurrentPass,
    allRequiredSelfReported:requiredCurrentPass===required.length&&currentFail===0&&currentBlock===0,
  });
}
export function releaseEvidenceSummaryText(summary:ReleaseEvidenceSummary):string {
  return `${summary.currentPass} manually recorded passes, ${summary.currentFail} failures, `+
    `${summary.currentBlock} blocked, ${summary.missingRequired} missing/stale required checks, `+
    `${summary.stale} stale records. CI and compiler results have NOT been independently verified by Studio.`;
}
