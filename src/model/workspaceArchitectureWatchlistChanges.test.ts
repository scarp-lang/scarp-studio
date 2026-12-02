import {describe,it,expect} from 'vitest';
import type {WorkspaceArchitecture} from './workspaceArchitecture';
import {EMPTY_ARCHITECTURE_WATCHLIST,watchlistEvidenceSignature,
  recordArchitectureWatch,type WatchlistRecord} from './workspaceArchitectureWatchlist';
import {inspectWatchlistChange as inspectWatchlistChangeModel,inspectWatchlistAll,watchlistChangeReportText,
  MAX_WATCHLIST_CHANGE_EDGES,summarizeWatchlistChanges} from './workspaceArchitectureWatchlistChanges';
function graph(generation='g'):WorkspaceArchitecture {
  return {generation,summary:{complete:true},modules:[
    {id:'main',documentId:'main',name:'main.srp',listedName:'main.srp',incomplete:false,functionIds:[]},
    {id:'util',documentId:'util',name:'util.srp',listedName:'util.srp',incomplete:false,functionIds:[]},
  ],symbols:[],importEdges:[{id:'dep',fromModuleId:'main',toModuleId:'util',status:'open',specifier:'util.srp'}],
    callEdges:[],callSites:[],hotspots:[],cycles:[]} as unknown as WorkspaceArchitecture;
}
/** This test's patch objects contain only the observed graph subset. */
function inspectWatchlistChange(record: WatchlistRecord, graph: unknown) {
  return inspectWatchlistChangeModel(record, graph as WorkspaceArchitecture);
}
function record(before=graph()):WatchlistRecord {
  const result=recordArchitectureWatch(EMPTY_ARCHITECTURE_WATCHLIST,before,{
    expectedRevision:0,generation:before.generation,nodeId:'main',
    expectedSignature:watchlistEvidenceSignature(before,'main')!,priority:'important',
    note:'Watch imports',at:1,
  });
  if(!result.ok)throw new Error(result.error);
  return result.value.entries[0]!;
}
describe('watched dependency evidence comparisons',()=>{
  it('captures a current baseline with named observed edges',()=>{
    expect(record().baseline?.outgoing).toContain('import:dep');
  });
  it('detects unchanged topology with the same generation',()=>{
    const result=inspectWatchlistChange(record(),graph());
    expect(result.state).toBe('unchanged');
    expect(result.generationChanged).toBe(false);
  });
  it('still requires review after the generation changes',()=>{
    const result=inspectWatchlistChange(record(),graph('next'));
    expect(result.state).toBe('unchanged');
    expect(result.generationChanged).toBe(true);
    expect(result.summary).toContain('Reconfirm');
  });
  it('detects removed outgoing imports',()=>{
    const original=graph();const revised={...original,importEdges:[]};
    const result=inspectWatchlistChange(record(original),revised);
    expect(result.state).toBe('changed');
    expect(result.removedOutgoing).toContain('import:dep');
  });
  it('detects a newly observed outgoing import',()=>{
    const original=graph();const revised={...original,importEdges:[...original.importEdges,
      {...original.importEdges[0]!,id:'next'}]};
    const result=inspectWatchlistChange(record(original),revised);
    expect(result.addedOutgoing).toContain('import:next');
  });
  it('detects a renamed source label',()=>{
    const original=graph();const revised={...original,modules:original.modules.map(item=>
      item.id==='main'?{...item,listedName:'renamed.srp'}:item)};
    const result=inspectWatchlistChange(record(original),revised);
    expect(result.labelChanged).toBe(true);
    expect(result.currentLabel).toBe('renamed.srp');
  });
  it('detects a change in risk severity',()=>{
    const original=graph();const revised={...original,hotspots:[{
      id:'main',kind:'module' as const,label:'Main',risk:'high' as const,score:40,
    }]};
    const result=inspectWatchlistChange(record(original),revised);
    expect(result.currentRisk).toBe('high');
    expect(result.riskChanged).toBe(true);
  });
  it('detects newly observed cycle membership',()=>{
    const original=graph();const revised={...original,cycles:[{
      id:'cycle',kind:'import' as const,memberIds:['main','util'],edgeIds:['dep'],size:2,
    }]};
    expect(inspectWatchlistChange(record(original),revised).addedCycles).toContain('cycle');
  });
  it('marks deleted nodes as missing when the capture is complete',()=>{
    const original=graph();const revised={...original,modules:[]};
    expect(inspectWatchlistChange(record(original),revised).state).toBe('missing');
  });
  it('cannot infer deletion from an incomplete graph',()=>{
    const original=graph();const revised={...original,modules:[],summary:{complete:false}};
    expect(inspectWatchlistChange(record(original),revised).state).toBe('unverified');
  });
  it('handles an imported watch with no local structural baseline',()=>{
    const previous={...record(),baseline:undefined,origin:'imported' as const};
    const result=inspectWatchlistChange(previous,graph());
    expect(result.state).toBe('baseline-unavailable');
    expect(result.summary).toContain('Imported');
  });
  it('exposes both old and new risk for a human review',()=>{
    const current=graph();const changed={...current,hotspots:[{
      id:'main',kind:'module' as const,label:'Main',risk:'critical' as const,score:80,
    }]};
    const output=watchlistChangeReportText(inspectWatchlistChange(record(current),changed));
    expect(output).toContain('Risk: unknown → critical');
  });
  it('does not invent changed edge IDs for unrelated nodes',()=>{
    const current=graph();const changed={...current,modules:[...current.modules,
      {id:'other',documentId:'other',name:'other.srp',listedName:'other.srp',incomplete:false,functionIds:[]}]};
    expect(inspectWatchlistChange(record(current),changed).state).toBe('unchanged');
  });
  it('does not mutate record or graph during inspection',()=>{
    const source=graph(),item=record(source),before=JSON.stringify({source,item});
    inspectWatchlistChange(item,source);
    expect(JSON.stringify({source,item})).toBe(before);
  });
  it('supports comparison of a whole bounded watchlist',()=>{
    const result=inspectWatchlistAll([record()],graph());
    expect(result).toHaveLength(1);
    expect(result[0]?.state).toBe('unchanged');
  });
  it('has a bound on individual reported changes',()=>{
    expect(MAX_WATCHLIST_CHANGE_EDGES).toBeGreaterThan(0);
    expect(MAX_WATCHLIST_CHANGE_EDGES<100).toBe(true);
  });
});

