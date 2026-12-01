import { describe, expect, it } from 'vitest';
import type { CanvasGraph } from './workspaceArchitectureGraphCanvas';
import {
  EMPTY_GRAPH_HISTORY_STORE,
  MAX_GRAPH_HISTORY_SNAPSHOTS,
  captureGraphHistory,
  removeGraphHistory,
  compareGraphHistory,
  filterGraphHistory,
  graphHistorySummary,
} from './workspaceArchitectureGraphHistory';
import {
  GRAPH_HISTORY_REPORT_FORMATS,
  exportGraphHistoryDiff,
  graphHistoryFilename,
} from './workspaceArchitectureGraphHistoryReport';

function graph():CanvasGraph {
  const nodes=[
    {id:'A',label:'main.srp',kind:'module' as const,moduleId:'A',risk:'low' as const,
      depth:null,layer:0,column:0,lane:0,x:0,y:0,width:202,height:68,selfLoop:false,cyclic:false,
      incoming:0,outgoing:1,truncatedLabel:false},
    {id:'B',label:'src/service.srp',kind:'module' as const,moduleId:'B',risk:'medium' as const,
      depth:null,layer:1,column:1,lane:0,x:250,y:0,width:202,height:68,selfLoop:false,cyclic:false,
      incoming:1,outgoing:0,truncatedLabel:false},
  ];
  const edges=[{id:'["import","A","B"]',kind:'import' as const,from:'A',to:'B',ambiguous:false,
    count:1,sourceIds:['import-1'],path:'M 202 34 C 220 34, 230 34, 250 34',cycleEdge:false}];
  return {
    generation:'gen-1',level:'modules',mode:'imports',focusId:null,
    width:560,height:220,nodes,edges,sourceNodes:2,sourceEdges:1,
    omittedNodes:0,omittedEdges:0,unresolvedImports:0,excludedAmbiguousCalls:0,
    complete:true,warnings:[],
  };
}
function capture(value:CanvasGraph=graph()) {
  const result=captureGraphHistory(EMPTY_GRAPH_HISTORY_STORE,value,'Before editing',42,0);
  if(!result.ok)throw new Error(result.error);
  return result.value;
}
function difference(before=graph(),after=graph()) {
  const result=compareGraphHistory(capture(before).snapshots[0]!,after);
  if(!result.ok)throw new Error(result.error);
  return result.value;
}

describe('immutable session graph history',()=>{
  it('captures an explicit, versioned, bounded graph',()=>{
    const state=capture();
    expect(state.revision).toBe(1);
    expect(state.snapshots[0]?.label).toBe('Before editing');
    expect(state.units).toBeGreaterThan(0);
  });
  it('refuses stale store revisions',()=>{
    const result=captureGraphHistory(capture(),graph(),'New',50,0);
    expect(result.ok).toBe(false);
  });
  it('refuses invalid and empty labels',()=>{
    for(const value of ['  ', '\u202ehidden', 'x'.repeat(100), '\ud800'])
      expect(captureGraphHistory(EMPTY_GRAPH_HISTORY_STORE,graph(),value,1,0).ok).toBe(false);
  });
  it('rejects invalid times',()=>{
    expect(captureGraphHistory(EMPTY_GRAPH_HISTORY_STORE,graph(),'Valid',-1,0).ok).toBe(false);
    expect(captureGraphHistory(EMPTY_GRAPH_HISTORY_STORE,graph(),'Valid',Number.NaN,0).ok).toBe(false);
  });
  it('does not mutate a captured snapshot after source changes',()=>{
    const source=graph();
    const state=capture(source);
    const edited={...source,nodes:source.nodes.map(node=>node.id==='A'?{...node,label:'edited.srp'}:node)};
    expect(state.snapshots[0]?.graph.nodes[0]?.label).toBe('main.srp');
    expect(edited.nodes[0]?.label).toBe('edited.srp');
  });
  it('uses monotonically increasing snapshot identities',()=>{
    let state=capture();
    const second=captureGraphHistory(state,graph(),'Second',50,state.revision);
    if(!second.ok)throw new Error(second.error);
    state=second.value;
    expect(state.snapshots.map(item=>item.id)).toEqual([2,1]);
  });
  it('caps the number of snapshots instead of silently evicting reviews',()=>{
    let store=EMPTY_GRAPH_HISTORY_STORE;
    for(let i=0;i<MAX_GRAPH_HISTORY_SNAPSHOTS;i++){
      const result=captureGraphHistory(store,graph(),'Capture '+i,i+1,store.revision);
      if(!result.ok)throw new Error(result.error);
      store=result.value;
    }
    expect(store.snapshots).toHaveLength(MAX_GRAPH_HISTORY_SNAPSHOTS);
    expect(captureGraphHistory(store,graph(),'Excess',100,store.revision).ok).toBe(false);
  });
  it('requires an explicit revision-matched removal',()=>{
    const state=capture();
    expect(removeGraphHistory(state,1,0).ok).toBe(false);
    const result=removeGraphHistory(state,1,state.revision);
    if(!result.ok)throw new Error(result.error);
    expect(result.value.snapshots).toHaveLength(0);
    expect(result.value.units).toBe(0);
  });
  it('does not renumber removed historical identities',()=>{
    const state=capture();
    const removed=removeGraphHistory(state,1,state.revision);
    if(!removed.ok)throw new Error(removed.error);
    const next=captureGraphHistory(removed.value,graph(),'Later',100,removed.value.revision);
    if(!next.ok)throw new Error(next.error);
    expect(next.value.snapshots[0]?.id).toBe(2);
  });
});

