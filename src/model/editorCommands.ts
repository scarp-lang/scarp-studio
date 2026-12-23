export const SCARP_TOGGLE_LINE_COMMENT_ACTION_ID = 'editor.action.commentLine';

export interface StudioEditorAction {
  run(): Promise<void>;
}

export interface StudioEditorModel {
  getValue(): string;
  getEOL(): string;
}

export interface StudioEditorCommandHost {
  focus(): void;
  getAction(id: string): StudioEditorAction | null;
  getModel(): StudioEditorModel | null;
}

export type ScarpEditorCommandResult = 'applied' | 'unavailable' | 'stale-source';

function sourceWithModelEol(source: string, eol: string): string {
  return source.replace(/\r\n|\r|\n/g, eol);
}

/**
 * Monaco stores one model EOL sequence even when the loaded source used mixed
 * line endings. Compare the exact logical text after applying that model EOL;
 * content changes still fail closed, but CRLF/mixed-EOL normalization alone
 * cannot create a false stale-source result.
 */
export function editorSourceMatchesSnapshot(
  model: StudioEditorModel,
  expectedSource: string,
): boolean {
  const actual = model.getValue();
  if (actual === expectedSource) return true;
  // Monaco records a leading BOM separately and getValue() omits it by
  // default. Treat that representation detail like EOL normalization rather
  // than weakening comparison of the remaining source text.
  const comparableSource = expectedSource.startsWith('\uFEFF')
    ? expectedSource.slice(1)
    : expectedSource;
  if (actual === comparableSource) return true;
  const eol = model.getEOL();
  if (eol !== '\n' && eol !== '\r\n') return false;
  return actual === sourceWithModelEol(comparableSource, eol);
}

export interface ScarpCommentShortcutEvent {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Recognize the user-facing Ctrl/Cmd+/ shortcut without assuming that every
 * keyboard layout produces "/" from an unshifted physical Slash key.
 *
 * If the produced character is "/", Shift is allowed (some layouts need it).
 * If only the physical key identifies Slash, Shift is rejected so Ctrl+? on a
 * conventional US layout cannot be mistaken for Toggle Comment.
 */
export function isToggleScarpLineCommentShortcut(
  event: ScarpCommentShortcutEvent,
): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
  if (event.key === '/') return true;
  return event.code === 'Slash' && !event.shiftKey;
}

/**
 * Invoke Monaco's registered Scarp line-comment action instead of rewriting
 * source text independently. The Scarp language configuration owns the `//`
 * syntax and Monaco owns selection/indentation behavior.
 *
 * Exact source identity is checked immediately before action lookup. This
 * prevents a toolbar/palette click from mutating a Monaco model that is still
 * displaying an older snapshot during a same-tab controlled update.
 *
 * This helper never reads or writes source files.
 */
export async function runToggleScarpLineComment(
  editor: StudioEditorCommandHost | null,
  expectedSource: string,
): Promise<ScarpEditorCommandResult> {
  if (!editor) return 'unavailable';
  const model = editor.getModel();
  if (!model || !editorSourceMatchesSnapshot(model, expectedSource)) return 'stale-source';
  const action = editor.getAction(SCARP_TOGGLE_LINE_COMMENT_ACTION_ID);
  if (!action) return 'unavailable';
  editor.focus();
  await action.run();
  return 'applied';
}
