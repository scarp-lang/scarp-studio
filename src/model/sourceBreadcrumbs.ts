import { scanScarpSource, type InsightToken } from '../language/sourceLex';
import type { StudioDocument } from './documents';
import { lineBreakWidth, nextLineBreak } from './sourceLines';

export type DeclarationKind = 'function' | 'record' | 'variant';
export type DeclarationKindFilter = 'all' | DeclarationKind;
export interface DeclarationRange {
  readonly name: string;
  readonly kind: DeclarationKind;
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly column: number;
}
export interface Outline {
  readonly documentId: string;
  readonly revision: number;
  readonly source: string;
  readonly starts: readonly number[];
  readonly ranges: readonly DeclarationRange[];
  readonly complete: boolean;
}

const kinds: ReadonlyMap<string, DeclarationKind> = new Map([
  ['funcra', 'function'], ['record', 'record'], ['variant', 'variant'],
]);
const stopWords = new Set(['funcra', 'record', 'variant', 'bind', 'var', 'import', 'return']);
const closes: ReadonlyMap<string, string> = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const closeTokens = new Set(closes.values());
const headerLimit = 384;
const depthLimit = 128;
const declarationLimit = 500;

function functionBody(tokens: readonly InsightToken[], from: number): number | undefined {
  const endif = Math.min(tokens.length, from + headerLimit);
  let cursor = from;
  if (tokens[cursor]?.text === '<') {
    let depth = 0;
    do {
      const token = tokens[cursor++];
      if (!token || token.kind === 'string' || ['{', '}', ';', '('].includes(token.text)) return;
      if (token.text === '<') depth++;
      else if (token.text === '>') depth--;
      else if (token.text === '>>') depth -= 2;
      if (depth < 0 || depth > depthLimit || cursor >= endif) return;
    } while (depth !== 0);
  }
  if (tokens[cursor]?.text !== '(') return;
  const parameterOpen = cursor;
  const delimiters: string[] = [];
  for (; cursor < endif; cursor++) {
    const token = tokens[cursor];
    if (token.kind === 'string') continue;
    const expected = closes.get(token.text);
    if (expected) {
      if (delimiters.length === depthLimit) return;
      delimiters.push(expected);
    } else if (closeTokens.has(token.text)) {
      if (delimiters.pop() !== token.text) return;
      if (delimiters.length === 0) { cursor++; break; }
    } else if (delimiters.length === 0 ||
               (cursor > parameterOpen && token.text === ';' && delimiters.at(-1) !== ']')) {
      return;
    }
  }
  if (tokens[cursor]?.text === '{') return cursor;
  if (tokens[cursor]?.text !== '->') return;
  const typeStart = ++cursor;
  for (; cursor < endif; cursor++) {
    const token = tokens[cursor];
    const text = token.text;
    if (token.kind === 'string' || (token.kind === 'identifier' && stopWords.has(text)) ||
        (text === ';' && delimiters.at(-1) !== ']') || text === '}') return;
    if (delimiters.length === 0 && text === '{') return cursor > typeStart ? cursor : undefined;
    if (text === '(' || text === '[' || text === '<') {
      if (delimiters.length === depthLimit) return;
      delimiters.push(text === '<' ? '>' : closes.get(text)!);
    } else if (text === '>>') {
      if (delimiters.pop() !== '>' || delimiters.pop() !== '>') return;
    } else if ((closeTokens.has(text) || text === '>') && delimiters.pop() !== text) {
      return;
    }
  }
}

export function makeOutline(document: StudioDocument): Outline {
  const source = document.content;
  const scan = scanScarpSource(source);
  const starts: number[] = [0];
  const ranges: DeclarationRange[] = [];
  const finish = (complete: boolean): Outline => Object.freeze({
    documentId: document.id, revision: document.revision, source,
    starts: Object.freeze(starts),
    ranges: Object.freeze(ranges.sort((a,b) => a.start - b.start)), complete,
  });
  // Malformed comments/strings and capped scans are not safe navigation sources.
  if (!scan.complete || scan.issues.length !== 0) return finish(false);
  for (let end = nextLineBreak(source, 0); end >= 0; end = nextLineBreak(source, starts[starts.length - 1])) {
    starts.push(end + lineBreakWidth(source,end));
  }
  const tokens = scan.tokens.filter(token => token.kind !== 'comment');
  const openings = new Map<number, {kind: DeclarationKind; name: InsightToken}>();
  let complete = true;
  for (let i = 0; i < tokens.length; i++) {
    const key = tokens[i], name = tokens[i + 1];
    const kind = key.kind === 'identifier' && kinds.get(key.text);
    if (!kind) continue;
    if (!name || name.kind !== 'identifier' || name.previewTruncated || stopWords.has(name.text)) {
      complete = false;
      continue;
    }
    const at = kind === 'function' ? functionBody(tokens, i + 2)
      : tokens[i + 2]?.text === '{' ? i + 2 : undefined;
    if (at === undefined || openings.has(at)) {
      complete = false;
      continue;
    }
    if (openings.size === declarationLimit) { complete = false; break; }
    openings.set(at, { kind, name });
  }
  const stack: { position: number; closing: string }[] = [];
  for (const [position, token] of tokens.entries()) {
    if (token.kind !== 'delimiter') continue;
    const closing = closes.get(token.text);
    if (closing) {
      if (stack.length >= depthLimit) return finish(false);
      stack.push({ position, closing });
    } else if (closeTokens.has(token.text)) {
      const open = stack.pop();
      if (!open || open.closing !== token.text) return finish(false);
      const target = openings.get(open.position);
      if (target) ranges.push(Object.freeze({
        kind: target.kind, name: target.name.text, start: target.name.start,
        end: token.end, line: target.name.line, column: target.name.column,
      }));
    }
  }
  return finish(complete && stack.length === 0 && ranges.length === openings.size);
}

export function matchesOutline(outline: Outline, document: StudioDocument): boolean {
  return outline.documentId === document.id && outline.revision === document.revision &&
    outline.source === document.content;
}

export function activeRanges(outline: Outline, line: number, column: number): readonly DeclarationRange[] {
  if (!Number.isSafeInteger(line) || line < 1 || line > outline.starts.length ||
      !Number.isSafeInteger(column) || column < 1) return [];
  const start = outline.starts[line - 1];
  const next = outline.starts[line];
  const end = next === undefined ? outline.source.length :
    outline.source.charCodeAt(next - 2) === 13 && outline.source.charCodeAt(next - 1) === 10
      ? next - 2 : next - 1;
  const offset = start + column - 1;
  if (offset > end) return [];
  return outline.ranges.filter(range => range.start <= offset && offset < range.end);
}

export function outlineTarget(outline: Outline, document: StudioDocument, entry: DeclarationRange) {
  if (!matchesOutline(outline,document) || !outline.ranges.includes(entry)) return null;
  return {
    documentId: document.id, revision: document.revision, source: document.content,
    line: entry.line, column: entry.column,
  };
}

/** Keep lexical source order and use exact declaration kind independently of
 * the search text; e.g. a record named FunctionOptions is not a function. */
export function filterOutline(
  outline: Outline, query: string, kind: DeclarationKindFilter = 'all',
): readonly DeclarationRange[] {
  const needle = query.trim().toLowerCase();
  if (!needle && kind === 'all') return outline.ranges;
  return outline.ranges.filter(entry =>
    (kind === 'all' || entry.kind === kind) &&
    (!needle || entry.name.toLowerCase().includes(needle) || entry.kind.includes(needle)));
}
