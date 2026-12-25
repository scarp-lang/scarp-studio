import { useState } from 'react';
import type { ImportHop, ObservedImportImpact } from '../model/sourceImportImpact';

const pageSize = 12;
type Direction = 'dependents' | 'prerequisites';

function Hop({ hop }: { hop: ImportHop }) {
  return <li>{hop.from.name} {'?'} {hop.to.name} <small>line {hop.line}:{hop.column}</small></li>;
}

/** The route is evidence, not a click target: only the surrounding Imports
 * panel retains permission to open Explorer-listed sources. */
export function SourceImportImpact({ impact }: { impact: ObservedImportImpact }) {
  const [direction, setDirection] = useState<Direction>('dependents');
  const [query,setQuery] = useState('');
  const [page,setPage] = useState(1);
  const needle = query.trim().toLowerCase();
  const allRows = impact[direction];
  const rows = needle ? allRows.filter(row => row.source.name.toLowerCase().includes(needle)) : allRows;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const shown = Math.min(page,pages);

  return <section aria-label="Observed import impact" className="imports-content">
    <p className="insights-disclaimer">
      Routes are observed literal imports among open Explorer-listed sources, not compiler resolution.
      A missing route is not evidence that other dependents do not exist.
    </p>
    {impact.partial && <p className="sidebar-note" role="status">Some source coverage is incomplete.</p>}
    <div className="imports-summary">
      <span>{impact.directDependents} direct dependents</span>
      <span>{impact.directPrerequisites} direct prerequisites</span>
    </div>
    {impact.deferredOrUnresolved > 0 && <p className="sidebar-note">
      {impact.deferredOrUnresolved} closed or unresolved graph edges excluded.
    </p>}
    {impact.cycleMembers.length > 0 && <details className="imports-row">
      <summary>{impact.focus.name} is mutually reachable with {impact.cycleMembers.length} other open sources</summary>
      <ul>{impact.cycleMembers.map(node => <li key={node.id}>{node.name}</li>)}</ul>
    </details>}
    <div className="imports-controls">
      <select aria-label="Import impact direction" value={direction}
        onChange={event => {
          if (event.target.value === 'prerequisites' || event.target.value === 'dependents') {
            setDirection(event.target.value); setPage(1);
          }
        }}>
        <option value="dependents">Dependents importing this source</option>
        <option value="prerequisites">Prerequisites imported by this source</option>
      </select>
      <input type="search" aria-label="Filter impact by source name" value={query}
        maxLength={120} onChange={event => { setQuery(event.target.value); setPage(1); }} />
    </div>
    <p className="insights-task-count" role="status">{rows.length} matching {direction}</p>
    {rows.slice((shown-1)*pageSize,shown*pageSize).map(route =>
      <details key={route.source.id} className="imports-row">
        <summary>{route.source.name}, {route.steps.length} hops</summary>
        <ol>{route.steps.map((hop,i) => <Hop key={i} hop={hop} />)}</ol>
      </details>)}
    {rows.length === 0 && <p className="sidebar-note">
      {needle ? 'No sources match the filter.' : 'No matching open-source route was observed.'}
    </p>}
    {pages > 1 && <div className="insights-pages">
      <button type="button" disabled={shown === 1} onClick={() => setPage(shown-1)}>Previous</button>
      <span>Page {shown} / {pages}</span>
      <button type="button" disabled={shown === pages} onClick={() => setPage(shown+1)}>Next</button>
    </div>}
  </section>;
}
