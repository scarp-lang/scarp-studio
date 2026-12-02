import {
  MAX_RELEASE_EVIDENCE_ENVIRONMENT,MAX_RELEASE_EVIDENCE_NOTE,MAX_RELEASE_EVIDENCE_EVENTS,
  MAX_RELEASE_EVIDENCE_UNITS,RELEASE_CHECKS,type ReleaseEvidenceRecord,type ReleaseEvidenceStore,
  type ReleaseEvidenceResult,type ReleaseEvidenceOutcome,
} from './workspaceArchitectureReleaseEvidence';

/**
 * Human evidence portability. Imported records are ALWAYS unverified even
 * if their generation matches the open workspace: no imported pass can
 * silently clear the release checklist. Re-recording requires explicit action.
 */
export const RELEASE_EVIDENCE_TRANSFER_SCHEMA='scarp-studio-human-release-evidence-transfer/1';
export const MAX_RELEASE_EVIDENCE_TRANSFER_UNITS=128*1024;
export const MAX_RELEASE_EVIDENCE_TRANSFER_RECORDS=RELEASE_CHECKS.length;
export interface ReleaseTransferResult {
  readonly store:ReleaseEvidenceStore;
  readonly imported:number;
  readonly preservedLocal:number;
  readonly importedGeneration:string;
  readonly warning:string;
}
interface TransferRecord {
  readonly checkId:string;
  readonly outcome:ReleaseEvidenceOutcome;
  readonly generation:string;
  readonly note:string;
  readonly environment:string;
  readonly recordedAt:number;
}
interface TransferDocument {
  readonly schema:string;
  readonly exportedAt:number;
  readonly generation:string;
  readonly independentVerification:false;
  readonly records:readonly TransferRecord[];
}
const control=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const allowedIds=new Set(RELEASE_CHECKS.map(item=>item.id));
const failure=(error:string):ReleaseEvidenceResult<never>=>Object.freeze({ok:false,error});
function wellFormed(value:unknown,max:number):value is string {
  if(typeof value!=='string'||value.length>max||control.test(value))return false;
  for(let i=0;i<value.length;i++){
    const n=value.charCodeAt(i);
    if(n>=0xd800&&n<=0xdbff){const next=value.charCodeAt(++i);
      if(!(next>=0xdc00&&next<=0xdfff))return false;
    }else if(n>=0xdc00&&n<=0xdfff)return false;
  }
  return true;
}
function nonnegative(value:unknown):value is number {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
}
function plainRecord(value:unknown):value is Record<string,unknown> {
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}
function supportedOutcome(value:unknown):value is ReleaseEvidenceOutcome {
  return value==='passed'||value==='failed'||value==='blocked';
}
function checkedDocument(raw:unknown):ReleaseEvidenceResult<TransferDocument> {
  if(!plainRecord(raw)||raw.schema!==RELEASE_EVIDENCE_TRANSFER_SCHEMA||
     raw.independentVerification!==false)
    return failure('Unsupported human evidence transfer schema or trust declaration.');
  if(!nonnegative(raw.exportedAt)||!wellFormed(raw.generation,256)||!raw.generation.trim())
    return failure('Invalid transfer source generation or export timestamp.');
  if(!Array.isArray(raw.records)||raw.records.length>MAX_RELEASE_EVIDENCE_TRANSFER_RECORDS)
    return failure('Transfer contains an unsupported number of check records.');
  const seen=new Set<string>();
  for(const candidate of raw.records as unknown[]){
    if(!plainRecord(candidate)||!allowedIds.has(String(candidate.checkId)))
      return failure('Transfer references a nonexistent release checklist item.');
    if(!wellFormed(candidate.checkId,128)||seen.has(candidate.checkId))
      return failure('Duplicate or malformed release verification check ID.');
    seen.add(candidate.checkId);
    if(!supportedOutcome(candidate.outcome)||
      !wellFormed(candidate.generation,256)||!candidate.generation.trim()||
      !wellFormed(candidate.note,MAX_RELEASE_EVIDENCE_NOTE)||!candidate.note.trim()||
      !wellFormed(candidate.environment,MAX_RELEASE_EVIDENCE_ENVIRONMENT)||
      !nonnegative(candidate.recordedAt))
      return failure('A transferred human observation has invalid status, notes or timestamp.');
  }
  return Object.freeze({ok:true,value:raw as unknown as TransferDocument});
}
export function exportReleaseEvidenceTransfer(
  store:ReleaseEvidenceStore,generation:string,at:number,
):ReleaseEvidenceResult<string> {
  if(!wellFormed(generation,256)||!generation.trim()||!nonnegative(at))
    return failure('Source generation and export time must be valid.');
  if(store.records.length>MAX_RELEASE_EVIDENCE_TRANSFER_RECORDS)
    return failure('Evidence ledger exceeds the bounded export record count.');
  const records:TransferRecord[]=store.records.map(record=>({
    checkId:record.checkId,outcome:record.outcome,generation:record.generation,
    note:record.note,environment:record.environment,recordedAt:record.lastRecordedAt,
  }));
  const checked=checkedDocument({schema:RELEASE_EVIDENCE_TRANSFER_SCHEMA,
    exportedAt:at,generation,independentVerification:false,records});
  if(!checked.ok)return checked;
  const text=JSON.stringify(checked.value,null,2);
  if(text.length>MAX_RELEASE_EVIDENCE_TRANSFER_UNITS)
    return failure('The export exceeds the bounded human evidence transfer size.');
  return Object.freeze({ok:true,value:text});
}
/** Validate every imported entry before changing the in-memory ledger. */
export function importReleaseEvidenceTransfer(
  store:ReleaseEvidenceStore,text:string,expectedRevision:number,at:number,
):ReleaseEvidenceResult<ReleaseTransferResult> {
  if(!nonnegative(expectedRevision)||store.revision!==expectedRevision)
    return failure('The evidence store changed before importing. Review the current session.');
  if(!nonnegative(at)||store.nextSequence>=Number.MAX_SAFE_INTEGER-RELEASE_CHECKS.length||
    store.revision>=Number.MAX_SAFE_INTEGER)return failure('Invalid import event time or revision.');
  if(typeof text!=='string'||text.length>MAX_RELEASE_EVIDENCE_TRANSFER_UNITS)
    return failure('Human evidence transfer is too large.');
  let parsed:unknown;
  try{parsed=JSON.parse(text);}catch{return failure('Human evidence transfer is not valid JSON.');}
  const checked=checkedDocument(parsed);
  if(!checked.ok)return checked;
  const imported:ReleaseEvidenceRecord[]=[];
  let preservedLocal=0;
  for(const entry of checked.value.records){
    const previous=store.records.find(record=>record.checkId===entry.checkId);
    // Preserve a current locally-entered observation over an external record.
    // The external transfer has no trusted signature or CI provenance.
    if(previous?.origin==='human-entered'){
      preservedLocal++;continue;
    }
    imported.push(Object.freeze({checkId:entry.checkId,outcome:entry.outcome,
      generation:entry.generation,environment:entry.environment,
      note:entry.note,firstRecordedAt:entry.recordedAt,
      lastRecordedAt:entry.recordedAt,revision:(previous?.revision??0)+1,
      origin:'imported-human-record',
    }));
  }
  const byId=new Map(store.records.map(record=>[record.checkId,record]));
  for(const record of imported)byId.set(record.checkId,record);
  const events=[...store.events,...imported.map((record,index)=>Object.freeze({
    sequence:store.nextSequence+index,kind:'imported' as const,
    checkId:record.checkId,outcome:record.outcome,generation:record.generation,at,
  }))].slice(-MAX_RELEASE_EVIDENCE_EVENTS);
  const records=[...byId.values()].sort((a,b)=>a.checkId.localeCompare(b.checkId));
  if(JSON.stringify({records,events}).length>MAX_RELEASE_EVIDENCE_UNITS)
    return failure('The imported evidence would exceed session memory limits.');
  if(!imported.length)return Object.freeze({ok:true,value:Object.freeze({
    store,imported:0,preservedLocal,importedGeneration:checked.value.generation,
    warning:'No new external records imported. Existing locally entered evidence was preserved.',
  })});
  const changed:ReleaseEvidenceStore=Object.freeze({
    revision:store.revision+1,nextSequence:store.nextSequence+imported.length,
    records:Object.freeze(records),events:Object.freeze(events),
  });
  return Object.freeze({ok:true,value:Object.freeze({
    store:changed,imported:imported.length,preservedLocal,
    importedGeneration:checked.value.generation,
    warning:'Imported results remain unverified regardless of source generation. Review and independently rerun checks before release.',
  })});
}
export function releaseTransferSummary(result:ReleaseTransferResult):string {
  return `${result.imported} imported human records marked unverified · `+
    `${result.preservedLocal} local records preserved. ${result.warning}`;
}
