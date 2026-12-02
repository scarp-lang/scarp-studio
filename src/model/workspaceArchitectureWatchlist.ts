import type {WorkspaceArchitecture} from './workspaceArchitecture';

/**
 * A bounded, session-only source change watchlist. Source references point to
 * already-observed architecture nodes. This neither reads project files nor
 * treats lexical calls as compiler-confirmed dependencies.
 */
export const MAX_WATCHLIST_ITEMS=64;
export const MAX_WATCHLIST_EVENTS=256;
export const MAX_WATCHLIST_NOTE=320;
export const MAX_WATCHLIST_LABEL=180;
export const MAX_WATCHLIST_UNITS=128*1024;
export const WATCHLIST_SCHEMA='scarp-studio-architecture-watchlist/1';
export type WatchPriority='urgent'|'important'|'normal';
export type WatchKind='module'|'symbol';
export type WatchState='current'|'changed'|'generation-stale'|'missing'|'unverified'|'imported-unverified';
export interface WatchlistBaseline {
  readonly label:string;
  readonly risk:'low'|'medium'|'high'|'critical'|null;
  readonly incoming:readonly string[];
  readonly outgoing:readonly string[];
  readonly cycles:readonly string[];
  readonly truncated:boolean;
}
/** Stable source-independent graph evidence; no native source paths are retained. */
export function watchlistNodeBaseline(
  architecture:WorkspaceArchitecture,nodeId:string,
):WatchlistBaseline|null {
  const found=architecture.modules.find(item=>item.id===nodeId);
  const symbol=architecture.symbols.find(item=>item.id===nodeId);
  if(!found&&!symbol)return null;
  const moduleLevel=Boolean(found);
  const incoming=[...architecture.importEdges.filter(edge=>moduleLevel&&edge.toModuleId===nodeId)
    .map(edge=>'import:'+edge.id),
    ...architecture.callEdges.filter(edge=>moduleLevel?edge.toModuleId===nodeId:
      edge.toSymbolId===nodeId).map(edge=>'call:'+edge.id)];
  const outgoing=[...architecture.importEdges.filter(edge=>moduleLevel&&edge.fromModuleId===nodeId)
    .map(edge=>'import:'+edge.id),
    ...architecture.callEdges.filter(edge=>moduleLevel?edge.fromModuleId===nodeId:
      edge.fromSymbolId===nodeId).map(edge=>'call:'+edge.id)];
  const cycles=architecture.cycles.filter(cycle=>cycle.memberIds.includes(nodeId))
    .map(cycle=>cycle.id);
  return Object.freeze({
    label:(found?.listedName??found?.name??symbol?.name??nodeId).slice(0,MAX_WATCHLIST_LABEL),
    risk:architecture.hotspots.find(item=>item.id===nodeId)?.risk??null,
    incoming:Object.freeze([...new Set(incoming)].sort(compare).slice(0,256)),
    outgoing:Object.freeze([...new Set(outgoing)].sort(compare).slice(0,256)),
    cycles:Object.freeze([...new Set(cycles)].sort(compare).slice(0,64)),
    truncated:incoming.length>256||outgoing.length>256||cycles.length>64,
  });
}
export interface WatchlistRecord {
  readonly nodeId:string;
  readonly kind:WatchKind;
  readonly label:string;
  readonly priority:WatchPriority;
  readonly note:string;
  readonly observedGeneration:string;
  readonly evidenceSignature:string;
  readonly firstRecordedAt:number;
  readonly lastConfirmedAt:number;
  readonly revision:number;
  readonly origin?:'created-in-session'|'imported';
  readonly baseline?:WatchlistBaseline;
}
export interface WatchlistEvent {
  readonly sequence:number;
  readonly kind:'added'|'reconfirmed'|'updated'|'removed'|'imported';
  readonly nodeId:string;
  readonly generation:string;
  readonly at:number;
}
export interface WatchlistStore {
  readonly revision:number;
  readonly nextSequence:number;
  readonly entries:readonly WatchlistRecord[];
  readonly events:readonly WatchlistEvent[];
}
export interface WatchObservation {
  readonly record:WatchlistRecord;
  readonly state:WatchState;
  readonly currentSignature:string|null;
  readonly observedName:string|null;
  readonly observedRisk:'low'|'medium'|'high'|'critical'|null;
  readonly incoming:number;
  readonly outgoing:number;
  readonly cyclic:boolean;
  readonly relatedNodes:readonly string[];
  readonly needsReview:boolean;
}
export interface WatchlistProjection {
  readonly generation:string;
  readonly complete:boolean;
  readonly observations:readonly WatchObservation[];
  readonly current:number;
  readonly changed:number;
  readonly generationStale:number;
  readonly missing:number;
  readonly unverified:number;
  readonly urgent:number;
  readonly requiringReview:number;
}
export interface WatchlistCommand {
  readonly expectedRevision:number;
  readonly generation:string;
  readonly nodeId:string;
  readonly expectedSignature:string;
  readonly priority:WatchPriority;
  readonly note:string;
  readonly at:number;
}
export type WatchlistResult<T>={readonly ok:true;readonly value:T}|{readonly ok:false;readonly error:string};
export const EMPTY_ARCHITECTURE_WATCHLIST:WatchlistStore=Object.freeze({
  revision:0,nextSequence:1,entries:Object.freeze([]),events:Object.freeze([]),
});
const forbidden=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
function fail(error:string):WatchlistResult<never>{return Object.freeze({ok:false,error});}
function safeText(value:unknown,max:number):value is string {
  if(typeof value!=='string'||value.length>max||forbidden.test(value))return false;
  for(let i=0;i<value.length;i++){
    const code=value.charCodeAt(i);
    if(code>=0xd800&&code<=0xdbff){const following=value.charCodeAt(++i);
      if(!(following>=0xdc00&&following<=0xdfff))return false;
    }else if(code>=0xdc00&&code<=0xdfff)return false;
  }
  return true;
}
function safeNumber(value:number):boolean{return Number.isSafeInteger(value)&&value>=0;}
function compare(a:string,b:string):number{return a<b?-1:a>b?1:0;}
function currentNode(architecture:WorkspaceArchitecture,id:string):{kind:WatchKind;label:string}|null {
  const module=architecture.modules.find(item=>item.id===id);
  if(module)return {kind:'module',label:module.listedName??module.name};
  const symbol=architecture.symbols.find(item=>item.id===id);
  return symbol?{kind:'symbol',label:symbol.name}:null;
}
function relatedIds(architecture:WorkspaceArchitecture,nodeId:string,kind:WatchKind):string[] {
  const nodes:string[]=[];
  for(const edge of architecture.importEdges){
    if(kind==='module'&&edge.fromModuleId===nodeId&&edge.toModuleId)nodes.push(edge.toModuleId);
    if(kind==='module'&&edge.toModuleId===nodeId)nodes.push(edge.fromModuleId);
  }
  for(const edge of architecture.callEdges){
    const from=kind==='module'?edge.fromModuleId:edge.fromSymbolId;
    const to=kind==='module'?edge.toModuleId:edge.toSymbolId;
    if(from===nodeId)nodes.push(to);
    if(to===nodeId&&from)nodes.push(from);
  }
  return [...new Set(nodes)].sort(compare).slice(0,128);
}
/**
 * Deterministic structural observation snapshot, not a tamper-proof hash.
 * The source generation separately prevents silently trusting an old review.
 */
