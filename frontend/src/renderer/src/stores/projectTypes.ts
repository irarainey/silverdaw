import { MAX_TRACK_GAIN_LINEAR } from '@/lib/audio/db'
import type {
  AutomationParamId,
  AutomationPoint,
  ClipEnvelopePoint,
  ClipWarpMode,
  BeatRepeatDivision,
  DelayNoteValue,
  PluginCatalogueEntry,
  ScratchPattern,
  TransitionRecipe
} from '@shared/bridge-protocol'

export type { AutomationParamId, AutomationPoint }

export interface Clip {
  readonly id: string
  /** Host track id. Mutable — updated with CLIP_MOVE so the backend re-parents the clip. */
  trackId: string
  /** Source library item. Single source of truth for the audio file; clips never
   *  carry a path. filePath/fileName/peaks below are cached copies for rendering. */
  libraryItemId: string
  /** Cached source-file path (== library item filePath); refreshed on relink. */
  filePath: string
  /** Cached backend-loadable path; matches CLIP_ADDED/CLIP_ADD_FAILED acks to the clip. */
  playbackFilePath?: string
  fileName: string
  /** Offset from the timeline origin (ms). Mutable so clips can be dragged. */
  startMs: number
  /** Read offset into the source file (trim window's left edge). 0 = untrimmed. */
  inMs: number
  /** Play length from `inMs` onward (ms). */
  durationMs: number
  /** Backend-reported sample rate. May be 0 for placeholder clips until WAVEFORM_DATA arrives. */
  sampleRate: number
  readonly channelCount: number
  /** Alternating min/max pairs. `peaksPerSecond` is the actual bucket rate used. */
  peaks: Float32Array
  peaksPerSecond?: number
  /** Source file missing on disk; rendered greyed-out and listed in the relink toast. */
  unresolved: boolean
  /** Colour-palette override (0..15); inherits the track's colorIndex when undefined. */
  colorIndex?: number
  /** Display-name override; falls back to the library item title/filename when undefined. */
  name?: string
  /** Warp + pitch-shift settings (see ClipSetWarpPayload). `tempoRatio` undefined =
   *  derive from project.bpm/sourceBpm live; a finite value pins the ratio. */
  warpEnabled?: boolean
  warpMode?: ClipWarpMode
  tempoRatio?: number
  semitones?: number
  cents?: number
  /** Volume-shape breakpoints (post-warp ms, linear gain [0,4], sorted). Empty = unity. */
  envelopePoints?: ClipEnvelopePoint[]
  /** Clip dropped before its BPM was detected; cleared by LIBRARY_ITEM_ANALYSIS or a manual warp edit. */
  pendingAutoWarp?: boolean
  /** Backend-authoritative effective timing (rendered footprint); `durationMs` is source-time. */
  effectiveDurationMs?: number
  effectiveTempoRatio?: number
  effectiveWarpActive?: boolean
  /** Locks move/edge-trim gestures (editor still opens). Per-clip; not shared across library-clip siblings. */
  locked?: boolean
  /** Plays the clip window backwards (non-destructive). Propagated across library-clip siblings. */
  reversed?: boolean
  /** Beat-grid phase for THIS clip alone, in source ms, added to the library item's grid
   *  anchor. Absent = the unshifted source grid, which is how every clip saved before this
   *  existed loads. Deliberately never propagated: a split produces two independent clips,
   *  and correcting where beat one falls in one must not move the markers on the other. */
  beatOffsetMs?: number
  /** Turntable brake (record-stop): when set, the clip decelerates to a stop over a fixed
   *  platter-stop time at its end. Propagated across library-clip siblings. */
  brake?: boolean
  /** Turntable backspin (reverse rewind): when set, the clip rewinds backwards at speed at its
   *  end, like a DJ pulling the vinyl back. Mutually exclusive with `brake`. Propagated across library-clip siblings. */
  backspin?: boolean
  /** Scratch pattern applied non-destructively to this clip. Empty/undefined = no pattern. */
  scratchPatternId?: string
}

