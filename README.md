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

- **Project library.** Drop audio files onto the Library to import them, or use
  the Import button and **File ▸ Import to Library…**. **File ▸ Import from
  Project…** copies selected stems, samples and recordings from another saved
  project in your configured project folder. Importing a scratch sample also
  brings its editable notation and original source audio. You can drop a file
  directly onto a timeline track to import and place it, or onto empty timeline
  space to create a track for it. Dropping several files creates one new track
  per file. Filter the Library by track name, artist, or BPM with the field
  beside Import; use its **X** or press `Escape` while it is focused to clear it.
  Library items are grouped and easy to reuse. Tiles show a track's
  cover art (or a per-kind icon when there's none); right-click a tile to
  **Update Image…** with your own picture, or **Remove** / **Restore** the image —
  all per-tile and non-destructive.
- **Browse and audition files.** In **Files**, use the folder button on the
  left to add a music folder. Silverdaw remembers the folders you choose.
  Double-click a file to listen, then drag it to **Library** to import it,
  onto a track to place it, or below the last track to create a new one.
- **Detect BPM and key before importing.** Right-click selected files or a
  folder and choose **Detect BPM and Key**. A folder's count and progress
  include its subfolders, even when closed or filtered out. Failed files retry
  automatically. Silverdaw reuses saved results across projects when you
  import an unchanged file.
- **Find matching tracks.** In **Files**, search by track name, file name or
  artist. Use **+ Filter** to combine conditions. For example, choose
  **BPM ▸ Between** 100 and 120, then **Key ▸ Equals** C major. The results
  include both BPM limits and must match every condition. You can also
  choose all major or minor keys, or filter text by field. Filtering uses
  saved results without starting analysis. Click a tag to remove it or
  **Clear All** to start over.
- **Clear saved analysis.** In **Preferences ▸ Developer**, choose
  [**Clear Caches…**](docs/developer-guide.md#clear-application-caches).
  Confirming stops Files analysis and clears the folder index and saved
  results across projects. It also removes unused temporary stems, tags and
  cover art from unsaved projects when safe. Your chosen folders, source
  audio and project Library items stay intact.
- **Record audio.** Press record in the transport to capture a vocal, an
  instrument, or anything else through your microphone or line input while the
  arrangement plays under you. Record from the start of the project, from the
  playhead, or over a selected range — with an optional count-in and click, and
  a live waveform of the take as it goes down. Choose which tracks you hear
  underneath and how loud they sit, and turn on **Hear Yourself** to monitor
  your input on headphones alongside them. Keep the take as **Music**, so it
  picks up the project tempo and warps like any other clip, or **Simple** for
  speech and sound effects, with an optional clean-up of low-level background
  noise. Play the result back on its own or against the arrangement, re-record
  it until it's right, then add it to the library or drop it straight onto the
  timeline where you played it. A stereo take can be split into its two channels
  on the way in, so a two-channel mixer works as the input device and its two
  sources land on separate tracks. Recordings are ordinary library items, so
  everything else here works on them.
- **Timeline arranging.** Move, split, duplicate, cut, copy, paste, trim, colour,
  and delete clips across multiple tracks. Drag clips or nudge them with the
  keyboard; clips snap to the beat grid by default, with a modifier for fine,
  free placement. A grid control in the status bar sets how coarse that grid
  is — bar, beat, half beat or quarter beat — or turns snapping off entirely,
  and it is saved with the project. Bar numbering starts at 1 by default,
  or you can start it at 0 or lower to leave lead-in bars before bar one for clips
  with a silent intro.
- **Select several clips at once.** Shift-click a range on one track or
  Ctrl-click to add or remove clips across tracks. Look for a dark waveform
  on a lighter background. Clips on muted tracks stay dim. The status bar
  counts the whole group, including clips outside the current view. Drag the
  group, nudge it with `Shift`+`←`/`→`, or lock, colour, duplicate, delete,
  cut, copy or paste the clips together.
- **Timeline zoom and ruler.** Press `Ctrl`+`F` to fit a long project, or
  double-click the status bar percentage to enter a zoom such as `0.36%`.
  Under **Preferences ▸ Timeline ▸ Ruler labels**, choose **Bar numbers**
  (the default) or **Elapsed time**. Both scales show fewer
  labels as you zoom out. See [timeline zoom and ruler](docs/developer-guide.md#timeline-zoom-and-ruler).
- **Timeline range playback.** Drag the ruler away from the playhead to select
  a section snapped to the timeline grid, to play once or repeat with
  **Loop Selection** (`L`). The
  range and loop mode are saved with the project, the range keeps its place in
  the bars if you change the project tempo, and pressing `Escape` clears them.
- **Markers.** Press `M` to drop a marker at the playhead — exactly where it
  sits, not nudged to the nearest beat — and `M` again on it to remove it. Jump
  between markers with `Ctrl`+`←`/`→`, drag one along the ruler to move it (hold
  `Alt` for free placement), or clear the lot with **Edit ▸ Clear All Markers**.
  Markers are saved with the project and keep their place in the bars if you
  change the project tempo.
- **Crossfade transitions.** Extend a clip edge over an adjacent clip to create
  a crossfade. Use the clip menu's **Crossfade** group to choose a Smooth or
  Fade out/in recipe, or remove it.
- **Automatic analysis.** Imports reuse saved results or detect the key, tempo
  (BPM) and beat positions so clips can line up musically. Once a clip's tempo
  is known it snaps to the timeline's bar grid so its bars line up with the
  project — handy when a clip has a silent intro — and you can turn this off in
  Preferences. Two independent detectors are used: when the first is unsure of a
  tempo, a second settles it, and anything still doubtful is marked **tempo
  unverified** so you know to check it.
- **Correct a wrong tempo.** When a detected BPM is wrong, **Edit BPM** sets the
  right one and respaces that file's beat markers to match. Nothing in your
  arrangement moves: every clip, marker, and automation point stays exactly where
  you put it, and stems and saved clips taken from the same file are corrected
  along with it. It is one undo away, and it tells you which clips it re-warped
  and which it left alone. Find it on a library item's right-click menu, on the
  **Edit** button beside the BPM on a clip's or library item's information, or in
  the Clip Editor. The project tempo is separate and is never changed for you —
  that number stays yours, in the transport bar.
- **Line up a beat grid by hand.** If the markers sit slightly off the beat, open
  a clip in the Clip Editor and slide its grid over the waveform. The clip stays
  exactly where you put it and the audio moves under the markers. This phase is
  each clip's own, so nudging one never disturbs another cut from the same file.
- **Metronome.** Toggle an audible click that follows the project tempo from the
  timing display, so you can check by ear whether a loop or beat sits in time
  with the BPM. It is off by default and its state is saved with the project.
- **Stem separation.** Choose **Transform ▸ Separate Stems** on a timeline
  clip to put vocals, drums, bass or **Other** on separate tracks in sync
  with the clip. Start from a source or sample in the Library to separate
  the whole file without adding tracks. Choose **Fast**, **Balanced** or
  **Best**, clean up individual stems or reduce reverb and echo on vocals.
  See [models and GPU settings](#stem-separation-models).
- **Split stereo channels.** Use **Transform ▸ Split Stereo Channels…** on a
  stereo clip to split its **Left** and/or **Right** channel onto its own new
  track — each channel becomes a stereo clip carrying only that side (copied to
  both). Non-destructive, and each split keeps the original's tempo, key, and
  artwork, just like a stem.
- **Tempo and pitch.** Clips can automatically match the project tempo and be
  pitch-shifted independently, all without changing the source file.
- **Saved clips and samples.** Save reusable clips to the library and bake any
  clip down to a fresh sample when you want to commit its current sound.
- **Loop slicing.** Chop a clip into slices — on a bar or beat grid (from a whole
  bar down to 1/32) or with hand-placed markers — then lay the slices back on the
  timeline as separate clips, or save each one as its own sample to rearrange and
  rebuild. Use **Transform ▸ Chop to Grid** for a quick grid chop, or open the
  Clip Editor's **Slice** mode for hands-on control. Non-destructive — the
  source file is untouched.
- **Beat Repeat.** Use **Effects ▸ Beat Repeat** on a clip or empty track lane
  to add a tempo-aligned repeat region at the playhead. Choose a duration and a
  1/4, 1/8, or 1/16 division to capture and repeat part of the track without
  changing its source audio.
- **Portable projects.** Saving a project nests it in its own folder and keeps
  its generated stems, samples, and recordings beside the project file, so the
  whole folder can be moved or synced between machines (for example via cloud
  storage) and still open — as long as the original source files sit at the same
  location.
- **Tidy up on remove.** Optionally have Silverdaw delete a stem's, sample's, or
  recording's generated file — and the now-empty folder it leaves behind — from
  disk when you remove it from the library. Off by default (removal just unlinks
  it from the project); your original imported files are never touched. This
  can't be undone.
  Turn it on in **Preferences ▸ Project**.
- **Track, project, and master controls.** Per-track volume faders with a
  bipolar equal-power **Pan** control in each track header, plus mute, solo,
  and a collapsible bottom panel with **Files**, **Library**, **Track FX**,
  **Plugins**, and **Project FX** tabs.
  - **Track FX**
    - **Tone:** Bass, Mid, and Treble controls.
    - **Filter:** a single DJ-style sweep from low-pass through off to high-pass.
    - **Compressor:** single-knob gentle dynamics control.
    - **Punch:** clean transient lift.
    - **Saturation:** warmth at lower Drive settings, with stronger grit near
      the top.
    - **Bit Crusher:** lo-fi digital reduction.
    - **Reverb and Delay sends:** feed the shared Project FX effects.
  - **Project FX**
    - **Reverb and Delay:** song-wide effects fed by each track's sends. Delay
      Time uses direct 1/4, 1/8, 1/8T, and 1/16 beat-division buttons.
    - **Glue Compressor:** one-control compression after the shared effect
      returns and before master gain, with automatic makeup capped at 3 dB.
    - **Safety Limiter:** enabled-by-default fixed -1 dBFS protection for the
      final output.
  - **FX layout and guidance:** each Track FX and Project FX header offers a
    hover explanation. Track FX keeps five responsive columns: Tone; Filter
    above Reverb & Delay; Compressor above Punch; Saturation; and Bit Crusher.
  - Drag to resize and reorder tracks, and use the master output's live metering.
- **VST3 effect plugins.** Add your own installed **VST3 effects that process
  stereo audio** to any track from the **Plugins** tab, on top of the built-in
  Track FX. Build up a chain, reorder it, bypass any plugin, and open a plugin
  in its own editor window to dial it in. Silverdaw finds your plugins with a
  scan that runs outside the app, so a plugin that fails to load can't take
  Silverdaw down with it. Your projects remember which plugins they use and how
  each one is set, and export exactly the chain you hear. Plugins that work
  ahead, like linear-phase EQs and lookahead limiters, stay in time with the
  rest of the mix. Open a project on a machine that's missing a plugin and the
  slot is kept, greyed out, with its settings intact until you install it.

  Not supported: other plugin formats (VST2, CLAP, AU), instruments, and
  effects that need MIDI notes or a side-chain feed — so vocoders,
  MIDI-triggered gates and side-chain compressors won't work as intended. A
  plugin's own description can't always be trusted here, so Silverdaw checks
  after loading and tells you when a plugin wants something it can't be given.
- **Track effect automation.** Open a collapsible automation stack under any
  track, then add distinct parameter lanes to view and edit several breakpoint
  curves together. Lanes cover Filter, Pan, Tone Bass / Mid / Treble,
  Reverb / Delay sends, Compressor, Punch, Saturation, Bit Crusher, and
  **Gain** (a post-FX track level). Each lane has its own parameter picker and
  height, and the open lanes persist with the project. Add, drag, right-click
  or Alt-click to delete, and arrow-key nudge points; raise/lower or copy/paste
  a whole curve. Pasting between effects maps values into the target range so
  the curve keeps its shape. Values play live and render identically in the
  mixdown. Each Track FX control has an **A** button to automate it: the slider
  sets the resting value, and a drawn curve overlays it over time — and while a
  curve is active its slider follows the automation, so you can watch each
  control move as the track plays.
- **Per-clip volume shaping.** Draw a volume envelope right on a clip's waveform
  in the Clip Editor to swell, duck, fade in, or fade out, or chop a selected
  range to silence or full volume with hard edges — all non-destructive
  and applied to both playback and export.
- **Reverse a clip.** Play any clip back-to-front from **Effects ▸ Reverse** or
  a toggle in the Clip Editor (with live preview) — non-destructive, so the
  source file is never altered.
- **DJ turntable effects.** Add one of these at the end of a clip from
  **Effects ▸ Brake / Backspin** or the Clip Editor toolbar:
  - **Brake:** a vinyl record-stop that slows the clip to a halt.
  - **Backspin:** a reverse rewind, like pulling the record back.

  Both have live preview, are non-destructive, apply to every linked copy, work
  on warped clips, and carry through to export. Reverse, Brake, and Backspin
  are mutually exclusive — set one and the others stay visible but disabled
  until you turn it off. Tune how long Brake and Backspin take and how they
  feel in **Preferences ▸ Effects**.
- **Vinyl-style scratch authoring.** Open a clip or library item in the Scratch
  Editor and use a supported MIDI DJ deck to record platter and crossfader
  moves. Deck control is the primary workflow; the on-screen deck offers an
  experimental trackpad and keyboard fallback for creating a simple scratch
  that you can edit into a more complex pattern. Replay the result, apply it
  non-destructively to a clip, or save it as a new library sample for use in
  your mix. **Scratch realism** adds adjustable held-platter softening and
  groove texture, with Off, Medium, and High levels in **Preferences ▸ Effects**.
- **Dark and light themes.** Open **Edit ▸ Preferences… ▸ General** and
  choose **Dark** (the default) or
  **Light** under **Theme**. Light uses soft grey backgrounds instead of white.
  Click **Save** to apply your choice to all projects without restarting.
- **Single or stereo waveforms.** Choose whether clips show one combined
  waveform or stacked left / right channels (the default), in Preferences —
  applied everywhere a waveform is drawn: the timeline, the Clip Editor, the
  Scratch Editor, and the Record Audio dialog.
- **Per-project sample rate.** Pin a project to 44.1 or 48 kHz; imports are
  checked against the project rate and offer a clear path when they differ.
- **Audio Sample Report.** Choose **File ▸ Audio Sample Report…** to see where
  each recording appears in the arrangement, including uses through stems and
  samples. The report shows available file credits and can be saved as a
  landscape PDF. It helps with attribution; it does not verify rights or grant
  permission. See [how to read and export the report](docs/developer-guide.md#audio-sample-report).
- **Export a mixdown.** **File ▸ Export Mixdown…** (`Ctrl`+`M`) renders the mix
  to one stereo file, with optional loudness normalisation.
- **Export individual tracks.** **File ▸ Export Tracks…** (`Ctrl`+`Shift`+`M`)
  writes one stereo file per selected timeline track, named after the track.
  The files share a start and length so they line up when imported together.
  **Include track effects** is on by default: it renders active VST3 inserts
  and that track's reverb and delay returns. Turn it off to export without
  those effects. Mute, solo and master processing are ignored.
  Each batch goes into a timestamped folder under the project's
  `export` folder by default. The project remembers your folder and track
  selection. For a one-off export, use the export icon on a track header.
- **Export a range.** Drag across the timeline ruler, then tick **Export
  selected range only** in either export dialog. It starts unchecked and is
  unavailable without a selection. The files start at the beginning of the
  selection and stop at its end, without an extra tail.
- **Autosave and crash recovery.** Work is snapshotted in the background and
  offered back to you after an unexpected exit.
- **Stay in flow.** Drop files onto the Library, or import them from
  **File ▸ Import to Library…** (`Ctrl`+`I`), toggle the bottom panel with
  `Ctrl`+`J`, jump to zoom presets with `Ctrl`+`1`–`8`, and navigate with Home /
  End. Choose any audio output device and hot-swap it without leaving the
  timeline, relink moved source files in one step, and undo or redo any edit.
  See the [keyboard and mouse reference](docs/developer-guide.md#keyboard--mouse-reference)
  for the shortcuts in this version.
- **Supported MIDI deck control.** Use a recognised deck controller for
  transport, timeline and marker navigation, clip browsing, selected-track
  mixer controls, platter holding and scratching, plus supported lights and
  meters. Other MIDI devices remain visible but cannot be enabled. See the
  **[supported controller list and control reference](docs/midi-controllers.md)**.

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
**Automatic** tries an installed Windows ML provider, then DirectML, then
the CPU. Choosing **DirectML** skips Windows ML.

If Windows offers a compatible provider, **Install** downloads it immediately.
Select the provider and click **Save** to use it. Turning acceleration off
disables the list but keeps your choice. The **Separating Stems** dialog
shows what Silverdaw actually uses.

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
