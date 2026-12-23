// Timeline ruler painting: background chrome, bar/beat/sub ticks, bar labels,
// markers, and the pinned header divider. World-space ticks translate on scroll.

import { type Ref, type ShallowRef } from 'vue'
import type { Application, Container, Graphics, Text } from 'pixi.js'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import {
  LABEL_TICK_INSET_PX,
  MIN_BAR_LABEL_SPACING_PX,
  MIN_BAR_SPACING_PX,
  MIN_TIME_LABEL_SPACING_PX,
  RULER_HEIGHT,
  SCROLLBAR_WIDTH,
  TIMELINE_THEME
} from './constants'
import type { GridGeometry } from './useGridGeometry'
import { barThinningStep, formatRulerTime, timeLabelStepSeconds } from './timelineWindow'
import { computeGridBand, firstStrideSub, gridTierAt, type GridBand } from './timelineGridBand'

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
      .stroke({ color: TIMELINE_THEME[ui.theme].accent, width: 1, alpha: 0.95 })
    rulerTicks.addChild(range)
  }

  function drawMarkers(): void {
    const { marker: markerColour } = TIMELINE_THEME[ui.theme]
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
      ]).fill({ color: markerColour, alpha: 0.95 })
      markers
        .moveTo(x + 0.5, markerBottom)
        .lineTo(x + 0.5, RULER_HEIGHT - 1)
    }
    markers.stroke({ color: markerColour, width: 1, alpha: 0.8 })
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
      .stroke({ color: TIMELINE_THEME[ui.theme].divider, width: 1, alpha: 0.6 })
    headers.addChild(divider)
  }

  /** Ruler background and pinned header corner. */
  function drawRulerChrome(width: number): void {
    const ruler = rulerLayer.value
    const G = GraphicsCtor.value
    if (!ruler || !G) return

    const rightEdge = width - SCROLLBAR_WIDTH

    const bg = new G()
    const theme = TIMELINE_THEME[ui.theme]
    bg.rect(0, 0, rightEdge, RULER_HEIGHT).fill(theme.panel)
    bg.moveTo(0, RULER_HEIGHT - 0.5)
      .lineTo(rightEdge, RULER_HEIGHT - 0.5)
      .stroke({ color: theme.divider, width: 1, alpha: 0.6 })
    ruler.addChild(bg)

    // Pinned header corner above the track header column.
    const headerCorner = new G()
    headerCorner.rect(0, 0, headerWidth(), RULER_HEIGHT).fill(theme.panel)
    ruler.addChild(headerCorner)
  }

  /**
   * Full-height ticks, each with a label hanging to its right so the label at
   * the timeline origin is never centred under the pinned header corner.
   */
  function drawLabelledTicks(labels: { text: string; x: number }[]): void {
    const rulerTicks = rulerTicksLayer.value
    const G = GraphicsCtor.value
    const T = TextCtor.value
    if (!rulerTicks || !G) return

    const theme = TIMELINE_THEME[ui.theme]
    const ticks = new G()
    for (const { text, x } of labels) {
      ticks.moveTo(x, 0).lineTo(x, RULER_HEIGHT - 1)
      if (!T) continue
      const label = new T({
        text,
        style: {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 10,
          fill: theme.label
        }
      })
      label.x = Math.round(x + LABEL_TICK_INSET_PX)
      label.y = 0
      rulerTicks.addChild(label)
    }
    ticks.stroke({ color: theme.bar, width: 1, alpha: 1.0 })
    rulerTicks.addChild(ticks)
  }

  /** Bar numbers, thinned to round bars when zoomed out. `barCounterStart` is the first bar's number. */
  function barLabels(band: GridBand, labelStep: number): { text: string; x: number }[] {
    const labels: { text: string; x: number }[] = []
    const firstBar = Math.ceil(band.firstSub / band.subsPerBar / labelStep) * labelStep
    for (let bar = firstBar; bar * band.subsPerBar <= band.lastSub; bar += labelStep) {
      labels.push({
        text: String(bar + project.barCounterStart),
        x: headerWidth() + bar * band.subsPerBar * band.pxPerSub + 0.5
      })
    }
    return labels
  }

  /** Clock-time labels at round intervals, independent of the bar grid. */
  function timeLabels(band: GridBand): { text: string; x: number }[] {
    const labels: { text: string; x: number }[] = []
    const pxPerSec = pxPerSecond.value
    const stepSec = timeLabelStepSeconds(pxPerSec, MIN_TIME_LABEL_SPACING_PX)
    const firstSec = Math.ceil((band.firstSub * band.pxPerSub) / pxPerSec / stepSec) * stepSec
    const lastSec = (band.lastSub * band.pxPerSub) / pxPerSec
    for (let t = firstSec; t <= lastSec; t += stepSec) {
      labels.push({ text: formatRulerTime(t), x: headerWidth() + t * pxPerSec + 0.5 })
    }
    return labels
  }

  /** Bar/beat/sub ticks and labels drawn in world coordinates for translate-only scroll. */
  function drawRulerTicks(width: number): void {
    const rulerTicks = rulerTicksLayer.value
    const G = GraphicsCtor.value
    if (!rulerTicks || !G) return

    if (project.tracks.length === 0) return

    const band = computeGridBand({
      bpm: transport.bpm,
      pxPerSecond: pxPerSecond.value,
      subsPerBeat: subsPerBeat.value,
      subsPerBar: subsPerBar.value,
      scrollX: scrollX.value,
      viewWidth: width - SCROLLBAR_WIDTH - headerWidth(),
      projectDurationMs: project.durationMs
    })

    // With elapsed time selected, clock labels replace the bar tier, so
    // no bar ticks are drawn. Otherwise labelled bars are drawn by
    // `drawLabelledTicks` and the remaining kept bars get the tall tick here.
    const showTime = ui.rulerShowsTime
    const barTickStep = showTime ? 0 : barThinningStep(band.pxPerBar, MIN_BAR_SPACING_PX)
    const barLabelStep = barThinningStep(band.pxPerBar, MIN_BAR_LABEL_SPACING_PX)

    const ticks = { bar: new G(), beat: new G(), sub: new G() }
    const tickHeight = { bar: 14, beat: 10, sub: 5 }
    for (let s = firstStrideSub(band); s <= band.lastSub; s += band.stride) {
      const tier = gridTierAt(band, s, barTickStep)
      if (!tier) continue
      if (tier === 'bar' && (s / band.subsPerBar) % barLabelStep === 0) continue
      const x = headerWidth() + s * band.pxPerSub + 0.5
      ticks[tier].moveTo(x, RULER_HEIGHT - tickHeight[tier]).lineTo(x, RULER_HEIGHT - 1)
    }
    const theme = TIMELINE_THEME[ui.theme]
    ticks.sub.stroke({ color: theme.sub, width: 1, alpha: 0.9 })
    ticks.beat.stroke({ color: theme.beat, width: 1, alpha: 0.95 })
    ticks.bar.stroke({ color: theme.bar, width: 1, alpha: 1.0 })
    rulerTicks.addChild(ticks.sub)
    rulerTicks.addChild(ticks.beat)
    rulerTicks.addChild(ticks.bar)

    drawLabelledTicks(showTime ? timeLabels(band) : barLabels(band, barLabelStep))
  }

  return { drawRulerChrome, drawRulerTicks, drawMarkers, drawTimelineSelection, drawHeaderDivider }
}
