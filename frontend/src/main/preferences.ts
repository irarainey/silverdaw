import { app } from 'electron'
import { isAbsolute, join } from 'node:path'
import { DEFAULT_MIDI_DEVICE_PREFERENCES, DEFAULT_THEME } from '../shared/types'
import { MidiCueOutputSchema, MidiScratchTravelSchema } from '../shared/bridge/scratch'
import { StemGpuPaceSchema, StemGpuProviderSchema, type StemGpuPace, type StemGpuPreference } from '../shared/bridge/stemProviders'
import { clampTrackHeaderWidth, MIN_TRACK_HEADER_WIDTH } from '../shared/trackHeaderWidth'
import { sanitiseFileColumnWidths } from '../shared/fileBrowserColumns'
import type {
  DebugPreferences,
  LatencyCalibrationDto,
  MidiDevicePreferences,
  MidiDeckSelection,
  RecentProject,
  SkipButtonTarget,
  UiPreferences,
  WaveformDisplayMode
} from '../shared/types'
import type { StemQuality, VocalEnhanceStrength, DrumEnhanceStrength, BassEnhanceStrength, OtherEnhanceStrength } from '../shared/bridge/outbound'

export interface WindowPrefs {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

export type UiPrefs = UiPreferences

export type DebugPrefs = DebugPreferences

export interface ToastPrefs {
  enabled: boolean
}

// Default dialog folders never grant audio read access; trusted picks still drive the allow-list.
export interface PathPrefs {
  defaultProjectDir: string
  defaultClipDir: string
  /**
   * Optional override pointing at a user-supplied stem-separation model
   * directory (the "locate existing model" flow). Empty / undefined means the
   * app-managed download location is used.
   */
  stemModelDir?: string
  /**
   * Optional override directories pointing at user-supplied / manually-placed
   * copies of the RoFormer quality packs (the per-pack "locate" flow). Empty /
   * undefined means the app-managed download location is used.
   */
  vocalPackDir?: string
  rhythmPackDir?: string
}

// Stem-separation preferences. GPU acceleration is OPT-IN (default off): on some
// GPUs/drivers, running htdemucs through DirectML can trigger a TDR (Timeout
// Detection and Recovery) driver reset that blacks out / corrupts the desktop,
// so we never enable it without the user explicitly choosing it. When on, the
// dispatch path still gates it behind hardware detection AND a DirectML-capable
// backend build, falling back to the CPU otherwise (see PreferencesStemsTab).
// `quality` persists the last-used separation preset so the picker dialog
// reopens on the user's preferred choice instead of resetting each time.
// `enhanceVocals` (default off) gates the optional post-separation vocal
// cleanup; `vocalEnhanceStrength` persists its intensity. `enhanceDrums` /
// `drumEnhanceStrength` and `enhanceBass` / `bassEnhanceStrength` do the same
// for the drums and bass stems, and `enhanceOther` / `otherEnhanceStrength` for
// the other/residual stem.
export interface StemPrefs {
  useGpu: boolean
  gpuProvider: StemGpuPreference
  gpuPace: StemGpuPace
  quality: StemQuality
  // The MIT RoFormer quality packs (Vocal + Rhythm) are the primary separation
  // engine and are used automatically whenever they are installed. htdemucs is
  // the BACKUP, used per stem only when that stem's pack is absent. Set this to
  // force the htdemucs backup for every stem even when the packs are installed
  // (e.g. for speed or troubleshooting). Default off.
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

const STEM_QUALITIES: readonly StemQuality[] = ['fast', 'balanced', 'best']
// Shared by the vocal and drum cleanup pickers — both use the same intensity set.
const STEM_ENHANCE_STRENGTHS: readonly VocalEnhanceStrength[] = ['light', 'medium', 'strong']

// Renderer owns autosave timing; main owns the project-scoped files.
export interface AutosavePrefs {
  enabled: boolean
  /** Clamped 5..600 so corrupt prefs cannot spam autosaves. */
  intervalSeconds: number
}

// Persisted output device is passed at backend spawn; unavailable devices fall back at runtime.
export interface AudioOutputPrefs {
  typeName: string | null
  deviceName: string | null
}

// Remembered capture device for the Record Audio dialog (ADR 0030). Deliberately
// separate from `audioOutput`: input and output are routinely different devices,
// and the capture device is opened only while the record surface is open.
export interface AudioInputPrefs {
  typeName: string | null
  deviceName: string | null
  /** Record Audio's input gain in dB, remembered so a level set once survives the
   *  dialog being closed — a microphone's level is a property of the setup, not
   *  of one take. */
  gainDb: number
}

export const MIN_AUDIO_INPUT_GAIN_DB = -24
export const MAX_AUDIO_INPUT_GAIN_DB = 24

// Measured recording round trip, per input+output device pair (ADR 0030, Amendment 17).
//
// Global rather than per-project: it describes this machine's audio path, and a project that
// carried it would arrive on someone else's setup carrying a number that is wrong there.
//
// Keyed by the device pair because both ends contribute to the round trip. Sample rate and
// buffer size are stored as fields rather than folded into the key so that changing them warns
// that the measurement is stale instead of silently discarding it.
export type LatencyCalibration = LatencyCalibrationDto

/** Anything outside this is not a plausible audio round trip and is dropped. */
export const MAX_LATENCY_CALIBRATION_MS = 600

/** Stable key for a calibration entry. Both device names take part: the same microphone
 *  through a different output is a different round trip. */
export function latencyCalibrationKey(
  inputDeviceName: string | null | undefined,
  outputDeviceName: string | null | undefined
): string {
  return `${(inputDeviceName ?? '').trim()}\u0000${(outputDeviceName ?? '').trim()}`
}

export function sanitiseLatencyCalibrations(input: unknown): Record<string, LatencyCalibration> {
  const out: Record<string, LatencyCalibration> = {}
  if (!input || typeof input !== 'object') return out
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (key.trim().length === 0 || !value || typeof value !== 'object') continue
    const candidate = value as Partial<LatencyCalibration>
    const roundTripMs = candidate.roundTripMs
    if (
      typeof roundTripMs !== 'number' ||
      !Number.isFinite(roundTripMs) ||
      roundTripMs < 0 ||
      roundTripMs > MAX_LATENCY_CALIBRATION_MS
    ) {
      continue
    }
    out[key] = {
      roundTripMs,
      manual: candidate.manual === true,
      sampleRate:
        typeof candidate.sampleRate === 'number' && Number.isFinite(candidate.sampleRate)
          ? candidate.sampleRate
          : 0,
      measuredAt: typeof candidate.measuredAt === 'string' ? candidate.measuredAt : ''
    }
  }
  return out
}

export function sanitiseAudioInputPrefs(value: unknown): AudioInputPrefs {
  const device = sanitiseDeviceSelection(value)
  const gainDb = (value as Partial<AudioInputPrefs> | undefined)?.gainDb
  return { ...device, gainDb: clampAudioInputGainDb(gainDb) }
}

/** Unity for anything that is not a usable number, so a corrupt preference can
 *  never silence or blow out an input. */
export function clampAudioInputGainDb(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(MAX_AUDIO_INPUT_GAIN_DB, Math.max(MIN_AUDIO_INPUT_GAIN_DB, value))
}

// Per-device keep-awake is a simple on/off toggle stored per output device (keyed by the
// device's reported name). Default off: a device is kept awake only when explicitly enabled —
// and the toggle is remembered even while the device is unplugged, so it re-applies on
// reconnect. When on, the backend runs the keep-alive dither + first-play wake so a sleep-prone
// USB output does not clip the first beat.

// Turntable-brake effect defaults (a global app preference). Stored as named
// presets; the renderer maps them to the numeric platter-stop time + rate-curve
// power it pushes to the backend and draws on the timeline.
export type BrakeDuration = 'short' | 'medium' | 'long'
export type BrakeCurve = 'linear' | 'curved' | 'steep'
export interface BrakePrefs {
  duration: BrakeDuration
  curve: BrakeCurve
}

// Turntable-backspin effect defaults (a global app preference). Duration + the
// spin intensity (peak reverse speed); the curve is fixed in the renderer.
export type BackspinDuration = 'short' | 'medium' | 'long'
export type BackspinIntensity = 'gentle' | 'medium' | 'wild'
export interface BackspinPrefs {
  duration: BackspinDuration
  intensity: BackspinIntensity
}

// Scratch Editor sound realism is global so pointer and MIDI platter input use
// the same monitored response.
export type ScratchRealismLevel = 'off' | 'medium' | 'high'
export interface ScratchRealismPrefs {
  level: ScratchRealismLevel
}

// Scratch Editor input preferences. The crossfader cut key toggles a keyboard
// "kill" for the virtual deck; the Z/M choice suits handedness.
export type ScratchCrossfaderCutKey = 'KeyZ' | 'KeyM'
export interface ScratchPrefs {
  crossfaderCutKey: ScratchCrossfaderCutKey
}

export interface Preferences {
  window: WindowPrefs
  ui: UiPrefs
  debug: DebugPrefs
  toasts: ToastPrefs
  paths: PathPrefs
  autosave: AutosavePrefs
  audioOutput: AudioOutputPrefs
  /** Remembered capture device; null/null means "first available". */
  audioInput: AudioInputPrefs
  /** Measured recording round trips, keyed by `latencyCalibrationKey`; absent = uncalibrated. */
  latencyCalibrations: Record<string, LatencyCalibration>
  /** Per-device keep-awake toggles, keyed by device name; absent / false = off. */
  keepAwakeByDevice: Record<string, boolean>
  /** Enabled MIDI inputs, keyed by JUCE's stable device identifier. */
  enabledMidiInputs: Record<string, boolean>
  /** Pioneer deck activation, keyed by JUCE's stable device identifier. */
  midiDeckSelections: Record<string, MidiDeckSelection>
  /** MIDI interaction preferences keyed by JUCE's stable device identifier. */
  midiDevicePreferences: Record<string, MidiDevicePreferences>
  brake: BrakePrefs
  backspin: BackspinPrefs
  scratchRealism: ScratchRealismPrefs
  scratch: ScratchPrefs
  stems: StemPrefs
  /** MRU entries (path + display name), newest first, capped and case-insensitive by path. */
  recentProjects: RecentProject[]
}

export const MAX_RECENT_PROJECTS = 10
export const AUTOSAVE_MIN_SECONDS = 5
export const AUTOSAVE_MAX_SECONDS = 600
export const AUTOSAVE_DEFAULT_SECONDS = 30

// `app.getPath` is only safe after `app.whenReady`, so defaults are lazy.
export function getDefaultDebugLogDirectory(): string {
  // Packaged installs run under MSIX: writes to %APPDATA% (userData) are
  // silently redirected into the package's hidden LocalCache container, so a
  // userData path is shown but never findable. The app has runFullTrust, so the
  // user-profile root is real, unvirtualised, and easy to navigate to — default
  // logs to a Silverdaw folder there. Dev builds deliberately resolve to the
  // same discoverable location so a dev run behaves identically to an install.
  return join(app.getPath('home'), 'Silverdaw', 'Logs')
}

// Always-on startup diagnostics location. Shares the discoverable user-profile
// Silverdaw folder (see getDefaultDebugLogDirectory for the MSIX redirection
// rationale); dev and packaged builds resolve to the same location.
export function getDiagnosticsDirectory(): string {
  return join(app.getPath('home'), 'Silverdaw', 'Diagnostics')
}

// Root that holds the app-managed downloaded stem-separation models (one
// subfolder per model manifest id). Uses the discoverable user-profile
// Silverdaw folder — the models are large and users need to find, back up, or
// clear them, and an MSIX-redirected userData path is neither (see
// getDefaultDebugLogDirectory). Dev and packaged builds resolve to the same
// location so a dev run reuses models an install already downloaded.
export function getManagedModelsRoot(): string {
  return join(app.getPath('home'), 'Silverdaw', 'Models')
}

export function buildDefaultPrefs(): Preferences {
  const home = app.getPath('home')
  // Projects live in a discoverable Silverdaw folder in the user's home folder,
  // alongside Logs / Diagnostics / Models. The clip/import browse start defaults
  // to the Music library (falling back to the projects folder if unavailable).
  let musicDir: string
  try {
    musicDir = app.getPath('music')
  } catch {
    musicDir = ''
  }
  const defaultProjectDir = join(home, 'Silverdaw', 'Projects')
  const defaultClipDir = musicDir || defaultProjectDir
  return {
    window: { width: 1400, height: 900, maximized: false },
    ui: {
      theme: DEFAULT_THEME,
      trackHeaderWidth: MIN_TRACK_HEADER_WIDTH,
      libraryPanelHeight: 180,
      followPlayback: true,
      showLibraryTileImages: true,
      matchProjectTempoOnDrop: true,
      seedProjectTempoFromFirstClip: true,
      alignClipsToGridOnAnalysis: true,
      cleanupProjectFiles: false,
      defaultProjectSampleRate: 44100,
      skipButtonTarget: 'markers',
      waveformDisplayMode: 'stereo',
      libraryPanelCollapsed: false,
      rulerShowsTime: false,
      fileBrowserFolders: [],
      fileBrowserColumnWidths: {}
    },
    debug: {
      loggingEnabled: false,
      devToolsEnabled: false,
      logDirectory: getDefaultDebugLogDirectory()
    },
    toasts: { enabled: true },
    paths: { defaultProjectDir, defaultClipDir },
    autosave: { enabled: true, intervalSeconds: AUTOSAVE_DEFAULT_SECONDS },
    audioOutput: { typeName: null, deviceName: null },
    audioInput: { typeName: null, deviceName: null, gainDb: 0 },
    latencyCalibrations: {},
    keepAwakeByDevice: {},
    enabledMidiInputs: {},
    midiDeckSelections: {},
    midiDevicePreferences: {},
    brake: { duration: 'medium', curve: 'curved' },
    backspin: { duration: 'long', intensity: 'medium' },
    scratchRealism: { level: 'medium' },
    scratch: { crossfaderCutKey: 'KeyZ' },
    stems: {
      useGpu: false,
      gpuProvider: 'directml',
      gpuPace: 'full',
      quality: 'balanced',
      useBackupModel: false,
      enhanceVocals: false,
      vocalEnhanceStrength: 'medium',
      enhanceDrums: false,
      drumEnhanceStrength: 'medium',
      enhanceBass: false,
      bassEnhanceStrength: 'medium',
      enhanceOther: false,
      otherEnhanceStrength: 'medium'
    },
    recentProjects: []
  }
}

export function normaliseDebugPrefs(saved: Partial<DebugPrefs> & { enabled?: boolean } | undefined, defaults: DebugPrefs): DebugPrefs {
  const legacyEnabled = typeof saved?.enabled === 'boolean' ? saved.enabled : undefined
  const hasSplitFlags =
    typeof saved?.loggingEnabled === 'boolean' ||
    typeof saved?.devToolsEnabled === 'boolean'
  const loggingEnabled =
    typeof saved?.loggingEnabled === 'boolean'
      ? saved.loggingEnabled
      : hasSplitFlags
        ? defaults.loggingEnabled
        : legacyEnabled ?? defaults.loggingEnabled
  const devToolsEnabled =
    typeof saved?.devToolsEnabled === 'boolean'
      ? saved.devToolsEnabled
      : hasSplitFlags
        ? defaults.devToolsEnabled
        : legacyEnabled ?? defaults.devToolsEnabled
  const savedLogDirectory = typeof saved?.logDirectory === 'string' ? saved.logDirectory.trim() : ''
  const logDirectory = savedLogDirectory.length > 0 ? savedLogDirectory : defaults.logDirectory
  return { loggingEnabled, devToolsEnabled, logDirectory }
}

export function clampAutosaveSeconds(input: unknown): number {
  const value = typeof input === 'number' && Number.isFinite(input) ? input : AUTOSAVE_DEFAULT_SECONDS
  if (value < AUTOSAVE_MIN_SECONDS) return AUTOSAVE_MIN_SECONDS
  if (value > AUTOSAVE_MAX_SECONDS) return AUTOSAVE_MAX_SECONDS
  return Math.round(value)
}

/** The user-facing project name derived from a `.silverdaw` file path — the file
 *  name without the extension. Used as the fallback display name for legacy or
 *  nameless recent entries. */
export function recentNameFromPath(path: string): string {
  const lastSep = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  const base = lastSep >= 0 ? path.slice(lastSep + 1) : path
  return base.replace(/\.silverdaw$/i, '')
}

export function sanitiseRecentList(input: unknown): RecentProject[] {
  if (!Array.isArray(input)) return []
  const out: RecentProject[] = []
  const seen = new Set<string>()
  for (const value of input) {
    // Accept both the legacy string-path form and the {path,name} object form.
    let path: string | undefined
    let name: string | undefined
    if (typeof value === 'string') {
      path = value
    } else if (value && typeof value === 'object') {
      const candidate = value as { path?: unknown; name?: unknown }
      if (typeof candidate.path === 'string') path = candidate.path
      if (typeof candidate.name === 'string') name = candidate.name
    }
    if (path === undefined) continue
    const trimmedPath = path.trim()
    if (trimmedPath.length === 0) continue
    const key = trimmedPath.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const trimmedName = name?.trim()
    out.push({
      path: trimmedPath,
      name: trimmedName && trimmedName.length > 0 ? trimmedName : recentNameFromPath(trimmedPath)
    })
    if (out.length >= MAX_RECENT_PROJECTS) break
  }
  return out
}

// Single source of truth for stem-prefs validation; a partial `prefs:setStems`
// update or a corrupt prefs file can never inject a wrong-typed value.
export function sanitiseStemPrefs(partial: unknown, base: StemPrefs): StemPrefs {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<Record<keyof StemPrefs, unknown>>
  const retired = p.gpuProvider === 'AMDGPUExecutionProvider' || p.gpuProvider === 'amd-directx' ||
    p.gpuProvider === 'auto' || p.gpuProvider === 'WebGpuExecutionProvider'
  const provider = p.gpuProvider === 'amd-hybrid' ? 'amd-hip' : p.gpuProvider
  return {
    useGpu: boolOr(p.useGpu, base.useGpu),
    gpuProvider: retired ? 'directml' : StemGpuProviderSchema.safeParse(provider).data ?? base.gpuProvider,
    gpuPace: StemGpuPaceSchema.safeParse(p.gpuPace).data ?? base.gpuPace,
    quality: STEM_QUALITIES.includes(p.quality as StemQuality)
      ? (p.quality as StemQuality)
      : base.quality,
    useBackupModel: boolOr(p.useBackupModel, base.useBackupModel),
    enhanceVocals: boolOr(p.enhanceVocals, base.enhanceVocals),
    vocalEnhanceStrength: STEM_ENHANCE_STRENGTHS.includes(p.vocalEnhanceStrength as VocalEnhanceStrength)
      ? (p.vocalEnhanceStrength as VocalEnhanceStrength)
      : base.vocalEnhanceStrength,
    enhanceDrums: boolOr(p.enhanceDrums, base.enhanceDrums),
    drumEnhanceStrength: STEM_ENHANCE_STRENGTHS.includes(p.drumEnhanceStrength as DrumEnhanceStrength)
      ? (p.drumEnhanceStrength as DrumEnhanceStrength)
      : base.drumEnhanceStrength,
    enhanceBass: boolOr(p.enhanceBass, base.enhanceBass),
    bassEnhanceStrength: STEM_ENHANCE_STRENGTHS.includes(p.bassEnhanceStrength as BassEnhanceStrength)
      ? (p.bassEnhanceStrength as BassEnhanceStrength)
      : base.bassEnhanceStrength,
    enhanceOther: boolOr(p.enhanceOther, base.enhanceOther),
    otherEnhanceStrength: STEM_ENHANCE_STRENGTHS.includes(p.otherEnhanceStrength as OtherEnhanceStrength)
      ? (p.otherEnhanceStrength as OtherEnhanceStrength)
      : base.otherEnhanceStrength
  }
}

const BRAKE_DURATIONS: ReadonlySet<BrakeDuration> = new Set(['short', 'medium', 'long'])
const BRAKE_CURVES: ReadonlySet<BrakeCurve> = new Set(['linear', 'curved', 'steep'])

// Single source of truth for brake-prefs validation; a partial `prefs:setBrake`
// update or a corrupt prefs file can never inject a wrong-typed value.
export function sanitiseBrakePrefs(partial: unknown, base: BrakePrefs): BrakePrefs {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<Record<keyof BrakePrefs, unknown>>
  return {
    duration: BRAKE_DURATIONS.has(p.duration as BrakeDuration) ? (p.duration as BrakeDuration) : base.duration,
    curve: BRAKE_CURVES.has(p.curve as BrakeCurve) ? (p.curve as BrakeCurve) : base.curve
  }
}

const BACKSPIN_DURATIONS: ReadonlySet<BackspinDuration> = new Set(['short', 'medium', 'long'])
const BACKSPIN_INTENSITIES: ReadonlySet<BackspinIntensity> = new Set(['gentle', 'medium', 'wild'])

// Single source of truth for backspin-prefs validation.
export function sanitiseBackspinPrefs(partial: unknown, base: BackspinPrefs): BackspinPrefs {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<Record<keyof BackspinPrefs, unknown>>
  return {
    duration: BACKSPIN_DURATIONS.has(p.duration as BackspinDuration) ? (p.duration as BackspinDuration) : base.duration,
    intensity: BACKSPIN_INTENSITIES.has(p.intensity as BackspinIntensity) ? (p.intensity as BackspinIntensity) : base.intensity
  }
}

const SCRATCH_REALISM_LEVELS: ReadonlySet<ScratchRealismLevel> = new Set(['off', 'medium', 'high'])

export function sanitiseScratchRealismPrefs(
  partial: unknown,
  base: ScratchRealismPrefs
): ScratchRealismPrefs {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<Record<keyof ScratchRealismPrefs, unknown>>
  return {
    level: SCRATCH_REALISM_LEVELS.has(p.level as ScratchRealismLevel)
      ? (p.level as ScratchRealismLevel)
      : base.level
  }
}

const SCRATCH_CUT_KEYS: ReadonlySet<ScratchCrossfaderCutKey> = new Set(['KeyZ', 'KeyM'])

// Single source of truth for scratch-input-prefs validation.
export function sanitiseScratchPrefs(partial: unknown, base: ScratchPrefs): ScratchPrefs {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<Record<keyof ScratchPrefs, unknown>>
  return {
    crossfaderCutKey: SCRATCH_CUT_KEYS.has(p.crossfaderCutKey as ScratchCrossfaderCutKey)
      ? (p.crossfaderCutKey as ScratchCrossfaderCutKey)
      : base.crossfaderCutKey
  }
}

// Single source of truth for the per-device keep-awake map. Only non-empty device names
// that are explicitly enabled (value === true) are kept — off is the default, so `false` /
// absent entries are dropped and a corrupt prefs file can never inject a wrong-typed value.
/** A stored device selection is a type/device name pair; anything else, including
 *  a half-written pair, degrades to "no preference" rather than a broken pick. */
export function sanitiseDeviceSelection(input: unknown): AudioOutputPrefs {
  const source = (input ?? {}) as Partial<AudioOutputPrefs>
  const clean = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null
  return { typeName: clean(source.typeName), deviceName: clean(source.deviceName) }
}

export function sanitiseKeepAwakeByDevice(input: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (!input || typeof input !== 'object') return out
  for (const [name, enabled] of Object.entries(input as Record<string, unknown>)) {
    const trimmed = name.trim()
    if (trimmed.length === 0) continue
    if (enabled === true) out[trimmed] = true
  }
  return out
}

export function sanitiseEnabledMidiInputs(input: unknown): Record<string, boolean> {
  return sanitiseKeepAwakeByDevice(input)
}

export function sanitiseMidiDevicePreferences(
  input: unknown
): Record<string, MidiDevicePreferences> {
  const out: Record<string, MidiDevicePreferences> = {}
  if (!input || typeof input !== 'object') return out
  for (const [identifier, preferences] of Object.entries(input as Record<string, unknown>)) {
    const key = identifier.trim()
    if (key.length === 0 || !preferences || typeof preferences !== 'object') continue
    const candidate = preferences as Partial<MidiDevicePreferences>
    const cueOutput = MidiCueOutputSchema.safeParse(candidate.cueOutput).data
    out[key] = {
      ...(cueOutput && { cueOutput }),
      lockMixerControls: typeof candidate.lockMixerControls === 'boolean'
        ? candidate.lockMixerControls : DEFAULT_MIDI_DEVICE_PREFERENCES.lockMixerControls,
      lockScratchFader: typeof candidate.lockScratchFader === 'boolean'
        ? candidate.lockScratchFader : DEFAULT_MIDI_DEVICE_PREFERENCES.lockScratchFader,
      scrubAudioEnabled:
        typeof candidate.scrubAudioEnabled === 'boolean'
          ? candidate.scrubAudioEnabled
          : DEFAULT_MIDI_DEVICE_PREFERENCES.scrubAudioEnabled,
      crossfaderDirection:
        candidate.crossfaderDirection === 'rightToLeft'
          ? 'rightToLeft'
          : DEFAULT_MIDI_DEVICE_PREFERENCES.crossfaderDirection,
      scratchTravelPercent: MidiScratchTravelSchema.safeParse(candidate.scratchTravelPercent).data
        ?? DEFAULT_MIDI_DEVICE_PREFERENCES.scratchTravelPercent,
      defaultDeck:
        candidate.defaultDeck === 'deck1' || candidate.defaultDeck === 'deck2'
          ? candidate.defaultDeck
          : DEFAULT_MIDI_DEVICE_PREFERENCES.defaultDeck
    }
  }
  return out
}

export function sanitiseMidiDeckSelections(
  input: unknown
): Record<string, MidiDeckSelection> {
  const out: Record<string, MidiDeckSelection> = {}
  if (!input || typeof input !== 'object') return out
  for (const [identifier, selection] of Object.entries(input as Record<string, unknown>)) {
    const key = identifier.trim()
    if (key.length === 0 || !selection || typeof selection !== 'object') continue
    const candidate = selection as Partial<MidiDeckSelection>
    if (
      typeof candidate.deck1Enabled === 'boolean' &&
      typeof candidate.deck2Enabled === 'boolean'
    ) {
      out[key] = {
        deck1Enabled: candidate.deck1Enabled,
        deck2Enabled: candidate.deck2Enabled
      }
    }
  }
  return out
}

// A located model directory is kept only when it is a non-empty string; anything
// else clears the override so the app-managed download location is used.
export function sanitiseStemModelDir(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined
  const trimmed = input.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

// Defensive UI-layout clamps; mirror the renderer's uiStore bounds so a corrupt
// prefs file or a hostile renderer message cannot poison the persisted layout.
export const UI_LIBRARY_PANEL_HEIGHT_MIN = 80
export const UI_LIBRARY_PANEL_HEIGHT_MAX = 2000

const SUPPORTED_PROJECT_SAMPLE_RATES: ReadonlySet<number> = new Set([44100, 48000])
const SKIP_BUTTON_TARGETS: ReadonlySet<SkipButtonTarget> = new Set(['timelineEnds', 'markers'])
const WAVEFORM_DISPLAY_MODES: ReadonlySet<WaveformDisplayMode> = new Set(['summary', 'stereo'])

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.round(Math.max(min, Math.min(max, value)))
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

// Single source of truth for UI-prefs validation. Each field is taken from
// `partial` only when it has the correct type / enum / range, otherwise the
// `base` value is kept — so a partial `prefs:setUi` update or a saved prefs file
// can never inject a wrong-typed or out-of-range UI value.
export function sanitiseUiPrefs(partial: unknown, base: UiPrefs): UiPrefs {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<Record<keyof UiPrefs, unknown>>
  return {
    theme: p.theme === 'dark' || p.theme === 'light' ? p.theme : base.theme,
    trackHeaderWidth: clampTrackHeaderWidth(p.trackHeaderWidth, base.trackHeaderWidth),
    libraryPanelHeight: clampInt(
      p.libraryPanelHeight,
      UI_LIBRARY_PANEL_HEIGHT_MIN,
      UI_LIBRARY_PANEL_HEIGHT_MAX,
      base.libraryPanelHeight
    ),
    followPlayback: boolOr(p.followPlayback, base.followPlayback),
    showLibraryTileImages: boolOr(p.showLibraryTileImages, base.showLibraryTileImages),
    matchProjectTempoOnDrop: boolOr(p.matchProjectTempoOnDrop, base.matchProjectTempoOnDrop),
    seedProjectTempoFromFirstClip: boolOr(p.seedProjectTempoFromFirstClip, base.seedProjectTempoFromFirstClip),
    alignClipsToGridOnAnalysis: boolOr(p.alignClipsToGridOnAnalysis, base.alignClipsToGridOnAnalysis),
    cleanupProjectFiles: boolOr(p.cleanupProjectFiles, base.cleanupProjectFiles),
    defaultProjectSampleRate:
      typeof p.defaultProjectSampleRate === 'number' &&
      SUPPORTED_PROJECT_SAMPLE_RATES.has(p.defaultProjectSampleRate)
        ? p.defaultProjectSampleRate
        : base.defaultProjectSampleRate,
    skipButtonTarget: SKIP_BUTTON_TARGETS.has(p.skipButtonTarget as SkipButtonTarget)
      ? (p.skipButtonTarget as SkipButtonTarget)
      : base.skipButtonTarget,
    waveformDisplayMode: WAVEFORM_DISPLAY_MODES.has(p.waveformDisplayMode as WaveformDisplayMode)
      ? (p.waveformDisplayMode as WaveformDisplayMode)
      : base.waveformDisplayMode,
    libraryPanelCollapsed: boolOr(p.libraryPanelCollapsed, base.libraryPanelCollapsed),
    rulerShowsTime: boolOr(p.rulerShowsTime, base.rulerShowsTime),
    fileBrowserFolders: sanitiseFileBrowserFolders(p.fileBrowserFolders, base.fileBrowserFolders),
    fileBrowserColumnWidths: sanitiseFileColumnWidths(p.fileBrowserColumnWidths, base.fileBrowserColumnWidths)
  }
}

// Absolute, de-duplicated folder paths only; anything else is dropped so a
// hand-edited or corrupt prefs file cannot widen the renderer's read access.
function sanitiseFileBrowserFolders(value: unknown, base: string[]): string[] {
  if (!Array.isArray(value)) return [...base]
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string' || entry === '' || !isAbsolute(entry)) continue
    const key = entry.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
  }
  return out
}
