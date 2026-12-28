<div align="center">
  <img src="images/logo-small.png" alt="Silverdaw logo" width="160">

  # Silverdaw

  An open-source digital audio workstation (DAW) for Windows.
</div>

## What is Silverdaw?

Silverdaw helps DJs and producers make remixes, mashups and sample-based music.
Drag songs, loops and samples onto the timeline, trim them, match their
tempos and adjust the pitch. You can also record
audio over the mix or use a supported MIDI deck to record and edit scratches.
Edits leave the original recordings unchanged. Silverdaw is designed for
studio work, not live performance.

## Installation

Silverdaw runs on Windows 10 (1809 or later) and Windows 11, x64 only.
See the **[installation guide](INSTALL.md)** for setup and update instructions.

- **[Microsoft Store](https://apps.microsoft.com/detail/9N8T25L0462F)**
  (recommended) — automatic updates by default.
- **[Signed Windows installer](INSTALL.md#2-signed-windows-installer)** —
  installs for your account without the Store.
- **[Portable download](INSTALL.md#3-portable-download-zip)** — extract the
  zip and run the signed app without installing.

## Key features

### Find and record audio

- **Browse before importing.** Preview music in [Files](docs/developer-guide.md#file-browser-files-tab)
  and detect BPM and key for tracks or whole folders. Silverdaw reuses
  the results across projects for unchanged files.
- **Organise your music.** Edit genres and add personal tags without changing
  the audio files. These edits are shared across projects but don't follow a
  file if you move or rename it. Filter by genre, tag, BPM, key, artist,
  track or file name. Drag column dividers to resize them. Silverdaw
  remembers the widths.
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
  For faster separation, [use your GPU](#using-your-gpu) if available.
  Choose Fast, Balanced or Best, clean up stems and reduce vocal reverb or echo.
  You can also split left and right stereo channels onto separate tracks.
- **Slice and reuse clips.** Chop loops by hand or on a grid down to 1/32.
  Rearrange slices on the timeline, save reusable clips or render new samples.
  Use **Beat Repeat** for tempo-synced repeats at 1/4, 1/8 or 1/16.
- **Shape a clip.** Draw fades, swells, dips and hard cuts on the waveform.
  Preview and apply one effect at a time: **Reverse**, a vinyl-style **Brake**
  or a **Backspin**. All three work on warped clips.
- **[Record scratches](docs/midi-controllers.md#record-and-edit-a-scratch).**
  Use a MIDI deck or the experimental on-screen platter. Edit your moves and
  crossfader cuts, then save the scratch as a reusable Library sample.
- **[Control Silverdaw from a MIDI deck](docs/midi-controllers.md).** Supported
  decks handle playback, navigation, clip browsing, mixing and scratching,
  with lights and meters where available. You can
  [cue scratches in headphones](docs/midi-controllers.md#cue-a-scratch-in-headphones)
  on a supported controller while the main mix plays through another device.
  Mapped on-screen controls lock by default.
  [Supported decks](docs/midi-controllers.md#which-controllers-report-starting-positions)
  report the scratch crossfader and mapped master and headphone levels on
  connection. Track volume, Tone and Filter stay as saved until you move
  the corresponding control. Use MIDI Monitor to view connection messages,
  [test startup positions](docs/midi-controllers.md#test-startup-positions)
  and [submit a mapping report](docs/midi-controllers.md#submit-a-mapping-report).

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
- **Export a mix or individual tracks.** Render the whole arrangement or a
  selected range. Export a stereo mix with optional fade-out and loudness
  normalisation, or export selected tracks as aligned stereo files with or
  without track effects.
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
- **Processing:** The mixer uses 32-bit floating-point audio.

## Stem separation models

Stem separation runs on your computer. **Your audio isn't uploaded.**
Right-click a timeline clip and choose **Transform ▸ Separate Stems**.
To process a whole source file or sample, right-click it in the Library
and choose **Separate Stems**. Select the parts you want and click **Start**.
If any required models are missing, Silverdaw lists them and asks before
downloading them from [Hugging Face](https://huggingface.co/silverdaw).

On a new installation, Silverdaw shows **874 MB** for both default models.
Together they can separate all four stems in one job.

- **Vocals** require the vocal model (Mel-Band RoFormer, 712 MB).
- **Drums** and **Bass** use the same rhythm model (BS-RoFormer, 162 MB).
  One download lets you separate either part or both together.
  If the vocal model is installed, Silverdaw removes vocals first, even
  when you don't select **Vocals**. You don't need to download it just
  to separate drums or bass.
- **Other** contains the remaining instruments and sounds. If you select
  all four stems, Silverdaw creates **Other** by subtracting vocals, drums
  and bass from the mix. This avoids an extra download.

Silverdaw starts loading installed models as you select stems. You can
click **Start** straight away. Depending on your GPU, available memory and
GPU pace, the rhythm model may load after vocal separation finishes.

### Managing model downloads

In **Preferences ▸ Stems**, choose **Download Models** to get
both default models (vocal and rhythm). If one is already installed,
choose **Download Remaining Model**. Use **Locate…** to select a folder
containing a copy you already have.

> **Upgrading Silverdaw?** If you have the older 257 MB rhythm model, it
> still works. To save 95 MB, choose **Download Smaller Model** in
> **Preferences ▸ Stems** or tick **Download and use the smaller model**
> when separating drums or bass. No need to remove the old model first.

Use **Remove…** or **Remove Download…** to delete a complete or partial
download. Silverdaw keeps separate copies selected with **Locate…** and
any stems you've already created.

If you select **Other** without all four stems, Silverdaw uses the
**backup model** (htdemucs-ft, 1.18 GB) to isolate that part directly.
**Separate Stems** offers to download it if needed.

If you already have the backup model and want to avoid downloading the
default models, go to **Preferences ▸ Stems** and turn on **Always use
the backup model**. This uses the backup for every stem, but the
separation quality is lower.

### Using your GPU

For full songs, try the GPU method marked **Recommended** in
**Preferences ▸ Stems ▸ Stem separation method**. Click **Install** if
needed, select the method and click **Save**. If no Windows ML method is
available, try **DirectML**. It's built in. **CPU** is the default.

In our [three-PC comparison](docs/stem-separation-baseline.md#four-stem-reference-runs),
**AMD HIP**, **Intel OpenVINO** and **NVIDIA TensorRT RTX** each beat
DirectML and CPU on their respective PCs. With **Balanced** selected,
they separated a four-minute song into four stems in about 1–2 minutes.
On short clips, loading the models can take longer than separating the audio.

Leave **GPU pace** on **Full** for speed. If other apps feel sluggish, try
**Moderate** or **Gentle**. Separation takes longer without changing sound
quality.

The badge in **Separating Stems** shows the method in use. It turns amber
if Silverdaw switches methods. You can change methods without downloading
the stem models again.

## Documentation

- **[What's new in Silverdaw 2.0.0](docs/whats-new-2.0.0.md)** — faster stem
  separation, smoother editing, MIDI deck improvements and key fixes.
- **[Installation guide](INSTALL.md)** — installation, updates and troubleshooting.
- **[Developer Guide](docs/developer-guide.md)** — architecture, internals,
  build and run instructions, and contributor workflows.
- **[MIDI deck controllers](docs/midi-controllers.md)** — supported devices,
  setup, mapped controls, feedback and [MIDI diagnostics](docs/midi-controllers.md#diagnose-a-controller).

## License

Silverdaw is released under the **GNU Affero General Public License v3.0 or
later** — see [`LICENSE`](LICENSE) for the full text. Third-party components
retain their own licences; see
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) for the required
attribution notices.
