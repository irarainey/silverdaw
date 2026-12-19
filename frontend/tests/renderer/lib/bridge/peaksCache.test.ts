import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applySampleSaved, loadEditorPeaksFromCache, loadPeaksFromCache, parsePeaksCacheBuffer } from '@/lib/bridge/peaksCache'
import { useLibraryStore } from '@/stores/libraryStore'
import { useProjectStore } from '@/stores/projectStore'
import type { Clip } from '@/stores/projectTypes'

const readPeaksCacheFile = vi.fn()

const HEADER_SIZE = 28

function makePeaksCache(lanes: readonly number[][], trailingBytes = 0): ArrayBuffer {
  const peakCount = (lanes[0]?.length ?? 0) / 2
  const buffer = new ArrayBuffer(
    HEADER_SIZE + lanes.length * peakCount * 2 * Float32Array.BYTES_PER_ELEMENT + trailingBytes
  )
  const header = new DataView(buffer)
  header.setUint32(0, 0x53445057, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, 500, true)
  header.setUint32(12, peakCount, true)
  header.setUint32(16, lanes.length, true)
  header.setFloat64(20, 48_000, true)
  const values = new Float32Array(buffer, HEADER_SIZE, lanes.length * peakCount * 2)
  let offset = 0
  for (const lane of lanes) {
    values.set(lane, offset)
    offset += lane.length
  }
  return buffer
}

describe('parsePeaksCacheBuffer', () => {
  it('returns zero-copy views for a canonical stereo cache', () => {
    const buffer = makePeaksCache([
      [-0.5, 0.5, -0.25, 0.25],
      [-0.6, 0.6, -0.3, 0.3],
      [-0.4, 0.4, -0.2, 0.2]
    ])

    const parsed = parsePeaksCacheBuffer(buffer, 2, 'test')

    expect(parsed?.summary.buffer).toBe(buffer)
    expect(parsed?.channels).toHaveLength(2)
    expect(parsed?.channels[0]?.buffer).toBe(buffer)
    expect(parsed?.channels[1]?.buffer).toBe(buffer)
    expect(Array.from(parsed?.summary ?? [])).toEqual([-0.5, 0.5, -0.25, 0.25])
  })

  it('returns a zero-copy view for a canonical mono cache', () => {
    const buffer = makePeaksCache([[-0.5, 0.5]])

    const parsed = parsePeaksCacheBuffer(buffer, 1, 'test')

    expect(parsed?.summary.buffer).toBe(buffer)
    expect(parsed?.channels).toEqual([])
  })

  it('copies used data when the cache contains trailing bytes', () => {
    const buffer = makePeaksCache([[-0.5, 0.5]], 4)

    const parsed = parsePeaksCacheBuffer(buffer, 1, 'test')

    expect(parsed?.summary.buffer).not.toBe(buffer)
    expect(Array.from(parsed?.summary ?? [])).toEqual([-0.5, 0.5])
  })
})