export interface Marker {
  readonly id: string
  positionMs: number
}

/**
 * Clip-to-clip crossfade on one track (§12.1). Backend-authoritative via
 * TRANSITION_* messages. `leftClipId` = earlier (fade-out) clip, `rightClipId` = later (fade-in).
 */
export interface Transition {
  readonly id: string
  leftClipId: string
  rightClipId: string
  recipe: TransitionRecipe
}

/** A beat-aligned, per-track captured-loop region. */
export interface BeatRepeatRegion {
  readonly id: string
  startBeat: number
  lengthBeats: number
  division: BeatRepeatDivision
}

/**
 * One VST3 insert on a track. Backend-authoritative: the renderer shows what PROJECT_STATE
 * reports and never edits a slot locally. `unresolved` means the plugin is not installed on
 * this machine, so the slot passes audio through while keeping its saved settings.
 */
export interface TrackPluginSlot {
  readonly slotId: string
  /** Catalogue key of the hosted plugin; matches `PluginCatalogueEntry.identifier`. */
  identifier: string
  name: string
  manufacturer?: string
  format?: string
  bypassed: boolean
  unresolved: boolean
}

export function beatRepeatDivisionBeats(division: BeatRepeatDivision): number {
  switch (division) {
    case '1/4':
      return 1
    case '1/8':
      return 0.5
    case '1/16':
      return 0.25
  }
}

export interface Track {
  readonly id: string
  name: string
  clipIds: string[]
  muted: boolean
  soloed: boolean
  /** Linear gain: 0 = silent, 1 = unity. TrackHeaderPanel maps its 0..1 fader piecewise so unity sits mid-bar. */
  volume: number
  /** Index into `TRACK_PALETTE`. Selects the waveform / clip-block colours. */
  colorIndex: number
  /** Visible track length (ms); grows to fit longer imports. Drives the ruler/scroll extent. */
  lengthMs: number
  /** Row height (CSS px), user-resizable. Falls back to the default when absent. */
  heightPx?: number
  /** Tone EQ: 3-band tilt (dB [-15,+15], 0 = flat). Suppressed-when-default. */
  toneBassDb?: number
  toneMidDb?: number
  toneTrebleDb?: number
  /** Bipolar DJ-style Filter sweep ([-1,+1], 0 = off; <0 High Cut, >0 Low Cut). */
  toneFilter?: number
  /** Send amounts into the shared Reverb/Delay buses (linear [0,1], 0 = no send). */
  reverbSend?: number
  delaySend?: number
  /** Equal-power pan, signed [-1,1] (0 = centre). Suppressed-when-default. */
  pan?: number
  /** Leveler (soft-knee compressor) amount, linear [0,1] (0 = off). Suppressed-when-default. */
  levelerAmount?: number
  /** Stereo-linked transient enhancement amount, linear [0,1] (0 = off). */
  punchAmount?: number
  /** Saturation drive and wet mix, linear [0,1]. Mix defaults to 1 when absent. */
  saturationDrive?: number
  saturationMix?: number
  /** Bit crusher settings. Rate defaults to 1, Bits to 16, and Boost/Mix to 0. */
  bitCrusherRate?: number
  bitCrusherBits?: number
  bitCrusherBoost?: number
  bitCrusherMix?: number
  /** Clip-to-clip crossfades on this track (§12.1); hydrated from PROJECT_STATE. */
  transitions?: Transition[]
  /** Persisted beat-aligned stutter regions for this track. */
  beatRepeats?: BeatRepeatRegion[]
  /** VST3 inserts on this track, in chain order (ADR 0025). */
  plugins?: TrackPluginSlot[]
  /** Per-track effect automation curves, keyed by parameter id. A lane is present
   *  only when it has a drawn curve (>= 2 breakpoints). */
  automation?: Partial<Record<AutomationParamId, AutomationPoint[]>>
}

