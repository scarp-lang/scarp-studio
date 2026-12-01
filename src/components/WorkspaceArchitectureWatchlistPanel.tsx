import {useMemo,useState} from 'react';
import {exportArchitectureWatchChanges,type WatchChangeExportFormat}
  from '../model/workspaceArchitectureWatchlistChangeExport';
import {inspectWatchlistAll,inspectWatchlistChange,watchlistChangeReportText,
  summarizeWatchlistChanges,watchlistChangeTotalsSummary}
  from '../model/workspaceArchitectureWatchlistChanges';
import {exportWatchlistTransfer,importWatchlistTransfer,watchlistTransferSummary}
  from '../model/workspaceArchitectureWatchlistTransfer';
import type {WorkspaceArchitecture} from '../model/workspaceArchitecture';
import {
  MAX_WATCHLIST_ITEMS,MAX_WATCHLIST_NOTE,watchlistEvidenceSignature,
  recordArchitectureWatch,removeArchitectureWatch,projectArchitectureWatchlist,watchlistSummary,
  type WatchlistStore,type WatchPriority,
} from '../model/workspaceArchitectureWatchlist';
import {exportArchitectureWatchlist,watchlistExportSummary,type WatchlistExportFormat}
  from '../model/workspaceArchitectureWatchlistExport';

