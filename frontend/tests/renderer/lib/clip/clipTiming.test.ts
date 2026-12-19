import { describe, it, expect } from 'vitest'
import {
  effectiveClipDurationMs,
  effectiveClipTempoRatio,
  isClipTempoWarpActive,
  findClipSlot,
  sourceDeltaMsFromTimeline,
  trimClipEdge,
  timelineDeltaMsFromSource
} from '@/lib/clip/clipTiming'

describe('trimClipEdge', () => {
  it('trims opposite source edges on reversed warped clips', () => {
    expect(trimClipEdge('left', 200, 2, true, 500, 100, 1000, 2000))
      .toEqual({ startMs: 700, inMs: 100, durationMs: 600 })
    expect(trimClipEdge('right', -200, 2, true, 500, 100, 1000, 2000))
      .toEqual({ startMs: 500, inMs: 500, durationMs: 600 })
    expect(trimClipEdge('right', 200, 2, true, 500, 100, 1000, 2000))
      .toEqual({ startMs: 500, inMs: 0, durationMs: 1100 })
    expect(trimClipEdge('left', -200, 2, true, 500, 100, 1000, 1200))
      .toEqual({ startMs: 450, inMs: 100, durationMs: 1100 })
  })
})

describe('effectiveClipDurationMs', () => {
  it('falls back to source durationMs when no warp footprint', () => {
    expect(effectiveClipDurationMs({ durationMs: 1000 })).toBe(1000)
    expect(effectiveClipDurationMs({ durationMs: 1000, effectiveDurationMs: 0 })).toBe(1000)
  })

  it('prefers a positive effectiveDurationMs', () => {
    expect(effectiveClipDurationMs({ durationMs: 1000, effectiveDurationMs: 1500 })).toBe(1500)
  })
})

describe('effectiveClipTempoRatio', () => {
  it('defaults to 1 when absent or non-positive', () => {
    expect(effectiveClipTempoRatio({})).toBe(1)
    expect(effectiveClipTempoRatio({ effectiveTempoRatio: 0 })).toBe(1)
    expect(effectiveClipTempoRatio({ effectiveTempoRatio: -2 })).toBe(1)
  })

  it('returns a positive ratio', () => {
    expect(effectiveClipTempoRatio({ effectiveTempoRatio: 1.25 })).toBe(1.25)
  })
})

describe('isClipTempoWarpActive', () => {
  it('is true only when explicitly active', () => {
    expect(isClipTempoWarpActive({ effectiveWarpActive: true })).toBe(true)
    expect(isClipTempoWarpActive({ effectiveWarpActive: false })).toBe(false)
    expect(isClipTempoWarpActive({})).toBe(false)
  })
})

