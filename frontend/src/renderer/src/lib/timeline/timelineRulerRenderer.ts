// Timeline ruler painting: background chrome, bar/beat/sub ticks, bar labels,
// markers, and the pinned header divider. World-space ticks translate on scroll.

import { type Ref, type ShallowRef } from 'vue'
import type { Application, Container, Graphics, Text } from 'pixi.js'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import {
  GRID_BAR,
  GRID_BEAT,
  GRID_SUB,
  LABEL_TICK_INSET_PX,
  MARKER,
  MIN_BAR_LABEL_SPACING_PX,
  MIN_BAR_SPACING_PX,
  MIN_TICK_SPACING_PX,
  MIN_TIME_LABEL_SPACING_PX,
  RULER_BG,
  RULER_HEIGHT,
  RULER_LABEL_HINT,
  RULER_TICK,
  SCROLLBAR_WIDTH,
  TRACK_HEADER_BG
} from './constants'
import type { GridGeometry } from './useGridGeometry'
import { barThinningStep, formatRulerTime, isBarKept, timeLabelStepSeconds, visibleSubRange } from './timelineWindow'

export interface TimelineRulerRendererDeps {
  app: ShallowRef<Application | null>
  rulerLayer: ShallowRef<Container | null>
  rulerTicksLayer: ShallowRef<Container | null>
  headersLayer: ShallowRef<Container | null>
  GraphicsCtor: ShallowRef<typeof Graphics | null>
  TextCtor: ShallowRef<typeof Text | null>
  geometry: Pick<GridGeometry, 'pxPerSecond' | 'headerWidth' | 'subsPerBeat' | 'subsPerBar'>
  scrollX: Ref<number>
  project: ReturnType<typeof useProjectStore>
  transport: ReturnType<typeof useTransportStore>
}

