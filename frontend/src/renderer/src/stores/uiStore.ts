// UI/layout preferences persisted via main-process `preferences.json`.

import { defineStore } from 'pinia'
import { PROJECT_SAMPLE_RATES } from '@/lib/audio/sampleRate'
import { send as sendBridge } from '@/lib/bridgeService'
import { log } from '@/lib/log'
import { DEFAULT_THEME, type AppTheme, type SkipButtonTarget, type WaveformDisplayMode } from '@shared/types'
import type { AutomationParamId } from '@shared/bridge-protocol'
import { DEFAULT_SNAP_GRID, toSnapGrid, type SnapGrid } from '@shared/snapGrid'
import { clampTrackHeaderWidth, MIN_TRACK_HEADER_WIDTH } from '@shared/trackHeaderWidth'
import { clampFileColumnWidth, sanitiseFileColumnWidths, type FileColumn, type FileColumnWidths } from '@shared/fileBrowserColumns'
import {
  clampTimelineSelectionToDuration,
  normaliseTimelineSelection,
  type TimelineSelection
} from '@/lib/timeline/timelineSelection'
import {
  clampAutomationLaneHeight,
  createAutomationLane,
  type AutomationLane
} from '@/lib/automation/automationLanes'

export type { SkipButtonTarget, WaveformDisplayMode }
export type { AutomationLane }

export type TimelineScrollEdge = 'start' | 'end'
export type TimelineScrollRequest =
  | { edge: TimelineScrollEdge; id: number }
  | { positionMs: number; smooth: boolean; id: number }
export type TimelineZoomAction = 'in' | 'out' | 'reset' | 'fit'
/** One-shot TimelineView zoom request; `absolute` is px/sec. */
export type TimelineZoomRequest =
  | { kind: 'step'; action: TimelineZoomAction; id: number }
  | { kind: 'absolute'; pxPerSecond: number; id: number }
/** One-shot request to scroll a track row into the visible vertical band.
 *  `align: 'bottom'` reveals the row's bottom edge in preference to its top,
 *  which is what a newly opened automation lane needs — the lane stack sits at
 *  the bottom of the row, and an expanded row may be taller than the viewport. */
export type TimelineRevealTrackRequest = {
  trackId: string
  align?: 'nearest' | 'bottom'
  id: number
}
export type { TimelineSelection } from '@/lib/timeline/timelineSelection'

interface UiState {
  theme: AppTheme
  trackHeaderWidth: number
  fileBrowserColumnWidths: FileColumnWidths
  libraryPanelHeight: number
  followPlayback: boolean
  showLibraryTileImages: boolean
  matchProjectTempoOnDrop: boolean
  /** App preference (default on): dropping the first clip on a new project seeds the project tempo. */
  seedProjectTempoFromFirstClip: boolean
  /** App preference (default on): after analysis, snap a clip so its detected beats
   *  align to the project beat grid. Clips without a beat grid are left untouched. */
  alignClipsToGridOnAnalysis: boolean
  /** Delete a removed library item's generated project files instead of only unlinking it. */
  cleanupProjectFiles: boolean
  /** Application default for new projects; existing projects keep their stored rate. */
  defaultProjectSampleRate: number
  skipButtonTarget: SkipButtonTarget
  waveformDisplayMode: WaveformDisplayMode
  libraryPanelCollapsed: boolean
  /** App preference: ruler shows a clock time scale instead of bar numbers. */
  rulerShowsTime: boolean
  /** Live timeline zoom mirror (px/sec); per-project zoom is persisted elsewhere. */
  zoomPxPerSecond: number
  timelineScrollRequest: TimelineScrollRequest | null
  timelineZoomRequest: TimelineZoomRequest | null
  timelineRevealTrackRequest: TimelineRevealTrackRequest | null
  /** Project-scoped ruler range restored from authoritative project snapshots. */
  timelineSelection: TimelineSelection | null
  /** Whether transport wraps at the active timeline selection's exclusive end. */
  loopTimelineSelection: boolean
  /** Timeline snap interval; drives both grid-line density and all timeline snapping. */
  snapGrid: SnapGrid
  /** Per-track visible automation lanes, persisted independently from their curves. */
  automationLanes: Record<string, AutomationLane[]>
  /** Bumped for every lane-layout mutation so the timeline can repaint reliably. */
  automationLaneRevision: number
  /** Clipboard for an automation curve copied from a lane (paste into another). */
  automationClipboard: { paramId: AutomationParamId; points: { timeMs: number; value: number }[] } | null
  /** Selected automation breakpoint for keyboard nudging; null when none. */
  selectedAutomationPoint: { trackId: string; paramId: AutomationParamId; index: number } | null
  /** Hover readout for an automation breakpoint (client px + label); null when away. */
  automationHoverTip: { x: number; y: number; text: string } | null
  /** Global shortcuts defer while the Clip Editor preview dialog is open. */
  clipEditorOpen: boolean
  /** Files tab selection in the library panel; not persisted, so Library is the
   *  tab shown on every launch. FX taking over the panel wins over this. */
  fileBrowserTabActive: boolean
  hydrated: boolean
}

