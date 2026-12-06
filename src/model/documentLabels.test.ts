import { describe, expect, it } from 'vitest';
import { disambiguateDocumentNames } from './documentLabels';

describe('multi-project workspace editor tab names', () => {
  it('identifies same-named sources by their shortest unique parent folder', () => {
    const labels = disambiguateDocumentNames([
      { id: 'tuple', name: 'main.srp', path: 'C:/Scarp-Practice/basic_tuple/main.srp' },
      { id: 'loop', name: 'main.srp', path: 'C:/Scarp-Practice/loops/main.srp' },
      { id: 'other', name: 'helper.srp', path: 'C:/Scarp-Practice/loops/helper.srp' },
    ]);
    expect(labels.get('tuple')).toBe('basic_tuple/main.srp');
    expect(labels.get('loop')).toBe('loops/main.srp');
    expect(labels.get('other')).toBe('helper.srp');
  });

  it('adds deeper folder context when different projects each have src/main.srp', () => {
    const labels = disambiguateDocumentNames([
      { id: 'tuple', name: 'main.srp', path: 'C:/Scarp-Practice/basic_tuple/src/main.srp' },
      { id: 'loop', name: 'main.srp', path: 'C:/Scarp-Practice/loops/src/main.srp' },
    ]);
    expect(labels.get('tuple')).toBe('basic_tuple/src/main.srp');
    expect(labels.get('loop')).toBe('loops/src/main.srp');
  });

  it('does not expand a unique suffix just because other tabs need more context', () => {
    const labels = disambiguateDocumentNames([
      { id: 'left', name: 'main.srp', path: 'C:/Workspace/left/src/main.srp' },
      { id: 'right', name: 'main.srp', path: 'C:/Workspace/right/src/main.srp' },
      { id: 'solo', name: 'main.srp', path: 'C:/Workspace/solo/main.srp' },
    ]);
    expect(labels.get('left')).toBe('left/src/main.srp');
    expect(labels.get('right')).toBe('right/src/main.srp');
    expect(labels.get('solo')).toBe('solo/main.srp');
  });

  it('numbers only unresolved aliases and preserves useful labels for other tabs', () => {
    const names = [
      { id: 'one', name: 'main.srp', path: 'C:/Workspace/duplicate/main.srp' },
      { id: 'two', name: 'Main.srp', path: 'c:/workspace/DUPLICATE/Main.srp' },
      { id: 'unique', name: 'main.srp', path: 'C:/Workspace/examples/main.srp' },
    ];
    const labels = disambiguateDocumentNames(names);
    expect(labels.get('one')).toBe('main.srp (1)');
    expect(labels.get('two')).toBe('Main.srp (2)');
    expect(labels.get('unique')).toBe('examples/main.srp');
    expect(new Set([...labels.values()].map(label => label.toLowerCase())).size).toBe(3);
  });

  it('handles Windows separators and unresolved duplicate names', () => {
    const labels = disambiguateDocumentNames([
      { id: 'tuple', name: 'main.srp', path: 'C:\\Workspace\\tuples\\main.srp' },
      { id: 'loop', name: 'main.srp', path: 'C:/Workspace/loops/main.srp' },
    ]);
    expect(labels.get('tuple')).toBe('tuples/main.srp');
    expect(labels.get('loop')).toBe('loops/main.srp');
    const unnamed = disambiguateDocumentNames([
      { id: 'a', name: 'Untitled.srp', path: null },
      { id: 'b', name: 'Untitled.srp', path: null },
    ]);
    expect(unnamed.get('a')).toBe('Untitled.srp (1)');
    expect(unnamed.get('b')).toBe('Untitled.srp (2)');
  });
});
