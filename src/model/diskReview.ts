import {
  currentActiveDocument, hasUnchangedEditorSession, isUnchangedSnapshot,
  type EditorState,
} from './editorState';
import { sourceTextForDisk, type StudioDocument } from './documents';
import { lineBreakWidth, nextLineBreak } from './sourceLines';
import { unicodeSafePreviewBounds, utf8ByteLength } from './utf8Text';

/** A bounded, read-only three-way preview. This is NOT a patch/merge engine:
 * disk snapshots can change immediately after inspection and may not be
 * silently used to approve a later Save or Reload. Those actions must reread
 * the scoped source and enforce their own independent safety guards.
 */
export type DiskReviewStatus =
  | 'unchanged'
  | 'external-change'
  | 'conflict'
  | 'disk-matches-editor';

export interface DiskReview {
  status: DiskReviewStatus;
  diskBytes: number;
  editorDirty: boolean;
  /** First mismatching line relative to the last loaded/saved source. */
  externalLine: number | null;
  /** First mismatch relative to the current editor buffer. */
  editorLine: number | null;
  savedExcerpt: string | null;
  diskExcerpt: string | null;
  editorExcerpt: string | null;
}

const PREVIEW_BEFORE = 42;
const PREVIEW_AFTER = 66;

function firstDifference(left: string, right: string): number | null {
  if (left === right) return null;
  const common = Math.min(left.length, right.length);
  let index = 0;
  while (index < common && left.charCodeAt(index) === right.charCodeAt(index)) index++;
  return index;
}

function firstDifferentLine(content: string, offset: number): number {
  let line = 1;
  let start = 0;
  for (;;) {
    const end = nextLineBreak(content, start);
    if (end < 0 || end >= offset) return line;
    const next = end + lineBreakWidth(content, end);
    if (next > offset) return line;
    start = next;
    line++;
  }
}

function excerpt(content: string, offset: number): string {
  if (!content.length) return '(empty file)';
  const { start, end } = unicodeSafePreviewBounds(
    content,
    Math.max(0, offset - PREVIEW_BEFORE),
    Math.min(content.length, offset + PREVIEW_AFTER),
  );
  const text = content.slice(start, end)
    .replace(/\r\n|\r|\n/g, ' ↵ ')
    .replace(/\t/g, ' ⇥ ');
  // When an insertion/deletion begins exactly at EOF, a contextual excerpt
  // still includes preceding source text. Label that boundary explicitly
  // instead of showing a seemingly identical snippet on both sides.
  return (start > 0 ? '…' : '') + (text || '(end of file)') +
    (offset === content.length ? ' [end of file]' : '') +
    (end < content.length ? '…' : '');
}

/** Compare the last saved snapshot, current buffer and a separately read
 * on-disk snapshot without mutating either side. The excerpts and byte counts
 * are UI-only. No arbitrary multiline diff allocation is required.
 */
export function inspectDiskSnapshot(document: StudioDocument, diskContent: string): DiskReview {
  const savedDiskText = sourceTextForDisk(document, document.savedContent);
  const editorDiskText = sourceTextForDisk(document, document.content);
  const external = firstDifference(savedDiskText, diskContent);
  const editor = firstDifference(editorDiskText, diskContent);
  const editorDirty = document.content !== document.savedContent;
  const status: DiskReviewStatus = external === null
    ? 'unchanged'
    : editor === null
      ? 'disk-matches-editor'
      : editorDirty
        ? 'conflict'
        : 'external-change';
  return {
    status,
    diskBytes: utf8ByteLength(diskContent),
    editorDirty,
    externalLine: external === null ? null : firstDifferentLine(savedDiskText, external),
    editorLine: editor === null ? null : firstDifferentLine(editorDiskText, editor),
    savedExcerpt: external === null ? null : excerpt(savedDiskText, external),
    diskExcerpt: external === null
      ? (editor === null ? null : excerpt(diskContent, editor))
      : excerpt(diskContent, external),
    editorExcerpt: editor === null ? null : excerpt(editorDiskText, editor),
  };
}

/** In-flight native reads cannot return a comparison for a later tab, a
 * replaced file path or an A→B→A edit that restored byte-identical content.
 */
export function isCurrentDiskReview(
  snapshot: StudioDocument, activeDocument: StudioDocument | null,
): boolean {
  return activeDocument !== null && isUnchangedSnapshot(activeDocument, snapshot);
}


/** Native Compare returns for the exact *whole editor session* where it
 * started, not merely for a tab that happens to contain the same text now.
 * A→B→A focus changes, edits to other tabs and close/reopen cycles must all
 * invalidate an asynchronous source read even if content is byte-identical.
 */
export function isCurrentDiskReviewOperation(
  started: EditorState, current: EditorState, snapshot: StudioDocument,
): boolean {
  return hasUnchangedEditorSession(started, current) &&
    isCurrentDiskReview(snapshot, currentActiveDocument(current));
}
