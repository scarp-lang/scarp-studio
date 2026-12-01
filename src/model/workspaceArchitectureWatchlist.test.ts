import {describe,it,expect} from 'vitest';
import type {WorkspaceArchitecture} from './workspaceArchitecture';
import {
  EMPTY_ARCHITECTURE_WATCHLIST,MAX_WATCHLIST_ITEMS,
  watchlistEvidenceSignature,recordArchitectureWatch,removeArchitectureWatch,
  projectArchitectureWatchlist as projectArchitectureWatchlistModel,watchlistSummary,type WatchlistStore,type WatchPriority,
} from './workspaceArchitectureWatchlist';
function sample(generation='gen-1'):WorkspaceArchitecture {
  return {generation,summary:{complete:true},modules:[
    {id:'main',documentId:'main',name:'main.srp',listedName:'main.srp',incomplete:false,functionIds:['m']},
    {id:'lib',documentId:'lib',name:'lib.srp',listedName:'src/lib.srp',incomplete:false,functionIds:['f']},
  ],symbols:[
    {id:'m',kind:'function',name:'main',moduleId:'main'},
    {id:'f',kind:'function',name:'load',moduleId:'lib'},
  ],importEdges:[{id:'import-1',fromModuleId:'main',toModuleId:'lib',specifier:'lib.srp',status:'open'}],
    callEdges:[{id:'call-1',fromModuleId:'main',toModuleId:'lib',fromSymbolId:'m',toSymbolId:'f',status:'workspace-unique'}],
    callSites:[],hotspots:[{id:'main',kind:'module',risk:'medium',label:'Main',score:15}],cycles:[],
  } as unknown as WorkspaceArchitecture;
}
/** Focused structural test graphs deliberately omit unrelated workspace fields. */
function projectArchitectureWatchlist(store: WatchlistStore, graph: unknown) {
  return projectArchitectureWatchlistModel(store, graph as WorkspaceArchitecture);
}
function record(store:WatchlistStore,architecture:WorkspaceArchitecture,nodeId='main',
  priority:WatchPriority='important',note='Track external changes',at=1){
  return recordArchitectureWatch(store,architecture,{expectedRevision:store.revision,
    generation:architecture.generation,nodeId,expectedSignature:watchlistEvidenceSignature(architecture,nodeId)??'',
    priority,note,at});
}
function one(architecture=sample(),nodeId='main'):WatchlistStore {
  const result=record(EMPTY_ARCHITECTURE_WATCHLIST,architecture,nodeId);
  if(!result.ok)throw new Error(result.error);
  return result.value;
}

