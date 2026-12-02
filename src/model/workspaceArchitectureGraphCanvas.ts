import type {
  ArchitectureRiskLevel,
  WorkspaceArchitecture,
} from './workspaceArchitecture';

/**
 * Pure, deterministic layout for observed modules and function calls.
 * This is an editor-bounded lexical graph: a drawn edge is NEVER proof of a
 * compiler-resolved dependency, a runtime call, or a complete project graph.
 */
export const MAX_CANVAS_NODES = 72;
export const MAX_CANVAS_EDGES = 240;
export const MAX_CANVAS_COLUMNS = 12;
export const MAX_CANVAS_NODES_PER_COLUMN = 12;
export const MAX_CANVAS_DEPTH = 8;
export const CANVAS_NODE_WIDTH = 202;
export const CANVAS_NODE_HEIGHT = 68;
export const CANVAS_HORIZONTAL_GAP = 48;
export const CANVAS_VERTICAL_GAP = 32;
export const CANVAS_PADDING = 36;

export type CanvasLevel = 'modules' | 'functions';
export type CanvasMode = 'imports' | 'calls' | 'combined';
export type CanvasDirection = 'incoming' | 'outgoing' | 'both';
export type CanvasNodeRisk = ArchitectureRiskLevel | 'unrated';
export type CanvasEdgeKind = 'import' | 'call';
export interface CanvasOptions {
  readonly level: CanvasLevel;
  readonly mode: CanvasMode;
  readonly direction: CanvasDirection;
  readonly focusId: string | null;
  readonly maxDepth: number;
  readonly includeAmbiguousCalls: boolean;
  readonly maxNodes: number;
  readonly maxEdges: number;
}
export interface CanvasNode {
  readonly id: string;
  readonly label: string;
  readonly kind: 'module' | 'function';
  readonly moduleId: string;
  readonly risk: CanvasNodeRisk;
  readonly depth: number | null;
  readonly layer: number;
  readonly column: number;
  readonly lane: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly selfLoop: boolean;
  readonly cyclic: boolean;
  readonly incoming: number;
  readonly outgoing: number;
  readonly truncatedLabel: boolean;
}
export interface CanvasEdge {
  readonly id: string;
  readonly kind: CanvasEdgeKind;
  readonly from: string;
  readonly to: string;
  readonly ambiguous: boolean;
  readonly count: number;
  readonly sourceIds: readonly string[];
  readonly path: string;
  readonly cycleEdge: boolean;
}
export interface CanvasGraph {
  readonly generation: string;
  readonly level: CanvasLevel;
  readonly mode: CanvasMode;
  readonly focusId: string | null;
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly sourceNodes: number;
  readonly sourceEdges: number;
  readonly omittedNodes: number;
  readonly omittedEdges: number;
  readonly unresolvedImports: number;
  readonly excludedAmbiguousCalls: number;
  readonly complete: boolean;
  readonly warnings: readonly string[];
}
export const DEFAULT_CANVAS_OPTIONS: CanvasOptions = Object.freeze({
  level: 'modules', mode: 'combined', direction: 'both', focusId: null,
  maxDepth: 5, includeAmbiguousCalls: true,
  maxNodes: MAX_CANVAS_NODES, maxEdges: MAX_CANVAS_EDGES,
});

interface CandidateNode {
  id: string;
  label: string;
  kind: CanvasNode['kind'];
  moduleId: string;
  risk: CanvasNodeRisk;
}
interface CandidateEdge {
  kind: CanvasEdgeKind;
  from: string;
  to: string;
  id: string;
  ambiguous: boolean;
}
interface AggregatedEdge {
  id: string;
  kind: CanvasEdgeKind;
  from: string;
  to: string;
  ambiguous: boolean;
  count: number;
  sourceIds: string[];
}