describe('watchlist aggregate change risk view',()=>{
  it('summarizes an empty review without fabricating changes',()=>{
    const totals=summarizeWatchlistChanges([]);
    expect(totals.inspected).toBe(0);
    expect(totals.riskEscalations).toBe(0);
  });
  it('counts newly observed cycles and removed dependencies',()=>{
    const before=graph();
    const after={...before,importEdges:[],cycles:[{
      id:'cycle',kind:'call' as const,memberIds:['main'],edgeIds:['self'],size:1,
    }]};
    const totals=summarizeWatchlistChanges([inspectWatchlistChange(record(before),after)]);
    expect(totals.newlyObservedCycles).toBe(1);
    expect(totals.removedDependencyEdges).toBe(1);
  });
  it('does not label unknown baseline risk as an escalation',()=>{
    const before=graph();const after={...before,hotspots:[{
      id:'main',kind:'module' as const,label:'Main',risk:'high' as const,score:50,
    }]};
    expect(summarizeWatchlistChanges([inspectWatchlistChange(record(before),after)]).riskEscalations).toBe(0);
  });
  it('reports old generation even if no structural difference is observed',()=>{
    const totals=summarizeWatchlistChanges([inspectWatchlistChange(record(),graph('next'))]);
    expect(totals.sourceGenerationsChanged).toBe(1);
  });
});