export function watchlistEvidenceSignature(architecture:WorkspaceArchitecture,nodeId:string):string|null {
  const found=currentNode(architecture,nodeId);
  if(!found)return null;
  const edges=[
    ...architecture.importEdges.filter(edge=>found.kind==='module'&&
      (edge.fromModuleId===nodeId||edge.toModuleId===nodeId))
      .map(edge=>['import',edge.id,edge.fromModuleId,edge.toModuleId,edge.status]),
    ...architecture.callEdges.filter(edge=>found.kind==='module'?
      edge.fromModuleId===nodeId||edge.toModuleId===nodeId:
      edge.fromSymbolId===nodeId||edge.toSymbolId===nodeId)
      .map(edge=>['call',edge.id,edge.fromSymbolId,edge.toSymbolId,edge.status]),
  ].map(value=>JSON.stringify(value)).sort(compare);
  const cycles=architecture.cycles.filter(cycle=>cycle.memberIds.includes(nodeId))
    .map(cycle=>JSON.stringify([cycle.id,cycle.kind,cycle.memberIds])).sort(compare);
  const risk=architecture.hotspots.find(item=>item.id===nodeId);
  const module=architecture.modules.find(item=>item.id===nodeId);
  const symbol=architecture.symbols.find(item=>item.id===nodeId);
  const signature=JSON.stringify({
    id:nodeId,kind:found.kind,label:found.label,
    module:module?[module.documentId,module.incomplete,module.functionIds.length]:null,
    symbol:symbol?[symbol.kind,symbol.moduleId]:null,
    edges,cycles,hotspot:risk?[risk.risk,risk.score]:null,
  });
  // The literal fingerprint may be large for busy modules; FNV-1a reduces
  // storage. It is a change hint, never a cryptographic integrity assertion.
  let hash=2166136261;
  for(let index=0;index<signature.length;index++){
    hash=Math.imul(hash^signature.charCodeAt(index),16777619)>>>0;
  }
  return signature.length+':'+hash.toString(16).padStart(8,'0');
}
function event(store:WatchlistStore,nodeId:string,generation:string,
  kind:WatchlistEvent['kind'],at:number):readonly WatchlistEvent[]{
  return Object.freeze([...store.events,Object.freeze({sequence:store.nextSequence,
    kind,nodeId,generation,at})].slice(-MAX_WATCHLIST_EVENTS));
}
/** Always reject old UI evidence or an invalid source node. */
export function recordArchitectureWatch(
  store:WatchlistStore,architecture:WorkspaceArchitecture,command:WatchlistCommand,
):WatchlistResult<WatchlistStore> {
  if(!safeNumber(command.expectedRevision)||command.expectedRevision!==store.revision)
    return fail('The watchlist changed. Review its current contents before recording.');
  if(architecture.generation!==command.generation)return fail('The source observation generation changed.');
  if(!safeNumber(command.at))return fail('Invalid human review time.');
  if(!safeText(command.nodeId,4096)||!command.nodeId)return fail('Invalid watch target.');
  if(!safeText(command.note,MAX_WATCHLIST_NOTE)||!command.note.trim())
    return fail('Describe why this architecture item needs monitoring.');
  if(!['urgent','important','normal'].includes(command.priority))return fail('Unsupported priority.');
  if(store.revision>=Number.MAX_SAFE_INTEGER||store.nextSequence>=Number.MAX_SAFE_INTEGER)
    return fail('Watchlist session revision capacity reached.');
  const observed=currentNode(architecture,command.nodeId);
  const signature=watchlistEvidenceSignature(architecture,command.nodeId);
  if(!observed||!signature||signature!==command.expectedSignature)
    return fail('This target no longer matches the graph evidence shown earlier.');
  const existing=store.entries.find(item=>item.nodeId===command.nodeId);
  if(!existing&&store.entries.length>=MAX_WATCHLIST_ITEMS)
    return fail('Watchlist capacity is full; remove an item before adding another.');
  const now=Math.max(existing?.lastConfirmedAt??0,command.at);
  const record:WatchlistRecord=Object.freeze({
    nodeId:command.nodeId,kind:observed.kind,label:observed.label.slice(0,MAX_WATCHLIST_LABEL),
    priority:command.priority,note:command.note.trim(),observedGeneration:architecture.generation,
    evidenceSignature:signature,baseline:watchlistNodeBaseline(architecture,command.nodeId)??undefined,
    firstRecordedAt:existing?.firstRecordedAt??now,
    lastConfirmedAt:now,revision:(existing?.revision??0)+1,origin:'created-in-session',
  });
  const entries=existing?store.entries.map(item=>item.nodeId===record.nodeId?record:item):
    [...store.entries,record];
  const events=event(store,record.nodeId,architecture.generation,
    existing?'reconfirmed':'added',now);
  if(JSON.stringify({entries,events}).length>MAX_WATCHLIST_UNITS)
    return fail('The watchlist has reached its bounded session memory capacity.');
  return Object.freeze({ok:true,value:Object.freeze({revision:store.revision+1,
    nextSequence:store.nextSequence+1,entries:Object.freeze(entries),events})});
}
export function removeArchitectureWatch(store:WatchlistStore,nodeId:string,
  expectedRevision:number,at:number):WatchlistResult<WatchlistStore> {
  if(!safeNumber(expectedRevision)||expectedRevision!==store.revision)
    return fail('Watchlist changed before removal.');
  if(!safeNumber(at)||store.revision>=Number.MAX_SAFE_INTEGER||
    store.nextSequence>=Number.MAX_SAFE_INTEGER)return fail('Invalid watchlist event time or revision.');
  const existing=store.entries.find(item=>item.nodeId===nodeId);
  if(!existing)return fail('The target is not on the watchlist.');
  const entries=store.entries.filter(item=>item.nodeId!==nodeId);
  return Object.freeze({ok:true,value:Object.freeze({
    revision:store.revision+1,nextSequence:store.nextSequence+1,
    entries:Object.freeze(entries),events:event(store,nodeId,existing.observedGeneration,'removed',
      Math.max(at,existing.lastConfirmedAt)),
  })});
}
export function projectArchitectureWatchlist(store:WatchlistStore,
  architecture:WorkspaceArchitecture):WatchlistProjection {
  const observations=store.entries.map(record=>{
    const observed=currentNode(architecture,record.nodeId);
    const signature=watchlistEvidenceSignature(architecture,record.nodeId);
    const complete=architecture.summary.complete;
    const state:WatchState=!observed?(complete?'missing':'unverified'):
      record.origin==='imported'?'imported-unverified':
      record.observedGeneration!==architecture.generation?'generation-stale':
      record.evidenceSignature!==signature?'changed':'current';
    const risk=architecture.hotspots.find(item=>item.id===record.nodeId)?.risk??null;
    const incoming=architecture.importEdges.filter(edge=>edge.toModuleId===record.nodeId).length+
      architecture.callEdges.filter(edge=>edge.toSymbolId===record.nodeId||
        edge.toModuleId===record.nodeId).length;
    const outgoing=architecture.importEdges.filter(edge=>edge.fromModuleId===record.nodeId).length+
      architecture.callEdges.filter(edge=>edge.fromSymbolId===record.nodeId||
        edge.fromModuleId===record.nodeId).length;
    const cyclic=architecture.cycles.some(cycle=>cycle.memberIds.includes(record.nodeId));
    const relatedNodes=observed?relatedIds(architecture,record.nodeId,observed.kind):[];
    return Object.freeze({record,state,currentSignature:signature,
      observedName:observed?.label??null,observedRisk:risk,incoming,outgoing,cyclic,
      relatedNodes:Object.freeze(relatedNodes),needsReview:state!=='current'});
  }).sort((a,b)=>{
    const rank:Record<WatchPriority,number>={urgent:0,important:1,normal:2};
    return rank[a.record.priority]-rank[b.record.priority]||
      Number(b.needsReview)-Number(a.needsReview)||compare(a.record.label,b.record.label);
  });
  const stateCount=(state:WatchState)=>observations.filter(item=>item.state===state).length;
  return Object.freeze({
    generation:architecture.generation,complete:architecture.summary.complete,
    observations:Object.freeze(observations),current:stateCount('current'),changed:stateCount('changed'),
    generationStale:stateCount('generation-stale'),missing:stateCount('missing'),
    unverified:stateCount('unverified')+stateCount('imported-unverified'),
    urgent:observations.filter(item=>item.record.priority==='urgent').length,
    requiringReview:observations.filter(item=>item.needsReview).length,
  });
}
export function watchlistSummary(projection:WatchlistProjection):string {
  return `${projection.observations.length} watched nodes · ${projection.current} current · `+
    `${projection.changed} changed · ${projection.generationStale} old-generation · `+
    `${projection.missing} missing · ${projection.unverified} unverified. `+
    'Source observations are lexical and need independent compiler verification.';
}
