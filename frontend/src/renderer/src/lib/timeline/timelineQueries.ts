// Read-only spatial queries for timeline pointer, hit-test, and scroll geometry.

import { type ComputedRef, type Ref } from 'vue'
import type { Application } from 'pixi.js'
import { useProjectStore } from '@/stores/projectStore'
import { useLibraryStore } from '@/stores/libraryStore'
import { useTransportStore } from '@/stores/transportStore'
import { RULER_HEIGHT, SCROLLBAR_WIDTH } from './constants'
import { edgeAutoScrollDelta } from './edgeAutoScroll'
import { trackIndexAtWorldY } from './trackLayout'
import { makeLaneHeightOf } from '@/lib/automation/laneLayout'
import type { GridGeometry } from './useGridGeometry'
import type { ClipHitRegion } from './useDragHandlers'

/** Pixel edge zone for trim-vs-move hit detection. */
const TRIM_EDGE_PX = 8

/** At a butt-join the previous clip's right edge and the next clip's left edge
 * sit on the same pixel. Bias the boundary toward the later clip's left edge so
 * aiming at the visible seam line reliably grabs the start of the right clip;
 * the previous clip's right edge stays reachable a few pixels deeper inside it.
 */
const BOUNDARY_LEFT_BIAS_PX = 3

export interface TimelineQueriesContext {
  host: Ref<HTMLElement | null>
  app: Readonly<Ref<Application | null>>
  scrollX: Ref<number>
  scrollY: Ref<number>
  maxScrollX: ComputedRef<number>
  geometry: GridGeometry
  getClipHitRegions: () => readonly ClipHitRegion[]
  getDisplayPositionMs?: () => number
}

