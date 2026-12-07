// Group-drag auto-scroll pressure (the timeline-runaway fix): a selection that
// fits the viewport chases its leading clip edge; a selection WIDER than the
// viewport can never bring that edge on-screen, so it must fall back to
// cursor-driven pressure — otherwise the view runs to the end of the timeline
// the moment the drag starts.

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, type Ref } from 'vue'
import { createTimelineQueries } from '@/lib/timeline/timelineQueries'
import { EDGE_AUTOSCROLL_ZONE_PX } from '@/lib/timeline/edgeAutoScroll'
import { SCROLLBAR_WIDTH } from '@/lib/timeline/constants'
import type { GridGeometry } from '@/lib/timeline/useGridGeometry'
import type { Application } from 'pixi.js'

vi.mock('@/lib/bridgeService', () => ({ send: vi.fn() }))
vi.mock('@/lib/log', () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const HEADER_WIDTH = 100
const PX_PER_SECOND = 100
const SCREEN_WIDTH = 800
// Visible lane: 800 - 12 (scrollbar) - 100 (header) = 688 px = 6880 ms.
const LANE_PX = SCREEN_WIDTH - SCROLLBAR_WIDTH - HEADER_WIDTH

function makeQueries(scrollX = 0) {
  const host = ref({
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect
  } as unknown as HTMLElement)
  const app = ref({
    renderer: { screen: { width: SCREEN_WIDTH, height: 400 } }
  }) as unknown as Readonly<Ref<Application | null>>
  const geometry = {
    headerWidth: () => HEADER_WIDTH,
    pxPerSecond: ref(PX_PER_SECOND)
  } as unknown as GridGeometry
  return createTimelineQueries({
    host,
    app,
    scrollX: ref(scrollX),
    scrollY: ref(0),
    maxScrollX: computed(() => 5000),
    geometry,
    getClipHitRegions: () => []
  })
}

describe('groupAutoScrollDelta', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('chases the leading edge for a selection that fits the viewport', () => {
    const q = makeQueries()
    // Leading edge well past the right edge: full positive pressure.
    const leadX = LANE_PX + HEADER_WIDTH + 60 // beyond the right edge
    const leadMs = ((leadX - HEADER_WIDTH) / PX_PER_SECOND) * 1000
    const delta = q.groupAutoScrollDelta(leadMs, 400, 1000)
    expect(delta).toBeGreaterThan(0)
  })

  it('falls back to cursor pressure when the selection is wider than the viewport', () => {
    const q = makeQueries()
    // The leading edge is far off-screen and can never enter the lane…
    const leadMs = 60_000
    // …but the cursor rests mid-lane: no pressure, no runaway.
    expect(q.groupAutoScrollDelta(leadMs, 400, 10_000)).toBe(0)
    // Moving the hand into the right-edge zone brings the normal pressure back.
    expect(q.groupAutoScrollDelta(leadMs, SCREEN_WIDTH - SCROLLBAR_WIDTH + 5, 10_000)).toBeGreaterThan(0)
  })

  it('drives left from the left edge zone for a wide selection', () => {
    const q = makeQueries()
    expect(q.groupAutoScrollDelta(60_000, 50, 10_000)).toBeLessThan(0) // left zone drives left
  })

  it('returns 0 without a leading edge or a cursor', () => {
    const q = makeQueries()
    expect(q.groupAutoScrollDelta(null, 400, 1000)).toBe(0)
    expect(q.groupAutoScrollDelta(1000, null, 1000)).toBe(0)
    expect(q.groupAutoScrollDelta(null, null, 1000)).toBe(0)
  })

  it('keeps the edge-zone ramp intact for fitting selections', () => {
    const q = makeQueries()
    // A leading edge inside the right-hand zone (within EDGE_AUTOSCROLL_ZONE_PX
    // of the lane's right edge) ramps up from zero at the zone boundary.
    const zoneStartMs = ((LANE_PX - EDGE_AUTOSCROLL_ZONE_PX) / PX_PER_SECOND) * 1000
    expect(q.groupAutoScrollDelta(zoneStartMs, 400, 1000)).toBe(0)
    const insideMs = ((LANE_PX - EDGE_AUTOSCROLL_ZONE_PX / 2) / PX_PER_SECOND) * 1000
    const delta = q.groupAutoScrollDelta(insideMs, 400, 1000)
    expect(delta).toBeGreaterThan(0)
    expect(delta).toBeLessThan(42) // below the max, mid-ramp
  })
})
