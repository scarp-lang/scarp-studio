import { useDeferredValue, useMemo, useState } from 'react';
import type { StudioDocument } from '../model/documents';
import {
  activeRanges, filterOutline, makeOutline, matchesOutline, outlineTarget,
  type DeclarationKind, type DeclarationKindFilter, type DeclarationRange,
} from '../model/sourceBreadcrumbs';
import type { InsightNavigation } from './SourceInsightsPanel';

interface Props {
  document: StudioDocument;
  line: number;
  column: number;
  busy: boolean;
  onNavigate: (target: InsightNavigation) => void;
}

const names: Record<DeclarationKind, string> = {
  function: 'Function', record: 'Record', variant: 'Variant',
};
const pageSize = 20;

export function SourceBreadcrumbs({ document, line, column, busy, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<DeclarationKindFilter>('all');
  const [page, setPage] = useState(1);
  const deferred = useDeferredValue(document);
  const outline = useMemo(() => makeOutline(deferred), [deferred]);
  const current = matchesOutline(outline, document);
  const active = current ? activeRanges(outline, line, column) : [];
  const selected = useMemo(() => {
    if (!open || !current) return [];
    return filterOutline(outline, query, kind);
  }, [open, current, outline, query, kind]);
  const pageCount = Math.max(1, Math.ceil(selected.length / pageSize));
  const visiblePage = Math.min(page, pageCount);
  function jump(entry: DeclarationRange) {
    if (busy) return;
    const target = outlineTarget(outline, document, entry);
    if (!target) return;
    onNavigate(target);
    setOpen(false);
  }

  return <section className="studio-breadcrumbs" aria-label="Source breadcrumbs">
    <div className="studio-breadcrumb-strip">
      <span className="studio-breadcrumb-file" title={document.name}>{document.name}</span>
      {active.map(entry => <button key={entry.start} type="button" disabled={busy}
        title={names[entry.kind] + ', line ' + entry.line} onClick={() => jump(entry)}>
        {entry.name}
      </button>)}
      {!active.length && <span>{current ? 'File scope' : 'Updating outline'}</span>}
      {current && !outline.complete && <span title="Only known lexical ranges are shown">Partial outline</span>}
      <button type="button" className="studio-breadcrumb-toggle" aria-expanded={open}
        aria-controls="studio-declaration-outline" onClick={() => { setOpen(value => !value); setPage(1); }}>
        Outline
      </button>
    </div>
    {open && <div id="studio-declaration-outline" className="studio-breadcrumb-outline">
      <input type="search" maxLength={120} aria-label="Filter by declaration name or kind"
        value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
      <select aria-label="Filter outline by declaration kind" value={kind} onChange={event => {
        const value = event.target.value;
        if (value === 'all' || value === 'function' || value === 'record' || value === 'variant') {
          setKind(value);
          setPage(1);
        }
      }}>
        <option value="all">All declaration kinds</option>
        <option value="function">Functions</option>
        <option value="record">Records</option>
        <option value="variant">Variants</option>
      </select>
      <p role="status">{current
        ? selected.length + ' matching declarations' + (outline.complete ? '' : ' in partial outline')
        : 'Updating outline'}</p>
      <ul>{selected.slice((visiblePage - 1) * pageSize, visiblePage * pageSize).map(entry =>
        <li key={entry.start}><button type="button" disabled={busy} onClick={() => jump(entry)}>
          {entry.name} <small>{names[entry.kind]}, line {entry.line}</small>
        </button></li>
      )}</ul>
      {pageCount > 1 && <div className="studio-breadcrumb-strip">
        <button type="button" disabled={visiblePage === 1} onClick={() => setPage(visiblePage - 1)}>Previous</button>
        <span>{visiblePage} / {pageCount}</span>
        <button type="button" disabled={visiblePage === pageCount} onClick={() => setPage(visiblePage + 1)}>Next</button>
      </div>}
    </div>}
  </section>;
}
