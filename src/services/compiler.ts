import { Channel, invoke } from '@tauri-apps/api/core';
import { awaitOrderedLiveResult } from '../model/liveProgramInput';

export type ScarpMode = 'exec' | 'verify';

/** The Rust backend probes CLI support and never invokes a shell. */
export function probeScarp(binary: string): Promise<string> {
  return invoke<string>('scarp_probe', { binary });
}

export async function executeScarp(
  binary: string, source: string, mode: ScarpMode, expectedContent: string,
  stdinText: string, interactive = false,
): Promise<{ output: string; diagnosticStderr: string | null }> {
  const args = { binary, source, mode, expectedContent, stdinText };
  // Native returns a distinct, Verify-only stderr field for diagnostics.
  // Raw program stdout is never parsed as a source location.
  const [output, diagnosticStderr] = await invoke<[string, string | null]>(
    'scarp_execute', interactive ? { ...args, interactive: true } : args,
  );
  return { output, diagnosticStderr };
}

export function stopScarp(): Promise<boolean> {
  return invoke<boolean>('scarp_cancel');
}

/** Scan bounded local install locations without running any discovered executable. */
export function detectScarp(): Promise<string[]> {
  return invoke<string[]>('scarp_detect');
}

/** Open the official compiler release download on explicit user action. */
export function openCompilerDownloads(): Promise<void> {
  return invoke<void>('scarp_download_page');
}

export type InteractiveScarpEvent = {
  runId: string;
  kind: 'ready';
} | {
  runId: string;
  kind: 'finished';
  result: InteractiveScarpResult;
} | {
  runId: string;
  kind: 'output';
  stream: 'stdout' | 'stderr';
  text: string;
};

export interface InteractiveScarpResult {
  runId: string;
  status: 'completed' | 'failed' | 'cancelled' | 'timed_out';
  exitCode: number | null;
  truncated: boolean;
  sourceStale: boolean;
}

export async function executeInteractiveScarp(
  binary: string, source: string, expectedContent: string, runId: string,
  receive: (event: InteractiveScarpEvent) => void,
): Promise<InteractiveScarpResult> {
  const onEvent = new Channel<InteractiveScarpEvent>();
  return awaitOrderedLiveResult<InteractiveScarpResult, InteractiveScarpEvent>(
    runId, onEvent,
    () => invoke<InteractiveScarpResult>('scarp_start_interactive', {
      binary, source, expectedContent, runId, onEvent,
    }),
    receive,
  );
}

export function sendInteractiveScarpLine(runId: string, line: string): Promise<void> {
  return invoke<void>('scarp_write_interactive_line', { runId, line });
}
export function closeInteractiveScarpInput(runId: string): Promise<void> {
  return invoke<void>('scarp_close_interactive_input', { runId });
}
export function stopInteractiveScarp(runId: string): Promise<boolean> {
  return invoke<boolean>('scarp_stop_interactive', { runId });
}
