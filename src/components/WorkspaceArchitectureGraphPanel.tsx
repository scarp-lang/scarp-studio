import { useMemo, useState } from 'react';
import type { GraphHistoryStore } from '../model/workspaceArchitectureGraphHistory';
import { WorkspaceArchitectureGraphHistoryPanel } from './WorkspaceArchitectureGraphHistoryPanel';
import type { StudioDocument } from '../model/documents';
import {
  architectureObservedLocationTarget,
  type WorkspaceArchitecture,
} from '../model/workspaceArchitecture';
import {
  buildWorkspaceArchitectureCanvas,
  canvasNodeDetail,
  canvasSummary,
  DEFAULT_CANVAS_OPTIONS,
  type CanvasDirection,
  type CanvasLevel,
  type CanvasMode,
  type CanvasNode,
} from '../model/workspaceArchitectureGraphCanvas';
import {
  CANVAS_EXPORT_FORMATS,
  canvasExportFilename,
  exportWorkspaceArchitectureCanvas,
  type CanvasExportFormat,
} from '../model/workspaceArchitectureGraphExport';
import type { InsightNavigation } from './SourceInsightsPanel';

/** Read-only, keyboard-selectable graph of bounded lexical observations. */
export interface WorkspaceArchitectureGraphProps {
  readonly architecture: WorkspaceArchitecture;
  readonly documents: readonly StudioDocument[];
  readonly busy: boolean;
  readonly stale: boolean;
  readonly history: GraphHistoryStore;
  readonly onHistoryChange: (next: GraphHistoryStore) => void;
  readonly onNavigate: (target: InsightNavigation) => void;
}

const riskFill: Readonly<Record<string,string>> = Object.freeze({
  critical: '#fee2e2', high: '#ffedd5', medium: '#fef9c3', low: '#eff6ff', unrated: '#f1f5f9',
});
const edgeStroke: Readonly<Record<string,string>> = Object.freeze({
  import: '#2563eb', call: '#059669', ambiguous: '#b45309',
});

function GraphNodeView({node,selected,onSelect}: {
  readonly node:CanvasNode;
  readonly selected:boolean;
  readonly onSelect:(id:string)=>void;
}) {
  const foreground='#111827', border=selected?'#0f172a':node.cyclic?'#be123c':'#64748b';
  return <g role="button" tabIndex={0} aria-label={'Inspect '+node.label}
    aria-pressed={selected} onClick={() => onSelect(node.id)}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();onSelect(node.id);
      }
    }}>
    <title>{node.label} · {node.kind} · {node.risk}</title>
    <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={9}
      fill={riskFill[node.risk] ?? riskFill.unrated} stroke={border} strokeWidth={selected?3:node.cyclic?2:1} />
    <text x={node.x+12} y={node.y+25} fontSize="13" fill={foreground}>
      {node.label}
    </text>
    <text x={node.x+12} y={node.y+47} fontSize="11" fill="#334155">
      {node.kind} · {node.risk} · {node.incoming} in / {node.outgoing} out
    </text>
  </g>;
}

function formatZoom(value:number):string { return Math.round(value*100)+'%'; }

