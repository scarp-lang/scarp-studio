import { describe, expect, it } from 'vitest';
import type { WorkspaceArchitecture } from './workspaceArchitecture';
import {
  buildWorkspaceArchitectureCanvas,
  canvasNodeDetail,
  canvasSummary,
  MAX_CANVAS_NODES,
  MAX_CANVAS_EDGES,
} from './workspaceArchitectureGraphCanvas';
import {
  CANVAS_EXPORT_FORMATS,
  canvasExportFilename,
  exportWorkspaceArchitectureCanvas,
  MAX_CANVAS_EXPORT_UNITS,
} from './workspaceArchitectureGraphExport';

function fixture(): WorkspaceArchitecture {
  return {
    generation: 'gen-1',
    modules: [
      { id: 'a', documentId: 'doc-a', name: 'main.srp', listedName: 'main.srp', incomplete: false, functionIds: ['a1'] },
      { id: 'b', documentId: 'doc-b', name: 'service.srp', listedName: 'src/service.srp', incomplete: false, functionIds: ['b1','b2'] },
      { id: 'c', documentId: 'doc-c', name: 'util.srp', listedName: 'src/util.srp', incomplete: false, functionIds: ['c1'] },
      { id: 'd', documentId: 'doc-d', name: 'extra.srp', listedName: 'extras/extra.srp', incomplete: true, functionIds: [] },
    ],
    symbols: [
      { id: 'a1', moduleId: 'a', kind: 'function', name: 'main' },
      { id: 'b1', moduleId: 'b', kind: 'function', name: 'load' },
      { id: 'b2', moduleId: 'b', kind: 'function', name: 'helper' },
      { id: 'c1', moduleId: 'c', kind: 'function', name: 'normalize' },
      { id: 'record', moduleId: 'c', kind: 'record', name: 'Payload' },
    ],
    importEdges: [
      { id: 'import-ab', fromModuleId: 'a', toModuleId: 'b', status: 'open', specifier: 'src/service.srp' },
      { id: 'import-bc', fromModuleId: 'b', toModuleId: 'c', status: 'listed', specifier: 'util.srp' },
      { id: 'import-ca', fromModuleId: 'c', toModuleId: 'a', status: 'open', specifier: 'main.srp' },
      { id: 'missing', fromModuleId: 'd', toModuleId: null, status: 'missing', specifier: 'not-found.srp' },
    ],
    callEdges: [
      { id: 'call-ab1', fromModuleId: 'a', toModuleId: 'b', fromSymbolId: 'a1', toSymbolId: 'b1', status: 'workspace-unique' },
      { id: 'call-ab2', fromModuleId: 'a', toModuleId: 'b', fromSymbolId: 'a1', toSymbolId: 'b1', status: 'workspace-unique' },
      { id: 'call-bb', fromModuleId: 'b', toModuleId: 'b', fromSymbolId: 'b1', toSymbolId: 'b2', status: 'same-source-unique' },
      { id: 'call-ca', fromModuleId: 'c', toModuleId: 'a', fromSymbolId: 'c1', toSymbolId: 'a1', status: 'multiple-candidates' },
      { id: 'call-top', fromModuleId: 'd', toModuleId: 'b', fromSymbolId: null, toSymbolId: 'b2', status: 'index-incomplete' },
    ],
    hotspots: [
      { id: 'a', kind: 'module', risk: 'high', label: 'Main hotspot', score: 50 },
      { id: 'b1', kind: 'symbol', risk: 'critical', label: 'Load hotspot', score: 65 },
    ],
    cycles: [], callSites: [], summary: { complete: true },
  } as unknown as WorkspaceArchitecture;
}
function graph(input: Partial<Parameters<typeof buildWorkspaceArchitectureCanvas>[1]> = {}) {
  return buildWorkspaceArchitectureCanvas(fixture(), input);
}

