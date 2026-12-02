import type { CanvasEdge, CanvasGraph, CanvasNode } from './workspaceArchitectureGraphCanvas';

/** Portable, non-executable graph descriptions, never read or write files. */
export const MAX_CANVAS_EXPORT_UNITS = 256 * 1024;
export const CANVAS_EXPORT_FORMATS = ['svg', 'json', 'csv', 'markdown'] as const;
export type CanvasExportFormat = typeof CANVAS_EXPORT_FORMATS[number];
export interface CanvasExportResult {
  readonly format: CanvasExportFormat;
  readonly text: string;
  readonly nodeRows: number;
  readonly edgeRows: number;
  readonly warning: string | null;
  readonly complete: boolean;
}
export interface CanvasExportOptions {
  readonly includeInternalIds: boolean;
  readonly maxUnits: number;
}
export const DEFAULT_CANVAS_EXPORT_OPTIONS: CanvasExportOptions = Object.freeze({
  includeInternalIds: false,
  maxUnits: MAX_CANVAS_EXPORT_UNITS,
});

function safe(value: unknown): string {
  const text=String(value??'');
  let output='';
  for (let index=0;index<text.length;index++) {
    const ch=text.charCodeAt(index);
    if (ch>=0xd800&&ch<=0xdbff) {
      const next=text.charCodeAt(index+1);
      if (next>=0xdc00&&next<=0xdfff) { output+=text.slice(index,index+2);index++; }
      else output+='�';
    } else if (ch>=0xdc00&&ch<=0xdfff) output+='�';
    else if (ch<32&&ch!==9&&ch!==10&&ch!==13||ch===127||
             ch>=0x202a&&ch<=0x202e||ch>=0x2066&&ch<=0x2069||
             ch===0x061c||ch===0x200e||ch===0x200f)
      output+='\\u'+ch.toString(16).padStart(4,'0');
    else output+=text[index];
  }
  return output;
}
function xml(value: unknown): string {
  return safe(value).replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
}
function md(value: unknown): string {
  return safe(value).replace(/\\/g,'\\\\').replace(/\|/g,'\\|')
    .replace(/\r?\n/g,' ').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function csv(value: unknown): string {
  const text=safe(value).replace(/\r?\n/g,' ');
  const guarded=/^\s*[=+\-@]/.test(text)?"'"+text:text;
  return /[",\r\n]/.test(guarded)?'"'+guarded.replace(/"/g,'""')+'"':guarded;
}
function number(value: number): string {
  if (!Number.isFinite(value)||value<0||value>1e7) return '0';
  return String(Math.round(value*100)/100);
}
function svgPath(value: string): string {
  // Graph paths are computed internally; this also defends public callers
  // passing untrusted strings to the pure export function.
  return /^[-0-9. ,MC]+$/.test(value)&&value.length<=300 ? value : '';
}
function aliasMap(graph: CanvasGraph, includeIds: boolean): Map<string,string> {
  return new Map(graph.nodes.map((node,index)=>[
    node.id,includeIds ? safe(node.id).slice(0,4096) : 'node-'+(index+1),
  ]));
}
function alias(id: string, lookup: Map<string,string>): string { return lookup.get(id)??'(omitted)'; }
function nodeRows(graph: CanvasGraph, lookup: Map<string,string>) {
  return graph.nodes.map(node=>({
    id:alias(node.id,lookup),label:safe(node.label),kind:node.kind,
    risk:node.risk,cyclic:node.cyclic,depth:node.depth,
    incoming:node.incoming,outgoing:node.outgoing,
    x:node.x,y:node.y,width:node.width,height:node.height,
  }));
}
function edgeRows(graph: CanvasGraph, lookup: Map<string,string>) {
  return graph.edges.map(edge=>({
    from:alias(edge.from,lookup),to:alias(edge.to,lookup),kind:edge.kind,
    ambiguous:edge.ambiguous,cyclic:edge.cycleEdge,count:edge.count,
  }));
}
function svgNode(node: CanvasNode, id: string): string {
  const severity=node.risk==='critical'?'#fee2e2':node.risk==='high'?'#ffedd5':
    node.risk==='medium'?'#fef9c3':'#eff6ff';
  const stroke=node.cyclic?'#be123c':'#64748b';
  return [
    `<g aria-label="${xml(node.label+' · '+node.kind)}" class="node">`,
    `<title>${xml(id+' · '+node.label+' · risk '+node.risk)}</title>`,
    `<rect x="${number(node.x)}" y="${number(node.y)}" `+
      `width="${number(node.width)}" height="${number(node.height)}" `+
      `rx="9" fill="${severity}" stroke="${stroke}" stroke-width="${node.cyclic?2:1}"/>`,
    `<text x="${number(node.x+12)}" y="${number(node.y+25)}" `+
      `font-size="13" fill="#111827">${xml(node.label)}</text>`,
    `<text x="${number(node.x+12)}" y="${number(node.y+47)}" `+
      `font-size="11" fill="#334155">${xml(node.kind+' · '+node.risk+` · ${node.incoming} in / ${node.outgoing} out`)}</text>`,
    '</g>',
  ].join('');
}
function svgEdge(edge: CanvasEdge, lookup: Map<string,string>): string {
  const path=svgPath(edge.path);
  if (!path) return '';
  const stroke=edge.ambiguous?'#b45309':edge.kind==='import'?'#2563eb':'#059669';
  return `<g class="edge"><title>${xml(`${alias(edge.from,lookup)} → ${alias(edge.to,lookup)} · ${edge.kind}`+
    `${edge.ambiguous?' · uncertain':''} · ${edge.count} observations`)}</title>`+
    `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="${edge.count>1?2.5:1.6}" `+
    `${edge.ambiguous?'stroke-dasharray="5 4" ':''}marker-end="url(#architecture-arrow)"/></g>`;
}
function renderSvg(graph:CanvasGraph,lookup:Map<string,string>):string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${number(graph.width)} ${number(graph.height)}" `+
      `role="img" aria-label="Observed Scarp architecture dependencies">`,
    `<title>Scarp Studio bounded ${xml(graph.level)} graph</title>`,
    `<desc>${xml('Read-only lexical candidate graph. No compiler-resolved dependencies are asserted. '+
      graph.warnings.join(' '))}</desc>`,
    '<defs><marker id="architecture-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">'+
      '<path d="M 0 0 L 6 3 L 0 6" fill="none" stroke="#64748b"/></marker></defs>',
    ...graph.edges.map(edge=>svgEdge(edge,lookup)),
    ...graph.nodes.map(node=>svgNode(node,alias(node.id,lookup))),
    '</svg>',
  ].join('\n');
}
function renderJson(graph:CanvasGraph,lookup:Map<string,string>):string {
  return JSON.stringify({
    schema:'scarp-studio-architecture-canvas/1',
    scope:'bounded-lexical-source-observation',
    level:graph.level,mode:graph.mode,complete:graph.complete,
    focus:graph.focusId?alias(graph.focusId,lookup):null,
    width:graph.width,height:graph.height,
    omittedNodes:graph.omittedNodes,omittedEdges:graph.omittedEdges,
    unresolvedImports:graph.unresolvedImports,
    excludedAmbiguousCalls:graph.excludedAmbiguousCalls,
    warnings:graph.warnings.map(safe),
    nodes:nodeRows(graph,lookup),edges:edgeRows(graph,lookup),
  },null,2);
}
function renderCsv(graph:CanvasGraph,lookup:Map<string,string>):string {
  const names=['type','id','label','kind','risk','from','to','count','ambiguous','cyclic'];
  const rows:string[][]=[names];
  for(const node of graph.nodes)rows.push([
    'node',alias(node.id,lookup),node.label,node.kind,node.risk,'','',
    String(node.incoming+node.outgoing),'',String(node.cyclic),
  ]);
  for(const edge of graph.edges)rows.push([
    'edge','','',edge.kind,'',alias(edge.from,lookup),alias(edge.to,lookup),
    String(edge.count),String(edge.ambiguous),String(edge.cycleEdge),
  ]);
  return rows.map(row=>row.map(csv).join(',')).join('\n');
}
function renderMarkdown(graph:CanvasGraph,lookup:Map<string,string>):string {
  const rows=[
    '# Scarp Studio — observed architecture graph',
    '',
    '> Bounded lexical observations; not compiler-resolved dependency proof.',
    '',
    `${graph.nodes.length} visible nodes · ${graph.edges.length} edge groups`,
    '',
    '## Nodes','',
    '| ID | Label | Kind | Risk | Incoming | Outgoing |',
    '| --- | --- | --- | --- | ---: | ---: |',
    ...graph.nodes.map(node=>`| ${md(alias(node.id,lookup))} | ${md(node.label)} | `+
      `${md(node.kind)} | ${md(node.risk)} | ${node.incoming} | ${node.outgoing} |`),
    '', '## Observed edges','',
    '| From | To | Type | Count | Confidence |',
    '| --- | --- | --- | ---: | --- |',
    ...graph.edges.map(edge=>`| ${md(alias(edge.from,lookup))} | ${md(alias(edge.to,lookup))} | `+
      `${md(edge.kind)} | ${edge.count} | ${edge.ambiguous?'ambiguous lexical candidate':'bounded lexical candidate'} |`),
    '', '## Coverage notes','',
    ...graph.warnings.map(warning=>'- '+md(warning)),
  ];
  return rows.join('\n');
}

