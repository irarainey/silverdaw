# ADR 0021 — Scratch Editor action patterns

- **Date:** 2026-07-15 · **Status:** Accepted · **Owner:** @irarainey · **Importance:** `IMPORTANT`

## Context

The Scratch Editor records how a user scratches a timeline clip or Library
item. The user can edit the moves, replay them and render the result as a
Library sample without changing the original audio.

This decision describes what the editor records, what the project saves and
what the audio engine plays. See [Record and edit a scratch](../midi-controllers.md#record-and-edit-a-scratch)
for controls and the [developer guide](../developer-guide.md#scratch-editor)
for implementation details.

## Decision

### Session and editor ownership

Only one dialog and one backend session can be open at a time. The session
has one source and its own playback controls. These do not move the
arrangement playhead or start or stop project playback. The renderer blocks
ordinary timeline shortcuts and MIDI actions while the editor is open.
The controller's master volume still works.

One input owns the platter at a time. The first touch on an enabled deck
claims it. A wheel without a touch sensor claims it on the first movement.
Release ends the gesture, not the deck selection. Disconnecting or disabling
the deck, closing the editor or restarting the engine clears held input.
The on-screen deck uses the same session and pattern format.

### Source preparation and clip semantics

Opening the editor prepares a linear, immutable scratch source snapshot from
the target's source window, reverse, warp, and static pitch settings. This
runs off the audio thread and writes to the existing disk/cache boundary, not
the bridge; a transform fingerprint invalidates the cached snapshot when the
window, reverse, warp, or pitch changes. The scratch stage reads this
snapshot bidirectionally without random-seeking a streaming warp processor.
The prepared source excludes clip gain, fades, volume shape, brake, backspin,
track and project effects, automation, mute, solo and the crossfader.

The source is linear and bounded: it does not wrap. Movement past either
boundary produces de-clicked silence; reversing back into the valid window
resumes audio. There is no hidden looping.

### Physical MIDI control model

Physical **Play** acts like **Record** in the editor. Arming clears the draft
on screen but does not start recording. The first eligible platter touch or
movement starts a new take at the current source position and rewinds any
prepared backing. Pressing Play again cancels an armed take or stops one
already recording.

If a take ends automatically while the engine handles Play, that press
counts as a stop. It must not arm another take. A late `recordStop` can
still deliver the completed pattern, but only for the matching session.

The renderer handles the transport **Cue** button as a request to build the
backing. **Headphone Cue / PFL** is a different control. It selects a deck
exclusively or, if that deck is already the only one selected, toggles
headphone monitoring when available. The lights show which decks are
enabled, not whether monitoring is on.

### Direct MIDI-to-audio path; bounded renderer feedback

The backend processes each eligible platter, fader and Play message without
waiting for the renderer. It ignores movement after touch ends. A wheel
without a touch sensor releases after 120 ms of inactivity. Search and
outer-wheel messages are timeline controls, not scratch input.

The UI receives grouped jog updates and periodic session state at about
30 Hz. This limits display traffic without limiting the rate at which the
engine handles MIDI. See [MIDI controller architecture](../developer-guide.md#midi-controller-architecture)
for the input queue and feedback paths.

### Platter and DSP model

The virtual platter runs at 33⅓ RPM. One turn covers 1.8 seconds of audio.
It can move in either direction. Holding it still holds the sound in place.
Playback uses band-limited interpolation: changing speed changes pitch,
as it would on vinyl.

The router applies calibration and the user's travel setting once. It keeps
the same scale throughout a gesture. The accumulated position limits live
travel and sets the release point. Using the last speed alone would let
the audio drift past the hand during a rapid reversal, then jump on release.

While recording, releasing the platter lets the motor bring it back to
normal speed gradually. Outside recording, releasing it stops the sound.
The engine smooths hand movement and motor pickup separately so that
tuning one does not change the other. Replay follows the recorded movement
without applying the motor response a second time.

### Crossfader

The crossfader controls the scratch in the main mix, not the backing or
headphones. Deck 1 normally opens on the left and deck 2 on the right.
The controller's direction setting can reverse this. The pattern stores
the directed fader values, deck side and `linear-v1` curve so replay does
not depend on the current controller settings.

The bar's colour follows fader position and display direction. Touching or
releasing the platter does not change it.

When no physical deck is selected, the keyboard cut toggles the virtual
fader between open and closed. It records an ordinary fader move, not a
separate kind of action.

### Headphone monitoring

The header switch and the selected deck's PFL button control the same
session-only cue. The live scratch feeds headphones before the crossfader
and scratch level control. Cue starts off. Neither the switch nor headphone
level changes the recording.

The main device can supply the headphone pair, or a separate controller
driver can play it. Only a supported four-output layout can carry cue:
the master uses 1/2 and headphones use 3/4. A separate device keeps 1/2
silent. Its callback reads buffered audio, not the project graph, so it
cannot advance the playhead a second time.

### Backing tracks

The editor can prepare a fixed mix of selected timeline tracks for listening
while scratching. It runs independently of the arrangement transport.
Changing the tracks, start or length clears the prepared mix because the
old audio no longer matches the selection. **Full** runs from the chosen
start to the end of the last clip on the selected tracks.

With backing, recording ends when the backing runs out, even if the platter
is held or the source has already ended. Without it, recording ends when
forward motor playback reaches the source boundary. Looping is only for
practising with the backing. Neither the backing nor the two listening
levels becomes part of the pattern or rendered sample.

### Recording and pattern model

A completed recording is compact action data, not rendered audio: a stable
id, name, format version, optional source provenance, an integer-microsecond
duration and crop range, the source offset and platter position at the
cropped start, platter keyframes (time, absolute turns, touch state),
crossfader keyframes (time, normalized value), the owner deck, and the
`linear-v1` curve identifier. Forward/reverse motion is the slope between
platter keyframes; a touched flat span is a hold. Device-specific jog
calibration happens before capture. The recorder takes positions from the
rendered movement, not raw MIDI ticks. It simplifies redundant points while
preserving reversals and holds. Platter times must increase strictly.
Crossfader points can share a timestamp to represent an instant cut.

The notation editor changes these same two lanes. Cropping rebases time to
zero while preserving the source offset. The draft has its own undo history.
Stopping a recording produces a draft, not a saved project change. Saving
stores the validated pattern in the project's `SCRATCH_PATTERNS` `ValueTree`.
Saved patterns participate in project save, autosave, undo and recovery.
Losing the engine during recording aborts the unfinished take.

### Replay

Replay follows the draft or saved pattern, not live platter or fader input.
The source starts at the recorded position. Any prepared backing restarts
from its beginning to match the original take. Ending replay stops and
rewinds that backing and clears manual input. The arrangement is unaffected.

### Scratch sound

**Preferences ▸ Effects ▸ Scratch sound** changes only the sound of a held
physical or virtual platter. It does not change travel, recorded movement,
motor playback, replay or the rendered WAV. The stored preference keeps its
original name, `scratchRealism.level`.

### Save to the library

`SCRATCH_SAVE_AS_SAMPLE` renders the pattern over its prepared source into a
stereo WAV using the same evaluator as replay. The project notation remains
the source of truth. The WAV can be replaced.

The Library stores a simple sample (`kind="sample"`, `audioType="simple"`)
with two extra fields. `scratchPatternId` links to the project notation.
`scratchSourcePath` points to a copy of the prepared source written once
beside the WAV. `notation.json` is for inspection only, not for loading.
Each save writes a new WAV and updates the Library item, so a clip can
finish reading the previous file safely. The item also keeps the source
window and a link to the source media for cover art when available.

Placing a rendered scratch on the timeline plays the WAV. It does **not**
copy the Library item's pattern link to the clip, which would apply the
scratch twice. **Open in Scratch Editor** on the Library item loads the
linked notation and `scratchSourcePath`, not the rendered WAV. This is
different from an explicit clip-pattern reference supported by the project
model. A build that doesn't recognise the extra metadata can still treat
the Library item as a sample.

### Cross-project import

Importing a scratch-origin sample into another project copies the selected
sample, its linked notation, and its required
`scratches/<pattern-id>/source.wav` snapshot. The imported notation receives a
fresh pattern ID and has source-project provenance removed, making the
destination independent of the source project. The importer rejects a project
as its own source and excludes scratch samples whose required snapshot is
missing.

All managed artifacts are staged in the destination before project state is
mutated. If a later import step fails, the current undo transaction is rolled
back so no library item or Scratch pattern refers to an incomplete import. The
source project is inspected read-only and is never modified.

### Project lifecycle

Creating, loading or recovering a project clears the scratch session,
backing and replay before the engine rebuilds the tracks. On a `PROJECT_STATE`
reset, the renderer closes the editor and clears its session store. A failed
load leaves the current session intact.

### Real-time, threading, and error handling

The MIDI callback queues input. The message thread handles session commands,
routes MIDI and collects the positions captured by the audio callback.
The audio callback uses prepared buffers, atomics and bounded queues. It
never allocates, locks a session mutex, logs, touches disk or sends messages.
Workers prepare the source, mix the backing and render samples. The engine
rejects invalid commands and checks that preparation results still belong
to the active session before using them.

### Test invariants and maintainability

Backend tests cover ownership, rapid reversals, release timing, cue isolation,
recording, replay and project state. Renderer tests cover control states,
notation edits, replay progress and saving. Keep input routing, session
control, audio processing and persistence separate so changes to one do not
require a second implementation in the dialog.

## Why

An independent session lets the user move the platter without moving the
arrangement playhead. Routing MIDI in the backend keeps display updates out
of the audio timing path. Recording movement makes the take editable without
the original controller. Rendering a WAV lets ordinary clips play the result
without running the scratch processor or including the backing.

## Consequences

- Scratch playback needs its own bidirectional varispeed source and a
  dedicated recorder/evaluator, independent of the arrangement's warp/scrub
  paths.
- MIDI routing carries an explicit scratch-session owner and a direct,
  bounded feedback throttle alongside the existing profile-driven
  architecture.
- Project state and the bridge carry a versioned scratch-pattern domain plus
  additive library-item scratch metadata; both are backward-compatible with
  older projects and builds.
- The canonical clip render, mixdown, and sample-export chain gained one more
  input path (pattern-driven scratch playback) without changing for clips
  that carry no pattern.
- Saving a scratch produces a first-class, draggable library asset with no
  live per-clip evaluation cost, at the price of a bake step and one
  self-contained source-snapshot file per scratch.

## Rejected alternatives

- **Send scratch MIDI through the renderer before it reaches audio.** The
  extra scheduling and bridge round trip would add avoidable jitter to the
  highest-rate control path; direct backend consumption keeps it short.
- **Persist raw MIDI/pointer events instead of simplified action keyframes.**
  Raw events are not controller-independent, cannot be simplified or edited
  meaningfully, and would make deterministic offline replay much harder.
- **Let the scratch source wrap at its boundaries.** Hidden looping would
  change the recorded gesture and make a pattern's meaning depend
  unpredictably on source length; boundary silence with no wrap keeps replay
  a faithful record of what was performed.
- **Automatically copy a scratch sample's `scratchPatternId` to a placed
  clip** instead of playing the rendered WAV. Live evaluation on ordinary
  timeline playback would add per-clip scratch DSP cost project-wide, risk
  double-applying a pattern, and produce a less portable, self-contained
  asset than a plain WAV with re-open metadata.
- **Crossfade or record the backing.** The user needs to hear the backing
  throughout a cut and reuse the scratch without the backing later.
- **Leave a scratch session alive across a project reset, new project, or
  load.** A stale session could reference a clip or library item from a
  project that no longer exists in the engine or the renderer; clearing it
  on every reset (and only on a *successful* load) keeps both processes
  pointed at the same project.
- **Accept platter, crossfader, or MIDI touch input while a pattern is
  replaying.** Replay is a deterministic audition of already-recorded data;
  allowing live input to reach the same source during it would make replay
  timing depend on unrelated real-time interaction instead of the stored
  pattern.
