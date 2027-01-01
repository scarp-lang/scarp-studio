import { MAX_INPUT_BYTES, MAX_INPUT_LINES, validateProgramInput } from './programInput.ts';

export type LiveOutputStream = 'stdout' | 'stderr';
export interface LiveTranscript {
  text: string;
  lastStream: LiveOutputStream | null;
  truncated: boolean;
}
export const INITIAL_LIVE_TRANSCRIPT: LiveTranscript = { text: '', lastStream: null, truncated: false };
const MAX_TRANSCRIPT_LENGTH = 128 * 1024;

/** textarea uses LF, but pasted CRLF can also arrive from programmatic callers. */
export function liveReplyLines(value: string): string[] {
  const normalized = value.replace(/\r\n/g, '\n');
  if (normalized.includes('\r') || normalized.includes('\0')) {
    throw new Error('Live input does not accept a lone carriage return or NUL.');
  }
  // A final delimiter terminates the preceding reply, not an extra empty one.
  // Sending an empty textbox explicitly is one empty line.
  const lines = normalized.split('\n');
  if (normalized.endsWith('\n')) lines.pop();
  if (lines.length > MAX_INPUT_LINES || normalized.length > MAX_INPUT_BYTES) {
    throw new Error('This reply exceeds the live input size limit.');
  }
  validateProgramInput(lines.join('\n') + '\n');
  return lines;
}

export function appendLiveOutput(
  transcript: LiveTranscript, stream: LiveOutputStream, text: string,
): LiveTranscript {
  if (!text || transcript.truncated) return transcript;
  const boundary = transcript.lastStream === stream || transcript.lastStream === null && stream === 'stdout'
    ? '' : (transcript.text && !transcript.text.endsWith('\n') ? '\n' : '') + '[' + stream + '] ';
  const next = transcript.text + boundary + text;
  if (next.length <= MAX_TRANSCRIPT_LENGTH) return { text: next, lastStream: stream, truncated: false };
  let end = MAX_TRANSCRIPT_LENGTH;
  if (/[\uD800-\uDBFF]/u.test(next[end - 1])) end--;
  return { text: next.slice(0, end), lastStream: stream, truncated: true };
}


/** Match the backend's positively qualified compiler; no unaudited semver inference. */
export function supportsLiveScarpProbe(info: string): boolean {
  return info === 'Scarp 0.0.8-alpha.8 - exec and static verify available';
}

export function remainingLiveReply(lines: readonly string[], accepted: number): string {
  const tail = lines.slice(accepted);
  return tail.join('\n') + (tail.length > 1 && tail.at(-1) === '' ? '\n' : '');
}

export interface LiveInputControlState {
  ready: boolean;
  inputClosed: boolean;
  sending: boolean;
  stopping: boolean;
  final: unknown;
}

export function canSendLiveReply(run: LiveInputControlState): boolean {
  return run.ready && !run.inputClosed && !run.sending && !run.stopping && !run.final;
}

export function canCloseLiveInput(run: LiveInputControlState, draft: string): boolean {
  return draft === '' && canSendLiveReply(run);
}

/** One UI transaction owns the queue; its Stop or replacement interrupts before the next write. */
export async function queueLiveReply(
  run: LiveInputControlState, lines: readonly string[], isCurrent: () => boolean,
  write: (line: string) => Promise<void>, update: () => void,
): Promise<{ accepted: number; error: unknown } | null> {
  if (!isCurrent() || !canSendLiveReply(run)) return null;
  run.sending = true;
  update();
  let accepted = 0;
  try {
    for (const line of lines) {
      if (!isCurrent() || !run.ready || run.stopping || run.inputClosed || run.final) break;
      await write(line);
      accepted++;
    }
    return { accepted, error: undefined };
  } catch (error) {
    return { accepted, error };
  } finally {
    run.sending = false;
    update();
  }
}

/** Promise delivery is independent of the Channel; the first matching terminal
 * event is the only output fence. Tests inject the native call and Channel. */
export async function awaitOrderedLiveResult<Result extends { runId: string }, E extends {
  runId: string; kind: string; result?: Result;
}>(
  runId: string, channel: { onmessage: (event: E) => void }, begin: () => Promise<Result>,
  receive: (event: E) => void, finishWaitMs = 3000,
): Promise<Result> {
  let finish!: (result: Result) => void;
  const ordered = new Promise<Result>(resolve => { finish = resolve; });
  let terminal = false;
  channel.onmessage = event => {
    if (terminal || event.runId !== runId) return;
    if (event.kind === 'finished') {
      if (event.result?.runId !== runId) return;
      terminal = true;
      finish(event.result);
    }
    receive(event);
  };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const completed = await begin();
    if (completed.runId !== runId) throw new Error('The live Run completion did not match the active run.');
    return await Promise.race([
      ordered,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Live Run completed without its ordered output event.')), finishWaitMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
    channel.onmessage = () => {};
  }
}
