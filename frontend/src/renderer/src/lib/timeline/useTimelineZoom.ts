// Timeline zoom control, extracted from TimelineView.vue. Owns both zoom
// entry points and their shared "re-pin the anchor time under a fixed screen
// pixel after the zoom" math:
//   - applyZoomRequest — keyboard shortcut / View-menu request; anchors on the
//     playhead when visible, otherwise the viewport centre.
//   - onWheel          — Ctrl-wheel = zoom anchored under the pointer; plain
//     vertical wheel = vertical track scroll; horizontal / Shift-wheel =
//     horizontal pan.
// The SFC keeps the watch that forwards `ui.timelineZoomRequest` here.
import type { Ref } from 'vue'
import type { TimelineZoomRequest } from '@/stores/uiStore'
import { clampPxPerSecond, timelineContentWidth } from './timelineWindow'
import {
  DEFAULT_PX_PER_SECOND,
  SCROLLBAR_WIDTH,
  ZOOM_PINCH_SENSITIVITY,
  ZOOM_STEP_FACTOR,
  ZOOM_WHEEL_NOTCH
} from '@/lib/timeline/constants'

export interface TimelineZoomDeps {
  // PixiJS renderer screen width, or null when the app isn't ready.
  getScreenWidth: () => number | null
  // Host element bounding rect, or null when the canvas isn't mounted.
  getHostRect: () => DOMRect | null
  headerWidth: () => number
  pxPerSecond: () => number
  /** Whole project length in ms for zoom-to-fit and intermediate scroll limits. */
  getProjectDurationMs: () => number
  // Horizontal scroll offset — read and written during a re-pin.
  scrollX: Ref<number>
  maxScrollX: () => number
  // Vertical scroll offset — written when a plain wheel scrolls the tracks.
  scrollY: Ref<number>
  maxScrollY: () => number
  trackAreaWidth: () => number
  // Commits a new zoom and returns the clamped px/sec actually applied.
  setPxPerSecond: (value: number) => number
  getPlayheadPositionMs: () => number
  getTrackCount: () => number
  applyScroll: () => void
  redraw: () => void
  scheduleRedraw: () => void
  updatePlayhead: () => void
}

export interface TimelineZoom {
  applyZoomRequest: (request: TimelineZoomRequest) => void
  onWheel: (e: WheelEvent) => void
  flushWheelZoom: () => void
}

/**
 * Zoom target for one step request: the current zoom scaled by the tunable
 * `ZOOM_STEP_FACTOR` (or its reciprocal when zooming out). Proportional, so a
 * zoom key feels like the same-size change at every zoom level.
 */
function zoomTargetFor(pxPerSecond: number, direction: 'in' | 'out'): number {
  return direction === 'in' ? pxPerSecond * ZOOM_STEP_FACTOR : pxPerSecond / ZOOM_STEP_FACTOR
}

/**
 * Continuous zoom response for the wheel: the delta is converted to a
 * proportional change through exp, so a full notch scales by
 * `ZOOM_STEP_FACTOR` while the small high-frequency deltas of a touchpad
 * pinch move the zoom by a matching fraction of it. Discrete per-event steps
 * here would make a pinch race (every tiny delta applying a whole step).
 * Wheel deltas are pixel-mode (Chromium/Electron); deltas compose additively
 * because of the exponential form. Sub-notch deltas are a touchpad pinch and
 * get `ZOOM_PINCH_SENSITIVITY` on top, so pinch speed is tuned separately.
 */
function zoomTargetForDelta(pxPerSecond: number, deltaY: number): number {
  const gain = Math.abs(deltaY) < ZOOM_WHEEL_NOTCH ? ZOOM_PINCH_SENSITIVITY : 1
  return pxPerSecond * Math.exp((-deltaY * gain / ZOOM_WHEEL_NOTCH) * Math.log(ZOOM_STEP_FACTOR))
}

