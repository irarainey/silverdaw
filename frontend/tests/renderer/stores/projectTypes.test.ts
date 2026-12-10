import { describe, expect, it } from 'vitest'
import {
  SELECTED_TRACK_PALETTE,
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
  it('mirrors the palette entry for entry, keeping ids aligned', () => {
    expect(SILENCED_TRACK_PALETTE).toHaveLength(TRACK_PALETTE.length)
    expect(SILENCED_TRACK_PALETTE.map((e) => e.id)).toEqual(TRACK_PALETTE.map((e) => e.id))
  })

  it('moves every painted colour toward the canvas background', () => {
    const channels = (c: number): readonly number[] => [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]
    const bg = channels(0x09090b)
    for (let i = 0; i < TRACK_PALETTE.length; i++) {
      const bright = TRACK_PALETTE[i]!
      const dim = SILENCED_TRACK_PALETTE[i]!
      for (const key of ['fill', 'border', 'wave'] as const) {
        const dimCh = channels(dim[key])
        const brightCh = channels(bright[key])
        // Overall the colour sinks — every palette entry is lighter than the canvas.
        const total = (c: readonly number[]): number => c[0]! + c[1]! + c[2]!
        expect(total(dimCh)).toBeLessThan(total(brightCh))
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

describe('SELECTED_TRACK_PALETTE', () => {
  it('mirrors the palette entry for entry, keeping ids aligned', () => {
    expect(SELECTED_TRACK_PALETTE).toHaveLength(TRACK_PALETTE.length)
    expect(SELECTED_TRACK_PALETTE.map((e) => e.id)).toEqual(TRACK_PALETTE.map((e) => e.id))
  })

  it('dims fill and wave, but less than the silenced dim', () => {
    // The three brightness levels must stay ordered — full strength, selected
    // at 75%, silenced at 50% — so the selected tier's fill and wave channels
    // land strictly between the full palette and the silenced palette. The
    // border is exempt: it takes the undimmed light wave shade (see the next
    // test) so the selection pops rather than dims.
    const channels = (c: number): readonly number[] => [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]
    for (let i = 0; i < TRACK_PALETTE.length; i++) {
      const full = TRACK_PALETTE[i]!
      const silenced = SILENCED_TRACK_PALETTE[i]!
      const selected = SELECTED_TRACK_PALETTE[i]!
      for (const key of ['fill', 'wave'] as const) {
        const fullCh = channels(full[key])
        const silencedCh = channels(silenced[key])
        const selectedCh = channels(selected[key])
        const total = (c: readonly number[]): number => c[0]! + c[1]! + c[2]!
        expect(total(selectedCh)).toBeLessThan(total(fullCh))
        expect(total(selectedCh)).toBeGreaterThan(total(silencedCh))
        for (let ch = 0; ch < 3; ch++) {
          expect(selectedCh[ch]!).toBeGreaterThanOrEqual(
            Math.min(fullCh[ch]!, silencedCh[ch]!)
          )
          expect(selectedCh[ch]!).toBeLessThanOrEqual(
            Math.max(fullCh[ch]!, silencedCh[ch]!)
          )
        }
      }
    }
  })

  it('draws the selected border in the undimmed light wave shade', () => {
    for (let i = 0; i < TRACK_PALETTE.length; i++) {
      expect(SELECTED_TRACK_PALETTE[i]!.border).toBe(TRACK_PALETTE[i]!.wave)
    }
  })
})
