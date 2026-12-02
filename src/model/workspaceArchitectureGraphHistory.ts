import type { CanvasEdge, CanvasGraph, CanvasNode } from './workspaceArchitectureGraphCanvas';

/**
 * Transient structural graph snapshots. This is *not* source history or a
 * semantic refactoring detector; it compares bounded lexical observations
 * captured by the same workspace session at different moments.
 */
export const MAX_GRAPH_HISTORY_SNAPSHOTS = 8;
export const MAX_GRAPH_HISTORY_UNITS = 900 * 1024;
export const MAX_GRAPH_HISTORY_LABEL = 90;
export const MAX_GRAPH_DIFF_ITEMS = 320;

export interface GraphHistorySnapshot {
  readonly id: number;
  readonly label: string;
  readonly capturedAt: number;
  readonly graph: CanvasGraph;
  readonly units: number;
}
export interface GraphHistoryStore {
  readonly revision: number;
  readonly nextId: number;
  readonly units: number;
  readonly snapshots: readonly GraphHistorySnapshot[];
}
export interface GraphDiffItem {
  readonly id: string;
  readonly entity: 'node' | 'edge';
  readonly change: 'added' | 'removed' | 'changed';
  readonly label: string;
  readonly fields: readonly string[];
  readonly before: string | null;
  readonly after: string | null;
  readonly confidence: 'bounded-observation' | 'incomplete-observation';
  readonly riskIncreased: boolean;
  readonly cycleIntroduced: boolean;
  readonly ambiguousIntroduced: boolean;
}
export interface GraphHistoryDiff {
  readonly beforeSnapshotId: number;
  readonly beforeGeneration: string;
  readonly afterGeneration: string;
  readonly level: CanvasGraph['level'];
  readonly mode: CanvasGraph['mode'];
  readonly beforeComplete: boolean;
  readonly afterComplete: boolean;
  readonly exactCaptureComparable: boolean;
  readonly nodeAdded: number;
  readonly nodeRemoved: number;
  readonly nodeChanged: number;
  readonly edgeAdded: number;
  readonly edgeRemoved: number;
  readonly edgeChanged: number;
  readonly riskIncreases: number;
  readonly newlyCyclic: number;
  readonly newAmbiguity: number;
  readonly omittedItems: number;
  readonly items: readonly GraphDiffItem[];
  readonly warnings: readonly string[];
}
export type GraphHistoryResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };
export const EMPTY_GRAPH_HISTORY_STORE: GraphHistoryStore = Object.freeze({
  revision: 0, nextId: 1, units: 0, snapshots: Object.freeze([]),
});

const fail = (error: string): GraphHistoryResult<never> => Object.freeze({ ok: false, error });
const forbidden = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
function validLabel(value: string): boolean {
  if (!value.trim() || value.length>MAX_GRAPH_HISTORY_LABEL || forbidden.test(value)) return false;
  for(let i=0;i<value.length;i++) {
    const code=value.charCodeAt(i);
    if(code>=0xd800&&code<=0xdbff) {
      const second=value.charCodeAt(++i);
      if(!(second>=0xdc00&&second<=0xdfff)) return false;
    } else if(code>=0xdc00&&code<=0xdfff) return false;
  }
  return true;
}
function stableText(a: string, b: string): number { return a<b?-1:a>b?1:0; }
function riskRank(value: CanvasNode['risk']): number {
  return value==='critical'?4:value==='high'?3:value==='medium'?2:value==='low'?1:0;
}
function snapshotGraph(graph:CanvasGraph):CanvasGraph {
  return Object.freeze({
    ...graph,
    nodes:Object.freeze(graph.nodes.map(node=>Object.freeze({...node}))),
    edges:Object.freeze(graph.edges.map(edge=>Object.freeze({
      ...edge,sourceIds:Object.freeze([...edge.sourceIds]),
    }))),
    warnings:Object.freeze([...graph.warnings]),
  });
}

