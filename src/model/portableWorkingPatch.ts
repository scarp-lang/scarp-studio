// Exact single-file review patch; never reads or writes disk or clipboard.
export const MAX_PATCH_SOURCE_UNITS = 96 * 1024;
export const MAX_PATCH_BYTES = 128 * 1024;
const utf8 = new TextEncoder();
const CONTEXT_LINES = 3;

export type PortablePatch = { status: 'ready'; text: string; bytes: number } |
  { status: 'clean' | 'limited'; message: string };

function printableSource(text: string): boolean {
  // CRLF is retained. TextEncoder would silently replace lone surrogates.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|\r(?!\n)/u.test(text)) return false;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

function quoteGitPath(path: string): string {
  let quoted = '';
  for (const byte of utf8.encode(path)) {
    if (byte === 0x22 || byte === 0x5c) quoted += '\\' + String.fromCharCode(byte);
    else if (byte < 0x20 || byte > 0x7e) quoted += '\\' + byte.toString(8).padStart(3, '0');
    else quoted += String.fromCharCode(byte);
  }
  return '"' + quoted + '"';
}

export function createPortablePatch(filename: string, savedText: string, workingText: string): PortablePatch {
  const limited = (message: string): PortablePatch => ({ status: 'limited', message });
  const leaf = filename.split(/[\\/]/).at(-1) ?? '';
  if (!/\.srp$/iu.test(leaf) || leaf.length > 192 || !printableSource(leaf) || /[\r\n\t\u2028\u2029]/u.test(leaf)) {
    return limited('This saved filename cannot be represented safely in a portable patch.');
  }
  if (savedText === workingText) return { status: 'clean', message: 'No unsaved source changes to copy.' };
  if (savedText.length > MAX_PATCH_SOURCE_UNITS || workingText.length > MAX_PATCH_SOURCE_UNITS) {
    return limited('This file exceeds the local patch preview limit.');
  }
  if (!printableSource(savedText) || !printableSource(workingText)) {
    return limited('Patch preview cannot represent isolated CR, invalid Unicode, or raw control characters.');
  }
  const oldLines = savedText.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const newLines = workingText.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let leading = 0;
  while (leading < oldLines.length && leading < newLines.length && oldLines[leading] === newLines[leading]) {
    leading++;
  }
  let trailing = 0;
  while (trailing < oldLines.length - leading && trailing < newLines.length - leading &&
      oldLines[oldLines.length - trailing - 1] === newLines[newLines.length - trailing - 1]) {
    trailing++;
  }
  const left = Math.max(0, leading - CONTEXT_LINES);
  const afterContext = Math.min(trailing, CONTEXT_LINES);
  const oldEnd = oldLines.length - trailing;
  const newEnd = newLines.length - trailing;
  const oldCount = oldEnd + afterContext - left;
  const newCount = newEnd + afterContext - left;
  const oldRange = (oldCount ? left + 1 : left) + ',' + oldCount;
  const newRange = (newCount ? left + 1 : left) + ',' + newCount;
  const oldName = quoteGitPath('a/' + leaf);
  const newName = quoteGitPath('b/' + leaf);
  const rows = [
    'diff --git ' + oldName + ' ' + newName + '\n',
    '--- ' + oldName + '\n', '+++ ' + newName + '\n',
    '@@ -' + oldRange + ' +' + newRange + ' @@\n',
  ];
  const emit = (marker: string, lines: string[], start: number, end: number) => {
    for (let index = start; index < end; index++) {
      const line = lines[index];
      rows.push(marker + line);
      if (!line.endsWith('\n')) rows.push('\n\\ No newline at end of file\n');
    }
  };
  emit(' ', oldLines, left, leading);
  emit('-', oldLines, leading, oldEnd);
  emit('+', newLines, leading, newEnd);
  emit(' ', oldLines, oldEnd, oldEnd + afterContext);
  const text = rows.join('');
  const bytes = utf8.encode(text).length;
  if (bytes > MAX_PATCH_BYTES) {
    return limited('These changes exceed the complete patch limit. No partial patch was produced.');
  }
  return { status: 'ready', text, bytes };
}