describe('lexical graph change comparison',()=>{
  it('ignores reflow-only layout changes',()=>{
    const source=graph();
    const moved={...source,nodes:source.nodes.map(node=>({...node,x:node.x+400,y:node.y+200})),width:800,height:800};
    const result=difference(source,moved);
    expect(result.items).toHaveLength(0);
  });
  it('ignores same-graph captures with different clock times',()=>{
    expect(difference().items).toHaveLength(0);
  });
  it('detects a changed node label without guessing semantic identity',()=>{
    const source=graph();
    const edited={...source,nodes:source.nodes.map(node=>node.id==='B'?{...node,label:'new_service.srp'}:node),generation:'gen-2'};
    const result=difference(source,edited);
    expect(result.nodeChanged).toBe(1);
    expect(result.items[0]?.fields).toContain('label');
  });
  it('flags increased risk for focused review',()=>{
    const source=graph();
    const edited={...source,nodes:source.nodes.map(node=>node.id==='B'?{...node,risk:'critical' as const}:node)};
    const result=difference(source,edited);
    expect(result.riskIncreases).toBe(1);
    expect(result.items.some(item=>item.riskIncreased)).toBe(true);
  });
  it('flags newly cyclic observations',()=>{
    const source=graph();
    const edited={...source,nodes:source.nodes.map(node=>node.id==='B'?{...node,cyclic:true}:node)};
    const result=difference(source,edited);
    expect(result.newlyCyclic).toBe(1);
  });
  it('detects a newly added module but does not call it compiler verified',()=>{
    const source=graph();
    const edited={...source,nodes:[...source.nodes,{...source.nodes[1]!,id:'C',label:'helper.srp'}]};
    const result=difference(source,edited);
    expect(result.nodeAdded).toBe(1);
    expect(result.warnings.join(' ')).toContain('no compiler');
  });
  it('detects a no-longer-observed module',()=>{
    const source=graph();
    const edited={...source,nodes:source.nodes.filter(node=>node.id!=='B')};
    const result=difference(source,edited);
    expect(result.nodeRemoved).toBe(1);
  });
  it('tracks multiplicity changes without counting them as new edge identities',()=>{
    const source=graph();
    const edited={...source,edges:source.edges.map(edge=>({...edge,count:3}))};
    const result=difference(source,edited);
    expect(result.edgeChanged).toBe(1);
    expect(result.edgeAdded).toBe(0);
    expect(result.items.some(item=>item.fields.includes('observation-count'))).toBe(true);
  });
  it('flags an ambiguous import candidate newly introduced',()=>{
    const source=graph();
    const edited={...source,edges:source.edges.map(edge=>({...edge,ambiguous:true}))};
    const result=difference(source,edited);
    expect(result.newAmbiguity).toBe(1);
    expect(result.items.some(item=>item.ambiguousIntroduced)).toBe(true);
  });
  it('detects a newly observed edge and retains source direction',()=>{
    const source=graph();
    const edited={...source,edges:[...source.edges,{...source.edges[0]!,id:'reverse',from:'B',to:'A'}]};
    const result=difference(source,edited);
    expect(result.edgeAdded).toBe(1);
    expect(result.items.some(item=>item.label.includes('→'))).toBe(true);
  });
  it('rejects changes in graph level instead of comparing incomparable nodes',()=>{
    expect(compareGraphHistory(capture().snapshots[0]!,{...graph(),level:'functions'}).ok).toBe(false);
  });
  it('rejects changes in observed edge mode',()=>{
    expect(compareGraphHistory(capture().snapshots[0]!,{...graph(),mode:'calls'}).ok).toBe(false);
  });
  it('notes a changed focus, because filtered scope can mimic missing edges',()=>{
    const result=difference(graph(),{...graph(),focusId:'A'});
    expect(result.exactCaptureComparable).toBe(false);
    expect(result.warnings.join(' ')).toContain('focus changed');
  });
  it('marks removals as uncertain when source coverage is incomplete',()=>{
    const source=graph();
    const edited={...source,complete:false,nodes:[source.nodes[0]!],warnings:['limited']};
    const result=difference(source,edited);
    expect(result.items[0]?.confidence).toBe('incomplete-observation');
    expect(result.warnings.join(' ')).toContain('not verified fixes');
  });
  it('filters changes by kind, entity and query',()=>{
    const source=graph();
    const edited={...source,nodes:[{...source.nodes[0]!,risk:'high' as const}],edges:[]};
    const result=difference(source,edited);
    expect(filterGraphHistory(result,'', ['node'],['changed']).every(item=>item.entity==='node')).toBe(true);
    expect(filterGraphHistory(result,'not-in-this-graph')).toHaveLength(0);
    expect(filterGraphHistory(result,'risk').length).toBeGreaterThan(0);
  });
  it('produces a conservative human summary',()=>{
    const source=graph();
    const edited={...source,edges:[]};
    expect(graphHistorySummary(difference(source,edited))).toContain('edge groups');
  });
  it('is deterministic for matching bounded source captures',()=>{
    const old=capture().snapshots[0]!;
    const current=graph();
    const first=compareGraphHistory(old,current),second=compareGraphHistory(old,current);
    expect(first).toEqual(second);
  });
});