/**
 * Exports are complete or rejected. Cutting a string mid-SVG tag, JSON value,
 * CSV row, or Markdown table would silently produce misleading artifacts.
 * Internal source IDs are deliberately replaced by stable display aliases
 * unless the user explicitly enables the full-ID option.
 */
export function exportWorkspaceArchitectureCanvas(
  graph: CanvasGraph,
  format: CanvasExportFormat,
  input: Partial<CanvasExportOptions> = {},
): CanvasExportResult {
  if (!CANVAS_EXPORT_FORMATS.includes(format)) throw new Error('Unsupported graph export format.');
  const includeIds=input.includeInternalIds === true;
  const limit=Number.isSafeInteger(input.maxUnits)?Math.max(0,Math.min(MAX_CANVAS_EXPORT_UNITS,input.maxUnits!)):
    MAX_CANVAS_EXPORT_UNITS;
  const lookup=aliasMap(graph,includeIds);
  const result=format==='svg'?renderSvg(graph,lookup):format==='json'?renderJson(graph,lookup):
    format==='csv'?renderCsv(graph,lookup):renderMarkdown(graph,lookup);
  if (result.length>limit) return Object.freeze({
    format,text:'',nodeRows:0,edgeRows:0,complete:false,
    warning:`The complete ${format.toUpperCase()} graph exceeds the selected output size limit.`,
  });
  return Object.freeze({
    format,text:result,nodeRows:graph.nodes.length,edgeRows:graph.edges.length,
    complete:graph.complete,
    warning:graph.complete?null:'Graph is incomplete within bounded lexical source observations.',
  });
}

export function canvasExportFilename(format:CanvasExportFormat):string {
  return 'scarp-architecture-observed-graph.'+(format==='markdown'?'md':format);
}
