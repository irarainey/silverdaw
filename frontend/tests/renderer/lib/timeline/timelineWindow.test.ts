import { describe, it, expect } from 'vitest'
import {
  OVERSCAN_FRACTION,
  REBUILD_OVERSCAN_FRACTION,
  barThinningStep,
  horizontalBandOrigin,
  horizontalOverscanPx,
  isBarKept,
  exceedsRebuildThreshold,
  formatRulerTime,
  timeLabelStepSeconds,
  visibleSubRange
} from '@/lib/timeline/timelineWindow'

describe('horizontalOverscanPx', () => {
  it('is the configured fraction of the viewport width, rounded', () => {
    expect(horizontalOverscanPx(1000)).toBe(Math.round(1000 * OVERSCAN_FRACTION))
    expect(horizontalOverscanPx(801)).toBe(Math.round(801 * OVERSCAN_FRACTION))
  })

  it('never returns a negative value', () => {
    expect(horizontalOverscanPx(-200)).toBe(0)
    expect(horizontalOverscanPx(0)).toBe(0)
  })
})

describe('exceedsRebuildThreshold', () => {
  const viewWidth = 1000
  const overscan = horizontalOverscanPx(viewWidth)
  const threshold = overscan * REBUILD_OVERSCAN_FRACTION

  it('keeps spare coverage when reversing or jumping near the start', () => {
    let origin = Number.NaN
    for (const scroll of [1200, 2100, 1950, 1300, 1500, 20, 0]) {
      if (exceedsRebuildThreshold(scroll, origin, viewWidth)) {
        origin = horizontalBandOrigin(scroll, origin, viewWidth)
      }
      expect(origin).toBeGreaterThanOrEqual(0)
      expect(Math.abs(origin - scroll)).toBeLessThan(threshold)
      const { first, last } = visibleSubRange(origin, viewWidth, 1, 10000)
      expect(first).toBeLessThanOrEqual(scroll)
      expect(last).toBeGreaterThanOrEqual(scroll + viewWidth)
    }
  })

  it('always rebuilds when never built (NaN)', () => {
    expect(exceedsRebuildThreshold(0, Number.NaN, viewWidth)).toBe(true)
    expect(exceedsRebuildThreshold(9999, Number.NaN, viewWidth)).toBe(true)
  })

  it('does not rebuild while scroll stays inside the threshold', () => {
    expect(exceedsRebuildThreshold(100, 100, viewWidth)).toBe(false)
    expect(exceedsRebuildThreshold(100 + threshold - 1, 100, viewWidth)).toBe(false)
    expect(exceedsRebuildThreshold(100 - (threshold - 1), 100, viewWidth)).toBe(false)
  })

  it('rebuilds once scroll reaches the threshold in either direction', () => {
    expect(exceedsRebuildThreshold(100 + threshold, 100, viewWidth)).toBe(true)
    expect(exceedsRebuildThreshold(100 - threshold, 100, viewWidth)).toBe(true)
  })
})

describe('visibleSubRange', () => {
  it('windows to the viewport plus overscan, clamped to [0, lastSub]', () => {
    const viewWidth = 1000
    const pxPerSub = 50
    const lastSub = 1000
    const overscan = horizontalOverscanPx(viewWidth)

    const scrollX = 5000
    const { first, last } = visibleSubRange(scrollX, viewWidth, pxPerSub, lastSub)
    expect(first).toBe(Math.floor((scrollX - overscan) / pxPerSub))
    expect(last).toBe(Math.ceil((scrollX + viewWidth + overscan) / pxPerSub))
  })

  it('clamps the lower bound to 0 at the project start', () => {
    const { first } = visibleSubRange(0, 1000, 50, 1000)
    expect(first).toBe(0)
  })

  it('clamps the upper bound to lastSub at the project end', () => {
    const lastSub = 20
    const { last } = visibleSubRange(100000, 1000, 50, lastSub)
    expect(last).toBe(lastSub)
  })

  it('returns an empty range for non-positive pxPerSub or negative lastSub', () => {
    expect(visibleSubRange(0, 1000, 0, 100)).toEqual({ first: 0, last: -1 })
    expect(visibleSubRange(0, 1000, 50, -1)).toEqual({ first: 0, last: -1 })
  })
})

