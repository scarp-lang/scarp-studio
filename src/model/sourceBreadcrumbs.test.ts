import { describe, expect, it } from 'vitest';
import { activeRanges, filterOutline, makeOutline, matchesOutline, outlineTarget } from './sourceBreadcrumbs';
import type { StudioDocument } from './documents';

function snap(content: string, revision = 0): StudioDocument {
  return { id: 'selection', name: 'sample.srp', path: null, content, savedContent: content, revision };
}
const found = (input: string) => makeOutline(snap(input)).ranges.map(range => [range.name,range.kind]);

describe('standalone active-source breadcrumbs', () => {
  it('finds nested declarations and matches Monaco coordinates across CR, LF and CRLF', () => {
    const text = 'funcra outer() {\r\n  funcra inner() {\r    print("x");\n  }\r\n}\n';
    const outline = makeOutline(snap(text));
    expect(outline.complete).toBe(true);
    expect(activeRanges(outline,3,6).map(r => r.name)).toEqual(['outer','inner']);
    expect(activeRanges(outline,5,2)).toEqual([]);
    expect(activeRanges(outline,6,1)).toEqual([]);
    expect(activeRanges(outline,3,99)).toEqual([]);
  });

  it('treats comments, strings, and raw strings as opaque', () => {
    expect(found('/* funcra ghost() { } */\n' +
      'bind a = r#"record Ghost { }"#;\n' +
      'bind b = "variant Ghost { }";\n' +
      'record Real { sample: integer }\nvariant Choice { Good(integer) }')).toEqual([
      ['Real','record'],['Choice','variant'],
    ]);
  });

  it('accepts bounded function headers with generics, tuple and array result types', () => {
    const source = 'funcra make<T>(x: T) -> [T; 2] { return [x,x]; }';
    expect(found(source)).toEqual([['make','function']]);
    const tuple = 'funcra pair(x: integer) -> (integer, integer) { return (x,x); }';
    expect(found(tuple)).toEqual([['pair','function']]);
  });

  it('does not attach an unfinished declaration to a later declaration body', () => {
    const document = snap('funcra broken() ->\nfuncra safe() { print(1); }');
    const outline = makeOutline(document);
    expect(outline.complete).toBe(false);
    expect(outline.ranges.map(r => r.name)).toEqual(['safe']);
  });

  it('refuses navigation past malformed/over-budget lexical input', () => {
    expect(makeOutline(snap('funcra a() {} /* no end')).ranges).toEqual([]);
    expect(makeOutline(snap('x'.repeat(600 * 1024))).complete).toBe(false);
    expect(makeOutline(snap('funcra bad() { [ }')).complete).toBe(false);
  });

  it('rejects stale, reopened and copied entries even when text matches', () => {
    const document = snap('record Valid { x: integer }');
    const outline = makeOutline(document);
    const entry = outline.ranges[0];
    expect(outlineTarget(outline,document,entry)?.column).toBe(8);
    expect(outlineTarget(outline,{...document,revision:2},entry)).toBe(null);
    expect(outlineTarget(outline,{...document,id:'new-session'},entry)).toBe(null);
    expect(outlineTarget(outline,document,{...entry})).toBe(null);
    expect(matchesOutline(outline,{...document,content:document.content + ' '})).toBe(false);
  });

  it('intersects kind and text without confusing a name with declaration kind', () => {
    const outline = makeOutline(snap('record FunctionOptions {}\n' +
      'funcra functionArguments() {}\nvariant ResultCase { Good(integer) }\nrecord Other {}'));
    const names = (query: string, kind?: 'all' | 'function' | 'record' | 'variant') =>
      filterOutline(outline, query, kind).map(entry => entry.name);

    expect(names(' Function ', 'record')).toEqual(['FunctionOptions']);
    expect(names(' Function ', 'function')).toEqual(['functionArguments']);
    expect(names(' Function ', 'variant')).toEqual([]);
    expect(names('', 'record')).toEqual(['FunctionOptions', 'Other']);
    expect(names(' VARIANT ')).toEqual(['ResultCase']);
    expect(names('')).toEqual(['FunctionOptions', 'functionArguments', 'ResultCase', 'Other']);
  });

  it('bounds displayed declarations and flags that the inventory was truncated', () => {
    const large = Array.from({length:510}, (_,n) => 'record Type' + n + ' {}').join('\n');
    const outline = makeOutline(snap(large));
    expect(outline.complete).toBe(false);
    expect(outline.ranges.length).toBe(500);
  });
});
