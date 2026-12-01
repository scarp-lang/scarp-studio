import { useMemo, useState } from 'react';
import type { CanvasGraph } from '../model/workspaceArchitectureGraphCanvas';
import {
  captureGraphHistory,
  compareGraphHistory,
  filterGraphHistory,
  graphHistorySummary,
  removeGraphHistory,
  MAX_GRAPH_HISTORY_SNAPSHOTS,
  type GraphDiffItem,
  type GraphHistoryStore,
} from '../model/workspaceArchitectureGraphHistory';
import {
  exportGraphHistoryDiff,
  graphHistoryFilename,
  GRAPH_HISTORY_REPORT_FORMATS,
  type GraphHistoryReportFormat,
} from '../model/workspaceArchitectureGraphHistoryReport';

/** Session-only lexical graph snapshots, not a Git history replacement. */
export interface WorkspaceArchitectureGraphHistoryProps {
  readonly graph: CanvasGraph;
  readonly store: GraphHistoryStore;
  readonly stale: boolean;
  readonly onChange: (next: GraphHistoryStore) => void;
}

function safeDate(value: number): string {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000
    ? new Date(value).toLocaleString() : 'unknown date';
}

export function WorkspaceArchitectureGraphHistoryPanel({
  graph,store,stale,onChange,
}: WorkspaceArchitectureGraphHistoryProps) {
  const [expanded,setExpanded]=useState(false);
  const [label,setLabel]=useState('');
  const [selectedId,setSelectedId]=useState<number|null>(null);
  const [query,setQuery]=useState('');
  const [entity,setEntity]=useState<GraphDiffItem['entity']|'all'>('all');
  const [change,setChange]=useState<GraphDiffItem['change']|'all'>('all');
  const [showExport,setShowExport]=useState(false);
  const [format,setFormat]=useState<GraphHistoryReportFormat>('markdown');
  const [includeInternalIds,setIncludeInternalIds]=useState(false);
  const [error,setError]=useState('');

  const selected=store.snapshots.find(item=>item.id===selectedId)??store.snapshots[0]??null;
  const compared=useMemo(()=>selected?compareGraphHistory(selected,graph):null,[selected,graph]);
  const diff=compared?.ok?compared.value:null;
  const visible=useMemo(()=>diff?filterGraphHistory(diff,query,
    entity==='all'?[]:[entity],change==='all'?[]:[change]):[],[diff,query,entity,change]);
  const exported=useMemo(()=>diff&&showExport&&!stale?
    exportGraphHistoryDiff(diff,format,{includeInternalIds}):null,
    [diff,showExport,stale,format,includeInternalIds]);

  function capture():void {
    setError('');
    if(stale){setError('Refresh the architecture view before capturing another graph.');return;}
    const result=captureGraphHistory(store,graph,label.trim()||'Observed architecture',Date.now(),store.revision);
    if(!result.ok){setError(result.error);return;}
    onChange(result.value);
    setSelectedId(result.value.snapshots[0]?.id??null);
    setLabel('');
  }
  function forget():void {
    if(!selected)return;
    setError('');
    const result=removeGraphHistory(store,selected.id,store.revision);
    if(!result.ok){setError(result.error);return;}
    onChange(result.value);
    setSelectedId(result.value.snapshots[0]?.id??null);
  }

  return <section className="insights-notes" aria-label="Architecture graph comparison">
    <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>
      {expanded?'Hide graph history':'Compare observed architecture graph captures'}
    </button>
    {expanded&&<>
      <p>Session-only snapshots of bounded lexical observations. Differences can result from changed
        source buffers, changed graph scope, or incomplete indexing. They are not proven semantic changes.</p>
      {stale&&<p role="status">The current graph is stale. New capture and comparison export are unavailable.</p>}
      <div className="insights-filter">
        <label>Snapshot label
          <input type="text" maxLength={90} value={label} aria-label="Graph snapshot label"
            onChange={event=>setLabel(event.target.value)} placeholder="Optional graph snapshot name"/>
        </label>
        <button type="button" disabled={stale||store.snapshots.length>=MAX_GRAPH_HISTORY_SNAPSHOTS}
          onClick={capture}>Capture current graph</button>
      </div>
      <p role="status">{store.snapshots.length}/{MAX_GRAPH_HISTORY_SNAPSHOTS} stored session graphs.
        No source files are read or saved by this capture.</p>
      {store.snapshots.length>0&&<>
        <label>Compare current observed graph against
          <select aria-label="Graph comparison baseline" value={selected?.id??''}
            onChange={event=>setSelectedId(Number(event.target.value))}>
            {store.snapshots.map(snapshot=><option key={snapshot.id} value={snapshot.id}>
              {snapshot.label} · {safeDate(snapshot.capturedAt)} · {snapshot.graph.level}/{snapshot.graph.mode}
            </option>)}
          </select>
        </label>
        <button type="button" onClick={forget}>Forget selected graph capture</button>
        {selected&&<p>
          Baseline: {selected.graph.nodes.length} nodes, {selected.graph.edges.length} edge groups.
          {selected.graph.complete?' Bounded observations complete.':' Capture has coverage limits.'}
        </p>}
        {compared&&!compared.ok&&<p role="alert">{compared.error}</p>}
        {diff&&<>
          <p role="status">{graphHistorySummary(diff)}</p>
          <ul>{diff.warnings.map(warning=><li key={warning}>{warning}</li>)}</ul>
          <div className="insights-filter">
            <input type="search" maxLength={120} aria-label="Search graph differences"
              placeholder="Search changed graph entities" value={query}
              onChange={event=>setQuery(event.target.value)}/>
            <label>Entity
              <select aria-label="Graph difference entity" value={entity}
                onChange={event=>setEntity(event.target.value as typeof entity)}>
                <option value="all">Nodes and edges</option>
                <option value="node">Nodes</option>
                <option value="edge">Edges</option>
              </select>
            </label>
            <label>Type of change
              <select aria-label="Graph difference kind" value={change}
                onChange={event=>setChange(event.target.value as typeof change)}>
                <option value="all">All changes</option>
                <option value="added">Added</option>
                <option value="removed">No longer observed</option>
                <option value="changed">Changed observations</option>
              </select>
            </label>
          </div>
          <p role="status">{visible.length} matching lexical graph differences. First 48 shown.</p>
          <div className="references-list">
            {visible.slice(0,48).map(item=><article className="references-row" key={item.entity+':'+item.id}>
              <div className="references-title">
                <strong>{item.label}</strong>
                <span>{item.entity} · {item.change}</span>
              </div>
              <small>{item.fields.length?item.fields.join(', '):'new or no-longer-observed entity'} · {item.confidence}</small>
              {item.riskIncreased&&<small>Priority: increased observed risk</small>}
              {item.cycleIntroduced&&<small>Priority: newly observed cycle</small>}
              {item.ambiguousIntroduced&&<small>Priority: new ambiguous lexical candidates</small>}
              {item.before&&<p>Before: {item.before}</p>}
              {item.after&&<p>After: {item.after}</p>}
            </article>)}
            {!visible.length&&<p>No matching graph changes in the selected comparison.</p>}
          </div>
          <div className="insights-notes">
            <button type="button" disabled={stale} aria-expanded={showExport}
              onClick={()=>setShowExport(value=>!value)}>
              {showExport?'Hide comparison export':'Review comparison report'}
            </button>
            {showExport&&<>
              <label>Comparison format
                <select aria-label="Architecture graph comparison export format" value={format}
                  onChange={event=>setFormat(event.target.value as GraphHistoryReportFormat)}>
                  {GRAPH_HISTORY_REPORT_FORMATS.map(value=><option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              <label><input type="checkbox" checked={includeInternalIds}
                onChange={event=>setIncludeInternalIds(event.target.checked)}/>
                Include internal source IDs (may reveal private paths)</label>
              {exported&&<>
                <p role="status">{exported.rows} full comparison rows · {exported.omittedRows} omitted.
                  Suggested filename: {graphHistoryFilename(format)}</p>
                {exported.warning&&<p>{exported.warning}</p>}
                <textarea readOnly rows={12} value={exported.text} aria-label="Graph comparison report"/>
              </>}
            </>}
          </div>
        </>}
      </>}
      {error&&<p role="alert">{error}</p>}
    </>}
  </section>;
}
