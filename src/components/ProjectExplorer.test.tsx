import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { ProjectExplorer } from './ProjectExplorer';
import { openedDocument } from '../model/documents';

const tuple = {
  name: 'basic_tuple/main.srp',
  path: 'C:/Scarp-Practice/basic_tuple/main.srp',
};
const loop = {
  name: 'loops/main.srp',
  path: 'C:/Scarp-Practice/loops/main.srp',
};
const noop = () => {};

describe('manifest-aware Explorer SSR layout and accessibility', () => {
  it('shows an active-project indicator and explicit selectable sibling project', () => {
    const markup = renderToStaticMarkup(createElement(ProjectExplorer, {
      files: [tuple, loop],
      directories: ['basic_tuple', 'loops'],
      projectRoots: [{ directory: 'basic_tuple' }, { directory: 'loops' }],
      selectedProjectDirectory: 'basic_tuple',
      documents: [], activeId: null, busy: false,
      onOpen: noop, onSelectProject: noop,
    }));
    expect(markup).toContain('Project ✓');
    expect(markup).toContain('aria-label="Select Scarp project loops"');
    expect(markup).not.toContain('aria-label="Select Scarp project basic_tuple"');
    expect(markup).toContain('basic_tuple/');
    expect(markup).toContain('loops/');
  });

  it('exposes the manifest-bearing workspace root even without a root .srp source', () => {
    const markup = renderToStaticMarkup(createElement(ProjectExplorer, {
      files: [],
      projectRoots: [{ directory: '' }, { directory: 'basic_tuple' }],
      selectedProjectDirectory: '',
      documents: [], activeId: null, busy: false,
      onOpen: noop, onSelectProject: noop,
    }));
    expect(markup).toContain('aria-label="Folder Workspace root"');
    expect(markup).toContain('Project ✓');
    expect(markup).toContain('aria-label="Select Scarp project basic_tuple"');
  });

  it('disables project switching during a native operation', () => {
    const markup = renderToStaticMarkup(createElement(ProjectExplorer, {
      files: [loop],
      projectRoots: [{ directory: 'loops' }],
      selectedProjectDirectory: '',
      documents: [], activeId: null, busy: true,
      onOpen: noop, onSelectProject: noop,
    }));
    const button = markup.match(/<button[^>]*aria-label="Select Scarp project loops"[^>]*>/)?.[0];
    expect(button).toBeDefined();
    expect(button).toMatch(/\bdisabled\b/);
  });
});

describe('Reveal active file affordance', () => {
  const selected = openedDocument([], tuple.path, 'print(1);');
  const active = selected.documents.find(doc => doc.id === selected.id)!;
  for (const [label, document, busy, expectedDisabled] of [
    ['listed', active, false, false],
    ['busy', active, true, true],
    ['untitled', { ...active, path: null }, false, true],
    ['unlisted', { ...active, path: 'C:/outside.srp' }, false, true],
  ] as const) {
    it('shows correct reveal availability for ' + label, () => {
      const markup = renderToStaticMarkup(createElement(ProjectExplorer, {
        files: [tuple], documents: [document], activeId: document.id, busy, onOpen: noop,
      }));
      const button = markup.match(/<button[^>]*>Reveal active file<\/button>/)?.[0];
      expect(button).toBeDefined();
      expect(/\bdisabled\b/.test(button ?? '')).toBe(expectedDisabled);
    });
  }
});
