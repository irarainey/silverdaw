// Cross-process IPC/contextBridge shapes shared by main, preload and renderer.

import type { StemGpuPace, StemGpuPreference } from './bridge/stemProviders'
import type { FileColumnWidths } from './fileBrowserColumns'
import type { StemQuality, VocalEnhanceStrength, DrumEnhanceStrength, BassEnhanceStrength, OtherEnhanceStrength } from './bridge/outbound'

export type DiagnosticLogsResult =
  | { ok: true; path: string; zipped: boolean; warning?: string }
  | { ok: false; error: string }

export interface CacheCleanupResult {
  removed: number
  workspace: 'checked' | 'history' | 'protected'
}

export interface OpenedAudioFile {
  filePath: string
  fileName: string
  data: ArrayBuffer
}

/** A Recent Projects MRU entry: the `.silverdaw` file path plus the project's
 *  display name (the project's internal name at its last save), so a renamed
 *  project shows its current name even though the file path is unchanged. */
export interface RecentProject {
  path: string
  name: string
}

/** A saved project available to the cross-project asset importer. */
export interface ProjectImportSource {
  path: string
  name: string
}

export type MediaGeometryOrigin = 'recording' | 'output'

/** Normalised audio tag metadata; all fields are optional because tags vary by container. */
export interface AudioMetadata {
  title?: string
  artist?: string
  albumArtist?: string
  album?: string
  year?: number
  genre?: string[]
  trackNumber?: number
  trackTotal?: number
  discNumber?: number
  discTotal?: number
  bpm?: number
  key?: string
  composer?: string
  isrc?: string
  label?: string
  copyright?: string
  comment?: string
  codec?: string
  container?: string
  bitrate?: number
  /** Original media-store recording length for attribution, not the item's playback length. */
  recordingDurationMs?: number
  /** Which file supplied durationMs/sampleRate/channelCount; absent in legacy media records. */
  geometryOrigin?: MediaGeometryOrigin
  durationMs?: number
  sampleRate?: number
  channelCount?: number
  lossless?: boolean
  tagTypes?: string[]
  /** Embedded cover art stays binary to avoid base64 bloat in persisted/reactive state. */
  coverArt?: {
    data: ArrayBuffer
    mimeType: string
  }
}

export type AppTheme = 'dark' | 'light'
export const DEFAULT_THEME: AppTheme = 'dark'
export const LIGHT_THEME_ARGUMENT = '--silverdaw-theme=light'

// User-visible UI state persisted across runs; main owns window bounds separately.
export interface UiPreferences {
  theme: AppTheme
  trackHeaderWidth: number
  libraryPanelHeight: number

  followPlayback: boolean

  showLibraryTileImages: boolean

  /** Auto-warp library drops to project BPM when source BPM is usable. */
  matchProjectTempoOnDrop: boolean

  /** Adopt the first dropped clip's detected tempo as the project BPM on a new project. */
  seedProjectTempoFromFirstClip: boolean

  /** After tempo analysis completes, nudge the clip so its detected beats align to
   *  the project beat grid (skips clips with no beat grid, e.g. simple samples). */
  alignClipsToGridOnAnalysis: boolean

  /** Delete a removed library item's generated project files (stems/samples WAVs
   *  and orphaned cover/tag media) instead of only unlinking it. */
  cleanupProjectFiles: boolean

  /** Default `targetSampleRate` for new projects; only 44 100 and 48 000 are supported. */
  defaultProjectSampleRate: number

  skipButtonTarget: SkipButtonTarget

  waveformDisplayMode: WaveformDisplayMode

  libraryPanelCollapsed: boolean

  /** Ruler shows a clock time scale instead of bar numbers (View > Time Ruler). */
  rulerShowsTime: boolean

  /** Absolute folders the user added to the library file browser, in display order. */
  fileBrowserFolders: string[]
  fileBrowserColumnWidths: FileColumnWidths
}

