import type { ClosedWorkspaceSource } from '../model/closedWorkspaceSources';

interface Props {
  entries: readonly ClosedWorkspaceSource[];
  busy: boolean;
  onReopen: (entry: ClosedWorkspaceSource) => void;
  onClear: (entries: readonly ClosedWorkspaceSource[]) => void;
}

export function ClosedWorkspaceSources({ entries, busy, onReopen, onClear }: Props) {
  return <details className="sidebar-section" aria-label="Recently closed workspace sources">
    <summary>Recently Closed ({entries.length})</summary>
    {!entries.length ? <p className="sidebar-note">No recently closed saved workspace sources.</p> : <>
      <button type="button" className="file-row" disabled={busy} onClick={() => onClear(entries)}>
        Clear recently closed history
      </button>
      {entries.map(entry => <button key={entry.path} type="button" className="file-row"
        disabled={busy} title={entry.name} onClick={() => onReopen(entry)}>
        <span className="file-name">{entry.name}</span>
      </button>)}
    </>}
  </details>;
}
