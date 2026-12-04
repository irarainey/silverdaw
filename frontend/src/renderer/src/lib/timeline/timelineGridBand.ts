// Visible grid band shared by the ruler ticks and the track-area grid lines, so
// both apply identical windowing and density rules.

import { MIN_TICK_SPACING_PX } from './constants'
import { isBarKept, visibleSubRange } from './timelineWindow'

export type GridTier = 'bar' | 'beat' | 'sub'

export interface GridBand {
  pxPerSub: number
  pxPerBar: number
  subsPerBeat: number
  subsPerBar: number
  /** Inclusive subdivision indices to draw; empty when `last < first`. */
  firstSub: number
  lastSub: number
  /** Subdivision step between visited lines: the finest tier actually drawn. */
  stride: number
  drawBeats: boolean
  drawSubs: boolean
}

export interface GridBandInput {
  bpm: number
  pxPerSecond: number
  subsPerBeat: number
  subsPerBar: number
  scrollX: number
  viewWidth: number
  projectDurationMs: number
}

/**
 * Zoomed far out the fine tiers would draw as a solid smear, so beats and subs
 * closer than `MIN_TICK_SPACING_PX` are suppressed (bars thin separately, see
 * `gridTierAt`). The stride follows the finest tier drawn so a suppressed tier
 * can't make the band loop visit thousands of sub-pixel subdivisions.
 */
export function computeGridBand(input: GridBandInput): GridBand {
  const { bpm, pxPerSecond, subsPerBeat, subsPerBar, scrollX, viewWidth, projectDurationMs } = input
  const pxPerBeat = (60 / bpm) * pxPerSecond
  const pxPerSub = pxPerBeat / subsPerBeat
  const pxPerBar = (subsPerBar / subsPerBeat) * pxPerBeat
  const projectPx = (projectDurationMs / 1000) * pxPerSecond
  const ceilingSub = Math.ceil((projectPx + viewWidth) / pxPerSub)
  const { first, last } = visibleSubRange(scrollX, viewWidth, pxPerSub, ceilingSub)
  const drawSubs = pxPerSub >= MIN_TICK_SPACING_PX
  const drawBeats = pxPerBeat >= MIN_TICK_SPACING_PX
  return {
    pxPerSub,
    pxPerBar,
    subsPerBeat,
    subsPerBar,
    firstSub: first,
    lastSub: last,
    stride: drawSubs ? 1 : drawBeats ? subsPerBeat : subsPerBar,
    drawBeats,
    drawSubs
  }
}

/** First subdivision index at or after `firstSub` that sits on the stride. */
export function firstStrideSub(band: GridBand): number {
  return Math.ceil(band.firstSub / band.stride) * band.stride
}

/**
 * Tier drawn at subdivision `s`, or null when suppressed. `barStep` thins bars
 * (see `barThinningStep`); 0 disables the bar tier. Bars not kept fall through
 * to the beat tier they also sit on.
 */
export function gridTierAt(band: GridBand, s: number, barStep: number): GridTier | null {
  if (barStep > 0 && s % band.subsPerBar === 0 && isBarKept(s / band.subsPerBar, barStep)) return 'bar'
  if (band.drawBeats && s % band.subsPerBeat === 0) return 'beat'
  return band.drawSubs ? 'sub' : null
}