/** Session-only watchlist; no filesystem access, compilation or automatic actions. */
export interface WorkspaceArchitectureWatchlistProps {
  readonly architecture:WorkspaceArchitecture;
  readonly stale:boolean;
  readonly store:WatchlistStore;
  readonly onStoreChange:(next:WatchlistStore)=>void;
}
const PAGE_SIZE=12;
const PRIORITIES:readonly WatchPriority[]=['urgent','important','normal'];
function page(requested:number,total:number):number {
  return Math.max(0,Math.min(requested,Math.max(0,Math.ceil(total/PAGE_SIZE)-1)));
}
export function WorkspaceArchitectureWatchlistPanel({architecture,stale,store,onStoreChange}:WorkspaceArchitectureWatchlistProps){
  const [section,setSection]=useState<'watch'|'history'|'export'>('watch');
  const [selected,setSelected]=useState('');
  const [openedSignature,setOpenedSignature]=useState<string|null>(null);
  const [priority,setPriority]=useState<WatchPriority>('important');
  const [note,setNote]=useState('');
  const [error,setError]=useState('');
  const [editing,setEditing]=useState<string|null>(null);
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState<'all'|'current'|'changed'|'generation-stale'|'missing'|'unverified'>('all');
  const [index,setIndex]=useState(0);
  const [format,setFormat]=useState<WatchlistExportFormat>('markdown');
  const [exportMode,setExportMode]=useState<'watchlist'|'changes'>('watchlist');
  const [maxRows,setMaxRows]=useState(64);
  const [transferText,setTransferText]=useState('');
  const [transferMessage,setTransferMessage]=useState('');
  const [showTransfer,setShowTransfer]=useState(false);
  const [changeDetailId,setChangeDetailId]=useState<string|null>(null);
  const options=useMemo(()=>[
    ...architecture.modules.map(item=>({id:item.id,kind:'module' as const,
      label:'Module · '+(item.listedName??item.name)})),
    ...architecture.symbols.filter(item=>item.kind==='function').map(item=>({id:item.id,
      kind:'symbol' as const,label:'Function · '+item.name})),
  ].sort((a,b)=>a.label.localeCompare(b.label)).slice(0,1200),[architecture]);
  const projection=useMemo(()=>projectArchitectureWatchlist(store,architecture),[store,architecture]);
  const visible=useMemo(()=>projection.observations.filter(item=>
    (status==='all'||item.state===status)&&
    (!query||[item.record.label,item.record.note,item.record.nodeId,item.state]
      .some(value=>value.toLowerCase().includes(query.toLowerCase())))),[projection,status,query]);
  const exportResult=useMemo(()=>exportArchitectureWatchlist(projection,format,maxRows),
    [projection,format,maxRows]);
  const changeReports=useMemo(()=>inspectWatchlistAll(store.entries,architecture),[store.entries,architecture]);
  const changeTotals=useMemo(()=>summarizeWatchlistChanges(changeReports),[changeReports]);
  const changeExport=useMemo(()=>exportArchitectureWatchChanges(changeReports,format as WatchChangeExportFormat,maxRows),
    [changeReports,format,maxRows]);
  const transfer=useMemo(()=>exportWatchlistTransfer(store,architecture.generation,Date.now()),
    [store,architecture.generation]);
  const effectivePage=page(index,visible.length);
  const current=selected?watchlistEvidenceSignature(architecture,selected):null;
  function add():void {
    setError('');
    if(stale){setError('The source view is stale. Refresh before confirming a watched item.');return;}
    const result=recordArchitectureWatch(store,architecture,{
      expectedRevision:store.revision,generation:architecture.generation,nodeId:selected,
      expectedSignature:openedSignature??'',priority,note,at:Date.now(),
    });
    if(!result.ok){setError(result.error);return;}
    onStoreChange(result.value);setNote('');setSelected('');setOpenedSignature(null);setEditing(null);
  }
  function startEdit(nodeId:string):void {
    const record=store.entries.find(item=>item.nodeId===nodeId);
    if(!record)return;
    setSelected(nodeId);setOpenedSignature(watchlistEvidenceSignature(architecture,nodeId));
    setNote(record.note);setPriority(record.priority);setEditing(nodeId);setError('');
  }
  function importWatchedNodes():void {
    setTransferMessage('');
    if(stale){setTransferMessage('Refresh source observations before importing watches.');return;}
    const result=importWatchlistTransfer(store,transferText,store.revision,Date.now());
    if(!result.ok){setTransferMessage(result.error);return;}
    onStoreChange(result.value.store);
    setTransferMessage(watchlistTransferSummary(result.value));
    setTransferText('');
  }
  function remove(nodeId:string):void {
    setError('');
    if(stale){setError('Refresh source observations before removing a watch.');return;}
    const result=removeArchitectureWatch(store,nodeId,store.revision,Date.now());
    if(!result.ok){setError(result.error);return;}
    onStoreChange(result.value);setEditing(null);setSelected('');setOpenedSignature(null);setNote('');
  }
  return <div className="references-content workspace-architecture-watchlist">
    <p className="insights-disclaimer">Watch open-buffer architecture changes and dependencies without modifying any source.
      An unchanged observation does not prove that the compiler behavior is unchanged.</p>
    <p role="status">{watchlistSummary(projection)}</p>
    <p role="status">{watchlistChangeTotalsSummary(changeTotals)}</p>
    <div className="insights-metrics">
      <div><strong>{projection.requiringReview}</strong><span>Require re-review</span></div>
      <div><strong>{projection.urgent}</strong><span>Urgent watches</span></div>
      <div><strong>{projection.changed}</strong><span>Structure changed</span></div>
      <div><strong>{projection.generationStale}</strong><span>Old generation</span></div>
    </div>
    {stale&&<p role="alert">An editor change is newer than the current architecture view; watch confirmation is disabled.</p>}
    <div className="tool-directory-shortcuts" role="tablist" aria-label="Architecture watchlist views">
      {(['watch','history','export'] as const).map(value=><button type="button" role="tab" key={value}
        aria-selected={section===value} onClick={()=>setSection(value)}>
        {value==='watch'?'Watched items':value==='history'?'Review history':'Export watchlist'}
      </button>)}
    </div>
    {section==='watch'&&<>
      <section className="insights-notes" aria-label="Watch an architecture node">
        <strong>{editing?'Reconfirm a watched item':'Add an architecture watch'}</strong>
        <label>Observed module or function
          <select aria-label="Architecture node to watch" value={selected}
            onChange={event=>{setSelected(event.target.value);
              setOpenedSignature(watchlistEvidenceSignature(architecture,event.target.value));
              setEditing(null);}}>
            <option value="">Choose observed source</option>
            {options.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label>Change-review priority
          <select aria-label="Watch priority" value={priority}
            onChange={event=>setPriority(event.target.value as WatchPriority)}>
            {PRIORITIES.map(value=><option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label>Reason for monitoring (required)
          <textarea aria-label="Architecture watch reason" rows={3}
            maxLength={MAX_WATCHLIST_NOTE} value={note}
            placeholder="Which behavior, module interface or regression should this change guard?"
            onChange={event=>setNote(event.target.value)} />
        </label>
        {selected&&<p className="sidebar-note">Current structural signature: <code>{current??'unavailable'}</code>.
          Any source-generation change requires another human review.</p>}
        <div className="insights-filter">
          <button type="button" disabled={stale||!selected||!note.trim()||!openedSignature||openedSignature!==current} onClick={add}>
            {editing?'Reconfirm reviewed evidence':'Add to watchlist'}
          </button>
          {editing&&<button type="button" onClick={()=>{setEditing(null);setSelected('');setOpenedSignature(null);setNote('');}}>Cancel edit</button>}
          <small>{store.entries.length}/{MAX_WATCHLIST_ITEMS} retained watches</small>
        </div>
        {error&&<p role="alert">{error}</p>}
      </section>
      <div className="insights-filter">
        <input type="search" aria-label="Search architecture watches" value={query} maxLength={120}
          onChange={event=>{setQuery(event.target.value);setIndex(0);}} placeholder="Search watched nodes and notes" />
        <select aria-label="Filter architecture watch freshness" value={status}
          onChange={event=>{setStatus(event.target.value as typeof status);setIndex(0);}}>
          <option value="all">Every watch</option>
          <option value="current">Current generation and structure</option>
          <option value="changed">Changed evidence</option>
          <option value="generation-stale">Old source generation</option>
          <option value="missing">Missing node</option>
          <option value="unverified">Unverified absence</option>
        </select>
      </div>
      <div className="references-list">
        {visible.slice(effectivePage*PAGE_SIZE,effectivePage*PAGE_SIZE+PAGE_SIZE).map(item=><div
          className="references-row" key={item.record.nodeId}>
          <div className="references-title"><strong>{item.record.label}</strong>
            <span>{item.record.priority} · {item.state}</span></div>
          <p>{item.record.note}</p>
          <small>{item.record.kind} · {item.outgoing} outgoing / {item.incoming} incoming ·
            {item.cyclic?' cycle member':' no observed cycle'} · risk {item.observedRisk??'unknown'}</small>
          {!!item.relatedNodes.length&&<small>Observed neighbors: {item.relatedNodes.slice(0,12).join(' · ')}
            {item.relatedNodes.length>12?' · additional nodes omitted':''}</small>}
          {item.needsReview&&<small>Source evidence changed or is incomplete. Reconfirm after reviewing the current graph.</small>}
          <button type="button" aria-expanded={changeDetailId===item.record.nodeId}
            onClick={()=>setChangeDetailId(current=>current===item.record.nodeId?null:item.record.nodeId)}>
            {changeDetailId===item.record.nodeId?'Hide structural changes':'Inspect structural changes'}
          </button>
          {changeDetailId===item.record.nodeId&&<pre className="output-log">
            {watchlistChangeReportText(inspectWatchlistChange(item.record,architecture))}
          </pre>}
          <div className="insights-filter">
            <button type="button" disabled={stale||!item.currentSignature} onClick={()=>startEdit(item.record.nodeId)}>Review and reconfirm</button>
            <button type="button" disabled={stale} onClick={()=>remove(item.record.nodeId)}>Remove watch</button>
          </div>
        </div>)}
        {!visible.length&&<p className="sidebar-note">No watched architecture items match this filter.</p>}
      </div>
      {visible.length>PAGE_SIZE&&<div className="insights-filter">
        <button type="button" disabled={effectivePage===0} onClick={()=>setIndex(effectivePage-1)}>Previous</button>
        <span>Page {effectivePage+1}/{Math.ceil(visible.length/PAGE_SIZE)}</span>
        <button type="button" disabled={effectivePage+1>=Math.ceil(visible.length/PAGE_SIZE)}
          onClick={()=>setIndex(effectivePage+1)}>Next</button>
      </div>}
    </>}
    {section==='history'&&<>
      <p role="status">{store.events.length} recorded session watch events. No project files are written.</p>
      <div className="references-list">
        {[...store.events].reverse().slice(0,100).map(event=><div className="references-row" key={event.sequence}>
          <strong>{event.kind} · {store.entries.find(item=>item.nodeId===event.nodeId)?.label??event.nodeId}</strong>
          <small>{new Date(event.at).toLocaleString()} · source generation {event.generation}</small>
        </div>)}
        {!store.events.length&&<p className="sidebar-note">No watchlist history in this session.</p>}
      </div>
    </>}
    {section==='export'&&<>
      <p>Exports contain observed node labels, priorities, review notes and structural counts. Native paths are omitted.</p>
      <div className="insights-filter">
        <select aria-label="Architecture watchlist export content" value={exportMode}
          onChange={event=>setExportMode(event.target.value as typeof exportMode)}>
          <option value="watchlist">Review notes and watched nodes</option>
          <option value="changes">Structural change counts</option>
        </select>
        <select aria-label="Architecture watchlist export format" value={format}
          onChange={event=>setFormat(event.target.value as WatchlistExportFormat)}>
          {(['markdown','json','csv','text'] as const).map(value=><option key={value} value={value}>{value}</option>)}
        </select>
        <label>Maximum watch records
          <input type="number" min={1} max={64} value={maxRows} onChange={event=>setMaxRows(Number(event.target.value))}/>
        </label>
      </div>
      <p role="status">{exportMode==='watchlist'?watchlistExportSummary(exportResult):
        `${changeExport.rows} change summaries exported · ${changeExport.omitted} omitted. ${changeExport.warning}`}</p>
      <p>Suggested filename: <code>{exportMode==='watchlist'?exportResult.filename:
        'scarp-architecture-watch-changes.'+(format==='markdown'?'md':format==='text'?'txt':format)}</code></p>
      <textarea aria-label="Architecture watchlist export" rows={16} readOnly
        value={exportMode==='watchlist'?exportResult.text:changeExport.text}/>
      <button type="button" aria-expanded={showTransfer} onClick={()=>setShowTransfer(value=>!value)}>
        {showTransfer?'Hide watchlist portability':'Import or export watched nodes'}
      </button>
      {showTransfer&&<section className="insights-notes" aria-label="Watchlist transfer">
        <strong>Portable watch records — imported signatures are unverified</strong>
        <p>The transfer includes your review notes; remove sensitive information before sharing.
          Imported watches need a new manual confirmation against the current source graph.</p>
        <label>Export watched-node transfer JSON
          <textarea readOnly rows={7} aria-label="Export watched-node transfer JSON"
            value={transfer.ok?transfer.value:transfer.error}/>
        </label>
        <label>Import watched-node transfer JSON
          <textarea rows={7} aria-label="Paste watched-node transfer JSON"
            maxLength={80*1024} value={transferText}
            onChange={event=>setTransferText(event.target.value)}
            placeholder="Paste a Scarp Studio architecture watchlist transfer"/>
        </label>
        <button type="button" disabled={stale||!transferText.trim()} onClick={importWatchedNodes}>
          Import as unverified watch records
        </button>
        {transferMessage&&<p role="status">{transferMessage}</p>}
      </section>}
    </>}
  </div>;
}