describe('loadPeaksFromCache', () => {
  const summary = new Float32Array([-0.5, 0.5, -0.25, 0.25])
  const left = new Float32Array([-0.6, 0.6, -0.3, 0.3])
  const right = new Float32Array([-0.4, 0.4, -0.2, 0.2])

  function seedClip(): Clip {
    const library = useLibraryStore()
    library.addItem({
      id: 'source-1',
      kind: 'source',
      filePath: 'C:\\audio\\source.wav',
      fileName: 'source.wav',
      durationMs: 4_000,
      sampleRate: 48_000,
      channelCount: 2,
      peaks: summary,
      peaksPerSecond: 500,
      fromSnapshot: true
    })
    const clip: Clip = {
      id: 'clip-1',
      trackId: 'track-1',
      libraryItemId: 'source-1',
      filePath: 'C:\\audio\\source.wav',
      fileName: 'source.wav',
      startMs: 0,
      inMs: 0,
      durationMs: 4_000,
      sampleRate: 48_000,
      channelCount: 2,
      peaks: summary,
      peaksPerSecond: 500,
      unresolved: false
    }
    useProjectStore().clips[clip.id] = clip
    return clip
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    readPeaksCacheFile.mockReset()
    vi.stubGlobal('window', {
      silverdaw: {
        readPeaksCacheFile
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('discards late editor reads after a target switch or close', async () => {
    const library = useLibraryStore()
    const ready = { libraryItemId: 'a', peaksPerSecond: 2000, sampleRate: 48000,
      cachePath: 'C:\\a.peaks', peakCount: 1, laneCount: 1 }
    let finish!: (buffer: ArrayBuffer) => void
    readPeaksCacheFile.mockReturnValueOnce(new Promise<ArrayBuffer>((resolve) => { finish = resolve }))
    library.editorPeaksRequest = ready
    const late = loadEditorPeaksFromCache(ready)
    const next = { ...ready, libraryItemId: 'b', cachePath: 'C:\\b.peaks' }
    library.editorPeaksRequest = next
    readPeaksCacheFile.mockResolvedValue(makePeaksCache([[-1, 1]]))
    await loadEditorPeaksFromCache(next)
    finish(makePeaksCache([[0, 0]]))
    await late
    expect(library.editorHiResPeaks?.libraryItemId).toBe('b')
    library.setEditorHiResPeaks(null)
    await loadEditorPeaksFromCache(next)
    expect(library.editorHiResPeaks).toBeNull()
    expect(readPeaksCacheFile).toHaveBeenCalledTimes(2)
  })

  it('mirrors a saved sample immediately and replaces its source window on scratch re-bake', async () => {
    readPeaksCacheFile.mockResolvedValue(makePeaksCache([[-0.5, 0.5]]))
    const attribution = { recordingId: 'gone', fileName: 'original.wav', startMs: 500, endMs: 1500 }
    const saved = {
      ok: true as const, itemId: 'scratch', filePath: 'C:\\scratch.wav', fileName: 'scratch.wav', name: 'Scratch',
      durationMs: 700, sampleRate: 48000, channelCount: 1, cachePath: 'C:\\scratch.peaks',
      peakCount: 1, peaksPerSecond: 500, laneCount: 1, scratchOrigin: true, attribution
    }
    await applySampleSaved(saved)
    expect(useLibraryStore().byId.scratch?.attribution).toEqual(attribution)
    const revised = { ...attribution, startMs: 750 }
    await applySampleSaved({ ...saved, filePath: 'C:\\revision.wav', attribution: revised })
    expect(useLibraryStore().items).toHaveLength(1)
    expect(useLibraryStore().byId.scratch?.attribution).toEqual(revised)
  })

  it('skips the cache IPC read when matching stereo peaks are already present', async () => {
    seedClip()
    useLibraryStore().setItemChannelPeaks('source-1', [left, right], 500)

    await loadPeaksFromCache({
      clipId: 'clip-1',
      cachePath: 'C:\\cache\\source.peaks',
      peakCount: 2,
      laneCount: 3,
      peaksPerSecond: 500,
      sampleRate: 48_000
    })

    expect(readPeaksCacheFile).not.toHaveBeenCalled()
  })

  it('reads the cache when a stereo channel lane is missing', async () => {
    seedClip()
    readPeaksCacheFile.mockResolvedValue(makePeaksCache([
      Array.from(summary),
      Array.from(left),
      Array.from(right)
    ]))

    await loadPeaksFromCache({
      clipId: 'clip-1',
      cachePath: 'C:\\cache\\source.peaks',
      peakCount: 2,
      laneCount: 3,
      peaksPerSecond: 500,
      sampleRate: 48_000
    })

    expect(readPeaksCacheFile).toHaveBeenCalledOnce()
    expect(useLibraryStore().channelPeaksByItemId['source-1']?.channels).toHaveLength(2)
  })

  it('shares one IPC buffer between concurrent clips of the same source', async () => {
    const first = seedClip()
    const project = useProjectStore()
    project.clips['clip-2'] = { ...first, id: 'clip-2' }
    const buffer = makePeaksCache([Array.from(summary), Array.from(left), Array.from(right)])
    readPeaksCacheFile.mockResolvedValue(buffer)
    const payload = {
      cachePath: 'C:\\cache\\source.peaks',
      peakCount: 2,
      laneCount: 3,
      peaksPerSecond: 500,
      sampleRate: 48_000
    }

    await Promise.all([
      loadPeaksFromCache({ ...payload, clipId: 'clip-1' }),
      loadPeaksFromCache({ ...payload, clipId: 'clip-2' })
    ])

    expect(readPeaksCacheFile).toHaveBeenCalledOnce()
    expect(first.peaks.buffer).toBe(buffer)
    expect(project.clips['clip-2'].peaks.buffer).toBe(buffer)
    expect(useLibraryStore().channelPeaksByItemId['source-1']?.channels[0]?.buffer).toBe(buffer)
  })

  it('validates each envelope independently when its IPC buffer is shared', async () => {
    const first = seedClip()
    first.peaks = new Float32Array()
    const project = useProjectStore()
    project.clips['clip-2'] = { ...first, id: 'clip-2' }
    const buffer = makePeaksCache([Array.from(summary), Array.from(left), Array.from(right)])
    readPeaksCacheFile.mockResolvedValue(buffer)
    const payload = {
      cachePath: 'C:\\cache\\source.peaks',
      laneCount: 3,
      peaksPerSecond: 500,
      sampleRate: 48_000
    }

    await Promise.all([
      loadPeaksFromCache({ ...payload, clipId: 'clip-1', peakCount: 3 }),
      loadPeaksFromCache({ ...payload, clipId: 'clip-2', peakCount: 2 })
    ])

    expect(readPeaksCacheFile).toHaveBeenCalledOnce()
    expect(first.peaks).toHaveLength(0)
    expect(project.clips['clip-2'].peaks.buffer).toBe(buffer)
  })

  it('rereads a file after failure and does not retain a settled buffer', async () => {
    const first = seedClip()
    first.peaks = new Float32Array()
    const payload = {
      clipId: first.id,
      cachePath: 'C:\\cache\\source.peaks',
      peakCount: 2,
      laneCount: 3,
      peaksPerSecond: 500,
      sampleRate: 48_000
    }
    readPeaksCacheFile.mockRejectedValueOnce(new Error('Read failed'))
    await loadPeaksFromCache(payload)
    expect(first.peaks).toHaveLength(0)

    const buffer = makePeaksCache([Array.from(summary), Array.from(left), Array.from(right)])
    readPeaksCacheFile.mockResolvedValueOnce(buffer)
    await loadPeaksFromCache(payload)
    expect(first.peaks.buffer).toBe(buffer)

    first.peaks = new Float32Array()
    const replacement = makePeaksCache([[-0.75, 0.75, -0.125, 0.125]])
    readPeaksCacheFile.mockResolvedValueOnce(replacement)
    await loadPeaksFromCache({ ...payload, laneCount: 1 })

    expect(readPeaksCacheFile).toHaveBeenCalledTimes(3)
    expect(first.peaks.buffer).toBe(replacement)
    expect(Array.from(first.peaks)).toEqual([-0.75, 0.75, -0.125, 0.125])
    expect(useLibraryStore().channelPeaksByItemId['source-1']).toBeUndefined()
  })

  it('does not share buffers for different cache files', async () => {
    const first = seedClip()
    const project = useProjectStore()
    project.clips['clip-2'] = { ...first, id: 'clip-2' }
    const buffers = [
      makePeaksCache([Array.from(summary), Array.from(left), Array.from(right)]),
      makePeaksCache([Array.from(summary), Array.from(left), Array.from(right)])
    ]
    readPeaksCacheFile.mockResolvedValueOnce(buffers[0]).mockResolvedValueOnce(buffers[1])
    const payload = {
      peakCount: 2,
      laneCount: 3,
      peaksPerSecond: 500,
      sampleRate: 48_000
    }

    await Promise.all([
      loadPeaksFromCache({ ...payload, clipId: 'clip-1', cachePath: 'C:\\cache\\source.peaks' }),
      loadPeaksFromCache({ ...payload, clipId: 'clip-2', cachePath: 'C:\\cache\\other.peaks' })
    ])

    expect(readPeaksCacheFile).toHaveBeenCalledTimes(2)
    expect(first.peaks.buffer).toBe(buffers[0])
    expect(project.clips['clip-2'].peaks.buffer).toBe(buffers[1])
  })
})