let nextTimelineScrollRequestId = 1
let nextTimelineZoomRequestId = 1
let nextTimelineRevealTrackRequestId = 1

// Must match `DEFAULT_PREFS.ui` in src/main/index.ts.
const DEFAULTS = {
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
  rulerShowsTime: false
} as const

const SUPPORTED_PROJECT_SAMPLE_RATES = new Set<number>(PROJECT_SAMPLE_RATES)

function sanitiseProjectSampleRate(n: unknown): number {
  return typeof n === 'number' && SUPPORTED_PROJECT_SAMPLE_RATES.has(n)
    ? n
    : DEFAULTS.defaultProjectSampleRate
}

const MIN_LIBRARY_PANEL_HEIGHT = 80
const MAX_LIBRARY_PANEL_HEIGHT = 2000

function clampLibraryHeight(n: number): number {
  if (!Number.isFinite(n)) return DEFAULTS.libraryPanelHeight
  return Math.round(Math.max(MIN_LIBRARY_PANEL_HEIGHT, Math.min(MAX_LIBRARY_PANEL_HEIGHT, n)))
}

let pushTimer: ReturnType<typeof setTimeout> | null = null
let pendingPush: UiPushPayload = {}

interface UiPushPayload {
  trackHeaderWidth?: number
  fileBrowserColumnWidths?: FileColumnWidths
  libraryPanelHeight?: number
  followPlayback?: boolean
  showLibraryTileImages?: boolean
  matchProjectTempoOnDrop?: boolean
  seedProjectTempoFromFirstClip?: boolean
  alignClipsToGridOnAnalysis?: boolean
  cleanupProjectFiles?: boolean
  defaultProjectSampleRate?: number
  skipButtonTarget?: SkipButtonTarget
  waveformDisplayMode?: WaveformDisplayMode
  libraryPanelCollapsed?: boolean
  rulerShowsTime?: boolean
}

/** Coalesces resize-driven preference writes into one IPC + disk write. */
function schedulePush(partial: UiPushPayload): void {
  pendingPush = { ...pendingPush, ...partial }
  if (pushTimer) return
  pushTimer = setTimeout(() => {
    const payload = pendingPush
    pendingPush = {}
    pushTimer = null
    window.silverdaw.setUiPreferences(payload)
  }, 150)
}

