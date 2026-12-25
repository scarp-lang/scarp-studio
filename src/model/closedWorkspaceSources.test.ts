import { describe, expect, it } from 'vitest';
import { openedDocument, updateContent } from './documents';
import {
  MAX_CLOSED_WORKSPACE_SOURCES, reconcileClosedWorkspaceSources, resolveClosedWorkspaceSource,
} from './closedWorkspaceSources';

const source = (name: string) => ({ name, path: 'C:/fixture/' + name });

describe('Recently Closed workspace sources', () => {
  it('records only clean named listed closures using the exact listing path and relative label', () => {
    const a = source('src/a.srp'), b = source('tests/b.srp');
    const opened = openedDocument([], 'c:/FIXTURE/src/a.srp', 'saved text');
    const more = openedDocument(opened.documents, b.path, 'saved');
    const dirty = updateContent(more.documents, more.id, 'unsaved');
    const external = openedDocument(dirty, 'C:/outside.srp', 'other');
    const history = reconcileClosedWorkspaceSources([], external.documents, [], [a, b], opened.id);
    expect(history).toEqual([a]);
    expect(history[0]).not.toBe(a);
    expect(Object.keys(history[0]).sort()).toEqual(['name', 'path']);
  });

  it('refuses untitled and ambiguous alias sources without opening a path', () => {
    const a = source('a.srp');
    const opened = openedDocument([], a.path, '');
    const untitled = [{ ...opened.documents[0], path: null }];
    expect(reconcileClosedWorkspaceSources([], untitled, [], [a], null)).toEqual([]);
    expect(reconcileClosedWorkspaceSources([], opened.documents, [],
      [a, { ...a, path: 'c:/FIXTURE/a.srp' }], null)).toEqual([]);
  });

  it('prunes removed or renamed entries, and ordinary reopen retires the old object', () => {
    const a = source('src/main.srp'), opened = openedDocument([], a.path, '');
    const h = reconcileClosedWorkspaceSources([], opened.documents, [], [a], null);
    expect(resolveClosedWorkspaceSource(h, h[0], [a])).toBe(a.path);
    expect(resolveClosedWorkspaceSource(h, { ...h[0] }, [a])).toBeUndefined();
    expect(resolveClosedWorkspaceSource(h, h[0], [{ ...a, name: 'other/main.srp' }])).toBeUndefined();
    expect(reconcileClosedWorkspaceSources(h, [], [], [], null)).toEqual([]);
    const afterReopen = reconcileClosedWorkspaceSources(h, [], opened.documents, [a], null);
    const closedAgain = reconcileClosedWorkspaceSources(afterReopen, opened.documents, [], [a], null);
    expect(resolveClosedWorkspaceSource(closedAgain, h[0], [a])).toBeUndefined();
  });

  it('keeps bulk active closure first, then reverse tab order, capped to the latest 20', () => {
    let docs: ReturnType<typeof openedDocument>['documents'] = [];
    const list = Array.from({ length: 25 }, (_, i) => source(i + '.srp'));
    let first = '';
    for (const file of list) {
      const opened = openedDocument(docs, file.path, '');
      docs = opened.documents;
      if (!first) first = opened.id;
    }
    const history = reconcileClosedWorkspaceSources([], docs, [], list, first);
    expect(history).toHaveLength(MAX_CLOSED_WORKSPACE_SOURCES);
    expect(history.slice(0, 3).map(entry => entry.name)).toEqual(['0.srp', '24.srp', '23.srp']);
  });
});
