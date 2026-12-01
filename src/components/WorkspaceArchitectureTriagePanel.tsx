import { useMemo, useState } from 'react';
import type { ArchitectureReview } from '../model/workspaceArchitectureReview';
import {
  MAX_TRIAGE_NOTE_UNITS,
  architectureFindingEvidenceSignature,
  projectArchitectureTriage,
  recordArchitectureTriage,
  removeArchitectureTriage,
  triageDispositionLabel,
  triageEvidenceLabel,
  triageSummary,
  type TriageDisposition,
  type TriageLedger,
  type TriageObservation,
} from '../model/workspaceArchitectureTriage';
import {
  architectureTriageTransferNotice,
  commitArchitectureTriageImport,
  exportArchitectureTriageTransfer,
  previewArchitectureTriageImport,
  type TriageTransferPreview,
} from '../model/workspaceArchitectureTriageTransfer';
import {
  addTriageBaseline,
  compareTriageBaselineToReview,
  exportTriageBaseline,
  filterTriageBaselineChanges,
  removeTriageBaseline,
  triageBaselineDiffSummary,
  type TriageBaselineChangeKind,
  type TriageBaselineStore,
} from '../model/workspaceArchitectureTriageBaseline';

/**
 * Session-only workflow for inspecting and explicitly acknowledging lexical
 * architecture observations. All output is advisory: this panel does not
 * suppress diagnostics, alter policies, or write files.
 */
export interface WorkspaceArchitectureTriageProps {
  readonly review: ArchitectureReview;
  readonly ledger: TriageLedger;
  readonly baselines: TriageBaselineStore;
  readonly stale: boolean;
  readonly onLedgerChange: (next: TriageLedger) => void;
  readonly onBaselinesChange: (next: TriageBaselineStore) => void;
}

type ViewFilter = 'all' | 'unreviewed' | 'needs-review' | 'accepted-risk' | 'investigating' |
  'changed' | 'missing' | 'unverified';
const PAGE_SIZE = 24;
const FILTERS: readonly { readonly value: ViewFilter; readonly label: string }[] = Object.freeze([
  { value: 'all', label: 'All observations and tracked decisions' },
  { value: 'unreviewed', label: 'Unreviewed findings' },
  { value: 'needs-review', label: 'Needs follow-up' },
  { value: 'investigating', label: 'Investigating' },
  { value: 'accepted-risk', label: 'Accepted risks' },
  { value: 'changed', label: 'Changed evidence' },
  { value: 'missing', label: 'Not currently observed' },
  { value: 'unverified', label: 'Unverifiable evidence' },
]);

function matchesFilter(item: TriageObservation, filter: ViewFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'unreviewed': return !item.record;
    case 'needs-review': return item.requiresReview;
    case 'accepted-risk':
    case 'investigating': return item.record?.disposition === filter;
    case 'changed': return item.evidence === 'changed';
    case 'missing': return item.presence === 'missing';
    case 'unverified': return item.presence === 'unverified' || item.evidence === 'unverified';
  }
}

function titleForObservation(item: TriageObservation): string {
  return item.finding?.title ?? item.record?.label ?? 'Previously reviewed finding';
}

function visibleDate(at: number): string {
  if (!Number.isSafeInteger(at) || at < 0 || at > 8_640_000_000_000_000) return 'unknown';
  return new Date(at).toLocaleString();
}

function TriageRow({ item, selected, disabled, onSelect }: {
  readonly item: TriageObservation;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onSelect: (item: TriageObservation) => void;
}) {
  return <article className="references-row">
    <div className="references-title">
      <strong>{titleForObservation(item)}</strong>
      <span>{triageDispositionLabel(item.disposition)}</span>
    </div>
    <small>{triageEvidenceLabel(item)}</small>
    {item.record && <small>Reviewed {visibleDate(item.record.lastReviewedAt)} · {item.record.rule}</small>}
    {item.record?.note && <p>Review note: {item.record.note}</p>}
    {item.finding && <p>{item.finding.explanation}</p>}
    {item.finding?.incompleteEvidence && <small>Lexical evidence is incomplete.</small>}
    <button type="button" disabled={disabled || (!item.finding && !item.record)}
      aria-pressed={selected} onClick={() => onSelect(item)}>
      {selected ? 'Editing this decision' : item.record ? 'Review decision' : 'Review finding'}
    </button>
  </article>;
}

