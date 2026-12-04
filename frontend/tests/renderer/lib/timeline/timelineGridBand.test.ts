import { describe, expect, it } from 'vitest'
import { computeGridBand, firstStrideSub, gridTierAt } from '@/lib/timeline/timelineGridBand'

const base = {
  bpm: 120,
  subsPerBeat: 4,
  subsPerBar: 16,
  scrollX: 0,
  viewWidth: 1000,
  projectDurationMs: 60_000
}

describe('computeGridBand', () => {
  it('draws every tier and strides by one sub when zoomed in', () => {
    const band = computeGridBand({ ...base, pxPerSecond: 400 })
    expect(band.drawBeats).toBe(true)
    expect(band.drawSubs).toBe(true)
    expect(band.stride).toBe(1)
    expect(band.pxPerBar).toBeCloseTo(800)
  })

  it('suppresses subs then beats and strides by the finest tier drawn', () => {
    // 120 bpm: pxPerBeat = pps / 2, pxPerSub = pps / 8.
    const noSubs = computeGridBand({ ...base, pxPerSecond: 20 })
    expect(noSubs.drawSubs).toBe(false)
    expect(noSubs.drawBeats).toBe(true)
    expect(noSubs.stride).toBe(base.subsPerBeat)

    const barsOnly = computeGridBand({ ...base, pxPerSecond: 4 })
    expect(barsOnly.drawBeats).toBe(false)
    expect(barsOnly.stride).toBe(base.subsPerBar)
  })

  it('aligns the first visited sub to the stride', () => {
    const band = computeGridBand({ ...base, pxPerSecond: 4, scrollX: 100 })
    expect(firstStrideSub(band) % band.stride).toBe(0)
    expect(firstStrideSub(band)).toBeGreaterThanOrEqual(band.firstSub)
  })
})

describe('gridTierAt', () => {
  const band = computeGridBand({ ...base, pxPerSecond: 400 })

  it('classifies bar, beat and sub positions', () => {
    expect(gridTierAt(band, 0, 1)).toBe('bar')
    expect(gridTierAt(band, 4, 1)).toBe('beat')
    expect(gridTierAt(band, 1, 1)).toBe('sub')
  })

  it('falls through to the beat tier for bars thinned out', () => {
    expect(gridTierAt(band, 16, 2)).toBe('beat')
    expect(gridTierAt(band, 32, 2)).toBe('bar')
  })

  it('disables the bar tier with a zero step', () => {
    expect(gridTierAt(band, 0, 0)).toBe('beat')
  })

  it('returns null for suppressed tiers', () => {
    const sparse = computeGridBand({ ...base, pxPerSecond: 20 })
    expect(gridTierAt(sparse, 1, 1)).toBeNull()
  })
})