function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isSafeInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}
function safeLabel(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ').trim();
}
function shortened(label: string, limit = 45): { text: string; truncated: boolean } {
  const clean = safeLabel(label);
  if (clean.length <= limit) return { text: clean, truncated: false };
  const end = clean.charCodeAt(limit - 2) >= 0xd800 && clean.charCodeAt(limit - 2) <= 0xdbff &&
    clean.charCodeAt(limit - 1) >= 0xdc00 && clean.charCodeAt(limit - 1) <= 0xdfff ? limit - 2 : limit - 1;
  return { text: clean.slice(0, end) + '…', truncated: true };
}
function isAmbiguousStatus(status: string): boolean {
  return status === 'multiple-candidates' || status === 'non-function-shadow' || status === 'index-incomplete';
}
function normalize(input: Partial<CanvasOptions>): CanvasOptions {
  return Object.freeze({
    level: input.level === 'functions' ? 'functions' : 'modules',
    mode: input.mode === 'calls' ? 'calls' : input.mode === 'imports' ? 'imports' : 'combined',
    direction: input.direction === 'incoming' ? 'incoming' :
      input.direction === 'outgoing' ? 'outgoing' : 'both',
    focusId: typeof input.focusId === 'string' && input.focusId.length <= 4096 ? input.focusId : null,
    maxDepth: clamp(input.maxDepth ?? 5, 1, MAX_CANVAS_DEPTH, 5),
    includeAmbiguousCalls: input.includeAmbiguousCalls !== false,
    maxNodes: clamp(input.maxNodes ?? MAX_CANVAS_NODES, 1, MAX_CANVAS_NODES, MAX_CANVAS_NODES),
    maxEdges: clamp(input.maxEdges ?? MAX_CANVAS_EDGES, 1, MAX_CANVAS_EDGES, MAX_CANVAS_EDGES),
  });
}
function candidateNodes(architecture: WorkspaceArchitecture, level: CanvasLevel): CandidateNode[] {
  const risks = new Map(architecture.hotspots.map(hotspot => [hotspot.id, hotspot.risk]));
  if (level === 'modules') return architecture.modules.map(module => ({
    id: module.id, kind: 'module' as const, moduleId: module.id,
    label: module.listedName ?? module.name, risk: (risks.get(module.id) ?? 'unrated') as CanvasNodeRisk,
  })).sort((a,b)=>compareText(a.id,b.id));
  return architecture.symbols.filter(symbol => symbol.kind === 'function').map(symbol => ({
    id: symbol.id, kind: 'function' as const, moduleId: symbol.moduleId,
    label: (architecture.modules.find(module => module.id === symbol.moduleId)?.listedName ??
      architecture.modules.find(module => module.id === symbol.moduleId)?.name ?? 'source') + '::' + symbol.name,
    risk: (risks.get(symbol.id) ?? 'unrated') as CanvasNodeRisk,
  })).sort((a,b)=>compareText(a.id,b.id));
}
function candidateEdges(
  architecture: WorkspaceArchitecture,
  options: CanvasOptions,
): { edges: CandidateEdge[]; unresolved: number; excluded: number } {
  const edges: CandidateEdge[] = [];
  const unresolved = architecture.importEdges.filter(edge => !edge.toModuleId).length;
  let excluded = 0;
  if (options.level === 'modules' && options.mode !== 'calls') {
    for (const edge of architecture.importEdges) {
      if (!edge.toModuleId) continue; // Unresolved imports must not invent a target node.
      edges.push({
        id: edge.id, kind: 'import', from: edge.fromModuleId, to: edge.toModuleId,
        ambiguous: edge.status === 'ambiguous' || edge.status === 'unrecognized',
      });
    }
  }
  if (options.mode !== 'imports') {
    for (const edge of architecture.callEdges) {
      const ambiguous = isAmbiguousStatus(edge.status);
      if (ambiguous && !options.includeAmbiguousCalls) { excluded++; continue; }
      const from = options.level === 'modules' ? edge.fromModuleId : edge.fromSymbolId;
      const to = options.level === 'modules' ? edge.toModuleId : edge.toSymbolId;
      if (from && to) edges.push({ id: edge.id, kind: 'call', from, to, ambiguous });
    }
  }
  edges.sort((a,b) => compareText(a.from,b.from) || compareText(a.to,b.to) ||
    compareText(a.kind,b.kind) || compareText(a.id,b.id));
  return { edges, unresolved, excluded };
}
function aggregate(edges: readonly CandidateEdge[]): AggregatedEdge[] {
  const grouped = new Map<string, AggregatedEdge>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.kind, edge.from, edge.to]);
    const old = grouped.get(key);
    if (old) {
      old.ambiguous ||= edge.ambiguous;
      old.count++;
      if (old.sourceIds.length < 8) old.sourceIds.push(edge.id);
    } else grouped.set(key, {
      id: key, kind: edge.kind, from: edge.from, to: edge.to,
      ambiguous: edge.ambiguous, count: 1, sourceIds: [edge.id],
    });
  }
  return [...grouped.values()].sort((a,b)=>compareText(a.from,b.from) ||
    compareText(a.to,b.to) || compareText(a.kind,b.kind));
}

