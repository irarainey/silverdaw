// Clip rendering for timeline blocks, waveforms, beat markers, badges, and transitions.

import { type ShallowRef } from 'vue'
import type { Container, Graphics, Text } from 'pixi.js'
import {
  effectiveClipDurationMs,
  effectiveClipTempoRatio,
  isClipTempoWarpActive,
  useProjectStore,
  type Clip,
  TRACK_PALETTE,
  PEAKS_PER_SECOND
} from '@/stores/projectStore'
import { useLibraryStore, libraryItemSourceBpm } from '@/stores/libraryStore'
import { clipTimelineBeatSpacingMs, firstPlaybackBeatOffsetMs, resolveClipBeatGrid } from '@/lib/clip/sourceBeatGrid'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import { pickPeaksLod } from '@/lib/peaksLod'
import { envelopeGainAtMs } from '@/lib/envelope'
import { createWaveformTiles, type WaveformTileContext } from './waveformTiles'
import type { RedrawReason } from './useRedrawScheduler'
import { CLIP_INK, CLIP_VERTICAL_PADDING } from './constants'
import { createClipHeaderRenderer } from './clipHeaderRenderer'
import { createClipDecorationsRenderer } from './clipDecorationsRenderer'
import type { ClipHitRegion } from './useDragHandlers'
import type { GridGeometry } from './useGridGeometry'

/** Minimum px height per stacked stereo lane. */
const MIN_STEREO_LANE_HEIGHT = 18
const CLIP_CORNER_RADIUS = 4

export interface ClipRendererContext extends WaveformTileContext {
  GraphicsCtor: ShallowRef<typeof Graphics | null>
  TextCtor: ShallowRef<typeof Text | null>
  geometry: Pick<GridGeometry, 'pxPerSecond' | 'headerWidth'>
  /** Output sink for visible clip hit rectangles. */
  clipHitRegions: ClipHitRegion[]
}

