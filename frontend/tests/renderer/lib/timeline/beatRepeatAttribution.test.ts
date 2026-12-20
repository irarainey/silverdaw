import { describe, expect, it } from 'vitest'
import { reactive, ref } from 'vue'
import { createTrackClipIndex } from '@/lib/timeline/trackClipIndex'
import {
  beatRepeatOwnerClipId,
  beatRepeatRegionsForClip,
  trackClipBeatSpans,
  type ClipBeatSpan
} from '@/lib/timeline/beatRepeatAttribution'
import type { BeatRepeatRegion, Clip, Track } from '@/stores/projectTypes'

function clip(id: string, startMs: number, durationMs: number): Clip {
  return {
    id,
    trackId: 't1',
    libraryItemId: 'l1',
    filePath: '',
    fileName: '',
    startMs,
    inMs: 0,
    durationMs,
    sampleRate: 44100,
    channelCount: 2,
    peaks: new Float32Array(),
    unresolved: false
  } as Clip
}

function region(id: string, startBeat: number, lengthBeats: number): BeatRepeatRegion {
  return { id, startBeat, lengthBeats, division: '1/8' }
}

describe('track clip draw band', () => {
  it('keeps overlapping clips in paint order and reuses owners until timing changes', () => {
    const track = reactive<Track>({
      id: 't1', name: 'Track', clipIds: ['late', 'short', 'long'], colorIndex: 0,
      volume: 1, lengthMs: 10000, muted: false, soloed: false,
      beatRepeats: [region('r', 8, 1)]
    })
    const clips = reactive({
      long: { ...clip('long', 0, 1000), effectiveDurationMs: 9000 },
      short: clip('short', 1000, 1000),
      late: clip('late', 4000, 1000)
    })
    const bpm = ref(120)
    const query = createTrackClipIndex(() => clips, () => bpm.value)
    const first = query(track, 4100, 4900)
    expect(first.paintOrder.map(c => c.id)).toEqual(['late', 'long'])
    expect(first.byStart.map(c => c.id)).toEqual(['long', 'late'])
    expect([...first.repeatOwners]).toEqual(['late'])
    clips.late.peaks = new Float32Array([-1, 1])
    expect(query(track, 0, 100).repeatOwners).toBe(first.repeatOwners)
    bpm.value = 60
    expect([...query(track, 0, 100).repeatOwners]).toEqual(['long'])
    clips.long.effectiveDurationMs = 2500
    clips.late.startMs = 6000
    expect(query(track, 4100, 4900).paintOrder).toEqual([])
    track.beatRepeats![0]!.startBeat = 6
    expect([...query(track, 6000, 6050).repeatOwners]).toEqual(['late'])
    track.clipIds.splice(0, 1)
    expect(query(track, 6000, 6050).paintOrder).toEqual([])
  })
})

// The spans below are the real ones from a project where each clip is placed four
// beats apart but is only 3.95 beats long, so every clip ends a hair past the beat
// the next region starts on.
const OFF_GRID_SPANS: ClipBeatSpan[] = [
  { id: 'c1', startBeat: 4.072131, endBeat: 8.022601 },
  { id: 'c2', startBeat: 8.072131, endBeat: 12.022601 },
  { id: 'c3', startBeat: 12.072131, endBeat: 16.022601 },
  { id: 'c4', startBeat: 16.072131, endBeat: 20.022601 }
]

describe('beatRepeatOwnerClipId', () => {
  it('ignores the previous clip whose tail grazes the region start', () => {
    expect(beatRepeatOwnerClipId(region('r', 16, 1), OFF_GRID_SPANS)).toBe('c4')
  })

  it('attributes a region wholly inside a clip to that clip', () => {
    expect(beatRepeatOwnerClipId(region('r', 17, 1), OFF_GRID_SPANS)).toBe('c4')
    expect(beatRepeatOwnerClipId(region('r', 7, 1), OFF_GRID_SPANS)).toBe('c1')
  })

  it('returns null when the region overlaps no clip', () => {
    expect(beatRepeatOwnerClipId(region('r', 40, 1), OFF_GRID_SPANS)).toBeNull()
  })

  it('keeps the earlier clip in track order when the overlap is an exact tie', () => {
    const spans: ClipBeatSpan[] = [
      { id: 'early', startBeat: 0, endBeat: 8.5 },
      { id: 'late', startBeat: 8.5, endBeat: 16 }
    ]
    expect(beatRepeatOwnerClipId(region('r', 8, 1), spans)).toBe('early')
  })
})

describe('beatRepeatRegionsForClip', () => {
  it('gives each region to exactly one clip', () => {
    const regions = [region('a', 7, 1), region('b', 16, 1), region('c', 17, 1)]
    expect(beatRepeatRegionsForClip(regions, 'c1', OFF_GRID_SPANS).map((r) => r.id)).toEqual(['a'])
    expect(beatRepeatRegionsForClip(regions, 'c3', OFF_GRID_SPANS)).toEqual([])
    expect(beatRepeatRegionsForClip(regions, 'c4', OFF_GRID_SPANS).map((r) => r.id)).toEqual([
      'b',
      'c'
    ])
  })
})

describe('trackClipBeatSpans', () => {
  it('converts the track clips to beat spans in track order', () => {
    const track = { id: 't1', clipIds: ['c2', 'c1'] } as Track
    const clipsById = { c1: clip('c1', 0, 1000), c2: clip('c2', 2000, 1000) }

    const spans = trackClipBeatSpans(track, clipsById, 120)

    expect(spans).toEqual([
      { id: 'c2', startBeat: 4, endBeat: 6 },
      { id: 'c1', startBeat: 0, endBeat: 2 }
    ])
  })

  it('returns nothing without a track or a usable tempo', () => {
    const track = { id: 't1', clipIds: ['c1'] } as Track
    expect(trackClipBeatSpans(undefined, {}, 120)).toEqual([])
    expect(trackClipBeatSpans(track, { c1: clip('c1', 0, 1000) }, 0)).toEqual([])
  })
})