/** Stable bounded focus traversal; prevents a large graph from freezing React. */
function reachable(
  nodes: readonly CandidateNode[], edges: readonly AggregatedEdge[],
  focusId: string | null, options: CanvasOptions,
): Map<string, number> {
  const valid = new Set(nodes.map(node => node.id));
  if (!focusId || !valid.has(focusId)) return new Map(nodes.map(node => [node.id, 0]));
  const adjacency = new Map<string, string[]>();
  const add = (a: string, b: string) => {
    const list = adjacency.get(a);
    if (list) list.push(b); else adjacency.set(a,[b]);
  };
  for (const edge of edges) {
    if (options.direction !== 'incoming') add(edge.from,edge.to);
    if (options.direction !== 'outgoing') add(edge.to,edge.from);
  }
  for (const list of adjacency.values()) list.sort(compareText);
  const distances = new Map<string, number>([[focusId,0]]);
  const queue = [focusId];
  for (let offset = 0; offset < queue.length; offset++) {
    const id = queue[offset]!;
    const distance = distances.get(id)!;
    if (distance >= options.maxDepth) continue;
    for (const next of adjacency.get(id) ?? []) {
      if (!valid.has(next) || distances.has(next)) continue;
      distances.set(next, distance + 1);
      queue.push(next);
    }
  }
  return distances;
}

/** Tarjan SCC over the already bounded selected nodes. */
function components(ids: readonly string[], edges: readonly AggregatedEdge[]): {
  byNode: Map<string, number>; components: readonly string[][];
} {
  const valid = new Set(ids), adjacency = new Map(ids.map(id => [id, [] as string[]]));
  for (const edge of edges) if (valid.has(edge.from) && valid.has(edge.to)) {
    adjacency.get(edge.from)!.push(edge.to);
  }
  for (const list of adjacency.values()) list.sort(compareText);
  const indexes = new Map<string, number>(), lowlink = new Map<string, number>();
  const stack: string[] = [], onStack = new Set<string>();
  const groups: string[][] = [];
  let next = 0;
  const visit = (id: string): void => {
    const current = next++;
    indexes.set(id,current); lowlink.set(id,current);
    stack.push(id); onStack.add(id);
    for (const neighbor of adjacency.get(id) ?? []) {
      if (!indexes.has(neighbor)) {
        visit(neighbor);
        lowlink.set(id,Math.min(lowlink.get(id)!,lowlink.get(neighbor)!));
      } else if (onStack.has(neighbor)) lowlink.set(id,Math.min(lowlink.get(id)!,indexes.get(neighbor)!));
    }
    if (lowlink.get(id) === current) {
      const group: string[] = [];
      let value = '';
      do {
        value = stack.pop()!; onStack.delete(value); group.push(value);
      } while (value !== id);
      groups.push(group.sort(compareText));
    }
  };
  for (const id of [...ids].sort(compareText)) if (!indexes.has(id)) visit(id);
  groups.sort((a,b)=>compareText(a[0] ?? '',b[0] ?? ''));
  const byNode = new Map<string, number>();
  groups.forEach((group,index)=>group.forEach(id=>byNode.set(id,index)));
  return { byNode, components:groups };
}

function topologicalLayers(groupCount: number, edges: readonly AggregatedEdge[], byNode: Map<string,number>): number[] {
  const adjacency = Array.from({length:groupCount},()=>new Set<number>());
  const indegree = Array(groupCount).fill(0) as number[];
  for (const edge of edges) {
    const from = byNode.get(edge.from), to = byNode.get(edge.to);
    if (from === undefined || to === undefined || from === to || adjacency[from]!.has(to)) continue;
    adjacency[from]!.add(to); indegree[to]!++;
  }
  const layers = Array(groupCount).fill(0) as number[];
  const queue = [...indegree.keys()].filter(index=>indegree[index]===0);
  for (let offset=0;offset<queue.length;offset++) {
    const current = queue[offset]!;
    for (const to of [...adjacency[current]!].sort((a,b)=>a-b)) {
      layers[to] = Math.max(layers[to]!,layers[current]!+1);
      indegree[to]!--;
      if (indegree[to]===0) queue.push(to);
    }
  }
  return layers;
}