export function createClipRenderer(ctx: ClipRendererContext) {
  const project = useProjectStore()
  const library = useLibraryStore()
  const transport = useTransportStore()
  const ui = useUiStore()
  const { tracksLayer, GraphicsCtor, TextCtor, clipHitRegions } = ctx
  const { pxPerSecond, headerWidth } = ctx.geometry

  // Per-frame Graphics pool. `redraw()` detaches every child via the layer's
  // `removeChildren()` (which does NOT destroy them), so allocating a fresh
  // `Graphics` per clip block/lane/wave/badge on each redraw churned GC on
  // redraw-heavy timelines. Reusing instances across frames removes that churn.
  type PooledGraphics = InstanceType<NonNullable<typeof GraphicsCtor.value>>
  const graphicsPool: PooledGraphics[] = []
  let poolCursor = 0
  // Dedicated pool for clip beat-marker overlays. Markers are the only
  // CONDITIONALLY-drawn clip element, so they must NOT share `graphicsPool`:
  // there, a clip that gains/loses markers between frames shifts every later
  // clip's pool slot, so a Graphics that held a header last frame gets reused as
  // markers this frame. Reusing a detached-and-re-added pooled Graphics that way
  // leaves Pixi's batcher in a stale state and the geometry silently never
  // paints (the same class of failure the waveform Mesh works around with
  // `no-batch`). A separate pool keyed by its own cursor gives each
  // marker-drawing clip a STABLE instance across frames — reused (no per-frame
  // `new Graphics()` leak) and never repurposed (no batcher corruption).
  const markerGraphicsPool: PooledGraphics[] = []
  let markerCursor = 0
  // Scene ownership disposes both attached and detached pool members on rebuild.
  // A new layer must never reuse those destroyed instances.
  let pooledLayer: Container | null = null

  const waveform = createWaveformTiles(ctx)

  // Reset the pool cursor at the start of each redraw — call AFTER the caller has
  // detached the previous frame's children. Acquired instances are re-added in
  // draw order, so child z-ordering is identical to fresh allocation.
  function beginFrame(reason: RedrawReason = 'content'): void {
    const layer = tracksLayer.value
    if (layer !== pooledLayer) {
      // The scene owner already disposed these pools when the layer changed.
      graphicsPool.length = 0
      markerGraphicsPool.length = 0
      pooledLayer = layer
    }
    poolCursor = 0
    markerCursor = 0
    waveform.beginFrame(reason)
    warpSpinners.beginFrame()
  }

  /** Waveform draw counts for the frame just rendered (read after `drawClip`s). */
  function getFrameStats(): {
    columns: number
    lanes: number
    graphics: number
    rects: number
    meshes: number
  } {
    return { ...waveform.stats(), graphics: poolCursor }
  }

  // Hand back a cleared, reusable Graphics. Grows the pool to the peak number of
  // graphics drawn in a single frame (bounded by visible clips); the surplus is
  // released when the Pixi app is destroyed on unmount. Only drawing commands are
  // reset by `clear()`; these graphics never set display props (alpha/tint/etc.),
  // so no further reset is required.
  function acquireGraphics(G: NonNullable<typeof GraphicsCtor.value>): PooledGraphics {
    const existing = graphicsPool[poolCursor]
    if (existing) {
      existing.clear()
      poolCursor++
      return existing
    }
    const created = ctx.sceneResources.retain(new G())
    graphicsPool[poolCursor] = created
    poolCursor++
    return created
  }

  // Beat-marker allocator: same reuse contract as `acquireGraphics`, but from the
  // dedicated `markerGraphicsPool` so a marker's pooled instance is stable across
  // frames regardless of which clips do or don't draw markers this frame.
  function acquireMarkerGraphics(G: NonNullable<typeof GraphicsCtor.value>): PooledGraphics {
    const existing = markerGraphicsPool[markerCursor]
    if (existing) {
      existing.clear()
      markerCursor++
      return existing
    }
    const created = ctx.sceneResources.retain(new G())
    markerGraphicsPool[markerCursor] = created
    markerCursor++
    return created
  }

  // Decoration and header passes share the pooled Graphics allocator.
  const { drawClipHeader, warpSpinners } = createClipHeaderRenderer({
    tracksLayer,
    GraphicsCtor,
    TextCtor,
    transport,
    acquireGraphics
  })
  const {
    drawClipOverlaps,
    drawTrackTransitions,
    drawTrackBeatRepeats,
    drawClipBrakes,
    drawClipBackspins
  } = createClipDecorationsRenderer({
    tracksLayer,
    GraphicsCtor,
    geometry: ctx.geometry,
    project,
    acquireGraphics
  })

  function drawClip(
    clip: Clip,
    rowWorldY: number,
    rowHeight: number,
    palette: (typeof TRACK_PALETTE)[number],
    worldLeft: number,
    worldRight: number,
    trackPan: number,
    hasBeatRepeat = false
  ): void {
    const tracksL = tracksLayer.value
    const G = GraphicsCtor.value
    if (!tracksL || !G) return

    const absX = headerWidth() + (clip.startMs / 1000) * pxPerSecond.value
    const effectiveDurMs = effectiveClipDurationMs(clip)
    const w = (effectiveDurMs / 1000) * pxPerSecond.value
    const warpRatio = isClipTempoWarpActive(clip) ? effectiveClipTempoRatio(clip) : 1

    // Cull beyond one viewport margin so translate-only scroll stays smooth.
    if (w <= 0 || absX + w < worldLeft || absX > worldRight) return
    const libItem = clip.libraryItemId
      ? library.byId[clip.libraryItemId]
      : library.items.find((i) => i.filePath === clip.filePath)

    const padding = CLIP_VERTICAL_PADDING
    const innerY = rowWorldY + padding
    const innerH = rowHeight - padding * 2
    const midY = innerY + innerH / 2

    const isSelected = project.isClipSelected(clip.id)
    const colours = isSelected && !clip.unresolved ? palette.selected : palette
    const fillColour = clip.unresolved ? 0x3f3f46 : colours.fill
    const waveColour = clip.unresolved ? 0x71717a : colours.wave
    const fillAlpha = clip.unresolved ? 0.5 : 0.85

    const block = acquireGraphics(G)
    block
      .roundRect(absX, innerY, w, innerH, CLIP_CORNER_RADIUS)
      .fill({ color: fillColour, alpha: fillAlpha })
    tracksL.addChild(block)

    // Hit regions are stored in world coordinates.
    clipHitRegions.push({ clipId: clip.id, x: absX, y: innerY, w, h: innerH })

    // Map each pixel column to its source peak window for zoom-stable timing.
    const baseLibLod = libItem?.peaksLod
    // Saved clips usually borrow the source file's LOD pyramid.
    let sourceLodOwner = libItem
    if (libItem?.kind === 'clip' && (!baseLibLod || baseLibLod.length <= 1)) {
      const sourceId = libItem.derivedFrom?.sourceItemId
      if (sourceId) {
        const source = library.byId[sourceId]
        if (source) sourceLodOwner = source
      }
    }
    // Pick an LOD so each pixel column covers roughly 1-2 peaks.
    const baseLibPeaks = sourceLodOwner?.peaks
    const baseLibPps = sourceLodOwner?.peaksPerSecond
    let peaks: Float32Array = clip.peaks
    let peaksPerSecond = clip.peaksPerSecond ?? baseLibPps ?? PEAKS_PER_SECOND
    if (!peaks.length && baseLibPeaks?.length) {
      peaks = baseLibPeaks
      peaksPerSecond = baseLibPps ?? PEAKS_PER_SECOND
    }
    const lod = sourceLodOwner?.peaksLod ?? (baseLibLod ?? undefined)
    if (lod && lod.length > 0 && pxPerSecond.value > 0) {
      // Warped clips need LOD selection in source-time pixels, not timeline pixels.
      const drawPxPerSrcSec = pxPerSecond.value / warpRatio
      const picked = pickPeaksLod(lod, drawPxPerSrcSec, peaksPerSecond)
      if (picked.peaks.length >= 4 && picked.peaksPerSecond > 0) {
        peaks = picked.peaks
        peaksPerSecond = picked.peaksPerSecond
      }
    }
    // Stereo mode needs per-channel peaks and enough height for two lanes.
    const channelSourceItem =
      libItem?.kind === 'clip'
        ? libItem.derivedFrom?.sourceItemId
          ? library.byId[libItem.derivedFrom.sourceItemId]
          : undefined
        : libItem
    const channelEntry = channelSourceItem
      ? library.channelPeaksByItemId[channelSourceItem.id]
      : undefined
    const wantStereo =
      ui.waveformDisplayMode === 'stereo' &&
      !!channelEntry &&
      channelEntry.channels.length === 2 &&
      innerH >= MIN_STEREO_LANE_HEIGHT * 2

    // Sample envelope at pixel centres to avoid biased steep fades.
    const envPoints = clip.envelopePoints
    const volumeColumnGain =
      envPoints && envPoints.length >= 2 && effectiveDurMs > 0 && w > 0
        ? (px: number): number =>
            envelopeGainAtMs(envPoints, Math.min(effectiveDurMs, ((px + 0.5) / w) * effectiveDurMs))
        : undefined

    const lane = {
      clipId: clip.id, absX, width: w, worldLeft, worldRight,
      inMs: clip.inMs, durationMs: clip.durationMs, reversed: clip.reversed === true,
      columnGain: volumeColumnGain, tint: waveColour
    }
    if (wantStereo && channelEntry) {
      // Stereo lanes use channel LODs and equal-power pan gains.
      const laneH = innerH / 2
      const fullHalf = laneH / 2 - 2
      const drawPxPerSrcSec = pxPerSecond.value / warpRatio
      const angle = ((Math.max(-1, Math.min(1, Number.isFinite(trackPan) ? trackPan : 0)) + 1) * Math.PI) / 4
      const rawGains = [Math.cos(angle), Math.sin(angle)] as const
      const norm = Math.max(rawGains[0], rawGains[1]) || 1
      const laneGains = [rawGains[0] / norm, rawGains[1] / norm] as const
      for (let ch = 0; ch < 2; ch++) {
        let lanePeaks = channelEntry.channels[ch]!
        let lanePps = channelEntry.peaksPerSecond
        const clod = channelEntry.lod[ch]
        if (clod && clod.length > 0 && pxPerSecond.value > 0) {
          const picked = pickPeaksLod(clod, drawPxPerSrcSec, lanePps)
          if (picked.peaks.length >= 4 && picked.peaksPerSecond > 0) {
            lanePeaks = picked.peaks
            lanePps = picked.peaksPerSecond
          }
        }
        const gain = laneGains[ch]!
        waveform.drawLane({
          ...lane, channel: ch, peaks: lanePeaks, peaksPerSecond: lanePps,
          midY: innerY + laneH * ch + laneH / 2, halfHeight: fullHalf * gain,
          alpha: 0.95 * (0.25 + 0.75 * gain)
        })
      }
    } else {
      waveform.drawLane({
        ...lane, channel: 0, peaks, peaksPerSecond, midY, halfHeight: innerH / 2 - 2, alpha: 0.95
      })
    }

    // Leave at least one waveform pixel between the edges. Below 3 px they must share it.
    const maxBorderWidth = w < 3 ? w / 2 : Math.floor((w - 1) / 2)
    const borderWidth = Math.min(isSelected ? 3 : 1, maxBorderWidth)
    const borderAlpha = isSelected ? 1 : clip.unresolved ? 0.85 : 0.9
    const border = acquireGraphics(G)
    border.roundRect(absX, innerY, w, innerH, CLIP_CORNER_RADIUS).stroke({
      color: clip.unresolved ? 0xef4444 : colours.border,
      width: borderWidth,
      alignment: 1,
      alpha: w < 3 ? 0.6 : borderAlpha
    })
    tracksL.addChild(border)

    // Beat grid for THIS clip: source-global spacing, clip-local phase. Resolved through
    // the shared module so the markers, the drag/nudge snap, the drop snap, and bar-grid
    // alignment can never disagree about where the beats are.
    const grid = libItem ? resolveClipBeatGrid(clip, library) : null
    const markerSourceBpm = libItem ? libraryItemSourceBpm(libItem, library.byId) : undefined
    const firstOffsetMs = grid && firstPlaybackBeatOffsetMs(clip, grid)
    if (grid && firstOffsetMs !== null && w > 0) {
      const pxPerMs = pxPerSecond.value / 1000
      const minMarkerSpacingPx = 4
      // Dedicated, stable pooled Graphics (see `markerGraphicsPool`): avoids both
      // the shared-pool slot-shift that corrupted Pixi's batcher (markers silently
      // not painting) and the per-frame `new Graphics()` leak.
      const markers = acquireMarkerGraphics(G)
      const markerWidth = Math.min(1, w)
      const markerAlpha = 0.4
      let markerColour: number | undefined
      // Step in TIMELINE time. A clip warped to the project tempo takes its spacing
      // from the project itself, so its markers sit on the project's beat lines by
      // construction rather than by two BPMs agreeing (`clipTimelineBeatSpacingMs`).
      const beatSpacingMs = clipTimelineBeatSpacingMs(clip, grid.spacingMs, transport.bpm)
      // Stride by whole beats when zoomed out to avoid drawing skipped markers.
      // Powers of two only: an arbitrary stride (3, 5, 7 …) draws a grid at an
      // interval that means nothing musically.
      const pxPerBeat = beatSpacingMs * pxPerMs
      const minStride =
        pxPerBeat > 0 ? Math.max(1, Math.ceil(minMarkerSpacingPx / pxPerBeat)) : 1
      const beatStride = 2 ** Math.ceil(Math.log2(minStride))
      const stepMs = beatSpacingMs * beatStride
      // Exclusive end: a beat landing exactly on the clip's out point belongs to
      // whatever follows, and drawing it would put a marker on the neighbour's
      // first pixel. A non-positive step would spin forever on an off-screen
      // marker, so it draws nothing at all.
      for (
        let offsetInClipMs = firstOffsetMs;
        stepMs > 0 && offsetInClipMs < effectiveDurMs;
        offsetInClipMs += stepMs
      ) {
        if (offsetInClipMs < 0) continue
        const x = absX + offsetInClipMs * pxPerMs
        // A non-finite x (NaN/Infinity from a bad ratio or anchor) would slip
        // past both bounds checks below (NaN comparisons are always false) and
        // push invalid geometry that Pixi silently drops — draw nothing instead.
        if (!Number.isFinite(x)) continue
        if (x < worldLeft) continue
        if (x > worldRight) break
        // Clamp rounding at the cut and use dark ink over the light selected edge.
        const markerX = Math.max(absX, Math.min(Math.round(x), absX + w - markerWidth))
        const onEdge = markerX < absX + borderWidth || markerX + markerWidth > absX + w - borderWidth
        const colour = onEdge && colours.darkLabel ? CLIP_INK : 0xffffff
        if (markerColour !== undefined && markerColour !== colour) {
          markers.fill({ color: markerColour, alpha: markerAlpha })
        }
        markerColour = colour
        markers.rect(markerX, innerY + 1, markerWidth, Math.max(1, innerH - 2))
      }
      if (markerColour !== undefined) {
        markers.fill({ color: markerColour, alpha: markerAlpha })
        tracksL.addChild(markers)
      }
    }

    drawClipHeader(clip, absX, innerY, w, colours, libItem, markerSourceBpm, hasBeatRepeat)
  }

  return {
    drawClip,
    drawClipOverlaps,
    drawTrackTransitions,
    drawTrackBeatRepeats,
    drawClipBrakes,
    drawClipBackspins,
    advanceWarpSpinners: warpSpinners.advance,
    beginFrame,
    getFrameStats
  }
}