/** Project-shared Reverb. Scalars linear [0,1]; `mix` 0 = inaudible. */
export interface ProjectReverbState {
  size: number
  decay: number
  tone: number
  mix: number
}

/** Project-shared tempo-locked Delay. `noteValue` is a beat division; others linear [0,1]; `mix` 0 = inaudible. */
export interface ProjectDelayState {
  noteValue: DelayNoteValue
  feedback: number
  tone: number
  mix: number
}

/** Default visible length of a new empty track — 5 minutes. Adding a clip that
 *  runs longer extends the track (and hence the project duration) to fit it via
 *  the clip-end clamp in the placement/load paths. */
export const DEFAULT_TRACK_LENGTH_MS = 5 * 60 * 1000

/**
 * Length a newly created track adopts. Project length is mirrored onto every
 * track (`setProjectLengthMs`), so an added track must match the tracks already
 * there — otherwise adding one to a trimmed project (Add Track, stem separation,
 * channel split) stretches the project back out to the 5-minute default.
 * Falls back to that default only when there is no track to copy.
 */
export function newTrackLengthMs(tracks: readonly Track[]): number {
  let longest = 0
  for (const track of tracks) {
    if (track.lengthMs > longest) longest = track.lengthMs
  }
  return longest > 0 ? longest : DEFAULT_TRACK_LENGTH_MS
}

/**
 * Upper bound on a track's linear volume — the linear equivalent of MAX_TRACK_DB
 * (+6 dB ≈ 1.9953). TrackHeaderPanel's taper puts unity near the top of fader
 * travel. Saved projects clamp incoming `gain` to this domain; older files load identically.
 */
export const MAX_TRACK_VOLUME = MAX_TRACK_GAIN_LINEAR

/**
 * Fixed 16-entry palette presented in the track-header colour picker. Each
 * entry bundles three shades of one hue (fill = clip body, border = outline,
 * wave = waveform peaks). Values are 0x-prefixed because PixiJS Graphics
 * consumes that form; hues roughly follow the Tailwind palette.
 */
export interface TrackPaletteEntry {
  readonly id: string
  readonly cssHex: string
  readonly fill: number
  readonly border: number
  readonly wave: number
}
export const TRACK_PALETTE: readonly TrackPaletteEntry[] = [
  { id: 'blue', cssHex: '#3b82f6', fill: 0x1e3a8a, border: 0x3b82f6, wave: 0x93c5fd },
  { id: 'red', cssHex: '#ef4444', fill: 0x7f1d1d, border: 0xef4444, wave: 0xfca5a5 },
  { id: 'orange', cssHex: '#f97316', fill: 0x7c2d12, border: 0xf97316, wave: 0xfdba74 },
  { id: 'amber', cssHex: '#f59e0b', fill: 0x78350f, border: 0xf59e0b, wave: 0xfcd34d },
  { id: 'yellow', cssHex: '#eab308', fill: 0x713f12, border: 0xeab308, wave: 0xfde047 },
  { id: 'lime', cssHex: '#84cc16', fill: 0x365314, border: 0x84cc16, wave: 0xbef264 },
  { id: 'emerald', cssHex: '#10b981', fill: 0x064e3b, border: 0x10b981, wave: 0x6ee7b7 },
  { id: 'teal', cssHex: '#14b8a6', fill: 0x134e4a, border: 0x14b8a6, wave: 0x5eead4 },
  { id: 'cyan', cssHex: '#06b6d4', fill: 0x164e63, border: 0x06b6d4, wave: 0x67e8f9 },
  { id: 'sky', cssHex: '#0ea5e9', fill: 0x0c4a6e, border: 0x0ea5e9, wave: 0x7dd3fc },
  { id: 'indigo', cssHex: '#6366f1', fill: 0x312e81, border: 0x6366f1, wave: 0xa5b4fc },
  { id: 'violet', cssHex: '#8b5cf6', fill: 0x4c1d95, border: 0x8b5cf6, wave: 0xc4b5fd },
  { id: 'fuchsia', cssHex: '#d946ef', fill: 0x701a75, border: 0xd946ef, wave: 0xf0abfc },
  { id: 'pink', cssHex: '#ec4899', fill: 0x831843, border: 0xec4899, wave: 0xf9a8d4 },
  { id: 'rose', cssHex: '#f43f5e', fill: 0x881337, border: 0xf43f5e, wave: 0xfda4af },
  { id: 'zinc', cssHex: '#a1a1aa', fill: 0x3f3f46, border: 0xa1a1aa, wave: 0xd4d4d8 }
] as const

