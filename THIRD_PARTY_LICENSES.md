# Third-Party Licences

Silverdaw is released under the **GNU Affero General Public License v3.0 or
later** (see [`LICENSE`](LICENSE)). The bundled components, build tools and
optional model downloads listed below retain their own licences. Paths under
`backend/build/_deps` refer to fetched build inputs, not files in the installer.

## Backend (C++)

### JUCE 8 — © Raw Material Software Limited

- **Licence**: GNU Affero General Public License v3 (the free / open-source
  option of JUCE's dual licence; the alternative is a commercial JUCE licence).
- **Project**: <https://juce.com>
- **Source**: <https://github.com/juce-framework/JUCE>
- **Notice**: Silverdaw's audio engine is powered by JUCE, used under the
  terms of the AGPLv3. Silverdaw uses the headless audio modules
  (`juce_audio_basics`, `juce_audio_devices`, `juce_audio_formats`,
  `juce_audio_processors`, `juce_audio_utils`, `juce_core`,
  `juce_data_structures`, `juce_dsp`, `juce_events`) plus `juce_gui_basics`,
  which exists solely to host the native editor window of a VST3 plugin; the
  Silverdaw interface itself is drawn by the Electron frontend. See
  `backend/build/_deps/juce-src/LICENSE.md` in the source obtained via CMake
  `FetchContent`. The Windows build applies the buffering and resampling
  patches in `backend/cmake/`.

### ASIO SDK — © 2025 Steinberg Media Technologies GmbH

- **Licence**: [GNU General Public License v3](https://www.gnu.org/licenses/gpl-3.0.html).
- **Source**: The headers and `LICENSE.txt` bundled with JUCE in
  `modules/juce_audio_devices/native/asio/`. Silverdaw uses the GPL option
  for ASIO audio devices.

### VST3 SDK — © 2025 Steinberg Media Technologies GmbH

- **Licence**: MIT.
- **Project**: <https://www.steinberg.net/developers/>
- **Notice**: Silverdaw hosts third-party VST3 effect plugins (ADR 0025). The
  SDK is not vendored here — it ships inside the JUCE source fetched by CMake
  (`backend/build/_deps/juce-src/modules/juce_audio_processors_headless/format_types/VST3_SDK/`)
  and is compiled in only because `JUCE_PLUGINHOST_VST3=1`. VST is a trademark
  of Steinberg Media Technologies GmbH, registered in Europe and other
  countries. The MIT licence requires its copyright and permission notice to be
  reproduced, so it is included in full:

```text
MIT License

Copyright (c) 2025, Steinberg Media Technologies GmbH

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```


### IXWebSocket — © Machine Zone Inc. and contributors

- **Licence**: BSD 3-Clause.
- **Project**: <https://github.com/machinezone/IXWebSocket>
- **Notice**: Source obtained via CMake `FetchContent`, with a Windows
  write-wait patch in `backend/cmake/SilverdawPatchIxWebSocket.cmake`. The
  BSD-3-Clause text is in
  `backend/build/_deps/ixwebsocket-src/LICENSE.txt`.

### Protozero — © 2022 Mapbox

- **Licence**: BSD 2-Clause.
- **Source**: <https://github.com/mapbox/protozero>
- **Notice**: Header-only Protobuf reader and writer for the GPU RoFormer
  graphs. The licence from `backend/build/_deps/protozero-src/LICENSE.md` is:

```text
Copyright (C) 2022, Mapbox.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in
   the documentation and/or other materials provided with the
   distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### Rubber Band Library — © Particular Programs Ltd. and contributors

- **Licence**: GNU General Public License v2 or later (GPL-2.0+).
- **Project**: <https://breakfastquay.com/rubberband/>
- **Source**: <https://github.com/breakfastquay/rubberband>
- **Notice**: Written by Chris Cannam. Used by the backend for non-destructive
  time-stretching and pitch shifting. Source is obtained via CMake
  `FetchContent`; the upstream
  licence text is included with the fetched source at
  `backend/build/_deps/rubberband-src/COPYING`.

### libsamplerate — © Erik de Castro Lopo and contributors

- **Licence**: BSD 2-Clause.
- **Project**: <https://libsndfile.github.io/libsamplerate/>
- **Source**: <https://github.com/libsndfile/libsamplerate>
- **Notice**: Used for offline analysis, vocal denoising, mixdown sample-rate
  conversion and Rubber Band support.
  Source is obtained via CMake `FetchContent`.

### BTrack / KISS FFT

- **Licence**: GPL-3.0-or-later for BTrack (© Queen Mary University of
  London); BSD-3-Clause for the bundled KISS FFT (© Mark Borgerding).
- **Project**: <https://github.com/adamstark/BTrack>
- **Notice**: A patched vendored copy lives under `backend/third_party/btrack/`
  and powers BPM / beat detection. See
  [`backend/third_party/btrack/PATCHES.md`](backend/third_party/btrack/PATCHES.md)
  for the local MSVC-compatibility changes.

### MiniBPM — © 2012-2025 Particular Programs Ltd.

- **Licence**: GPL-2.0-or-later. A commercial licence is also offered by the
  copyright holders; Silverdaw relies on the GPL grant only.
- **Project**: <https://breakfastquay.com/minibpm/>
- **Source**: <https://github.com/breakfastquay/minibpm>
- **Notice**: An unmodified vendored copy of `src/MiniBpm.h` and
  `src/MiniBpm.cpp` lives under `backend/third_party/minibpm/` and provides a
  second, independent fixed-tempo estimate to resolve disputed refinements
  of BTrack's tempo. The upstream licence text is included verbatim as
  `backend/third_party/minibpm/LICENSE.txt`. The **or later** clause is what
  makes this compatible with the project's AGPL-3.0-or-later licence: the code
  is taken under GPL-3.0, which AGPL-3.0 §13 expressly permits combining with.
  A GPL-2.0-**only** dependency would not have been usable here.

### RNNoise — © 2017 Mozilla; © 2018 Gregor Richards and other contributors

- **Licence**: BSD 2-Clause.
- **Project**: <https://jmvalin.ca/demo/rnnoise/>
- **Source**: <https://github.com/xiph/rnnoise>
- **Notice**: Used by the backend for optional post-separation **vocal-stem
  denoise** and recorded-take cleanup (the RNN noise-suppression network; see
  `backend/src/dsp/` and `backend/src/recording/`). The
  pinned `v0.1.1` release is obtained via CMake `FetchContent`, and its bundled
  trained model (`src/rnn_data.c`) ships under the same BSD-2-Clause licence. To
  build under MSVC, five C99 variable-length-array declarations in `pitch.c` /
  `celt_lpc.c` are rewritten to `_alloca` at configure time (a mechanical change,
  no behaviour difference); all other sources are used verbatim. The upstream
  licence text is included with the fetched source at
  `backend/build/_deps/rnnoise-src/COPYING`.

### LAME MP3 encoder and decoder — © The LAME Project

- **Licence**: GNU Lesser General Public License v2.1 or later (LGPL-2.1+).
- **Project**: <https://lame.sourceforge.io/>
- **Source**: <https://sourceforge.net/projects/lame/files/lame/>
- **Notice**: Silverdaw bundles the standalone Windows x64 LAME 4.1 executable
  unchanged from the
  [RareWares LAME bundle](https://www.rarewares.org/mp3-lame-bundle.php)
  next to `SilverdawBackend.exe` in `resources/backend/`. Silverdaw invokes
  it as a separate child process for MP3 encoding on export and MP3 decoding
  on import; there is no static or
  dynamic linking against the LAME library, so the LGPL boundary is the
  process boundary. Per the LGPL, the unmodified upstream source is available
  from the project links above. The LGPL 2.1 text is included in
  `licenses/mpg123-COPYING.txt`.

### mpg123 decoder library — © Michael Hipp and others

- **Licence**: GNU Lesser General Public License v2.1 (LGPL-2.1).
- **Project**: <https://www.mpg123.de/>
- **Source**: <https://www.mpg123.de/download/mpg123-1.34.1.tar.bz2>
- **Notice**: The RareWares LAME 4.1 x64 executable statically links
  libmpg123 1.34.1. Silverdaw redistributes the executable unchanged. Its
  backend invokes LAME as a child process and does not link libmpg123.
  The upstream copyright notices and licence text are included verbatim in
  `licenses/mpg123-COPYING.txt`, from the source archive's `COPYING` file.

### ONNX Runtime and the DirectML redistributable — © Microsoft

- **Licences**: ONNX Runtime is MIT (`onnxruntime_dml-src/LICENSE` in the
  default build's `_deps` directory). The separately packaged `DirectML.dll`
  is governed by the **Microsoft DirectX Machine Learning (DirectML) Software
  License Terms**, not the ONNX Runtime licence: see `directml-src/LICENSE.txt`
  named by `Microsoft.AI.DirectML.nuspec`.
- **Use**: runs the stem-separation models on CPU or a supported DirectX 12 GPU.
- **Project**: <https://github.com/microsoft/onnxruntime>
- **Notice**: The default Windows build fetches the runtime through CMake and
  bundles `onnxruntime.dll` beside the backend. The DirectML build also bundles
  `DirectML.dll` from `Microsoft.AI.DirectML`. The packaged app-local VC++
  runtime DLLs come from the MSVC redistributable, not from either ONNX
  Runtime or DirectML.
  These runtimes are not downloaded on first use. Model weights are downloaded
  separately as described below.

### Windows ML Runtime — © Microsoft

- **Licence**: The Microsoft Windows ML Runtime terms in
  `backend/winml/license.txt` apply to this component, not Silverdaw.
  Use of the runtime constitutes acceptance of those terms. Redistributors
  must comply with section 3. See also `backend/winml/ThirdPartyNotices.txt`
  and the [provider-specific terms](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers).
- **Source**: [Microsoft.Windows.AI.MachineLearning 2.5.103](https://www.nuget.org/packages/Microsoft.Windows.AI.MachineLearning/2.5.103).
- **Use**: The MSVC GPU build includes the unmodified x64 Windows ML catalogue,
  ONNX Runtime and DirectML binaries for systems without a compatible Windows
  App Runtime framework. The framework and vendor providers are not bundled.
  Windows can install a compatible provider at the user's request.

## Frontend (Electron + Vue)

### Electron, Chromium, Node.js

- **Licences**: MIT (Electron, Node.js), BSD-3-Clause (Chromium / V8), and
  many transitive component licences enumerated in Electron's bundled
  `LICENSES.chromium.html`.
- **Project**: <https://www.electronjs.org>

### Vue 3, Pinia, @vue/devtools-api

- **Licence**: MIT. Vue: © Yuxi (Evan) You; Pinia: © Eduardo San Martin
  Morote; `@vue/devtools-api`: © webfansplz.
- **Project**: <https://vuejs.org>

### Zod

- **Licence**: MIT — © Colin McDonnell.
- **Project**: <https://zod.dev>
- **Use**: runtime validation of bridge payloads and shared contracts.

### PixiJS

- **Licence**: MIT — © Mathew Groves and Chad Engler.
- **Project**: <https://pixijs.com>

### Tailwind CSS, Vite, electron-vite, vue-tsc, ESLint, TypeScript

- **Licence**: MIT or Apache-2.0 (per package).
- Inspect the resolved npm dependency licences with `pnpm licenses list` from
  `frontend`. Packages retain their own upstream licence notices;
  `electron-builder.yml` also copies this document into the application.
  The build does not generate a separate aggregate npm licence report.

### music-metadata

- **Licence**: MIT — © Borewit and contributors.
- **Project**: <https://github.com/Borewit/music-metadata>

### MusicBrainz genre names

- **Licence**: [CC0 1.0](https://musicbrainz.org/doc/MusicBrainz_Database#Core_data)
  for genre names, not user-submitted tags or genre associations.
- **Source**: [MusicBrainz genre list](https://musicbrainz.org/genres).
  `frontend/src/renderer/src/lib/library/genres.json` combines selected
  names, formatted for display, with Silverdaw's own suggestions.

## Downloaded models (fetched on demand, not bundled)

Managed downloads go under `%USERPROFILE%\Silverdaw\Models\<manifest-id>`,
not in the release package. The downloader checks newly fetched files against
pinned SHA-256 hashes. Adopting existing model files checks expected names and
byte sizes; it does not rehash them. Separately, before optimising either
RoFormer graph in memory, the GPU loader checks its size and SHA-256.

### htdemucs fine-tuned — 4-stem separation model (backup)

- **Licence**: MIT — © Meta Platforms, Inc. (Demucs). ONNX export ©
  StemSplitio, also MIT.
- **Use**: the backup model supplies **Other** when the selection omits
  vocals, drums or bass. **Always use the backup model** selects htdemucs-ft
  for the whole job. With all four stems selected, Silverdaw calculates
  **Other** by subtraction even in backup mode.
- **Source**: <https://huggingface.co/StemSplitio/htdemucs-ft-onnx>
  (re-hosted byte-identically by Silverdaw at
  <https://huggingface.co/silverdaw/htdemucs-ft-onnx> so every model ships from
  one self-owned namespace).

### Mel-Band RoFormer "Vocal Quality Pack" (primary vocal model)

- **Licence**: MIT — vocal weights © Kimberley Jensen / SYH99999
  (`SYH99999/MelBandRoformerBigSYHFTV1Fast`); ONNX export © musetric, also MIT.
  Architecture from *Mel-Band RoFormer* (Wang, Lu, Won; arXiv:2310.01809) /
  `lucidrains/BS-RoFormer` (MIT).
- **Use**: the default vocal model. When installed, it also helps remove
  vocals from the rhythm model's input, even if only drums or bass are
  requested.
- **Source**: <https://huggingface.co/musetric/vocal-separation-roformer-onnx>
  (re-hosted byte-identically by Silverdaw at
  <https://huggingface.co/silverdaw/mel-band-roformer-vocals-onnx> for a stable
  download URL).
- **Note**: the upstream training-data provenance is undocumented; the weights
  are distributed by their author under MIT (the same posture as the htdemucs
  weights above).

### BS-RoFormer "Rhythm Quality Pack" (primary drums/bass model)

- **Licence**: MIT — 4-stem weights © ZFTurbo
  (`ZFTurbo/Music-Source-Separation-Training`, the
  `model_bs_roformer_ep_17_sdr_9.6568` checkpoint trained on MUSDB18-HQ).
  Architecture from `lucidrains/BS-RoFormer` (MIT). Silverdaw exports the
  checkpoint to a host-STFT ONNX (STFT/iSTFT stripped out of the graph) using an
  MIT export pipeline derived from `elicwhite/bs-roformer-web`.
- **Use**: the default model for drums and bass. The two-stem download
  keeps the original drums and bass weights and omits the other two output
  branches. Silverdaw also accepts the original four-stem export. Both
  process drums and bass in one pass.
- **Source**: <https://github.com/ZFTurbo/Music-Source-Separation-Training>
  (checkpoint and config, v1.0.12). Both ONNX exports are available at
  <https://huggingface.co/silverdaw/bs-roformer-rhythm-onnx>.

## Branding

The Silverdaw name, logo, and icons are © the Silverdaw contributors. They are
**not** covered by the AGPL grant and may not be used to promote, endorse, or
identify derived works without permission.

## Updating this file

When adding or upgrading a runtime dependency, check its licence and
attribution here and verify which upstream notices the package must carry.
