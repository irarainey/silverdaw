import { describe, expect, it } from 'vitest'
import { TIMELINE_THEME } from '@/lib/timeline/constants'
import {
  SILENCED_TRACK_PALETTE,
  TRACK_PALETTE,
  isTrackSilenced
} from '@/stores/projectTypes'

describe('isTrackSilenced', () => {
  it('is false for an unmuted track when nothing is soloed', () => {
    expect(isTrackSilenced({ muted: false, soloed: false }, false)).toBe(false)
  })

  it('is true for an explicitly muted track', () => {
    expect(isTrackSilenced({ muted: true, soloed: false }, false)).toBe(true)
  })

  it('is true for an unmuted track while another track is soloed', () => {
    expect(isTrackSilenced({ muted: false, soloed: false }, true)).toBe(true)
  })

  it('is false for the soloed track itself', () => {
    expect(isTrackSilenced({ muted: false, soloed: true }, true)).toBe(false)
  })

  it('keeps an explicit mute on the soloed track', () => {
    expect(isTrackSilenced({ muted: true, soloed: true }, true)).toBe(true)
  })
})

describe('SILENCED_TRACK_PALETTE', () => {
  it('keeps the tinted edge lighter than the inverted body and dims all three selected colours', () => {
    const brightness = (rgb: number): number =>
      0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255)
    for (const [i, entry] of TRACK_PALETTE.entries()) {
      const bright = entry.selected
      const dim = SILENCED_TRACK_PALETTE.dark[i]!.selected
      for (const state of [bright, dim]) {
        expect(brightness(state.border)).toBeGreaterThan(brightness(state.fill))
        expect(brightness(state.fill)).toBeGreaterThan(brightness(state.wave))
      }
      for (const key of ['fill', 'wave', 'border'] as const) {
        expect(brightness(dim[key])).toBeLessThan(brightness(bright[key]))
      }
    }
  })

  it.each(['dark', 'light'] as const)('keeps %s palette ids aligned', (theme) => {
    expect(SILENCED_TRACK_PALETTE[theme].map((e) => e.id)).toEqual(TRACK_PALETTE.map((e) => e.id))
  })

  it.each(['dark', 'light'] as const)('moves every painted colour toward the %s canvas', (theme) => {
    const channels = (c: number): readonly number[] => [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]
    const bg = channels(TIMELINE_THEME[theme].background)
    for (let i = 0; i < TRACK_PALETTE.length; i++) {
      const bright = TRACK_PALETTE[i]!
      const dim = SILENCED_TRACK_PALETTE[theme][i]!
      for (const key of ['fill', 'border', 'wave'] as const) {
        const dimCh = channels(dim[key])
        const brightCh = channels(bright[key])
        const distance = (c: readonly number[]): number =>
          c.reduce((sum, value, ch) => sum + Math.abs(value - bg[ch]!), 0)
        expect(distance(dimCh)).toBeLessThan(distance(brightCh))
        for (let ch = 0; ch < 3; ch++) {
          // Each channel lands between where it started and the background,
          // and never overshoots past it.
          expect(dimCh[ch]!).toBeGreaterThanOrEqual(Math.min(bg[ch]!, brightCh[ch]!))
          expect(dimCh[ch]!).toBeLessThanOrEqual(Math.max(bg[ch]!, brightCh[ch]!))
        }
      }
    }
  })
})
