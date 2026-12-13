import { describe, expect, it } from 'vitest';
import {
  createSourceBookmark, resolveSourceBookmark, removeSourceBookmark,
  resolveSourceBookmarks, bookmarkTargetForCurrentSource,
  filterSourceBookmarks, bookmarkSourceLine,
  MAX_BOOKMARKS_PER_DOCUMENT, MAX_STUDIO_BOOKMARKS,
  MAX_BOOKMARK_SOURCE_LINES, MAX_BOOKMARK_LABEL_UNITS,
} from './sourceBookmarks';
import type { StudioDocument } from './documents';

function doc(content: string, revision = 0): StudioDocument {
  return {
    id: 'main', name: 'main.srp', path: 'C:/Scarp/main.srp',
    content, savedContent: content, revision,
  };
}
function bookmark(source: string, line: number, column = 1) {
  return createSourceBookmark([doc(source)], [], 'main', line, column, 1);
}

describe('session-only source bookmarks', () => {
  it('creates a bookmark on an exact nonempty code line', () => {
    const source = 'funcra run() {\n    print("hello");\n}';
    const marked = bookmark(source, 2, 5);
    expect(marked).toMatchObject({
      documentId: 'main', originalLine: 2,
      originalColumn: 5, anchor: '    print("hello");',
      label: 'print("hello");', revision: 0,
    });
    expect(resolveSourceBookmark(marked, [doc(source)]))
      .toMatchObject({ status: 'current', line: 2, column: 5 });
  });

  it('keeps bookmark coordinates across CRLF and Unicode text', () => {
    const source = 'print("नमस्ते");\r\nprint("🚀");';
    const marked = bookmark(source, 2, 7);
    expect(marked.anchor).toBe('print("🚀");');
    expect(resolveSourceBookmark(marked, [doc(source)]))
      .toMatchObject({ status: 'current', line: 2, column: 7 });
  });

  it('bounds a clipped bookmark label without splitting supplementary characters', () => {
    for (const length of [MAX_BOOKMARK_LABEL_UNITS - 2, MAX_BOOKMARK_LABEL_UNITS - 1]) {
      const anchor = 'क'.repeat(length) + '🚀tail';
      const marked = bookmark(anchor, 1);
      expect(marked.anchor).toBe(anchor);
      expect(marked.label).toBe('क'.repeat(length) + '…');
      expect(marked.label.length).toBeLessThanOrEqual(MAX_BOOKMARK_LABEL_UNITS);
      expect(() => encodeURIComponent(marked.label)).not.toThrow();
    }
    const exact = 'क'.repeat(MAX_BOOKMARK_LABEL_UNITS - 2) + '🚀';
    expect(bookmark(exact, 1).label).toBe(exact);
  });

  it('finds literal text past the label preview without joining independent fields', () => {
    const source = doc('x'.repeat(MAX_BOOKMARK_LABEL_UNITS) + '\tTASK🚀');
    const marked = bookmark(source.content, 1);
    const entries = resolveSourceBookmarks([marked], [source]);
    const filtered = (query: string) => filterSourceBookmarks(entries, 'main',
      { scope: 'active', status: 'all', query, order: 'source' });
    expect(filtered('task🚀')).toEqual(entries);
    expect(filtered('x task')).toEqual(entries);
    expect(filtered('MAIN.SRP')).toEqual(entries);
    expect(filtered('task🚀 main.srp')).toEqual([]);
    expect(filtered('…')).toEqual([]);
  });

  it('finds canonically equivalent Unicode anchors and filenames without changing navigation', () => {
    const source = { ...doc('print("cafe\u0301");'), name: '\u00c5.srp' };
    const marked = createSourceBookmark([source], [], 'main', 1, 1, 1);
    const entries = resolveSourceBookmarks([marked], [source]);
    const search = (query: string) => filterSourceBookmarks(entries, 'main',
      { scope: 'active', status: 'all', query, order: 'created' });
    expect(search('CAF\u00c9')).toEqual(entries);
    expect(search('a\u030a.srp')).toEqual(entries);
    expect(search('cafe')).toEqual([]);
    expect(resolveSourceBookmark(marked, [doc('print("caf\u00e9");')]).status).toBe('stale');
  });

  it('relocates a unique line after a preceding insert', () => {
    const marked = bookmark('first\nsecond\nthird', 2);
    const changed = doc('new\nfirst\nsecond\nthird', 2);
    const resolved = resolveSourceBookmark(marked, [changed]);
    expect(resolved).toMatchObject({ status: 'relocated', line: 3 });
    expect(bookmarkSourceLine(changed, marked)).toBe('second');
  });

  it('never guesses among two identical changed line candidates', () => {
    const marked = bookmark('start\nunique\nend', 2);
    const newDoc = doc('unique\nstart\nunique\nend');
    const resolved = resolveSourceBookmark(marked, [newDoc]);
    expect(resolved.status).toBe('stale');
    expect(resolved.line).toBeNull();
  });

  it('retains original coordinate when the same anchor still appears there', () => {
    const source = 'same\nsame\nend';
    const marked = bookmark(source, 2);
    expect(resolveSourceBookmark(marked, [doc(source)]).status).toBe('current');
  });

  it('marks deleted and edited anchor text stale', () => {
    const marked = bookmark('one\ntwo\nthree', 2);
    expect(resolveSourceBookmark(marked, [doc('one\nthree')]).status).toBe('stale');
    expect(resolveSourceBookmark(marked, [doc('one\nTWO\nthree')]).status).toBe('stale');
  });

  it('never opens a closed document without an explicit new editor open', () => {
    const marked = bookmark('print(1);', 1);
    expect(resolveSourceBookmark(marked, [])).toMatchObject({
      status: 'closed', line: null, column: null,
    });
  });

  it('rejects blank or oversized line anchors and out-of-range columns', () => {
    for (const source of ['', '  ', '\t']) {
      expect(() => bookmark(source, 1)).toThrow(/non-empty/);
    }
    expect(() => bookmark('x'.repeat(241), 1)).toThrow(/non-empty/);
    expect(() => bookmark('hi', 1, 99)).toThrow(/column/);
    expect(() => bookmark('hi', 2)).toThrow(/limit/);
  });

  it('rejects invalid numeric positions and unknown documents', () => {
    const documents = [doc('one')];
    for (const line of [0, -1, NaN, Infinity, 1.5]) {
      expect(() => createSourceBookmark(documents, [], 'main', line, 1, 0))
        .toThrow();
    }
    expect(() => createSourceBookmark(documents, [], 'missing', 1, 1, 0))
      .toThrow(/No open/);
    expect(() => createSourceBookmark(documents, [], 'main', 1, 1, -1))
      .toThrow();
  });

  it('rejects duplicate bookmarks on the same line', () => {
    const document = doc('a\nb');
    const first = createSourceBookmark([document], [], 'main', 1, 1, 1);
    expect(() => createSourceBookmark([document], [first], 'main', 1, 1, 2))
      .toThrow(/already bookmarked/);
  });

  it('limits per-document bookmarks separately from global session cap', () => {
    const source = Array.from({length: MAX_BOOKMARKS_PER_DOCUMENT + 2},
      (_, i) => 'print('+i+');').join('\n');
    const document = doc(source);
    const bookmarks = Array.from({length: MAX_BOOKMARKS_PER_DOCUMENT},
      (_, i) => createSourceBookmark(
        [document],
        Array.from({length:i}, (_, j) => ({...bookmark(source,j+1), id:'b'+j})),
        'main', i+1, 1, i+100,
      ));
    expect(() => createSourceBookmark(
      [document], bookmarks, 'main', MAX_BOOKMARKS_PER_DOCUMENT+1, 1, 99,
    )).toThrow(/Maximum 40/);
    const oversized = Array.from({ length: MAX_STUDIO_BOOKMARKS }, (_, i) =>
      ({...bookmarks[0], id:'duplicate'+i}));
    expect(() => createSourceBookmark([document], oversized, 'main', 1, 1, 9))
      .toThrow(/limit reached/);
  });

  it('removes only the requested stable bookmark ID', () => {
    const a = bookmark('one\ntwo', 1);
    const b = {...a, id:'second', originalLine: 2, anchor:'two'};
    expect(removeSourceBookmark([a,b], 'second')).toEqual([a]);
    expect(removeSourceBookmark([a,b], 'missing')).toEqual([a,b]);
  });

  it('never navigates to a stale/closed source', () => {
    const marked = bookmark('first\nsecond', 2);
    const changed = doc('first\nchanged', 3);
    const stale = resolveSourceBookmarks([marked], [changed])[0];
    expect(bookmarkTargetForCurrentSource(stale, [changed])).toBeNull();
    const closed = resolveSourceBookmarks([marked], [])[0];
    expect(bookmarkTargetForCurrentSource(closed, [])).toBeNull();
  });

  it('produces a validated source-bound target for current text', () => {
    const source = doc('first\nsecond', 2);
    const marked = bookmark(source.content, 2);
    const resolved = resolveSourceBookmarks([marked], [source])[0];
    expect(bookmarkTargetForCurrentSource(resolved, [source])).toMatchObject({
      documentId: source.id, revision: 2, source: source.content, line: 2,
    });
  });

  it('filters by status, active tab and query without regex execution', () => {
    const source = doc('print(1);\nprint(2);');
    const a = createSourceBookmark([source], [], 'main', 1, 1, 1);
    const b = {...a, id: 'other', documentId: 'other', documentName: 'other.srp'};
    const entries = resolveSourceBookmarks([a,b], [source]);
    expect(filterSourceBookmarks(entries, 'main',
      { scope:'active', status:'all', query:'', order:'created' })).toHaveLength(1);
    expect(filterSourceBookmarks(entries, null,
      { scope:'all', status:'closed', query:'', order:'created' })).toHaveLength(1);
    expect(filterSourceBookmarks(entries, 'main',
      { scope:'all', status:'all', query:'other', order:'source' })).toHaveLength(1);
    expect(filterSourceBookmarks(entries, 'main',
      { scope:'all', status:'all', query:'x'.repeat(121), order:'source' }))
      .toEqual([]);
  });

  it('returns independent deterministic resolutions and never mutates source', () => {
    const source = doc('hello\nworld');
    const marked = bookmark(source.content, 2);
    const a = resolveSourceBookmarks([marked], [source]);
    const b = resolveSourceBookmarks([marked], [source]);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(source.content).toBe('hello\nworld');
  });

  it('reads the latest source snapshot once per bookmarked document', () => {
    let content = Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\r\n');
    const marks = Array.from({ length: 40 }, (_, i) => bookmark(content, i + 1, 3));
    let reads = 0;
    const observed = {
      ...doc(content),
      get content() { reads++; return content; },
    };
    expect(resolveSourceBookmarks(marks, [observed]).map(row => row.location.status))
      .toEqual(Array(40).fill('current'));
    expect(reads).toBe(1);
    content = 'header 🚀\r\n' + content;
    expect(resolveSourceBookmarks(marks, [observed]).map(row => row.location.line))
      .toEqual(Array.from({ length: 40 }, (_, i) => i + 2));
    expect(reads).toBe(2);
  });

  it('matches single-bookmark behavior across mixed tabs, moves and ambiguous anchors', () => {
    const a = bookmark('first\r\nmove\r\nkeep\r\ngone', 1);
    const moved = bookmark('first\r\nmove\r\nkeep\r\ngone', 2);
    const current = bookmark('first\r\nmove\r\nkeep\r\ngone', 3);
    const deleted = bookmark('first\r\nmove\r\nkeep\r\ngone', 4);
    const large = { ...a, documentId: 'large' };
    const closed = { ...a, documentId: 'closed' };
    const invalid = { ...a, anchor: '' };
    const docs = [
      doc('absent\r\nfirst\r\nkeep\r\nmove\r\nfirst', 3),
      { ...doc('x\n'.repeat(MAX_BOOKMARK_SOURCE_LINES)), id: 'large' },
    ];
    const marks = [large, a, closed, moved, current, invalid, deleted];
    const batch = resolveSourceBookmarks(marks, docs);
    expect(batch.map(row => row.location)).toEqual(
      marks.map(mark => resolveSourceBookmark(mark, docs)),
    );
    expect(batch.map(row => row.location.status)).toEqual([
      'unavailable', 'stale', 'closed', 'relocated', 'current', 'stale', 'stale',
    ]);
    expect(batch[1].location.reason).toMatch(/Multiple identical/);
    expect(batch[6].location.reason).toMatch(/changed or was removed/);
  });
});
