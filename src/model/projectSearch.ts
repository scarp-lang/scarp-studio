import { decodeDiskSourceText, isDirty, isScarpPath, sameFilePath, sourceTextForDisk, type StudioDocument } from './documents';
import { searchOpenFiles, type OpenFileSearchHit, type SearchOptions } from './openFileSearch';
import { utf8ByteLength } from './utf8Text';
import { projectSourceBuffersChanged } from './projectSourceState';
import { safeRelativeScarpSourceName } from './folderListing';

/** A completed project search should survive switching tabs and opening the
 * result's own source, so users can inspect several matches without rescanning.
 * In-project buffer mutations, Save As, close/reopen or replacements invalidate
 * its snapshot. Project selection/refresh and changed search options are
 * separately invalidated by the editor. In-flight searches still reject any
 * whole-editor session change, even when completed results could be retained.
 */
export function editorChangeInvalidatesProjectSearch(
  before: readonly StudioDocument[],
  after: readonly StudioDocument[],
  selectedProjectPath: string | null,
): boolean {
  return selectedProjectPath !== null &&
    projectSourceBuffersChanged(before, after, selectedProjectPath);
}


/** Explicit read-only search of ONLY the already-listed Scarp project sources.
 * A deliberately small I/O budget is distinct from the normal 4 MiB editor
 * limit. Only the selected Explorer listing is searched; no additional
 * recursive crawling or on-disk replacements occur during a search.
 */
export const MAX_PROJECT_SEARCH_FILES = 24;
export const MAX_PROJECT_SEARCH_READ_BYTES = 512 * 1024;
export const MAX_PROJECT_SEARCH_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_LISTED_SOURCES = 200;

export interface ProjectSearchSource {
  name: string;
  path: string;
}

export interface ProjectSearchHit {
  path: string;
  name: string;
  fromOpenTab: boolean;
  /** Encoding identity for the searched snapshot; editor text never contains the BOM. */
  utf8Bom: boolean;
  match: OpenFileSearchHit;
}

export interface ProjectSearchResult {
  hits: ProjectSearchHit[];
  /** Selected project sources scanned to completion in memory. */
  searchedFiles: number;
  /** Files not fully scanned, including partially scanned and inaccessible files. */
  skippedFiles: number;
  totalListedFiles: number;
  truncated: boolean;
  error: string | null;
}

/** Divide the capped, already-scoped listing fairly by actual directory.
 * Preserve the familiar root/src/tests/examples priority while giving every
 * additional Scarp practice folder its own search turn. */
function sourceGroup(name: string): string {
  const lastSlash = name.lastIndexOf('/');
  return lastSlash < 0 ? '' : name.slice(0, lastSlash);
}

/** Round-robin the project root, standard subfolders, and all validated
 * nested practice folders. Within each group, prefer listed dirty buffers
 * before main.srp and other clean sources. Never construct native paths from
 * filenames; the only paths used are the originals from the Explorer listing.
 */
export function selectProjectSearchSources(
  listed: readonly ProjectSearchSource[],
  preferredPaths: readonly string[] = [],
): ProjectSearchSource[] {
  const groups = new Map<string, ProjectSearchSource[]>();
  const seen: string[] = [];
  for (const source of listed.slice(0, MAX_LISTED_SOURCES)) {
    if (!safeRelativeScarpSourceName(source.name) || !isScarpPath(source.path) ||
        seen.some(path => sameFilePath(path, source.path))) continue;
    seen.push(source.path);
    const directory = sourceGroup(source.name);
    const existing = groups.get(directory) ?? [];
    existing.push(source);
    groups.set(directory, existing);
  }
  const priority = ['', 'src', 'tests', 'examples'];
  const directories = [...groups.keys()].sort((a, b) => {
    const p = priority.indexOf(a);
    const q = priority.indexOf(b);
    if (p >= 0 || q >= 0) {
      if (p < 0) return 1;
      if (q < 0) return -1;
      return p - q;
    }
    return a.localeCompare(b, 'en', { numeric: true });
  });
  const isPreferred = (source: ProjectSearchSource): boolean =>
    preferredPaths.some(path => sameFilePath(path, source.path));
  const isMain = (source: ProjectSearchSource): boolean =>
    source.name.toLowerCase().split('/').at(-1) === 'main.srp';
  const ordered = directories.map(directory => {
    const group = groups.get(directory)!;
    return [
      ...group.filter(isPreferred),
      ...group.filter(source => !isPreferred(source) && isMain(source)),
      ...group.filter(source => !isPreferred(source) && !isMain(source)),
    ];
  });
  const next = ordered.map(() => 0);
  const selected: ProjectSearchSource[] = [];
  let hasMore = true;
  while (hasMore && selected.length < MAX_PROJECT_SEARCH_FILES) {
    hasMore = false;
    for (let i = 0; i < ordered.length && selected.length < MAX_PROJECT_SEARCH_FILES; i++) {
      if (next[i] >= ordered[i].length) continue;
      selected.push(ordered[i][next[i]++]);
      hasMore = true;
    }
  }
  return selected;
}

