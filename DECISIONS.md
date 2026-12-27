# Decision Index — Silverdaw

Each architecture decision record (ADR) explains the choice and the
alternatives considered. Add a row here when you write a new record.
Later records and amendments can supersede earlier implementation details.

For current behaviour, see [Project Context](CONTEXT.md) and the
[developer guide](docs/developer-guide.md). For dependency versions, check
the manifests. For measurements, see the [performance benchmarks](frontend/performance/README.md).

| Record | Importance | Decision |
| --- | --- | --- |
| [D-0001](docs/adr/0001-two-process-split.md) | `CRITICAL` | Two-process split: Electron UI + headless JUCE engine |
| [D-0002](docs/adr/0002-valuetree-source-of-truth.md) | `CRITICAL` | Backend `ValueTree` is the single source of truth for project state |
| [D-0003](docs/adr/0003-text-only-bridge.md) | `CRITICAL` | Text-only bridge; bulk data via disk |
| [D-0004](docs/adr/0004-zod-wire-protocol-sot.md) | `CRITICAL` | zod schema is the single source of truth for the wire protocol |
| [D-0005](docs/adr/0005-dynamic-port-auth.md) | `CRITICAL` | Dynamic loopback port + per-session AUTH token |
| [D-0006](docs/adr/0006-realtime-audio-thread.md) | `CRITICAL` | Real-time audio thread: lock-free, no allocation |
| [D-0007](docs/adr/0007-non-destructive-editing.md) | `CRITICAL` | Non-destructive editing (settings on clips, never mutate source) |
| [D-0008](docs/adr/0008-engine-resilience.md) | `IMPORTANT` | Out-of-process engine resilience and recovery |
| [D-0009](docs/adr/0009-stem-separation-onnx.md) | `IMPORTANT` | Stem separation via ONNX Runtime (RoFormer + htdemucs backup) |
| [D-0010](docs/adr/0010-licence-agpl.md) | `IMPORTANT` | Licence: AGPL-3.0-or-later |
| [D-0011](docs/adr/0011-product-ethos-simplicity.md) | `IMPORTANT` | Product ethos: radical beginner-first simplicity |
| [D-0012](docs/adr/0012-ui-ux-design-system.md) | `IMPORTANT` | One UI design system for Dark and Light themes |
| [D-0013](docs/adr/0013-frontend-stack.md) | `IMPORTANT` | Frontend stack: Vue 3 + Pinia + PixiJS + Tailwind |
| [D-0014](docs/adr/0014-testing-strategy.md) | `IMPORTANT` | Testing strategy (custom backend harness + Vitest + Playwright e2e) |
| [D-0015](docs/adr/0015-project-file-format.md) | `IMPORTANT` | Project file format: versioned JSON |
| [D-0016](docs/adr/0016-maintainability-file-size.md) | `CRITICAL` | Maintainability & file-size policy |
| [D-0017](docs/adr/0017-performance-priorities.md) | `IMPORTANT` | Performance priorities: audio playback is first-class |
| [D-0018](docs/adr/0018-autosave-crash-recovery.md) | `IMPORTANT` | Autosave-backed crash recovery |
| [D-0019](docs/adr/0019-backward-compatibility-released-product.md) | `CRITICAL` | Backward compatibility for a released product (versioned, read-old/write-latest) |
| [D-0020](docs/adr/0020-exclude-inaudible-tracks-from-rendering.md) | `IMPORTANT` | Exclude inaudible tracks from playback and effects processing |
| [D-0021](docs/adr/0021-scratch-editor-action-patterns.md) | `IMPORTANT` | Record scratches as editable actions and render them to Library samples |
| [D-0022](docs/adr/0022-canonical-effects-routing.md) | `IMPORTANT` | Canonical Track FX, shared-return, master-FX, and mixdown routing |
| [D-0023](docs/adr/0023-engine-owned-timeline-loop.md) | `IMPORTANT` | Engine owns every loop wrap — timeline and Clip Editor preview (immediate, unfaded, uncompensated restart) |
| [D-0024](docs/adr/0024-single-source-bpm-resolver.md) | `CRITICAL` | One original BPM and one warp target per clip, with one resolver per process and identical rules |
| [D-0025](docs/adr/0025-vst3-plugin-hosting.md) | `CRITICAL` | Scan VST3 effects separately and host track inserts in the engine, with a real-time exception only for plugin `processBlock` |
| [D-0026](docs/adr/0026-plugin-delay-compensation.md) | `IMPORTANT` | Compensate for plugin latency by delaying tracks to a common, bounded latency |
| [D-0027](docs/adr/0027-tempo-correction-never-moves-anchors.md) | `IMPORTANT` | Correct source BPM without changing project tempo or moving timeline anchors |
| [D-0028](docs/adr/0028-tempo-detection-conditioning-and-arbiter.md) | `IMPORTANT` | Emphasise percussion, cross-check disputed tempos and align the beat grid to the start of each sound |
| [D-0029](docs/adr/0029-lame-as-the-mp3-decoder.md) | `IMPORTANT` | Decode MP3 with bundled LAME, fall back to JUCE and share the cache with preview |
| [D-0030](docs/adr/0030-audio-recording-capture-model.md) | `IMPORTANT` | Record through a separate input device, correct timing offline and save takes as Library samples |
| [D-0031](docs/adr/0031-pitch-shift-quality.md) | `IMPORTANT` | Choose Rubber Band settings from the pitch shift and update them when pitch changes during playback |
