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
  /** Whole project length in ms; used to compute "zoom to fit". */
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
  updatePlayhead: () => void
}

export interface TimelineZoom {
  applyZoomRequest: (request: TimelineZoomRequest) => void
  onWheel: (e: WheelEvent) => void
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
  function applyZoomRequest(request: TimelineZoomRequest): void {
    const prev = deps.pxPerSecond()
    // Zoom-to-fit: size the whole project to the track area and jump the view to
    // the start, so the entire arrangement is visible at once.
    if (request.kind === 'step' && request.action === 'fit') {
      const durationMs = deps.getProjectDurationMs()
      const areaWidth = deps.trackAreaWidth()
      if (!(durationMs > 0) || !(areaWidth > 0)) return
      // Leave a small right-hand margin so the last clip edge isn't flush.
      const target = (areaWidth * 0.98) / (durationMs / 1000)
      const next = deps.setPxPerSecond(target)
      deps.scrollX.value = 0
      deps.applyScroll()
      deps.redraw()
      deps.updatePlayhead()
      if (next === prev) return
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
    const trackLocalX = anchorX - headerWidth
    const timeAtAnchorSec = (deps.scrollX.value + trackLocalX) / prev
    const newScroll = timeAtAnchorSec * next - trackLocalX
    deps.scrollX.value = Math.max(0, Math.min(deps.maxScrollX(), newScroll))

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
      zoomAtPointer(e, hostRect)
      return
    }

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

  function zoomAtPointer(e: WheelEvent, hostRect: DOMRect): void {
    const delta = e.deltaY
    if (delta === 0) return

    const prev = deps.pxPerSecond()
    const next = deps.setPxPerSecond(zoomTargetForDelta(prev, delta))
    if (next === prev) return

    // Determine the anchor (in track-area-local pixels) and the time it
    // currently sits at, so we can re-pin the same time under the pointer
    // after applying the new zoom.
    const pointerXInHost = e.clientX - hostRect.left
    const trackLocalX = Math.max(0, Math.min(deps.trackAreaWidth(), pointerXInHost - deps.headerWidth()))
    const timeAtAnchorSec = (deps.scrollX.value + trackLocalX) / prev

    // Re-anchor: solve for scrollX so the same time sits at the same
    // pointer-local x. `maxScrollX` is reactive on `pxPerSecond`, so by the
    // time we read it here it reflects the new zoom.
    const newScroll = timeAtAnchorSec * next - trackLocalX
    deps.scrollX.value = Math.max(0, Math.min(deps.maxScrollX(), newScroll))

    deps.redraw()
    deps.updatePlayhead()
  }

  return { applyZoomRequest, onWheel }
}
