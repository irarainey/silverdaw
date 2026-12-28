# Architecture — Silverdaw

_Last reviewed: 2026-12-28 · Owner: @irarainey_

Linked from `CONTEXT.md`; read when a task touches structure, boundaries, or
data flow. Keep this a lean overview — push detail into `docs/developer-guide.md`
and per-area sections rather than growing this file.

## Shape at a glance

Two long-lived processes. The Electron app owns the UI, OS integration, and the
backend's lifecycle; the headless JUCE engine owns audio, DSP, file I/O, and the
canonical project state. They speak a text-only JSON bridge; bulk bytes go via
disk.

Two things qualify "two" and "headless", both from ADR 0025 and neither a third
architectural peer. A **plugin scan** runs the backend binary again in a
transient child worker, so an unknown VST3 is loaded outside the engine; the
worker is reused across files and replaced when a plugin crashes it. And the
engine links `juce_gui_basics` purely to own the **native editor window** of a
hosted plugin — it still draws no Silverdaw interface of its own.

```text
+-----------------------------+   ws://127.0.0.1:<port>   +-----------------------------+
|  Electron renderer (Vue 3)  |  <--------------------->  |  SilverdawBackend (JUCE)    |
|  + Electron main (IPC)      |    text {type,payload}    |  AudioEngine + ProjectState |
+-----------------------------+                           +-----------------------------+
             ^                                                          |
             |         paths to caches and project/output files         |
             +---------------------- on disk <--------------------------+
```

## Boundaries

- **Electron main** — spawns/supervises the backend, normally picks a free loopback
  port in `[8765, 8784]`, mints the AUTH token, owns OS dialogs, menu-action
  routing, `preferences.json`, autosave storage, recents, stem model downloads
  and removal, and disk-read IPC.
  It applies the [app theme](docs/developer-guide.md#preferences) (Dark or
  Light) before creating the window and whenever the user saves a change.
  It also owns the **path allow-list**: a folder becomes readable only when the
  user picks it in a native dialog (or it is restored from prefs main itself
  wrote), which is what confines the library file browser to folders the user
  chose. It stores the folder index and saved analysis separately from projects.
- **Preload** — least-privilege `contextBridge` surface (`window.silverdaw`).
- **Renderer (Vue 3 + Pinia + PixiJS)** — all UI, drag-and-drop, timeline
  rendering and key detection (Web Audio decode, chroma analysis in a Web
  Worker). Mirrors backend state and owns
  only **ephemeral interaction state** (hover, in-flight drag, transient
  selection highlight). Persisted project view state (zoom, scroll, snap grid, selected
  track, open FX panel, timeline range and its Loop Selection flag) is
  backend-authoritative and round-trips via `PROJECT_SET_VIEW` /
  `PROJECT_STATE`; per-track automation lanes persist the same way through
  `TRACK_SET_AUTOMATION_LANE_VIEW`.
- **Backend bridge** — IXWebSocket loopback server; AUTH gate; marshals every
  engine command onto the JUCE message thread. AUTH and the `READY` reply
  stay on the I/O thread.
- **Backend engine** — `AudioEngine` (mixer/bus graph, per-track sources, master
  transport clock, device manager), DSP, stems, mixdown, and `ProjectState`
  (`ValueTree` + `UndoManager`). The engine owns the Loop Selection wrap, so a
  looped range restarts without a bridge round trip. See ADR 0023.

## Threading rules (backend)

- `CRITICAL` — **Audio thread:** no allocation, locks, or exceptions. Reaches
  mutated state via `std::atomic` (master clock, offsets, double-buffered
  envelope/breakpoint lists swapped by an atomic pointer). See ADR 0006. A
  hosted plugin's own `processBlock` is the sole exception — third-party code
  cannot be held to the rule, which ADR 0025 accepts as a bounded risk. It
  relaxes nothing for Silverdaw's own audio code.
- **JUCE message thread:** owns every mutation of `AudioEngine`, `ProjectState`,
  the `ValueTree`, and the source graph. The bridge `callAsync`s onto it.
