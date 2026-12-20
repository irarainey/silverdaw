import { computed } from 'vue'
import { effectiveClipDurationMs } from '@/lib/clip/clipTiming'
import type { Clip, Track } from '@/stores/projectTypes'
import { beatRepeatOwnerClipId, trackClipBeatSpans } from './beatRepeatAttribution'

interface ClipInterval {
  clip: Clip
  order: number
  startMs: number
  endMs: number
  furthestEndMs: number
}

function indexIntervals(track: Track, clips: Record<string, Clip>): ClipInterval[] {
  const intervals: ClipInterval[] = []
  track.clipIds.forEach((id, order) => {
    const clip = clips[id]
    if (!clip) return
    const startMs = clip.startMs
    const endMs = startMs + effectiveClipDurationMs(clip)
    intervals.push({ clip, order, startMs, endMs, furthestEndMs: endMs })
  })
  intervals.sort((a, b) => a.startMs - b.startMs)
  // Prefix maxima keep long clips that start before a shorter, already ended clip.
  let furthest = 0
  for (const interval of intervals) {
    furthest = Math.max(furthest, interval.endMs)
    interval.furthestEndMs = furthest
  }
  return intervals
}

function intersecting(intervals: ClipInterval[], leftMs: number, rightMs: number): ClipInterval[] {
  let lo = 0
  let hi = intervals.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (intervals[mid]!.furthestEndMs < leftMs) lo = mid + 1
    else hi = mid
  }
  const band: ClipInterval[] = []
  for (let i = lo; i < intervals.length; i++) {
    const interval = intervals[i]!
    if (interval.startMs > rightMs) break
    if (interval.endMs >= leftMs) band.push(interval)
  }
  return band
}

/** Cache geometry independently of selection, peak arrivals, pan and viewport changes. */
export function createTrackClipIndex(getClips: () => Record<string, Clip>, getBpm: () => number) {
  function forTrack(track: Track) {
    const intervals = computed(() => indexIntervals(track, getClips()))
    const repeatOwners = computed(() => {
      const owners = new Set<string>()
      if (!track.beatRepeats?.length) return owners
      const spans = trackClipBeatSpans(track, getClips(), getBpm())
      for (const region of track.beatRepeats) {
        const owner = beatRepeatOwnerClipId(region, spans)
        if (owner !== null) owners.add(owner)
      }
      return owners
    })
    return { intervals, repeatOwners }
  }

  const cache = new WeakMap<Track, ReturnType<typeof forTrack>>()
  return (track: Track, leftMs: number, rightMs: number) => {
    let index = cache.get(track)
    if (!index) {
      index = forTrack(track)
      cache.set(track, index)
    }
    const band = intersecting(index.intervals.value, leftMs, rightMs)
    const byStart = band.map(({ clip }) => clip)
    // Drawing and hit testing use track order, not chronological order.
    const paintOrder = band.sort((a, b) => a.order - b.order).map(({ clip }) => clip)
    return { byStart, paintOrder, repeatOwners: index.repeatOwners.value }
  }
}
