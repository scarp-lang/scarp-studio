export const SCARP_TOGGLE_LINE_COMMENT_ACTION_ID = 'editor.action.commentLine';

export interface StudioEditorAction {
  run(): Promise<void>;
}

export interface StudioEditorCommandHost {
  focus(): void;
  getAction(id: string): StudioEditorAction | null;
}

/**
 * Invoke Monaco's registered Scarp line-comment action instead of rewriting
 * source text independently. The Scarp language configuration owns the `//`
 * syntax and Monaco owns selection/indentation behavior.
 *
 * Returns false when no compatible editor action is available. Callers decide
 * how to surface that state; this helper never reads or writes source files.
 */
export async function runToggleScarpLineComment(
  editor: StudioEditorCommandHost | null,
): Promise<boolean> {
  if (!editor) return false;
  const action = editor.getAction(SCARP_TOGGLE_LINE_COMMENT_ACTION_ID);
  if (!action) return false;
  editor.focus();
  await action.run();
  return true;
}
