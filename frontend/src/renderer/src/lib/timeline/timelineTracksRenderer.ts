// Timeline track-area painting: world-space grid lines, virtualized row
// backgrounds, pinned per-track headers, and delegated clip rendering.

import { type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { Application, Container, Graphics } from 'pixi.js'
import {
  useProjectStore,
  TRACK_PALETTE,
  SILENCED_TRACK_PALETTE,
  isTrackSilenced
} from '@/stores/projectStore'
import { trackStaticAutomationValue } from '@/stores/projectTrackActions'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import {
  MIN_BAR_SPACING_PX,
  RULER_HEIGHT,
  SCROLLBAR_WIDTH,
  TIMELINE_THEME,
  type TimelineTheme
} from './constants'
import { buildTrackRowLayout } from './trackLayout'
import { createTrackClipIndex } from './trackClipIndex'
import { drawAutomationLane } from './automationLaneRenderer'
import { makeLaneHeightOf } from '@/lib/automation/laneLayout'
import type { GridGeometry } from './useGridGeometry'
import type { createClipRenderer } from './clipRenderer'
import { barThinningStep, horizontalOverscanPx, VERTICAL_OVERSCAN_PX } from './timelineWindow'
import { computeGridBand, firstStrideSub, gridTierAt } from './timelineGridBand'

export interface TimelineTracksRendererDeps {
  app: ShallowRef<Application | null>
  tracksLayer: ShallowRef<Container | null>
  headersLayer: ShallowRef<Container | null>
  GraphicsCtor: ShallowRef<typeof Graphics | null>
  geometry: Pick<GridGeometry, 'pxPerSecond' | 'headerWidth' | 'subsPerBeat' | 'subsPerBar'>
  scrollX: Ref<number>
  scrollY: Ref<number>
  trackAreaHeight: ComputedRef<number>
  tracksContentHeight: ComputedRef<number>
  project: ReturnType<typeof useProjectStore>
  transport: ReturnType<typeof useTransportStore>
  clipRenderer: ReturnType<typeof createClipRenderer>
}

export function createTimelineTracksRenderer(deps: TimelineTracksRendererDeps) {
  const {
    app,
    tracksLayer,
    headersLayer,
    GraphicsCtor,
    geometry,
    scrollX,
    scrollY,
    trackAreaHeight,
    tracksContentHeight,
    project,
    transport,
    clipRenderer
  } = deps
  const { pxPerSecond, headerWidth, subsPerBeat, subsPerBar } = geometry
  const clipsInBand = createTrackClipIndex(() => project.clips, () => transport.bpm)
  let headerEdges: Graphics | null = null

  function translateRows(y: number): void {
    if (tracksLayer.value) tracksLayer.value.y = y
    if (headerEdges && !headerEdges.destroyed) headerEdges.y = y
  }

  /** Full-height grid lines in world coordinates for translate-only scroll. */
  function drawGrid(width: number, theme: TimelineTheme): void {
    const tracks = tracksLayer.value
    const G = GraphicsCtor.value
    if (!tracks || !G) return

    if (project.tracks.length === 0) return

    const rightEdge = width - SCROLLBAR_WIDTH
    const gridLeft = headerWidth()
    const gridTop = RULER_HEIGHT
    // Span the full stacked track height (not just the visible band) so rows
    // scrolled into view below the first viewport still sit on the grid; when
    // the stack is shorter than the viewport the grid still fills the band.
    const gridBottom = RULER_HEIGHT + Math.max(trackAreaHeight.value, tracksContentHeight.value)
    if (gridBottom <= gridTop || rightEdge <= gridLeft) return

    // Same band and density rules as the ruler ticks.
    const band = computeGridBand({
      bpm: transport.bpm,
      pxPerSecond: pxPerSecond.value,
      subsPerBeat: subsPerBeat.value,
      subsPerBar: subsPerBar.value,
      scrollX: scrollX.value,
      viewWidth: rightEdge - gridLeft,
      projectDurationMs: project.durationMs
    })
    const barStep = barThinningStep(band.pxPerBar, MIN_BAR_SPACING_PX)

    const lines = { bar: new G(), beat: new G(), sub: new G() }
    for (let s = firstStrideSub(band); s <= band.lastSub; s += band.stride) {
      const tier = gridTierAt(band, s, barStep)
      if (!tier) continue
      const x = gridLeft + s * band.pxPerSub + 0.5
      lines[tier].moveTo(x, gridTop).lineTo(x, gridBottom)
    }
    const { sub: subLines, beat: beatLines, bar: barLines } = lines
    subLines.stroke({ color: theme.sub, width: 1, alpha: 0.5 })
    beatLines.stroke({ color: theme.beat, width: 1, alpha: 0.7 })
    barLines.stroke({ color: theme.bar, width: 1, alpha: 0.95 })

    tracks.addChild(subLines)
    tracks.addChild(beatLines)
    tracks.addChild(barLines)
  }

  /** Paint visible rows, headers, grid, and clips. Returns counts for stats. */
  function drawTracks(width: number): { rows: number; clips: number } {
    const a = app.value
    const tracksL = tracksLayer.value
    const headers = headersLayer.value
    const G = GraphicsCtor.value
    if (!a || !tracksL || !headers || !G) return { rows: 0, clips: 0 }

    const rightEdge = width - SCROLLBAR_WIDTH
    const bandTop = RULER_HEIGHT + scrollY.value - VERTICAL_OVERSCAN_PX
    const bandBottom = RULER_HEIGHT + scrollY.value + trackAreaHeight.value + VERTICAL_OVERSCAN_PX
    const ui = useUiStore()
    const theme = TIMELINE_THEME[ui.theme]

    // Pinned header-column bg sits under per-track headers.
    const headerColumnBg = new G()
    headerColumnBg
      .rect(0, 0, headerWidth(), a.renderer.screen.height)
      .fill(theme.panel)
    headers.addChildAt(headerColumnBg, 0)
    headerEdges = new G()

    // Pass 1: visible row backgrounds and pinned per-track headers.
    const tracks = project.tracks
    const viewWidth = rightEdge - headerWidth()
    const projectPx = (project.durationMs / 1000) * pxPerSecond.value
    const worldRowRight = headerWidth() + projectPx + viewWidth
    // Horizontal virtualization: build clip geometry only within the visible
    // viewport plus half a viewport of overscan each side, so redraw cost scales
    // with the viewport — not the whole project × zoom. Horizontal scroll fires a
    // coalesced redraw to re-centre this band (mirroring vertical scroll); the
    // overscan covers the small distance scrolled before that redraw lands.
    const overscan = horizontalOverscanPx(viewWidth)
    const worldLeft = Math.max(0, scrollX.value + headerWidth() - overscan)
    const worldRight = scrollX.value + rightEdge + overscan
    const rowLayout = buildTrackRowLayout(tracks, makeLaneHeightOf())
    const visibleRows: {
      track: (typeof tracks)[number]
      worldY: number
      rowHeight: number
      clipHeight: number
    }[] = []
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i]
      if (!track) continue
      const slot = rowLayout[i]
      if (!slot) continue
      const worldY = slot.top
      const rowHeight = slot.height
      if (worldY + rowHeight <= bandTop) continue
      if (worldY >= bandBottom) break

      // Header-column bg masks the row's left edge.
      const rowBg = new G()
      rowBg.rect(0, worldY, worldRowRight, rowHeight).fill(theme.panel)
      tracksL.addChild(rowBg)

      // Selected-track highlight sits above row bg but below grid and clips.
      if (project.selectedTrackId === track.id) {
        const palette = TRACK_PALETTE[track.colorIndex % TRACK_PALETTE.length]!
        const highlight = new G()
        highlight
          .rect(1, worldY + 1, worldRowRight - 2, rowHeight - 2)
          .stroke({ color: palette.border, width: 2, alpha: 0.9 })
        tracksL.addChild(highlight)
      }

      headerEdges.moveTo(headerWidth() - 0.5, worldY).lineTo(headerWidth() - 0.5, worldY + rowHeight)

      visibleRows.push({ track, worldY, rowHeight, clipHeight: slot.clipHeight })
    }
    headers.addChild(headerEdges.stroke({ color: theme.divider, width: 1, alpha: 0.6 }))

    const selection = ui.timelineSelection
    if (selection) {
      const selectionX = headerWidth() + (selection.startMs / 1000) * pxPerSecond.value
      const selectionWidth =
        ((selection.endMs - selection.startMs) / 1000) * pxPerSecond.value
      const selectionOverlay = new G()
      selectionOverlay
        .rect(
          selectionX,
          RULER_HEIGHT,
          selectionWidth,
          Math.max(trackAreaHeight.value, tracksContentHeight.value)
        )
        .fill({ color: 0x0ea5e9, alpha: 0.1 })
      tracksL.addChild(selectionOverlay)
    }

    drawGrid(width, theme)

    let visibleClipCount = 0
    const anySoloed = project.anySoloed
    const headerW = headerWidth()
    const leftMs = ((worldLeft - headerW) * 1000) / pxPerSecond.value
    const rightMs = ((worldRight - headerW) * 1000) / pxPerSecond.value
    for (const { track, worldY, rowHeight, clipHeight } of visibleRows) {
      const lanes = ui.automationLanes[track.id] ?? []
      // A silenced track's clips are painted from the dimmed table so they read
      // as present-but-not-playing at a glance, matching the track header.
      const paletteTable = isTrackSilenced(track, anySoloed)
        ? SILENCED_TRACK_PALETTE[ui.theme]
        : TRACK_PALETTE
      const trackPalette = paletteTable[track.colorIndex % paletteTable.length]!
      const { paintOrder, byStart, repeatOwners } = clipsInBand(track, leftMs, rightMs)
      for (const clip of paintOrder) {
        const palette =
          typeof clip.colorIndex === 'number'
            ? paletteTable[clip.colorIndex % paletteTable.length]!
            : trackPalette
        clipRenderer.drawClip(
          clip, worldY, clipHeight, palette, worldLeft, worldRight, track.pan ?? 0, repeatOwners.has(clip.id)
        )
        ++visibleClipCount
      }
      // Overlap hatch sits above the clip blocks; crossfade curves above that.
      clipRenderer.drawClipOverlaps(byStart, worldY, clipHeight, worldLeft, worldRight)
      // Crossfade overlays sit above both partner clips.
      clipRenderer.drawTrackTransitions(track, worldY, clipHeight, worldLeft, worldRight)
      // Beat Repeat regions sit above the source clips they capture from.
      clipRenderer.drawTrackBeatRepeats(track, worldY, clipHeight, worldLeft, worldRight)
      // Turntable-brake tail overlay sits above the clip body.
      clipRenderer.drawClipBrakes(paintOrder, worldY, clipHeight, worldLeft, worldRight)
      // Turntable-backspin tail overlay (reverse rewind) sits above the clip body.
      clipRenderer.drawClipBackspins(paintOrder, worldY, clipHeight, worldLeft, worldRight)
      // Automation lanes occupy the reserved strips below the clips when shown.
      if (lanes.length > 0 && rowHeight > clipHeight) {
        const tracks = tracksLayer.value
        const G = GraphicsCtor.value
        if (tracks && G) {
          let laneOffset = 0
          for (const lane of lanes) {
            drawAutomationLane(
              tracks,
              G,
              theme,
              lane.paramId,
              track.automation?.[lane.paramId],
              worldY,
              clipHeight,
              laneOffset,
              lane.heightPx,
              headerW,
              pxPerSecond.value,
              leftMs,
              rightMs,
              trackStaticAutomationValue(track, lane.paramId),
              ui.selectedAutomationPoint?.trackId === track.id && ui.selectedAutomationPoint.paramId === lane.paramId
                ? ui.selectedAutomationPoint.index : undefined
            )
            laneOffset += lane.heightPx
          }
        }
      }
    }
    return { rows: visibleRows.length, clips: visibleClipCount }
  }

  return { drawTracks, translateRows }
}
