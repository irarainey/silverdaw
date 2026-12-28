# What's new in Silverdaw 2.0.0

## Stem separation: over 13× as fast as CPU in our tests

**Four stems in just 71 seconds.** The test track was **3 minutes and
58 seconds long**. On our NVIDIA test laptop, Silverdaw separated the
entire track into vocals, drums, bass and other instruments in **1:11**
using TensorRT RTX. The same job took **15:32** on the CPU.
That's more than 14 minutes saved on one track.

You don't need a dedicated graphics card to see a big difference. On our
Intel laptop, the built-in Arc GPU finished in **1:28** with OpenVINO,
down from **8:54** with DirectML. All three Windows ML methods finished
before the song would have played through once.

| GPU | New Windows ML method | Windows ML | DirectML | CPU | Speedup over CPU |
| --- | --- | ---: | ---: | ---: | ---: |
| NVIDIA GeForce RTX 5070 Ti Laptop | TensorRT RTX | 1:11 | 1:33 | 15:32 | 13.1× |
| Intel Arc 140T | OpenVINO | 1:28 | 8:54 | 15:19 | 10.4× |
| AMD Radeon 8060S | HIP | 2:06 | 3:23 | 7:50 | 3.7× |

For our [benchmarks](stem-separation-baseline.md#four-stem-reference-runs),
we used the same full track in Silverdaw 2.0.0 with **Balanced** quality,
**Full** GPU pace and cleanup off. Times are in minutes and seconds.
Results depend on your hardware. On short clips, loading the models can
take longer than separating the audio.

**CPU stem separation is faster and uses less RAM.** More efficient
processing and a 37% smaller drums and bass model cut the wait on long
tracks with **Fast** or **Balanced**. The memory savings are especially
useful on long recordings and when separating just drums or bass.

**Try it on your next track.** Open **Preferences ▸ Stems** and find the
method marked **Recommended**. Click **Install** if needed, select the
method and click **Save**. The CPU is still the default. If Windows ML
isn't available, try the built-in **DirectML** option. Leave **GPU pace**
on **Full** for speed, or try **Moderate** or **Gentle** if other apps
feel sluggish.

### Less waiting, even before you click Start

- **Choose stems first.** Silverdaw starts loading installed models as you
  select stems and only asks for downloads you need.
- **Save disk space.** [Switch to the smaller drums and bass model](../README.md#managing-model-downloads)
  or remove unused and incomplete downloads in **Preferences ▸ Stems**.
- **See each stem as it finishes.** When you separate a clip on the GPU,
  stems appear on the timeline as they're ready. The progress window shows
  which model is loading, elapsed time, progress per stem and any switch
  between GPU and CPU.

## Analyse and tag your music before importing it

Looking for a **House track in A minor, between 120 and 125 BPM**, with
a vocal hook? You can now narrow down your whole collection in **Files**,
preview the matches and import just the tracks you want.

### Detect BPM and key for whole folders

Right-click selected tracks or a folder and choose **Detect BPM and Key**.
A folder scan includes all its subfolders, even when they're closed. Follow
progress beside the folder name while you work. If a file fails, retry it
on its own or choose **Retry Failed Files** on the folder.

Silverdaw remembers the tempo, beat grid and key across projects. When you
import an unchanged track, the Library reuses the results instead of
analysing it again.

### Organise tracks your way

Select one or more tracks and choose **Edit Tags…** to add or replace
genres and create personal labels in **My Tags**, such as *Vocal hook*,
*Clean intro* or *Drum break*. Silverdaw suggests genres and styles even
for untagged files. You can rename or merge tags with **Manage Tags…**.
Your edits carry across projects without changing the original audio files.

Use **+ Filter** to combine BPM, key, genre and personal tags. For the
example above, choose **House**, **A minor**, **120–125 BPM** and your
*Vocal hook* tag. You can also search by artist, track or file name.
Resize the columns to suit your collection and **Files** remembers the
layout.

## MIDI decks and scratching

**[Cue a scratch in headphones](midi-controllers.md#cue-a-scratch-in-headphones)**
on a supported controller while the main mix plays through another device.
Find your cue point with the crossfader closed. Press the selected deck's
headphone cue button to switch monitoring on or off.

Set **Scratch travel** for each controller in **Preferences ▸ MIDI**.
Turn it down for finer movements or up to cover more of the sound with
each turn of the jog wheel.

[Supported decks](midi-controllers.md#which-controllers-report-starting-positions)
now report mapped master, headphone and scratch crossfader positions on
connection. Mapped on-screen mixer controls and the scratch crossfader lock
by default. Track volume, Tone and Filter stay as saved until you move the
corresponding control. **MIDI Monitor** lets you
[test startup positions and copy a report](midi-controllers.md#test-startup-positions)
to help add support for more decks.

## Smoother playback and editing

The timeline scrolls more smoothly during playback, especially when you're
zoomed in. Scrolling and zooming redraw less of the arrangement. Off-screen
meters pause until you bring them back into view, and new stem tracks reuse
the waveforms Silverdaw already drew during separation.

## New light theme

Prefer a brighter workspace? The new **Light** theme pairs charcoal text
with a soft grey background. In **Preferences ▸ General ▸ Theme**, choose
**Light** and click **Save**. The change takes effect immediately and applies
across all projects. **Dark** remains the default.

## Mixdown and storage

- **Export Mixdown** now defaults to the end of the last clip. Use
  **Fade out** to bring your mix to silence over the final few seconds.
- [Clear caches](developer-guide.md#clear-application-caches) to free up
  space taken by saved analysis and unused temporary project files.

## Key fixes and reliability improvements

- **GPU recovery.** We fixed crashes and silent output on some DirectML
  graphics cards. If a GPU error interrupts separation, Silverdaw can retry
  just the affected section. Cancelling keeps completed stems, and minimising
  the app no longer stalls their import.
- **Stems stay in sync.** Stems from trimmed clips keep the source's pitch,
  warp and reverse settings. Beat alignment is more reliable in older
  projects, and long track names no longer cause stems to overwrite one another.
- **Cleaner scratches.** Rapid reversals no longer click or make the playhead
  jump on release. Playback eases back up to speed, and recorded takes retain
  quick changes of direction, even in long or automatically stopped takes.
- **Imports and editing.** AIFF imports work again in **Files**. MP3 clips
  and stems end with the audio, pending imports stay in the right project,
  and duplicated clips keep **Brake** and **Backspin** effects.

See the [full changelog](../CHANGELOG.md#200) for all improvements and fixes.