describe('deterministic lexical architecture graph layout', () => {
  it('shows only actual observed modules', () => {
    const result = graph();
    expect(result.nodes.map(item=>item.id).sort()).toEqual(['a','b','c','d']);
    expect(result.nodes.every(item=>item.kind==='module')).toBe(true);
  });
  it('contains import and call edges in combined mode', () => {
    const result = graph();
    expect(result.edges.some(item=>item.kind==='import')).toBe(true);
    expect(result.edges.some(item=>item.kind==='call')).toBe(true);
  });
  it('does not invent a target for unresolved imports', () => {
    const result = graph();
    expect(result.unresolvedImports).toBe(1);
    expect(result.edges.some(edge=>edge.sourceIds.includes('missing'))).toBe(false);
  });
  it('reports lexical incompleteness explicitly', () => {
    const result = graph();
    expect(result.complete).toBe(false);
    expect(result.warnings.join(' ')).toContain('unresolved');
  });
  it('contains only import edges in import mode', () => {
    expect(graph({mode:'imports'}).edges.every(edge=>edge.kind==='import')).toBe(true);
  });
  it('contains only calls in calls mode', () => {
    const result = graph({mode:'calls'});
    expect(result.edges.every(edge=>edge.kind==='call')).toBe(true);
  });
  it('suppresses function graph import edges instead of claiming they are calls', () => {
    const result = graph({level:'functions',mode:'imports'});
    expect(result.edges).toHaveLength(0);
    expect(result.complete).toBe(false);
    expect(result.warnings.join(' ')).toContain('function-to-function');
  });
  it('uses only lexical functions for function-level nodes', () => {
    const result=graph({level:'functions'});
    expect(result.nodes).toHaveLength(4);
    expect(result.nodes.some(item=>item.id==='record')).toBe(false);
  });
  it('drops a call lacking enclosing function in function mode only', () => {
    const result=graph({level:'functions',mode:'calls'});
    expect(result.edges.some(edge=>edge.sourceIds.includes('call-top'))).toBe(false);
    expect(graph({level:'modules',mode:'calls'}).edges.some(edge=>edge.sourceIds.includes('call-top'))).toBe(true);
  });
  it('aggregates repeated module calls without losing their count', () => {
    const result=graph({mode:'calls'});
    const edge=result.edges.find(item=>item.kind==='call'&&item.from==='a'&&item.to==='b');
    expect(edge?.count).toBe(2);
    expect(edge?.sourceIds).toContain('call-ab1');
    expect(edge?.sourceIds).toContain('call-ab2');
  });
  it('marks ambiguous calls without pretending they are resolved', () => {
    const result=graph({mode:'calls'});
    expect(result.edges.find(item=>item.from==='c'&&item.to==='a')?.ambiguous).toBe(true);
  });
  it('excludes ambiguous call candidates on request', () => {
    const result=graph({mode:'calls',includeAmbiguousCalls:false});
    expect(result.excludedAmbiguousCalls).toBe(2);
    expect(result.edges.some(edge=>edge.sourceIds.includes('call-ca'))).toBe(false);
    expect(result.complete).toBe(false);
  });
  it('calculates stable positions and paths', () => {
    const a=graph(),b=graph();
    expect(a).toEqual(b);
    expect(a.nodes.every(node=>node.x>=0&&node.y>=0&&node.width>0&&node.height>0)).toBe(true);
    expect(a.edges.every(edge=>edge.path.startsWith('M '))).toBe(true);
  });
  it('never places two nodes at the same location', () => {
    const result=graph();
    const coordinates=result.nodes.map(node=>`${node.x},${node.y}`);
    expect(new Set(coordinates).size).toBe(coordinates.length);
  });
  it('keeps nodes inside declared bounding box', () => {
    const result=graph();
    expect(result.nodes.every(node=>node.x+node.width<=result.width&&node.y+node.height<=result.height)).toBe(true);
  });
  it('recognizes import cycles as cyclic components', () => {
    const result=graph({mode:'imports'});
    expect(result.nodes.filter(node=>node.cyclic).map(node=>node.id).sort()).toEqual(['a','b','c']);
    expect(result.edges.every(edge=>edge.cycleEdge)).toBe(true);
  });
  it('recognizes function self edges as cycles', () => {
    const a=fixture() as unknown as {callEdges: any[]};
    a.callEdges.push({ id:'self',fromModuleId:'a',toModuleId:'a',fromSymbolId:'a1',toSymbolId:'a1',status:'same-source-unique' });
    const result=buildWorkspaceArchitectureCanvas(a as unknown as WorkspaceArchitecture,{level:'functions',mode:'calls'});
    expect(result.nodes.find(node=>node.id==='a1')?.selfLoop).toBe(true);
    expect(result.edges.find(edge=>edge.sourceIds.includes('self'))?.cycleEdge).toBe(true);
  });
  it('tracks critical and high risk node annotations separately', () => {
    expect(graph().nodes.find(node=>node.id==='a')?.risk).toBe('high');
    expect(graph({level:'functions'}).nodes.find(node=>node.id==='b1')?.risk).toBe('critical');
  });
  it('focuses on a bounded outgoing dependency neighborhood', () => {
    const result=graph({mode:'imports',focusId:'a',direction:'outgoing',maxDepth:1});
    expect(result.nodes.map(node=>node.id)).toEqual(['a','b']);
    expect(result.nodes.find(node=>node.id==='b')?.depth).toBe(1);
  });
  it('focuses incoming links without showing unreachable modules', () => {
    const result=graph({mode:'imports',focusId:'b',direction:'incoming',maxDepth:1});
    expect(result.nodes.map(node=>node.id)).toEqual(['a','b']);
  });
  it('focuses both directions when requested', () => {
    const result=graph({mode:'imports',focusId:'b',direction:'both',maxDepth:1});
    expect(result.nodes.map(node=>node.id)).toEqual(['a','b','c']);
  });
  it('does not silently accept an unknown focus', () => {
    const result=graph({focusId:'unknown'});
    expect(result.focusId).toBeNull();
    expect(result.warnings.join(' ')).toContain('no longer');
  });
  it('clamps a negative depth and an oversized node budget', () => {
    const result=graph({focusId:'a',maxDepth:-100,maxNodes:99999});
    expect(result.nodes.length).toBeLessThan(MAX_CANVAS_NODES);
    expect(result.nodes.length).toBeGreaterThan(0);
  });
  it('honors a one-node cap while preserving omission metadata', () => {
    const result=graph({maxNodes:1});
    expect(result.nodes).toHaveLength(1);
    expect(result.omittedNodes).toBe(3);
    expect(result.complete).toBe(false);
  });
  it('honors an edge cap after deterministic grouping', () => {
    const result=graph({maxEdges:1});
    expect(result.edges).toHaveLength(1);
    expect(result.omittedEdges).toBeGreaterThan(0);
  });
  it('returns meaningful labels and node details', () => {
    const result=graph();
    expect(canvasNodeDetail(result,'a')).toContain('risk high');
    expect(canvasNodeDetail(result,'missing')).toBeNull();
    expect(canvasSummary(result)).toContain('visible modules');
  });
  it('produces a safe empty canvas if there are no known nodes', () => {
    const source={...fixture(),modules:[],symbols:[],importEdges:[],callEdges:[]};
    const result=buildWorkspaceArchitectureCanvas(source as WorkspaceArchitecture);
    expect(result.nodes).toHaveLength(0);
    expect(result.edges).toHaveLength(0);
    expect(result.width).toBeGreaterThan(0);
  });
  it('avoids layout overflow with many disconnected modules', () => {
    const source={...fixture(),
      modules:Array.from({length:100},(_,i)=>({id:'module-'+i,documentId:'d'+i,name:'m'+i+'.srp',listedName:'m'+i+'.srp',incomplete:false,functionIds:[]})),
      symbols:[],importEdges:[],callEdges:[],hotspots:[]};
    const result=buildWorkspaceArchitectureCanvas(source as unknown as WorkspaceArchitecture);
    expect(result.nodes).toHaveLength(MAX_CANVAS_NODES);
    expect(result.omittedNodes).toBe(28);
    expect(result.nodes.every(node=>node.x+node.width<=result.width)).toBe(true);
  });
  it('keeps the rendering deterministic across 24 reorderings of graph source arrays', () => {
    const canonical=graph();
    for(let index=0;index<24;index++) {
      const source=fixture();
      const ordered={...source,
        modules:index%2?[...source.modules].reverse():source.modules,
        importEdges:index%3?[...source.importEdges].reverse():source.importEdges,
        callEdges:index%4?[...source.callEdges].reverse():source.callEdges,
      };
      expect(buildWorkspaceArchitectureCanvas(ordered as WorkspaceArchitecture)).toEqual(canonical);
    }
  });
  it('stays within bounds for every legal node limit from 1 to 72', () => {
    for (let maxNodes=1;maxNodes<=MAX_CANVAS_NODES;maxNodes++) {
      const result=graph({maxNodes});
      expect(result.nodes.length<=maxNodes).toBe(true);
      expect(result.edges.every(edge=>result.nodes.some(node=>node.id===edge.from)&&result.nodes.some(node=>node.id===edge.to))).toBe(true);
    }
  });
  it('stays within bounds for every legal edge limit from 1 to 240', () => {
    for(let maxEdges=1;maxEdges<=MAX_CANVAS_EDGES;maxEdges++) {
      const result=graph({maxEdges});
      expect(result.edges.length<=maxEdges).toBe(true);
    }
  });
});