describe('timeLabelStepSeconds', () => {
  it('picks the smallest round interval whose labels fit the minimum spacing', () => {
    expect(timeLabelStepSeconds(100, 72)).toBe(1)
    expect(timeLabelStepSeconds(20, 72)).toBe(5)
    expect(timeLabelStepSeconds(1, 72)).toBe(120)
    expect(timeLabelStepSeconds(0.05, 72)).toBe(1800)
  })

  it('returns the ceiling for non-positive zoom or absurdly far out', () => {
    expect(timeLabelStepSeconds(0, 72)).toBe(86400)
    expect(timeLabelStepSeconds(1e-9, 72)).toBe(86400)
  })
})

describe('formatRulerTime', () => {
  it('omits the hour until the time reaches one hour', () => {
    expect(formatRulerTime(0)).toBe('00:00')
    expect(formatRulerTime(65)).toBe('01:05')
    expect(formatRulerTime(3599)).toBe('59:59')
  })

  it('includes a zero-padded hour from one hour onward', () => {
    expect(formatRulerTime(3600)).toBe('01:00:00')
    expect(formatRulerTime(3725)).toBe('01:02:05')
    expect(formatRulerTime(36000)).toBe('10:00:00')
  })

  it('floors fractional seconds and clamps negatives', () => {
    expect(formatRulerTime(59.9)).toBe('00:59')
    expect(formatRulerTime(-5)).toBe('00:00')
  })
})

describe('barThinningStep', () => {
  it('keeps every bar while bars are at least the minimum spacing apart', () => {
    expect(barThinningStep(40, 5)).toBe(1)
    expect(barThinningStep(5, 5)).toBe(1)
  })

  it('thins on powers of two as bars fall below the minimum spacing', () => {
    expect(barThinningStep(4, 5)).toBe(2)
    expect(barThinningStep(2, 5)).toBe(4)
    expect(barThinningStep(1, 5)).toBe(8)
    expect(barThinningStep(0.2, 5)).toBe(32)
  })

  it('scales the same sequence for the wider label spacing', () => {
    expect(barThinningStep(20, 40)).toBe(2)
    expect(barThinningStep(0.2, 40)).toBe(256)
  })

  it('returns the sequence ceiling for absurdly dense bars', () => {
    expect(barThinningStep(0.0004, 5)).toBe(16384)
  })

  it('keeps each step a multiple of the finer one so labelled bars stay ticked', () => {
    for (const px of [30, 7, 1.3, 0.05]) {
      const tick = barThinningStep(px, 10)
      const label = barThinningStep(px, 40)
      expect(label % tick).toBe(0)
    }
  })
})

describe('isBarKept', () => {
  const kept = (start: number, step: number, count: number): number[] =>
    Array.from({ length: count }, (_, i) => i)
      .filter((i) => isBarKept(i, step))
      .map((i) => i + start)

  it('keeps every bar at step 1', () => {
    expect(kept(1, 1, 5)).toEqual([1, 2, 3, 4, 5])
  })

  it('keeps the first bar and every step-th bar after it, evenly spaced', () => {
    expect(kept(1, 2, 7)).toEqual([1, 3, 5, 7])
    expect(kept(1, 4, 13)).toEqual([1, 5, 9, 13])
    expect(kept(1, 8, 25)).toEqual([1, 9, 17, 25])
  })

  it('counts from the first bar whatever the bar-counter offset', () => {
    expect(kept(0, 4, 9)).toEqual([0, 4, 8])
    expect(kept(-3, 4, 9)).toEqual([-3, 1, 5])
  })
})
