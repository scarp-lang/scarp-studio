# Admit a compiler prerelease in Scarp Studio

A compiler prerelease, a Studio source change, and a Windows Studio installer are separate deliverables. This workflow does not alter Studio's supported compiler list, bundle a new compiler, or mark an installer approved.

Use [published Scarp v0.0.8-alpha.7](https://github.com/scarp-lang/scarp/releases/tag/v0.0.8-alpha.7) for comparison. Review the [alpha.8 candidate](https://github.com/scarp-lang/scarp/pull/501) separately; do not select an unverified PR build as the default workspace compiler.

## Isolated Windows acceptance

1. Record the compiler path and exact `scarp --version`; use an official archive with a verified checksum for a published compiler.
2. Use a throwaway workspace with one standalone file and a manifest project whose `src` entry imports an in-project sibling. Check that Studio opens and checks the intended entry instead of using the last active tab.
3. Confirm Run and Verify remain distinct, diagnostics preserve the right filename and range, and stdout and stderr remain separately identifiable. Check an outside-project import is rejected instead of silently navigating to it.
4. If checking native emission, use an NTFS output directory and run the generated program only on its intended platform. Compiler green CI does not establish Studio GUI or installer acceptance.

Record Studio build ID, compiler tag and commit, workspace fixture revision, and pass/fail fields separately. Scope an installer review to its own [qualification PR](https://github.com/scarp-lang/scarp-studio/pull/190), not to the desktop compiler packaging PR.