/**
 * True when a track produces no sound: either it is muted outright, or some other
 * track is soloed and this one is not. Both are the same fact to a listener, so
 * anything that reflects audibility — the track header's dimming, the Scratch
 * Editor's backing choices, the faded clips on the timeline — must ask the same
 * question, or the timeline can show a clip as playing while the header says the
 * track is silent.
 */
export function isTrackSilenced(
  track: Pick<Track, 'muted' | 'soloed'>,
  anySoloed: boolean
): boolean {
  return track.muted || (anySoloed && !track.soloed)
}

/** Timeline canvas background (zinc-950); silenced clips are mixed toward it. */
const TIMELINE_BG = { r: 0x09, g: 0x09, b: 0x0b } as const
/**
 * How far a silenced clip's colours fall back toward the canvas. Tuned by eye:
 * enough that a silent track drops behind the ones still playing at a glance,
 * but short of the point where the clip body stops separating from the canvas
 * and the arrangement looks like it has a hole in it.
 */
const SILENCED_MIX = 0.5
/**
 * How far a SELECTED clip's colours fall back toward the canvas — 75% of full
 * strength — on ANY track, silenced or not. Selection is its own dimming
 * level, sitting between a clip at full strength and its silenced neighbours
 * (SILENCED_MIX); it never combines with them into a special state.
 * Tuned by eye alongside `SILENCED_MIX`.
 */
const SELECTED_MIX = 0.25

function towardBackground(colour: number, amount: number): number {
  const r = Math.round(((colour >> 16) & 0xff) * (1 - amount) + TIMELINE_BG.r * amount)
  const g = Math.round(((colour >> 8) & 0xff) * (1 - amount) + TIMELINE_BG.g * amount)
  const b = Math.round((colour & 0xff) * (1 - amount) + TIMELINE_BG.b * amount)
  return (r << 16) | (g << 8) | b
}

/**
 * `TRACK_PALETTE` blended toward the timeline background, for clips on a track
 * that cannot be heard. Sinking the colours rather than lowering the display
 * object's alpha keeps the clip opaque, so it still occludes the grid behind it
 * and reads as a solid object that is simply not playing — and it costs nothing
 * per frame, since the whole table is computed once at module load.
 *
 * Only the three painted colours are darkened. The clip name stays white on the
 * (darkened) header strip and the lock / warp / reverse badges keep their own
 * colours: a muted clip still has to be readable, and losing the badges would
 * hide state the user needs while arranging.
 */
export const SILENCED_TRACK_PALETTE: readonly TrackPaletteEntry[] = TRACK_PALETTE.map(
  (entry) => ({
    ...entry,
    fill: towardBackground(entry.fill, SILENCED_MIX),
    border: towardBackground(entry.border, SILENCED_MIX),
    wave: towardBackground(entry.wave, SILENCED_MIX)
  })
)

/**
 * The selected tier: `SELECTED_MIX` toward the canvas, for a clip the user
 * has picked — on a regular track or a silenced one alike. Dimming the
 * selection slightly is what makes the timeline's three brightness levels
 * read as ordered steps: full strength, selected at 75%, silenced at 50%.
 */
