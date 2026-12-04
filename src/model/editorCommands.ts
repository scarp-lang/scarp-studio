export const SCARP_TOGGLE_LINE_COMMENT_ACTION_ID = 'editor.action.commentLine';

export interface StudioEditorAction {
  run(): Promise<void>;
}

export interface StudioEditorModel {
  getValue(): string;
}

export interface StudioEditorCommandHost {
  focus(): void;
  getAction(id: string): StudioEditorAction | null;
  getModel(): StudioEditorModel | null;
}

export type ScarpEditorCommandResult = 'applied' | 'unavailable' | 'stale-source';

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
  if (!model || model.getValue() !== expectedSource) return 'stale-source';
  const action = editor.getAction(SCARP_TOGGLE_LINE_COMMENT_ACTION_ID);
  if (!action) return 'unavailable';
  editor.focus();
  await action.run();
  return 'applied';
}
