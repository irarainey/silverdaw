# Project Context — Silverdaw

_Last reviewed: 2026-12-27 · Owner: @irarainey_

The small, always-on source of truth. Read this first. It is mostly an index —
inline only what is `CRITICAL`; open the linked documents only when a task
touches them.

## What this is

An open-source **Windows desktop DAW** for bedroom DJs, producers, and mixers
making remixes, mashups, and sample-based music. A studio **creation** tool, not
a live-performance instrument. Two processes: an Electron 45 + Vue 3 UI and a
headless JUCE 8 C++ audio engine, linked by a per-session-authenticated loopback
WebSocket.

## Current state

Silverdaw is **publicly released** through the Microsoft Store and direct
[downloads](INSTALL.md). **[2.0.0](docs/development-plan.md#release-acceptance-200)
is in development**, not yet released. See the [changelog](CHANGELOG.md) for
changes by version and the [developer guide](docs/developer-guide.md) for
current behaviour.

The [performance review](frontend/performance/README.md) is closed. Further
optimisation needs a concrete regression, not speculative profiling.

## Goals and non-goals

- **Goal:** radical, beginner-friendly simplicity — sensible defaults, no modal
  dialogs for common actions, drag-and-drop everywhere, immediate feedback.
- **Goal:** fast import-to-arrangement for remixes, mashups, and sample-based
  music, with stem separation and harmonic matching.
- **Non-goal:** notation and live DJ performance (explicitly deprioritised).
- **Non-goal (permanent):** any non-Windows platform or a hosted/web version.
  Silverdaw is, and will remain, a **Windows x64 desktop application only** — do
  not add macOS/Linux abstractions or a server/hosted mode.

## Constraints

- `CRITICAL` — **Audio thread is real-time.** No allocation, locking, throwing,
  or blocking I/O in the audio callback. Publish to it lock-free. See ADR 0006.
  The **one** exception is a hosted VST3 plugin's own `processBlock`, which
  Silverdaw cannot police — ADR 0025 accepts that as a bounded risk. It licenses
  nothing in Silverdaw's own audio code, which stays strictly bound by ADR 0006.
- `CRITICAL` — **Backend `ValueTree` is the single source of truth** for project
  state; the renderer mirrors it. See ADR 0002.
- `CRITICAL` — **A clip has one original BPM and one warp target.** The renderer
  resolves it only via `libraryItemSourceBpm`, the engine only via
  `ProjectState::getLibraryItemBpm`, and the two share the same rules — including
  that a recorded musical length (`musicalBeats`) outranks any detected tempo, so
  a clip cut to a number of bars stays that number of bars. Never read
  `item.bpm` directly to draw, grid, warp or stretch. Beat *phase* is the
  exception and belongs to the clip (`CLIP.beatOffsetMs`), resolved through
  `resolveClipBeatGrid`. See ADR 0024.
- `CRITICAL` — **Non-destructive editing.** Tempo, pitch, trim, fades, reverse,
  and volume shape are clip settings — never mutate the user's source files.
  See ADR 0007.
- `CRITICAL` — **Backward compatibility is binding — the app is publicly
  released (Microsoft Store, auto-updating).** Persisted **project files** and
  **preferences** are versioned and read-old/write-latest; new fields are
  additive with safe defaults; never remove/repurpose a persisted key or make an
  older project or prefs file fail to open. Bump a version only on a semantic
  change and migrate it explicitly; code around changed features must degrade
  gracefully for older state. This applies to state produced by a released
  build; unreleased features may evolve until release, when their persisted
  semantics become binding. See ADR 0019 (and ADR 0015).
- `CRITICAL` — **Bridge is text-only `{ type, payload }`.** Bulk data (peaks,
  stems, mixdowns) goes via disk + a small `*_READY` envelope, never the socket.
  See ADR 0003.
- `CRITICAL` — **`bridge-protocol.ts` zod schema is the wire-protocol source of
  truth.** Add the message there first; never hand-write a parallel type. ADR 0004.
- `CRITICAL` — **Dynamic loopback port + per-session AUTH.** Never hardcode a
  port; the backend refuses to start without `--port` (exit 2); the first
  envelope on every socket is `AUTH { token }`. See ADR 0005.
- `IMPORTANT` — **Electron hardening:** context isolation on, `nodeIntegration`
  off, sandboxed renderer, restrictive CSP, validated IPC, least-privilege
  preload, `setWindowOpenHandler` deny; validate/clamp imported file paths.
- `IMPORTANT` — **Licence is AGPL-3.0-or-later.** New third-party code must be
  licence-compatible. See ADR 0010.
- `IMPORTANT` — **Beginner-first simplicity is the product tie-breaker;** the
  renderer uses one design system with dark (default) and light themes. See ADR 0011,
  ADR 0012 (detailed tokens in `.github/instructions/ui-ux-styling.instructions.md`).
- `IMPORTANT` — **Audio playback performance is always first-class.** JUCE-level
  optimisation on the audio path is expected, balanced against maintainable code.
  See ADR 0017, `docs/developer-guide.md#rendering-performance`, and the measured
  evidence in `frontend/performance/README.md`.
- `IMPORTANT` — **Inaudible tracks perform no per-track audio work.** Muted,
  solo-excluded, and fully attenuated tracks skip clip reads, warp, pitch,
  effects, sends, and metering while remaining live-editable. See ADR 0020.
- `REFERENCE` — No references or comparisons to any other DAW product in any
  document. Naming streaming/sharing services as feature targets is fine.

## Glossary

- **Bridge** — the loopback WebSocket carrying the `{ type, payload }` control
  plane between renderer and backend.
- **Library item** — a source audio entry; clips reference audio by
  `libraryItemId`, never by path.
- **Warp** — non-destructive per-clip time-stretch/pitch mapping (Rubber Band).
- **Peaks** — waveform min/max summary, disk-cached, delivered via `*_READY`.
- **Mixdown** — offline render through the same canonical chain as playback.

## Maintainability

A first-class, **blocking-class** gate — not a style nit. One coherent unit of
thought per file; no duplication (logic, dispatch branches, payload shapes, magic
constants); one reason to change per module; names carry intent; comment the
*why*, not the *what*. The full policy — domain separation, the authoring-time
"Before you add code" gate, per-file-type ceilings, the ~800-line hard trigger,
and the real-time-path exception — is ADR 0016
(`docs/adr/0016-maintainability-file-size.md`); the path-specific files under
`.github/instructions/` carry only their language's ceiling.

## Testing & coverage

Match the existing harness — **never introduce a new test framework**. This binds
within a tier: no second unit framework beside Vitest, no second backend harness
beside `SilverdawBackendTests`. The backend uses a custom `SilverdawBackendTests`
harness wired into **CTest** (no Catch2/GoogleTest); the frontend uses **Vitest**
in a `node` environment (Vue Test Utils is not installed, so component behaviour
belongs to the e2e tier, not to a unit spec); **Playwright**
(`frontend/e2e/`, `pnpm test:e2e`) drives the
built app against a real backend for end-to-end journeys. The e2e tier
supplements the other two and replaces neither — keep it few, wide, and asserted
on the DOM, the filesystem, and saved project files, never on canvas pixels.

Rationale: ADR 0014. Commands and coverage tooling:
`docs/developer-guide.md#quality-gates`.

## Versioning & builds

- `CRITICAL` — **All native (C++) builds and `ctest` need the MSVC Developer
  environment.** Never run `cmake` / `ninja` / `ctest` from a bare shell
  (standard headers like `<algorithm>` fail to resolve). Wrap the command in
  `scripts/Invoke-DevShell.ps1 "<command>"`, which enters the latest VS x64 dev
  shell first (the same wrapper `.vscode/tasks.json` uses).
- **Two version numbers — bump both together on every release:**
  `backend/CMakeLists.txt` `project(... VERSION x.y.z)` is the backend source of
  truth (CMake generates `Version.h`; no source file hardcodes the number), and
  `frontend/package.json` `"version"` is the Electron app version. Setup,
  packaging, and release detail: `docs/developer-guide.md`.

## Diagnosing a reported problem

Always-on startup and crash diagnostics live in
`%USERPROFILE%\Silverdaw\Diagnostics\`. For detailed logs, enable **Preferences
▸ Developer ▸ Write diagnostic logs** and restart. Opted-in sessions write
`main.log`, `renderer.log`, and `backend.log` to a timestamped folder under
the configured log directory (default: `%USERPROFILE%\Silverdaw\Logs\`).
Detail:
`docs/developer-guide.md#startup-diagnostics-always-on`.

## Load on demand

_Read these only when the task touches them — not by default._

- Structure, boundaries, threading, data flow → `ARCHITECTURE.md`
- Significant decisions (the *why*, and what was rejected) → `DECISIONS.md`
- Per-language rules the AI must respect → `.github/copilot-instructions.md`
  and `.github/instructions/`
- Feature detail, roadmap, protocol catalogue → `docs/developer-guide.md`,
  `docs/development-plan.md`