- **Capture callback thread:** audio recording opens its own input-only
  `juce::AudioIODevice` *outside* the engine's `AudioDeviceManager`, so playback
  is never reconfigured or restarted to record. Its callback obeys the same
  real-time rule as the audio thread, hands audio to a threaded writer, and
  reaches the optional input monitor through a lock-free ring. Latency and clock
  drift between the two devices are corrected offline at finalise, never in real
  time. See ADR 0030.
- **Headphone cue callback:** when the Scratch Editor uses a separate controller
  output, its real-time callback reads only the pre-crossfader scratch from a
  lock-free ring and resamples it to the controller's clock. The main device
  remains the only callback that advances the graph.
- **IXWebSocket I/O threads:** parse JSON, gate AUTH, then `callAsync`.
- **Peaks worker pool:** `juce::ThreadPool` (4) computes/loads peaks off-thread,
  coalesces matching source/resolution jobs, writes the cache, and emits a small
  `WAVEFORM_READY` for every waiter. Live clip copies that already hold complete
  peaks opt out before joining the pool. `WAVEFORM_FAILED` lets the renderer
  fall back to local decoding.
- **Tempo detection** shares the peaks pool with AIFF decoding for the
  renderer. For a Library item, `callAsync` returns the result to the message
  thread. A manual tempo correction made while detection was running takes
  precedence over the result. See ADR 0027 and ADR 0028.

## Data-flow rules

- **Control plane on the socket, bulk data on disk.** The bridge carries
  commands, state, metadata, progress, and `*_READY` notifications. Audio files,
  peak caches, stems, recordings, exports, and project files live on disk.
  The renderer reads peaks via main IPC; export completion reports a file or
  folder path, not rendered audio. See ADR 0003.