describe('graph history export formats',()=>{
  it('supports every selected format',()=>{
    const source=graph();
    const edited={...source,nodes:[{...source.nodes[0]!,risk:'high' as const}]};
    const result=difference(source,edited);
    for(const format of GRAPH_HISTORY_REPORT_FORMATS){
      const report=exportGraphHistoryDiff(result,format);
      expect(report.text.length>0).toBe(true);
      expect(report.rows).toBe(result.items.length);
    }
  });
  it('exports syntactically valid JSON with a lexical scope disclaimer',()=>{
    const report=exportGraphHistoryDiff(difference(),'json');
    const parsed=JSON.parse(report.text) as {source:string;items:unknown[]};
    expect(parsed.source).toContain('lexical');
    expect(parsed.items).toHaveLength(0);
  });
  it('redacts source identity in default output',()=>{
    const source=graph();
    const privateId='C:\\Secret\\private.srp';
    const edited={...source,nodes:[...source.nodes,{...source.nodes[0]!,id:privateId,label:'new.srp'}]};
    const report=exportGraphHistoryDiff(difference(source,edited),'json');
    expect(report.text).not.toContain('Secret');
    expect(report.text).toContain('change-');
  });
  it('permits raw IDs only after explicit opt-in',()=>{
    const source=graph();
    const edited={...source,nodes:[...source.nodes,{...source.nodes[0]!,id:'private-sample',label:'new.srp'}]};
    const report=exportGraphHistoryDiff(difference(source,edited),'json',{includeInternalIds:true});
    expect(report.text).toContain('private-sample');
  });
  it('escapes Markdown pipes and HTML-like labels',()=>{
    const source=graph();
    const edited={...source,nodes:[...source.nodes,{...source.nodes[0]!,id:'C',label:'<tag>|test'}]};
    const report=exportGraphHistoryDiff(difference(source,edited),'markdown');
    expect(report.text).toContain('&lt;tag&gt;\\|test');
  });
  it('escapes CSV formula-like strings and quoted cells',()=>{
    const source=graph();
    const edited={...source,nodes:[...source.nodes,{...source.nodes[0]!,id:'C',label:'=cmd(1),"x"'}]};
    const report=exportGraphHistoryDiff(difference(source,edited),'csv');
    expect(report.text).toContain("'=cmd");
    expect(report.text).toContain('""x""');
  });
  it('never returns a truncated half-document',()=>{
    const result=difference();
    for(const format of GRAPH_HISTORY_REPORT_FORMATS){
      const report=exportGraphHistoryDiff(result,format,{maxUnits:1});
      expect(report.text).toBe('');
      expect(report.truncated).toBe(true);
    }
  });
  it('uses valid filenames for all formats',()=>{
    for(const format of GRAPH_HISTORY_REPORT_FORMATS)
      expect(graphHistoryFilename(format)).toContain(format==='markdown'?'.md':format==='text'?'.txt':'.'+format);
  });
  it('preserves a complete record prefix at smaller output bounds',()=>{
    const source=graph();
    const many={...source,nodes:[...source.nodes,...Array.from({length:20},(_,i)=>({
      ...source.nodes[0]!,id:'x'+i,label:'new'+i,
    }))]};
    const result=difference(source,many);
    const report=exportGraphHistoryDiff(result,'json',{maxUnits:1400});
    if(report.text) {
      const parsed=JSON.parse(report.text) as {items:unknown[]};
      expect(parsed.items.length).toBe(report.rows);
    }
    expect(report.omittedRows>0).toBe(true);
  });
});
