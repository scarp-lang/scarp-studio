import {
  MAX_WATCHLIST_ITEMS,MAX_WATCHLIST_NOTE,MAX_WATCHLIST_LABEL,MAX_WATCHLIST_EVENTS,
  MAX_WATCHLIST_UNITS,type WatchlistStore,type WatchlistRecord,type WatchPriority,
  type WatchlistResult,
} from './workspaceArchitectureWatchlist';

/**
 * Portable watched-node decisions. Import is untrusted: imported signatures
 * must be explicitly reconfirmed by a human against the active graph. No
 * transferred item can appear "current" without the new review action.
 */
export const WATCHLIST_TRANSFER_SCHEMA='scarp-studio-architecture-watchlist-transfer/1';
export const MAX_WATCHLIST_TRANSFER_UNITS=80*1024;
export interface WatchlistTransferEntry {
  readonly nodeId:string;
  readonly kind:'module'|'symbol';
  readonly label:string;
  readonly priority:WatchPriority;
  readonly note:string;
  readonly sourceGeneration:string;
  readonly structuralSignature:string;
  readonly capturedAt:number;
}
export interface WatchlistTransferDocument {
  readonly schema:typeof WATCHLIST_TRANSFER_SCHEMA;
  readonly exportedAt:number;
  readonly sourceGeneration:string;
  readonly compilerVerified:false;
  readonly entries:readonly WatchlistTransferEntry[];
}
export interface WatchlistImportResult {
  readonly store:WatchlistStore;
  readonly imported:number;
  readonly preservedExisting:number;
  readonly sourceGeneration:string;
  readonly warning:string;
}
const forbidden=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const failure=(error:string):WatchlistResult<never>=>Object.freeze({ok:false,error});
function record(value:unknown):value is Record<string,unknown> {
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function safeNumber(value:unknown):value is number {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
}
function safeText(value:unknown,limit:number):value is string {
  if(typeof value!=='string'||value.length>limit||forbidden.test(value))return false;
  for(let i=0;i<value.length;i++){
    const code=value.charCodeAt(i);
    if(code>=0xd800&&code<=0xdbff){const next=value.charCodeAt(++i);
      if(!(next>=0xdc00&&next<=0xdfff))return false;
    }else if(code>=0xdc00&&code<=0xdfff)return false;
  }
  return true;
}
function validate(value:unknown):WatchlistResult<WatchlistTransferDocument>{
  if(!record(value)||value.schema!==WATCHLIST_TRANSFER_SCHEMA||value.compilerVerified!==false)
    return failure('Unsupported watchlist export or compiler-verification claim.');
  if(!safeNumber(value.exportedAt)||!safeText(value.sourceGeneration,256)||!value.sourceGeneration.trim())
    return failure('Invalid export generation or timestamp.');
  if(!Array.isArray(value.entries)||value.entries.length>MAX_WATCHLIST_ITEMS)
    return failure('Too many imported watchlist targets.');
  const used=new Set<string>();
  for(const raw of value.entries as unknown[]){
    if(!record(raw)||!safeText(raw.nodeId,4096)||!raw.nodeId||used.has(raw.nodeId))
      return failure('Duplicate or malformed watch target identifier.');
    used.add(raw.nodeId);
    if(raw.kind!=='module'&&raw.kind!=='symbol')return failure('Invalid observed node kind.');
    if(!safeText(raw.label,MAX_WATCHLIST_LABEL)||!raw.label.trim()||
       !safeText(raw.note,MAX_WATCHLIST_NOTE)||!raw.note.trim())
      return failure('Invalid imported label or human review note.');
    if(!['urgent','important','normal'].includes(raw.priority as string))
      return failure('Imported priority is unsupported.');
    if(!safeText(raw.sourceGeneration,256)||!raw.sourceGeneration.trim()||
      !safeText(raw.structuralSignature,80)||
      !/^\d+:[a-f0-9]{8}$/.test(raw.structuralSignature))
      return failure('Imported signature or source generation is malformed.');
    if(!safeNumber(raw.capturedAt))return failure('Imported review timestamp is invalid.');
  }
  return Object.freeze({ok:true,value:value as unknown as WatchlistTransferDocument});
}
export function exportWatchlistTransfer(store:WatchlistStore,
  sourceGeneration:string,at:number):WatchlistResult<string> {
  if(!safeText(sourceGeneration,256)||!sourceGeneration.trim()||!safeNumber(at))
    return failure('Valid source generation and timestamp are required.');
  const entries=store.entries.map(item=>({nodeId:item.nodeId,kind:item.kind,label:item.label,
    priority:item.priority,note:item.note,sourceGeneration:item.observedGeneration,
    structuralSignature:item.evidenceSignature,capturedAt:item.lastConfirmedAt}));
  const document={schema:WATCHLIST_TRANSFER_SCHEMA,exportedAt:at,sourceGeneration,
    compilerVerified:false,entries};
  const checked=validate(document);
  if(!checked.ok)return checked;
  const output=JSON.stringify(checked.value,null,2);
  return output.length<=MAX_WATCHLIST_TRANSFER_UNITS?
    Object.freeze({ok:true,value:output}):failure('Watchlist transfer exceeds the size limit.');
}
/** Import as unverified even if source generation and signature appear to match. */
export function importWatchlistTransfer(store:WatchlistStore,text:string,
  expectedRevision:number,at:number):WatchlistResult<WatchlistImportResult> {
  if(!safeNumber(expectedRevision)||store.revision!==expectedRevision)
    return failure('The watchlist changed before import. Refresh the current session.');
  if(!safeNumber(at)||store.revision>=Number.MAX_SAFE_INTEGER||
    store.nextSequence>=Number.MAX_SAFE_INTEGER-MAX_WATCHLIST_ITEMS)
    return failure('Invalid import timestamp or exhausted session revision capacity.');
  if(typeof text!=='string'||text.length>MAX_WATCHLIST_TRANSFER_UNITS)
    return failure('Watchlist transfer exceeds the supported size.');
  let parsed:unknown;
  try{parsed=JSON.parse(text);}catch{return failure('Watchlist transfer JSON is malformed.');}
  const checked=validate(parsed);
  if(!checked.ok)return checked;
  let preservedExisting=0;
  const imported:WatchlistRecord[]=[];
  for(const item of checked.value.entries){
    const previous=store.entries.find(entry=>entry.nodeId===item.nodeId);
    if(previous?.origin!=='imported'&&previous){preservedExisting++;continue;}
    const record:WatchlistRecord=Object.freeze({
      nodeId:item.nodeId,kind:item.kind,label:item.label,
      priority:item.priority,note:item.note,observedGeneration:item.sourceGeneration,
      evidenceSignature:item.structuralSignature,firstRecordedAt:item.capturedAt,
      lastConfirmedAt:item.capturedAt,revision:(previous?.revision??0)+1,
      origin:'imported',
    });
    imported.push(record);
  }
  const byId=new Map(store.entries.map(item=>[item.nodeId,item]));
  for(const item of imported)byId.set(item.nodeId,item);
  const entries=[...byId.values()].sort((a,b)=>a.nodeId.localeCompare(b.nodeId));
  if(entries.length>MAX_WATCHLIST_ITEMS)
    return failure('Import would exceed the bounded watched node capacity.');
  const events=[...store.events,...imported.map((item,index)=>Object.freeze({
    sequence:store.nextSequence+index,kind:'imported' as const,
    nodeId:item.nodeId,generation:item.observedGeneration,at,
  }))].slice(-MAX_WATCHLIST_EVENTS);
  if(JSON.stringify({entries,events}).length>MAX_WATCHLIST_UNITS)
    return failure('Import would exceed the in-memory audit limit.');
  if(!imported.length)return Object.freeze({ok:true,value:Object.freeze({store,
    imported:0,preservedExisting,sourceGeneration:checked.value.sourceGeneration,
    warning:'No external watches were imported. Existing local reviews were retained.',
  })});
  const changed:WatchlistStore=Object.freeze({
    revision:store.revision+1,nextSequence:store.nextSequence+imported.length,
    entries:Object.freeze(entries),events:Object.freeze(events),
  });
  return Object.freeze({ok:true,value:Object.freeze({store:changed,
    imported:imported.length,preservedExisting,sourceGeneration:checked.value.sourceGeneration,
    warning:'All imported watchlist observations require an explicit new human confirmation.',
  })});
}
export function watchlistTransferSummary(result:WatchlistImportResult):string {
  return `${result.imported} imported watches marked unverified · ${result.preservedExisting} existing watches preserved. `+
    result.warning;
}