- **[Files](docs/developer-guide.md#file-browser-files-tab) is independent of
  the open project.** The renderer queues detection and filters the index.
  Main validates paths and issues one-use IDs for `FILE_ANALYSE`. The engine
  returns `FILE_ANALYSED` without adding a library item. Filters read saved
  summaries; a source import can reuse the key and full beat grid.
  A main-process worker owns personal tags in a separate SQLite database.
  The renderer combines them with embedded genres, not with project state.
  For [cache cleanup](docs/developer-guide.md#clear-application-caches),
  the renderer stops the queue and identifies files to keep. Main waits for
  pending writes, checks autosaves and chooses deletion targets only in its
  own caches and the unsaved workspace.
- **Stem separation** runs in backend workers. The renderer checks which
  models the selection needs and sends local paths, not model or audio bytes.
  Preload and separation share ONNX sessions. The engine validates each WAV
  before announcing it for import. See the
  [stem separation guide](docs/developer-guide.md#stem-separation).
- **Waveform reads share only in-flight work.** Matching renderer requests for
  one peaks path share a pending IPC read, not a persistent file cache.
  Timeline scene ownership separates retained clip pools from transient
  frame resources; owned geometry/buffers are disposed without destroying
  shared textures. Details and measurements:
  `docs/developer-guide.md#rendering-performance` and
  `frontend/performance/README.md`.
- **`ValueTree` is the source of truth.** After AUTH the backend sends one full
  `PROJECT_STATE`; the renderer treats it as canonical (`reset=true` wipes
  optimistic state, connect path merges additively). See ADR 0002.
- **Clips reference audio by `libraryItemId`,** never by path; the backend
  resolves the on-disk file (preferring the decoded-WAV cache) at load time.
  Compressed sources are decoded into that cache once, MP3 via the bundled
  `lame.exe`. See `docs/developer-guide.md#decoding-compressed-sources`.
- **Playback and mixdown share the signal chain.** Track export renders selected
  tracks separately through the offline graph, ignoring mute/solo and omitting
  master processing. Both export modes can use the project's timeline range.
- **MIDI is a profile-driven control plane.** The backend enumerates MIDI
  inputs, opens only recognised deck profiles, decodes raw messages on the JUCE
  message thread, and sends semantic `MIDI_CONTROL` envelopes to the renderer.
  The renderer applies transport, timeline, marker, browse, and selected-track
  mixer actions. Optional controller feedback travels through a matching MIDI
  output. See `docs/midi-controllers.md` and
  `docs/developer-guide.md#midi-controller-architecture`.

## Engine resilience

On cold start, main waits for the backend's listening signal before returning
the port to the renderer. The authenticated `READY` reply lets the start
screen accept a choice while the audio device opens. Project commands wait
for the first `PROJECT_STATE`.

The engine is a separate process, so "the engine went away" is a normal,
recoverable event. Four cooperating mechanisms — a main-process **supervisor**
(respawn on the same port/token, bounded retries), a renderer **PING/PONG
watchdog** (PONG answered on the message thread proves liveness), a renderer
**recovery coordinator** (reloads the open project into the fresh, empty engine,
generation-tagged), and a backend **in-handler guardrail** (per-envelope
try/catch → non-fatal `ENGINE_ERROR`) — plus always-on startup diagnostics.
See ADR 0008 and `docs/developer-guide.md` → Engine resilience and recovery.

## Component map

One line each; open the linked area only when the task touches it.

| Area | Responsibility | Detail |
| --- | --- | --- |
| `backend/src/bridge/` | Loopback server, AUTH, dispatch, payload helpers | `docs/developer-guide.md#bridge-protocol` |
| `backend/src/commands/` | Per-domain bridge command handlers | — |
| `backend/src/midi/` | Generic JSON-profile loader, MIDI decoder, and feedback encoder | `docs/developer-guide.md#midi-controller-architecture` |
| `backend/resources/midi-mappings/` | Source JSON profiles for model aliases and controller bindings | `docs/midi-controllers.md` |
| `backend/src/scratch/` | Scratch source/backing preparation, session routing, recording, realism, evaluation, and sample bake | ADR 0021 |
| `backend/src/recording/` | Standalone input capture device, real-time tap, WAV writer, input monitor, latency calibration, offline finalise and cleanup, session controller | ADR 0030 |
| `backend/src/engine/` | Transport clock, mixer/bus graph, per-track sources | — |
| `backend/src/dsp/` | Per-track/shared DSP (Tone, Compressor, Punch, Saturation, Bit Crusher, Reverb, Delay, Glue Compressor, Safety Limiter, peaks), plus tempo and beat-grid detection | ADR 0028 |
| `backend/src/plugins/` | VST3 catalogue and out-of-process scanning, hosted per-track insert chains, plugin play head, native editor windows | ADR 0025 |
| `backend/src/stems/` | ONNX stem-separation orchestration | ADR 0009 |
| `backend/src/mixdown/` | Offline mixdown and aligned per-track export | — |
| `backend/src/project/` | `ValueTree` state, UndoManager, save/load, peaks cache | ADR 0002 |
| `frontend/src/main/` | Window, menu, IPC, prefs, backend spawn + supervisor | ADR 0008 |
| `frontend/src/preload/` | `contextBridge` surface | — |
| `frontend/src/renderer/src/` | Vue SPA, Pinia stores, PixiJS timeline | — |
| `frontend/src/renderer/src/lib/scratch/` | Scratch dialog orchestration, backing, controls, replay, notation layout/editing, persistence, and save flow | ADR 0021 |
| `frontend/src/renderer/src/lib/recording/` | Record Audio session lifecycle, input options, live waveform, take placement | ADR 0030 |
| `frontend/src/shared/` | `bridge-protocol.ts` facade over the directional message maps and domain schemas in `bridge/` | ADR 0004 |

## Why it is built this way

Isolating the real-time C++ engine in its own process keeps a driver or
audio-engine fault from taking down the UI (and vice versa), lets each side use its natural
stack, and makes crash recovery a first-class feature rather than a catastrophe.
See ADR 0001. The text-only bridge keeps the single-threaded IXWebSocket I/O
loop off the bulk-data path. See ADR 0003.
