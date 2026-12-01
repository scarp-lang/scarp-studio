import {describe,it,expect} from 'vitest';
import type {WorkspaceArchitecture} from './workspaceArchitecture';
import {EMPTY_ARCHITECTURE_WATCHLIST,recordArchitectureWatch,projectArchitectureWatchlist,
  watchlistEvidenceSignature,type WatchlistStore} from './workspaceArchitectureWatchlist';
import {WATCHLIST_TRANSFER_SCHEMA,MAX_WATCHLIST_TRANSFER_UNITS,exportWatchlistTransfer,
  importWatchlistTransfer,watchlistTransferSummary} from './workspaceArchitectureWatchlistTransfer';
function architecture():WorkspaceArchitecture {
  return {generation:'g1',summary:{complete:true},modules:[{id:'main',documentId:'main',name:'main.srp',
    listedName:'main.srp',incomplete:false,functionIds:[]}],symbols:[],importEdges:[],callEdges:[],
    callSites:[],hotspots:[],cycles:[]} as unknown as WorkspaceArchitecture;
}
function recorded():WatchlistStore {
  const current=architecture();const result=recordArchitectureWatch(EMPTY_ARCHITECTURE_WATCHLIST,current,{
    expectedRevision:0,generation:current.generation,nodeId:'main',
    expectedSignature:watchlistEvidenceSignature(current,'main')!,priority:'important',
    note:'Review module dependencies',at:1,
  });
  if(!result.ok)throw new Error(result.error);return result.value;
}
function transfer(store=recorded()):string {
  const result=exportWatchlistTransfer(store,'g1',100);
  if(!result.ok)throw new Error(result.error);return result.value;
}
function payload():Record<string,unknown>{return JSON.parse(transfer()) as Record<string,unknown>;}
function mutate(action:(item:Record<string,unknown>)=>void):string {
  const raw=payload();action((raw.entries as Record<string,unknown>[])[0]!);return JSON.stringify(raw);
}
function importText(text=transfer(),store=EMPTY_ARCHITECTURE_WATCHLIST){
  return importWatchlistTransfer(store,text,store.revision,200);
}

describe('portable watchlist decisions require fresh human review',()=>{
  it('emits the supported schema and compiler-verification disclaimer',()=>{
    const raw=payload();expect(raw.schema).toBe(WATCHLIST_TRANSFER_SCHEMA);
    expect(raw.compilerVerified).toBe(false);
  });
  it('imports valid records as unverified even when generations match',()=>{
    const result=importText();expect(result.ok).toBe(true);
    if(result.ok){
      expect(result.value.imported).toBe(1);
      expect(projectArchitectureWatchlist(result.value.store,architecture()).current).toBe(0);
      expect(projectArchitectureWatchlist(result.value.store,architecture()).unverified).toBe(1);
    }
  });
  it('preserves existing locally reviewed watches over imported copies',()=>{
    const store=recorded();const imported=importText(transfer(),store);
    expect(imported.ok).toBe(true);
    if(imported.ok){
      expect(imported.value.preservedExisting).toBe(1);
      expect(imported.value.store).toBe(store);
    }
  });
  it('reconfirmation can explicitly make an imported watch current',()=>{
    const imported=importText();if(!imported.ok)throw new Error(imported.error);
    const current=architecture();const reconfirmed=recordArchitectureWatch(imported.value.store,current,{
      expectedRevision:imported.value.store.revision,generation:current.generation,nodeId:'main',
      expectedSignature:watchlistEvidenceSignature(current,'main')!,priority:'important',
      note:'Manually reviewed module dependencies again',at:300,
    });
    if(!reconfirmed.ok)throw new Error(reconfirmed.error);
    expect(projectArchitectureWatchlist(reconfirmed.value,current).current).toBe(1);
  });
  it('retains original human review text and observed generation',()=>{
    const imported=importText();if(!imported.ok)throw new Error(imported.error);
    expect(imported.value.store.entries[0]?.note).toContain('Review module');
    expect(imported.value.store.entries[0]?.observedGeneration).toBe('g1');
    expect(imported.value.store.entries[0]?.origin).toBe('imported');
  });
  it('records a distinct import audit event',()=>{
    const imported=importText();if(!imported.ok)throw new Error(imported.error);
    expect(imported.value.store.events.at(-1)?.kind).toBe('imported');
  });
  it('produces a warning that human reconfirmation is necessary',()=>{
    const imported=importText();if(!imported.ok)throw new Error(imported.error);
    expect(watchlistTransferSummary(imported.value)).toContain('unverified');
  });
  it('roundtrips imported records without silently accepting them',()=>{
    const imported=importText();if(!imported.ok)throw new Error(imported.error);
    const again=importText(transfer(imported.value.store));
    if(!again.ok)throw new Error(again.error);
    expect(projectArchitectureWatchlist(again.value.store,architecture()).current).toBe(0);
  });
});

