import { describe, expect, it, vi } from 'vitest';
import {
  SCARP_TOGGLE_LINE_COMMENT_ACTION_ID,
  runToggleScarpLineComment,
  type StudioEditorCommandHost,
} from './editorCommands';

describe('runToggleScarpLineComment', () => {
  it('returns false without an editor and performs no work', async () => {
    await expect(runToggleScarpLineComment(null)).resolves.toBe(false);
  });

  it('requests the Monaco line-comment action, focuses, and runs it', async () => {
    const calls: string[] = [];
    const run = vi.fn(async () => { calls.push('run'); });
    const editor: StudioEditorCommandHost = {
      focus: () => { calls.push('focus'); },
      getAction: vi.fn((id: string) => {
        calls.push('get:' + id);
        return { run };
      }),
    };

    await expect(runToggleScarpLineComment(editor)).resolves.toBe(true);
    expect(editor.getAction).toHaveBeenCalledWith(SCARP_TOGGLE_LINE_COMMENT_ACTION_ID);
    expect(run).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      'get:' + SCARP_TOGGLE_LINE_COMMENT_ACTION_ID,
      'focus',
      'run',
    ]);
  });

  it('does not focus when Monaco does not expose the action', async () => {
    const focus = vi.fn();
    const editor: StudioEditorCommandHost = {
      focus,
      getAction: vi.fn(() => null),
    };

    await expect(runToggleScarpLineComment(editor)).resolves.toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });

  it('propagates action failures so the UI can report them', async () => {
    const failure = new Error('comment action failed');
    const editor: StudioEditorCommandHost = {
      focus: vi.fn(),
      getAction: vi.fn(() => ({
        run: vi.fn(async () => { throw failure; }),
      })),
    };

    await expect(runToggleScarpLineComment(editor)).rejects.toBe(failure);
  });
});