export function createTimelineQueries(ctx: TimelineQueriesContext) {
  const project = useProjectStore()
  const library = useLibraryStore()
  const transport = useTransportStore()
  const { host, app, scrollX, scrollY, maxScrollX, geometry, getClipHitRegions } = ctx

  /** Convert client x to timeline ms; Alt uses 1 ms fine mode instead of grid snap. */
  function pointerToMs(clientX: number, fineMode: boolean): number | null {
    const a = app.value
    if (!host.value || !a) return null
    const rect = host.value.getBoundingClientRect()
    const x = clientX - rect.left
    const rightEdge = a.renderer.screen.width - SCROLLBAR_WIDTH
    if (x < geometry.headerWidth() || x > rightEdge) return null
    const trackLocalX = x - geometry.headerWidth()
    const rawMs = ((scrollX.value + trackLocalX) / geometry.pxPerSecond.value) * 1000
    return geometry.snapTimelineMs(rawMs, fineMode)
  }

  /** Unsnapped pointer x to timeline ms; null outside track content. */
  function pointerToRawMs(clientX: number): number | null {
    const a = app.value
    if (!host.value || !a) return null
    const rect = host.value.getBoundingClientRect()
    const x = clientX - rect.left
    const rightEdge = a.renderer.screen.width - SCROLLBAR_WIDTH
    if (x < geometry.headerWidth() || x > rightEdge) return null
    return ((scrollX.value + x - geometry.headerWidth()) / geometry.pxPerSecond.value) * 1000
  }

  function pointerToRawMsClamped(clientX: number): number | null {
    const a = app.value
    if (!host.value || !a) return null
    const rect = host.value.getBoundingClientRect()
    const x = clientX - rect.left
    const leftEdge = geometry.headerWidth()
    const rightEdge = a.renderer.screen.width - SCROLLBAR_WIDTH
    const clampedX = Math.max(leftEdge, Math.min(rightEdge, x))
    return ((scrollX.value + clampedX - geometry.headerWidth()) / geometry.pxPerSecond.value) * 1000
  }

  function snapTimelineMs(ms: number, fineMode: boolean): number {
    return geometry.snapTimelineMs(ms, fineMode)
  }

  function clipAutoScrollDelta(clientX: number): number {
    const a = app.value
    if (!host.value || !a || maxScrollX.value <= 0) return 0
    const rect = host.value.getBoundingClientRect()
    return autoScrollDeltaForLocalX(clientX - rect.left)
  }

  /** Edge auto-scroll pressure for a host-local x (px from the host's left). Shared by the
   *  pointer-driven probe (`clipAutoScrollDelta`) and the timeline-position probe
   *  (`clipAutoScrollDeltaAtMs`). Returns 0 when there's no scroll room or x is clear of both
   *  edge zones; negative near the left edge, positive near the right. */
  function autoScrollDeltaForLocalX(x: number): number {
    const a = app.value
    if (!a || maxScrollX.value <= 0) return 0
    const leftEdge = geometry.headerWidth()
    const rightEdge = a.renderer.screen.width - SCROLLBAR_WIDTH
    return edgeAutoScrollDelta(x, leftEdge, rightEdge)
  }

  /** Edge auto-scroll pressure for a timeline position (ms) instead of the pointer. Lets a group
   *  drag drive auto-scroll from its leading clip edge — "as if the cursor were on the furthest
   *  clip" — so the destination stays in view rather than tracking the grabbed clip. */
  function clipAutoScrollDeltaAtMs(ms: number): number {
    return autoScrollDeltaForLocalX(
      geometry.headerWidth() + (ms / 1000) * geometry.pxPerSecond.value - scrollX.value
    )
  }

  /** Width of the visible timeline lane (px), right of the pinned header column. */
  function visibleTimelineWidthPx(): number {
    const a = app.value
    if (!a) return 0
    return a.renderer.screen.width - SCROLLBAR_WIDTH - geometry.headerWidth()
  }

  /** Edge auto-scroll pressure for a group drag. A selection narrower than the
   *  visible lane chases its leading clip edge — "as if the cursor were on the
   *  furthest clip" — so the destination stays in view. A selection WIDER than
   *  the lane can never bring that edge on-screen, so chasing it would run away
   *  to the end of the timeline the moment the drag starts; such drags fall
   *  back to the cursor, whose pressure only exists while the hand sits in an
   *  edge zone. */
  function groupAutoScrollDelta(
    leadMs: number | null,
    cursorClientX: number | null,
    spanMs: number
  ): number {
    if (leadMs === null || cursorClientX === null) return 0
    const pxPerSecond = geometry.pxPerSecond.value
    const viewportMs = pxPerSecond > 0 ? (visibleTimelineWidthPx() / pxPerSecond) * 1000 : 0
    if (spanMs > viewportMs) return clipAutoScrollDelta(cursorClientX)
    return clipAutoScrollDeltaAtMs(leadMs)
  }

  /**
   * Host-local pointer to world (content) coordinates, or `null` in the ruler band.
   *
   * The ruler is a fixed overlay — it does not scroll with the tracks — while clip
   * hit regions are stored in world space. Adding `scrollY` to a pointer sitting in
   * the ruler therefore lands it inside whatever row happens to be scrolled under
   * that offset, so once the view was scrolled down at all, a press on the ruler
   * grabbed a clip instead of the playhead. Rejecting the ruler band here is the
   * same guard `pointerToTrackId` already applies.
   */
  function pointerToTracksWorld(
    clientX: number,
    clientY: number
  ): { worldX: number; worldY: number } | null {
    if (!host.value) return null
    const rect = host.value.getBoundingClientRect()
    const y = clientY - rect.top
    if (y < RULER_HEIGHT) return null
    return { worldX: clientX - rect.left + scrollX.value, worldY: y + scrollY.value }
  }

  function hitTestClip(clientX: number, clientY: number): ClipHitRegion | null {
    const world = pointerToTracksWorld(clientX, clientY)
    if (!world) return null
    const { worldX, worldY } = world
    const regions = getClipHitRegions()
    // Last drawn clip wins overlaps.
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i]
      if (!r) continue
      if (worldX >= r.x && worldX <= r.x + r.w && worldY >= r.y && worldY <= r.y + r.h) return r
    }
    return null
  }

  function hitTestMarker(clientX: number, clientY: number): string | null {
    const a = app.value
    if (!host.value || !a) return null
    const rect = host.value.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    const rightEdge = a.renderer.screen.width - SCROLLBAR_WIDTH
    if (y < 0 || y > RULER_HEIGHT || x < geometry.headerWidth() || x > rightEdge) return null

    const worldX = x + scrollX.value
    const hitHalfWidth = 7
    for (let i = project.markers.length - 1; i >= 0; i--) {
      const marker = project.markers[i]
      if (!marker) continue
      const markerX = geometry.headerWidth() + (marker.positionMs / 1000) * geometry.pxPerSecond.value
      if (Math.abs(worldX - markerX) <= hitHalfWidth) return marker.id
    }
    return null
  }

  /**
   * True when the pointer sits within a few px of the playhead line, so the
   * timeline can show a grab cursor signalling it can be dragged. The playhead
   * spans the ruler and the track area; x is compared in viewport space against
   * the playhead's on-screen position, including visual playback smoothing.
   */
  function hitTestPlayhead(clientX: number, clientY: number): boolean {
    const a = app.value
    if (!host.value || !a) return false
    const rect = host.value.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    const rightEdge = a.renderer.screen.width - SCROLLBAR_WIDTH
    if (x < geometry.headerWidth() || x > rightEdge) return false
    if (y < 0 || y > a.renderer.screen.height) return false
    const viewportX =
      geometry.headerWidth() +
      ((ctx.getDisplayPositionMs?.() ?? transport.positionMs) / 1000) * geometry.pxPerSecond.value -
      scrollX.value
    const hitHalfWidth = 5
    return Math.abs(x - viewportX) <= hitHalfWidth
  }

  /** True when timeline trim is permitted for the clip backing this region. */
  function isRegionTrimmable(region: ClipHitRegion): boolean {
    const clip = project.clips[region.clipId]
    // Linked saved clips resize only through the Clip Editor, not timeline trim.
    if (clip && isClipLinkedToLibraryClip(clip)) return false
    // Locked clips suppress trim affordances; the store remains the backstop.
    if (clip?.locked) return false
    return true
  }

  /**
   * Resolve a trim edge for a single clip, returning the edge and its pixel
   * distance. The left edge is detectable a few pixels before the clip start so a
   * butt-joined start stays grabbable right at the seam; the right edge stays
   * inside-only so the seam splits cleanly the rest of the time.
   */
  function resolveRegionEdge(
    worldX: number,
    region: ClipHitRegion
  ): { edge: 'left' | 'right'; dist: number } | null {
    const leftDist = worldX - region.x
    const rightDist = region.x + region.w - worldX
    // Keep tiny clips moveable by capping the edge zone.
    const edge = Math.min(TRIM_EDGE_PX, region.w / 3)
    if (leftDist >= -BOUNDARY_LEFT_BIAS_PX && leftDist <= edge) {
      return { edge: 'left', dist: Math.abs(leftDist) }
    }
    if (rightDist >= 0 && rightDist <= edge) return { edge: 'right', dist: rightDist }
    return null
  }

  /**
   * Resolve a trim edge across every clip under the pointer, independent of draw
   * order. This lets the later clip's left edge be grabbed at a join even when an
   * adjacent or overlapping neighbour is drawn on top.
   */
  function hitTestTrimEdge(
    clientX: number,
    clientY: number
  ): { region: ClipHitRegion; edge: 'left' | 'right' } | null {
    const world = pointerToTracksWorld(clientX, clientY)
    if (!world) return null
    const { worldX, worldY } = world
    const regions = getClipHitRegions()
    let best: { region: ClipHitRegion; edge: 'left' | 'right'; dist: number } | null = null
    for (const region of regions) {
      if (worldY < region.y || worldY > region.y + region.h) continue
      if (!isRegionTrimmable(region)) continue
      const resolved = resolveRegionEdge(worldX, region)
      if (!resolved) continue
      // A later clip's left edge always wins over a previous clip's right edge at
      // a shared boundary; otherwise the nearest edge wins.
      if (best === null || isBetterTrimCandidate(resolved, best)) {
        best = { region, edge: resolved.edge, dist: resolved.dist }
      }
    }
    return best ? { region: best.region, edge: best.edge } : null
  }

  /** Rank trim candidates: left edges outrank right edges, then nearest wins. */
  function isBetterTrimCandidate(
    candidate: { edge: 'left' | 'right'; dist: number },
    best: { edge: 'left' | 'right'; dist: number }
  ): boolean {
    if (candidate.edge !== best.edge) return candidate.edge === 'left'
    return candidate.dist < best.dist
  }

  /** True when the clip is linked to a library-clip library item. */
  function isClipLinkedToLibraryClip(clip: { libraryItemId?: string }): boolean {
    const libId = clip.libraryItemId
    if (!libId) return false
    const item = library.byId[libId]
    return item?.kind === 'clip'
  }

  /** Source-file duration in ms; unknown files allow no extra right-trim room. */
  function getSourceDurationMs(clip: { filePath: string; inMs: number; durationMs: number }): number {
    const item = library.items.find((i) => i.filePath === clip.filePath)
    if (item && item.durationMs > 0) return item.durationMs
    return clip.inMs + clip.durationMs
  }

  /** Track row under clientY, or null in ruler/gaps/below rows. */
  function pointerToTrackId(clientY: number): string | null {
    if (!host.value) return null
    const rect = host.value.getBoundingClientRect()
    const y = clientY - rect.top
    if (y < RULER_HEIGHT) return null
    const worldY = y + scrollY.value
    const hit = trackIndexAtWorldY(project.tracks, worldY, makeLaneHeightOf())
    if (!hit) return null
    return project.tracks[hit.index]?.id ?? null
  }

  return {
    pointerToMs,
    pointerToRawMs,
    pointerToRawMsClamped,
    snapTimelineMs,
    clipAutoScrollDelta,
    clipAutoScrollDeltaAtMs,
    groupAutoScrollDelta,
    hitTestClip,
    hitTestMarker,
    hitTestPlayhead,
    hitTestTrimEdge,
    isClipLinkedToLibraryClip,
    getSourceDurationMs,
    pointerToTrackId
  }
}