describe('untrusted watchlist transfer validation',()=>{
  it('rejects malformed JSON',()=>{expect(importText('{broken').ok).toBe(false);});
  it('rejects schema downgrade',()=>{
    const raw=payload();raw.schema='older';expect(importText(JSON.stringify(raw)).ok).toBe(false);
  });
  it('rejects forged compiler verification status',()=>{
    const raw=payload();raw.compilerVerified=true;expect(importText(JSON.stringify(raw)).ok).toBe(false);
  });
  it('rejects blank IDs',()=>{
    expect(importText(mutate(item=>{item.nodeId='';})).ok).toBe(false);
  });
  it('rejects duplicate watched nodes',()=>{
    const raw=payload();const values=raw.entries as Record<string,unknown>[];
    values.push({...values[0]});expect(importText(JSON.stringify(raw)).ok).toBe(false);
  });
  it('rejects invalid node kinds',()=>{
    expect(importText(mutate(item=>{item.kind='binary';})).ok).toBe(false);
  });
  it('rejects unsupported priorities',()=>{
    expect(importText(mutate(item=>{item.priority='automatically-accepted';})).ok).toBe(false);
  });
  it('rejects missing review notes',()=>{
    expect(importText(mutate(item=>{item.note='  ';})).ok).toBe(false);
  });
  it('rejects control characters in human notes',()=>{
    expect(importText(mutate(item=>{item.note='safe\u202Ehidden';})).ok).toBe(false);
  });
  it('rejects Unicode surrogate fragments',()=>{
    expect(importText(mutate(item=>{item.note='safe\ud800';})).ok).toBe(false);
  });
  it('rejects malformed structural signatures',()=>{
    expect(importText(mutate(item=>{item.structuralSignature='fake';})).ok).toBe(false);
  });
  it('rejects invalid timestamps',()=>{
    expect(importText(mutate(item=>{item.capturedAt=-2;})).ok).toBe(false);
  });
  it('rejects oversize payloads',()=>{
    expect(importText('x'.repeat(MAX_WATCHLIST_TRANSFER_UNITS+1)).ok).toBe(false);
  });
  it('rejects an invalid transfer source generation',()=>{
    const raw=payload();raw.sourceGeneration='';
    expect(importText(JSON.stringify(raw)).ok).toBe(false);
  });
  it('rejects a stale expected store revision',()=>{
    const store=recorded();expect(importWatchlistTransfer(store,transfer(),0,200).ok).toBe(false);
  });
  it('rejects an invalid import timestamp',()=>{
    expect(importWatchlistTransfer(EMPTY_ARCHITECTURE_WATCHLIST,transfer(),0,-1).ok).toBe(false);
  });
  it('never modifies store on an invalid import',()=>{
    const store=recorded();const before=JSON.stringify(store);
    importText('{bad',store);expect(JSON.stringify(store)).toBe(before);
  });
  it('preserves identity and signature in the portable representation',()=>{
    const raw=payload();const entry=(raw.entries as Record<string,unknown>[])[0]!;
    expect(entry.nodeId).toBe('main');
    expect(entry.structuralSignature).toBe(watchlistEvidenceSignature(architecture(),'main'));
  });
});