export const useUiStore = defineStore('ui', {
  state: (): UiState => ({
    theme: DEFAULT_THEME,
    trackHeaderWidth: DEFAULTS.trackHeaderWidth,
    fileBrowserColumnWidths: {},
    libraryPanelHeight: DEFAULTS.libraryPanelHeight,
    followPlayback: DEFAULTS.followPlayback,
    showLibraryTileImages: DEFAULTS.showLibraryTileImages,
    matchProjectTempoOnDrop: DEFAULTS.matchProjectTempoOnDrop,
    seedProjectTempoFromFirstClip: DEFAULTS.seedProjectTempoFromFirstClip,
    alignClipsToGridOnAnalysis: DEFAULTS.alignClipsToGridOnAnalysis,
    cleanupProjectFiles: DEFAULTS.cleanupProjectFiles,
    defaultProjectSampleRate: DEFAULTS.defaultProjectSampleRate,
    skipButtonTarget: DEFAULTS.skipButtonTarget,
    waveformDisplayMode: DEFAULTS.waveformDisplayMode,
    libraryPanelCollapsed: DEFAULTS.libraryPanelCollapsed,
    rulerShowsTime: DEFAULTS.rulerShowsTime,
    zoomPxPerSecond: 100,
    timelineScrollRequest: null,
    timelineZoomRequest: null,
    timelineRevealTrackRequest: null,
    timelineSelection: null,
    loopTimelineSelection: false,
    snapGrid: DEFAULT_SNAP_GRID,
    automationLanes: {},
    automationLaneRevision: 0,
    automationClipboard: null,
    selectedAutomationPoint: null,
    automationHoverTip: null,
    clipEditorOpen: false,
    fileBrowserTabActive: false,
    hydrated: false
  }),

  actions: {
    async hydrate(): Promise<void> {
      if (this.hydrated) return
      try {
        const initialTheme = this.theme
        const saved = await window.silverdaw.getUiPreferences()
        if (this.theme === initialTheme) this.theme = saved.theme ?? DEFAULT_THEME
        this.trackHeaderWidth = clampTrackHeaderWidth(saved.trackHeaderWidth)
        this.fileBrowserColumnWidths = sanitiseFileColumnWidths(saved.fileBrowserColumnWidths)
        this.libraryPanelHeight = clampLibraryHeight(saved.libraryPanelHeight)
        this.followPlayback =
          typeof saved.followPlayback === 'boolean' ? saved.followPlayback : DEFAULTS.followPlayback
        this.showLibraryTileImages =
          typeof saved.showLibraryTileImages === 'boolean'
            ? saved.showLibraryTileImages
            : DEFAULTS.showLibraryTileImages
        this.matchProjectTempoOnDrop =
          typeof saved.matchProjectTempoOnDrop === 'boolean'
            ? saved.matchProjectTempoOnDrop
            : DEFAULTS.matchProjectTempoOnDrop
        this.seedProjectTempoFromFirstClip =
          typeof saved.seedProjectTempoFromFirstClip === 'boolean'
            ? saved.seedProjectTempoFromFirstClip
            : DEFAULTS.seedProjectTempoFromFirstClip
        this.alignClipsToGridOnAnalysis =
          typeof saved.alignClipsToGridOnAnalysis === 'boolean'
            ? saved.alignClipsToGridOnAnalysis
            : DEFAULTS.alignClipsToGridOnAnalysis
        this.cleanupProjectFiles =
          typeof saved.cleanupProjectFiles === 'boolean'
            ? saved.cleanupProjectFiles
            : DEFAULTS.cleanupProjectFiles
        this.defaultProjectSampleRate = sanitiseProjectSampleRate(saved.defaultProjectSampleRate)
        this.skipButtonTarget =
          saved.skipButtonTarget === 'markers' || saved.skipButtonTarget === 'timelineEnds'
            ? saved.skipButtonTarget
            : DEFAULTS.skipButtonTarget
        this.waveformDisplayMode =
          saved.waveformDisplayMode === 'stereo' || saved.waveformDisplayMode === 'summary'
            ? saved.waveformDisplayMode
            : DEFAULTS.waveformDisplayMode
        this.libraryPanelCollapsed =
          typeof saved.libraryPanelCollapsed === 'boolean'
            ? saved.libraryPanelCollapsed
            : DEFAULTS.libraryPanelCollapsed
        this.rulerShowsTime =
          typeof saved.rulerShowsTime === 'boolean' ? saved.rulerShowsTime : DEFAULTS.rulerShowsTime
      } catch (err) {
        log.warn('ui', `hydrate failed, using defaults: ${String(err)}`)
      } finally {
        this.hydrated = true
        // If the bridge is already connected, push the just-loaded preference so the
        // backend has the persisted value (the READY handler covers the other ordering).
        this.syncSeedTempoPrefToBackend()
      }
    },

    setTheme(theme: AppTheme): void {
      if (this.theme === theme) return
      this.theme = theme
      // Keep Electron's native controls in sync without waiting for the resize debounce.
      window.silverdaw.setUiPreferences({ theme })
    },

    setTrackHeaderWidth(value: number): void {
      const next = clampTrackHeaderWidth(value)
      if (next === this.trackHeaderWidth) return
      this.trackHeaderWidth = next
      if (this.hydrated) schedulePush({ trackHeaderWidth: next })
    },

    setFileBrowserColumnWidth(id: FileColumn, width: number | null): void {
      const next = { ...this.fileBrowserColumnWidths }
      if (width === null) delete next[id]
      else next[id] = clampFileColumnWidth(id, width)
      if (next[id] === this.fileBrowserColumnWidths[id]) return
      this.fileBrowserColumnWidths = next
      if (this.hydrated) schedulePush({ fileBrowserColumnWidths: next })
    },

    setLibraryPanelHeight(value: number): void {
      const next = clampLibraryHeight(value)
      if (next === this.libraryPanelHeight) return
      this.libraryPanelHeight = next
      if (this.hydrated) schedulePush({ libraryPanelHeight: next })
    },

    setLibraryPanelCollapsed(value: boolean): void {
      if (this.libraryPanelCollapsed === value) return
      this.libraryPanelCollapsed = value
      if (this.hydrated) schedulePush({ libraryPanelCollapsed: value })
    },

    toggleLibraryPanelCollapsed(): void {
      this.setLibraryPanelCollapsed(!this.libraryPanelCollapsed)
    },

    setRulerShowsTime(value: boolean): void {
      if (this.rulerShowsTime === value) return
      this.rulerShowsTime = value
      if (this.hydrated) schedulePush({ rulerShowsTime: value })
    },

    setFollowPlayback(value: boolean): void {
      if (this.followPlayback === value) return
      this.followPlayback = value
      if (this.hydrated) schedulePush({ followPlayback: value })
    },

    setShowLibraryTileImages(value: boolean): void {
      if (this.showLibraryTileImages === value) return
      this.showLibraryTileImages = value
      if (this.hydrated) schedulePush({ showLibraryTileImages: value })
    },

    setMatchProjectTempoOnDrop(value: boolean): void {
      if (this.matchProjectTempoOnDrop === value) return
      this.matchProjectTempoOnDrop = value
      if (this.hydrated) schedulePush({ matchProjectTempoOnDrop: value })
    },

    setAlignClipsToGridOnAnalysis(value: boolean): void {
      if (this.alignClipsToGridOnAnalysis === value) return
      this.alignClipsToGridOnAnalysis = value
      if (this.hydrated) schedulePush({ alignClipsToGridOnAnalysis: value })
    },

    setSeedProjectTempoFromFirstClip(value: boolean): void {
      if (this.seedProjectTempoFromFirstClip === value) return
      this.seedProjectTempoFromFirstClip = value
      if (this.hydrated) {
        schedulePush({ seedProjectTempoFromFirstClip: value })
        this.syncSeedTempoPrefToBackend()
      }
    },

    /** Push the first-clip tempo-seed preference to the backend (on change and on every reconnect). */
    syncSeedTempoPrefToBackend(): void {
      sendBridge('PROJECT_SET_SEED_TEMPO_PREF', { enabled: this.seedProjectTempoFromFirstClip })
    },

    setCleanupProjectFiles(value: boolean): void {
      if (this.cleanupProjectFiles === value) return
      this.cleanupProjectFiles = value
      if (this.hydrated) schedulePush({ cleanupProjectFiles: value })
    },

    setSkipButtonTarget(value: SkipButtonTarget): void {
      if (this.skipButtonTarget === value) return
      this.skipButtonTarget = value
      if (this.hydrated) schedulePush({ skipButtonTarget: value })
    },

    setWaveformDisplayMode(value: WaveformDisplayMode): void {
      if (this.waveformDisplayMode === value) return
      this.waveformDisplayMode = value
      if (this.hydrated) schedulePush({ waveformDisplayMode: value })
    },

    /** Rejects unsupported defaults; existing projects keep their stored rate. */
    setDefaultProjectSampleRate(value: number): void {
      if (!SUPPORTED_PROJECT_SAMPLE_RATES.has(value)) return
      if (this.defaultProjectSampleRate === value) return
      this.defaultProjectSampleRate = value
      if (this.hydrated) schedulePush({ defaultProjectSampleRate: value })
    },

    setZoomPxPerSecond(value: number): void {
      if (!Number.isFinite(value) || value <= 0) return
      if (this.zoomPxPerSecond === value) return
      this.zoomPxPerSecond = value
    },

    requestTimelineScroll(edge: TimelineScrollEdge): void {
      this.timelineScrollRequest = {
        edge,
        id: nextTimelineScrollRequestId++
      }
    },

    requestTimelineScrollToPosition(positionMs: number, smooth = false): void {
      if (!Number.isFinite(positionMs) || positionMs < 0) return
      this.timelineScrollRequest = {
        positionMs,
        smooth,
        id: nextTimelineScrollRequestId++
      }
    },

    /** Ask the timeline to scroll the given track row into the visible band. */
    requestRevealTrack(trackId: string, align: 'nearest' | 'bottom' = 'nearest'): void {
      if (!trackId) return
      this.timelineRevealTrackRequest = {
        trackId,
        align,
        id: nextTimelineRevealTrackRequestId++
      }
    },

    setTimelineSelection(selection: TimelineSelection | null): void {
      this.timelineSelection = selection
      if (selection === null) this.loopTimelineSelection = false
    },
    /** Apply snapshot state locally without echoing a PROJECT_SET_VIEW command. */
    applyTimelineSelectionView(
      selection: TimelineSelection | null,
      loopTimelineSelection: boolean
    ): void {
      this.timelineSelection =
        selection === null
          ? null
          : normaliseTimelineSelection(selection.startMs, selection.endMs)
      this.loopTimelineSelection =
        this.timelineSelection !== null && loopTimelineSelection
    },
    persistTimelineSelectionView(): void {
      sendBridge('PROJECT_SET_VIEW', {
        timelineSelection: this.timelineSelection,
        loopTimelineSelection: this.loopTimelineSelection
      })
    },
    setLoopTimelineSelection(loop: boolean): void {
      this.loopTimelineSelection = this.timelineSelection !== null && loop
    },
    /** Change the snap grid and persist it as non-dirty project view state. */
    setSnapGrid(grid: SnapGrid): void {
      if (this.snapGrid === grid) return
      this.snapGrid = grid
      sendBridge('PROJECT_SET_VIEW', { snapGrid: grid })
    },
    /** Apply snapshot state locally without echoing a PROJECT_SET_VIEW command. */
    applySnapGridView(grid: unknown): void {
      this.snapGrid = toSnapGrid(grid)
    },
    /** Flip Loop Selection and persist it; no-op without an active range. */
    toggleLoopTimelineSelection(): void {
      if (this.timelineSelection === null) return
      this.setLoopTimelineSelection(!this.loopTimelineSelection)
      this.persistTimelineSelectionView()
    },
    /**
     * Keep an active range on the same bars when the project tempo changes.
     *
     * A selection is a musical span — the chorus, the eight bars being looped — not a
     * stretch of wall-clock time, so it is scaled by `previousBpm / newBpm` exactly as
     * clip starts are. Left in milliseconds it slides off the material it was drawn
     * around the moment the tempo is edited, taking Loop Selection with it.
     *
     * Returns true when the range moved, so the caller can persist the new view state.
     */
    retimeTimelineSelectionForTempoChange(previousBpm: number, nextBpm: number): boolean {
      const selection = this.timelineSelection
      if (selection === null) return false
      if (!(previousBpm > 0) || !(nextBpm > 0) || previousBpm === nextBpm) return false
      const scale = previousBpm / nextBpm
      const next = normaliseTimelineSelection(selection.startMs * scale, selection.endMs * scale)
      if (next === null) return false
      // Assigned directly rather than through `setTimelineSelection`: retiming a range
      // is not the user redrawing it, so Loop Selection stays as they left it.
      this.timelineSelection = next
      return true
    },

    /** Repair an active range after reducing the project duration. */
    clampTimelineSelectionToDuration(durationMs: number): boolean {
      const nextSelection = clampTimelineSelectionToDuration(this.timelineSelection, durationMs)
      if (nextSelection === this.timelineSelection) return false
      this.setTimelineSelection(nextSelection)
      return true
    },

    /** Show another distinct parameter lane without changing its stored curve. */
    addTrackAutomationLane(trackId: string, paramId: AutomationParamId): void {
      const lanes = this.automationLanes[trackId] ?? []
      if (lanes.some((lane) => lane.paramId === paramId)) return
      this.automationLanes = {
        ...this.automationLanes,
        [trackId]: [...lanes, createAutomationLane(paramId)]
      }
      this.automationLaneRevision += 1
      this.persistTrackAutomationLaneView(trackId)
      // The new lane is appended to the bottom of the row, so a track near the
      // foot of the viewport would otherwise grow entirely off screen. Revealing
      // here covers every way a lane is opened rather than each call site.
      this.requestRevealTrack(trackId, 'bottom')
    },

    /** Hide one visible lane while retaining the backend-stored curve. */
    removeTrackAutomationLane(trackId: string, paramId: AutomationParamId): void {
      const lanes = this.automationLanes[trackId]
      if (!lanes) return
      const nextLanes = lanes.filter((lane) => lane.paramId !== paramId)
      const next = { ...this.automationLanes }
      if (nextLanes.length > 0) next[trackId] = nextLanes
      else delete next[trackId]
      this.automationLanes = next
      this.automationLaneRevision += 1
      this.persistTrackAutomationLaneView(trackId)
      if (
        this.selectedAutomationPoint?.trackId === trackId &&
        this.selectedAutomationPoint.paramId === paramId
      ) {
        this.selectedAutomationPoint = null
      }
    },

    /** Show one default lane when collapsed, or collapse the whole lane stack. */
    toggleTrackAutomationLanes(trackId: string): void {
      if (this.automationLanes[trackId]?.length) {
        const next = { ...this.automationLanes }
        delete next[trackId]
        this.automationLanes = next
        this.automationLaneRevision += 1
        this.persistTrackAutomationLaneView(trackId)
      } else {
        this.addTrackAutomationLane(trackId, 'filter')
      }
    },

    /** Toggle one parameter lane without disturbing the other visible lanes. */
    toggleTrackAutomationLane(trackId: string, paramId: AutomationParamId): void {
      if (this.automationLanes[trackId]?.some((lane) => lane.paramId === paramId)) {
        this.removeTrackAutomationLane(trackId, paramId)
      } else {
        this.addTrackAutomationLane(trackId, paramId)
      }
    },

    /** Change a lane parameter while preventing duplicate visible curves. */
    setTrackAutomationLaneParam(
      trackId: string,
      previousParamId: AutomationParamId,
      nextParamId: AutomationParamId
    ): void {
      const lanes = this.automationLanes[trackId]
      if (
        !lanes ||
        lanes.some(
          (lane) => lane.paramId === nextParamId && lane.paramId !== previousParamId
        )
      ) {
        return
      }
      this.automationLanes = {
        ...this.automationLanes,
        [trackId]: lanes.map((lane) =>
          lane.paramId === previousParamId ? { ...lane, paramId: nextParamId } : lane
        )
      }
      this.automationLaneRevision += 1
      this.persistTrackAutomationLaneView(trackId)
      if (
        this.selectedAutomationPoint?.trackId === trackId &&
        this.selectedAutomationPoint.paramId === previousParamId
      ) {
        this.selectedAutomationPoint = null
      }
    },

    /** Resize one visible lane while retaining all other lane heights. */
    setTrackAutomationLaneHeight(
      trackId: string,
      paramId: AutomationParamId,
      heightPx: number
    ): void {
      const lanes = this.automationLanes[trackId]
      if (!lanes) return
      this.automationLanes = {
        ...this.automationLanes,
        [trackId]: lanes.map((lane) =>
          lane.paramId === paramId
            ? { ...lane, heightPx: clampAutomationLaneHeight(heightPx) }
            : lane
        )
      }
      this.automationLaneRevision += 1
    },

    /** Commit the current visible lanes after a resize gesture finishes. */
    persistTrackAutomationLaneView(trackId: string): void {
      const lanes = this.automationLanes[trackId] ?? []
      sendBridge('TRACK_SET_AUTOMATION_LANE_VIEW', {
        trackId,
        lanes: lanes.map((lane) => ({ ...lane }))
      })
    },

    /** Restore persisted lane view state without echoing it back to the backend. */
    applyTrackAutomationLaneViews(views: Record<string, readonly AutomationLane[]>): void {
      const next: Record<string, AutomationLane[]> = {}
      for (const [trackId, lanes] of Object.entries(views)) {
        if (!trackId || lanes.length === 0) continue
        const seen = new Set<AutomationParamId>()
        const hydrated: AutomationLane[] = []
        for (const lane of lanes) {
          if (seen.has(lane.paramId)) continue
          seen.add(lane.paramId)
          hydrated.push({
            paramId: lane.paramId,
            heightPx: clampAutomationLaneHeight(lane.heightPx)
          })
        }
        if (hydrated.length > 0) next[trackId] = hydrated
      }
      this.automationLanes = next
      this.automationLaneRevision += 1
      if (
        this.selectedAutomationPoint &&
        !next[this.selectedAutomationPoint.trackId]?.some(
          (lane) => lane.paramId === this.selectedAutomationPoint?.paramId
        )
      ) {
        this.selectedAutomationPoint = null
      }
    },

    /** Copy a lane's curve to the clipboard for pasting into another track. */
    copyAutomationCurve(paramId: AutomationParamId, points: { timeMs: number; value: number }[]): void {
      this.automationClipboard = { paramId, points: points.map((p) => ({ ...p })) }
    },

    /** Track the breakpoint to be keyboard-nudged (set on grab, cleared otherwise). */
    setSelectedAutomationPoint(p: { trackId: string; paramId: AutomationParamId; index: number } | null): void {
      this.selectedAutomationPoint = p
    },

    requestTimelineZoom(action: TimelineZoomAction): void {
      this.timelineZoomRequest = {
        kind: 'step',
        action,
        id: nextTimelineZoomRequestId++
      }
    },

    /** Absolute zoom in px/sec; range is clamped by timeline geometry. */
    requestTimelineZoomTo(pxPerSecond: number): void {
      if (!Number.isFinite(pxPerSecond) || pxPerSecond <= 0) return
      this.timelineZoomRequest = {
        kind: 'absolute',
        pxPerSecond,
        id: nextTimelineZoomRequestId++
      }
    }
  }
})