describe('explicit change watchlist registration',()=>{
  it('captures a source module without reading it',()=>{
    const result=record(EMPTY_ARCHITECTURE_WATCHLIST,sample());
    expect(result.ok).toBe(true);
    if(result.ok)expect(result.value.entries[0]?.kind).toBe('module');
  });
  it('captures a function declaration',()=>{
    expect(one(sample(),'f').entries[0]?.kind).toBe('symbol');
  });
  it('does not add an unknown node',()=>{
    const result=record(EMPTY_ARCHITECTURE_WATCHLIST,sample(),'does-not-exist');
    expect(result.ok).toBe(false);
  });
  it('requires a human-provided review reason',()=>{
    const result=record(EMPTY_ARCHITECTURE_WATCHLIST,sample(),'main','important','   ');
    expect(result.ok).toBe(false);
  });
  it('rejects a source generation mismatch',()=>{
    const architecture=sample('later');const result=recordArchitectureWatch(EMPTY_ARCHITECTURE_WATCHLIST,architecture,{
      expectedRevision:0,generation:'old',nodeId:'main',priority:'normal',note:'Review',
      expectedSignature:watchlistEvidenceSignature(architecture,'main')!,at:10,
    });
    expect(result.ok).toBe(false);
  });
  it('rejects a stale fingerprint captured before a dependency change',()=>{
    const before=sample();const after={...before,importEdges:[]};
    const result=recordArchitectureWatch(EMPTY_ARCHITECTURE_WATCHLIST,after,{
      expectedRevision:0,generation:after.generation,nodeId:'main',priority:'normal',note:'Review',
      expectedSignature:watchlistEvidenceSignature(before,'main')!,at:10,
    });
    expect(result.ok).toBe(false);
  });
  it('rejects stale ledger revisions instead of overwriting another decision',()=>{
    const store=one();const result=recordArchitectureWatch(store,sample(),{
      expectedRevision:0,generation:'gen-1',nodeId:'lib',priority:'normal',note:'Review',
      expectedSignature:watchlistEvidenceSignature(sample(),'lib')!,at:10,
    });
    expect(result.ok).toBe(false);
  });
  it('rejects invalid recorded timestamps',()=>{
    const result=record(EMPTY_ARCHITECTURE_WATCHLIST,sample(),'main','normal','Review',Number.NaN);
    expect(result.ok).toBe(false);
  });
  it('rejects hidden Unicode directional controls',()=>{
    const result=record(EMPTY_ARCHITECTURE_WATCHLIST,sample(),'main','normal','Review\u202Ehidden');
    expect(result.ok).toBe(false);
  });
  it('rejects unpaired UTF-16 surrogate code units',()=>{
    const result=record(EMPTY_ARCHITECTURE_WATCHLIST,sample(),'main','normal','bad\ud800');
    expect(result.ok).toBe(false);
  });
  it('clamps the total number of watched items',()=>{
    expect(MAX_WATCHLIST_ITEMS).toBeGreaterThan(0);
    expect(MAX_WATCHLIST_ITEMS).toBeLessThan(100);
  });
  it('reconfirms an item without creating duplicate entries',()=>{
    const original=one();const next=record(original,sample(),'main','urgent','Critical code path',7);
    expect(next.ok).toBe(true);
    if(next.ok){
      expect(next.value.entries).toHaveLength(1);
      expect(next.value.entries[0]?.revision).toBe(2);
      expect(next.value.entries[0]?.firstRecordedAt).toBe(1);
      expect(next.value.entries[0]?.lastConfirmedAt).toBe(7);
      expect(next.value.events[1]?.kind).toBe('reconfirmed');
    }
  });
  it('does not mutate its input store',()=>{
    const original=one();const before=JSON.stringify(original);
    record(original,sample(),'main','urgent','Critical path',2);
    expect(JSON.stringify(original)).toBe(before);
  });
});

