import {
  MAX_IMPORT_GRAPH_EDGES, MAX_IMPORT_GRAPH_SOURCES,
  type ScarpSourceImport, type SourceImportGraph,
} from './sourceImports';

interface ObservedSource {
  readonly id: string;
  readonly name: string;
}
export interface ImportHop {
  readonly from: ObservedSource;
  readonly to: ObservedSource;
  readonly line: number;
  readonly column: number;
}
export interface ImpactRoute {
  readonly source: ObservedSource;
  readonly steps: readonly ImportHop[];
}
export interface ObservedImportImpact {
  readonly focus: ObservedSource;
  readonly prerequisites: readonly ImpactRoute[];
  readonly dependents: readonly ImpactRoute[];
  readonly cycleMembers: readonly ObservedSource[];
  readonly directPrerequisites: number;
  readonly directDependents: number;
  readonly deferredOrUnresolved: number;
  readonly partial: boolean;
}

interface Adjacency {
  forward: Map<string, readonly ImportHop[]>;
  reverse: Map<string, readonly ImportHop[]>;
}

function textOrder(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function compareSource(a: ObservedSource, b: ObservedSource): number {
  return textOrder(a.name, b.name) || textOrder(a.id, b.id);
}
function strictlyEarlier(a: ImportHop, b: ImportHop): boolean {
  return a.line < b.line || (a.line === b.line && a.column < b.column);
}
function recognized(edge: ScarpSourceImport): boolean {
  return edge.status === 'open' && edge.targetDocumentId !== null &&
    Number.isSafeInteger(edge.line) && edge.line > 0 &&
    Number.isSafeInteger(edge.column) && edge.column > 0;
}
function adjacency(links: Iterable<ImportHop>): Adjacency {
  const outbound = new Map<string, ImportHop[]>();
  const inbound = new Map<string, ImportHop[]>();
  for (const link of links) {
    let out = outbound.get(link.from.id);
    if (!out) outbound.set(link.from.id, out = []);
    let into = inbound.get(link.to.id);
    if (!into) inbound.set(link.to.id, into = []);
    out.push(link); into.push(link);
  }
  for (const edges of outbound.values()) edges.sort((a,b) => compareSource(a.to,b.to));
  for (const edges of inbound.values()) edges.sort((a,b) => compareSource(a.from,b.from));
  return { forward: outbound, reverse: inbound };
}

interface Visit {
  readonly source: ObservedSource;
  readonly distance: number;
  readonly previous: ImportHop | null;
}
function walk(focus: ObservedSource, graph: Adjacency, reversed: boolean): Map<string, Visit> {
  const lookup = reversed ? graph.reverse : graph.forward;
  const reached = new Map<string, Visit>([[focus.id, { source: focus, distance: 0, previous: null }]]);
  const queue = [focus.id];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor];
    const visit = reached.get(id)!;
    for (const step of lookup.get(id) ?? []) {
      const next = reversed ? step.from : step.to;
      if (reached.has(next.id)) continue;
      reached.set(next.id, { source: next, distance: visit.distance + 1, previous: step });
      queue.push(next.id);
    }
  }
  return reached;
}

/** Steps always point in real import direction. Reverse traversal therefore
 * shows importer -> ... -> active, while prerequisites show active -> ... -> imported.
 */
function routes(reached: Map<string, Visit>, reversed: boolean): ImpactRoute[] {
  const ordered = [...reached.values()].filter(item => item.distance > 0)
    .sort((a,b) => a.distance - b.distance || compareSource(a.source,b.source));
  return ordered.map(visit => {
    const steps: ImportHop[] = [];
    let current = visit;
    while (current.previous) {
      const step = current.previous;
      steps.push(step);
      current = reached.get((reversed ? step.to : step.from).id)!;
    }
    if (!reversed) steps.reverse();
    return { source: visit.source, steps };
  });
}

/** Only relationships already matched to open Explorer members are traversed.
 * Server/disk reads, compiler resolution and inference about closed sources
 * are deliberately absent. Bounds match those used by the underlying scan.
 */
export function observedImportImpact(
  known: SourceImportGraph, focusId: string | null,
): ObservedImportImpact | null {
  if (focusId === null) return null;
  const sources = new Map<string, ObservedSource>();
  const duplicated = new Set<string>();
  let partial = known.limited;
  let deferredOrUnresolved = 0;
  if (known.nodes.length > MAX_IMPORT_GRAPH_SOURCES || known.edges.length > MAX_IMPORT_GRAPH_EDGES) {
    partial = true;
  }
  for (const node of known.nodes.slice(0, MAX_IMPORT_GRAPH_SOURCES)) {
    if (node.incomplete) partial = true;
    if (sources.has(node.documentId)) duplicated.add(node.documentId);
    else sources.set(node.documentId, { id: node.documentId, name: node.sourceName });
  }
  for (const id of duplicated) sources.delete(id);
  if (duplicated.size !== 0) partial = true;
  const focus = sources.get(focusId);
  if (!focus) return null;

  const distinct = new Map<string, Map<string, ImportHop>>();
  for (const edge of known.edges.slice(0, MAX_IMPORT_GRAPH_EDGES)) {
    if (!recognized(edge)) {
      // Self edges are already visible in the imports panel. They are not
      // evidence of a dependency on another buffer.
      if (edge.status !== 'self') deferredOrUnresolved++;
      continue;
    }
    const from = sources.get(edge.documentId), to = sources.get(edge.targetDocumentId!);
    if (!from || !to) { partial = true; deferredOrUnresolved++; continue; }
    if (from.id === to.id) continue;
    let links = distinct.get(from.id);
    if (!links) distinct.set(from.id, links = new Map());
    const hop = { from, to, line: edge.line, column: edge.column };
    const prior = links.get(to.id);
    if (!prior || strictlyEarlier(hop,prior)) links.set(to.id,hop);
  }
  const pairGraph = adjacency([...distinct.values()].flatMap(links => [...links.values()]));
  const outward = walk(focus,pairGraph,false);
  const inward = walk(focus,pairGraph,true);
  const cycleMembers = [...outward.values()]
    .filter(v => v.source.id !== focusId && inward.has(v.source.id))
    .map(v => v.source).sort(compareSource);
  return {
    focus, prerequisites: routes(outward,false), dependents: routes(inward,true),
    cycleMembers, partial, deferredOrUnresolved,
    directPrerequisites: pairGraph.forward.get(focusId)?.length ?? 0,
    directDependents: pairGraph.reverse.get(focusId)?.length ?? 0,
  };
}