/** Capture only complete, unmodified graph model data; no source file reads. */
export function captureGraphHistory(
  store: GraphHistoryStore,
  graph: CanvasGraph,
  label: string,
  at: number,
  expectedRevision: number,
): GraphHistoryResult<GraphHistoryStore> {
  if (!Number.isSafeInteger(expectedRevision)||expectedRevision!==store.revision)
    return fail('The graph history changed before this capture.');
  const name=label.trim();
  if (!validLabel(name)) return fail('Use a nonempty label of at most 90 characters without controls.');
  if (!Number.isSafeInteger(at)||at<0) return fail('The graph snapshot timestamp is invalid.');
  if (store.revision>=Number.MAX_SAFE_INTEGER||store.nextId>=Number.MAX_SAFE_INTEGER)
    return fail('The graph history revision limit was reached.');
  if (store.snapshots.length>=MAX_GRAPH_HISTORY_SNAPSHOTS)
    return fail('The session graph snapshot capacity was reached. Remove an older capture.');
  const frozen=snapshotGraph(graph);
  const units=JSON.stringify(frozen).length;
  if (units>MAX_GRAPH_HISTORY_UNITS || store.units+units>MAX_GRAPH_HISTORY_UNITS)
    return fail('Graph snapshot memory limit exceeded. Remove older captures.');
  const snapshot:GraphHistorySnapshot=Object.freeze({
    id:store.nextId,label:name,capturedAt:at,graph:frozen,units,
  });
  return Object.freeze({ok:true,value:Object.freeze({
    revision:store.revision+1,nextId:store.nextId+1,units:store.units+units,
    snapshots:Object.freeze([snapshot,...store.snapshots]),
  })});
}
export function removeGraphHistory(
  store:GraphHistoryStore,id:number,expectedRevision:number,
):GraphHistoryResult<GraphHistoryStore> {
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision!==store.revision)
    return fail('The graph history changed before removal.');
  const selected=store.snapshots.find(item=>item.id===id);
  if(!selected)return fail('The selected graph snapshot is no longer available.');
  return Object.freeze({ok:true,value:Object.freeze({
    revision:store.revision+1,nextId:store.nextId,
    units:Math.max(0,store.units-selected.units),
    snapshots:Object.freeze(store.snapshots.filter(item=>item.id!==id)),
  })});
}
function nodeSignature(node:CanvasNode): readonly unknown[] {
  // Coordinates and layout layers do not constitute source changes.
  return [node.label,node.kind,node.risk,node.cyclic,node.selfLoop,node.incoming,node.outgoing];
}
function edgeSignature(edge:CanvasEdge): readonly unknown[] {
  // An aggregate edge is stable as its direction/kind remains stable.
  return [edge.kind,edge.ambiguous,edge.cycleEdge,edge.count];
}
function nodeText(node:CanvasNode):string {
  return `${node.label} · ${node.kind} · risk=${node.risk} · ${node.incoming} incoming / ${node.outgoing} outgoing`+
    (node.cyclic?' · cyclic':'');
}
function edgeText(edge:CanvasEdge,names:Map<string,string>):string {
  return `${names.get(edge.from)??'(unlisted)'} → ${names.get(edge.to)??'(unlisted)'} · `+
    `${edge.kind} ×${edge.count}${edge.ambiguous?' · ambiguous':''}`;
}
function differences(before:readonly unknown[],after:readonly unknown[],names:readonly string[]):string[] {
  const changes:string[]=[];
  for(let i=0;i<names.length;i++) if(before[i]!==after[i]) changes.push(names[i]!);
  return changes;
}
function inspectNode(
  before:CanvasNode|null,after:CanvasNode|null,
  complete:boolean,
):GraphDiffItem {
  const id=(after??before)!.id;
  const isNew=!before,removed=!after;
  const beforeSignature=before?nodeSignature(before):null;
  const afterSignature=after?nodeSignature(after):null;
  const fields=beforeSignature&&afterSignature
    ? differences(beforeSignature,afterSignature,['label','kind','risk','cycle','self-loop','incoming','outgoing'])
    : [];
  return Object.freeze({
    id,entity:'node',change:isNew?'added':removed?'removed':'changed',
    label:(after??before)!.label,fields:Object.freeze(fields),
    before:before?nodeText(before):null,after:after?nodeText(after):null,
    confidence:complete?'bounded-observation':'incomplete-observation',
    riskIncreased:!!after&&(before?riskRank(after.risk)>riskRank(before.risk):
      riskRank(after.risk)>=3),
    cycleIntroduced:!!after&&after.cyclic&&!before?.cyclic,
    ambiguousIntroduced:false,
  });
}
function inspectEdge(
  before:CanvasEdge|null,after:CanvasEdge|null,
  namesBefore:Map<string,string>,namesAfter:Map<string,string>,
  complete:boolean,
):GraphDiffItem {
  const id=(after??before)!.id;
  const fields=before&&after?differences(edgeSignature(before),edgeSignature(after),
    ['kind','ambiguous','cycle','observation-count']):[];
  const names=after?namesAfter:namesBefore;
  const label=edgeText((after??before)!,names);
  return Object.freeze({
    id,entity:'edge',change:!before?'added':!after?'removed':'changed',
    label,fields:Object.freeze(fields),
    before:before?edgeText(before,namesBefore):null,
    after:after?edgeText(after,namesAfter):null,
    confidence:complete?'bounded-observation':'incomplete-observation',
    riskIncreased:false,
    cycleIntroduced:!!after&&after.cycleEdge&&!before?.cycleEdge,
    ambiguousIntroduced:!!after&&after.ambiguous&&!before?.ambiguous,
  });
}

/**
 * A disappearance in a truncated graph is never classified as a verified
 * removal. It is an incomplete structural comparison requiring source review.
 */