function edgePath(from: CanvasNode, to: CanvasNode, self: boolean): string {
  const fmt = (n:number) => Math.round(n * 100) / 100;
  if (self) {
    const x=from.x+from.width-22,y=from.y;
    return `M ${fmt(x)} ${fmt(y)} C ${fmt(x+42)} ${fmt(y-45)}, ` +
      `${fmt(x-12)} ${fmt(y-48)}, ${fmt(x-24)} ${fmt(y+5)}`;
  }
  const sx=from.x+from.width, sy=from.y+from.height/2;
  const ex=to.x, ey=to.y+to.height/2;
  if (ex > sx+18) {
    const offset=Math.max(30, Math.min(110, (ex-sx)/2));
    return `M ${fmt(sx)} ${fmt(sy)} C ${fmt(sx+offset)} ${fmt(sy)}, `+
      `${fmt(ex-offset)} ${fmt(ey)}, ${fmt(ex)} ${fmt(ey)}`;
  }
  const lane=Math.min(sy,ey)-56;
  return `M ${fmt(sx)} ${fmt(sy)} C ${fmt(sx+68)} ${fmt(lane)}, `+
    `${fmt(ex-68)} ${fmt(lane)}, ${fmt(ex)} ${fmt(ey)}`;
}

/**
 * Draw the bounded observed graph without file access or interaction effects.
 * Focus traversal and aggregate grouping always occur before layout and
 * output limits. Hidden graph edges cannot imply absent dependencies.
 */