export const SELECTED_TRACK_PALETTE: readonly TrackPaletteEntry[] = TRACK_PALETTE.map(
  (entry) => ({
    ...entry,
    fill: towardBackground(entry.fill, SELECTED_MIX),
    border: towardBackground(entry.wave, 0), // use undimmed wave colour for the highlighted border
    wave: towardBackground(entry.wave, SELECTED_MIX)
  })
)

/** Snapshot of a clip's reproducible state, used by Cut / Copy / Paste. */
export interface ClipboardEntry {
  sourceTrackId: string
  /** Source clip's `startMs`; paste lands at the playhead. */
  sourceStartMs: number
  /** Source clip's `durationMs`. */
  sourceDurationMs: number
  libraryItemId: string
  filePath: string
  inMs: number
  durationMs: number
  colorIndex?: number
  name?: string
  /** Warp settings carried across copy/paste to preserve tempo/pitch. */
  warpEnabled?: boolean
  warpMode?: ClipWarpMode
  tempoRatio?: number
  semitones?: number
  cents?: number
  /** Copied clip was still waiting on its source BPM; the paste must keep waiting too. */
  pendingAutoWarp?: boolean
  /** Clip-local beat-grid phase in source ms; carried so a pasted copy keeps its alignment. */
  beatOffsetMs?: number
  effectiveDurationMs?: number
  effectiveTempoRatio?: number
  effectiveWarpActive?: boolean
}

/** One clip in a multi-clip clipboard, carrying its offset from the group anchor (the copied
 *  selection's top-most track and earliest start) so the whole group can be re-anchored at the
 *  paste target. Both offsets are ≥ 0. */
export interface ClipboardGroupItem extends ClipboardEntry {
  /** `startMs` offset from the group anchor's earliest start. */
  relStartMs: number
  /** Track-index offset from the group anchor's top-most track. */
  relTrackIndex: number
}

/** Cut/copy buffer for a multi-clip selection. Renderer-only; cleared on load/new. */
export interface ClipboardGroup {
  items: ClipboardGroupItem[]
}

/** Default name shown in the title bar before a project is named or loaded. */
export const DEFAULT_PROJECT_NAME = 'Untitled'

/** Reactive store state shape for the project store. */
export interface ProjectState {
  tracks: Track[]
  clips: Record<string, Clip>
  markers: Marker[]
  /** Bumped by clip and row mutations that require a timeline scene rebuild. */
  timelineRevision: number

  // ─── Project file identity ───────────────────────────────────────────────
  /** Absolute path of the loaded `.silverdaw` file; null until first saved. */
  currentFilePath: string | null
  /** User-facing project name. `Untitled` for an unsaved project. */
  projectName: string
  /** Mutated since last load/save/new. Driven by PROJECT_DIRTY; reset on every PROJECT_STATE apply. */
  isDirty: boolean
  /** Stable id bucketing autosave artefacts. Derived from the file path (saved) or a
   *  UUID (untitled); refreshed on PROJECT_STATE reset=true. Null until first snapshot. */
  projectId: string | null
  /** Project id from the recovery manifest while an untitled recovery load is in flight. */
  pendingRecoveredProjectId: string | null
  /** `projectId` before the last Load/New/Save As; lets autosave delete the old bucket safely. */
  previousProjectId: string | null
  /** Engine recovery in flight: suppresses autosave writes and bucket-cleanup so the
   *  reconnect snapshot can't delete the autosave we're restoring from. */
  recoveryInFlight: boolean
  /** Persisted horizontal zoom (px/sec). Null = no preference yet (keep renderer default). */
  viewPxPerSecond: number | null
  /** Persisted horizontal scroll (px); same null semantics as `viewPxPerSecond`. */
  viewScrollX: number | null

  /** Bottom panel shows Track FX (vs Library). Persisted as non-dirty view state. */
  fxPanelOpen: boolean

  /** Which FX rack the bottom panel shows: per-track, project-wide, or VST3 plugins. UI-only (not persisted). */
  fxTab: 'track' | 'project' | 'plugins'

