# Interactive input: setup and qualification

**Scope:** development candidate only. Published Studio builds are not qualified by this document. The compiler is installed separately; selecting a path or discovering one does not establish trust. This is line-based standard input, not a terminal emulator.

## Setup and input modes

1. Install or extract a known Scarp compiler appropriate for your platform. Independently verify the release checksum; in Studio check the full compiler path before granting session-only trust.
2. Open a disposable Scarp source, save it, and use **Run**. Keep the output visible. **Verify** checks source without running it, so it never accepts program input.
3. Choose the mode by how the program should consume input:

| Mode | How to use it | End of input |
| --- | --- | --- |
| Standard run | Use for code that does not read standard input. On the supported compiler, select **Use preloaded input for single-file Run** to opt out of default live mode even when no text is supplied. | No live input session. |
| Preloaded Program Input | Open Setup & Input and enter all lines before running. Use **Use preloaded input for single-file Run** for a repeatable transcript, especially if the input area is empty. Older or nonmatching trusted compilers continue to use existing Run behavior. | The final supplied line needs a line ending; input closes after the supplied text. |
| Live input on a supported native build | For a saved single-file Run on the explicitly trusted and supported Scarp 0.0.8-alpha.8 compiler, live is the default if Program Input is empty and neither preloaded nor the legacy prompt-input mode is selected. Start the program first. In **Live program input**, use **Reply to running program** and **Send** to respond one line at a time. An empty submission is a blank line, not EOF. | Use **Close input** to finish input without stopping the process. Stop cancels instead. |

In live mode, Studio uses the active process's input channel; it does not scan output for a question mark, colon, diagnostic, or a line such as “Enter a number.” A program can read before emitting text, and a printed prompt without a newline can appear while the process is still active. Active input means the native pipe is available, not that Studio knows what the program is doing. Live Run is single-file only and has a 120-second execution limit after launch; Project Run remains preloaded and the existing non-live limit remains 20 seconds. Each native write is exactly one UTF-8 line plus LF. In the live reply box, Enter sends and Shift+Enter adds a line break; pasted LF/CRLF lines are submitted in order. A trailing delimiter completes the preceding line without creating another. An explicit blank Send supplies one empty line. A partial write reports the error and preserves the unsent draft. Native caps are 4,095 UTF-8 bytes per line (plus LF), 16 KiB total, and at most 256 lines. Send input only to the current run. Program output is not interpreted as shell syntax, and control codes, terminal resizing, passwords/secret masking and shell sessions are not features of this line input.

### If the prompt appears and Run exits immediately

The reported prime-checker failure used Scarp 0.0.8-alpha.8: the prompt appeared, then **exit 1 / E0055** (“end of input before a new line”). The prompt can be valid even when standard input was already closed or its final line was unterminated. Typing into Studio *after* that process has ended cannot reach it.

- On a build without live input, open Program Input before pressing Run, type `29`, then press Enter once so the value ends in LF/CRLF. Run again.
- On a qualified live-input build, start in live mode, wait for the prompt or active input state, send `29`, and then check output and exit status. Do not send EOF first. An intentionally empty line must still be sent as a line.
- If the compiler lacks interactive support, or the app is a browser preview without native execution, use an verified supported native build or run through the independently trusted compiler in a local terminal. Do not claim browser/native equivalence.

## Manual native acceptance (Windows and Linux independently)

Run on an isolated/disposable project and an exact candidate Studio binary. Record per platform: OS and version (WebView2 on Windows; WebKitGTK and desktop session on Linux), Studio source commit/binary hash, compiler version and executable/archive SHA-256 verified separately, observed output/order/exit status, and screenshots or local log refs containing no private data. Record **PASS**, **FAIL**, or **NOT RUN** separately for each case. An automated unit test, Windows result, or browser mock cannot qualify Linux native behavior.

Use this minimal original prompt reproduction, not the user's original prime checker:

```scarp
bind entered: string = input("Enter a number: ");
bind number: integer = text_to_integer(entered);
if number == 29 {
    print("LIVE_INPUT_29");
} else {
    print("LIVE_INPUT_OTHER");
}
```

Use this second fixture for independent line framing. The first read has no visible prompt, the second prompt has no newline, and the final value is intentionally empty in its positive run:

```scarp
bind first: string = input("");
bind second: string = input("Second value: ");
print(first);
print(second == "");
```

| Case | Action | Required observation |
| --- | --- | --- |
| STDIN-01 | Reproduce the original failure separately: run the first fixture in preloaded mode without a complete line, and then repeat with `29` plus LF (and CRLF as a separate pass). | The first reports E0055 or the exact documented EOF diagnostic, never waits for a late input. Both properly terminated variants print `LIVE_INPUT_29` and exit successfully; do not count a new blank line if only a terminator was supplied. |
| STDIN-02 | Run the first fixture live; wait several seconds for “Enter a number: ” before sending `29`. | Prompt visible before any write; process still active, no E0055 while input remains open; expected marker and successful exit. |
| STDIN-03 | Run the second fixture live; send `नमस्ते 😀` before seeing any prompt; wait for “Second value: ” and submit an empty line. | Input is usable without a parsed prompt; prompt fragment becomes visible without newline; Unicode round-trips unchanged and boolean is `true`. Blank line is not EOF. |
| STDIN-04 | Run the second fixture again, send first value, then explicitly close input at the second prompt; try submitting afterwards. | Second read receives EOF and fails as documented, no added blank line, no further writes accepted; cancellation is not falsely reported. |
| STDIN-05 | Stop while the first fixture is waiting; repeat during native startup/trust probe where possible; launch a fresh run and send `29`. | Stop is responsive; old process is terminated and old output/input cannot arrive in the next run; a new run starts clean. Nothing writes into another run. |
| STDIN-06 | Switch editor tabs or modify a sibling while a run is active; then save/edit the executed source externally in a second editor. | Input remains owned by the active run, not whichever tab is selected (or is explicitly retired by product policy); no old output claims to belong to newly edited bytes, no stale clickable diagnostic. |
| STDIN-07 | Use a valid program that emits a colon, question mark, and multiline output independent of input. Run both modes; Verify separately. | No text-based prompt classifier; standard/Verify attach no interactive controls. Terminal input does not alter saved source or other editor buffers. |
| STDIN-08 | Try a multiline LF/CRLF paste including an interior blank line, and separately invalid/oversized input, final read budget, and high streaming output in disposable fixtures. | Input acceptance and error are explicit, limits are enforced in the native service as well as the UI, and Stop remains reachable. No silent partial writes: accepted lines are not sent again and any unsent remainder is kept. No wrong-process input, no output growth beyond the configured cap. Use the exact candidate budget, not presumed defaults. |
| STDIN-09 | Navigate input, Send, Close input and Stop with keyboard in a small window, and switch Output/Setup before sending. | Controls remain discoverable/reachable; state changes are visible; editor shortcuts do not submit input unintentionally; switching text/layout cannot duplicate writes. |
| STDIN-10 | Try the live setting from a clean saved project, and separately exercise **Run Project** with preloaded text. | Live mode is unavailable for project execution; preloaded project input and dirty-project guards behave as before. |

Release evidence must come from the exact packaged build and pinned compiler. A timeout, dropped prompt fragment, stale write, inability to stop, or unverified platform blocks claiming native live input for that platform. Do not count this prospective matrix as a run.