export function WorkspaceArchitectureGraphPanel({
  architecture,documents,busy,stale,history,onHistoryChange,onNavigate,
}: WorkspaceArchitectureGraphProps) {
  const [level,setLevel]=useState<CanvasLevel>('modules');
  const [mode,setMode]=useState<CanvasMode>('combined');
  const [direction,setDirection]=useState<CanvasDirection>('both');
  const [requestedFocus,setRequestedFocus]=useState('');
  const [maxDepth,setMaxDepth]=useState(DEFAULT_CANVAS_OPTIONS.maxDepth);
  const [includeAmbiguous,setIncludeAmbiguous]=useState(true);
  const [selectedId,setSelectedId]=useState('');
  const [query,setQuery]=useState('');
  const [zoom,setZoom]=useState(1);
  const [horizontal,setHorizontal]=useState(0);
  const [vertical,setVertical]=useState(0);
  const [showExport,setShowExport]=useState(false);
  const [format,setFormat]=useState<CanvasExportFormat>('svg');
  const [includeInternalIds,setIncludeInternalIds]=useState(false);

  const roots=useMemo(() => level==='modules'
    ? architecture.modules.map(item=>({id:item.id,label:item.listedName??item.name}))
    : architecture.symbols.filter(item=>item.kind==='function').map(item=>({
      id:item.id,label:(architecture.modules.find(module=>module.id===item.moduleId)?.listedName??'source')+'::'+item.name,
    })),[architecture,level]);
  const focusId=roots.some(root=>root.id===requestedFocus)?requestedFocus:null;
  const effectiveMode=level==='functions'&&mode==='imports'?'calls':mode;
  const graph=useMemo(()=>buildWorkspaceArchitectureCanvas(architecture,{
    level,mode:effectiveMode,direction,focusId,maxDepth,
    includeAmbiguousCalls:includeAmbiguous,
  }),[architecture,level,effectiveMode,direction,focusId,maxDepth,includeAmbiguous]);
  const current=graph.nodes.find(node=>node.id===selectedId)??null;
  const matching=useMemo(()=>{
    const needle=query.trim().toLocaleLowerCase().slice(0,120);
    return graph.nodes.filter(node=>!needle||node.label.toLocaleLowerCase().includes(needle) ||
      node.kind.includes(needle)||node.risk.includes(needle));
  },[graph,query]);
  const matchingIds=new Set(matching.map(item=>item.id));
  const outgoing=useMemo(()=>current?graph.edges.filter(edge=>edge.from===current.id):[],[current,graph]);
  const incoming=useMemo(()=>current?graph.edges.filter(edge=>edge.to===current.id):[],[current,graph]);
  const target=current&&current.kind==='function'&&!stale
    ? architectureObservedLocationTarget(architecture,documents,current.id):null;
  const exported=useMemo(()=>showExport&&!stale?
    exportWorkspaceArchitectureCanvas(graph,format,{includeInternalIds}):null,
    [graph,format,showExport,stale,includeInternalIds]);

  // ViewBox controls pan the graph without mutating layout or requesting
  // potentially unsafe browser-side SVG/HTML content from local source text.
  const viewportWidth=Math.max(240,graph.width/zoom);
  const viewportHeight=Math.max(160,graph.height/zoom);
  const viewX=Math.max(0,(graph.width-viewportWidth)*horizontal/100);
  const viewY=Math.max(0,(graph.height-viewportHeight)*vertical/100);
  function resetView():void { setZoom(1);setHorizontal(0);setVertical(0); }
  function selectNode(id:string):void {
    setSelectedId(id);
  }

  return <section className="references-content" aria-label="Workspace architecture graph">
    <p className="insights-disclaimer">
      Interactive diagram of bounded lexical observations in open Scarp source files.
      Import and call edges are candidates, not compiler-resolved runtime dependencies.
    </p>
    {stale && <p role="status" className="sidebar-note">
      The editor or project listing changed after this deferred graph snapshot.
      Source navigation and exports remain unavailable until refreshed.
    </p>}
    <div className="insights-filter">
      <label>Graph level
        <select aria-label="Architecture graph level" value={level}
          onChange={event=>{
            setLevel(event.target.value as CanvasLevel);
            setRequestedFocus('');setSelectedId('');resetView();
          }}>
          <option value="modules">Modules</option>
          <option value="functions">Functions</option>
        </select>
      </label>
      <label>Observed edge type
        <select aria-label="Architecture graph edges" value={effectiveMode}
          onChange={event=>{setMode(event.target.value as CanvasMode);setSelectedId('');resetView();}}>
          <option value="combined">Combined imports and calls</option>
          <option value="calls">Calls only</option>
          {level==='modules'&&<option value="imports">Literal imports only</option>}
        </select>
      </label>
      <label>Focus on a source (optional)
        <select aria-label="Architecture graph focus" value={focusId??''}
          onChange={event=>{setRequestedFocus(event.target.value);setSelectedId('');resetView();}}>
          <option value="">Entire bounded graph</option>
          {roots.slice(0,256).map(root=><option key={root.id} value={root.id}>{root.label}</option>)}
        </select>
      </label>
      {focusId&&<>
        <label>Traverse
          <select aria-label="Architecture graph direction" value={direction}
            onChange={event=>setDirection(event.target.value as CanvasDirection)}>
            <option value="both">Both directions</option>
            <option value="incoming">Incoming</option>
            <option value="outgoing">Outgoing</option>
          </select>
        </label>
        <label>Focus depth
          <input type="number" min={1} max={8} step={1} value={maxDepth}
            aria-label="Architecture graph focus depth"
            onChange={event=>{
              const value=Number(event.target.value);
              setMaxDepth(Number.isFinite(value)?Math.max(1,Math.min(8,Math.trunc(value))):1);
            }}/>
        </label>
      </>}
      <label><input type="checkbox" checked={includeAmbiguous}
        onChange={event=>setIncludeAmbiguous(event.target.checked)}/>
        Include ambiguous call candidates</label>
    </div>
    <p role="status">{canvasSummary(graph)}</p>
    {graph.warnings.length>0&&<div className="insights-notes">
      <strong>Coverage and interpretation limits</strong>
      <ul>{graph.warnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
    </div>}
    <div className="insights-filter">
      <button type="button" disabled={zoom<=0.5}
        onClick={()=>setZoom(value=>Math.max(0.5,Math.round((value-0.25)*100)/100))}>Zoom out</button>
      <span role="status">Diagram zoom: {formatZoom(zoom)}</span>
      <button type="button" disabled={zoom>=2.5}
        onClick={()=>setZoom(value=>Math.min(2.5,Math.round((value+0.25)*100)/100))}>Zoom in</button>
      <button type="button" onClick={resetView}>Fit graph</button>
      {zoom>1&&<>
        <label>Horizontal pan
          <input type="range" min={0} max={100} value={horizontal}
            aria-label="Graph horizontal pan"
            onChange={event=>setHorizontal(Number(event.target.value))}/>
        </label>
        <label>Vertical pan
          <input type="range" min={0} max={100} value={vertical}
            aria-label="Graph vertical pan"
            onChange={event=>setVertical(Number(event.target.value))}/>
        </label>
      </>}
    </div>
    <div style={{overflow:'auto',maxHeight:560,border:'1px solid var(--border-color, #94a3b8)',borderRadius:8}}>
      <svg xmlns="http://www.w3.org/2000/svg" role="group" aria-label="Observed architecture dependency diagram"
        viewBox={`${viewX} ${viewY} ${viewportWidth} ${viewportHeight}`}
        width="100%" height={Math.min(560,Math.max(240,graph.height/2))}
        preserveAspectRatio="xMinYMin meet">
        <defs><marker id="studio-graph-arrow" markerWidth={6} markerHeight={6}
          refX={5} refY={3} orient="auto">
          <path d="M 0 0 L 6 3 L 0 6" fill="none" stroke="#64748b"/>
        </marker></defs>
        {graph.edges.map(edge=><g key={edge.id}>
          <title>{edge.kind} · {edge.count} observations · {edge.ambiguous?'ambiguous lexical candidate':'bounded lexical candidate'}</title>
          <path d={edge.path} stroke={edge.ambiguous?edgeStroke.ambiguous:edgeStroke[edge.kind]}
            strokeWidth={edge.count>1?2.5:1.6} strokeDasharray={edge.ambiguous?'5 4':undefined}
            fill="none" markerEnd="url(#studio-graph-arrow)"/>
        </g>)}
        {graph.nodes.map(node=><GraphNodeView key={node.id} node={node}
          selected={node.id===selectedId} onSelect={selectNode}/>)}
        {!graph.nodes.length&&<text x={24} y={42} fontSize="15" fill="currentColor">
          No observed modules or function declarations match the current view.
        </text>}
      </svg>
    </div>
    <div className="insights-notes">
      <strong>Accessible graph navigation</strong>
      <input type="search" maxLength={120} value={query} aria-label="Filter graph nodes"
        placeholder="Filter visible nodes by name, risk or kind"
        onChange={event=>setQuery(event.target.value)}/>
      <p role="status">{matching.length} matching nodes; first 48 listed.</p>
      <div className="references-list">
        {matching.slice(0,48).map(node=><div className="references-row" key={node.id}>
          <button type="button" aria-pressed={selectedId===node.id} onClick={()=>selectNode(node.id)}>
            {node.label}
          </button>
          <small>{node.kind} · {node.risk} · {node.incoming} in / {node.outgoing} out</small>
        </div>)}
        {!matching.length&&<p>No nodes match this filter.</p>}
      </div>
    </div>
    {current&&matchingIds.has(current.id)&&<div className="insights-notes" aria-label="Selected graph node">
      <strong>{current.label}</strong>
      <p role="status">{canvasNodeDetail(graph,current.id)}</p>
      <p>Observed dependencies: {outgoing.length} outgoing edge groups and {incoming.length} incoming groups.</p>
      {outgoing.length>0&&<ul>{outgoing.slice(0,20).map(edge=><li key={edge.id}>
        {edge.kind} → {graph.nodes.find(node=>node.id===edge.to)?.label??'unknown'} · {edge.count} observations
        {edge.ambiguous?' · uncertain':''}
      </li>)}</ul>}
      {target&&<button type="button" disabled={stale||busy} onClick={()=>!stale&&!busy&&onNavigate(target)}>
        Go to observed source declaration</button>}
    </div>}
    <WorkspaceArchitectureGraphHistoryPanel graph={graph} store={history}
      stale={stale} onChange={onHistoryChange} />
    <div className="insights-notes" aria-label="Architecture graph export">
      <button type="button" disabled={stale} aria-expanded={showExport}
        onClick={()=>setShowExport(value=>!value)}>
        {showExport?'Hide graph export':'Review a portable architecture graph export'}
      </button>
      {showExport&&<>
        <label>Export format
          <select aria-label="Architecture graph export format" value={format}
            onChange={event=>setFormat(event.target.value as CanvasExportFormat)}>
            {CANVAS_EXPORT_FORMATS.map(value=><option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={includeInternalIds}
          onChange={event=>setIncludeInternalIds(event.target.checked)} />
          Include internal source IDs (may expose local paths)</label>
        {exported&&<>
          <p role="status">{exported.nodeRows} complete exported node rows and {exported.edgeRows} edge rows.
            Suggested filename: {canvasExportFilename(format)}</p>
          {exported.warning&&<p>{exported.warning}</p>}
          <textarea readOnly rows={16} aria-label="Portable architecture graph export" value={exported.text}/>
        </>}
        {stale&&<p role="status">Exports are disabled for stale architecture observations.</p>}
      </>}
    </div>
  </section>;
}
