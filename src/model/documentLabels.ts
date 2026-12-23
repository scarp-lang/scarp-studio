import type { StudioDocument } from './documents';

/** Show the shortest distinct folder suffix for similarly named sources.
 * Only display labels change, never source ids or save paths. */
export function disambiguateDocumentNames(
  documents: readonly Pick<StudioDocument, 'id' | 'name' | 'path'>[],
): Map<string, string> {
  const labels = new Map(documents.map(document => [document.id, document.name]));
  const groups = new Map<string, typeof documents[number][]>();
  for (const document of documents) {
    const key = document.name.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(document);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const segments = group.map(document => document.path
      ? document.path.replace(/\\/g, '/').split('/').filter(Boolean)
      : [document.name]);
    const maxDepth = Math.max(...segments.map(parts => parts.length));
    const unresolved = new Set(group.map((_, index) => index));
    // A collision between two tabs should not force a third, already unique
    // tab to expose more of its path. Compare against the whole group at
    // each depth so a shorter label still distinguishes the tabs.
    for (let depth = 2; depth <= maxDepth && unresolved.size; depth++) {
      const candidates = segments.map(parts => parts.slice(-depth).join('/'));
      const counts = new Map<string, number>();
      for (const candidate of candidates) {
        const key = candidate.toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const index of unresolved) {
        if (counts.get(candidates[index].toLowerCase()) !== 1) continue;
        labels.set(group[index].id, candidates[index]);
        unresolved.delete(index);
      }
    }
    // Identical full paths, or duplicated untitled names, cannot be
    // distinguished with a suffix. Number those entries only.
    let ordinal = 1;
    for (const index of unresolved) {
      const document = group[index];
      labels.set(document.id, document.name + ' (' + ordinal++ + ')');
    }
  }
  return labels;
}