export function compareGraphHistory(
  before:GraphHistorySnapshot,
  after:CanvasGraph,
):GraphHistoryResult<GraphHistoryDiff> {
  if (before.graph.level!==after.level||before.graph.mode!==after.mode)
    return fail('Compare graphs with the same level and observed edge mode.');
  const oldGraph=before.graph;
  const comparable=oldGraph.focusId===after.focusId;
  const complete=oldGraph.complete&&after.complete&&comparable;
  const beforeNodes=new Map(oldGraph.nodes.map(node=>[node.id,node]));
  const afterNodes=new Map(after.nodes.map(node=>[node.id,node]));
  const beforeEdges=new Map(oldGraph.edges.map(edge=>[edge.id,edge]));
  const afterEdges=new Map(after.edges.map(edge=>[edge.id,edge]));
  const namesBefore=new Map(oldGraph.nodes.map(node=>[node.id,node.label]));
  const namesAfter=new Map(after.nodes.map(node=>[node.id,node.label]));
  const differencesFound:GraphDiffItem[]=[];
  const nodeKeys=[...new Set([...beforeNodes.keys(),...afterNodes.keys()])].sort(stableText);
  for (const key of nodeKeys) {
    const old=beforeNodes.get(key)??null,next=afterNodes.get(key)??null;
    if (old&&next&&JSON.stringify(nodeSignature(old))===JSON.stringify(nodeSignature(next))) continue;
    differencesFound.push(inspectNode(old,next,complete));
  }
  const edgeKeys=[...new Set([...beforeEdges.keys(),...afterEdges.keys()])].sort(stableText);
  for (const key of edgeKeys) {
    const old=beforeEdges.get(key)??null,next=afterEdges.get(key)??null;
    if (old&&next&&JSON.stringify(edgeSignature(old))===JSON.stringify(edgeSignature(next))) continue;
    differencesFound.push(inspectEdge(old,next,namesBefore,namesAfter,complete));
  }
  const priority=(item:GraphDiffItem):number => item.riskIncreased||item.cycleIntroduced||item.ambiguousIntroduced?0:
    item.change==='added'?1:item.change==='changed'?2:3;
  differencesFound.sort((a,b)=>priority(a)-priority(b)||stableText(a.entity,b.entity)||
    stableText(a.label,b.label)||stableText(a.id,b.id));
  const items=differencesFound.slice(0,MAX_GRAPH_DIFF_ITEMS);
  const warnings:string[]=[
    'Only bounded lexical architecture captures are compared; no compiler or integration tests have been run.',
  ];
  if(!oldGraph.complete||!after.complete)
    warnings.push('At least one capture is incomplete. Missing nodes and edges are not verified fixes.');
  if(!comparable)
    warnings.push('The graph focus changed. A difference can reflect the display scope rather than source edits.');
  if(oldGraph.generation===after.generation)
    warnings.push('Both graphs report the same source generation; layout-only edits are ignored.');
  if(differencesFound.length>items.length)
    warnings.push(`${differencesFound.length-items.length} diff rows were omitted by the review limit.`);
  return Object.freeze({ok:true,value:Object.freeze({
    beforeSnapshotId:before.id,beforeGeneration:oldGraph.generation,
    afterGeneration:after.generation,level:after.level,mode:after.mode,
    beforeComplete:oldGraph.complete,afterComplete:after.complete,
    exactCaptureComparable:comparable,
    nodeAdded:differencesFound.filter(item=>item.entity==='node'&&item.change==='added').length,
    nodeRemoved:differencesFound.filter(item=>item.entity==='node'&&item.change==='removed').length,
    nodeChanged:differencesFound.filter(item=>item.entity==='node'&&item.change==='changed').length,
    edgeAdded:differencesFound.filter(item=>item.entity==='edge'&&item.change==='added').length,
    edgeRemoved:differencesFound.filter(item=>item.entity==='edge'&&item.change==='removed').length,
    edgeChanged:differencesFound.filter(item=>item.entity==='edge'&&item.change==='changed').length,
    riskIncreases:differencesFound.filter(item=>item.riskIncreased).length,
    newlyCyclic:differencesFound.filter(item=>item.cycleIntroduced).length,
    newAmbiguity:differencesFound.filter(item=>item.ambiguousIntroduced).length,
    omittedItems:differencesFound.length-items.length,
    items:Object.freeze(items),warnings:Object.freeze(warnings),
  })});
}

export function graphHistorySummary(diff:GraphHistoryDiff):string {
  return `${diff.nodeAdded} nodes added · ${diff.nodeRemoved} removed · ${diff.nodeChanged} changed · `+
    `${diff.edgeAdded} edge groups added · ${diff.edgeRemoved} removed · ${diff.edgeChanged} changed · `+
    `${diff.riskIncreases} increased risks · ${diff.newlyCyclic} newly cyclic · `+
    `${diff.newAmbiguity} newly ambiguous`+
    (!diff.beforeComplete||!diff.afterComplete?' · incomplete observation':'');
}
export function filterGraphHistory(
  diff:GraphHistoryDiff,
  search:string,
  entities:readonly ('node'|'edge')[]=[],
  changes:readonly GraphDiffItem['change'][]=[],
):readonly GraphDiffItem[] {
  const query=search.trim().toLocaleLowerCase().slice(0,120);
  const entitySet=new Set(entities),changeSet=new Set(changes);
  return Object.freeze(diff.items.filter(item=>
    (!entitySet.size||entitySet.has(item.entity))&&
    (!changeSet.size||changeSet.has(item.change))&&
    (!query||item.label.toLocaleLowerCase().includes(query)||
      item.fields.join(' ').toLocaleLowerCase().includes(query))));
}