export function useTimelineZoom(deps: TimelineZoomDeps): TimelineZoom {
  let pending: { zoom: number; scrollX: number } | undefined

  // Commit once, just before rebuilding hit regions. Intermediate scroll writes
  // would also trigger synchronous view-state persistence for every pinch event.
  function flushWheelZoom(): void {
    if (!pending) return
    const { zoom, scrollX } = pending
    pending = undefined
    if (!deps.getTrackCount()) return
    deps.setPxPerSecond(zoom)
    deps.scrollX.value = Math.min(deps.maxScrollX(), scrollX)
    deps.updatePlayhead()
  }

  function repin(scrollX: number, trackLocalX: number, prev: number, next: number, limit: number): number {
    const timeAtAnchorSec = (scrollX + trackLocalX) / prev
    return Math.max(0, Math.min(limit, timeAtAnchorSec * next - trackLocalX))
  }

  function applyZoomRequest(request: TimelineZoomRequest): void {
    flushWheelZoom()
    const prev = deps.pxPerSecond()
    // Zoom-to-fit: size the whole project to the track area and jump the view to
    // the start, so the entire arrangement is visible at once.
    if (request.kind === 'step' && request.action === 'fit') {
      const durationMs = deps.getProjectDurationMs()
      const areaWidth = deps.trackAreaWidth()
      if (!(durationMs > 0) || !(areaWidth > 0)) return
      // Leave a small right-hand margin so the last clip edge isn't flush.
      const target = (areaWidth * 0.98) / (durationMs / 1000)
      deps.setPxPerSecond(target)
      deps.scrollX.value = 0
      deps.applyScroll()
      deps.redraw()
      deps.updatePlayhead()
      return
    }
    const target =
      request.kind === 'absolute'
        ? request.pxPerSecond
        : request.action === 'reset'
          ? DEFAULT_PX_PER_SECOND
          : zoomTargetFor(prev, request.action === 'in' ? 'in' : 'out')
    const next = deps.setPxPerSecond(target)
    if (next === prev) return

    // Anchor on the playhead position (in viewport pixels) when visible,
    // otherwise on the viewport centre. Same re-pin math as the wheel
    // handler: solve for scrollX so the anchor world-time stays at the
    // same on-screen pixel after the zoom.
    const screenWidth = deps.getScreenWidth()
    if (screenWidth === null) return
    const headerWidth = deps.headerWidth()
    const width = screenWidth - SCROLLBAR_WIDTH
    const absPlayheadX = headerWidth + (deps.getPlayheadPositionMs() / 1000) * prev
    const viewportPlayheadX = absPlayheadX - deps.scrollX.value
    const anchorX =
      viewportPlayheadX >= headerWidth && viewportPlayheadX <= width
        ? viewportPlayheadX
        : headerWidth + (width - headerWidth) / 2
    deps.scrollX.value = repin(deps.scrollX.value, anchorX - headerWidth, prev, next, deps.maxScrollX())

    deps.redraw()
    deps.updatePlayhead()
  }

  function onWheel(e: WheelEvent): void {
    const hostRect = deps.getHostRect()
    if (!hostRect) return
    e.preventDefault()
    if (deps.getTrackCount() === 0) return

    // Ctrl-wheel = zoom, anchored under the pointer.
    if (e.ctrlKey) {
      if (!e.deltaY) return
      const prev = pending?.zoom ?? deps.pxPerSecond()
      const zoom = clampPxPerSecond(zoomTargetForDelta(prev, e.deltaY))
      if (prev === zoom) return
      const localX = e.clientX - hostRect.left - deps.headerWidth()
      const width = deps.trackAreaWidth()
      const anchor = Math.max(0, Math.min(width, localX))
      const limit = timelineContentWidth(deps.getProjectDurationMs(), zoom) - width
      const scrollX = repin(pending?.scrollX ?? deps.scrollX.value, anchor, prev, zoom, limit)
      const first = !pending
      pending = { zoom, scrollX }
      if (first) deps.scheduleRedraw()
      return
    }
    flushWheelZoom()

    // Treat as a horizontal pan when the dominant axis is horizontal OR the
    // user is holding Shift. Both branches consume the event so the OS-level
    // scroll bubbling doesn't move the page.
    const absX = Math.abs(e.deltaX)
    const absY = Math.abs(e.deltaY)
    const wantsPan = absX > absY || (e.shiftKey && absY > 0)
    if (wantsPan) {
      // Use deltaX when it's non-zero (trackpad horizontal swipe); fall
      // back to deltaY when Shift was the trigger on a vertical wheel.
      const panBy = absX > 0 ? e.deltaX : e.deltaY
      if (panBy === 0) return
      const next = Math.max(0, Math.min(deps.maxScrollX(), deps.scrollX.value + panBy))
      if (next === deps.scrollX.value) return
      deps.scrollX.value = next
      deps.applyScroll()
      return
    }

    // Plain vertical wheel = scroll the track stack vertically.
    if (e.deltaY === 0) return
    const nextY = Math.max(0, Math.min(deps.maxScrollY(), deps.scrollY.value + e.deltaY))
    if (nextY === deps.scrollY.value) return
    deps.scrollY.value = nextY
    deps.applyScroll()
  }

  return { applyZoomRequest, onWheel, flushWheelZoom }
}
