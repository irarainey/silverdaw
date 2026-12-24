<div align="center">
  <img src="images/logo-small.png" alt="Silverdaw logo" width="160">

  # Silverdaw

  An open-source Digital Audio Workstation (DAW) for remixes, mashups, and sample-based music.
</div>

**Latest version: [2.0.0](CHANGELOG.md#200)** (not yet released).

## What is Silverdaw?

Silverdaw is a Windows desktop application for building tracks out of existing
audio. Import your songs, loops, vocals, and samples, drag them onto a timeline,
and arrange, trim, re-pitch, and tempo-match them into a finished mix. It is
designed for bedroom DJs, producers, and mixers — anyone who wants to create
mixes, mashups, and sample-based music by combining and reshaping existing
audio. It is a studio creation tool for DJs and producers, not a live-performance
instrument. You can also record your own audio — a vocal, an instrument, or a
line input — over the arrangement as it plays, and use the take like any other
clip. Supported MIDI DJ decks can also record editable vinyl-style
scratches directly from audio into a mix, combining deck control with a
non-destructive studio workflow.

## Installation

Silverdaw runs on Windows 10 (1809+) or Windows 11 (64-bit). There are three
ways to get it — see the **[installation guide](INSTALL.md)** for full
steps and the pros and cons of each:

- **[Microsoft Store](https://apps.microsoft.com/detail/9N8T25L0462F)**
  *(recommended)* — one-click install, no setup, automatic updates.
- **Signed Windows installer** — installs for your account without the Store.
- **Portable download** — extract the zip and run the signed app without installing.

## Goals and focus

Silverdaw is built around a single idea: **arranging audio should be simple.**

- **Approachable by design.** The app stays deliberately small and focused.
  Common tasks are a drag, a double-click, or a single menu item away — no deep
  menus or studio jargon to learn first.
- **Remixes, mashups, and sample-based music.** Everything is geared towards
  layering and blending existing audio: automatic tempo and key detection,
  tempo matching, pitch shifting, and a per-project library of clips and samples.
- **Non-destructive.** Tempo, pitch, and trim changes are applied as settings on
  a clip, so your original files are never altered and edits can always be
  undone or revised.
- **It just plays.** Drop a clip in and it is ready to play. Analysis and
  waveforms happen in the background and never block what you are doing.

## Key features

### Find and record audio

- **Browse before importing.** Audition music in [Files](docs/developer-guide.md#file-browser-files-tab),
  detect BPM and key for tracks or whole folders, and combine tempo, key,
  artist, track name and file name filters. Silverdaw reuses saved results
  across projects for unchanged files.
- **Build a project library.** Drag files into the searchable Library or
  straight onto tracks. Drop several at once to create a track per file.
  Customise cover art and bring in stems, samples and recordings from other
  projects, including scratches with their editable notation and source audio.
- **[Record audio](docs/developer-guide.md#recording).** Capture a mic or line
  input from the start, the playhead or over a selected range. Use a count-in,
  click, live waveform and headphone monitoring. Review takes, reduce background
  noise or split stereo inputs onto separate tracks. Save takes as tempo-matched
  **Music** or **Simple** audio for speech and effects.

### Arrange and match beats

- **Match tempo and pitch.** Silverdaw detects key, BPM and beats on import,
  flags uncertain tempos and can line up bars even after a silent intro.
  Match clips to the project tempo and shift pitch independently.
- **Correct timing.** Edit a source's BPM across its clips and stems without
  moving the arrangement or changing the project tempo. Adjust one clip's
  beat grid independently and check it against the metronome.
- **Edit across tracks.** Trim, split and crossfade clips. Select groups to
  move, nudge, copy, duplicate, lock, colour or delete together. Snap to bars,
  beats or subdivisions, or place clips freely. Add lead-in bars before bar one.
- **[Navigate the timeline](docs/developer-guide.md#timeline-zoom-and-ruler).**
  Zoom to fit or set an exact percentage. Show bars or elapsed time, jump
  between markers placed at the playhead and play or loop a selected range.
  Markers and ranges keep their bar positions when the project tempo changes.

### Create samples and scratches

- **[Separate stems](#stem-separation-models).** Isolate vocals, drums, bass
  or **Other** from a Library file or place a clip's stems on synced tracks.
  Choose Fast, Balanced or Best, clean up stems and reduce vocal reverb or echo.
  You can also split left and right stereo channels onto separate tracks.
- **Slice and reuse clips.** Chop loops by hand or on a grid down to 1/32.
  Rearrange slices on the timeline, save reusable clips or render new samples.
  Use **Beat Repeat** for tempo-synced repeats at 1/4, 1/8 or 1/16.
- **Shape a clip.** Draw fades, swells, dips and hard cuts on the waveform.
  Preview and apply one effect at a time: **Reverse**, a vinyl-style **Brake**
  or a **Backspin**. All three work on warped clips.
- **[Record scratches](docs/developer-guide.md#scratch-editor).** Capture and
  edit platter and crossfader moves, adjust vinyl texture, then apply the
  scratch to a clip or save a sample. An experimental on-screen deck also
  supports trackpad and keyboard input.
- **[Control Silverdaw from a MIDI deck](docs/midi-controllers.md).** Supported
  decks handle playback, navigation, clip browsing, mixing and scratching,
  with lights and meters where available.

### Mix and automate

- **Mix tracks.** Resize and reorder tracks, set volume and pan, mute or solo,
  and watch the master meters. Track FX include three-band tone controls, a
  DJ filter, compressor, Punch, Saturation and Bit Crusher.
- **Shape the mix.** Send tracks to shared reverb and tempo-synced delay.
  Project FX also include a Glue Compressor and a Safety Limiter set to
  -1 dBFS and enabled by default.
- **[Use VST3 effects](docs/developer-guide.md#vst3-plugins).** Chain, edit,
  reorder and bypass stereo effects with automatic delay compensation.
  Silverdaw scans plugins in a separate process and keeps slots and settings
  for missing plugins. Instruments, other formats and effects requiring MIDI
  or side-chain input aren't supported.
- **[Automate tracks](docs/developer-guide.md#track-effect-automation).**
  Draw and edit multiple lanes for built-in effects, sends, pan and post-FX
  gain. Copy curves between controls and hear the same changes on export.

### Manage and export projects

- **Set up your workspace.** Choose a dark or light theme and combined or
  stacked stereo waveforms. Switch audio outputs without leaving the timeline.
  Set each project to 44.1 or 48 kHz. See the
  [keyboard and mouse reference](docs/developer-guide.md#keyboard--mouse-reference).
- **Move and recover projects.** Generated stems, samples and recordings stay
  in the project folder. Keep original files at the same paths or relink them
  after moving. Undo and redo edits, or recover autosaved work after a crash.
- **Free up space.** [Clear caches](docs/developer-guide.md#clear-application-caches)
  without losing source audio or Library items. Removing generated audio from
  the Library only unlinks it by default. Optional disk deletion is permanent.
- **Export a mix or individual tracks.** Render the whole arrangement or an
  exact range. Export a stereo mix with optional loudness normalisation, or
  aligned stereo files for selected tracks with or without track effects.
  Individual exports ignore mute, solo and master processing.
- **[Trace samples and credits](docs/developer-guide.md#audio-sample-report).**
  The Audio Sample Report lists where each recording appears, including
  through stems and samples. Save it as a PDF for attribution. It doesn't
  verify rights or grant permission.

## Supported audio

- **Import and Files:** WAV, AIFF (`.aif` or `.aiff`), FLAC, MP3 and M4A.
- **Export:** Both dialogs offer WAV (16-bit, 24-bit or 32-bit float), FLAC
  and AIFF (16- or 24-bit), and MP3 (128, 192 or 320 kbps). Mixdown defaults
  to 16-bit WAV; Export Tracks defaults to 24-bit WAV.
- **Processing:** The mixer processes audio in 32-bit floating point. Editing
  and exporting never alter the source files.

## Stem separation models

Stem separation runs on your computer. **Your audio isn't uploaded.** The
models aren't bundled with Silverdaw. Choose the stems you want and click
**Start**. If a required model is missing, Silverdaw asks before downloading
it from [Silverdaw on Hugging Face](https://huggingface.co/silverdaw).

The two default models take up about 1 GB together. One separates vocals.
The other handles both drums and bass. If you select all four stems,
**Other** is what's left after subtracting vocals, drums and bass. If you
select **Other** and leave out any of those three, Silverdaw needs the
backup model (about 1.3 GB). You can also choose **Always use the backup
model** in **Preferences ▸ Stems**.

### Managing downloads

Open **Preferences ▸ Stems** to download the default models in advance
or use **Locate…** to select a copy you already have.

To free up space, click **Remove…** beside a model and confirm in the
dialog. This deletes the download immediately, even if it's incomplete.
If you also have a separate copy selected with **Locate…**, the button
reads **Remove Download…**. Silverdaw keeps that separate copy and any
stems you've already created.

By default, Silverdaw starts loading installed models into memory while you
choose stems. Turn off **Preload models when choosing stems** to wait until
you click **Start**. This setting doesn't control downloads.

### Using your GPU

Silverdaw uses the CPU by default. In **Preferences ▸ Stems**, turn on
**Use GPU acceleration for stem separation** to enable the provider list.
**Automatic** prefers an installed Windows ML provider. Choosing **DirectML**
skips Windows ML.

If Windows offers a compatible provider, **Install** downloads it immediately.
Select the provider and click **Save** to use it. Turning acceleration off
disables the list but keeps your choice. The **Separating Stems** dialog
shows what Silverdaw actually uses.

Windows ML compiles each model locally for AMD GPUs. This can take several
minutes the first time. Separation waits until the models are ready rather
than switching to DirectML. A model, driver or GPU change can require another
compile.

## Documentation

- **[Installation guide](INSTALL.md)** — how to install Silverdaw (Microsoft
  Store, Windows installer or portable zip) with the pros and cons of each.
- **[Developer Guide](docs/developer-guide.md)** — architecture, internals,
  build and run instructions, and contributor workflows.
- **[MIDI deck controllers](docs/midi-controllers.md)** — supported devices,
  setup, mapped controls, feedback, limitations, and troubleshooting.

## License

Silverdaw is released under the **GNU Affero General Public License v3.0 or
later** — see [`LICENSE`](LICENSE) for the full text. Third-party components
retain their own licences; see
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) for the required
attribution notices.