describe('architecture graph exports', () => {
  it('exports safe and parseable JSON', () => {
    const exported=exportWorkspaceArchitectureCanvas(graph(),'json');
    const parsed=JSON.parse(exported.text) as {nodes:unknown[];edges:unknown[];scope:string};
    expect(parsed.nodes).toHaveLength(graph().nodes.length);
    expect(parsed.edges).toHaveLength(graph().edges.length);
    expect(parsed.scope).toContain('lexical');
  });
  it('defaults to aliasing raw internal graph IDs', () => {
    const source=fixture();
    const newId='C:\\SensitivePath\\PrivateUser\\source.srp';
    const result=buildWorkspaceArchitectureCanvas({
      ...source,modules:source.modules.map(module=>module.id==='d'?{...module,id:newId}:module),
    } as WorkspaceArchitecture,{mode:'calls'});
    const json=exportWorkspaceArchitectureCanvas(result,'json');
    expect(json.text).not.toContain('SensitivePath');
    expect(json.text).toContain('node-');
  });
  it('exposes complete IDs only on explicit opt-in', () => {
    const output=exportWorkspaceArchitectureCanvas(graph(),'json',{includeInternalIds:true});
    expect(output.text).toContain('"id": "a"');
  });
  it('exports syntactically complete SVG with escaped text', () => {
    const result=graph();
    const svg=exportWorkspaceArchitectureCanvas(result,'svg');
    expect(svg.text).toContain('<svg');
    expect(svg.text).toContain('</svg>');
    expect(svg.text).toContain('<rect');
    expect(svg.text).toContain('<path');
  });
  it('does not output executable markup from an observed module label', () => {
    const source=fixture();
    const result=buildWorkspaceArchitectureCanvas({
      ...source,modules:source.modules.map(module=>module.id==='d'?{
        ...module,listedName:'<script>alert("hello")</script>'
      }:module),
    } as WorkspaceArchitecture);
    const svg=exportWorkspaceArchitectureCanvas(result,'svg');
    expect(svg.text).not.toContain('<script>');
    expect(svg.text).toContain('&lt;script&gt;');
  });
  it('removes injected path markup even when called with a malicious graph object', () => {
    const result=graph();
    const edited={...result,edges:result.edges.map((edge,index)=>index===0?{
      ...edge,path:'M 0 0" onload="alert(1)'
    }:edge)};
    expect(exportWorkspaceArchitectureCanvas(edited,'svg').text).not.toContain('onload=');
  });
  it('renders an escaped Markdown table', () => {
    const source=fixture();
    const edited=buildWorkspaceArchitectureCanvas({
      ...source,modules:source.modules.map(module=>module.id==='d'?{
        ...module,listedName:'source|pipe.srp'
      }:module),
    } as WorkspaceArchitecture);
    const output=exportWorkspaceArchitectureCanvas(edited,'markdown');
    expect(output.text).toContain('source\\|pipe.srp');
    expect(output.text).toContain('## Observed edges');
  });
  it('prevents CSV formula interpretation from graph labels', () => {
    const source=fixture();
    const edited=buildWorkspaceArchitectureCanvas({
      ...source,modules:source.modules.map(module=>module.id==='d'?{
        ...module,listedName:'=cmd(1),"quoted"'
      }:module),
    } as WorkspaceArchitecture);
    const output=exportWorkspaceArchitectureCanvas(edited,'csv');
    expect(output.text).toContain("'=cmd");
    expect(output.text).toContain('""quoted""');
  });
  it('respects the selected size cap without cutting a document in half', () => {
    for(const format of CANVAS_EXPORT_FORMATS) {
      const output=exportWorkspaceArchitectureCanvas(graph(),format,{maxUnits:1});
      expect(output.text).toBe('');
      expect(output.warning).not.toBeNull();
    }
  });
  it('never exceeds the configured maximum on normal inputs', () => {
    for(const format of CANVAS_EXPORT_FORMATS) {
      const output=exportWorkspaceArchitectureCanvas(graph(),format);
      expect(output.text.length<=MAX_CANVAS_EXPORT_UNITS).toBe(true);
      expect(output.nodeRows).toBe(graph().nodes.length);
    }
  });
  it('provides predictable safe file extension labels', () => {
    for(const format of CANVAS_EXPORT_FORMATS)
      expect(canvasExportFilename(format)).toContain(format==='markdown'?'.md':'.'+format);
  });
  it('supports all output formats without auto-running any compiler', () => {
    for(const format of CANVAS_EXPORT_FORMATS) {
      const output=exportWorkspaceArchitectureCanvas(graph(),format);
      expect(output.text.length>0).toBe(true);
      expect(output.complete).toBe(false); // unresolved source import prevents completeness.
    }
  });
});
