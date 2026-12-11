# Published Scarp v0.0.8-alpha.2 consumer check

The explicit Studio **Download Compiler** action points Windows x64 users to the
[official ZIP](https://github.com/scarp-lang/scarp/releases/download/v0.0.8-alpha.2/scarp-0.0.8-alpha.2-x86_64-pc-windows-msvc.zip).
Other hosts open the [same tagged release page](https://github.com/scarp-lang/scarp/releases/tag/v0.0.8-alpha.2).
Check the appropriate upstream SHA-256 before extracting or trusting the
executable. The button neither installs nor trusts it; Studio never executes a
discovered executable before explicit session approval.

- Exact source commit: `65dd873ef80347ca31b29b2e0e7b3d798337a568`
- Windows x64 ZIP SHA-256: `3e464b80a48d366b22104d13e562be3300fd6712299c83f73d6cb88332031cb2`
- Linux x64 archive SHA-256: `0eb7f04b2589792e0cf10490b0d01f2286599f6e0099d647b5fc0b4943c23d71`

On Linux x64, extract the official archive and point the offline check to its
binary (it verifies the executable hash before launching):

```sh
node scripts/check-compiler-v008-alpha2.mjs /absolute/path/to/scarp
```

The check exercises the same saved-source Verify and Run CLI arguments used
by Studio. It tests the release's corrected subnormal midpoint, static-only
Verify, and JSON v1 byte-span/Unicode-column navigation data. The workflow is
a separate Linux **compiler consumer** check, not native Linux Tauri, Windows
execution, package acceptance, or a release gate for a Studio binary. The
existing historical compiler pins, Windows compatibility checks and manual
Windows acceptance requirements remain unchanged, including the alpha.20 pin
for the unreleased Studio candidate.
