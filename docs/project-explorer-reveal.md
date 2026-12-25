# Reveal the active file in Project Explorer

Choose **Reveal active file** in the Explorer to show the selected tab's
existing listed source. It expands that directory and its ancestors, then
moves keyboard focus to the existing row. If a filter is active, the action
is named **Clear filters & reveal active file** and resets the Explorer's
name and editor-state filters. Other collapsed folders are preserved.

This is available only when the active editor has a listed Scarp source in
the current workspace and the Explorer is idle. It does not open, read,
rescan, save or run a file, switch projects, change compiler trust, or add
an outside/untitled file to the listing.

Manual smoke (not yet run): in a disposable workspace, select a nested
source, collapse both its parent and another folder, then use Reveal with
the keyboard. Check that only the selected ancestry expands, focus moves
to the source row, and editor text and project target stay unchanged.
Repeat with a hiding filter and check the explicit filter-clearing label.
Then select an untitled/outside-workspace source and confirm the action is
disabled. Switch workspaces and confirm a previously listed source does
not trigger reveal or focus in the new workspace. Keep this smoke separate
from the release's required acceptance matrix.