export function buildWorkspaceArchitectureCanvas(
  architecture: WorkspaceArchitecture, input: Partial<CanvasOptions> = {},
): CanvasGraph {
  const options = normalize(input);
  const allNodes = candidateNodes(architecture,options.level);
  const nodeIds = new Set(allNodes.map(node=>node.id));
  const candidates = candidateEdges(architecture,options);
  const grouped = aggregate(candidates.edges.filter(edge=>nodeIds.has(edge.from)&&nodeIds.has(edge.to)));
  const focusValid = !options.focusId || nodeIds.has(options.focusId);
  const distances = reachable(allNodes,grouped,options.focusId,options);
  const selected = allNodes.filter(node=>distances.has(node.id))
    .sort((a,b)=>(distances.get(a.id)??0)-(distances.get(b.id)??0)||compareText(a.id,b.id));
  const bounded = selected.slice(0,options.maxNodes);
  const allowed = new Set(bounded.map(node=>node.id));
  const related = grouped.filter(edge=>allowed.has(edge.from)&&allowed.has(edge.to));
  const limitedEdges = related.slice(0,options.maxEdges);
  const omittedNodes = selected.length-bounded.length;
  const omittedEdges = related.length-limitedEdges.length;
  const scc = components(bounded.map(node=>node.id),limitedEdges);
  const layers = topologicalLayers(scc.components.length,limitedEdges,scc.byNode);
  const layerGroups = new Map<number, CandidateNode[]>();
  for (const node of bounded) {
    const component = scc.byNode.get(node.id)!;
    const layer = Math.min(MAX_CANVAS_COLUMNS-1,layers[component]??0);
    const group = layerGroups.get(layer);
    if (group) group.push(node); else layerGroups.set(layer,[node]);
  }
  for (const group of layerGroups.values()) group.sort((a,b)=>{
    const ca=scc.byNode.get(a.id)??0,cb=scc.byNode.get(b.id)??0;
    return ca-cb||compareText(a.id,b.id);
  });
  const offsets = new Map<number,number>();
  let columnOffset=0;
  for (const layer of [...layerGroups.keys()].sort((a,b)=>a-b)) {
    offsets.set(layer,columnOffset);
    columnOffset+=Math.ceil((layerGroups.get(layer)?.length??0)/MAX_CANVAS_NODES_PER_COLUMN);
  }
  const sourceEdgeCounts = new Map<string,{incoming:number;outgoing:number}>();
  for (const edge of limitedEdges) {
    const source=sourceEdgeCounts.get(edge.from)??{incoming:0,outgoing:0};
    source.outgoing+=edge.count;sourceEdgeCounts.set(edge.from,source);
    const target=sourceEdgeCounts.get(edge.to)??{incoming:0,outgoing:0};
    target.incoming+=edge.count;sourceEdgeCounts.set(edge.to,target);
  }
  const cyclicComponents = new Set<number>();
  scc.components.forEach((group,index)=>{
    if (group.length>1||limitedEdges.some(edge=>edge.from===edge.to&&group.includes(edge.from)))
      cyclicComponents.add(index);
  });
  const resultNodes: CanvasNode[]=[];
  for (const [layer,group] of [...layerGroups.entries()].sort((a,b)=>a[0]-b[0])) {
    for (let index=0;index<group.length;index++) {
      const item=group[index]!;
      const column=(offsets.get(layer)??0)+Math.floor(index/MAX_CANVAS_NODES_PER_COLUMN);
      const lane=index%MAX_CANVAS_NODES_PER_COLUMN;
      const text=shortened(item.label);
      const counts=sourceEdgeCounts.get(item.id)??{incoming:0,outgoing:0};
      const sccId=scc.byNode.get(item.id)!;
      resultNodes.push(Object.freeze({
        id:item.id,label:text.text,truncatedLabel:text.truncated,
        kind:item.kind,moduleId:item.moduleId,risk:item.risk,
        depth: options.focusId && focusValid ? distances.get(item.id)??null : null,
        layer,column,lane,
        x:CANVAS_PADDING+column*(CANVAS_NODE_WIDTH+CANVAS_HORIZONTAL_GAP),
        y:CANVAS_PADDING+lane*(CANVAS_NODE_HEIGHT+CANVAS_VERTICAL_GAP),
        width:CANVAS_NODE_WIDTH,height:CANVAS_NODE_HEIGHT,
        selfLoop:limitedEdges.some(edge=>edge.from===item.id&&edge.to===item.id),
        cyclic:cyclicComponents.has(sccId),incoming:counts.incoming,outgoing:counts.outgoing,
      }));
    }
  }
  resultNodes.sort((a,b)=>a.column-b.column||a.lane-b.lane||compareText(a.id,b.id));
  const geometry = new Map(resultNodes.map(node=>[node.id,node]));
  const resultEdges: CanvasEdge[] = limitedEdges.map(edge=>Object.freeze({
    id:edge.id,kind:edge.kind,from:edge.from,to:edge.to,
    ambiguous:edge.ambiguous,count:edge.count,
    sourceIds:Object.freeze([...edge.sourceIds]),
    path:edgePath(geometry.get(edge.from)!,geometry.get(edge.to)!,edge.from===edge.to),
    cycleEdge:scc.byNode.get(edge.from)===scc.byNode.get(edge.to),
  }));
  const width = Math.max(360,CANVAS_PADDING*2+Math.max(1,columnOffset)*
    (CANVAS_NODE_WIDTH+CANVAS_HORIZONTAL_GAP)-CANVAS_HORIZONTAL_GAP);
  const height = Math.max(180,CANVAS_PADDING*2+Math.max(1,...resultNodes.map(node=>node.lane+1))*
    (CANVAS_NODE_HEIGHT+CANVAS_VERTICAL_GAP)-CANVAS_VERTICAL_GAP);
  const warnings: string[]=[];
  if (!architecture.summary.complete)
    warnings.push('The architecture capture has incomplete lexical coverage.');
  if (!focusValid) warnings.push('The selected focus is no longer a known graph entity; showing the unfiltered capture.');
  if (options.level==='functions'&&options.mode==='imports')
    warnings.push('Module import observations are not function-to-function edges. Select module view for imports.');
  if (candidates.unresolved)
    warnings.push(`${candidates.unresolved} unresolved import observations have no drawable target.`);
  if (candidates.excluded)
    warnings.push(`${candidates.excluded} ambiguous call candidates were excluded by the current settings.`);
  if (omittedNodes||omittedEdges)
    warnings.push(`Graph display is bounded: ${omittedNodes} nodes and ${omittedEdges} edges omitted.`);
  if (layers.some(layer=>layer>=MAX_CANVAS_COLUMNS))
    warnings.push('Long dependency chains were compressed into the last visible layer.');
  const complete = !(options.level==='functions'&&options.mode==='imports') &&
    architecture.summary.complete && focusValid &&
    !omittedNodes&&!omittedEdges && candidates.excluded===0 && candidates.unresolved===0;
  return Object.freeze({
    generation: architecture.generation,level:options.level,mode:options.mode,
    focusId: focusValid ? options.focusId : null,width,height,
    nodes:Object.freeze(resultNodes),edges:Object.freeze(resultEdges),
    sourceNodes:allNodes.length,sourceEdges:grouped.length,
    omittedNodes,omittedEdges,unresolvedImports:candidates.unresolved,
    excludedAmbiguousCalls:candidates.excluded,complete,
    warnings:Object.freeze(warnings),
  });
}

export function canvasSummary(graph: CanvasGraph): string {
  return `${graph.nodes.length} visible ${graph.level} · ${graph.edges.length} visible `+
    `edge groups · ${graph.omittedNodes} omitted nodes · ${graph.omittedEdges} omitted edges`+
    (graph.complete?' · bounded capture complete':' · incomplete observation');
}

export function canvasNodeDetail(graph: CanvasGraph,id:string): string | null {
  const node=graph.nodes.find(item=>item.id===id);
  if (!node) return null;
  return `${node.label} · ${node.kind} · risk ${node.risk} · `+
    `${node.incoming} observed incoming and ${node.outgoing} outgoing edges`+
    (node.cyclic?' · cyclic component':'')+
    (node.depth!==null?` · ${node.depth} hops from focus`:'');
}