describe('changed source observations invalidate watch decisions',()=>{
  it('classifies an unchanged same-generation source as current',()=>{
    const projection=projectArchitectureWatchlist(one(),sample());
    expect(projection.current).toBe(1);
    expect(projection.requiringReview).toBe(0);
  });
  it('treats a changed generation as stale even when topology is unchanged',()=>{
    const projection=projectArchitectureWatchlist(one(),sample('gen-2'));
    expect(projection.generationStale).toBe(1);
    expect(projection.requiringReview).toBe(1);
  });
  it('detects a same-generation source dependency change',()=>{
    const original=sample();const modified={...original,importEdges:[]};
    const projection=projectArchitectureWatchlist(one(original),modified);
    expect(projection.changed).toBe(1);
    expect(projection.observations[0]?.state).toBe('changed');
  });
  it('detects added incoming call edges',()=>{
    const original=sample();const modified={...original,callEdges:[...original.callEdges,
      {...original.callEdges[0]!,id:'new-call'}]};
    expect(projectArchitectureWatchlist(one(original,'f'),modified).changed).toBe(1);
  });
  it('detects architecture hotspot risk changes',()=>{
    const original=sample();const modified={...original,hotspots:original.hotspots.map(item=>
      ({...item,risk:'critical' as const,score:90}))};
    const projection=projectArchitectureWatchlist(one(original),modified);
    expect(projection.changed).toBe(1);
    expect(projection.observations[0]?.observedRisk).toBe('critical');
  });
  it('detects newly observed cycles',()=>{
    const original=sample();const modified={...original,cycles:[{id:'cycle',kind:'import' as const,
      memberIds:['main','lib'],edgeIds:['import-1'],size:2}]};
    expect(projectArchitectureWatchlist(one(original),modified).observations[0]?.cyclic).toBe(true);
    expect(projectArchitectureWatchlist(one(original),modified).changed).toBe(1);
  });
  it('reports deleted items as missing only when coverage is complete',()=>{
    const original=sample();const modified={...original,modules:original.modules.filter(item=>item.id!=='main')};
    expect(projectArchitectureWatchlist(one(original),modified).missing).toBe(1);
  });
  it('does not infer deletion from incomplete captured coverage',()=>{
    const original=sample();const modified={...original,modules:[],summary:{complete:false}};
    expect(projectArchitectureWatchlist(one(original),modified).unverified).toBe(1);
  });
  it('maintains topology labels and neighbor summary',()=>{
    const projection=projectArchitectureWatchlist(one(),sample());
    expect(projection.observations[0]?.observedName).toBe('main.srp');
    expect(projection.observations[0]?.relatedNodes).toContain('lib');
    expect(projection.observations[0]?.outgoing).toBeGreaterThan(0);
  });
  it('does not confuse unrelated dependency changes with directly watched observations',()=>{
    const before=sample();const after={...before,modules:[...before.modules,
      {id:'other',documentId:'other',name:'other.srp',listedName:'other.srp',incomplete:false,functionIds:[]}]};
    expect(projectArchitectureWatchlist(one(before,'main'),after).current).toBe(1);
  });
  it('orders urgent entries before normal entries',()=>{
    const original=sample();const a=record(EMPTY_ARCHITECTURE_WATCHLIST,original,'main','normal');
    if(!a.ok)throw new Error(a.error);
    const b=record(a.value,original,'lib','urgent');
    if(!b.ok)throw new Error(b.error);
    const projected=projectArchitectureWatchlist(b.value,original);
    expect(projected.observations[0]?.record.nodeId).toBe('lib');
    expect(projected.urgent).toBe(1);
  });
  it('includes explicit lexical coverage caveat',()=>{
    expect(watchlistSummary(projectArchitectureWatchlist(one(),sample()))).toContain('lexical');
  });
  it('produces deterministic signature and projection',()=>{
    const architecture=sample();
    expect(watchlistEvidenceSignature(architecture,'main')).toBe(watchlistEvidenceSignature(architecture,'main'));
    expect(JSON.stringify(projectArchitectureWatchlist(one(architecture),architecture))).toBe(
      JSON.stringify(projectArchitectureWatchlist(one(architecture),architecture)));
  });
});

describe('watchlist removal is reviewed and auditable',()=>{
  it('removes an existing target',()=>{
    const store=one();const result=removeArchitectureWatch(store,'main',store.revision,4);
    expect(result.ok).toBe(true);
    if(result.ok){
      expect(result.value.entries).toHaveLength(0);
      expect(result.value.events.at(-1)?.kind).toBe('removed');
    }
  });
  it('rejects removal of unknown node',()=>{
    const store=one();
    expect(removeArchitectureWatch(store,'unknown',store.revision,2).ok).toBe(false);
  });
  it('rejects removal against a stale store revision',()=>{
    const store=one();
    expect(removeArchitectureWatch(store,'main',0,2).ok).toBe(false);
  });
  it('rejects an invalid removal time',()=>{
    const store=one();
    expect(removeArchitectureWatch(store,'main',store.revision,-1).ok).toBe(false);
  });
  it('does not mutate prior event history during removal',()=>{
    const store=one();const before=JSON.stringify(store.events);
    removeArchitectureWatch(store,'main',store.revision,2);
    expect(JSON.stringify(store.events)).toBe(before);
  });
});