/** Search takes an injected scoped, size-bounded reader and cancellation
 * predicate, so unit tests need no Tauri runtime. Disk errors are reported as
 * skipped sources; they cannot widen permissions or fall back to arbitrary paths.
 *
 * Open tabs always win over disk content. In particular an unsaved edit is
 * searched in its live buffer without rereading/overwriting it.
 */
export async function searchListedProjectSources(
  listed: readonly ProjectSearchSource[],
  openDocuments: readonly StudioDocument[],
  query: string,
  options: SearchOptions,
  readSource: (path: string, maxBytes: number) => Promise<string>,
  isCurrent: () => boolean = () => true,
): Promise<ProjectSearchResult | null> {
  const empty: ProjectSearchResult = {
    hits: [], searchedFiles: 0, skippedFiles: 0,
    totalListedFiles: listed.length, truncated: false, error: null,
  };
  const queryValidation = searchOpenFiles([], query, options);
  if (queryValidation.error) return { ...empty, error: queryValidation.error };
  if (!query) return empty;

  const selected = selectProjectSearchSources(
    listed,
    openDocuments.filter((document) => document.path !== null && isDirty(document))
      .map((document) => document.path!),
  );
  let skipped = listed.length - selected.length;
  let truncated = skipped > 0;
  let totalBytes = 0;
  const snapshots: StudioDocument[] = [];
  const mapping = new Map<string, {
    path: string;
    name: string;
    fromOpenTab: boolean;
    utf8Bom: boolean;
  }>();

  for (let index = 0; index < selected.length; index++) {
    if (!isCurrent()) return null;
    // Stop before another native read once the aggregate budget is consumed.
    const remainingBytes = MAX_PROJECT_SEARCH_TOTAL_BYTES - totalBytes;
    if (remainingBytes === 0) {
      skipped += selected.length - index;
      truncated = true;
      break;
    }
    const source = selected[index];
    // Allow the bounded scoped reader to reject a source that exceeds the
    // remaining budget before reading its contents from disk.
    const readLimit = Math.min(MAX_PROJECT_SEARCH_READ_BYTES, remainingBytes);
    const open = openDocuments.find((item) =>
      item.path !== null && sameFilePath(item.path, source.path));
    let content: string;
    let utf8Bom = false;
    let budgetContent: string;
    if (open) {
      content = open.content;
      utf8Bom = open.utf8Bom === true;
      budgetContent = sourceTextForDisk(open, open.content);
    } else {
      try {
        const diskContent = await readSource(source.path, readLimit);
        const decoded = decodeDiskSourceText(diskContent);
        content = decoded.text;
        utf8Bom = decoded.utf8Bom;
        budgetContent = diskContent;
      } catch {
        if (!isCurrent()) return null;
        skipped++;
        truncated = true;
        continue;
      }
    }
    if (!isCurrent()) return null;
    // Independently enforce both UTF-8 byte budgets against the serialized
    // source representation. A BOM still consumes three UTF-8 bytes even
    // though it is not part of Monaco's editable text.
    const sourceBytes = budgetContent.length <= readLimit
      ? utf8ByteLength(budgetContent) : readLimit + 1;
    if (sourceBytes > readLimit) {
      // A later, smaller source may still fit within remaining capacity.
      skipped++;
      truncated = true;
      continue;
    }
    totalBytes += sourceBytes;
    const document: StudioDocument = open ?? {
      id: 'project-search:' + index,
      name: source.name,
      path: source.path,
      content,
      savedContent: content,
      utf8Bom: utf8Bom || undefined,
      revision: 0,
    };
    snapshots.push(document);
    mapping.set(document.id, {
      path: source.path, name: source.name,
      fromOpenTab: open !== undefined, utf8Bom,
    });
  }
  if (!isCurrent()) return null;
  const result = searchOpenFiles(snapshots, query, options);
  return {
    hits: result.hits.flatMap((hit) => {
      const source = mapping.get(hit.documentId);
      return source ? [{ ...source, match: hit }] : [];
    }),
    searchedFiles: result.searchedDocuments,
    skippedFiles: skipped + result.skippedDocuments,
    totalListedFiles: listed.length,
    truncated: truncated || result.truncated,
    error: result.error,
  };
}