/** One row in the library file browser: a subfolder, or an importable audio file. */
export interface FileBrowserEntry {
  /** Absolute path; also the row's stable identity. */
  path: string
  /** Base name as shown in the tree. */
  name: string
  kind: 'directory' | 'file'
}

/**
 * The searchable tags held for one indexed file. Cover art is deliberately
 * absent: it is large binary data that would bloat the on-disk index for
 * something only the handful of rows actually on screen ever display.
 */
export interface FileBrowserFileTags {
  /** File version when the embedded genres were read. */
  genreStamp?: string
  /** Absent until read; an empty array means the file has no genres. */
  genres?: string[]
  title?: string
  artist?: string
  album?: string
  durationMs?: number
}

/**
 * Everything the browser knows about one added root, gathered by a single crawl
 * and reused from then on. Rendering, expanding and filtering all read this, so
 * browsing a folder costs no disk access after the root has been indexed.
 */
export interface FileBrowserFolderIndex {
  /** The added root this index covers. */
  root: string
  /** Listing for the root and every folder beneath it, keyed by folder path. */
  folders: Record<string, FileBrowserEntry[]>
  /** Tags for every audio file beneath the root, keyed by file path. */
  tags: Record<string, FileBrowserFileTags>
  /** When the crawl ran, so a stale cache can be reported and refreshed. */
  indexedAt: number
  /**
   * True when the root itself could not be read — a disconnected drive, a
   * network share that is down, or a folder deleted since it was added. Without
   * it an unreachable root is indistinguishable from an empty one, and the empty
   * listing would be cached as though it were the truth.
   */
  unavailable?: boolean
  /** Unreadable subfolders; a partial listing cannot establish deletion. */
  skippedFolders?: string[]
}

/**
 * A slice of a crawl in progress, sent to the renderer as folders are listed and
 * files are tagged. Indexing a large library takes seconds, so the tree fills in
 * as the results arrive rather than staying empty until the whole root is done.
 *
 * Each message carries only what has completed since the last one, so applying
 * them in order rebuilds the same index the crawl finally returns.
 */
export interface FileBrowserIndexProgress {
  /** The added root being crawled. */
  root: string
  /** Folder listings completed since the previous message. */
  folders: Record<string, FileBrowserEntry[]>
  /** File tags read since the previous message. */
  tags: Record<string, FileBrowserFileTags>
  /** Audio files found under the root so far. */
  fileCount: number
  /** Files whose tags have been read so far, so progress can be shown as a ratio. */
  taggedCount: number
  /** True once the whole root has been listed, so only tag reads remain. */
  listed: boolean
}

export type WaveformDisplayMode = 'summary' | 'stereo'
export type SkipButtonTarget = 'timelineEnds' | 'markers'

// Developer diagnostics are sampled at startup when logging, backend env, and DevTools are wired.
export interface DebugPreferences {
  loggingEnabled: boolean
  devToolsEnabled: boolean
  logDirectory: string
}

export interface MidiDeckSelection {
  deck1Enabled: boolean
  deck2Enabled: boolean
}

// ─── Recording latency calibration (ADR 0030, Amendment 17) ───────────────────

/** A measured output-to-input round trip for one input+output device pair. Shared because
 *  the record dialog reads it, main persists it, and the bridge pushes it to the backend. */
export interface LatencyCalibrationDto {
  roundTripMs: number
  /** True when typed rather than measured — headphones cannot be measured acoustically. */
  manual: boolean
  sampleRate: number
  /** ISO timestamp, so the dialog can say how old the measurement is. */
  measuredAt: string
}

export type MidiCrossfaderDirection = import('./bridge/scratch').MidiScratchSettingsSetPayload['crossfaderDirection']
export const MIDI_SCRATCH_TRAVEL_MIN = 50
export const MIDI_SCRATCH_TRAVEL_MAX = 100

/** Which deck a device auto-selects at startup when it has no saved cue selection. */
export type MidiDefaultDeck = 'none' | 'deck1' | 'deck2'

