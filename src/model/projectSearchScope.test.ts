import { describe, expect, it, vi } from 'vitest';
import { listedSourcesForProjectSearch } from './projectTargets';
import { searchListedProjectSources, selectProjectSearchSources } from './projectSearch';

const root = (directory: string) => ({
  directory, path: 'C:/Scratch' + (directory ? '/' + directory : ''),
});
const file = (name: string) => ({ name, path: 'C:/Scratch/' + name });
const roots = [root('samples/app/child'), root(''), root('other'), root('samples/app')];
const files = [
  'main.srp', 'samples/app/main.srp', 'samples/app/src/a.srp',
  'samples/app/child/main.srp', 'other/main.srp', 'samples/app-old/main.srp',
].map(file);
const options = { caseSensitive: true, wholeWord: true };

describe('manifest-scoped workspace search', () => {
  it('uses deepest ownership regardless of manifest ordering, including the root case', () => {
    const nested = listedSourcesForProjectSearch(files, roots, 'samples/app');
    expect(nested).toEqual([
      { name: 'main.srp', path: files[1].path },
      { name: 'src/a.srp', path: files[2].path },
    ]);
    expect(listedSourcesForProjectSearch(files, [...roots].reverse(), ''))
      .toEqual([files[0], files[5]]);
    expect(listedSourcesForProjectSearch(files, roots, 'samples/app/child'))
      .toEqual([{ name: 'main.srp', path: files[3].path }]);
  });

  it('rejects a missing target while treating a real empty project as empty', () => {
    expect(listedSourcesForProjectSearch(files, [root('other')], '')).toBeNull();
    expect(listedSourcesForProjectSearch(files, roots, 'samples')).toBeNull();
    expect(listedSourcesForProjectSearch(files, [root('empty')], 'empty')).toEqual([]);
  });

  it('never reconstructs native paths and rejects invalid listed names or extensions', () => {
    const path = 'C:\\Scratch\\samples\\app\\OVERRIDE.SRP';
    expect(listedSourcesForProjectSearch([
      { name: 'samples/app/entry.srp', path },
      file('samples/app/../escape.srp'), file('samples/app/./alias.srp'),
      { name: 'samples/app/valid.srp', path: 'C:/Scratch/not-scarp.txt' },
    ], roots, 'samples/app')).toEqual([{ name: 'entry.srp', path }]);
  });

  it('restores standard directory priority within a nested target before the file cap', () => {
    const covering = Array.from({ length: 31 }, (_, i) => file('samples/app/practice-' + i + '/main.srp'));
    const listed = [...covering, ...['tests/check.srp', 'src/main.srp', 'main.srp', 'examples/demo.srp']
      .map(name => file('samples/app/' + name))];
    const chosen = selectProjectSearchSources(listedSourcesForProjectSearch(listed, roots, 'samples/app')!);
    expect(chosen).toHaveLength(24);
    expect(chosen.slice(0, 4).map(item => item.name))
      .toEqual(['main.srp', 'src/main.srp', 'tests/check.srp', 'examples/demo.srp']);
  });

  it('cannot spend budget on siblings or descendants owned by another project', async () => {
    const noisy = Array.from({ length: 60 }, (_, i) => file('other/lesson-' + i + '.srp'));
    const read = vi.fn(async (path: string) => {
      if (path !== files[2].path) throw new Error('unexpected read ' + path);
      return 'emit("needle")\n';
    });
    const dirty = { id: 'dirty', name: 'main.srp', path: files[1].path,
      content: 'emit("needle")', savedContent: 'emit("old")', revision: 4 };
    const entries = listedSourcesForProjectSearch([...noisy, ...files], roots, 'samples/app')!;
    const result = await searchListedProjectSources(entries, [dirty], 'needle', options, read);
    expect(read.mock.calls).toEqual([[files[2].path, 512 * 1024]]);
    expect(result).toMatchObject({ searchedFiles: 2, skippedFiles: 0, totalListedFiles: 2, truncated: false });
    expect(result?.hits.map(hit => [hit.path, hit.name, hit.fromOpenTab])).toEqual([
      [files[1].path, 'main.srp', true], [files[2].path, 'src/a.srp', false],
    ]);
  });
});