function ReviewEditor({ item, ledger, review, stale, onChange, onClose }: {
  readonly item: TriageObservation;
  readonly ledger: TriageLedger;
  readonly review: ArchitectureReview;
  readonly stale: boolean;
  readonly onChange: (value: TriageLedger) => void;
  readonly onClose: () => void;
}) {
  const [expectedEvidenceSignature] = useState(() => item.finding ? architectureFindingEvidenceSignature(item.finding) : null);
  const [disposition, setDisposition] = useState<TriageDisposition>(item.record?.disposition ?? 'investigating');
  const [note, setNote] = useState(item.record?.note ?? '');
  const [error, setError] = useState('');

  const canRecord = item.finding !== null && !stale;
  function save(): void {
    setError('');
    if (!canRecord) { setError('The finding is not available in a fresh architecture review.'); return; }
    const result = recordArchitectureTriage(ledger, review, {
      expectedRevision: ledger.revision, generation: review.generation,
      key: item.key, expectedEvidenceSignature: expectedEvidenceSignature ?? '',
      disposition, note, at: Date.now(),
    });
    if (!result.ok) { setError(result.error); return; }
    onChange(result.value);
    onClose();
  }
  function remove(): void {
    setError('');
    const result = removeArchitectureTriage(ledger, {
      expectedRevision: ledger.revision, key: item.key, at: Date.now(),
    });
    if (!result.ok) { setError(result.error); return; }
    onChange(result.value);
    onClose();
  }
  return <section className="insights-notes" aria-label="Edit architecture triage decision">
    <strong>Review: {titleForObservation(item)}</strong>
    <p>{triageEvidenceLabel(item)}</p>
    {item.evidence !== 'current' && <p role="status">Existing review is not verified for this observation.</p>}
    <label>Review disposition
      <select value={disposition} onChange={event => setDisposition(event.target.value as TriageDisposition)}>
        <option value="investigating">Investigating</option>
        <option value="needs-review">Needs follow-up review</option>
        <option value="accepted-risk" disabled={item.finding?.incompleteEvidence ?? true}>Accept observed risk</option>
      </select>
    </label>
    <label>Review reason (required for accepted risks)
      <textarea rows={4} maxLength={MAX_TRIAGE_NOTE_UNITS} value={note}
        onChange={event => setNote(event.target.value)} placeholder="Why this observation needs review or can be accepted" />
    </label>
    <small>{note.length}/{MAX_TRIAGE_NOTE_UNITS} characters · Session only; no source files are changed.</small>
    <div className="insights-filter">
      <button type="button" disabled={!canRecord} onClick={save}>Save reviewed decision</button>
      {item.record && <button type="button" onClick={remove}>Remove decision</button>}
      <button type="button" onClick={onClose}>Cancel</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function TriageTransfer({ ledger, onChange }: {
  readonly ledger: TriageLedger;
  readonly onChange: (next: TriageLedger) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pasted, setPasted] = useState('');
  const [preview, setPreview] = useState<TriageTransferPreview | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [reviewRevision, setReviewRevision] = useState(0);
  const [error, setError] = useState('');
  const exported = useMemo(() => exportArchitectureTriageTransfer(ledger), [ledger]);

  function previewImport(): void {
    setError('');
    setPreview(null);
    const result = previewArchitectureTriageImport(ledger, pasted);
    if (!result.ok) { setError(result.error); return; }
    setPreview(result.value);
    setPreviewText(pasted);
    setReviewRevision(ledger.revision);
  }
  function commitImport(): void {
    if (!preview) return;
    setError('');
    const result = commitArchitectureTriageImport(ledger, preview, pasted, reviewRevision);
    if (!result.ok) { setError(result.error); setPreview(null); return; }
    onChange(result.value);
    setPreview(null);
    setPasted('');
  }
  return <section className="insights-notes" aria-label="Architecture triage transfer">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Hide transfer controls' : 'Export or import reviewed decisions'}
    </button>
    {expanded && <>
      <p>Exports contain review notes and observed evidence signatures. Check for private source content before sharing.</p>
      {exported.ok ? <label>Session review JSON
        <textarea rows={7} readOnly value={exported.value} aria-label="Exported architecture triage JSON" />
      </label> : <p role="alert">{exported.error}</p>}
      <label>Import JSON (replaces this session ledger)
        <textarea rows={7} maxLength={512 * 1024} value={pasted}
          onChange={event => { setPasted(event.target.value); setPreview(null); }}
          placeholder="Paste a Scarp Studio architecture triage export" />
      </label>
      <button type="button" onClick={previewImport} disabled={!pasted.trim()}>Preview replacement</button>
      {preview && pasted === previewText && <div>
        <p role="status">{architectureTriageTransferNotice(preview)}</p>
        <button type="button" onClick={commitImport}>Replace session ledger with previewed import</button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}

function BaselineView({ review, store, stale, onChange }: {
  readonly review: ArchitectureReview;
  readonly store: TriageBaselineStore;
  readonly stale: boolean;
  readonly onChange: (next: TriageBaselineStore) => void;
}) {
  const [label, setLabel] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [changeFilter, setChangeFilter] = useState<TriageBaselineChangeKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const selected = store.baselines.find(item => item.id === selectedId) ?? store.baselines[0] ?? null;
  const comparison = useMemo(() => selected ? compareTriageBaselineToReview(selected, review) : null,
    [selected, review]);
  const exportResult = useMemo(() => selected ? exportTriageBaseline(selected) : null, [selected]);
  const filtered = useMemo(() => comparison?.ok
    ? filterTriageBaselineChanges(comparison.value,
      changeFilter === 'all' ? [] : [changeFilter], query) : [],
    [comparison, changeFilter, query]);

  function capture(): void {
    setError('');
    if (stale) { setError('Wait until the architecture view matches current buffers.'); return; }
    const result = addTriageBaseline(store, review, label || 'Architecture review', Date.now(), store.revision);
    if (!result.ok) { setError(result.error); return; }
    onChange(result.value);
    setSelectedId(result.value.baselines[0]?.id ?? null);
    setLabel('');
  }
  function remove(): void {
    if (!selected) return;
    setError('');
    const result = removeTriageBaseline(store, selected.id, store.revision);
    if (!result.ok) { setError(result.error); return; }
    onChange(result.value);
    setSelectedId(result.value.baselines[0]?.id ?? null);
  }
  return <section className="insights-notes" aria-label="Architecture review baselines">
    <strong>Observation baselines</strong>
    <p>Compare two bounded lexical captures. Missing observations do not prove that source code is correct.</p>
    <div className="insights-filter">
      <input type="text" aria-label="Architecture baseline label" maxLength={180} value={label}
        onChange={event => setLabel(event.target.value)} placeholder="Optional baseline label" />
      <button type="button" disabled={stale} onClick={capture}>Capture review baseline</button>
    </div>
    {store.baselines.length > 0 && <>
      <label>Comparison baseline
        <select value={selected?.id ?? ''} onChange={event => setSelectedId(Number(event.target.value))}>
          {store.baselines.map(item => <option key={item.id} value={item.id}>
            {item.label} ({visibleDate(item.capturedAt)})
          </option>)}
        </select>
      </label>
      <button type="button" onClick={remove}>Forget selected baseline</button>
      {selected && <p>{selected.findings.length} findings · {selected.complete ? 'Complete' : 'Limited'} capture</p>}
      {comparison?.ok && <>
        <p role="status">{triageBaselineDiffSummary(comparison.value)}</p>
        <div className="insights-filter">
          <label>Change category
            <select value={changeFilter} onChange={event => setChangeFilter(event.target.value as typeof changeFilter)}>
              <option value="all">All changes</option>
              <option value="new-observation">New observation</option>
              <option value="no-longer-observed">No longer observed</option>
              <option value="changed-evidence">Changed evidence</option>
              <option value="unchanged">Unchanged evidence</option>
            </select>
          </label>
          <input type="search" aria-label="Filter baseline changes" value={query} maxLength={120}
            onChange={event => setQuery(event.target.value)} placeholder="Search baseline changes" />
        </div>
        <div className="references-list">
          {filtered.slice(0, 48).map(change => <div className="references-row" key={change.key}>
            <strong>{change.after?.title ?? change.before?.title}</strong>
            <small>{change.kind} · {change.confidence}</small>
          </div>)}
          {filtered.length > 48 && <small>First 48 of {filtered.length} differences shown. Narrow the filter.</small>}
        </div>
      </>}
      {comparison && !comparison.ok && <p role="alert">{comparison.error}</p>}
      {exportResult?.ok && <label>Selected baseline JSON
        <textarea rows={4} readOnly aria-label="Exported architecture baseline JSON" value={exportResult.value} />
      </label>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function WorkspaceArchitectureTriagePanel({
  review, ledger, baselines, stale, onLedgerChange, onBaselinesChange,
}: WorkspaceArchitectureTriageProps) {
  const [filter, setFilter] = useState<ViewFilter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const projection = useMemo(() => projectArchitectureTriage(ledger, review), [ledger, review]);
  const filtered = useMemo(() => projection.observations.filter(item => {
    if (!matchesFilter(item, filter)) return false;
    const needle = query.trim().toLocaleLowerCase();
    return !needle || titleForObservation(item).toLocaleLowerCase().includes(needle) ||
      item.record?.note.toLocaleLowerCase().includes(needle) || item.key.toLocaleLowerCase().includes(needle);
  }), [projection, filter, query]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const safePage = Math.min(page, lastPage);
  const visible = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const selected = projection.observations.find(item => item.key === selectedKey) ?? null;

  return <div className="references-content" aria-label="Architecture review triage">
    <p className="insights-disclaimer">Review only; no changes to compiler results, source files or governance rules.</p>
    <p role="status">{triageSummary(projection)}</p>
    {stale && <p role="alert">The source changed after this view was captured. Refresh before recording decisions.</p>}
    {!projection.complete && <p className="sidebar-note">Capture coverage is incomplete. Missing findings are not treated as resolved.</p>}
    <div className="insights-filter">
      <input type="search" aria-label="Search architecture triage" maxLength={120} value={query}
        onChange={event => { setQuery(event.target.value); setPage(0); }}
        placeholder="Find a review decision…" />
      <select aria-label="Filter architecture triage" value={filter}
        onChange={event => { setFilter(event.target.value as ViewFilter); setPage(0); }}>
        {FILTERS.map(value => <option value={value.value} key={value.value}>{value.label}</option>)}
      </select>
    </div>
    {selected && <ReviewEditor key={selected.key} item={selected} ledger={ledger} review={review}
      stale={stale} onChange={onLedgerChange} onClose={() => setSelectedKey(null)} />}
    <div className="references-list">
      {visible.map(item => <TriageRow key={item.key} item={item}
        selected={item.key === selectedKey} disabled={stale}
        onSelect={value => setSelectedKey(value.key)} />)}
      {!visible.length && <p className="sidebar-note">No findings match this triage filter.</p>}
    </div>
    {lastPage > 0 && <div className="insights-filter">
      <button type="button" disabled={safePage === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>Previous</button>
      <span role="status">Page {safePage + 1} of {lastPage + 1}</span>
      <button type="button" disabled={safePage === lastPage} onClick={() => setPage(value => Math.min(lastPage, value + 1))}>Next</button>
    </div>}
    <TriageTransfer ledger={ledger} onChange={onLedgerChange} />
    <BaselineView review={review} store={baselines} stale={stale} onChange={onBaselinesChange} />
  </div>;
}