export interface MidiDevicePreferences {
  scrubAudioEnabled: boolean
  lockMixerControls?: boolean
  lockScratchFader?: boolean
  crossfaderDirection: MidiCrossfaderDirection
  scratchTravelPercent: number
  cueOutput?: import('./bridge/scratch').MidiCueOutput
  defaultDeck: MidiDefaultDeck
}

export const DEFAULT_MIDI_DEVICE_PREFERENCES: Readonly<MidiDevicePreferences> = {
  scrubAudioEnabled: false,
  lockMixerControls: true,
  lockScratchFader: true,
  crossfaderDirection: 'leftToRight',
  scratchTravelPercent: 75,
  defaultDeck: 'none'
}

// ─── Stem-separation model store (download-on-first-use) ──────────────────────

export type { StemModelKind } from './bridge/outbound'
export type RemoveStemModelResult = { ok: true } | { ok: false; error: string }

/** Fast presence summary for the stem-separation model, returned to the renderer. */
export interface StemModelState {
  installed: boolean
  located: boolean
  presentBytes: number
  /** App-managed bytes that can be removed without deleting a located copy. */
  removableBytes: number
  /** Optional replacement for a working model, never a required download. */
  upgradeBytes?: number
  totalBytes: number
  fileCount: number
}

/** Per-tick progress while the ~1.2 GB model is fetched, pushed main → renderer. */
export interface StemModelDownloadProgress {
  receivedBytes: number
  totalBytes: number
  fileName: string
  fileIndex: number
  fileCount: number
}

/** Outcome of an `ensureStemModel` request. */
export type EnsureStemModelResult =
  | { ok: true }
  | { ok: false; error: string; fileName?: string }

/** GPU availability for stem separation, detected in the main process. */
export interface StemGpuStatus {
  /** True when a hardware GPU (not a software / basic-render adapter) is present. */
  available: boolean
  /** Detected adapter names, not the engine's execution order. */
  names: string[]
}

/** Persisted stem-separation preferences surfaced to the renderer. */
export interface StemPrefsDto {
  useGpu: boolean
  gpuProvider: StemGpuPreference
  gpuPace: StemGpuPace
  quality: StemQuality
  useBackupModel: boolean
  enhanceVocals: boolean
  vocalEnhanceStrength: VocalEnhanceStrength
  enhanceDrums: boolean
  drumEnhanceStrength: DrumEnhanceStrength
  enhanceBass: boolean
  bassEnhanceStrength: BassEnhanceStrength
  enhanceOther: boolean
  otherEnhanceStrength: OtherEnhanceStrength
}

/** Persisted turntable-brake defaults surfaced to the renderer (preset names). */
export type BrakeDurationDto = 'short' | 'medium' | 'long'
export type BrakeCurveDto = 'linear' | 'curved' | 'steep'
export interface BrakePrefsDto {
  duration: BrakeDurationDto
  curve: BrakeCurveDto
}

/** Persisted turntable-backspin defaults surfaced to the renderer (preset names). */
export type BackspinDurationDto = 'short' | 'medium' | 'long'
export type BackspinIntensityDto = 'gentle' | 'medium' | 'wild'
export interface BackspinPrefsDto {
  duration: BackspinDurationDto
  intensity: BackspinIntensityDto
}

/** Persisted Scratch Editor realism preference surfaced to the renderer. */
export type ScratchRealismLevelDto = 'off' | 'medium' | 'high'
export interface ScratchRealismPrefsDto {
  level: ScratchRealismLevelDto
}

/** Persisted Scratch Editor input preferences surfaced to the renderer. */
export type ScratchCrossfaderCutKeyDto = 'KeyZ' | 'KeyM'
export interface ScratchPrefsDto {
  crossfaderCutKey: ScratchCrossfaderCutKeyDto
}

/** Where the stem model lives and whether it is a user-located copy. */
export interface StemModelInfo extends StemModelState {
  /** Directory the backend loads the ONNX sessions from. */
  directory: string
}

/** Outcome of a `locateStemModel` request. */
export type LocateStemModelResult =
  | { ok: true; directory: string }
  | { ok: false; error: string }
