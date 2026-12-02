import { useMemo, useState } from 'react';
import type { WorkspaceArchitecture } from '../model/workspaceArchitecture';
import type { VerificationItem, VerificationPlan } from '../model/workspaceArchitectureVerificationPlan';
import {
  MAX_MANUAL_VERIFICATION_NOTE, MAX_MANUAL_VERIFICATION_ENVIRONMENT,
  manualVerificationSummaryText, projectManualVerification,
  recordManualVerification, removeManualVerification, verificationTaskFingerprint,
  type ManualVerificationLedger, type ManualVerificationOutcome,
} from '../model/workspaceArchitectureManualVerification';
import { reviewWorkspaceArchitecture } from '../model/workspaceArchitectureReview';
import { analyzeWorkspaceImpact, type ImpactDirection } from '../model/workspaceImpact';
import {
  buildArchitectureVerificationPlan,
  filterVerificationItems,
  verificationPlanSummary,
  type VerificationPhase,
  type VerificationPriority,
} from '../model/workspaceArchitectureVerificationPlan';
import {
  exportArchitectureVerificationPlan,
  VERIFICATION_EXPORT_FORMATS,
  verificationExportFilename,
  type VerificationExportFormat,
} from '../model/workspaceArchitectureVerificationExport';

/**
 * Read-only planning view. The resulting checks are suggestions, not tests
 * executed by Studio. No command is issued to the compiler, OS, or filesystem.
 */
export interface WorkspaceArchitectureVerificationProps {
  readonly architecture: WorkspaceArchitecture;
  readonly stale: boolean;
  readonly ledger: ManualVerificationLedger;
  readonly onLedgerChange: (next: ManualVerificationLedger) => void;
}

const PAGE_SIZE = 16;
const PHASES: readonly VerificationPhase[] = ['source', 'dependency', 'regression', 'manual'];
const PRIORITIES: readonly VerificationPriority[] = ['critical', 'high', 'normal', 'low'];

function clampPage(requested: number, count: number): number {
  return Math.max(0, Math.min(requested, Math.max(0, Math.ceil(count / PAGE_SIZE) - 1)));
}

