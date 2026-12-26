// PixiJS scene drawing for the timeline canvas.
// Thin orchestrator: owns the redraw lifecycle and scroll translation, delegating
// ruler, track-area, and playhead painting to focused sibling renderers. Hit
// regions are host-owned.

import { onScopeDispose, ref, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { Application, Container, Graphics, Mesh, MeshGeometry, Text, Texture } from 'pixi.js'
import { useProjectStore } from '@/stores/projectStore'
import { reportFirstTimelinePaint } from '@/lib/timeline/projectOpenPaintProbe'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import { log } from '@/lib/log'
import { RULER_HEIGHT, SCROLLBAR_WIDTH } from './constants'
import type { ClipHitRegion } from './useDragHandlers'
import type { DropPreview } from './useDropZone'
import type { GridGeometry } from './useGridGeometry'
import { createClipRenderer } from './clipRenderer'
import { createTimelineRulerRenderer } from './timelineRulerRenderer'
import { createTimelineTracksRenderer } from './timelineTracksRenderer'
import { createTimelinePlayheadRenderer } from './timelinePlayheadRenderer'
import { exceedsRebuildThreshold, horizontalBandOrigin, scrollRebuildNeeded } from './timelineWindow'
import type { RedrawReason } from './useRedrawScheduler'
import { createTimelineSceneResources } from './timeline-scene-resources'

export interface TimelineDrawingOptions {
  app: ShallowRef<Application | null>
  rulerLayer: ShallowRef<Container | null>
  rulerTicksLayer: ShallowRef<Container | null>
  tracksLayer: ShallowRef<Container | null>
  headersLayer: ShallowRef<Container | null>
  playheadLayer: ShallowRef<Container | null>
  GraphicsCtor: ShallowRef<typeof Graphics | null>
  TextCtor: ShallowRef<typeof Text | null>
  MeshCtor: ShallowRef<typeof Mesh | null>
  MeshGeometryCtor: ShallowRef<typeof MeshGeometry | null>
  whiteTexture: ShallowRef<Texture | null>
  geometry: GridGeometry
  scrollX: Ref<number>
  scrollY: Ref<number>
  showScrollbar: ComputedRef<boolean>
  maxScrollX: ComputedRef<number>
  trackAreaHeight: ComputedRef<number>
  tracksContentHeight: ComputedRef<number>
  /** Clamps `scrollX/Y` to valid range; returns true iff anything moved. */
  clampScroll: () => boolean
  /** Output sink for clip hit-test rectangles. */
  clipHitRegions: ClipHitRegion[]
  /** From `useDragHandlers` — true while the user is dragging the playhead. */
  isDraggingPlayhead: Ref<boolean>
  /** From `useDropZone` — current drag-hover landing rectangle (or null). */
  dropPreview: Ref<DropPreview | null>
}

export interface TimelineDrawing {
  /** Full repaint for content, zoom, BPM, or viewport changes; not per frame. */
  redraw: (reason?: RedrawReason) => void
  /** O(1) layer translation for scroll; no Pixi nodes are rebuilt. */
  applyScroll: () => void
  /** Repaint without advancing follow. */
  updatePlayhead: () => void
  advanceFrame: FrameRequestCallback
  displayPositionMs: () => number
  scrollRebuildNeeded: () => ReturnType<typeof scrollRebuildNeeded>
}

export function useTimelineDrawing(opts: TimelineDrawingOptions): TimelineDrawing {
  const project = useProjectStore()
  const transport = useTransportStore()
  const ui = useUiStore()
  const {
    app,
    rulerLayer,
    rulerTicksLayer,
    tracksLayer,
    headersLayer,
    playheadLayer,
    GraphicsCtor,
    TextCtor,
    MeshCtor,
    MeshGeometryCtor,
    whiteTexture,
    geometry,
    scrollX,
    scrollY,
    showScrollbar,
    trackAreaHeight,
    tracksContentHeight,
    clampScroll,
    clipHitRegions,
    isDraggingPlayhead,
    dropPreview
  } = opts
  const { pxPerSecond, headerWidth } = geometry
  const sceneResources = createTimelineSceneResources()
  watch(tracksLayer, () => sceneResources.dispose(), { flush: 'sync' })
  onScopeDispose(() => sceneResources.dispose())
  const clipRenderer = createClipRenderer({
    sceneResources,
    tracksLayer,
    GraphicsCtor,
    TextCtor,
    MeshCtor,
    MeshGeometryCtor,
    whiteTexture,
    geometry,
    clipHitRegions
  })
  const bandOrigin = ref(Number.NaN)
  let builtScrollY = Number.NaN
  const rulerRenderer = createTimelineRulerRenderer({
    app,
    rulerLayer,
    rulerTicksLayer,
    headersLayer,
    GraphicsCtor,
    TextCtor,
    geometry,
    scrollX: bandOrigin,
    project,
    transport
  })
  const tracksRenderer = createTimelineTracksRenderer({
    app,
    tracksLayer,
    headersLayer,
    GraphicsCtor,
    geometry,
    scrollX: bandOrigin,
    scrollY,
    trackAreaHeight,
    tracksContentHeight,
    project,
    transport,
    clipRenderer
  })
  const playheadRenderer = createTimelinePlayheadRenderer({
    app,
    playheadLayer,
    GraphicsCtor,
    geometry,
    scrollX,
    scrollY,
    showScrollbar,
    trackAreaHeight,
    tracksContentHeight,
    clampScroll,
    isDraggingPlayhead,
    dropPreview,
    project,
    transport,
    ui
  })

  let redrawCount = 0
  let lastRedrawStats = {
    rows: 0,
    clips: 0,
    durationMs: 0,
    rulerMs: 0,
    tracksMs: 0,
    columns: 0,
    lanes: 0,
    graphics: 0,
    rects: 0,
    meshes: 0
  }

  function translateLayers(): void {
    const tracks = tracksLayer.value
    const rulerTicks = rulerTicksLayer.value
    if (!tracks || !rulerTicks) return
    // Round scroll to keep 1 px waveform columns and ruler ticks crisp.
    const sx = Math.round(scrollX.value)
    tracks.x = -sx
    tracksRenderer.translateRows(-Math.round(scrollY.value))
    rulerTicks.x = -sx
  }

  function applyScroll(): void {
    translateLayers()
    playheadRenderer.updatePlayhead()
  }

  function advanceFrame(now: number): void {
    playheadRenderer.advanceFrame(now)
    const tracks = tracksLayer.value
    const a = app.value
    if (!tracks || !a) return
    clipRenderer.advanceWarpSpinners(
      now, headerWidth() - tracks.x, RULER_HEIGHT - tracks.y,
      a.renderer.screen.width - SCROLLBAR_WIDTH - tracks.x,
      RULER_HEIGHT + trackAreaHeight.value - tracks.y
    )
  }

  /** Width of the scrollable content area (excludes the pinned header column). */
  function viewportWidth(): number {
    const a = app.value
    if (!a) return 0
    return a.renderer.screen.width - SCROLLBAR_WIDTH - headerWidth()
  }

  function redraw(reason: RedrawReason = 'content'): void {
    const redrawStart = performance.now()
    const a = app.value
    const ruler = rulerLayer.value
    const rulerTicks = rulerTicksLayer.value
    const tracks = tracksLayer.value
    const headers = headersLayer.value
    if (!a || !ruler || !rulerTicks || !tracks || !headers) return

    sceneResources.clearLayer(ruler)
    sceneResources.clearLayer(rulerTicks)
    sceneResources.clearLayer(tracks)
    sceneResources.clearLayer(headers)
    clipHitRegions.length = 0
    // Pooled clip graphics were just detached above; reset the pool so the next
    // frame reuses them instead of allocating fresh Graphics per clip.
    clipRenderer.beginFrame(reason)
    if (reason === 'content') bandOrigin.value = scrollX.value
    else if (exceedsRebuildThreshold(scrollX.value, bandOrigin.value, viewportWidth())) {
      bandOrigin.value = horizontalBandOrigin(scrollX.value, bandOrigin.value, viewportWidth())
    }
    builtScrollY = scrollY.value

    // `screen.width` is Pixi's CSS-pixel drawing width, independent of DPR.
    const width = a.renderer.screen.width

    const rulerStart = performance.now()
    rulerRenderer.drawRulerChrome(width)
    rulerRenderer.drawTimelineSelection()
    rulerRenderer.drawRulerTicks(width)
    rulerRenderer.drawMarkers()
    const tracksStart = performance.now()
    const trackStats = tracksRenderer.drawTracks(width)
    const tracksEnd = performance.now()
    rulerRenderer.drawHeaderDivider()

    // Full redraws reset layer transforms, so reapply current scroll.
    translateLayers()
    const waveStats = clipRenderer.getFrameStats()
    lastRedrawStats = {
      ...lastRedrawStats,
      rows: trackStats.rows,
      clips: trackStats.clips,
      durationMs: performance.now() - redrawStart,
      rulerMs: tracksStart - rulerStart,
      tracksMs: tracksEnd - tracksStart,
      columns: waveStats.columns,
      lanes: waveStats.lanes,
      graphics: waveStats.graphics,
      rects: waveStats.rects,
      meshes: waveStats.meshes
    }
    ++redrawCount
    reportFirstTimelinePaint(lastRedrawStats.rows, lastRedrawStats.clips)
    if (redrawCount % 20 === 0 || lastRedrawStats.durationMs > 16) {
      log.debug(
        'perf.timeline',
        `redraw#${redrawCount} ms=${lastRedrawStats.durationMs.toFixed(2)} ` +
          `(ruler=${lastRedrawStats.rulerMs.toFixed(2)} tracks=${lastRedrawStats.tracksMs.toFixed(2)}) ` +
          `rows=${lastRedrawStats.rows} clips=${lastRedrawStats.clips} ` +
          `totalClips=${Object.keys(project.clips).length} ` +
          `waveCols=${lastRedrawStats.columns} rects=${lastRedrawStats.rects} lanes=${lastRedrawStats.lanes} ` +
          `meshes=${lastRedrawStats.meshes} gfx=${lastRedrawStats.graphics} pxPerSecond=${pxPerSecond.value.toFixed(2)}`
      )
    }
  }

  return {
    redraw,
    applyScroll,
    updatePlayhead: playheadRenderer.updatePlayhead,
    advanceFrame,
    displayPositionMs: playheadRenderer.displayPositionMs,
    scrollRebuildNeeded: () => scrollRebuildNeeded(
      scrollX.value, scrollY.value, bandOrigin.value, builtScrollY, viewportWidth()
    )
  }
}
