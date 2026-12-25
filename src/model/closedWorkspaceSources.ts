import { isDirty, isScarpPath, sameFilePath, type StudioDocument } from './documents';
import { safeRelativeScarpSourceName } from './folderListing';

export const MAX_CLOSED_WORKSPACE_SOURCES = 20;

export interface ClosedWorkspaceSource {
  readonly name: string;
  readonly path: string;
}

type History = readonly ClosedWorkspaceSource[];

function uniqueListedSource(path: string, listed: History): ClosedWorkspaceSource | undefined {
  const matches = listed.filter(source => sameFilePath(source.path, path));
  return matches.length === 1 && isScarpPath(matches[0].path) &&
    safeRelativeScarpSourceName(matches[0].name) ? matches[0] : undefined;
}

/** Re-resolve an actual rendered entry, never the string from a stale click.
 * Refresh may prune entries; a later close of the same name gets a new object. */
export function resolveClosedWorkspaceSource(
  history: History, entry: ClosedWorkspaceSource, listed: History,
): string | undefined {
  if (!history.includes(entry)) return undefined;
  const source = uniqueListedSource(entry.path, listed);
  return source?.path === entry.path && source.name === entry.name ? source.path : undefined;
}

/** Keep only clean named closures from the current list. No text, external
 * paths, editor snapshots or persistent history are produced. */
export function reconcileClosedWorkspaceSources(
  history: History, before: readonly StudioDocument[], after: readonly StudioDocument[],
  listed: History, activeId: string | null,
): History {
  const remaining = new Set(after.map(doc => doc.id));
  const stillOpen = (path: string) => after.some(doc => doc.path !== null && sameFilePath(doc.path, path));
  const removed = [...before].reverse().filter(doc => !remaining.has(doc.id));
  removed.sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId));

  const recent: ClosedWorkspaceSource[] = [];
  for (const doc of removed) {
    if (!doc.path || isDirty(doc) || !isScarpPath(doc.path) || stillOpen(doc.path)) continue;
    const source = uniqueListedSource(doc.path, listed);
    if (!source || recent.some(entry => sameFilePath(entry.path, source.path))) continue;
    recent.push({ name: source.name, path: source.path });
  }
  for (const entry of history) {
    if (!stillOpen(entry.path) && resolveClosedWorkspaceSource(history, entry, listed) !== undefined
        && !recent.some(source => sameFilePath(source.path, entry.path))) {
      recent.push(entry);
    }
  }
  const bounded = recent.slice(0, MAX_CLOSED_WORKSPACE_SOURCES);
  return bounded.length === history.length && bounded.every((entry, i) => entry === history[i])
    ? history : bounded;
}
