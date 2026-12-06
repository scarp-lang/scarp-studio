import { describe, expect, it, vi } from 'vitest';
import {
  SCARP_TOGGLE_LINE_COMMENT_ACTION_ID,
  editorSourceMatchesSnapshot,
  isToggleScarpLineCommentShortcut,
  runToggleScarpLineComment,
  type StudioEditorCommandHost,
} from './editorCommands';

function model(value: string, eol = '\n') {
  return { getValue: () => value, getEOL: () => eol };
}

describe('isToggleScarpLineCommentShortcut', () => {
  const event = (overrides: Partial<Parameters<typeof isToggleScarpLineCommentShortcut>[0]> = {}) => ({
    key: '/',
    code: 'Slash',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  });

  it('accepts Ctrl+/ and Cmd+/', () => {
    expect(isToggleScarpLineCommentShortcut(event())).toBe(true);
    expect(isToggleScarpLineCommentShortcut(event({ ctrlKey: false, metaKey: true }))).toBe(true);
  });

  it('accepts a shifted layout when the produced character is still slash', () => {
    expect(isToggleScarpLineCommentShortcut(event({ shiftKey: true, key: '/' }))).toBe(true);
  });

  it('does not treat conventional Ctrl+? as Toggle Comment', () => {
    expect(isToggleScarpLineCommentShortcut(event({ shiftKey: true, key: '?' }))).toBe(false);
  });

  it('rejects plain slash and Alt-modified slash', () => {
    expect(isToggleScarpLineCommentShortcut(event({ ctrlKey: false }))).toBe(false);
    expect(isToggleScarpLineCommentShortcut(event({ altKey: true }))).toBe(false);
  });
});

describe('editorSourceMatchesSnapshot', () => {
  it('accepts the exact current source without normalization', () => {
    expect(editorSourceMatchesSnapshot(model('bind x = 1;'), 'bind x = 1;')).toBe(true);
  });

  it('accepts CRLF normalization performed by the Monaco model', () => {
    expect(editorSourceMatchesSnapshot(
      model('bind x = 1;\r\nprint(x);', '\r\n'),
      'bind x = 1;\nprint(x);',
    )).toBe(true);
  });

  it('accepts mixed source line endings when Monaco normalizes them uniformly', () => {
    expect(editorSourceMatchesSnapshot(
      model('a\nb\nc\nd', '\n'),
      'a\r\nb\nc\rd',
    )).toBe(true);
  });

  it('accepts a leading BOM omitted by Monaco getValue()', () => {
    expect(editorSourceMatchesSnapshot(
      model('bind x = 1;'),
      '\uFEFFbind x = 1;',
    )).toBe(true);
  });

  it('handles BOM omission together with Monaco EOL normalization', () => {
    expect(editorSourceMatchesSnapshot(
      model('a\r\nb\r\nc', '\r\n'),
      '\uFEFFa\nb\r\nc',
    )).toBe(true);
  });

  it('still rejects real content differences after EOL normalization', () => {
    expect(editorSourceMatchesSnapshot(
      model('bind x = 2;\nprint(x);', '\n'),
      'bind x = 1;\r\nprint(x);',
    )).toBe(false);
  });

  it('fails closed for an unexpected model EOL sequence', () => {
    expect(editorSourceMatchesSnapshot(
      model('a\nb', '\r'),
      'a\r\nb',
    )).toBe(false);
  });
});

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
