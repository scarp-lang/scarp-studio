# Recently Closed workspace sources

Open **Recently Closed** under the Project Explorer to reopen a clean saved
Scarp source you closed in this workspace. It shows at most 20 relative paths;
the list is session-only and contains no source contents. The active source
comes first when several tabs are closed together. Closing a dirty tab after
discarding changes does not add it. Untitled and out-of-workspace files are
not listed.

Reopening uses the same read-only project listing and stale-read checks as
clicking the ordinary Explorer row. It reads current disk content, not an
old buffer; ordinary opens remove that entry from the recent list. Choosing
a workspace clears the old history, and a refresh removes entries no longer
in the listing. **Clear recently closed history** resets the list without
changing any file. Restarting Studio discards it; this is not session restore.

Manual smoke (unrun): select a disposable workspace, close a clean listed
source and a dirty source (discard), and check that only the clean source
appears. Reopen it through the list and confirm current disk contents.
Close it again, remove it on disk, Refresh and confirm the entry disappears.
Choose another workspace and back, confirm no stale entry, and check busy
operations disable the actions. Never test with personal sources.