/** Explicit human entry; this component does not run the suggested command. */
function ManualVerificationEditor({ item, plan, ledger, stale, onChange, onClose }: {
  readonly item: VerificationItem;
  readonly plan: VerificationPlan;
  readonly ledger: ManualVerificationLedger;
  readonly stale: boolean;
  readonly onChange: (next: ManualVerificationLedger) => void;
  readonly onClose: () => void;
}) {
  // Keep the original evidence snapshot while the editor is open, so a new
  // lexical capture cannot silently validate a previously displayed task.
  const [snapshot] = useState(() => ({
    generation: plan.generation,
    rootId: plan.rootId,
    fingerprint: verificationTaskFingerprint(item),
  }));
  const previous = ledger.records.find(record => record.id === item.id);
  const [outcome, setOutcome] = useState<ManualVerificationOutcome>(previous?.outcome ?? 'blocked');
  const [note, setNote] = useState(previous?.note ?? '');
  const [environment, setEnvironment] = useState(previous?.environment ?? '');
  const [error, setError] = useState('');
  const fresh = !stale && snapshot.fingerprint !== null &&
    plan.generation === snapshot.generation && plan.rootId === snapshot.rootId;
  function save(): void {
    setError('');
    if (!fresh || !snapshot.fingerprint) {
      setError('The proposed check changed while this form was open. Review the current plan first.');
      return;
    }
    const result = recordManualVerification(ledger, plan, {
      expectedRevision: ledger.revision, generation: snapshot.generation,
      rootId: snapshot.rootId, id: item.id, expectedFingerprint: snapshot.fingerprint,
      outcome, note, environment, at: Date.now(),
    });
    if (!result.ok) { setError(result.error); return; }
    onChange(result.value);
    onClose();
  }
  function remove(): void {
    setError('');
    if (stale) { setError('Refresh the architecture view before changing a manual record.'); return; }
    const result = removeManualVerification(ledger, {
      expectedRevision: ledger.revision, id: item.id, at: Date.now(),
    });
    if (!result.ok) { setError(result.error); return; }
    onChange(result.value);
    onClose();
  }
  return <section className="insights-notes" aria-label="Record human verification evidence">
    <strong>Manual verification of {item.title}</strong>
    <p>Record only a check you actually performed. Studio has not executed this task or confirmed your result.</p>
    <label>Observed result
      <select aria-label="Human recorded verification outcome" value={outcome}
        onChange={event => setOutcome(event.target.value as ManualVerificationOutcome)}>
        <option value="blocked">Blocked / could not complete</option>
        <option value="failed">Failed after running the check</option>
        <option value="passed">Passed after running the check</option>
      </select>
    </label>
    <label>Evidence and observed result (required)
      <textarea aria-label="Human verification evidence note" rows={4} maxLength={MAX_MANUAL_VERIFICATION_NOTE}
        value={note} onChange={event => setNote(event.target.value)}
        placeholder="Describe the command or test performed, its output, and any limitations" />
    </label>
    <label>Test environment (optional)
      <input type="text" aria-label="Manual verification environment" maxLength={MAX_MANUAL_VERIFICATION_ENVIRONMENT}
        value={environment} onChange={event => setEnvironment(event.target.value)}
        placeholder="Compiler version, OS, test suite, platform" />
    </label>
    <div className="insights-filter">
      <button type="button" disabled={!fresh} onClick={save}>Save self-reported result</button>
      {previous && <button type="button" disabled={stale} onClick={remove}>Remove recorded result</button>}
      <button type="button" onClick={onClose}>Cancel</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function WorkspaceArchitectureVerificationPanel({
  architecture, stale, ledger, onLedgerChange,
}: WorkspaceArchitectureVerificationProps) {
  const roots = useMemo(() => [
    ...architecture.modules.map(module => ({
      id: module.id, label: 'Module · ' + (module.listedName ?? module.name),
    })),
    ...architecture.symbols.filter(symbol => symbol.kind === 'function').map(symbol => ({
      id: symbol.id, label: 'Function · ' + symbol.name,
    })),
  ].slice(0, 256), [architecture]);

  const [requestedRoot, setRequestedRoot] = useState('');
  const [direction, setDirection] = useState<ImpactDirection>('both');
  const [depth, setDepth] = useState(4);
  const [ambiguous, setAmbiguous] = useState(true);
  const [crossModules, setCrossModules] = useState(true);
  const [includeLowPriority, setIncludeLowPriority] = useState(true);
  const [includeUncertain, setIncludeUncertain] = useState(true);
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState<VerificationPhase | 'all'>('all');
  const [priority, setPriority] = useState<VerificationPriority | 'all'>('all');
  const [page, setPage] = useState(0);
  const [format, setFormat] = useState<VerificationExportFormat>('markdown');
  const [showExport, setShowExport] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Do not keep a stale root when files are closed or a new architecture
  // generation no longer contains the same bounded graph entity.
  const rootId = roots.some(item => item.id === requestedRoot)
    ? requestedRoot : roots[0]?.id ?? '';
  const impact = useMemo(() => rootId ? analyzeWorkspaceImpact(architecture, rootId, {
    direction, edgeMode: 'combined', maxDepth: depth,
    includeAmbiguousCalls: ambiguous, crossModules,
  }) : null, [architecture, rootId, direction, depth, ambiguous, crossModules]);
  const review = useMemo(() => reviewWorkspaceArchitecture(architecture), [architecture]);
  const plan = useMemo(() => impact ? buildArchitectureVerificationPlan(architecture, impact, review, {
    maxItems: 128, includeLowPriority, includeUncertain, requireFreshGeneration: true,
  }) : null, [architecture, impact, review, includeLowPriority, includeUncertain]);
  const manualSummary = useMemo(() => plan ? projectManualVerification(ledger, plan) : null,
    [ledger, plan]);
  const visible = useMemo(() => plan ? filterVerificationItems(
    plan, query, phase === 'all' ? [] : [phase], priority === 'all' ? [] : [priority],
  ) : [], [plan, query, phase, priority]);
  const effectivePage = clampPage(page, visible.length);
  const pages = Math.ceil(visible.length / PAGE_SIZE);
  const current = visible.slice(effectivePage * PAGE_SIZE, (effectivePage + 1) * PAGE_SIZE);
  const exported = useMemo(() => plan && !stale && showExport
    ? exportArchitectureVerificationPlan(plan, format) : null,
    [plan, stale, showExport, format]);

  return <section className="references-content" aria-label="Architecture verification planning">
    <p className="insights-disclaimer">
      Build a proposed test and compiler-verification checklist from observed source structure.
      Studio has not executed these checks. Dependency edges are lexical candidates, not compiler proof.
    </p>
    {stale && <p role="status" className="sidebar-note">
      Source or Explorer listing changed while this architecture view was deferred.
      Refresh the observation before exporting or relying on a plan.
    </p>}
    {roots.length > 0 && <div className="insights-filter">
      <label>Verification root
        <select aria-label="Verification root" value={rootId}
          onChange={event => { setRequestedRoot(event.target.value); setPage(0); }}>
          {roots.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label>Dependency direction
        <select aria-label="Verification dependency direction" value={direction}
          onChange={event => { setDirection(event.target.value as ImpactDirection); setPage(0); }}>
          <option value="both">Both directions</option>
          <option value="incoming">Incoming dependents</option>
          <option value="outgoing">Outgoing dependencies</option>
        </select>
      </label>
      <label>Maximum dependency depth
        <input aria-label="Verification dependency depth" type="number" min={1} max={12} step={1}
          value={depth} onChange={event => {
            const value = Number(event.target.value);
            setDepth(Number.isFinite(value) ? Math.max(1, Math.min(12, Math.trunc(value))) : 1);
            setPage(0);
          }} />
      </label>
      <label><input type="checkbox" checked={ambiguous}
        onChange={event => { setAmbiguous(event.target.checked); setPage(0); }} />
        Include ambiguous call candidates</label>
      <label><input type="checkbox" checked={crossModules}
        onChange={event => { setCrossModules(event.target.checked); setPage(0); }} />
        Follow module boundaries</label>
      <label><input type="checkbox" checked={includeLowPriority}
        onChange={event => { setIncludeLowPriority(event.target.checked); setPage(0); }} />
        Include low-priority checks</label>
      <label><input type="checkbox" checked={includeUncertain}
        onChange={event => { setIncludeUncertain(event.target.checked); setPage(0); }} />
        Include uncertain evidence</label>
    </div>}
    {!rootId && <p role="status">Open a Scarp source or project module to create a proposed verification plan.</p>}
    {rootId && !impact && <p role="status">This architecture root is no longer available.</p>}
    {impact && !plan && <p role="status">
      Cannot produce a consistent plan for this source generation. Refresh the architecture view.
    </p>}
    {plan && <>
      <p role="status">{verificationPlanSummary(plan)}</p>
      {manualSummary && <div className="insights-notes">
        <strong>Human-recorded verification outcomes</strong>
        <p role="status">{manualVerificationSummaryText(manualSummary)}</p>
        {manualSummary.complete && <small>Only the self-reported checklist is complete. This is not a release certification.</small>}
        {manualSummary.unmatched > 0 && <small>{manualSummary.unmatched} historical results are outside the currently selected plan.</small>}
      </div>}
      <div className="insights-notes">
        <strong>Planning limitations</strong>
        <ul>{plan.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      </div>
      <div className="insights-filter">
        <input type="search" maxLength={120} value={query} aria-label="Search verification tasks"
          placeholder="Search proposed tasks…"
          onChange={event => { setQuery(event.target.value); setPage(0); }} />
        <label>Phase
          <select value={phase} aria-label="Verification phase"
            onChange={event => { setPhase(event.target.value as VerificationPhase | 'all'); setPage(0); }}>
            <option value="all">All phases</option>
            {PHASES.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label>Priority
          <select value={priority} aria-label="Verification priority"
            onChange={event => { setPriority(event.target.value as VerificationPriority | 'all'); setPage(0); }}>
            <option value="all">All priorities</option>
            {PRIORITIES.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <p role="status">{visible.length} matching proposed checks; {pages || 0} pages</p>
      {editingId && (() => {
        const selected = plan.items.find(item => item.id === editingId);
        return selected ? <ManualVerificationEditor key={editingId}
          item={selected} plan={plan} ledger={ledger} stale={stale}
          onChange={onLedgerChange} onClose={() => setEditingId(null)} /> : null;
      })()}
      <div className="references-list">
        {current.map(item => <article className="references-row" key={item.id}>
          <div className="references-title">
            <strong>{item.title}</strong>
            <span>{item.priority} · {item.phase} · proposed</span>
          </div>
          <p>{item.instruction}</p>
          <small>{item.explanation}</small>
          <small>{item.confidence} · observed depth {item.depth} · {item.category}</small>
          <small>{item.moduleIds.length} bounded module references · {item.sourceIds.length} evidence IDs</small>
          {(() => {
            const observation = manualSummary?.observations.find(value => value.id === item.id);
            return observation?.record ? <small>
              Human recorded: {observation.record.outcome} · {observation.isCurrent ? 'current generation' : 'stale evidence'}
            </small> : <small>Not independently tested or recorded by Studio</small>;
          })()}
          <button type="button" disabled={stale} aria-pressed={editingId === item.id}
            onClick={() => setEditingId(item.id)}>
            {manualSummary?.observations.find(value => value.id === item.id)?.record
              ? 'Update manual result' : 'Record a manual test result'}
          </button>
        </article>)}
        {!visible.length && <p className="sidebar-note">No proposed checks match this filter.</p>}
      </div>
      {ledger.events.length > 0 && <details className="insights-notes">
        <summary>Session-only manual verification audit history ({ledger.events.length})</summary>
        <ol>{ledger.events.slice(-12).map(event => <li key={event.sequence}>
          Event {event.sequence}: {event.kind} · {event.outcome ?? 'removed'} ·
          {new Date(event.at).toLocaleString()} · {event.id}
        </li>)}</ol>
      </details>}
      {pages > 1 && <div className="insights-filter">
        <button type="button" disabled={effectivePage === 0}
          onClick={() => setPage(Math.max(0, effectivePage - 1))}>Previous checks</button>
        <span role="status">Page {effectivePage + 1} of {pages}</span>
        <button type="button" disabled={effectivePage >= pages - 1}
          onClick={() => setPage(Math.min(pages - 1, effectivePage + 1))}>Next checks</button>
      </div>}
      <div className="insights-notes">
        <button type="button" disabled={stale} aria-expanded={showExport}
          onClick={() => setShowExport(value => !value)}>
          {showExport ? 'Hide proposed checklist export' : 'Review proposed checklist export'}
        </button>
        {showExport && <>
          <label>Export format
            <select value={format} aria-label="Verification export format"
              onChange={event => setFormat(event.target.value as VerificationExportFormat)}>
              {VERIFICATION_EXPORT_FORMATS.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          {exported && <>
            <p role="status">{exported.rows} complete exported rows · {exported.omittedRows} omitted.
              File suggestion: {verificationExportFilename(format)}</p>
            {exported.warning && <p className="sidebar-note">{exported.warning}</p>}
            <textarea readOnly rows={14} aria-label="Proposed architecture verification export"
              value={exported.text} />
          </>}
          {stale && <p role="status">Export is disabled until observations are current.</p>}
        </>}
      </div>
    </>}
  </section>;
}
