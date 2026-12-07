/** Fixed Studio limits smaller than the Scarp CLI defaults.
 * A Run receives only this explicit, session-local UTF-8 snapshot.
 * Native Rust repeats every check; UI validation is not a security boundary.
 */
export const MAX_INPUT_BYTES = 16 * 1024;
export const MAX_INPUT_LINE_BYTES = 4096;
export const MAX_INPUT_LINES = 256;

const TOTAL_LIMIT_ERROR = "Program input exceeds Studio's 16 KiB UTF-8 limit.";

export interface ProgramInputInspection {
  bytes: number;
  lines: number;
  error: string | null;
}

/** Count the displayed metrics and validate the exact source in one pass.
 * Like the native validator, only LF separates supplied lines and its byte
 * (plus any preceding CR) belongs to the line it terminates. A terminal LF
 * therefore adds no phantom final line. No UTF-8 buffer is materialized.
 */
export function inspectProgramInput(input: string): ProgramInputInspection {
  let bytes = 0;
  let lineBytes = 0;
  let lines = 0;
  let firstLineError: string | null = null;
  let malformed = false;
  for (let index = 0; index < input.length; index++) {
    if (lineBytes === 0) {
      lines++;
      if (lines > MAX_INPUT_LINES) {
        firstLineError ??= 'Program input exceeds 256 lines.';
      }
    }
    const codePoint = input.codePointAt(index)!;
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) malformed = true;
    const width = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
    if (width === 4) index++;
    // A lone surrogate counts as the encoder's three-byte replacement in
    // the display, but cannot be sent to the native boundary.
    bytes += width;
    lineBytes += width;
    if (lineBytes > MAX_INPUT_LINE_BYTES && firstLineError === null) {
      firstLineError = `Program input line ${lines} exceeds 4096 UTF-8 bytes including CR/LF.`;
    }
    if (codePoint === 10) lineBytes = 0;
  }
  const error = input.length > MAX_INPUT_BYTES ? TOTAL_LIMIT_ERROR
    : malformed ? 'Program input contains an unpaired UTF-16 surrogate; UTF-8 encoding would change its text.'
    : bytes > MAX_INPUT_BYTES ? TOTAL_LIMIT_ERROR
    : firstLineError;
  return { bytes, lines, error };
}

export function programInputValidationError(input: string): string | null {
  // Reject oversized callers without scanning unbounded program input.
  if (input.length > MAX_INPUT_BYTES) return TOTAL_LIMIT_ERROR;
  return inspectProgramInput(input).error;
}

/** Keep CRLF, whitespace and final unterminated lines unchanged. */
export function validateProgramInput(input: string): void {
  const error = programInputValidationError(input);
  if (error !== null) throw new Error(error);
}