export function createTimelineRulerRenderer(deps: TimelineRulerRendererDeps) {
  const {
    app,
    rulerLayer,
    rulerTicksLayer,
    headersLayer,
    GraphicsCtor,
    TextCtor,
    geometry,
    scrollX,
    project,
    transport
  } = deps
  const { pxPerSecond, headerWidth, subsPerBeat, subsPerBar } = geometry
  const ui = useUiStore()

  function drawTimelineSelection(): void {
    const rulerTicks = rulerTicksLayer.value
    const G = GraphicsCtor.value
    const selection = ui.timelineSelection
    if (!rulerTicks || !G || !selection) return

    const startX = headerWidth() + (selection.startMs / 1000) * pxPerSecond.value
    const endX = headerWidth() + (selection.endMs / 1000) * pxPerSecond.value
    const range = new G()
    range.rect(startX, 0, endX - startX, RULER_HEIGHT).fill({ color: 0x0ea5e9, alpha: 0.2 })
    range
      .moveTo(startX + 0.5, 0)
      .lineTo(startX + 0.5, RULER_HEIGHT)
      .moveTo(endX - 0.5, 0)
      .lineTo(endX - 0.5, RULER_HEIGHT)
      .stroke({ color: 0x38bdf8, width: 1, alpha: 0.95 })
    rulerTicks.addChild(range)
  }

  function drawMarkers(): void {
    const rulerTicks = rulerTicksLayer.value
    const G = GraphicsCtor.value
    if (!rulerTicks || !G || project.markers.length === 0) return

    const markerW = 10
    const markerTop = 3
    const markerBottom = 15
    const markers = new G()
    for (const marker of project.markers) {
      const x = headerWidth() + (marker.positionMs / 1000) * pxPerSecond.value
      markers.poly([
        x - markerW / 2,
        markerTop,
        x + markerW / 2,
        markerTop,
        x,
        markerBottom
      ]).fill({ color: MARKER, alpha: 0.95 })
      markers
        .moveTo(x + 0.5, markerBottom)
        .lineTo(x + 0.5, RULER_HEIGHT - 1)
    }
    markers.stroke({ color: MARKER, width: 1, alpha: 0.8 })
    rulerTicks.addChild(markers)
  }

  /** Full-height header divider; playhead renders above it at t=0. */
  function drawHeaderDivider(): void {
    const a = app.value
    const headers = headersLayer.value
    const G = GraphicsCtor.value
    if (!a || !headers || !G) return
    const bottom = a.renderer.screen.height
    const divider = new G()
    divider
      .moveTo(headerWidth() - 0.5, 0)
      .lineTo(headerWidth() - 0.5, bottom)
      .stroke({ color: RULER_TICK, width: 1, alpha: 0.6 })
    headers.addChild(divider)
  }

  /** Ruler background and pinned header corner. */
  function drawRulerChrome(width: number): void {
    const ruler = rulerLayer.value
    const G = GraphicsCtor.value
    if (!ruler || !G) return

    const rightEdge = width - SCROLLBAR_WIDTH

    const bg = new G()
    bg.rect(0, 0, rightEdge, RULER_HEIGHT).fill(RULER_BG)
    bg.moveTo(0, RULER_HEIGHT - 0.5)
      .lineTo(rightEdge, RULER_HEIGHT - 0.5)
      .stroke({ color: RULER_TICK, width: 1, alpha: 0.6 })
    ruler.addChild(bg)

    // Pinned header corner above the track header column.
    const headerCorner = new G()
    headerCorner.rect(0, 0, headerWidth(), RULER_HEIGHT).fill(TRACK_HEADER_BG)
    ruler.addChild(headerCorner)
  }

  /** Bar/beat/sub ticks drawn in world coordinates for translate-only scroll. */
  function drawRulerTicks(width: number): void {
    const rulerTicks = rulerTicksLayer.value
    const G = GraphicsCtor.value
    const T = TextCtor.value
    if (!rulerTicks || !G) return

    if (project.tracks.length === 0) return

    const rightEdge = width - SCROLLBAR_WIDTH

    const pxPerBeat = (60 / transport.bpm) * pxPerSecond.value
    const pxPerSub = pxPerBeat / subsPerBeat.value
    const subsPerBarNow = subsPerBar.value
    const pxPerBar = (subsPerBarNow / subsPerBeat.value) * pxPerBeat

    // Project extent in subdivisions, used as the clamp ceiling for the band.
    const viewWidth = rightEdge - headerWidth()
    const projectPx = (project.durationMs / 1000) * pxPerSecond.value
    const lastSub = Math.ceil((projectPx + viewWidth) / pxPerSub)
    // Window to the visible band: at high zoom a long project spans thousands of
    // ticks/labels, almost all off-screen. Horizontal scroll rebuilds the band.
    const { first: firstSub, last: lastVisibleSub } = visibleSubRange(
      scrollX.value,
      viewWidth,
      pxPerSub,
      lastSub
    )

    // Zoomed far out the fine tiers would draw as a solid smear, so tiers
    // closer than the minimum spacing are suppressed and bars — the anchor
    // tier — thin by displayed bar number instead. The band loop strides by
    // the finest tier actually drawn, so a suppressed sub tier can't iterate
    // thousands of sub-pixel subdivisions per rebuild.
    const drawSubs = pxPerSub >= MIN_TICK_SPACING_PX
    const drawBeats = pxPerBeat >= MIN_TICK_SPACING_PX
    const barCounterStart = project.barCounterStart
    const barTickStep = barThinningStep(pxPerBar, MIN_BAR_SPACING_PX)
    const barLabelStep = barThinningStep(pxPerBar, MIN_BAR_LABEL_SPACING_PX)
    const stride = drawSubs ? 1 : drawBeats ? subsPerBeat.value : subsPerBarNow
    // Preferences > Timeline > "Show time on the ruler" swaps bar numbers for clock labels; its
    // labelled ticks replace the bar tier so every tall tick is readable.
    const timeScale = ui.rulerShowsTime
    const isLabelledBar = (barIndex: number): boolean =>
      isBarKept(barIndex, barLabelStep)

    const subTicks = new G()
    const beatTicks = new G()
    const barTicks = new G()
    // Labelled ticks run the full ruler height so each label hangs beside its own tick.
    const labelTicks = new G()

    for (let s = Math.ceil(firstSub / stride) * stride; s <= lastVisibleSub; s += stride) {
      const x = headerWidth() + s * pxPerSub + 0.5
      const barIndex = s / subsPerBarNow
      const onBar = !timeScale && s % subsPerBarNow === 0
      if (onBar && isLabelledBar(barIndex)) {
        labelTicks.moveTo(x, 0).lineTo(x, RULER_HEIGHT - 1)
        continue
      }
      const isBar = onBar && isBarKept(barIndex, barTickStep)
      const isBeat = drawBeats && s % subsPerBeat.value === 0
      const tickH = isBar ? 14 : isBeat ? 10 : 5
      const target = isBar ? barTicks : isBeat ? beatTicks : subTicks
      if (!isBar && !isBeat && !drawSubs) continue
      target.moveTo(x, RULER_HEIGHT - tickH).lineTo(x, RULER_HEIGHT - 1)
    }
    subTicks.stroke({ color: GRID_SUB, width: 1, alpha: 0.9 })
    beatTicks.stroke({ color: GRID_BEAT, width: 1, alpha: 0.95 })
    barTicks.stroke({ color: GRID_BAR, width: 1, alpha: 1.0 })
    labelTicks.stroke({ color: GRID_BAR, width: 1, alpha: 1.0 })
    rulerTicks.addChild(subTicks)
    rulerTicks.addChild(beatTicks)
    rulerTicks.addChild(barTicks)
    rulerTicks.addChild(labelTicks)

    // Bar labels: barCounterStart is the first bar's number (default 1; 0 or lower for lead-in).
    // Zoomed out, labels thin to round bar numbers (see `isBarKept`) so they never cramp.
    if (!T) return
    // Labels hang to the right of their tick, so the one at the timeline origin
    // is never centred under the pinned header corner and clipped.
    const addLabel = (text: string, x: number): void => {
      const label = new T({
        text,
        style: {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 10,
          fill: RULER_LABEL_HINT
        }
      })
      label.x = Math.round(x + LABEL_TICK_INSET_PX)
      label.y = 0
      rulerTicks.addChild(label)
    }

    if (!timeScale) {
      const firstLabelSub = Math.ceil(firstSub / subsPerBarNow) * subsPerBarNow
      for (let s = firstLabelSub; s <= lastVisibleSub; s += subsPerBarNow) {
        const barIndex = s / subsPerBarNow
        if (!isLabelledBar(barIndex)) continue
        const x = headerWidth() + s * pxPerSub + 0.5
        addLabel(String(barIndex + barCounterStart), x)
      }
      return
    }

    const pxPerSec = pxPerSecond.value
    const stepSec = timeLabelStepSeconds(pxPerSec, MIN_TIME_LABEL_SPACING_PX)
    const firstSec = Math.ceil((firstSub * pxPerSub) / pxPerSec / stepSec) * stepSec
    const lastSec = (lastVisibleSub * pxPerSub) / pxPerSec
    const timeTicks = new G()
    for (let t = firstSec; t <= lastSec; t += stepSec) {
      const x = headerWidth() + t * pxPerSec + 0.5
      timeTicks.moveTo(x, 0).lineTo(x, RULER_HEIGHT - 1)
      addLabel(formatRulerTime(t), x)
    }
    timeTicks.stroke({ color: GRID_BAR, width: 1, alpha: 1.0 })
    rulerTicks.addChild(timeTicks)
  }

  return { drawRulerChrome, drawRulerTicks, drawMarkers, drawTimelineSelection, drawHeaderDivider }
}