  /** Scanned VST3 plugins, newest scan wins. Backend-owned; UI-only mirror. */
  pluginCatalogue: PluginCatalogueEntry[]
  /** True while a scan is running, so the Plugins panel can disable its rescan button. */
  pluginScanning: boolean
  /** Human-readable progress of the running scan, or null when idle. */
  pluginScanStatus: string | null

  /** Selected clip id (UI-only). The primary/anchor of the selection: the Cut/Copy target and
   *  the anchor for Shift-click range selection. Always a member of `selectedClipIds` when set. */
  selectedClipId: string | null

  /** Full multi-selection of clip ids (UI-only, not persisted). Contains `selectedClipId` when
   *  non-empty. Drives the selection outline and multi-clip operations. */
  selectedClipIds: Set<string>

  /** Selected track id — paste target and Track FX target. Persisted as non-dirty view state. */
  selectedTrackId: string | null

  /** Cut/copy buffer for `pasteClipAtPlayhead`. Renderer-only; cleared on load/new. */
  clipboardClip: ClipboardEntry | null

  /** Cut/copy buffer for a multi-clip selection (`pasteClipsAtPlayhead`). Mutually exclusive with
   *  `clipboardClip` — whichever was last copied wins. Renderer-only; cleared on load/new. */
  clipboardClips: ClipboardGroup | null

  /** Source clip id -> last duplicated clip id for repeated duplicate commands. */
  duplicateTailBySource: Record<string, string>

  /** Backend UndoManager availability; drives the Edit > Undo/Redo menu. From EDIT_UNDO_STATE. */
  canUndo: boolean
  canRedo: boolean
  /** Next undo/redo transaction label; null when the matching `can…` flag is false. */
  undoLabel: string | null
  redoLabel: string | null
  /** True between sending EDIT_UNDO/EDIT_REDO and applying the resulting snapshot. Drives the busy cursor. */
  undoRedoPending: boolean

  /** Per-project preferred output device. Null = no override. On load, bridgeService
   *  switches to it if available, else warns and keeps the user-scope device. */
  audioOutputTypeName: string | null
  audioOutputDeviceName: string | null

  /** Target sample rate (Hz) driving the playback-cache rebuild. Null = adopt user default. 44100/48000 only. */
  targetSampleRate: number | null
  /** Opaque renderer-owned JSON of last-used export-dialog settings; backend round-trips it verbatim. Null = defaults. */
  exportSettingsJson: string | null
  /** Master output volume (0..1 linear), applied to live mix and exports. Persisted. */
  masterVolume: number
  /** Fixed-ceiling final-output protection. */
  safetyLimiterEnabled: boolean
  /** One-control project-bus compressor amount. Zero is an exact bypass. */
  mixGlueAmount: number
  /** First bar number shown on the ruler: 1 (default) labels the first bar "1"; 0 or lower
   *  adds lead-in bars before bar one. Persisted with the project. */
  barCounterStart: number
  /** Displayed bar number a mixdown begins from (independent of barCounterStart). 1 (default)
   *  is the first bar. Persisted with the project. */
  mixdownStartBar: number
  /** Monitoring metronome click toggle. Default off. Persisted silently with the project
   *  (no undo, no dirty); a backend-audio-only feature, so the renderer just mirrors + sends it. */
  metronomeEnabled: boolean
  /** Clip Editor metronome toggle. Independent of the main metronome; same silent per-project
   *  persistence. Applied to the preview voice when the Clip Editor is auditioning a clip. */
  clipEditorMetronomeEnabled: boolean
  /** Project-shared Reverb; persisted. Defaults all-zero (inaudible). */
  projectReverb: ProjectReverbState
  /** Project-shared tempo-locked Delay. Defaults 1/8-note, zero feedback/tone/mix (inaudible). */
  projectDelay: ProjectDelayState
  /** Saved scratch patterns; backend-authoritative. Empty for projects without any saved patterns. */
  savedScratchPatterns: ScratchPattern[]
}
