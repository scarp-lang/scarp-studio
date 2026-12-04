/**
 * @monaco-editor/react forwards editor.getValue(), whose default Monaco model
 * read omits a stored UTF-8 BOM. When the mounted model is known to belong to
 * the active document, prefer a caller-supplied preserve-BOM read so ordinary
 * edits cannot silently strip that marker from Studio document state.
 *
 * If mounting is incomplete/stale or the model read becomes unavailable, fall
 * back to the wrapper callback rather than reading another tab's model.
 */
export function editorContentAfterMonacoChange(
  callbackContent: string | undefined,
  readMountedValuePreservingBom: (() => string) | null,
): string {
  const fallback = callbackContent ?? '';
  if (!readMountedValuePreservingBom) return fallback;
  try {
    return readMountedValuePreservingBom();
  } catch {
    return fallback;
  }
}