describe('findClipSlot', () => {
  const state = (
    clips: Record<string, { startMs: number; durationMs: number; effectiveDurationMs?: number }>,
    clipIds: string[]
  ) => ({ tracks: [{ id: 't1', clipIds }], clips })

  it('returns null for an unknown track', () => {
    expect(findClipSlot(state({}, []), 'missing', 'x', 0, 100)).toBeNull()
  })

  it('returns the desired position on an empty track', () => {
    expect(findClipSlot(state({}, []), 't1', 'x', 500, 100)).toBe(500)
  })

  it('clamps a negative desired position to 0', () => {
    expect(findClipSlot(state({}, []), 't1', 'x', -200, 100)).toBe(0)
  })

  it('bumps up against an occupied neighbour', () => {
    const s = state({ a: { startMs: 0, durationMs: 1000 } }, ['a'])
    // Desired overlaps 'a' (ends at 1000); closest non-overlapping is 1000.
    expect(findClipSlot(s, 't1', 'x', 500, 200)).toBe(1000)
  })

  it('ignores the excluded (dragged) clip', () => {
    const s = state({ a: { startMs: 0, durationMs: 1000 } }, ['a'])
    expect(findClipSlot(s, 't1', 'a', 200, 100)).toBe(200)
  })

  it('uses resolveDurationMs for occupied footprints', () => {
    const s = state(
      { a: { startMs: 0, durationMs: 1000, effectiveDurationMs: 1500 } },
      ['a']
    )
    // With warp footprint 1500, desired 1000 is still inside 'a' → bump to 1500.
    expect(findClipSlot(s, 't1', 'x', 1000, 100, effectiveClipDurationMs)).toBe(1500)
  })

  it('picks the gap closest to the desired position', () => {
    const s = state(
      { a: { startMs: 0, durationMs: 1000 }, b: { startMs: 2000, durationMs: 1000 } },
      ['a', 'b']
    )
    // Gap [1000,2000) holds a 500ms clip; desired 1200 fits directly.
    expect(findClipSlot(s, 't1', 'x', 1200, 500)).toBe(1200)
    // Desired 1700 would overflow the gap → clamp to 1500 (2000 - 500).
    expect(findClipSlot(s, 't1', 'x', 1700, 500)).toBe(1500)
  })

  it('fits a clip into an exact-size gap despite sub-ms float drift', () => {
    const s = state(
      { a: { startMs: 0, durationMs: 1000 }, b: { startMs: 1999.6, durationMs: 1000 } },
      ['a', 'b']
    )
    // Gap [1000,1999.6) is 999.6ms — within tolerance of a 1000ms clip → fits at 1000.
    expect(findClipSlot(s, 't1', 'x', 1000, 1000)).toBe(1000)
  })

  it('still rejects a gap that is genuinely too small', () => {
    const s = state(
      { a: { startMs: 0, durationMs: 1000 }, b: { startMs: 1500, durationMs: 1000 } },
      ['a', 'b']
    )
    // Gap [1000,1500) is 500ms — well short of a 1000ms clip → next gap after b.
    expect(findClipSlot(s, 't1', 'x', 1000, 1000)).toBe(2500)
  })
})

describe('source/timeline delta conversion', () => {
  // The exact ratio from the reported project: 92 BPM project, 105.80420935304572 BPM source.
  const ratio = 0.8695306222932581

  it('round-trips exactly so a trim cannot slide audio under the clip edge', () => {
    for (const timelineDelta of [10, 11.500458, -34.501373, 663.67437058182, 0.25]) {
      const src = sourceDeltaMsFromTimeline(timelineDelta, ratio)
      expect(timelineDeltaMsFromSource(src, ratio)).toBeCloseTo(timelineDelta, 9)
    }
  })

  it('represents a musical length that whole-millisecond rounding cannot', () => {
    // One project beat at 92 BPM, in source time, is 567.0852 ms — not an integer.
    const oneBeatTimeline = 60_000 / 92
    expect(sourceDeltaMsFromTimeline(oneBeatTimeline, ratio)).toBeCloseTo(567.0852, 3)
  })

  it('treats a non-positive ratio as unwarped rather than dividing by zero', () => {
    expect(sourceDeltaMsFromTimeline(100, 0)).toBe(100)
    expect(timelineDeltaMsFromSource(100, 0)).toBe(100)
  })
})

describe('musical lengths survive a snapped trim', () => {
  const ratio = 0.8695306222932581 // 92 BPM project over a 105.804 BPM source

  it('keeps duplicates on the grid because a snapped edge yields an exact bar length', () => {
    // A right trim writes `durationMs = (targetRightMs - startMs) * ratio`; duplicate then
    // appends by `durationMs / ratio`. Whole-millisecond rounding used to make that
    // effective length slightly non-musical, so each successive duplicate walked further
    // off the grid (the reported 11.5 ms per copy). Exact conversion makes it stay put.
    const beatMs = 60_000 / 92
    const oneBarMs = 4 * beatMs
    const durationMs = sourceDeltaMsFromTimeline(oneBarMs, ratio)
    const effectiveMs = timelineDeltaMsFromSource(durationMs, ratio)

    let startMs = 0
    for (let copy = 1; copy <= 16; copy++) {
      startMs += effectiveMs
      expect(startMs).toBeCloseTo(copy * oneBarMs, 6)
    }
  })
})
