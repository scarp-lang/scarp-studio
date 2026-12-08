import { beforeEach, describe, expect, it, vi } from 'vitest';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir } from '@tauri-apps/plugin-fs';
import { chooseSourceFolder, readFolderSource } from './folders';
import { readScarpSource } from './sourceRead';
import { searchListedProjectSources } from '../model/projectSearch';
import { listedSourcesForProjectSearch } from '../model/projectTargets';

vi.mock('@tauri-apps/api/path', () => ({
  join: vi.fn(async (parent: string, name: string) => parent + '/' + name),
}));
vi.mock('@tauri-apps/plugin-fs', () => ({ readDir: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
vi.mock('./sourceRead', () => ({ readScarpSource: vi.fn() }));

const W = 'C:/Workspace';
const folder = (name: string) => ({ name, isFile: false, isDirectory: true, isSymlink: false });
const file = (name: string) => ({ name, isFile: true, isDirectory: false, isSymlink: false });
const layout = new Map([
  [W, [folder('game'), folder('game-old'), folder('unavailable'), file('scarp.project'), file('main.srp')]],
  [W + '/game', [folder('demo'), file('scarp.project'), file('main.srp')]],
  [W + '/game-old', [file('Scarp.project'), file('main.srp')]],
  [W + '/game/demo', [file('scarp.project'), file('main.srp')]],
]);
const opts = { caseSensitive: false, wholeWord: true };

describe('search through the workspace picker listing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(open).mockResolvedValue(W);
    vi.mocked(readDir).mockImplementation(async path => {
      const entries = layout.get(String(path));
      if (!entries) throw new Error('folder inaccessible');
      return entries;
    });
    vi.mocked(readScarpSource).mockResolvedValue('print("needle");');
  });

  it('separates explicit nested searches from workspace searches and navigates via the scoped reader', async () => {
    const listing = (await chooseSourceFolder())!;
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ directory: true, recursive: true }));
    expect(listing.unavailableFolders).toEqual(['unavailable']);
    const chosen = listedSourcesForProjectSearch(listing.files, listing.projectRoots, 'game')!;
    const selected = await searchListedProjectSources(chosen, [], 'needle', opts, readScarpSource);
    expect(selected?.hits.map(h => h.path)).toEqual([W + '/game/main.srp']);
    expect(readScarpSource).toHaveBeenCalledExactlyOnceWith(W + '/game/main.srp', 512 * 1024);
    expect(await readFolderSource(selected!.hits[0].path, listing.files)).toEqual(selected!.hits[0].match.sourceContent);
    const whole = await searchListedProjectSources(listing.files, [], 'needle', opts, readScarpSource);
    expect(whole?.hits.map(h => h.path).sort()).toEqual([
      W + '/game-old/main.srp', W + '/game/demo/main.srp', W + '/game/main.srp', W + '/main.srp',
    ]);
  });

  it('cannot start another listed read after cancellation of the scoped operation', async () => {
    const listing = (await chooseSourceFolder())!;
    const chosen = listedSourcesForProjectSearch(listing.files, listing.projectRoots, 'game')!;
    let current = true;
    vi.mocked(readScarpSource).mockImplementationOnce(async () => {
      current = false;
      return 'needle';
    });
    const result = await searchListedProjectSources(chosen, [], 'needle', opts, readScarpSource, () => current);
    expect(result).toBeNull();
    expect(readScarpSource).toHaveBeenCalledTimes(1);
  });
});
