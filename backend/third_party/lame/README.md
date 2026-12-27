# LAME MP3 encoder and decoder (bundled binary)

Silverdaw uses the [LAME](https://lame.sourceforge.io/) command-line tool as a
child process for both directions of MP3:

- **Export** — the backend's `mixdown_export::encodeMp3` checks LAME's exit
  status and encoded output before a mixdown or track batch is published.
- **Import** — on an MP3 cache miss, `DecodedCache` tries `lame --decode`
  first, because JUCE's own reader mis-parses some files. It falls back to
  JUCE if LAME does not produce a usable WAV. See
  *Decoding compressed sources* in `docs/developer-guide.md`.

The RareWares **LAME 4.1 x64** executable includes **mpg123 1.34.1**.
No separate decoder DLL is needed.

## Fetch the executable

`backend/third_party/lame/lame.exe` is excluded by `.gitignore`. On a fresh
checkout or when upgrading from an older version, run:

```powershell
pwsh scripts\Fetch-Lame.ps1
```

The script pins the standard archive to SHA-256
`05d38ffd2c618d398b7055c485c6f6f7c7d94342e42137b83cd439af51c750a8`,
computed from the RareWares HTTPS download. This is an integrity pin, not a
publisher signature. It verifies the archive and runs `lame --version` away
from the other archive files before replacing the installed executable.
`Setup-Dev.ps1` and both C++ CI jobs invoke the script. An existing LAME 4.1
is retained unless `-Force` is supplied.

Custom `-Url` downloads must be ZIP bundles with an explicit `-Sha256`.
A bundle with multiple `lame.exe` files requires `-ZipEntry` to select one.

## Build & install flow

1. CMake checks `SILVERDAW_LAME_EXE` for LAME 4.1 at configure time. A shared
   POST_BUILD helper copies `lame.exe` beside `SilverdawBackend` and
   `SilverdawBackendTests`, so MP3 regressions exercise the real decoder.
2. `scripts/Build-Release.ps1` produces the Release backend; the same
   POST_BUILD copy fires for the Release artefacts folder.
3. `frontend/electron-builder.yml` includes `lame.exe` in the backend
   `extraResources` filter. Its destination is `resources/backend/`.
4. At runtime `findLameExecutable()` (`backend/src/core/LamePath.h`) resolves it
   as a sibling of `SilverdawBackend.exe` — works identically for dev builds,
   packaged `win-unpacked`, and installed apps. Both the encoder and the
   decoder go through this one locator, so they can never disagree about where
   the binary lives.

## Upstream / how to refresh the bundled binary

- **RareWares LAME bundle** (the standard Windows distribution):
  <https://www.rarewares.org/mp3-lame-bundle.php>
- **Source** (build yourself if you prefer):
  <https://lame.sourceforge.io/>
- Verify with `lame --version` after refreshing this copy.

## Licensing

LAME is **LGPL-2.1-or-later**; libmpg123 is **LGPL-2.1**. Silverdaw invokes
LAME as a separate child process and links neither library; LAME itself
statically links libmpg123. The attribution and source links live in
[`THIRD_PARTY_LICENSES.md`](../../../THIRD_PARTY_LICENSES.md).
The unchanged [`COPYING.mpg123`](COPYING.mpg123) from mpg123 1.34.1 includes
the LGPL 2.1 text and upstream notices. Packaging copies it to
`resources/licenses/mpg123-COPYING.txt` alongside the existing attribution.
