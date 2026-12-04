import { describe, expect, it, vi } from 'vitest';
import {
  SCARP_TOGGLE_LINE_COMMENT_ACTION_ID,
  runToggleScarpLineComment,
  type StudioEditorCommandHost,
} from './editorCommands';

function model(value: string) {
  return { getValue: () => value };
}

describe('runToggleScarpLineComment', () => {
  it('returns unavailable without an editor and performs no work', async () => {
    await expect(runToggleScarpLineComment(null, 'print("ok");')).resolves.toBe('unavailable');
  });

  it('requires the exact current source, focuses, and runs the Monaco action', async () => {
    const calls: string[] = [];
    const run = vi.fn(async () => { calls.push('run'); });
    const editor: StudioEditorCommandHost = {
      focus: () => { calls.push('focus'); },
      getModel: () => model('print("ok");'),
      getAction: vi.fn((id: string) => {
        calls.push('get:' + id);
        return { run };
      }),
    };

    await expect(runToggleScarpLineComment(editor, 'print("ok");')).resolves.toBe('applied');
    expect(editor.getAction).toHaveBeenCalledWith(SCARP_TOGGLE_LINE_COMMENT_ACTION_ID);
    expect(run).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      'get:' + SCARP_TOGGLE_LINE_COMMENT_ACTION_ID,
      'focus',
      'run',
    ]);
  });

  it('refuses a stale Monaco model before action lookup or focus', async () => {
    const focus = vi.fn();
    const getAction = vi.fn(() => ({ run: vi.fn(async () => {}) }));
    const editor: StudioEditorCommandHost = {
      focus,
      getModel: () => model('old source'),
      getAction,
    };

    await expect(runToggleScarpLineComment(editor, 'new source')).resolves.toBe('stale-source');
    expect(getAction).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it('reports unavailable when Monaco does not expose the action', async () => {
    const focus = vi.fn();
    const editor: StudioEditorCommandHost = {
      focus,
      getModel: () => model('bind x = 1;'),
      getAction: vi.fn(() => null),
    };

    await expect(runToggleScarpLineComment(editor, 'bind x = 1;')).resolves.toBe('unavailable');
    expect(focus).not.toHaveBeenCalled();
  });

  it('propagates action failures so the UI can report them', async () => {
    const failure = new Error('comment action failed');
    const editor: StudioEditorCommandHost = {
      focus: vi.fn(),
      getModel: () => model('print("x");'),
      getAction: vi.fn(() => ({
        run: vi.fn(async () => { throw failure; }),
      })),
    };

    await expect(runToggleScarpLineComment(editor, 'print("x");')).rejects.toBe(failure);
  });
});
