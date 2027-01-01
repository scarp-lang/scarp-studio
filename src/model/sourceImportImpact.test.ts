import { describe, expect, it } from 'vitest';
import type { StudioDocument } from './documents';
import { buildScarpImportGraph, MAX_IMPORT_GRAPH_SOURCES } from './sourceImports';
import { observedImportImpact, type ImpactRoute } from './sourceImportImpact';

function listed(stem:string) { return {name:stem+'.srp', path:'E:/fictional/'+stem+'.srp'}; }
function row(stem:string, imports:readonly string[]=[], open=true):StudioDocument {
  const file=listed(stem);
  const content=imports.map((ref,n)=>'import "'+ref+'" as alias'+n+';').join('\n');
  return { id:stem,name:file.name,path:open?file.path:null,content,savedContent:content,revision:0 };
}
const chain=(route:ImpactRoute)=>route.steps.map(hop=>hop.from.id+'->'+hop.to.id);

describe('observed import impact', () => {
  it('finds shortest routes with stable ties despite supplied tab/list order', () => {
    const docs=[row('app',['c.srp','b.srp']),row('c',['sink.srp']),row('b',['sink.srp']),row('sink')];
    const files=docs.map(document=>listed(document.id));
    const x=observedImportImpact(buildScarpImportGraph(docs,files),'app')!;
    expect(x.directPrerequisites).toBe(2);
    expect(x.prerequisites.map(route=>route.source.id)).toEqual(['b','c','sink']);
    expect(chain(x.prerequisites[2])).toEqual(['app->b','b->sink']);
    const y=observedImportImpact(buildScarpImportGraph([...docs].reverse(),[...files].reverse()),'app');
    expect(y).toEqual(x);
  });

  it('shows reverse witnesses in actual import direction', () => {
    const docs=[row('entry',['branch.srp']),row('branch',['shared.srp']),
      row('helper',['shared.srp']),row('shared')];
    const files=docs.map(document=>listed(document.id));
    const x=observedImportImpact(buildScarpImportGraph(docs,files),'shared')!;
    expect(x.directDependents).toBe(2);
    expect(x.dependents.map(route=>route.source.id)).toEqual(['branch','helper','entry']);
    expect(chain(x.dependents[2])).toEqual(['entry->branch','branch->shared']);
    expect(x.prerequisites).toEqual([]);
  });

  it('identifies the complete observed mutual-reachability group, not one DFS path', () => {
    const docs=[row('a',['b.srp']),row('b',['a.srp','c.srp','sink.srp']),
      row('c',['b.srp']),row('incoming',['a.srp']),row('sink')];
    const graph=buildScarpImportGraph(docs,docs.map(document=>listed(document.id)));
    const x=observedImportImpact(graph,'a')!;
    expect(x.cycleMembers.map(member=>member.id)).toEqual(['b','c']);
    expect(x.dependents.map(route=>route.source.id)).toEqual(['b','incoming','c']);
    expect(x.prerequisites.map(route=>route.source.id)).toEqual(['b','c','sink']);
  });

  it('never crosses listed closed, missing, unsafe or off-workspace edges', () => {
    const docs=[row('entry',['closed.srp','missing.srp','../unsafe.srp','untitled.srp']),
      row('untitled',['entry.srp'],false)];
    const files=['entry','closed','untitled'].map(listed);
    const graph=buildScarpImportGraph(docs,files);
    const x=observedImportImpact(graph,'entry')!;
    expect(x.prerequisites).toEqual([]);
    expect(x.deferredOrUnresolved).toBe(4);
    expect(observedImportImpact(graph,'closed')).toBe(null);
    expect(observedImportImpact(graph,null)).toBe(null);
  });

  it('deduplicates repeated literal target imports and keeps the earliest exact evidence', () => {
    const docs=[row('entry',['dep.srp','dep.srp']),row('dep')];
    const files=docs.map(document=>listed(document.id));
    const x=observedImportImpact(buildScarpImportGraph(docs,files),'entry')!;
    expect(x.directPrerequisites).toBe(1);
    expect(x.prerequisites[0].steps[0].line).toBe(1);
  });

  it('distinguishes incomplete coverage and rejects ambiguous active identifiers', () => {
    const docs=[row('entry',['dep.srp']),row('dep')];
    const files=docs.map(document=>listed(document.id));
    const graph=buildScarpImportGraph(docs,files);
    const duplicate = {...graph,nodes:[...graph.nodes,graph.nodes[0]]};
    expect(observedImportImpact(duplicate,'entry')).toBe(null);
    expect(observedImportImpact(duplicate,'dep')?.partial).toBe(true);
    const capped=buildScarpImportGraph(docs,[...files,...Array.from({length:MAX_IMPORT_GRAPH_SOURCES},
      (_,i)=>listed('outside'+i))]);
    expect(observedImportImpact(capped,'entry')?.partial).toBe(true);
  });
});
