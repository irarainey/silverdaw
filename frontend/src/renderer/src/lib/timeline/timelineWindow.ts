// Horizontal virtualization geometry shared by the timeline grid, ruler ticks,
// clip columns, and the scroll-driven rebuild trigger.
//
// Building only the visible viewport plus a fixed fraction of overscan each side
// keeps redraw cost tied to the viewport width instead of project-duration ×
// zoom. The rebuild threshold then lets horizontal scroll and playback
// auto-follow translate the already-built band (an O(1) layer move) until it has
// consumed enough overscan to need re-centring — so most scroll frames do no
// scene rebuild at all, which is what keeps panning and playback jitter-free.

/** Overscan built each side of the viewport, as a fraction of viewport width. */
export const OVERSCAN_FRACTION = 0.5
/** Rebuild once horizontal scroll has consumed this fraction of the overscan. */
export const REBUILD_OVERSCAN_FRACTION = 0.5

/** Overscan in pixels for a given viewport width (never negative). */
export function horizontalOverscanPx(viewWidth: number): number {
  return Math.round(Math.max(0, viewWidth) * OVERSCAN_FRACTION)
}

/**
 * True when the world band built at `lastBuiltScrollX` no longer safely covers
 * the viewport at `scrollX` and must be rebuilt. A NaN `lastBuiltScrollX` (never
 * built) always needs a rebuild.
 */
export function exceedsRebuildThreshold(
  scrollX: number,
  lastBuiltScrollX: number,
  viewWidth: number
): boolean {
  if (Number.isNaN(lastBuiltScrollX)) return true
  const threshold = horizontalOverscanPx(viewWidth) * REBUILD_OVERSCAN_FRACTION
  return Math.abs(scrollX - lastBuiltScrollX) >= threshold
}

/**
 * Inclusive `[first, last]` subdivision indices whose world X falls within the
 * viewport-plus-overscan band, clamped to `[0, lastSub]`. Subdivision `s` sits
 * at world X `originX + s * pxPerSub`, and the layer is translated by `-scrollX`,
 * so a sub is visible when `scrollX <= s * pxPerSub <= scrollX + viewWidth`.
 * Returns an empty range (`last < first`) when there is nothing to draw.
 */
export function visibleSubRange(
  scrollX: number,
  viewWidth: number,
  pxPerSub: number,
  lastSub: number
): { first: number; last: number } {
  if (!(pxPerSub > 0) || lastSub < 0) return { first: 0, last: -1 }
  const overscan = horizontalOverscanPx(viewWidth)
  const first = Math.max(0, Math.floor((scrollX - overscan) / pxPerSub))
  const last = Math.min(lastSub, Math.ceil((scrollX + viewWidth + overscan) / pxPerSub))
  return { first, last }
}

/** Ceiling for the bar-thinning sequence below. */
const BAR_THINNING_MAX_STEP = 16384

/** Powers of two: musical phrase lengths (2, 4, 8, 16 bars). Each step is a
 *  multiple of the one before, so bars kept at a finer step always include
 *  every bar kept at a coarser one (a labelled bar is always a ticked bar). */
const BAR_THINNING_STEPS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, BAR_THINNING_MAX_STEP]

/**
 * Smallest step from the power-of-two sequence whose bars sit at least `minPx`
 * apart at the given pixels-per-bar. The bar tier is the ruler/grid anchor, so
 * when zoomed far out it thins by this step rather than being suppressed like
 * the beat and sub-beat tiers. The final entry bounds absurdly dense bars.
 */
export function barThinningStep(pxPerBar: number, minPx: number): number {
  for (const step of BAR_THINNING_STEPS) {
    if (pxPerBar * step >= minPx) return step
  }
  return BAR_THINNING_MAX_STEP
}

/**
 * Whether the bar at zero-based `barIndex` is kept when thinning by `step`.
 * Kept bars are counted from the first bar (1, 5, 9 … at step 4), so the gaps
 * are even and the ruler and grid always start at the project's first bar number.
 */
export function isBarKept(barIndex: number, step: number): boolean {
  return barIndex % step === 0
}

/** Round clock intervals (seconds) for time-scale labels: 1–30 s, 1–30 min, then hours. */
const TIME_LABEL_MAX_STEP_SECONDS = 86400
const TIME_LABEL_STEPS_SECONDS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200,
  TIME_LABEL_MAX_STEP_SECONDS
]

/**
 * Smallest round clock interval (seconds) whose labels sit at least `minPx`
 * apart at the given pixels-per-second. Used by the ruler's time scale, which
 * replaces bar numbers once bars are too narrow to label.
 */
export function timeLabelStepSeconds(pxPerSecond: number, minPx: number): number {
  if (!(pxPerSecond > 0)) return TIME_LABEL_MAX_STEP_SECONDS
  for (const step of TIME_LABEL_STEPS_SECONDS) {
    if (pxPerSecond * step >= minPx) return step
  }
  return TIME_LABEL_MAX_STEP_SECONDS
}

/** `mm:ss`, or `hh:mm:ss` once the time reaches an hour. */
export function formatRulerTime(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`
}
